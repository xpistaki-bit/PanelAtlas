"""MCP-Server (Model Context Protocol) für KI-Assistenten.

Lesen mit jedem Token; die schreibenden Werkzeuge (Verteiler anlegen, Geräte hinzufügen, beschriften, verschieben, entfernen)
sieht und darf nur ein Token mit Berechtigung „write“. Profile und Verteiler löschen geht nie über den MCP-Server.
Jede Änderung zählt die Revision der Konfiguration hoch; ein offener Editor merkt das und lädt neu, statt zu überschreiben.

Erreichbar unter POST /mcp (Streamable HTTP, zustandslos: jede Anfrage bekommt eine JSON-Antwort, kein SSE-Strom).
Anmeldung nur mit einem API-Token (Authorization: Bearer pa_…), angelegt unter Einstellungen → KI-Assistenten (MCP).
Ein Token gilt für alle Profile oder nur für eines.

Beispiel Claude Code:
    claude mcp add --transport http panelatlas http://panelatlas.local:8080/mcp --header "Authorization: Bearer pa_…"
"""
import json
import uuid

from fastapi import HTTPException

from . import bom
from .checks import run_checks, stats
from .export import CAT_LABEL_EN, rows_table
from .render import CAT_LABEL, layout
from .version import VERSION

PROTOCOLS = ("2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05")
INSTRUCTIONS = (
    "PanelAtlas documents electrical distribution boards (German: Stromkreisverteiler) true to scale: the enclosure with its "
    "DIN-rail rows, the devices on each row (MCBs/LS-Schalter, RCDs/FI, RCBOs, surge protection, meters, relays, terminals …) "
    "and per circuit its designation (e.g. F3), function (what it feeds, e.g. 'Steckdosen Küche'), room, phase and the RCD it "
    "sits behind. Boards are organised in profiles (one per house or customer). Call list_profiles first, then list_boards "
    "or find_circuits. Widths are given in modules (TE, 17.5 mm). Answer in the user's language.")
INSTR_READ = " All tools are read-only (this token has no write permission)."
INSTR_WRITE = (" This token may also change boards: create_board, update_board, add_device (from the catalog, see search_catalog), "
               "update_devices (designation, function, room, phase, RCD, note), move_device and remove_device. Rows and positions "
               "count from 1, from the left. Refer to devices by the id from get_board or by their designation (e.g. F3). Before "
               "removing or moving devices, tell the user what you are about to change. Deleting profiles or boards is not possible. "
               "If a device or enclosure is missing in the catalog, search_catalog first, then create it with create_catalog_item "
               "(dimensions from the manufacturer's data sheet; set verified=false and say so in note if they are estimated) and fix "
               "entries with update_catalog_item. Catalog entries cannot be deleted here.")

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
                     "plus supply, busbars, wires, the bill of materials (devices, plug-in bridges, adapters, busbars with article numbers) "
                     "and the results of the board check (overfilled rows, missing RCD, unassigned phase …).",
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

DEV = {"type": "string", "description": "Device id from get_board, or its designation (e.g. F3) if unique on the board"}
FIELDS = {
    "designation": {"type": "string", "description": "Designation/label, e.g. F3, Q1, K2"},
    "function": {"type": "string", "description": "What the circuit feeds, e.g. 'Steckdosen Küche', 'Rollläden EG'"},
    "room": {"type": "string", "description": "Room"},
    "phase": {"type": "string", "enum": ["", "L1", "L2", "L3", "L1-L3"], "description": "Phase (outer conductor); empty = not assigned"},
    "rcd": {"type": "string", "description": "RCD (FI) this circuit is behind: id or designation of an RCD on the same board; empty = none"},
    "note": {"type": "string", "description": "Free note"},
    "wires": {"type": "string", "description": "Conductors per terminal (MCB/RCBO/AFDD only), e.g. '2'"},
}
WRITE_TOOLS = [
    dict(name="create_profile", title="Create profile", description="Create a new profile (house or customer) without password. Needs a token for all profiles.",
         inputSchema={"type": "object", "properties": {"name": {"type": "string"}}, "required": ["name"]},
         annotations={"readOnlyHint": False, "destructiveHint": False, "idempotentHint": False, "openWorldHint": False}),
    dict(name="create_board", title="Create board",
         description="Create an empty distribution board in a profile from a catalog enclosure (find one with search_catalog kind=enclosure).",
         inputSchema={"type": "object", "properties": {"profile_id": ID("Profile id"), "name": {"type": "string", "description": "Name, e.g. 'UV Keller'"},
                                                        "enclosure_id": ID("Catalog id of the enclosure"), "location": {"type": "string", "description": "Where it is installed"}},
                      "required": ["profile_id", "name", "enclosure_id"]},
         annotations={"readOnlyHint": False, "destructiveHint": False, "idempotentHint": False, "openWorldHint": False}),
    dict(name="update_board", title="Rename board", description="Change name and/or location of a board.",
         inputSchema={"type": "object", "properties": {"board_id": ID("Board id"), "name": {"type": "string"}, "location": {"type": "string"}},
                      "required": ["board_id"]},
         annotations={"readOnlyHint": False, "destructiveHint": False, "idempotentHint": True, "openWorldHint": False}),
    dict(name="add_device", title="Add device",
         description="Put a catalog device on a DIN-rail row. Without position it goes to the right end of the row. Without designation the "
                     "next free one is used (F…, Q…, K…, P…, X…). An MCB without rcd is assigned to the last RCD on that row, like in the editor. "
                     "Returns the new device id and a warning if the row is now overfilled.",
         inputSchema={"type": "object", "properties": dict({"board_id": ID("Board id"), "catalog_id": ID("Catalog id of the device (search_catalog)"),
                                                            "row": ID("Row, from 1 (top)"), "position": ID("Position in the row, from 1 (left); default: append"),
                                                            "color": {"type": "string", "description": "Only for catalog entries with colour variants (e.g. Phoenix PTFIX, WAGO): "
                                                                      "colour code or name as listed in search_catalog (e.g. GY, BU, FE, blau)"}},
                                                           **FIELDS), "required": ["board_id", "catalog_id", "row"]},
         annotations={"readOnlyHint": False, "destructiveHint": False, "idempotentHint": False, "openWorldHint": False}),
    dict(name="update_devices", title="Label devices",
         description="Change designation, function, room, phase, RCD assignment, note or wires of one or more devices on a board in one step. "
                     "Only the fields given are changed; an empty string clears a field.",
         inputSchema={"type": "object", "properties": {"board_id": ID("Board id"), "updates": {
             "type": "array", "description": "One entry per device", "items": {"type": "object", "properties": dict({"device": DEV}, **FIELDS), "required": ["device"]}}},
             "required": ["board_id", "updates"]},
         annotations={"readOnlyHint": False, "destructiveHint": False, "idempotentHint": True, "openWorldHint": False}),
    dict(name="move_device", title="Move device", description="Move a device to another row and/or position (from 1, left). Devices to the right move up.",
         inputSchema={"type": "object", "properties": {"board_id": ID("Board id"), "device": DEV, "row": ID("Target row, from 1"),
                                                        "position": ID("Target position, from 1; default: end of the row")}, "required": ["board_id", "device", "row"]},
         annotations={"readOnlyHint": False, "destructiveHint": False, "idempotentHint": True, "openWorldHint": False}),
    dict(name="remove_device", title="Remove device",
         description="Remove a device from a board. Circuits assigned to it (if it is an RCD) lose that assignment.",
         inputSchema={"type": "object", "properties": {"board_id": ID("Board id"), "device": DEV}, "required": ["board_id", "device"]},
         annotations={"readOnlyHint": False, "destructiveHint": True, "idempotentHint": False, "openWorldHint": False}),
]
LOOK = {"type": "object", "description": "Drawn front of the device in the editor (optional)", "properties": {
    "actuator": {"type": "string", "enum": ["lever", "slide", "button", "rotary", "none"], "description": "Operating element"},
    "actuator_pos": {"type": "string", "enum": ["left", "center", "right"]},
    "actuator_color": {"type": "string", "enum": ["black", "grey", "white", "red", "blue", "green", "yellow", "orange"]},
    "symbol": {"type": "string", "enum": ["", "relay", "contactor", "timer", "bell", "transformer", "socket", "lamp"]},
    "led": {"type": "string", "enum": ["", "black", "grey", "white", "red", "blue", "green", "yellow", "orange"], "description": "Status LED colour, empty = none"},
    "text1": {"type": "string", "description": "Print on the front, line 1 (short)"},
    "text2": {"type": "string", "description": "Print on the front, line 2 (short)"},
    "window": {"type": "boolean", "description": "Inspection window"},
    "show_rating": {"type": "boolean", "description": "Print the rating (e.g. B16) on the front"}}}
CAT_PROPS = {
    "manufacturer": {"type": "string"}, "series": {"type": "string"}, "article": {"type": "string", "description": "Article / type number, unique per manufacturer"},
    "name": {"type": "string", "description": "Description, e.g. 'LS-Schalter B16, 1-polig, 6 kA'"},
    "note": {"type": "string", "description": "Hint, e.g. source of the dimensions"},
    "verified": {"type": "boolean", "description": "Dimensions checked against the data sheet (default true); false shows the entry as unchecked"},
    "order_no": {"type": "string", "description": "Order number / EAN"},
    "category": {"type": "string", "enum": ["ls", "rcd", "rcbo", "afdd", "spd", "switch", "relay", "meter", "terminal", "hlak", "blank", "other", "busbar", "accessory"],
                 "description": "Device only: ls=MCB, rcd=RCD, rcbo=RCBO, afdd=AFDD, spd=surge protection, switch, relay=switching device/smart home, meter, terminal, hlak=main terminal, blank, other"},
    "width_mm": {"type": "number", "description": "Width in mm (device: 17.5 per module; enclosure: outer width)"},
    "width_te": {"type": "number", "description": "Device only: width in modules (TE) instead of width_mm"},
    "height_mm": {"type": "number", "description": "Height in mm (device default 85)"},
    "depth_mm": {"type": "number"},
    "poles": {"type": "integer", "description": "Device only"}, "current_a": {"type": "number", "description": "Device only: rated current in A"},
    "characteristic": {"type": "string", "description": "Device only: B, C, D, K …"},
    "rcd_ma": {"type": "number", "description": "Device only: rated residual current in mA (RCD/RCBO)"}, "rcd_type": {"type": "string", "description": "Device only: A, F, B, AC …"},
    "color": {"type": "string", "enum": ["", "blue", "pe", "brown", "black", "red", "yellow", "green", "white", "violet", "pink", "orange"],
              "description": "Terminal only: grey (empty), blue (N), pe (green-yellow), brown, black, red, yellow, green, white, violet, pink, orange"},
    "look": LOOK,
    "rows": {"type": "integer", "description": "Enclosure only: number of DIN-rail rows"}, "fields": {"type": "integer", "description": "Enclosure only: fields side by side (default 1)"},
    "te_per_row": {"type": "integer", "description": "Enclosure only: modules per row and field"}, "row_pitch_mm": {"type": "number", "description": "Enclosure only: row spacing (default 125)"},
    "mount": {"type": "string", "enum": ["AP", "UP", "HW"], "description": "Enclosure only: surface (AP), flush (UP), cavity wall (HW)"},
}
WRITE_TOOLS += [
    dict(name="create_catalog_item", title="Create catalog entry",
         description="Add a device or enclosure to the catalog so it can be placed with add_device / create_board. Device: needs article, "
                     "category and width (width_mm or width_te). Enclosure: needs article, width_mm, height_mm, rows and te_per_row. "
                     "Fails if manufacturer + article already exist (then use update_catalog_item). Needs a token for all profiles.",
         inputSchema={"type": "object", "properties": dict({"kind": {"type": "string", "enum": ["device", "enclosure"]}}, **CAT_PROPS),
                      "required": ["kind", "article"]},
         annotations={"readOnlyHint": False, "destructiveHint": False, "idempotentHint": False, "openWorldHint": False}),
    dict(name="update_catalog_item", title="Change catalog entry",
         description="Change fields of a catalog entry (id from search_catalog). Only the given fields change; look is merged. Boards that already "
                     "use the device keep their copy; new placements use the changed data. Needs a token for all profiles.",
         inputSchema={"type": "object", "properties": dict({"catalog_id": ID("Catalog id")}, **CAT_PROPS), "required": ["catalog_id"]},
         annotations={"readOnlyHint": False, "destructiveHint": False, "idempotentHint": True, "openWorldHint": False}),
]
WRITE_NAMES = {t["name"] for t in WRITE_TOOLS}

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
    "Dieses API-Token darf nur lesen": "This API token is read-only",
    "Gerät nicht gefunden": "Device not found",
    "Kennzeichnung ist mehrfach vergeben – bitte die Geräte-ID aus get_board angeben": "Designation is used more than once – please give the device id from get_board",
    "Reihe gibt es in diesem Schrank nicht": "This enclosure has no such row",
    "Katalogeintrag ist kein Gerät": "Catalog entry is not a device",
    "Katalogeintrag ist kein Schrank": "Catalog entry is not an enclosure",
    "FI nicht gefunden (Kennzeichnung oder ID eines FI-Schutzschalters auf diesem Verteiler)": "RCD not found (designation or id of an RCD on this board)",
    "Außenleiter muss L1, L2, L3, L1-L3 oder leer sein": "Phase must be L1, L2, L3, L1-L3 or empty",
    "Name fehlt": "Name missing",
    "Mit diesem Token nur für ein Profil nicht möglich": "Not possible with a token limited to one profile",
    "updates fehlt": "updates missing",
    "Art muss device oder enclosure sein": "kind must be device or enclosure",
    "Artikelnummer fehlt": "article missing",
    "Breite fehlt (width_mm oder width_te)": "Width missing (width_mm or width_te)",
    "Schrank braucht width_mm, height_mm, rows und te_per_row": "Enclosure needs width_mm, height_mm, rows and te_per_row",
    "Katalogeintrag nicht gefunden": "Catalog entry not found",
    "Mit diesem Token nur für ein Profil nicht möglich (der Katalog gilt für alle Profile)": "Not possible with a token limited to one profile (the catalog is shared by all profiles)",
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


# ------------------------------------------------------------------ Schreiben
PREFIX_TAG = {"ls": "F", "rcd": "F", "rcbo": "F", "afdd": "F", "spd": "F", "switch": "Q", "relay": "K", "hlak": "X", "meter": "P"}
PHASES = ("", "L1", "L2", "L3", "L1-L3")
TEXT = ("function", "room", "note", "wires")


def _write(tok):
    if tok.get("scope") != "write":
        raise ToolError("Dieses API-Token darf nur lesen")


def _load(c, tok, args):
    r = _board(c, tok, _int(args.get("board_id"), "board_id fehlt – zuerst list_boards aufrufen"))
    return r, json.loads(r["data"])


def _store(c, r, cfg, name=None):
    from .main import normalize, store_config
    try:
        data = json.dumps(normalize(cfg), ensure_ascii=False)
    except HTTPException as ex:
        raise ToolError(str(ex.detail))
    store_config(c, r["id"], name or r["name"], data)


def _item(cfg, ref):
    ref = str(ref or "").strip()
    if not ref:
        raise ToolError("Gerät nicht gefunden")
    for it in cfg["items"]:
        if it.get("id") == ref:
            return it
    hits = [it for it in cfg["items"] if (it.get("tag") or "").strip().lower() == ref.lower()]
    if len(hits) > 1:
        raise ToolError("Kennzeichnung ist mehrfach vergeben – bitte die Geräte-ID aus get_board angeben")
    if not hits:
        raise ToolError("Gerät nicht gefunden")
    return hits[0]


def _row(cfg, v):
    n = len(layout(cfg)["rows"])
    r = _int(v, "Reihe gibt es in diesem Schrank nicht") - 1
    if not 0 <= r < n:
        raise ToolError("Reihe gibt es in diesem Schrank nicht")
    return r


def _place(cfg, it, row, position=None):
    """Gerät in Reihe row (0-basiert) an Position (1-basiert, None = hinten) einsortieren."""
    items = cfg["items"]
    if it in items:
        items.remove(it)
    it["row"] = row
    in_row = [i for i in items if i.get("row", 0) == row]
    k = None if position in (None, "") else _int(position, "Reihe gibt es in diesem Schrank nicht") - 1
    if k is None or k >= len(in_row):
        items.append(it)
    else:
        items.insert(items.index(in_row[max(0, k)]), it)


def _next_tag(cfg, cat):
    pre = PREFIX_TAG.get(cat)
    if not pre:
        return ""
    import re
    nums = [int(m.group(1)) for m in (re.match(rf"^{pre}(\d+)$", i.get("tag") or "") for i in cfg["items"]) if m]
    return f"{pre}{(max(nums) if nums else 0) + 1}"


def _auto_phase(cfg, it):
    rc = next((i for i in cfg["items"] if i.get("id") == it.get("rcd_id")), None)
    if not rc or (rc["dev"].get("poles") or 2) < 3 or rc.get("auto_phase") is False:
        return
    if (it["dev"].get("poles") or 1) >= 3:
        it["phase"] = "L1-L3"
        return
    n = sum(1 for i in cfg["items"] if i is not it and i.get("rcd_id") == rc["id"] and (i["dev"].get("poles") or 1) < 3)
    it["phase"] = ["L1", "L2", "L3"][n % 3]


def _apply(cfg, it, f):
    """Felder aus dem Werkzeugaufruf auf ein Gerät übertragen (nur übergebene Felder)."""
    if "designation" in f:
        it["tag"] = str(f["designation"] or "").strip()[:40]
    for k in TEXT:
        if k in f:
            it[k] = str(f[k] or "").strip()[:300]
    if "phase" in f:
        ph = str(f["phase"] or "").strip().upper().replace("–", "-")
        if ph not in PHASES:
            raise ToolError("Außenleiter muss L1, L2, L3, L1-L3 oder leer sein")
        it["phase"] = ph
    if "rcd" in f:
        ref = str(f["rcd"] or "").strip()
        if not ref:
            it["rcd_id"] = ""
        else:
            try:
                rc = _item(cfg, ref)
            except ToolError:
                rc = None
            if not rc or rc["dev"].get("category") != "rcd" or rc is it:
                raise ToolError("FI nicht gefunden (Kennzeichnung oder ID eines FI-Schutzschalters auf diesem Verteiler)")
            it["rcd_id"] = rc["id"]


def _result(cfg, lang, **extra):
    over = [dict(row=s["idx"] + 1, used_te=s["used_te"], total_te=s["total_te"]) for s in stats(cfg)["rows"] if s["used_te"] > s["total_te"] + 0.01]
    out = dict(ok=True, **extra)
    if over:
        out["warning"] = ("Row overfilled – the devices do not fit on the DIN rail: " if lang == "en" else
                          "Reihe überbelegt – die Geräte passen nicht auf die Hutschiene: ") + \
            ", ".join(f"{o['row']} ({o['used_te']:g}/{o['total_te']:g} TE)" for o in over)
    return out


def t_create_profile(tok, args):
    from .main import now
    if tok.get("profile_id"):
        raise ToolError("Mit diesem Token nur für ein Profil nicht möglich")
    name = str(args.get("name") or "").strip()[:120]
    if not name:
        raise ToolError("Name fehlt")
    with _db() as c:
        cur = c.execute("INSERT INTO profiles(name, pw_hash, created) VALUES(?,?,?)", (name, None, now()))
        return dict(ok=True, profile_id=cur.lastrowid)


def t_create_board(tok, args):
    from .main import cat_row, normalize, now, set_setting
    import time
    pid = _int(args.get("profile_id"), "profile_id fehlt – zuerst list_profiles aufrufen")
    name = str(args.get("name") or "").strip()[:120]
    if not name:
        raise ToolError("Name fehlt")
    with _db() as c:
        _profiles(c, tok, pid)
        e = c.execute("SELECT * FROM catalog WHERE id=?", (_int(args.get("enclosure_id"), "Katalogeintrag ist kein Schrank"),)).fetchone()
        if not e or e["kind"] != "enclosure":
            raise ToolError("Katalogeintrag ist kein Schrank")
        cfg = normalize(dict(enclosure=cat_row(e), items=[], location=str(args.get("location") or "").strip()[:200]))
        cur = c.execute("INSERT INTO configs(profile_id, name, data, updated) VALUES(?,?,?,?)", (pid, name, json.dumps(cfg, ensure_ascii=False), now()))
        set_setting(c, "last_change", time.time())
        return dict(ok=True, board_id=cur.lastrowid, rows=len(layout(cfg)["rows"]), te_per_row=cfg["enclosure"].get("te_per_row"))


def t_update_board(tok, args):
    with _db() as c:
        r, cfg = _load(c, tok, args)
        if "location" in args:
            cfg["location"] = str(args.get("location") or "").strip()[:200]
        name = str(args.get("name") or "").strip()[:120] or None
        _store(c, r, cfg, name)
    return dict(ok=True)


def t_add_device(tok, args):
    from .main import cat_row
    lang = tok.get("lang", "de")
    with _db() as c:
        r, cfg = _load(c, tok, args)
        e = c.execute("SELECT * FROM catalog WHERE id=?", (_int(args.get("catalog_id"), "Katalogeintrag ist kein Gerät"),)).fetchone()
        if not e or e["kind"] != "device":
            raise ToolError("Katalogeintrag ist kein Gerät")
        d = cat_row(e)
        for k in ("id", "kind", "custom"):
            d.pop(k, None)
        if d.get("category") in ("busbar", "accessory"):
            raise ToolError("Phasenschienen und Zubehör werden nicht auf die Hutschiene gesetzt")
        want = str(args.get("color") or "").strip().lower()
        if want:
            v = next((v for v in d.get("variants") or [] if want in (str(v.get("code", "")).lower(), str(v.get("label", "")).lower(),
                                                                        str(v.get("color", "")).lower(), str(v.get("article", "")).lower())), None)
            if not v:
                raise ToolError("Diese Farbe gibt es für den Katalogeintrag nicht")
            d["color"], d["article"] = v["color"], v["article"]
        row = _row(cfg, args.get("row"))
        it = dict(id=uuid.uuid4().hex[:10], row=row, dev=d, tag=_next_tag(cfg, d.get("category")), function="", room="", phase="", rcd_id="", note="")
        _place(cfg, it, row, args.get("position"))
        if d.get("category") == "ls" and "rcd" not in args:
            rc = next((i for i in reversed(cfg["items"]) if i.get("row") == row and i["dev"].get("category") == "rcd" and i is not it), None)
            if rc:
                it["rcd_id"] = rc["id"]
                _auto_phase(cfg, it)
        _apply(cfg, it, {k: args[k] for k in FIELDS if k in args})
        _store(c, r, cfg)
    pos = next(x["pos"] for x in rows_table(cfg, lang) if x["id"] == it["id"])
    return _result(cfg, lang, device_id=it["id"], designation=it["tag"] or None, row=row + 1, position=pos)


def t_update_devices(tok, args):
    ups = args.get("updates")
    if isinstance(ups, dict):
        ups = [ups]
    if not isinstance(ups, list) or not ups:
        raise ToolError("updates fehlt")
    with _db() as c:
        r, cfg = _load(c, tok, args)
        changed = []
        for u in ups[:300]:
            if not isinstance(u, dict):
                continue
            it = _item(cfg, u.get("device"))
            _apply(cfg, it, {k: u[k] for k in FIELDS if k in u})
            changed.append(it["tag"] or it["id"])
        _store(c, r, cfg)
    return dict(ok=True, changed=changed)


def t_move_device(tok, args):
    lang = tok.get("lang", "de")
    with _db() as c:
        r, cfg = _load(c, tok, args)
        it = _item(cfg, args.get("device"))
        row = _row(cfg, args.get("row"))
        _place(cfg, it, row, args.get("position"))
        _store(c, r, cfg)
    pos = next(x["pos"] for x in rows_table(cfg, lang) if x["id"] == it["id"])
    return _result(cfg, lang, device=it["tag"] or it["id"], row=row + 1, position=pos)


def t_remove_device(tok, args):
    with _db() as c:
        r, cfg = _load(c, tok, args)
        it = _item(cfg, args.get("device"))
        cfg["items"] = [i for i in cfg["items"] if i is not it]
        freed = []
        for i in cfg["items"]:
            if i.get("rcd_id") == it["id"]:
                i["rcd_id"] = ""
                freed.append(i.get("tag") or i["id"])
        _store(c, r, cfg)
    d = it["dev"]
    return _clean(dict(ok=True, removed=" ".join(x for x in (it.get("tag"), d.get("manufacturer"), d.get("article")) if x),
                       unassigned_from_rcd=freed or None))


# ------------------------------------------------------------------ Katalog schreiben
LOOK_ENUM = {k: v["enum"] for k, v in LOOK["properties"].items() if "enum" in v}
CAT_ENUM = {k: CAT_PROPS[k]["enum"] for k in ("category", "color", "mount")}


def _num(args, k, lo, hi, integer=False):
    v = args.get(k)
    if v in (None, ""):
        return None
    try:
        v = float(str(v).replace(",", "."))
    except ValueError:
        raise ToolError(f"{k}: Zahl erwartet")
    if not lo <= v <= hi:
        raise ToolError(f"{k}: Wert außerhalb {lo:g}–{hi:g}")
    return int(round(v)) if integer else round(v, 2)


def _look(old, new):
    if not isinstance(new, dict):
        return old
    look = dict(old or {})
    for k, v in new.items():
        if k in LOOK_ENUM:
            v = str(v or "")
            if v not in LOOK_ENUM[k]:
                raise ToolError(f"look.{k}: erlaubt sind {', '.join(x or '(leer)' for x in LOOK_ENUM[k])}")
            look[k] = v
        elif k in ("text1", "text2"):
            look[k] = str(v or "").strip()[:14]
        elif k in ("window", "show_rating"):
            look[k] = bool(v)
    return look


def _cat_data(kind, args, data):
    """Übergebene Felder geprüft in data (dict des Katalogeintrags) übernehmen."""
    for k in ("category", "color", "mount"):
        if k in args:
            v = str(args[k] or "").strip()
            v = v.upper() if k == "mount" else v.lower()
            if v not in CAT_ENUM[k]:
                raise ToolError(f"{k}: erlaubt sind {', '.join(x or '(leer)' for x in CAT_ENUM[k])}")
            data[k] = v
    for k in ("note", "order_no", "characteristic", "rcd_type"):
        if k in args:
            data[k] = str(args[k] or "").strip()[:300 if k == "note" else 40]
    if "verified" in args:
        data["verified"] = bool(args["verified"])
    if kind == "device":
        w = _num(args, "width_mm", 2, 400)
        te = _num(args, "width_te", 0.25, 24)
        if w or te:
            data["width_mm"] = w or round(te * TE, 2)
        for k, lo, hi, i in (("height_mm", 10, 400, False), ("depth_mm", 10, 300, False), ("poles", 1, 5, True), ("current_a", 0, 6300, False),
                             ("rcd_ma", 1, 3000, False)):
            if k in args:
                data[k] = _num(args, k, lo, hi, i)
        if "look" in args:
            data["look"] = _look(data.get("look"), args["look"])
    else:
        for k, lo, hi, i in (("width_mm", 100, 3000, False), ("height_mm", 100, 3000, False), ("depth_mm", 30, 1000, False), ("rows", 1, 30, True),
                             ("fields", 1, 10, True), ("te_per_row", 1, 60, True), ("row_pitch_mm", 60, 400, False)):
            if k in args:
                data[k] = _num(args, k, lo, hi, i)
    return data


def _cat_out(c, iid):
    from .main import cat_row
    d = cat_row(c.execute("SELECT * FROM catalog WHERE id=?", (iid,)).fetchone())
    w = d.get("width_mm") or 0
    return _clean(dict(id=d["id"], kind=d["kind"], manufacturer=d["manufacturer"], series=d["series"], article=d["article"], name=d["name"],
                       category=d.get("category"), width_mm=w or None, width_te=round(w / TE, 2) if d["kind"] == "device" and w else None,
                       height_mm=d.get("height_mm"), poles=d.get("poles"), current_a=d.get("current_a"), characteristic=d.get("characteristic"),
                       rcd_ma=d.get("rcd_ma"), rows=d.get("rows"), te_per_row=d.get("te_per_row"), verified=d.get("verified"), look=d.get("look")))


def _cat_guard(tok):
    if tok.get("profile_id"):
        raise ToolError("Mit diesem Token nur für ein Profil nicht möglich (der Katalog gilt für alle Profile)")


def t_create_catalog_item(tok, args):
    import time

    from .main import set_setting
    _cat_guard(tok)
    kind = str(args.get("kind") or "").strip().lower()
    if kind not in ("device", "enclosure"):
        raise ToolError("Art muss device oder enclosure sein")
    art = str(args.get("article") or "").strip()[:80]
    if not art:
        raise ToolError("Artikelnummer fehlt")
    man = str(args.get("manufacturer") or "").strip()[:80]
    base = dict(category="other", height_mm=85, poles=1, verified=True, source="MCP") if kind == "device" else \
        dict(fields=1, row_pitch_mm=125, mount="AP", verified=True, source="MCP")
    data = _cat_data(kind, args, base)
    if kind == "device" and not data.get("width_mm"):
        raise ToolError("Breite fehlt (width_mm oder width_te)")
    if kind == "enclosure" and not all(data.get(k) for k in ("width_mm", "height_mm", "rows", "te_per_row")):
        raise ToolError("Schrank braucht width_mm, height_mm, rows und te_per_row")
    with _db() as c:
        old = c.execute("SELECT id FROM catalog WHERE kind=? AND lower(manufacturer)=lower(?) AND lower(article)=lower(?)", (kind, man, art)).fetchone()
        if old:
            raise ToolError(f"Eintrag gibt es schon (catalog_id {old['id']}) – zum Ändern update_catalog_item benutzen")
        cur = c.execute("INSERT INTO catalog(kind, manufacturer, series, article, name, data, custom) VALUES(?,?,?,?,?,?,1)",
                        (kind, man, str(args.get("series") or "").strip()[:80], art, str(args.get("name") or "").strip()[:200],
                         json.dumps(data, ensure_ascii=False)))
        set_setting(c, "last_change", time.time())
        return dict(ok=True, item=_cat_out(c, cur.lastrowid))


def t_update_catalog_item(tok, args):
    import time

    from .main import set_setting
    _cat_guard(tok)
    iid = _int(args.get("catalog_id"), "Katalogeintrag nicht gefunden")
    with _db() as c:
        r = c.execute("SELECT * FROM catalog WHERE id=?", (iid,)).fetchone()
        if not r:
            raise ToolError("Katalogeintrag nicht gefunden")
        data = _cat_data(r["kind"], args, json.loads(r["data"]))
        vals = {k: str(args[k] or "").strip()[:200 if k == "name" else 80] if k in args else r[k] for k in ("manufacturer", "series", "article", "name")}
        if not vals["article"]:
            raise ToolError("Artikelnummer fehlt")
        dup = c.execute("SELECT id FROM catalog WHERE kind=? AND lower(manufacturer)=lower(?) AND lower(article)=lower(?) AND id<>?",
                        (r["kind"], vals["manufacturer"], vals["article"], iid)).fetchone()
        if dup:
            raise ToolError(f"Eintrag gibt es schon (catalog_id {dup['id']}) – zum Ändern update_catalog_item benutzen")
        c.execute("UPDATE catalog SET manufacturer=?, series=?, article=?, name=?, data=? WHERE id=?",
                  (vals["manufacturer"], vals["series"], vals["article"], vals["name"], json.dumps(data, ensure_ascii=False), iid))
        set_setting(c, "last_change", time.time())
        return dict(ok=True, item=_cat_out(c, iid))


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
    return _clean(dict(id=r["id"], row=r["reihe"], pos=r["pos"], designation=r["tag"], function=r["function"], room=r["room"],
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
                       rows=rows, supply=cfg.get("feed") or None, busbars=_busbars(cfg) or None, wires=_wires(cfg) or None,
                       bill_of_materials=[{k: v for k, v in x.items() if v not in ("", None)} for x in bom.bom(cfg, lang == "en")] or None,
                       check=_checks(cfg, lang) or None))


def _who(cfg, tid):
    p = tid.split(":")
    if p[0] == "d":
        it = next((i for i in cfg.get("items", []) if i["id"] == p[1]), None)
        return f'{(it or {}).get("tag") or (it or {}).get("dev", {}).get("article") or "?"} {"top" if p[2][0] == "t" else "bottom"} pole {p[2][1:]}'
    if p[0] == "f":
        return f"supply {p[1]}"
    if p[0] == "pen":
        return f"{p[3].upper()} block {p[1]}"
    return f"busbar {p[1]} pole {p[-1][1:]}"


def _busbars(cfg):
    return [_clean(dict(article=b["dev"].get("article"), name=b["dev"].get("name"), row=b.get("row", 0) + 1,
                        orientation=b["dev"].get("orientation"), start_te=b.get("start_te"), length_te=b.get("length_te"),
                        side=b.get("side"), poles=b["dev"].get("pole_layout"))) for b in cfg.get("busbars") or []]


def _wires(cfg):
    return [_clean(dict(conductor=w.get("cond"), mm2=w.get("mm2"), a=_who(cfg, w["a"]), b=_who(cfg, w["b"]), note=w.get("note")))
            for w in cfg.get("wires") or []]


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
        var = d.get("variants") or []
        hay = " ".join(str(x or "") for x in (r["manufacturer"], r["series"], r["article"], r["name"], d.get("order_no"),
                                               *(v.get("article") for v in var))).lower()
        if q and not all(w in hay for w in q.split()):
            continue
        base = dict(id=r["id"], kind=r["kind"], manufacturer=r["manufacturer"], series=r["series"], article=r["article"], name=r["name"],
                    custom=bool(r["custom"]) or None, verified=False if d.get("verified") is False else None, note=d.get("note"))
        if r["kind"] == "device":
            w = d.get("width_mm") or 0
            base.update(category=labels.get(d.get("category"), d.get("category")), width_te=round(w / TE, 2) if w else None, width_mm=w or None,
                        poles=d.get("poles"), current_a=d.get("current_a"), characteristic=d.get("characteristic"), rcd_ma=d.get("rcd_ma"),
                        rcd_type=d.get("rcd_type"),
                        colors=[f'{v.get("code")} ({v.get("label")}): {v.get("article")}' for v in var] or None)
        else:
            base.update(rows=d.get("rows"), te_per_row=d.get("te_per_row"), width_mm=d.get("width_mm"), height_mm=d.get("height_mm"),
                        mount=d.get("mount"))
        out.append(_clean(base))
    lim = _limit(args, 30, 200)
    return dict(total=len(out), items=out[:lim], truncated=len(out) > lim)


HANDLERS = {t["name"]: globals()[f"t_{t['name']}"] for t in TOOLS + WRITE_TOOLS}


def call_tool(tok, name, args):
    """-> MCP-Ergebnis (content + isError)."""
    fn = HANDLERS.get(name)
    if not fn:
        raise KeyError(name)
    try:
        if name in WRITE_NAMES:
            _write(tok)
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
                       serverInfo=dict(name="panelatlas", title="PanelAtlas", version=VERSION),
                       instructions=INSTRUCTIONS + (INSTR_WRITE if tok.get("scope") == "write" else INSTR_READ)))
    if method == "ping":
        return ok({})
    if method == "tools/list":
        return ok(dict(tools=TOOLS + (WRITE_TOOLS if tok.get("scope") == "write" else [])))
    if method == "tools/call":
        try:
            return ok(call_tool(tok, params.get("name"), params.get("arguments") or {}))
        except KeyError:
            return dict(jsonrpc="2.0", id=mid, error=dict(code=-32602, message=f"Unknown tool: {params.get('name')}"))
    if method in ("resources/list", "prompts/list"):
        return ok({method.split("/")[0]: []})
    return dict(jsonrpc="2.0", id=mid, error=dict(code=-32601, message=f"Method not found: {method}"))
