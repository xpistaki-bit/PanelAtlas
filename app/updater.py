"""Update-Prüfung gegen GitHub und Anstoßen des Updates.

Die App läuft als eingeschränkter Benutzer und kann sich nicht selbst installieren. Sie legt deshalb nur die
Datei <Daten>/update-request an. Eine systemd-Path-Unit (install/setup.sh richtet sie ein) startet daraufhin
als root install/self-update.sh: lädt den aktuellen Stand von GitHub, führt setup.sh aus und schreibt das
Ergebnis nach <Daten>/update-status.json. In Docker gibt es das nicht: dort zeigt die App die Befehle an.
"""
import json
import os
import pathlib
import re
import threading
import time

import httpx

from .version import REPO_URL, VERSION

CHECK_EVERY = 6 * 3600
PATH_UNIT = pathlib.Path("/etc/systemd/system/verteiler-update.path")
_lock = threading.Lock()
_cache = dict(latest=None, checked=0.0, error="")


def repo():
    return REPO_URL.rstrip("/").split("github.com/")[-1]


def parse(v):
    return tuple(int(x) for x in re.findall(r"\d+", str(v))[:3]) or (0,)


def check(force=False, timeout=8):
    """Neueste Version auf GitHub (main) ermitteln; Ergebnis wird zwischengespeichert."""
    with _lock:
        if not force and _cache["checked"] and time.time() - _cache["checked"] < CHECK_EVERY:
            return dict(_cache)
    latest, err = None, ""
    # Zuerst die GitHub-API (liefert sofort den aktuellen Stand), sonst raw.githubusercontent.com
    # (wird dort bis zu einigen Minuten zwischengespeichert).
    ua = {"User-Agent": f"PanelAtlas/{VERSION}", "Cache-Control": "no-cache"}
    for url, extra in ((f"https://api.github.com/repos/{repo()}/contents/app/version.py?ref=main", {"Accept": "application/vnd.github.raw"}),
                       (f"https://raw.githubusercontent.com/{repo()}/main/app/version.py", {})):
        try:
            r = httpx.get(url, timeout=timeout, headers={**ua, **extra})
            r.raise_for_status()
            m = re.search(r'VERSION\s*=\s*"([^"]+)"', r.text)
            if not m:
                raise ValueError("Versionsnummer nicht gefunden")
            latest, err = m.group(1), ""
            break
        except Exception as ex:
            err = str(ex)[:200]
    with _lock:
        _cache.update(latest=latest or _cache["latest"], checked=time.time(), error=err)
        return dict(_cache)


def mode():
    if os.path.exists("/.dockerenv") or os.environ.get("PANELATLAS_INSTALL") == "docker":
        return "docker"
    return "systemd" if PATH_UNIT.exists() else "manual"


def info(data_dir, force=False):
    c = check(force)
    latest = c["latest"]
    return dict(current=VERSION, latest=latest, available=bool(latest and parse(latest) > parse(VERSION)),
                checked=c["checked"], error=c["error"], mode=mode(), can_install=mode() == "systemd",
                repo=REPO_URL, status=status(data_dir))


def status(data_dir):
    p = pathlib.Path(data_dir) / "update-status.json"
    try:
        s = json.loads(p.read_text())
    except Exception:
        s = None
    req = (pathlib.Path(data_dir) / "update-request").exists()
    if req and not (s and s.get("state") == "running"):
        s = dict(state="queued")
    return s


def log_tail(data_dir, n=25):
    try:
        return "\n".join((pathlib.Path(data_dir) / "update.log").read_text(errors="replace").splitlines()[-n:])
    except Exception:
        return ""


def request(data_dir):
    p = pathlib.Path(data_dir)
    (p / "update-status.json").unlink(missing_ok=True)
    (p / "update-request").write_text(time.strftime("%Y-%m-%dT%H:%M:%S"))


def background():
    """Prüft regelmäßig im Hintergrund, damit der Hinweis ohne Wartezeit erscheint."""
    def loop():
        time.sleep(20)
        while True:
            try:
                check(force=True)
            except Exception:
                pass
            time.sleep(CHECK_EVERY)
    threading.Thread(target=loop, daemon=True).start()
