"""Verbindungen im Verteiler: Phasenschienen (cfg.busbars) und Kabel (cfg.wires).

Anschlusspunkte (Terminals) haben feste Kennungen:
  d:<item>:t<n> / d:<item>:b<n>   Gerät, Pol n oben / unten
  v:<schiene>:r<reihe>:p<n>       Abgriff einer vertikalen Phasenschiene in einer Reihe
  h:<schiene>:p<n>                Einspeisepunkt einer horizontalen Phasenschiene (linkes Ende)
  f:<ader>                        Ader der Einspeisung (L1, L2, L3, L, N, PE, PEN)
  pen:<lage>:<feld>:<pe|n>        PE/N-Klemmenblock
Phasenschienen liegen auf den Geräten. Ihre Stifte wechseln je Modul die Phase (z. B. L1 L2 L3 L1 …).
"""
import re
from html import escape

from .render import TE, CAP, layout, pen_positions

COND_COL = {"L1": "#7a4a22", "L2": "#2a2a2a", "L3": "#8f9499", "L": "#7a4a22", "N": "#2f6fd0", "PE": "pe", "PEN": "pe", "": "#5d4037"}
MIN_MM2 = ((16, 1.5), (20, 2.5), (25, 4), (32, 6), (40, 10), (63, 16), (80, 25), (100, 35), (125, 50))
PHASES = ("L1", "L2", "L3")


def esc(s):
    return escape(str(s or ""), quote=True)


def tokens(layout_str):
    return re.findall(r"PEN|PE|L\d|L|N", layout_str or "") or ["L"]


def pole_names(it):
    """Namen der Pole eines Geräts (von links)."""
    d = it["dev"]
    p = max(1, int(d.get("poles") or 1))
    cat = d.get("category")
    ph = it.get("phase") if it.get("phase") in PHASES else "L"
    if cat == "hlak":
        cols = d.get("pole_colors") or [d.get("color") or ""] * p
        out, k = [], 0
        for c in cols[:p]:
            if c in ("bl", "blue"):
                out.append("N")
            elif c == "pe":
                out.append("PE")
            else:
                out.append(PHASES[k] if p > 1 and k < 3 else "L")
                k += 1
        return out
    if cat == "terminal":
        return [{"blue": "N", "pe": "PE"}.get(d.get("color") or "", "")]
    if p >= 4:
        return ["L1", "L2", "L3", "N"] + [""] * (p - 4)
    if p == 3:
        return ["L1", "L2", "L3"]
    if p == 2:
        return [ph, "N"]
    return [ph]


def _dev_terms(o):
    it, d = o["item"], o["item"]["dev"]
    x, y, w, h = o["x"], o["y"], o["w"], o["h"]
    cat = d.get("category")
    names = pole_names(it)
    out = []
    if cat in ("terminal", "blank"):
        if cat == "blank":
            return out
        cx = x + w / 2
        out.append((f'd:{it["id"]}:t1', cx, y + min(4.0, h * 0.12), names[0], "top"))
        out.append((f'd:{it["id"]}:b1', cx, y + h - min(4.0, h * 0.12), names[0], "bottom"))
        return out
    if cat == "meter":
        yt, yb = y + 8, y + h - 8
    else:
        yt, yb = y + (h - CAP) / 4, y + h - (h - CAP) / 4
    n = len(names)
    for i, nm in enumerate(names):
        cx = x + (i + 0.5) * w / n
        out.append((f'd:{it["id"]}:t{i+1}', cx, yt, nm, "top"))
        out.append((f'd:{it["id"]}:b{i+1}', cx, yb, nm, "bottom"))
    return out


def _bus_geom(cfg, g, b):
    """Geometrie einer Phasenschiene oder None, wenn ihre Reihe fehlt."""
    rows = g["rows"]
    r = b.get("row", 0)
    row = g["by_idx"].get(r)
    if not row:
        return None
    d = b.get("dev") or {}
    toks = tokens(d.get("pole_layout"))
    if d.get("orientation") == "vertical":
        if row["r"] is None:
            return None
        span = max(1, int(d.get("rows_span") or 2))
        last = min(r + span - 1, row["field"] * g["n_rows"] + g["n_rows"] - 1)
        covered = list(range(r, last + 1))
        left = (b.get("side") or d.get("side") or "links") in ("left", "links")
        xs = [(row["x0"] - 10 - i * 2.6) if left else (row["x0"] + row["width"] + 10 + i * 2.6) for i in range(len(toks))]
        y0, y1 = rows[covered[0]]["cy"] - 36, rows[covered[-1]]["cy"] - 28
        return dict(kind="v", toks=toks, xs=xs, y0=y0, y1=y1, rows=covered)
    start = float(b.get("start_te") or 0)
    length = float(b.get("length_te") or d.get("modules") or (d.get("width_mm") or 12 * TE) / TE)
    top = (b.get("side") or "top") != "bottom"
    x0 = row["x0"] + start * TE
    yl = row["cy"] - CAP / 2 - (85 - CAP) / 4 if top else row["cy"] + CAP / 2 + (85 - CAP) / 4
    return dict(kind="h", toks=toks, x0=x0, x1=x0 + length * TE, y=yl, top=top, row=r, start=start, length=length)


def _feed_terms(cfg, g):
    f = cfg.get("feed") or {}
    if not f.get("phases"):
        return []
    W, H = g["W"], g["H"]
    three = str(f.get("phases")) == "3"
    cores = (["L1", "L2", "L3"] if three else ["L"]) + (["PEN"] if (f.get("system") or "TN-S") == "TN-C" else ["N", "PE"])
    side = f.get("side") or "left"
    cx = {"left": 40.0, "middle": W / 2, "right": W - 40.0}.get(side, 40.0)
    x0 = cx - (len(cores) - 1) * 2.4 / 2
    y = H - 12 if f.get("entry") == "bottom" else 12
    return [(f"f:{c}", x0 + i * 2.4, y, "L" if c == "L" else c, "feed") for i, c in enumerate(cores)]


def _pen_terms(cfg, g):
    out = []
    pos = pen_positions(cfg)
    H, pitch, n = g["H"], g["pitch"], g["n_rows"]
    for f in range(g["fields"]):
        first, last = g["rows"][f * n], g["rows"][f * n + n - 1]
        x0, rw = first["x0"], first["width"]
        half = rw / 2 - 3
        if "top" in pos:
            y = max(9.0, first["cy"] - 45 - 8 - 14) + 7
            out += [(f"pen:top:{f}:pe", x0 + half - 4, y, "PE", "pen"), (f"pen:top:{f}:n", x0 + rw - 4, y, "N", "pen")]
        if "bottom" in pos:
            y = min(H - 9 - 14, last["cy"] + pitch / 2 + 4) + 7
            out += [(f"pen:bottom:{f}:pe", x0 + half - 4, y, "PE", "pen"), (f"pen:bottom:{f}:n", x0 + rw - 4, y, "N", "pen")]
        if "middle" in pos and x0 - f * g["field_w"] >= 26:
            ln = min(140.0, H - 60)
            out += [(f"pen:middle:{f}:pe", f * g["field_w"] + 16, H / 2 - ln / 2 + 4, "PE", "pen"),
                    (f"pen:middle:{f}:n", (f + 1) * g["field_w"] - 16, H / 2 - ln / 2 + 4, "N", "pen")]
    return out


def terminals(cfg, g=None):
    """Alle Anschlusspunkte: {kennung: (x, y, leitername, art, reihe)}."""
    g = g or layout(cfg)
    out = {}
    for row in g["rows"]:
        for o in row["items"]:
            for tid, x, y, nm, kind in _dev_terms(o):
                out[tid] = (x, y, nm, kind, row["idx"])
    for b in cfg.get("busbars") or []:
        bg = _bus_geom(cfg, g, b)
        if not bg:
            continue
        if bg["kind"] == "v":
            for r in bg["rows"]:
                y = g["rows"][r]["cy"] - CAP / 2 - (85 - CAP) / 4
                for i, tk in enumerate(bg["toks"]):
                    out[f'v:{b["id"]}:r{r}:p{i+1}'] = (bg["xs"][i], y - i * 0.0, tk, "vbus", r)
        else:
            for i, tk in enumerate(bg["toks"]):
                y = bg["y"] - 2.4 - i * 1.7 if bg["top"] else bg["y"] + 2.4 + i * 1.7
                out[f'h:{b["id"]}:p{i+1}'] = (bg["x0"] - 2.5, y, tk, "hbus", bg["row"])
    for tid, x, y, nm, kind in _feed_terms(cfg, g) + _pen_terms(cfg, g):
        out[tid] = (x, y, nm, kind, None)
    return out


def bus_pins(cfg, g=None):
    """Welche Gerätepole auf welchem Stift einer horizontalen Phasenschiene liegen: [(schiene, item, pol, leiter_stift, leiter_pol)]."""
    g = g or layout(cfg)
    res = []
    for b in cfg.get("busbars") or []:
        bg = _bus_geom(cfg, g, b)
        if not bg or bg["kind"] != "h":
            continue
        row = g["by_idx"][bg["row"]]
        n = int(round(bg["length"]))
        for j in range(n):
            xm = bg["x0"] + (j + 0.5) * TE
            o = next((o for o in row["items"] if o["x"] <= xm < o["x"] + o["w"]), None)
            if not o or o["item"]["dev"].get("category") in ("terminal", "hlak", "meter", "blank"):
                continue
            names = pole_names(o["item"])
            k = min(len(names) - 1, int((xm - o["x"]) / (o["w"] / len(names))))
            res.append((b, o["item"], k, bg["toks"][j % len(bg["toks"])], names[k]))
    return res


def clean(cfg):
    """Entfernt Kabel zu Anschlusspunkten, die es nicht mehr gibt, und vervollständigt Leiter und Kennungen."""
    import uuid
    buses = [b for b in (cfg.get("busbars") or []) if isinstance(b, dict) and isinstance(b.get("dev"), dict)]
    for b in buses:
        b.setdefault("id", uuid.uuid4().hex[:10])
    cfg["busbars"] = buses
    wires = [w for w in (cfg.get("wires") or []) if isinstance(w, dict) and w.get("a") and w.get("b") and w.get("a") != w.get("b")]
    if wires:
        terms = terminals(cfg)
        keep = []
        for w in wires:
            if w["a"] not in terms or w["b"] not in terms:
                continue
            w.setdefault("id", uuid.uuid4().hex[:10])
            if not w.get("cond"):
                w["cond"] = terms[w["a"]][2] or terms[w["b"]][2] or ""
            keep.append(w)
        wires = keep
    cfg["wires"] = wires
    return cfg


def _wire_col(c):
    return COND_COL.get(c, COND_COL[""])


def _route(a, b, k, g):
    """Rechtwinkliger Verlauf von a nach b. a, b = (x, y, name, art, reihe)."""
    def chan(t):
        x, y, _, kind, _ = t
        if kind == "top":
            return y - 6 - k * 0.9
        if kind == "bottom":
            return y + 6 + k * 0.9
        return y
    ax, ay, bx, by = a[0], a[1], b[0], b[1]
    ca, cb = chan(a), chan(b)
    same = a[4] is not None and a[4] == b[4] and a[3] == b[3] and a[3] in ("top", "bottom")
    if same:
        return [(ax, ay), (ax, ca), (bx, ca), (bx, by)]
    # über eine Gasse am linken Rand des Felds
    row = g["by_idx"].get(a[4] if a[4] is not None else (b[4] if b[4] is not None else 0)) or g["rows"][0]
    lane = row["field"] * g["field_w"] + 7 + 2 + (k % 8) * 1.2
    if a[3] in ("feed", "pen") and b[3] in ("feed", "pen"):
        return [(ax, ay), (ax, ca), (bx, ca), (bx, by)]
    return [(ax, ay), (ax, ca), (lane, ca), (lane, cb), (bx, cb), (bx, by)]


def svg(cfg, g, advanced, hidden=()):
    """Phasenschienen (immer) und – in der erweiterten Ansicht – Kabel und Anschlusspunkte.
    hidden: ausgeblendete Reihen (ihre Geräte, Schienen und Kabel werden nicht gezeichnet)."""
    s = []
    for b in cfg.get("busbars") or []:
        bg = _bus_geom(cfg, g, b)
        if not bg or (bg["kind"] == "h" and bg["row"] in hidden) or (bg["kind"] == "v" and set(bg["rows"]) <= set(hidden)):
            continue
        d = b["dev"]
        s.append(f'<g class="busbar" data-bus="{esc(b["id"])}">')
        if bg["kind"] == "h":
            n = len(bg["toks"])
            for i, tk in enumerate(bg["toks"]):
                yy = bg["y"] - 2.4 - i * 1.7 if bg["top"] else bg["y"] + 2.4 + i * 1.7
                col = _wire_col(tk)
                s.append(f'<rect x="{bg["x0"]-1.5:.2f}" y="{yy-0.7:.2f}" width="{bg["x1"]-bg["x0"]+1.5:.2f}" height="1.4" fill="{"#3f9b3f" if col == "pe" else col}" stroke="#222" stroke-width="0.12"/>')
            hy0 = bg["y"] - 2.4 - (n - 1) * 1.7 - 1.6 if bg["top"] else bg["y"] + 1
            hy1 = bg["y"] - 1 if bg["top"] else bg["y"] + 2.4 + (n - 1) * 1.7 + 1.6
            s.append(f'<rect x="{bg["x0"]-2:.2f}" y="{hy0:.2f}" width="{bg["x1"]-bg["x0"]+3:.2f}" height="{hy1-hy0:.2f}" rx="0.8" fill="#f5f2e8" fill-opacity="0.35" stroke="#6d5f3a" stroke-width="0.3"/>')
            for j in range(int(round(bg["length"]))):
                tk = bg["toks"][j % n]
                col = _wire_col(tk)
                xm = bg["x0"] + (j + 0.5) * TE
                s.append(f'<circle cx="{xm:.2f}" cy="{bg["y"]:.2f}" r="1.3" fill="{"#3f9b3f" if col == "pe" else col}" stroke="#fff" stroke-width="0.3"/>'
                         f'<text x="{xm:.2f}" y="{(hy0 - 0.8) if bg["top"] else (hy1 + 2.8):.2f}" font-size="2.1" text-anchor="middle" fill="#5a4d2c">{tk}</text>')
            s.append(f'<text x="{bg["x1"]+1.5:.2f}" y="{bg["y"]+(-3 if bg["top"] else 4):.2f}" font-size="2.4" fill="#5a4d2c">{esc(b["dev"].get("article"))}</text>')
        else:
            for i, tk in enumerate(bg["toks"]):
                col = _wire_col(tk)
                s.append(f'<rect x="{bg["xs"][i]-0.8:.2f}" y="{bg["y0"]:.2f}" width="1.6" height="{bg["y1"]-bg["y0"]:.2f}" fill="{"#3f9b3f" if col == "pe" else col}" stroke="#222" stroke-width="0.12"/>')
            xa, xb = min(bg["xs"]) - 1.6, max(bg["xs"]) + 1.6
            s.append(f'<rect x="{xa:.2f}" y="{bg["y0"]-1:.2f}" width="{xb-xa:.2f}" height="{bg["y1"]-bg["y0"]+2:.2f}" rx="0.8" fill="#f5f2e8" fill-opacity="0.3" stroke="#6d5f3a" stroke-width="0.3"/>')
            s.append(f'<text transform="translate({xa-1:.2f} {bg["y0"]+2:.2f}) rotate(90)" font-size="2.4" fill="#5a4d2c">{esc(d.get("article"))} · {"/".join(bg["toks"])}</text>')
        s.append("</g>")
    if not advanced:
        return "".join(s)
    terms = {k: v for k, v in terminals(cfg, g).items() if v[4] not in hidden}
    for k, w in enumerate(cfg.get("wires") or []):
        a, b = terms.get(w.get("a")), terms.get(w.get("b"))
        if not a or not b:
            continue
        pts = _route(a, b, k % 6, g)
        d = "M" + " L".join(f"{x:.2f} {y:.2f}" for x, y in pts)
        col = _wire_col(w.get("cond") or "")
        sw = 0.7 + min(1.0, float(w.get("mm2") or 1.5) / 16)
        s.append(f'<g class="wire" data-wire="{esc(w["id"])}"><path d="{d}" fill="none" stroke="transparent" stroke-width="3.5"/>')
        if col == "pe":
            s.append(f'<path d="{d}" fill="none" stroke="#3f9b3f" stroke-width="{sw:.2f}" stroke-linejoin="round"/>'
                     f'<path d="{d}" fill="none" stroke="#e8d21d" stroke-width="{sw:.2f}" stroke-dasharray="1.5 1.5" stroke-linejoin="round"/>')
        else:
            s.append(f'<path d="{d}" fill="none" stroke="{col}" stroke-width="{sw:.2f}" stroke-linejoin="round" stroke-opacity="0.9"/>')
        s.append(f'<path class="flow" d="{d}" fill="none" stroke="#fff" stroke-width="{sw*0.55:.2f}" stroke-dasharray="1.2 3.2" stroke-linecap="round"/>')
        s.append("</g>")
    s.append('<g class="terms">')
    for tid, (x, y, nm, kind, _) in terms.items():
        col = _wire_col(nm)
        fill = "#3f9b3f" if col == "pe" else col
        s.append(f'<circle class="term" data-term="{esc(tid)}" data-name="{esc(nm)}" cx="{x:.2f}" cy="{y:.2f}" r="1.7" fill="{fill}" fill-opacity="0.85" stroke="#fff" stroke-width="0.45">'
                 f'<title>{esc(nm or "–")}</title></circle>')
    s.append("</g>")
    return "".join(s)


def min_mm2(amps):
    for a, mm in MIN_MM2:
        if amps <= a:
            return mm
    return None


def _match(x, y):
    """Passen zwei Leiternamen zusammen? Leer oder 'L' ist bei Außenleitern Joker."""
    if not x or not y or x == y:
        return True
    if "PEN" in (x, y):
        return {x, y} <= {"PEN", "N", "PE"}
    if x == "L" and y in PHASES or y == "L" and x in PHASES:
        return True
    return False


def checks(cfg, add, en):
    g = layout(cfg)

    def n(v):
        return f"{float(v):g}" if en else f"{float(v):g}".replace(".", ",")
    by_id = {i["id"]: i for i in cfg.get("items", [])}
    terms = terminals(cfg, g)

    def who(tid):
        p = tid.split(":")
        if p[0] == "d" and p[1] in by_id:
            it = by_id[p[1]]
            return it.get("tag") or it["dev"].get("article") or "?"
        if p[0] == "f":
            return "Supply" if en else "Einspeisung"
        if p[0] == "pen":
            return ("PE/N block" if en else "PE/N-Block")
        return ("busbar" if en else "Phasenschiene")
    for w in cfg.get("wires") or []:
        a, b = terms.get(w["a"]), terms.get(w["b"])
        if not a or not b:
            continue
        cond = w.get("cond") or ""
        for t, other in ((a, b), (b, a)):
            if not _match(cond, t[2]):
                add(f'wire:cond:{w["id"]}', "warn",
                    f"Kabel {who(w['a'])} → {who(w['b'])}: als {cond} geführt, aber an einem {t[2]}-Anschluss.",
                    f"Wire {who(w['a'])} → {who(w['b'])}: marked {cond} but connected to a {t[2]} terminal.",
                    "Connections" if en else "Verbindungen", [x.split(":")[1] for x in (w["a"], w["b"]) if x.startswith("d:")])
                break
        mm = w.get("mm2")
        if mm:
            for tid in (w["a"], w["b"]):
                p = tid.split(":")
                it = by_id.get(p[1]) if p[0] == "d" else None
                if it and it["dev"].get("category") in ("ls", "rcbo", "afdd") and it["dev"].get("current_a"):
                    need = min_mm2(float(it["dev"]["current_a"]))
                    if need and float(mm) < need:
                        add(f'wire:mm2:{w["id"]}', "warn",
                            f"Kabel an {who(tid)}: {n(mm)} mm² ist zu dünn für {n(it['dev']['current_a'])} A (mindestens etwa {n(need)} mm²).",
                            f"Wire at {who(tid)}: {n(mm)} mm² is too thin for {n(it['dev']['current_a'])} A (at least about {n(need)} mm²).",
                            "DIN VDE 0298-4", [it["id"]])
                        break
    for b, it, k, pin, pole in bus_pins(cfg, g):
        if not _match(pin, pole):
            add(f'bus:pin:{b["id"]}:{it["id"]}:{k}', "warn",
                f"Phasenschiene {b['dev'].get('article')}: {it.get('tag') or it['dev'].get('article')} liegt mit Pol {k+1} ({pole}) auf einem {pin}-Stift.",
                f"Busbar {b['dev'].get('article')}: {it.get('tag') or it['dev'].get('article')} sits with pole {k+1} ({pole}) on a {pin} pin.",
                "Connections" if en else "Verbindungen", [it["id"]])
    for b in cfg.get("busbars") or []:
        bg = _bus_geom(cfg, g, b)
        if bg and bg["kind"] == "h":
            row = g["by_idx"][bg["row"]]
            if bg["x1"] > row["x0"] + row["width"] + 0.5:
                add(f'bus:long:{b["id"]}', "warn",
                    f"Phasenschiene {b['dev'].get('article')} in Reihe {bg['row']+1} ragt über das Ende der Hutschiene hinaus (bitte kürzen).",
                    f"Busbar {b['dev'].get('article')} in row {bg['row']+1} extends past the end of the DIN rail (cut it to length).",
                    "Connections" if en else "Verbindungen")


def suggest_phases(cfg):
    """Außenleiter der 1-poligen Geräte aus den Stiften der Phasenschienen: {item_id: phase}."""
    out = {}
    for b, it, k, pin, pole in bus_pins(cfg):
        if pin in PHASES and max(1, int(it["dev"].get("poles") or 1)) == 1:
            out[it["id"]] = pin
    return out
