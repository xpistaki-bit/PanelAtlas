"""Stückliste eines Verteilers: Geräte, Steckbrücken, Adapter, Endhalter, Phasenschienen.

Steckbrücken ergeben sich aus item.bridge (mit dem rechten Nachbarn verbunden). Welche Brücke passt, hängt von
beiden Nachbarn ab (PTFIX 2,5 → FBS 2-5, PTFIX 1,5 → FBS 2-4, PT 16 N → PTFIX = Reduzierbrücke RB ST 16 …).
"""
import csv
import io
import re

PX = "Phoenix Contact"
FBS25 = (PX, "3030161", "FBS 2-5 Steckbrücke 2-polig")
FBS24 = (PX, "3030116", "FBS 2-4 Steckbrücke 2-polig")
REDUCE = {"3212138": (PX, "3030886", "RB ST 16-(2,5/4) Reduzierbrücke PT 16 N → PTFIX"),
          "3212064": (PX, "3030900", "RB PTPOWER 35-ST(2,5/4) Reduzierbrücke PTPOWER 35 → PTFIX")}
ADAPTERS = {"3274054": (PX, "3274054", "PTFIX-NS35 Tragschienenadapter NS 35, quer"),
            "3274056": (PX, "3274056", "PTFIX-NS35A Tragschienenadapter NS 35, längs")}
END_CLAMP = (PX, "0800886", "E/NS 35 N Endhalter")
TXT = {"Steckbrücke (Artikel bitte ergänzen)": "Plug-in bridge (please add article)",
       "Länge {n} TE abschneiden": "Cut to {n} modules",
       "Brücke zwischen {a} und {b}": "Bridge between {a} and {b}"}


def _t(s, en, **kw):
    return (TXT.get(s, s) if en else s).format(**kw)


def ptfix_cs(dev):
    """'2,5' oder '1,5' für PTFIX-Blöcke, sonst None."""
    if dev.get("block") != "ptfix":
        return None
    m = re.search(r"X(\d,\d)", dev.get("type_name") or dev.get("name") or "")
    return m.group(1) if m else None


def bridge_part(a, b):
    """Passende Steckbrücke zwischen zwei Klemmen (dev-Dicts) -> (Hersteller, Art.-Nr., Name) oder None."""
    ca, cb = ptfix_cs(a), ptfix_cs(b)
    if ca and cb:
        return (FBS25 if ca == "2,5" else FBS24) if ca == cb else None
    for x, y in ((a, b), (b, a)):
        if x.get("article") in REDUCE and ptfix_cs(y) == "2,5":
            return REDUCE[x["article"]]
    arts = {a.get("article") or "", b.get("article") or ""}
    if all(s.startswith("2002-") for s in arts):
        return ("WAGO", "2002-402", "2002-402 Steckbrücke 2-polig")
    if a.get("manufacturer") == b.get("manufacturer") == PX and a.get("width_mm") == b.get("width_mm") == 5.2:
        return FBS25
    return None


def _name(dev):
    nm = dev.get("name") or ""
    v = next((v for v in dev.get("variants") or [] if v.get("article") == dev.get("article")), None)
    return f"{nm}, {v['label']}" if v and v.get("label") and len(dev.get("variants")) > 1 else nm


def bom(cfg, en=False):
    """-> Liste {manufacturer, article, name, qty, note, kind} sortiert nach Hersteller/Artikel."""
    acc = {}

    def add(man, art, name, qty=1, note="", kind="device"):
        k = (man or "", art or "", name if not art else "")
        r = acc.setdefault(k, dict(manufacturer=man or "", article=art or "", name=name, qty=0, notes=[], kind=kind))
        r["qty"] += qty
        if note and note not in r["notes"]:
            r["notes"].append(note)

    e = cfg.get("enclosure") or {}
    if e.get("article"):
        add(e.get("manufacturer"), e["article"], e.get("name") or e["article"], kind="enclosure")
    items = cfg.get("items") or []
    for it in items:
        d = it.get("dev") or {}
        add(d.get("manufacturer"), d.get("article"), _name(d))
        if it.get("adapter") in ADAPTERS:
            add(*ADAPTERS[it["adapter"]], kind="accessory")
        if it.get("end_clamps"):
            add(*END_CLAMP, qty=2, kind="accessory")
    rows = {}
    for it in items:
        rows.setdefault(it.get("row", 0), []).append(it)
    for row in rows.values():
        for a, b in zip(row, row[1:]):
            if not a.get("bridge") or (a["dev"].get("category"), b["dev"].get("category")) != ("terminal", "terminal"):
                continue
            p = bridge_part(a["dev"], b["dev"])
            if p:
                add(*p, kind="accessory")
            else:
                add("", "", _t("Steckbrücke (Artikel bitte ergänzen)", en), kind="accessory",
                    note=_t("Brücke zwischen {a} und {b}", en, a=a["dev"].get("article"), b=b["dev"].get("article")))
    for bb in cfg.get("busbars") or []:
        d = bb.get("dev") or {}
        mods = int(d.get("modules") or 0)
        ln = bb.get("length_te")
        add(d.get("manufacturer"), d.get("article"), d.get("name") or "", kind="busbar",
            note=_t("Länge {n} TE abschneiden", en, n=ln) if ln and mods and int(ln) < mods else "")
    out = []
    for r in sorted(acc.values(), key=lambda r: (r["kind"] == "accessory", r["manufacturer"], r["article"], r["name"])):
        r["note"] = "; ".join(r.pop("notes"))
        out.append(r)
    return out


def to_csv(rows, en=False):
    head = ["Quantity", "Manufacturer", "Article", "Description", "Note"] if en else ["Menge", "Hersteller", "Art.-Nr.", "Bezeichnung", "Hinweis"]
    f = io.StringIO()
    w = csv.writer(f, delimiter=";")
    w.writerow(head)
    for r in rows:
        w.writerow([r["qty"], r["manufacturer"], r["article"], r["name"], r["note"]])
    return "﻿" + f.getvalue()
