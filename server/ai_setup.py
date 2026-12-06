"""One-click setup of the optional AI assistant (Ollama + a model), started from the app's settings.

MLPTCG works without it: the assistant falls back to a built-in helper. When the PC's owner clicks
"Set up the AI assistant", this downloads Ollama's official Windows installer from ollama.com, checks its
digital signature, installs it for the current user (no admin rights needed), starts it, and downloads the
model through Ollama's own API, reporting progress to the app.
"""
import json
import os
import shutil
import subprocess
import sys
import threading
import time
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
INSTALLER_URL = "https://ollama.com/download/OllamaSetup.exe"
MODELS = {  # what the settings offer
    "qwen3:8b": "Qwen3 8B: best answers, about 5 GB download, wants 16 GB of RAM",
    "qwen3:4b": "Qwen3 4B: lighter, about 2.5 GB download, fine with 8 GB of RAM",
}
NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)

STATE = {"busy": False, "stage": None, "progress": None, "message": None, "error": None}
_lock = threading.Lock()


def ollama_exe():
    p = os.path.join(os.environ.get("LOCALAPPDATA", ""), "Programs", "Ollama", "ollama.exe")
    return p if os.path.exists(p) else shutil.which("ollama")


def _set(**kw):
    STATE.update(kw)


def _api_up(url):
    try:
        with urllib.request.urlopen(url.rstrip("/") + "/api/tags", timeout=2):
            return True
    except Exception:
        return False


def _download(url, dest):
    req = urllib.request.Request(url, headers={"User-Agent": "MLPTCG"})
    with urllib.request.urlopen(req, timeout=60) as r, open(dest + ".part", "wb") as f:
        total, done = int(r.headers.get("Content-Length") or 0), 0
        while True:
            chunk = r.read(1 << 20)
            if not chunk:
                break
            f.write(chunk)
            done += len(chunk)
            if total:
                _set(progress=done / total, message=f"Downloading Ollama: {done / 1e6:.0f} of {total / 1e6:.0f} MB")
    os.replace(dest + ".part", dest)


def _signed_by_ollama(path):
    """Only run the installer if Windows says it carries a valid signature from Ollama."""
    ps = ("$s = Get-AuthenticodeSignature -LiteralPath $env:MLPTCG_FILE; "
          "if ($s.Status -eq 'Valid' -and $s.SignerCertificate.Subject -match 'Ollama') { 'ok' } else { 'bad: ' + $s.Status + ' ' + $s.SignerCertificate.Subject }")
    r = subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-Command", ps], capture_output=True, text=True,
                       timeout=60, env={**os.environ, "MLPTCG_FILE": path}, creationflags=NO_WINDOW)
    return r.stdout.strip() == "ok", r.stdout.strip()


def _install_ollama():
    os.makedirs(os.path.join(ROOT, ".updates"), exist_ok=True)
    exe = os.path.join(ROOT, ".updates", "OllamaSetup.exe")
    _set(stage="download", progress=0, message="Downloading Ollama…")
    _download(INSTALLER_URL, exe)
    _set(stage="verify", progress=None, message="Checking the installer's signature…")
    ok, why = _signed_by_ollama(exe)
    if not ok:
        os.remove(exe)
        raise RuntimeError("The downloaded installer isn't signed by Ollama, so it wasn't run (" + why + ").")
    _set(stage="install", message="Installing Ollama (about a minute)…")
    subprocess.run([exe, "/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART", "/SP-"], timeout=900, creationflags=NO_WINDOW)
    try:
        os.remove(exe)
    except OSError:
        pass
    if not ollama_exe():
        raise RuntimeError("Ollama didn't finish installing. You can install it yourself from ollama.com/download.")


def _start_ollama(url):
    if _api_up(url):
        return
    _set(stage="start", progress=None, message="Starting Ollama…")
    subprocess.Popen([ollama_exe(), "serve"], creationflags=NO_WINDOW | getattr(subprocess, "DETACHED_PROCESS", 0),
                     stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(60):
        if _api_up(url):
            return
        time.sleep(1)
    raise RuntimeError("Ollama is installed but didn't start. Try restarting the PC.")


def _pull(url, model):
    _set(stage="model", progress=0, message=f"Downloading the {model} model…")
    req = urllib.request.Request(url.rstrip("/") + "/api/pull", data=json.dumps({"model": model, "stream": True}).encode(),
                                 headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=3600) as r:
        for line in r:
            try:
                ev = json.loads(line)
            except ValueError:
                continue
            if ev.get("error"):
                raise RuntimeError("Model download failed: " + ev["error"])
            if ev.get("total") and ev.get("completed") is not None and ev["total"] > 50e6:
                _set(progress=ev["completed"] / ev["total"],
                     message=f"Downloading the {model} model: {ev['completed'] / 1e9:.1f} of {ev['total'] / 1e9:.1f} GB")
            elif ev.get("status") and not ev.get("total"):
                _set(message=f"{model}: {ev['status']}")


def _run(cfg, save_config, model):
    try:
        if not ollama_exe():
            if sys.platform != "win32":
                raise RuntimeError("Automatic install is for Windows. Install Ollama from ollama.com/download, then press Set up again.")
            _install_ollama()
        _start_ollama(cfg["ollama_url"])
        _pull(cfg["ollama_url"], model)
        if cfg.get("model") != model:
            cfg["model"] = model
            save_config(cfg)
        _set(stage="done", progress=1, message="The AI assistant is ready.", error=None)
    except Exception as e:
        _set(stage="error", progress=None, error=str(e)[:300], message=None)
    finally:
        _set(busy=False)


def start(cfg, save_config, model):
    if model not in MODELS:
        raise ValueError("Unknown model")
    with _lock:
        if STATE["busy"]:
            return False
        _set(busy=True, stage="start", progress=None, message="Starting…", error=None)
    threading.Thread(target=_run, args=(cfg, save_config, model), daemon=True, name="ai-setup").start()
    return True


def status(cfg):
    return {**STATE, "installed": bool(ollama_exe()), "running": _api_up(cfg["ollama_url"]), "model": cfg.get("model"),
            "models": [{"id": k, "label": v} for k, v in MODELS.items()], "windows": sys.platform == "win32"}
