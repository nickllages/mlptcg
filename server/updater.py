"""Automatic updates for the PC app, straight from GitHub (github.com/nickllages/mlptcg).

While MLPTCG runs, the server checks GitHub every few hours. When there's a newer version it downloads it in the
background, and the next time you open MLPTCG the launcher installs it before the server starts. Your accounts,
decks and settings (db/, config.json) are never touched.

  * Installed from the ZIP: downloads the new ZIP into .updates/ and copies the changed files over.
  * Installed with git clone: runs `git fetch`, then `git merge --ff-only`, but only when you have no local changes.

Turn it off with "auto_update": false in config.json. By hand:

    python server/updater.py           # check and install now (stop the server first)
    python server/updater.py --check   # only check and download
    python server/updater.py --apply   # install a downloaded update (the launchers run this)
"""
import hashlib
import io
import json
import os
import shutil
import subprocess
import sys
import threading
import time
import urllib.request
import zipfile

REPO, BRANCH = "nickllages/mlptcg", "main"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
UPD = os.path.join(ROOT, ".updates")
STATE_PATH = os.path.join(UPD, "state.json")
# Never written or deleted by an update: your data, settings, logs, and build outputs.
KEEP = ("db/", "config.json", "server.log", ".updates/", ".git/", "site/", "web/data.js", "web/app-source.html", "runtime/",
        "Uninstall MLPTCG.exe", "mobile/",
        "mobile/node_modules/", "mobile/www/", "mobile/dist/", "mobile/android/app/build/", "mobile/android/build/",
        "mobile/android/.gradle/", "mobile/android/app/src/main/assets/")
CHECK_EVERY = 6 * 3600
UA = {"User-Agent": "MLPTCG-updater"}

STATUS = {"ready": None, "error": None, "checked": None, "mode": None}  # shown in the app (see /api/status)
_lock = threading.Lock()


def _state():
    try:
        return json.load(open(STATE_PATH, encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def _save(st):
    os.makedirs(UPD, exist_ok=True)
    tmp = STATE_PATH + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(st, f, indent=1)
    os.replace(tmp, STATE_PATH)


def _git(*args, timeout=120):
    return subprocess.run(["git", "-C", ROOT, *args], capture_output=True, text=True, timeout=timeout,
                          env={**os.environ, "GIT_TERMINAL_PROMPT": "0"}, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))


def mode():
    if os.path.isdir(os.path.join(ROOT, ".git")):
        return "git" if shutil.which("git") else None
    return "zip"


def kept(rel):
    return rel in KEEP or any(rel.startswith(k) for k in KEEP if k.endswith("/")) or "__pycache__/" in rel


def latest_sha():
    req = urllib.request.Request(f"https://api.github.com/repos/{REPO}/commits/{BRANCH}",
                                 headers={**UA, "Accept": "application/vnd.github.sha"})
    with urllib.request.urlopen(req, timeout=20) as r:
        sha = r.read().decode().strip()
    if len(sha) != 40 or any(c not in "0123456789abcdef" for c in sha):
        raise ValueError("unexpected answer from GitHub")
    return sha


def git_dirty():
    return bool(_git("status", "--porcelain", "--untracked-files=no").stdout.strip())


def check():
    """Look for a newer version and download it. Returns the short id of a downloaded update, or None."""
    m = mode()
    STATUS.update(mode=m, checked=time.time(), error=None)
    if m is None:
        STATUS["error"] = "This copy is a git clone but git isn't installed, so it can't update itself."
        return None
    with _lock:
        if m == "git":
            head = _git("rev-parse", "HEAD").stdout.strip()
            f = _git("fetch", "-q", "origin", BRANCH)
            if f.returncode:
                raise RuntimeError("git fetch failed: " + f.stderr.strip()[:200])
            new = _git("rev-parse", "origin/" + BRANCH).stdout.strip()
            behind = new != head and _git("merge-base", "--is-ancestor", head, new).returncode == 0
            STATUS["ready"] = new[:7] if behind else None
            if behind and git_dirty():
                STATUS["error"] = "An update is available, but this folder has local changes, so it won't install automatically."
            return STATUS["ready"]
        st = _state()
        sha = latest_sha()
        if sha == st.get("installed"):
            STATUS["ready"] = None
            return None
        path = os.path.join(UPD, sha + ".zip")
        if not os.path.exists(path):
            os.makedirs(UPD, exist_ok=True)
            req = urllib.request.Request(f"https://codeload.github.com/{REPO}/zip/{sha}", headers=UA)
            with urllib.request.urlopen(req, timeout=300) as r:
                data = r.read()
            with zipfile.ZipFile(io.BytesIO(data)) as z:  # make sure it's a complete archive before keeping it
                if z.testzip() is not None or not any(n.endswith("/server/app.py") for n in z.namelist()):
                    raise RuntimeError("the downloaded update was damaged")
            with open(path + ".part", "wb") as f:
                f.write(data)
            os.replace(path + ".part", path)
        for fn in os.listdir(UPD):  # drop older downloads
            if fn.endswith((".zip", ".part")) and not fn.startswith(sha):
                os.remove(os.path.join(UPD, fn))
        st["staged"] = sha
        _save(st)
        STATUS["ready"] = sha[:7]
        return STATUS["ready"]


def apply():
    """Install a downloaded update. Run this only while the server is stopped. Returns a message, or None."""
    m = mode()
    if m == "git":
        head = _git("rev-parse", "HEAD").stdout.strip()
        new = _git("rev-parse", "origin/" + BRANCH).stdout.strip()
        if not new or new == head or _git("merge-base", "--is-ancestor", head, new).returncode or git_dirty():
            return None
        if _git("symbolic-ref", "--short", "HEAD").stdout.strip() != BRANCH:
            return None
        r = _git("merge", "--ff-only", "-q", "origin/" + BRANCH)
        return f"Updated to {new[:7]}" if r.returncode == 0 else None
    if m != "zip":
        return None
    st = _state()
    sha = st.get("staged")
    path = os.path.join(UPD, f"{sha}.zip") if sha else None
    if not path or not os.path.exists(path) or sha == st.get("installed"):
        return None
    written, files = 0, []
    with zipfile.ZipFile(path) as z:
        for info in z.infolist():
            name = info.filename.split("/", 1)[1] if "/" in info.filename else ""  # strip "mlptcg-<sha>/"
            if not name or info.is_dir() or ".." in name.split("/") or name.startswith("/") or kept(name):
                continue
            files.append(name)
            data = z.read(info)
            dest = os.path.join(ROOT, *name.split("/"))
            try:
                if hashlib.sha256(open(dest, "rb").read()).digest() == hashlib.sha256(data).digest():
                    continue  # unchanged: leave it alone
            except OSError:
                pass
            os.makedirs(os.path.dirname(dest), exist_ok=True)
            with open(dest + ".updtmp", "wb") as f:
                f.write(data)
            os.replace(dest + ".updtmp", dest)
            written += 1
    # Files the previous update installed that the new version no longer has.
    removed = 0
    for name in set(st.get("files", [])) - set(files):
        p = os.path.join(ROOT, *name.split("/"))
        if not kept(name) and os.path.isfile(p):
            os.remove(p)
            removed += 1
    st.update(installed=sha, files=sorted(files), installed_at=time.strftime("%Y-%m-%d %H:%M:%S"))
    st.pop("staged", None)
    _save(st)
    os.remove(path)
    return f"Updated to {sha[:7]} ({written} files changed" + (f", {removed} removed)" if removed else ")")


def start_background(cfg):
    """Called by the server: check soon after start, then every few hours."""
    if not cfg.get("auto_update", True):
        STATUS["mode"] = "off"
        return

    def loop():
        time.sleep(15)
        while True:
            try:
                check()
            except Exception as e:  # offline, GitHub down, rate limited: try again later
                STATUS["error"] = None if isinstance(e, OSError) else str(e)[:200]
                print("Update check failed:", e)
            time.sleep(CHECK_EVERY)
    threading.Thread(target=loop, daemon=True, name="updater").start()


def status():
    return {"ready": STATUS["ready"], "error": STATUS["error"], "mode": STATUS["mode"]}


def auto_update_on():
    try:
        return json.load(open(os.path.join(ROOT, "config.json"), encoding="utf-8")).get("auto_update", True)
    except (OSError, ValueError):
        return True


if __name__ == "__main__":
    if sys.stdout is None:  # run hidden by the launcher (pythonw): messages go to server.log
        sys.stdout = sys.stderr = open(os.path.join(ROOT, "server.log"), "a", encoding="utf-8")
    else:
        sys.stdout.reconfigure(encoding="utf-8")
    try:
        if "--apply" in sys.argv:
            msg = apply() if auto_update_on() else None
            print(msg or "No update to install.")
        else:
            ready = check()
            print(STATUS["error"] or (f"Update {ready} downloaded." if ready else "MLPTCG is up to date."))
            if ready and "--check" not in sys.argv:
                print(apply() or "Not installed (see above).")
    except Exception as e:
        print("Update failed:", e)
        sys.exit(1)
