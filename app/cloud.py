"""Sicherung direkt nach Google Drive oder Microsoft OneDrive, ohne rclone.

Anmeldung per Geräte-Code (OAuth 2.0 Device Authorization Grant): die App zeigt einen kurzen Code, der
Benutzer öffnet auf Handy oder PC die Anmeldeseite von Google bzw. Microsoft, gibt den Code ein und
bestätigt. Das funktioniert auch, wenn PanelAtlas in einem Container ohne Browser läuft und nur über eine
lokale IP erreichbar ist.

Dafür braucht die Installation eine einmal registrierte App (Client-ID) bei Google bzw. Microsoft, siehe
docs/cloud-backup.md. Die IDs kommen aus Umgebungsvariablen, aus den Einstellungen (Admin) oder aus den
Konstanten unten, die der Betreiber eines Forks eintragen kann.
"""
import os
import time

import httpx

# Für eine eigene Verteilung hier die registrierten IDs eintragen (Client-IDs öffentlicher Apps sind keine Geheimnisse).
GOOGLE_CLIENT_ID = ""
GOOGLE_CLIENT_SECRET = ""  # bei Google-Clients vom Typ „Fernseher und Geräte mit begrenzter Eingabe“ Teil der Anmeldung, nicht geheim
MS_CLIENT_ID = ""

GOOGLE_SCOPE = "https://www.googleapis.com/auth/drive.file"  # nur Dateien, die PanelAtlas selbst angelegt hat
MS_SCOPE = "Files.ReadWrite offline_access User.Read"
MS_AUTH = "https://login.microsoftonline.com/common/oauth2/v2.0"
DEVICE_GRANT = "urn:ietf:params:oauth:grant-type:device_code"
KINDS = ("gdrive", "onedrive")
NAMES = {"gdrive": "Google Drive", "onedrive": "OneDrive"}
TIMEOUT = 30


class CloudError(RuntimeError):
    pass


def clients(stored=None):
    """Wirksame Client-Daten: Einstellungen > Umgebungsvariablen > Konstanten."""
    s = stored or {}
    return dict(
        google_id=s.get("google_id") or os.environ.get("PANELATLAS_GOOGLE_CLIENT_ID") or GOOGLE_CLIENT_ID,
        google_secret=s.get("google_secret") or os.environ.get("PANELATLAS_GOOGLE_CLIENT_SECRET") or GOOGLE_CLIENT_SECRET,
        ms_id=s.get("ms_id") or os.environ.get("PANELATLAS_MS_CLIENT_ID") or MS_CLIENT_ID,
    )


def available(cl):
    return dict(gdrive=bool(cl["google_id"] and cl["google_secret"]), onedrive=bool(cl["ms_id"]))


def _err(r):
    try:
        j = r.json()
        e = j.get("error")
        if isinstance(e, dict):  # Graph / Drive API
            return f'{e.get("code") or r.status_code}: {e.get("message") or ""}'.strip(": ")
        return j.get("error_description") or e or r.text[:300]
    except Exception:
        return r.text[:300] or str(r.status_code)


# ------------------------------------------------------------------ Anmeldung per Geräte-Code
def device_start(kind, cl):
    if kind == "gdrive":
        r = httpx.post("https://oauth2.googleapis.com/device/code", data=dict(client_id=cl["google_id"], scope=GOOGLE_SCOPE), timeout=TIMEOUT)
    elif kind == "onedrive":
        r = httpx.post(f"{MS_AUTH}/devicecode", data=dict(client_id=cl["ms_id"], scope=MS_SCOPE), timeout=TIMEOUT)
    else:
        raise CloudError("unbekannter Dienst")
    if r.status_code != 200:
        raise CloudError(_err(r))
    j = r.json()
    return dict(device_code=j["device_code"], user_code=j["user_code"], url=j.get("verification_url") or j.get("verification_uri"),
                interval=int(j.get("interval") or 5), expires=time.time() + int(j.get("expires_in") or 900))


def device_poll(kind, cl, device_code):
    """Ein Abfrageversuch. Liefert ("pending"|"slow_down", None) oder ("ok", token) oder löst CloudError aus."""
    if kind == "gdrive":
        r = httpx.post("https://oauth2.googleapis.com/token", timeout=TIMEOUT, data=dict(
            client_id=cl["google_id"], client_secret=cl["google_secret"], device_code=device_code, grant_type=DEVICE_GRANT))
    else:
        r = httpx.post(f"{MS_AUTH}/token", timeout=TIMEOUT, data=dict(client_id=cl["ms_id"], device_code=device_code, grant_type=DEVICE_GRANT))
    j = r.json() if r.headers.get("content-type", "").startswith("application/json") else {}
    if r.status_code == 200 and j.get("access_token"):
        return "ok", _token(j)
    e = j.get("error")
    if e == "authorization_pending":
        return "pending", None
    if e == "slow_down":
        return "slow_down", None
    if e in ("access_denied", "authorization_declined"):
        raise CloudError("Anmeldung wurde abgelehnt")
    if e in ("expired_token", "bad_verification_code"):
        raise CloudError("Der Code ist abgelaufen, bitte neu verbinden")
    raise CloudError(_err(r))


def _token(j, old=None):
    t = dict(old or {})
    t["access_token"] = j["access_token"]
    t["expires"] = time.time() + int(j.get("expires_in") or 3600) - 60
    if j.get("refresh_token"):  # Microsoft liefert bei jeder Erneuerung einen neuen
        t["refresh_token"] = j["refresh_token"]
    return t


def _fresh(kind, cl, tok):
    """Gültiges Zugriffstoken; erneuert es bei Bedarf. tok wird dabei aktualisiert."""
    if tok.get("access_token") and tok.get("expires", 0) > time.time():
        return tok["access_token"]
    if not tok.get("refresh_token"):
        raise CloudError("nicht verbunden, bitte neu verbinden")
    if kind == "gdrive":
        r = httpx.post("https://oauth2.googleapis.com/token", timeout=TIMEOUT, data=dict(
            client_id=cl["google_id"], client_secret=cl["google_secret"], refresh_token=tok["refresh_token"], grant_type="refresh_token"))
    else:
        r = httpx.post(f"{MS_AUTH}/token", timeout=TIMEOUT, data=dict(
            client_id=cl["ms_id"], refresh_token=tok["refresh_token"], grant_type="refresh_token", scope=MS_SCOPE))
    if r.status_code != 200:
        raise CloudError("Zugang abgelaufen oder widerrufen, bitte neu verbinden (" + _err(r) + ")")
    tok.update(_token(r.json(), tok))
    return tok["access_token"]


def account(kind, cl, tok):
    """Anzeigename des verbundenen Kontos (nur zur Anzeige, Fehler werden ignoriert)."""
    try:
        h = {"Authorization": "Bearer " + _fresh(kind, cl, tok)}
        if kind == "gdrive":
            u = httpx.get("https://www.googleapis.com/drive/v3/about?fields=user", headers=h, timeout=TIMEOUT).json()["user"]
            return u.get("emailAddress") or u.get("displayName") or ""
        u = httpx.get("https://graph.microsoft.com/v1.0/me", headers=h, timeout=TIMEOUT).json()
        return u.get("userPrincipalName") or u.get("mail") or u.get("displayName") or ""
    except Exception:
        return ""


# ------------------------------------------------------------------ Hochladen
def _safe_folder(folder):
    f = "".join(ch for ch in str(folder or "PanelAtlas") if ch not in '\\:*?"<>|#%').strip(" /.")
    return f or "PanelAtlas"


def upload(kind, cl, tok, folder, fname, data):
    """Lädt die Sicherung hoch und liefert eine Beschreibung des Ziels. tok wird ggf. erneuert."""
    h = {"Authorization": "Bearer " + _fresh(kind, cl, tok)}
    folder = _safe_folder(folder)
    if kind == "gdrive":
        return _gdrive_upload(h, tok, folder, fname, data)
    return _onedrive_upload(h, folder, fname, data)


def _gdrive_folder(h, tok, folder):
    """Ordner in „Meine Ablage“ anlegen bzw. wiederfinden (mit drive.file sieht die App nur eigene Ordner)."""
    if tok.get("folder_id") and tok.get("folder_name") == folder:
        r = httpx.get(f'https://www.googleapis.com/drive/v3/files/{tok["folder_id"]}?fields=id,trashed', headers=h, timeout=TIMEOUT)
        if r.status_code == 200 and not r.json().get("trashed"):
            return tok["folder_id"]
    q = f"mimeType='application/vnd.google-apps.folder' and name='{folder.replace(chr(39), '')}' and trashed=false and 'root' in parents"
    r = httpx.get("https://www.googleapis.com/drive/v3/files", params=dict(q=q, fields="files(id)", spaces="drive"), headers=h, timeout=TIMEOUT)
    files = r.json().get("files", []) if r.status_code == 200 else []
    if files:
        fid = files[0]["id"]
    else:
        r = httpx.post("https://www.googleapis.com/drive/v3/files?fields=id", headers=h, timeout=TIMEOUT,
                       json=dict(name=folder, mimeType="application/vnd.google-apps.folder", parents=["root"]))
        if r.status_code != 200:
            raise CloudError("Ordner konnte nicht angelegt werden: " + _err(r))
        fid = r.json()["id"]
    tok["folder_id"], tok["folder_name"] = fid, folder
    return fid


def _gdrive_upload(h, tok, folder, fname, data):
    fid = _gdrive_folder(h, tok, folder)
    r = httpx.post("https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable", timeout=TIMEOUT,
                   headers={**h, "X-Upload-Content-Type": "application/zip", "X-Upload-Content-Length": str(len(data))},
                   json=dict(name=fname, parents=[fid]))
    if r.status_code != 200 or not r.headers.get("location"):
        raise CloudError(_err(r))
    r = httpx.put(r.headers["location"], content=data, headers={"Content-Type": "application/zip"}, timeout=600)
    if r.status_code not in (200, 201):
        raise CloudError(_err(r))
    return f"Google Drive: {folder}/{fname}"


CHUNK = 320 * 1024 * 32  # 10 MiB, Vielfaches von 320 KiB wie von OneDrive verlangt


def _onedrive_upload(h, folder, fname, data):
    path = f"{folder}/{fname}".replace("#", "")
    r = httpx.post(f"https://graph.microsoft.com/v1.0/me/drive/root:/{path}:/createUploadSession", headers=h, timeout=TIMEOUT,
                   json={"item": {"@microsoft.graph.conflictBehavior": "rename"}})
    if r.status_code != 200:
        raise CloudError(_err(r))
    url, n = r.json()["uploadUrl"], len(data)
    for start in range(0, max(n, 1), CHUNK):
        part = data[start:start + CHUNK]
        r = httpx.put(url, content=part, timeout=600,  # die Upload-URL ist vorab signiert: kein Authorization-Header
                      headers={"Content-Length": str(len(part)), "Content-Range": f"bytes {start}-{start + len(part) - 1}/{n}"})
        if r.status_code not in (200, 201, 202):
            raise CloudError(_err(r))
    return f"OneDrive: {path}"
