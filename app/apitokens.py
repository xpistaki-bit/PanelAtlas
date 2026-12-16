"""API-Tokens für den MCP-Server („Authorization: Bearer pa_…“).

Ein Token wird unter Einstellungen angelegt (mit Admin-Anmeldung, falls ein Admin-Passwort gesetzt ist). Es gilt für alle
Profile oder nur für eines, optional mit Ablaufdatum. Berechtigung „read“ (nur lesen) oder „write“ (auch Verteiler anlegen und
Geräte hinzufügen, beschriften, verschieben, entfernen). Löschen von Profilen und Verteilern geht nie über ein Token. Passwortgeschützte
Profile sind mit einem Token für „alle Profile“ ebenfalls lesbar – das entscheidet der Admin beim Anlegen.
Gespeichert wird nur der SHA-256-Hash; das Token selbst wird einmal beim Anlegen angezeigt.
"""
import hashlib
import secrets
import time

PREFIX = "pa_"
MAX_TOKENS = 50
DAYS = (0, 30, 90, 365)  # 0 = unbegrenzt

SCHEMA = """CREATE TABLE IF NOT EXISTS api_tokens(id INTEGER PRIMARY KEY, name TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE,
    prefix TEXT, scope TEXT DEFAULT 'read', profile_id INTEGER REFERENCES profiles(id) ON DELETE CASCADE, lang TEXT, created REAL, expires REAL,
    last_used REAL, last_ip TEXT)"""


class TokenError(Exception):
    pass


def _hash(tok):
    return hashlib.sha256(tok.encode()).hexdigest()


def listing(c):
    rows = c.execute("""SELECT t.*, p.name AS pname FROM api_tokens t LEFT JOIN profiles p ON p.id = t.profile_id
                        ORDER BY t.created DESC""").fetchall()
    now = time.time()
    return [dict(id=r["id"], name=r["name"], prefix=r["prefix"], scope=r["scope"] or "read", profile_id=r["profile_id"], profile=r["pname"], created=r["created"],
                 expires=r["expires"], last_used=r["last_used"], last_ip=r["last_ip"], expired=bool(r["expires"] and r["expires"] < now))
            for r in rows]


def migrate(c):
    if "scope" not in {r[1] for r in c.execute("PRAGMA table_info(api_tokens)")}:
        c.execute("ALTER TABLE api_tokens ADD COLUMN scope TEXT DEFAULT 'read'")


def create(c, name, profile_id=None, days=0, lang="de", scope="read"):
    name = str(name or "").strip()[:80]
    if not name:
        raise TokenError("Bitte einen Namen für das Token angeben")
    try:
        days = int(days or 0)
    except (TypeError, ValueError):
        days = -1
    if days not in DAYS:
        raise TokenError("Unbekannte Gültigkeit")
    if scope not in ("read", "write"):
        raise TokenError("Unbekannte Berechtigung")
    if profile_id:
        if not c.execute("SELECT 1 FROM profiles WHERE id=?", (profile_id,)).fetchone():
            raise TokenError("Profil nicht gefunden")
    if c.execute("SELECT COUNT(*) FROM api_tokens").fetchone()[0] >= MAX_TOKENS:
        raise TokenError("Zu viele API-Tokens – bitte alte löschen")
    tok = PREFIX + secrets.token_urlsafe(32)
    now = time.time()
    cur = c.execute("INSERT INTO api_tokens(name, token_hash, prefix, scope, profile_id, lang, created, expires) VALUES(?,?,?,?,?,?,?,?)",
                    (name, _hash(tok), tok[:len(PREFIX) + 6], scope, profile_id or None, "en" if lang == "en" else "de", now,
                     now + days * 86400 if days else None))
    return tok, cur.lastrowid


def revoke(c, tid):
    return c.execute("DELETE FROM api_tokens WHERE id=?", (tid,)).rowcount


def lookup(c, raw, ip=""):
    """Token-Daten (dict) oder None, wenn ungültig/abgelaufen."""
    if not raw.startswith(PREFIX) or len(raw) > 200:
        return None
    r = c.execute("SELECT * FROM api_tokens WHERE token_hash=? AND (expires IS NULL OR expires>?)", (_hash(raw), time.time())).fetchone()
    if not r:
        return None
    if time.time() - (r["last_used"] or 0) > 60:  # „zuletzt benutzt“ höchstens einmal je Minute schreiben
        c.execute("UPDATE api_tokens SET last_used=?, last_ip=? WHERE id=?", (time.time(), ip, r["id"]))
    return dict(id=r["id"], name=r["name"], profile_id=r["profile_id"], lang=r["lang"] or "de", scope=r["scope"] or "read")
