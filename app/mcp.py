"""MCP-Server (Model Context Protocol) für KI-Assistenten – nur lesend.

Erreichbar unter POST /mcp (Streamable HTTP, zustandslos: jede Anfrage bekommt eine JSON-Antwort, kein SSE-Strom).
Anmeldung nur mit einem API-Token (Authorization: Bearer pa_…), angelegt unter Einstellungen → KI-Assistenten (MCP).
Ein Token gilt für alle Profile oder nur für eines.

Beispiel Claude Code:
    claude mcp add --transport http panelatlas http://panelatlas.local:8080/mcp --header "Authorization: Bearer pa_…"
"""
import json

from .checks import run_checks, stats
from .export import CAT_LABEL_EN, rows_table
from .render import CAT_LABEL
from .version import VERSION

PROTOCOLS = ("2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05")
INSTRUCTIONS = (
    "PanelAtlas documents electrical distribution boards (German: Stromkreisverteiler) true to scale: the enclosure with its "
    "DIN-rail rows, the devices on each row (MCBs/LS-Schalter, RCDs/FI, RCBOs, surge protection, meters, relays, terminals …) "
    "and per circuit its designation (e.g. F3), function (what it feeds, e.g. 'Steckdosen Küche'), room, phase and the RCD it "
    "sits behind. Boards are organised in profiles (one per house or customer). Call list_profiles first, then list_boards "
    "or find_circuits. Widths are given in modules (TE, 17.5 mm). All tools are read-only. Answer in the user's language.")

ID = lambda d: {"type": "integer", "description": d}  # noqa: E731
TOOLS = [
    dict(name="list_profiles", title="Profiles",
         description="List the profiles (one per house or customer) this token can read, with id, name and number of distribution boards.",
         inputSchema={"type": "object", "properties": {}}),
    dict(name="list_boards", title="Distribution boards",
         description="Distribution boards of a profile: id, name, location, enclosure, number of devices, used and free modules (TE) "
                     "and how many errors/warnings the board check reports.",
         inputSchema={"type": "object", "properties": {"profile_id": ID("Profile id from list_profiles")}, "required": ["profile_id"]}),
    dict(name="get_board", title="Board details",
         description="Full layout of one distribution board: enclosure, every DIN-rail row with used/free modules and its devices from left "
                     "to right (position, designation, function, room, device, rating, poles, phase, RCD it is assigned to, width, note) "
                     "plus the results of the board check (overfilled rows, missing RCD, unassigned phase …).",
         inputSchema={"type": "object", "properties": {"board_id": ID("Board id from list_boards or find_circuits")}, "required": ["board_id"]}),
    dict(name="find_circuits", title="Find circuits",
         description="Search circuits and devices across all boards (or one profile) by designation (F3), function ('Küche', 'Rollladen'), "
                     "room, article number (S201-B16), manufacturer or note. Answers questions like 'which breaker feeds the kitchen "
                     "sockets?' or 'where are 30 mA RCDs installed?'.",
         inputSchema={"type": "object", "properties": {
             "query": {"type": "string", "description": "Free text, e.g. 'Küche', 'F12', 'B16', 'Rollladen'"},
             "profile_id": ID("Only this profile (optional)"),
             "category": {"type": "string", "description": "Only this device category: ls (MCB), rcd, rcbo, afdd, spd, switch, relay, meter, terminal, other"},
             "limit": {"type": "integer", "description": "Max rows (default 50, max 300)"}}, "required": ["query"]}),
    dict(name="board_problems", title="Board check",
         description="Open findings of the board check for all boards of a profile (or all profiles): overfilled rows, devices covered by the "
                     "meter, circuits without RCD, wrong RCD rating, missing phase or label. Findings the user marked as ignored are left out.",
         inputSchema={"type": "object", "properties": {"profile_id": ID("Only this profile (optional)"),
                                                        "include_info": {"type": "boolean", "description": "Also list hints of level 'info' (default false)"}}}),
    dict(name="search_catalog", title="Search catalog",
         description="Search the device and enclosure catalog (manufacturer, series, article, name): width in modules, poles, rated current, "
                     "characteristic, RCD sensitivity; enclosures with rows and modules per row. Useful to plan which devices fit.",
         inputSchema={"type": "object", "properties": {
             "query": {"type": "string", "description": "Free text, e.g. 'S201-B16', 'Hager FI', 'Shelly'"},
             "kind": {"type": "string", "enum": ["device", "enclosure"], "description": "Only devices or only enclosures"},
             "category": {"type": "string", "description": "Only this device category (ls, rcd, rcbo, afdd, spd, switch, relay, meter, terminal, other)"},
             "limit": {"type": "integer", "description": "Max rows (default 30, max 200)"}}}),
]
for _t in TOOLS:
    _t["annotations"] = {"readOnlyHint": True, "openWorldHint": False}

TE = 17.5


class ToolError(Exception):
    pass


ERR_EN = {
    "profile_id fehlt – zuerst list_profiles aufrufen": "profile_id missing – call list_profiles first",
    "board_id fehlt – zuerst list_boards aufrufen": "board_id missing – call list_boards first",
    "Dieses API-Token gilt nur für ein anderes Profil": "This API token is limited to another profile",
    "Profil nicht gefunden": "Profile not found",
    "Verteiler nicht gefunden": "Board not found",
    "query fehlt": "query missing",
}


def _db():
    from .main import db  # spät importieren (main importiert dieses Modul)
    return db()


def _int(v, msg):
    try:
        return int(v)
    except (TypeError, ValueError):
        raise ToolError(msg)


def _limit(args, default, top):
    try:
        return max(1, min(top, int(args.get("limit") or default)))
    except (TypeError, ValueError):
        return default


def _profiles(c, tok, pid=None):
    """Profile, die das Token sehen darf (optional nur eines)."""
    if pid is not None and tok.get("profile_id") and tok["profile_id"] != pid:
        raise ToolError("Dieses API-Token gilt nur für ein anderes Profil")
    want = pid or tok.get("profile_id")
    rows = c.execute("SELECT * FROM profiles" + (" WHERE id=?" if want else "") + " ORDER BY name COLLATE NOCASE", (want,) if want else ()).fetchall()
    if want and not rows:
        raise ToolError("Profil nicht gefunden")
    return rows


def _board(c, tok, bid):
    r = c.execute("SELECT c.*, p.name AS pname FROM configs c JOIN profiles p ON p.id = c.profile_id WHERE c.id=?", (bid,)).fetchone()
    if not r or (tok.get("profile_id") and tok["profile_id"] != r["profile_id"]):
        raise ToolError("Verteiler nicht gefunden")
    return r


def _clean(d):
    return {k: v for k, v in d.items() if v not in (None, "", [], {})}


def _rating(r):
    """Kurzangabe wie B16, 40 A / 30 mA."""
    cur = r.get("current") or ""
    if r.get("cat") in ("ls", "rcbo", "afdd") and r.get("char") and cur:
        s = f"{r['char']}{cur:g}" if isinstance(cur, (int, float)) else f"{r['char']}{cur}"
    else:
        s = f"{cur:g} A" if isinstance(cur, (int, float)) else (f"{cur} A" if cur else "")
    ma = r.get("rcd_ma")
    if ma:
        ma = f"{ma:g}" if isinstance(ma, (int, float)) else str(ma)
        s = f"{s} / {ma} mA" if s else f"{ma} mA"
    return s or None


def _circuit(r, lang):
    return _clean(dict(row=r["reihe"], pos=r["pos"], designation=r["tag"], function=r["function"], room=r["room"],
                       device=" ".join(x for x in (r["manufacturer"], r["article"]) if x), name=r["name"],
                       category=r["category"], rating=_rating(r), poles=r["poles"] or None, phase=r["phase"],
                       rcd=r["rcd"], width_te=r["width_te"], note=r["note"], mark=r["mark"]))


def _checks(cfg, lang, include_info=True):
    tags = {i["id"]: (i.get("tag") or (i.get("dev") or {}).get("article") or "") for i in cfg.get("items", [])}
    return [_clean(dict(level=x["level"], text=x["text"], rule=x["norm"], devices=[tags.get(i, "") for i in x["items"] if tags.get(i)][:20]))
            for x in run_checks(cfg, lang) if not x["ignored"] and (include_info or x["level"] != "info")]


def _enclosure(e):
    return _clean(dict(product=" ".join(x for x in (e.get("manufacturer"), e.get("article")) if x), name=e.get("name"),
                       rows=e.get("rows"), te_per_row=e.get("te_per_row"), width_mm=e.get("width_mm"), height_mm=e.get("height_mm")))


# ------------------------------------------------------------------ Werkzeuge
def t_list_profiles(tok, args):
    with _db() as c:
        return [_clean(dict(id=p["id"], name=p["name"], password_protected=bool(p["pw_hash"]) or None,
                            boards=c.execute("SELECT COUNT(*) FROM configs WHERE profile_id=?", (p["id"],)).fetchone()[0]))
                for p in _profiles(c, tok)]


def t_list_boards(tok, args):
    pid = _int(args.get("profile_id"), "profile_id fehlt – zuerst list_profiles aufrufen")
    lang = tok.get("lang", "de")
    with _db() as c:
        p = _profiles(c, tok, pid)[0]
        rows = c.execute("SELECT * FROM configs WHERE profile_id=? ORDER BY name COLLATE NOCASE", (pid,)).fetchall()
    out = []
    for r in rows:
        cfg = json.loads(r["data"])
        st, ch = stats(cfg), run_checks(cfg, lang)
        out.append(_clean(dict(id=r["id"], name=r["name"], location=cfg.get("location"), enclosure=_enclosure(cfg.get("enclosure") or {}).get("product"),
                               devices=len(cfg.get("items", [])), used_te=st["used_te"], free_te=st["free_te"], total_te=st["total_te"],
                               errors=sum(1 for x in ch if x["level"] == "error" and not x["ignored"]),
                               warnings=sum(1 for x in ch if x["level"] == "warn" and not x["ignored"]), updated=r["updated"])))
    return dict(profile=p["name"], boards=out)


def t_get_board(tok, args):
    bid = _int(args.get("board_id"), "board_id fehlt – zuerst list_boards aufrufen")
    lang = tok.get("lang", "de")
    with _db() as c:
        r = _board(c, tok, bid)
    cfg = json.loads(r["data"])
    st = stats(cfg)
    circuits = [x for x in rows_table(cfg, lang)]
    rows = []
    for s in st["rows"]:
        rows.append(dict(row=s["idx"] + 1, used_te=s["used_te"], total_te=s["total_te"], free_te=round(s["total_te"] - s["used_te"], 2),
                         devices=[{k: v for k, v in _circuit(x, lang).items() if k != "row"} for x in circuits if x["reihe"] == s["idx"] + 1]))
    return _clean(dict(id=r["id"], name=r["name"], profile=r["pname"], location=cfg.get("location"), updated=r["updated"],
                       enclosure=_enclosure(cfg.get("enclosure") or {}), used_te=st["used_te"], free_te=st["free_te"], total_te=st["total_te"],
                       rows=rows, check=_checks(cfg, lang) or None))


def t_find_circuits(tok, args):
    q = str(args.get("query") or "").strip().lower()
    if not q:
        raise ToolError("query fehlt")
    cat = str(args.get("category") or "").strip().lower()
    pid = args.get("profile_id")
    pid = _int(pid, "profile_id fehlt – zuerst list_profiles aufrufen") if pid not in (None, "") else None
    lang = tok.get("lang", "de")
    hits = []
    with _db() as c:
        for p in _profiles(c, tok, pid):
            for r in c.execute("SELECT * FROM configs WHERE profile_id=? ORDER BY name COLLATE NOCASE", (p["id"],)):
                cfg = json.loads(r["data"])
                for x in rows_table(cfg, lang):
                    if x["cat"] == "blank" or (cat and x["cat"] != cat):
                        continue
                    hay = " ".join(str(v or "") for v in (x["tag"], x["function"], x["room"], x["manufacturer"], x["article"], x["name"],
                                                          x["note"], x["mark"], _rating(x))).lower()
                    if all(w in hay for w in q.split()):
                        hits.append(dict(board_id=r["id"], board=r["name"], profile=p["name"], **_circuit(x, lang)))
    lim = _limit(args, 50, 300)
    return dict(total=len(hits), circuits=hits[:lim], truncated=len(hits) > lim)


def t_board_problems(tok, args):
    pid = args.get("profile_id")
    pid = _int(pid, "profile_id fehlt – zuerst list_profiles aufrufen") if pid not in (None, "") else None
    lang = tok.get("lang", "de")
    out = []
    with _db() as c:
        for p in _profiles(c, tok, pid):
            for r in c.execute("SELECT * FROM configs WHERE profile_id=? ORDER BY name COLLATE NOCASE", (p["id"],)):
                f = _checks(json.loads(r["data"]), lang, bool(args.get("include_info")))
                if f:
                    out.append(dict(board_id=r["id"], board=r["name"], profile=p["name"], findings=f))
    return dict(boards_with_findings=len(out), boards=out)


def t_search_catalog(tok, args):
    q = str(args.get("query") or "").strip().lower()
    kind = str(args.get("kind") or "").strip().lower()
    cat = str(args.get("category") or "").strip().lower()
    labels = CAT_LABEL_EN if tok.get("lang") == "en" else CAT_LABEL
    out = []
    with _db() as c:
        rows = c.execute("SELECT * FROM catalog ORDER BY manufacturer COLLATE NOCASE, series, id").fetchall()
    for r in rows:
        d = json.loads(r["data"])
        if (kind and r["kind"] != kind) or (cat and d.get("category") != cat):
            continue
        hay = " ".join(str(x or "") for x in (r["manufacturer"], r["series"], r["article"], r["name"], d.get("order_no"))).lower()
        if q and not all(w in hay for w in q.split()):
            continue
        base = dict(id=r["id"], kind=r["kind"], manufacturer=r["manufacturer"], series=r["series"], article=r["article"], name=r["name"],
                    custom=bool(r["custom"]) or None, verified=False if d.get("verified") is False else None, note=d.get("note"))
        if r["kind"] == "device":
            w = d.get("width_mm") or 0
            base.update(category=labels.get(d.get("category"), d.get("category")), width_te=round(w / TE, 2) if w else None, width_mm=w or None,
                        poles=d.get("poles"), current_a=d.get("current_a"), characteristic=d.get("characteristic"), rcd_ma=d.get("rcd_ma"),
                        rcd_type=d.get("rcd_type"))
        else:
            base.update(rows=d.get("rows"), te_per_row=d.get("te_per_row"), width_mm=d.get("width_mm"), height_mm=d.get("height_mm"),
                        mount=d.get("mount"))
        out.append(_clean(base))
    lim = _limit(args, 30, 200)
    return dict(total=len(out), items=out[:lim], truncated=len(out) > lim)


HANDLERS = {t["name"]: globals()[f"t_{t['name']}"] for t in TOOLS}


def call_tool(tok, name, args):
    """-> MCP-Ergebnis (content + isError)."""
    fn = HANDLERS.get(name)
    if not fn:
        raise KeyError(name)
    try:
        data = fn(tok, args if isinstance(args, dict) else {})
    except ToolError as ex:
        msg = str(ex)
        return dict(content=[dict(type="text", text=ERR_EN.get(msg, msg) if tok.get("lang") == "en" else msg)], isError=True)
    return dict(content=[dict(type="text", text=json.dumps(data, ensure_ascii=False, default=str))], isError=False)


def handle(tok, msg):
    """Eine JSON-RPC-Nachricht -> Antwort (dict) oder None bei Benachrichtigungen."""
    if not isinstance(msg, dict) or msg.get("jsonrpc") != "2.0" or not isinstance(msg.get("method"), str):
        return dict(jsonrpc="2.0", id=msg.get("id") if isinstance(msg, dict) else None, error=dict(code=-32600, message="Invalid Request"))
    mid, method, params = msg.get("id"), msg["method"], msg.get("params") or {}
    if "id" not in msg:  # Benachrichtigung (notifications/initialized, notifications/cancelled …)
        return None

    def ok(result):
        return dict(jsonrpc="2.0", id=mid, result=result)
    if method == "initialize":
        want = str(params.get("protocolVersion") or "")
        return ok(dict(protocolVersion=want if want in PROTOCOLS else PROTOCOLS[1],
                       capabilities=dict(tools=dict(listChanged=False)),
                       serverInfo=dict(name="panelatlas", title="PanelAtlas", version=VERSION), instructions=INSTRUCTIONS))
    if method == "ping":
        return ok({})
    if method == "tools/list":
        return ok(dict(tools=TOOLS))
    if method == "tools/call":
        try:
            return ok(call_tool(tok, params.get("name"), params.get("arguments") or {}))
        except KeyError:
            return dict(jsonrpc="2.0", id=mid, error=dict(code=-32602, message=f"Unknown tool: {params.get('name')}"))
    if method in ("resources/list", "prompts/list"):
        return ok({method.split("/")[0]: []})
    return dict(jsonrpc="2.0", id=mid, error=dict(code=-32601, message=f"Method not found: {method}"))
