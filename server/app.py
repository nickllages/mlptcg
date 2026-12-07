"""MLPTCG server.

Serves the web app, a small JSON API, a SQLite database of accounts, decks and card
collections, and the deckbuilding assistant. Standard library only.

    python server/app.py            # http://localhost:8765
"""
import os
import sys
import time

if sys.stdout is None or sys.stderr is None:  # started hidden (pythonw): everything, start-up errors included, goes to server.log
    _log = open(os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "server.log"), "a",
                encoding="utf-8", buffering=1)
    sys.stdout = sys.stderr = _log
    print("\n--- " + time.strftime("%Y-%m-%d %H:%M:%S") + " ---")

import hashlib  # noqa: E402
import hmac  # noqa: E402
import json  # noqa: E402
import re  # noqa: E402
import secrets  # noqa: E402
import socket  # noqa: E402
import sqlite3  # noqa: E402
import threading  # noqa: E402
import urllib.request  # noqa: E402
from http import cookies
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from engine import Engine  # noqa: E402
import ai  # noqa: E402
import updater  # noqa: E402
import ai_setup  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WEB = os.path.join(ROOT, "web")
DB_PATH = os.path.join(ROOT, "db", "harmony.db")
CONFIG_PATH = os.path.join(ROOT, "config.json")
PBKDF2_ROUNDS = 240_000
SESSION_DAYS = 30
MAX_BODY = 2_000_000
MIME = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".json": "application/json",
        ".webmanifest": "application/manifest+json", ".jpg": "image/jpeg", ".png": "image/png", ".svg": "image/svg+xml",
        ".css": "text/css; charset=utf-8", ".ico": "image/x-icon", ".csv": "text/csv; charset=utf-8"}
USERNAME_RE = re.compile(r"^[A-Za-z0-9_.-]{3,24}$")
APP_ORIGINS = {"capacitor://localhost", "https://localhost", "http://localhost", "ionic://localhost"}


# ---------------- config ----------------
def load_config():
    cfg = {"host": "0.0.0.0", "port": 8765, "invite_code": secrets.token_urlsafe(6),
           "ollama_url": "http://127.0.0.1:11434", "model": "qwen3:8b", "allow_signup": True}
    if os.path.exists(CONFIG_PATH):
        try:
            with open(CONFIG_PATH, encoding="utf-8-sig") as f:  # tolerate a BOM (e.g. saved by Notepad)
                saved = json.load(f)
            if not isinstance(saved, dict):
                raise ValueError("not a settings object")
            cfg.update(saved)
        except (OSError, ValueError) as e:
            # Damaged (e.g. cut off by a crash or power loss): keep a copy for reference and start with defaults,
            # rather than refusing to start every time.
            bad = CONFIG_PATH + time.strftime(".broken-%Y%m%d-%H%M%S")
            try:
                os.replace(CONFIG_PATH, bad)
            except OSError:
                bad = None
            print(f"config.json couldn't be read ({e}); starting with default settings."
                  + (f" The old file was kept as {os.path.basename(bad)}." if bad else ""))
    save_config(cfg)
    return cfg


def save_config(cfg):
    """Write config.json atomically (a temporary file, then a rename), so it is never left half-written."""
    tmp = f"{CONFIG_PATH}.{os.getpid()}.tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(cfg, f, indent=2)
    for attempt in range(20):  # Windows refuses the rename while another program has the file open: retry briefly
        try:
            os.replace(tmp, CONFIG_PATH)
            return
        except PermissionError:
            time.sleep(0.1)
    try:
        os.remove(tmp)
    except OSError:
        pass
    print("Couldn't save config.json (it's in use by another program).")


CFG = load_config()


# ---------------- database ----------------
_local = threading.local()


def db():
    conn = getattr(_local, "conn", None)
    if conn is None:
        conn = sqlite3.connect(DB_PATH, timeout=10)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON")
        _local.conn = conn
    return conn


def init_db():
    os.makedirs(os.path.dirname(DB_PATH), exist_ok=True)
    c = sqlite3.connect(DB_PATH)
    c.executescript("""
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL UNIQUE COLLATE NOCASE,
        pw_hash TEXT NOT NULL,
        pw_salt TEXT NOT NULL,
        pw_rounds INTEGER NOT NULL,
        is_admin INTEGER NOT NULL DEFAULT 0,
        created REAL NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        expires REAL NOT NULL
    );
    CREATE TABLE IF NOT EXISTS decks (
        id TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        data TEXT NOT NULL,
        updated REAL NOT NULL
    );
    CREATE INDEX IF NOT EXISTS decks_user ON decks(user_id);
    CREATE TABLE IF NOT EXISTS collection (
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        card TEXT NOT NULL,
        qty INTEGER NOT NULL CHECK (qty >= 0),
        PRIMARY KEY (user_id, card)
    );
    CREATE TABLE IF NOT EXISTS prefs (
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        key TEXT NOT NULL,
        value TEXT NOT NULL,
        PRIMARY KEY (user_id, key)
    );
    """)
    c.commit()
    c.close()


def hash_password(pw, salt=None, rounds=PBKDF2_ROUNDS):
    salt = salt or secrets.token_hex(16)
    h = hashlib.pbkdf2_hmac("sha256", pw.encode("utf-8"), bytes.fromhex(salt), rounds).hex()
    return h, salt, rounds


def token_hash(tok):
    return hashlib.sha256(tok.encode()).hexdigest()


# Failed-login throttle (per username + address), kept in memory.
_fails = {}
_fails_lock = threading.Lock()


def throttled(key):
    with _fails_lock:
        n, t = _fails.get(key, (0, 0))
        if time.time() - t > 600:
            return False
        return n >= 8


def note_fail(key, ok):
    with _fails_lock:
        if ok:
            _fails.pop(key, None)
        else:
            n, t = _fails.get(key, (0, time.time()))
            _fails[key] = (n + 1, time.time())


# ---------------- data bundle for the browser ----------------
def build_data_js():
    """web/data.js is generated from data/*.json so refreshing the data only needs a restart."""
    out = os.path.join(WEB, "data.js")
    srcs = [os.path.join(ROOT, "data", f) for f in ("cards.json", "decks.json", "sprites.json", "prices.json")]
    srcs = [s for s in srcs if os.path.exists(s)]
    if os.path.exists(out) and all(os.path.getmtime(out) >= os.path.getmtime(s) for s in srcs):
        return
    parts = {"prices": "null"}
    for s in srcs:
        with open(s, encoding="utf-8") as f:
            parts[os.path.basename(s)[:-5]] = f.read()
    cards = re.sub(r'"thumb":(null|"[^"]*"),', "", parts["cards"])
    built = time.strftime("%d %B %Y", time.localtime(os.path.getmtime(srcs[1]))).lstrip("0")
    js = ('window.MLP_DATA={built:%s,cards:%s,decks:%s,sprites:%s,prices:%s};' % (json.dumps(built), cards, parts["decks"], parts["sprites"], parts["prices"]))
    with open(out, "w", encoding="utf-8") as f:
        f.write(js.replace("<", "\\u003c"))


# ---------------- request handling ----------------
class ApiError(Exception):
    def __init__(self, status, msg):
        super().__init__(msg)
        self.status, self.msg = status, msg


class Handler(BaseHTTPRequestHandler):
    server_version = "MLPTCG/1.0"
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        if args and "/api/" in str(args[0]):
            sys.stderr.write("%s %s\n" % (self.address_string(), fmt % args))

    # ---- helpers ----
    def app_origin(self):
        """The mobile apps (Capacitor) load from these origins and sign in with a bearer token, not a cookie."""
        o = self.headers.get("Origin") or ""
        return o if o in APP_ORIGINS else None

    def cors_headers(self):
        o = self.app_origin()
        if o:
            self.send_header("Access-Control-Allow-Origin", o)
            self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
            self.send_header("Access-Control-Max-Age", "600")

    def do_OPTIONS(self):
        self.send_response(204 if self.app_origin() else 403)
        self.cors_headers()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def send_json(self, status, obj, extra_headers=None):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.cors_headers()
        for k, v in (extra_headers or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def body(self):
        n = int(self.headers.get("Content-Length") or 0)
        if n > MAX_BODY:
            raise ApiError(413, "Request too large.")
        raw = self.rfile.read(n) if n else b""
        if not raw:
            return {}
        if "application/json" not in (self.headers.get("Content-Type") or ""):
            raise ApiError(415, "Send JSON.")
        try:
            return json.loads(raw)
        except ValueError:
            raise ApiError(400, "Invalid JSON.")

    def session_token(self):
        auth = self.headers.get("Authorization") or ""
        if auth.startswith("Bearer ") and len(auth) > 20:
            return auth[7:].strip()
        c = cookies.SimpleCookie(self.headers.get("Cookie") or "")
        m = c.get("hdl_session")
        return m.value if m else None

    def current_user(self):
        tok = self.session_token()
        if not tok:
            return None
        row = db().execute("SELECT u.id, u.username, u.is_admin FROM sessions s JOIN users u ON u.id = s.user_id "
                           "WHERE s.token_hash = ? AND s.expires > ?", (token_hash(tok), time.time())).fetchone()
        return dict(row) if row else None

    def require_user(self):
        u = self.current_user()
        if not u:
            raise ApiError(401, "Sign in first.")
        return u

    def owned(self, user):
        if not user:
            return None
        rows = db().execute("SELECT card, qty FROM collection WHERE user_id = ? AND qty > 0", (user["id"],)).fetchall()
        return {r["card"]: r["qty"] for r in rows}

    def start_session(self, user_id):
        tok = secrets.token_urlsafe(32)
        db().execute("INSERT INTO sessions VALUES (?,?,?)", (token_hash(tok), user_id, time.time() + SESSION_DAYS * 86400))
        db().execute("DELETE FROM sessions WHERE expires < ?", (time.time(),))
        db().commit()
        self._new_token = tok  # handed to the mobile apps in the JSON body; browsers only get the HttpOnly cookie
        return {"Set-Cookie": f"hdl_session={tok}; HttpOnly; SameSite=Strict; Path=/; Max-Age={SESSION_DAYS * 86400}"}

    def token_for_app(self):
        return getattr(self, "_new_token", None) if self.app_origin() else None

    # ---- static files ----
    def serve_static(self, path):
        if path in ("", "/"):
            path = "/index.html"
        full = os.path.normpath(os.path.join(WEB, path.lstrip("/")))
        if not full.startswith(WEB) or not os.path.isfile(full):
            self.send_response(404)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        with open(full, "rb") as f:
            data = f.read()
        ext = os.path.splitext(full)[1].lower()
        self.send_response(200)
        self.send_header("Content-Type", MIME.get(ext, "application/octet-stream"))
        self.send_header("Content-Length", str(len(data)))
        if ext in (".jpg", ".png"):
            self.send_header("Cache-Control", "public, max-age=604800")
        else:
            self.send_header("Cache-Control", "no-cache")
        if path.endswith("sw.js"):
            self.send_header("Service-Worker-Allowed", "/")
        self.end_headers()
        self.wfile.write(data)

    # ---- routing ----
    def do_GET(self):
        self.route("GET")

    def do_POST(self):
        self.route("POST")

    def do_PUT(self):
        self.route("PUT")

    def do_DELETE(self):
        self.route("DELETE")

    def route(self, method):
        path = urlparse(self.path).path
        if not path.startswith("/api/"):
            if method == "GET":
                return self.serve_static(path)
            return self.send_json(405, {"error": "Method not allowed."})
        try:
            if method != "GET":
                origin = self.headers.get("Origin")
                token_auth = (self.headers.get("Authorization") or "").startswith("Bearer ")
                if origin and urlparse(origin).netloc != self.headers.get("Host") and not (self.app_origin() and (token_auth or path in ("/api/login", "/api/register"))):
                    raise ApiError(403, "Cross-site request refused.")
            if path == "/api/rooms" or path.startswith("/api/rooms/"):
                return rooms_route(self, method, path)
            if path == "/api/lobby" or path == "/api/challenges" or path.startswith("/api/challenges/"):
                return lobby_route(self, method, path)
            handler = ROUTES.get((method, re.sub(r"/[^/]+$", "/:id", path))) or ROUTES.get((method, path))
            if not handler:
                raise ApiError(404, "Unknown endpoint.")
            handler(self, path.rsplit("/", 1)[-1])
        except ApiError as e:
            self.send_json(e.status, {"error": e.msg})
        except Exception as e:  # keep the server alive, report the problem
            sys.stderr.write(f"error on {method} {path}: {e!r}\n")
            self.send_json(500, {"error": "Server error: " + str(e)})


# ---------------- API endpoints ----------------
def api_status(h, _):
    u = h.current_user()
    admin = bool(u and u["is_admin"])
    lan = [f"http://{ip}:{h.server.server_address[1]}" for ip in lan_addresses()] if admin and CFG["host"] == "0.0.0.0" else []
    if u:
        u["prefs"] = user_prefs(u["id"])
    local = h.client_address[0] in ("127.0.0.1", "::1")  # the PC MLPTCG runs on
    h.send_json(200, {"user": u, "signup": CFG.get("allow_signup", True), "ai": ai.status(CFG),
                      "invite_code": CFG["invite_code"] if admin else None, "lan": lan,
                      "update": updater.status() if admin or local else None, "can_setup_ai": ai_setup_allowed(h),
                      "ai_setup_busy": bool(ai_setup.STATE["busy"]) and (admin or local)})


def ai_setup_allowed(h):
    """The AI is installed on the host PC, so only someone at that PC or the admin may start it."""
    u = h.current_user()
    if u and u["is_admin"]:
        return True
    host = (h.headers.get("Host") or "").rsplit(":", 1)[0].strip("[]")
    return h.client_address[0] in ("127.0.0.1", "::1") and host in ("localhost", "127.0.0.1", "::1")


def api_ai_setup_get(h, _):
    if not ai_setup_allowed(h):
        raise ApiError(403, "Only the PC MLPTCG runs on, or the admin, can set up the AI assistant.")
    h.send_json(200, ai_setup.status(CFG))


def api_ai_setup_post(h, _):
    if not ai_setup_allowed(h):
        raise ApiError(403, "Only the PC MLPTCG runs on, or the admin, can set up the AI assistant.")
    try:
        started = ai_setup.start(CFG, save_config, h.body().get("model") or CFG.get("model") or "qwen3:8b")
    except ValueError:
        raise ApiError(400, "Unknown model.")
    h.send_json(200, {"started": started, **ai_setup.status(CFG)})


def api_register(h, _):
    b = h.body()
    if not CFG.get("allow_signup", True):
        raise ApiError(403, "Sign-ups are turned off.")
    name, pw = (b.get("username") or "").strip(), b.get("password") or ""
    first = db().execute("SELECT COUNT(*) FROM users").fetchone()[0] == 0
    if not first and not hmac.compare_digest((b.get("invite") or "").strip(), CFG["invite_code"]):
        raise ApiError(403, "That invite code is wrong. Ask the person running the server for it.")
    if not USERNAME_RE.match(name):
        raise ApiError(400, "Usernames are 3-24 letters, numbers, dots, dashes or underscores.")
    if len(pw) < 8:
        raise ApiError(400, "Use a password of at least 8 characters.")
    hsh, salt, rounds = hash_password(pw)
    try:
        cur = db().execute("INSERT INTO users (username, pw_hash, pw_salt, pw_rounds, is_admin, created) VALUES (?,?,?,?,?,?)",
                           (name, hsh, salt, rounds, 1 if first else 0, time.time()))
    except sqlite3.IntegrityError:
        raise ApiError(409, "That username is taken.")
    db().commit()
    hdr = h.start_session(cur.lastrowid)
    h.send_json(200, {"user": {"id": cur.lastrowid, "username": name, "is_admin": 1 if first else 0}, "token": h.token_for_app()}, hdr)


def api_login(h, _):
    b = h.body()
    name, pw = (b.get("username") or "").strip(), b.get("password") or ""
    key = name.lower() + "|" + h.client_address[0]
    if throttled(key):
        raise ApiError(429, "Too many failed attempts. Wait 10 minutes and try again.")
    row = db().execute("SELECT * FROM users WHERE username = ?", (name,)).fetchone()
    ok = False
    if row:
        hsh, _, _ = hash_password(pw, row["pw_salt"], row["pw_rounds"])
        ok = hmac.compare_digest(hsh, row["pw_hash"])
    else:
        hash_password(pw)  # same work either way
    note_fail(key, ok)
    if not ok:
        raise ApiError(401, "Wrong username or password.")
    hdr = h.start_session(row["id"])
    h.send_json(200, {"user": {"id": row["id"], "username": row["username"], "is_admin": row["is_admin"]}, "token": h.token_for_app()}, hdr)


def api_logout(h, _):
    tok = h.session_token()
    if tok:
        db().execute("DELETE FROM sessions WHERE token_hash = ?", (token_hash(tok),))
        db().commit()
    h.send_json(200, {"ok": True}, {"Set-Cookie": "hdl_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0"})


def api_password(h, _):
    u = h.require_user()
    b = h.body()
    row = db().execute("SELECT * FROM users WHERE id = ?", (u["id"],)).fetchone()
    if not hmac.compare_digest(hash_password(b.get("old") or "", row["pw_salt"], row["pw_rounds"])[0], row["pw_hash"]):
        raise ApiError(401, "Your current password is wrong.")
    if len(b.get("new") or "") < 8:
        raise ApiError(400, "Use a password of at least 8 characters.")
    hsh, salt, rounds = hash_password(b["new"])
    db().execute("UPDATE users SET pw_hash=?, pw_salt=?, pw_rounds=? WHERE id=?", (hsh, salt, rounds, u["id"]))
    db().execute("DELETE FROM sessions WHERE user_id = ?", (u["id"],))
    db().commit()
    hdr = h.start_session(u["id"])
    h.send_json(200, {"ok": True, "token": h.token_for_app()}, hdr)


def clean_deck(b):
    def zone(z):
        out = {}
        for k, v in (b.get(z) or {}).items():
            if isinstance(k, str) and len(k) < 40:
                q = int(v) if str(v).isdigit() else 0
                if 0 < q <= 60:
                    out[k] = q
        return out
    did = str(b.get("id") or "")
    if not re.match(r"^[A-Za-z0-9_-]{4,40}$", did):
        did = "d" + secrets.token_hex(8)
    return {"id": did, "name": str(b.get("name") or "Untitled deck")[:80], "mc": (str(b["mc"])[:40] if b.get("mc") else None),
            "main": zone("main"), "scene": zone("scene"), "story": zone("story"), "notes": str(b.get("notes") or "")[:4000]}


def api_decks_list(h, _):
    u = h.require_user()
    rows = db().execute("SELECT data, updated FROM decks WHERE user_id = ? ORDER BY updated DESC", (u["id"],)).fetchall()
    h.send_json(200, {"decks": [dict(json.loads(r["data"]), updated=r["updated"] * 1000) for r in rows]})


def api_deck_put(h, did):
    u = h.require_user()
    d = clean_deck(dict(h.body(), id=did))
    row = db().execute("SELECT user_id FROM decks WHERE id = ?", (d["id"],)).fetchone()
    if row and row["user_id"] != u["id"]:
        raise ApiError(403, "That deck belongs to someone else.")
    now = time.time()
    db().execute("INSERT INTO decks (id, user_id, name, data, updated) VALUES (?,?,?,?,?) "
                 "ON CONFLICT(id) DO UPDATE SET name=excluded.name, data=excluded.data, updated=excluded.updated",
                 (d["id"], u["id"], d["name"], json.dumps(d), now))
    db().commit()
    h.send_json(200, {"deck": dict(d, updated=now * 1000)})


def api_deck_delete(h, did):
    u = h.require_user()
    db().execute("DELETE FROM decks WHERE id = ? AND user_id = ?", (did, u["id"]))
    db().commit()
    h.send_json(200, {"ok": True})


def api_collection_get(h, _):
    u = h.require_user()
    h.send_json(200, {"collection": h.owned(u)})


def api_collection_put(h, _):
    """Body: {"set": {card: qty, ...}} sets those quantities; {"replace": true} clears everything else first."""
    u = h.require_user()
    b = h.body()
    items = b.get("set") or {}
    if b.get("replace"):
        db().execute("DELETE FROM collection WHERE user_id = ?", (u["id"],))
    for k, v in items.items():
        k = ENGINE.key(str(k)[:40])
        if k not in ENGINE.by_id:
            continue
        q = max(0, min(99, int(v) if str(v).lstrip("-").isdigit() else 0))
        if q == 0:
            db().execute("DELETE FROM collection WHERE user_id = ? AND card = ?", (u["id"], k))
        else:
            db().execute("INSERT INTO collection VALUES (?,?,?) ON CONFLICT(user_id, card) DO UPDATE SET qty = excluded.qty", (u["id"], k, q))
    db().commit()
    h.send_json(200, {"collection": h.owned(u)})


# Small per-account settings that follow the user to new devices (e.g. sim tutorial finished).
PREF_KEYS = {"sim_tutorial_done", "sim_settings", "theme"}


def user_prefs(uid):
    out = {}
    for r in db().execute("SELECT key, value FROM prefs WHERE user_id = ?", (uid,)):
        try:
            out[r["key"]] = json.loads(r["value"])
        except ValueError:
            pass
    return out


def api_prefs_get(h, _):
    u = h.require_user()
    h.send_json(200, {"prefs": user_prefs(u["id"])})


def api_prefs_put(h, _):
    """Body: {"set": {key: value}} with keys from PREF_KEYS; null removes a key."""
    u = h.require_user()
    items = h.body().get("set") or {}
    for k, v in items.items():
        if k not in PREF_KEYS:
            continue
        if v is None:
            db().execute("DELETE FROM prefs WHERE user_id = ? AND key = ?", (u["id"], k))
            continue
        val = json.dumps(v)
        if len(val) > 4000:
            raise ApiError(400, "That setting is too large.")
        db().execute("INSERT INTO prefs VALUES (?,?,?) ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value",
                     (u["id"], k, val))
    db().commit()
    h.send_json(200, {"prefs": user_prefs(u["id"])})


def api_buildable(h, _):
    u = h.require_user()
    h.send_json(200, {"decks": ENGINE.buildable(h.owned(u), limit=None)})


def owned_from(h, u, b):
    """The signed-in user's collection: from this server's database, or sent by the app (cloud accounts)."""
    if u:
        return h.owned(u)
    sent = b.get("owned")
    if isinstance(sent, dict):
        return {ENGINE.key(str(k)[:40]): int(v) for k, v in list(sent.items())[:5000] if str(v).isdigit() and 0 < int(v) <= 999}
    return None


def api_local_export(h, _):
    """Hands an old local account's decks and collection to the app, so it can copy them into a cloud account."""
    b = h.body()
    name, pw = (b.get("username") or "").strip(), b.get("password") or ""
    key = name.lower() + "|" + h.client_address[0]
    if throttled(key):
        raise ApiError(429, "Too many failed attempts. Wait 10 minutes and try again.")
    row = db().execute("SELECT * FROM users WHERE username = ?", (name,)).fetchone()
    ok = bool(row) and hmac.compare_digest(hash_password(pw, row["pw_salt"], row["pw_rounds"])[0], row["pw_hash"])
    note_fail(key, ok)
    if not ok:
        raise ApiError(401, "Wrong username or password for this PC's MLPTCG.")
    decks = [json.loads(r["data"]) for r in db().execute("SELECT data FROM decks WHERE user_id = ?", (row["id"],))]
    h.send_json(200, {"decks": decks, "collection": h.owned(row)})


def api_tool(h, name):
    """Direct access to the engine tools (used by the assistant's quick actions)."""
    u = h.current_user()
    b = h.body()
    owned = owned_from(h, u, b)
    h.send_json(200, ai.run_tool(ENGINE, name, b, owned))


def api_chat(h, _):
    u = h.current_user()
    b = h.body()
    msgs = [m for m in (b.get("messages") or []) if m.get("role") in ("user", "assistant") and isinstance(m.get("content"), str)][-12:]
    if not msgs:
        raise ApiError(400, "Say something first.")
    h.send_json(200, ai.chat(ENGINE, CFG, msgs, owned_from(h, u, b), b.get("deck")))


# ---------------- online game rooms (simulator) ----------------
# Kept in memory: a room holds two seats and one shared game state with a version number.
# Clients long-poll for new versions and write with optimistic concurrency (409 on a stale base).
ROOMS = {}
ROOMS_CV = threading.Condition()
ROOM_IDLE = 12 * 3600
ROOM_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"


def _room_public(room, seat):
    return {"code": room["code"], "version": room["version"], "state": room["state"], "seat": seat,
            "seats": [None if s is None else {"name": s["name"], "deck": s["deck"]} for s in room["seats"]]}


def _seat_of(room, token):
    for i, s in enumerate(room["seats"]):
        if s and token and hmac.compare_digest(s["token"], token):
            return i
    return None


def rooms_route(h, method, path):
    parts = [p for p in path.split("/") if p][2:]  # after api/rooms
    now = time.time()
    if method == "POST" and not parts:
        b = h.body()
        with ROOMS_CV:
            for code in [c for c, r in ROOMS.items() if now - r["touched"] > ROOM_IDLE]:
                ROOMS.pop(code, None)
            code = "".join(secrets.choice(ROOM_ALPHABET) for _ in range(5))
            while code in ROOMS:
                code = "".join(secrets.choice(ROOM_ALPHABET) for _ in range(5))
            tok = secrets.token_urlsafe(16)
            cu = h.current_user()
            ROOMS[code] = {"code": code, "version": 0, "state": None, "touched": now,
                           "seats": [{"name": str(b.get("name") or "Player 1")[:24], "deck": b.get("deck"), "token": tok, "uid": cu["id"] if cu else None}, None]}
        return h.send_json(200, {"code": code, "seat": 0, "token": tok})
    code = (parts[0] if parts else "").upper()
    with ROOMS_CV:
        room = ROOMS.get(code)
    if not room:
        raise ApiError(404, "No room with that code. Check it with your friend.")
    if method == "POST" and len(parts) == 2 and parts[1] == "join":
        b = h.body()
        with ROOMS_CV:
            seat = _seat_of(room, b.get("token"))
            if seat is None:
                if room["seats"][1] is not None:
                    raise ApiError(409, "That room already has two players.")
                tok = secrets.token_urlsafe(16)
                cu = h.current_user()
                room["seats"][1] = {"name": str(b.get("name") or "Player 2")[:24], "deck": b.get("deck"), "token": tok, "uid": cu["id"] if cu else None}
                seat = 1
            room["version"] += 1
            room["touched"] = now
            ROOMS_CV.notify_all()
            tok = room["seats"][seat]["token"]
        return h.send_json(200, {"code": code, "seat": seat, "token": tok})
    if method == "GET" and len(parts) == 1:
        q = dict(p.split("=", 1) for p in (urlparse(h.path).query or "").split("&") if "=" in p)
        seat = _seat_of(room, q.get("token"))
        if seat is None:
            raise ApiError(403, "You're not seated in this room.")
        since = int(q.get("since") or -1)
        deadline = time.time() + 20
        with ROOMS_CV:
            while room["version"] <= since and time.time() < deadline:
                ROOMS_CV.wait(timeout=max(0.1, deadline - time.time()))
            room["touched"] = time.time()
            out = _room_public(room, seat)
        return h.send_json(200, out)
    if method == "PUT" and len(parts) == 1:
        b = h.body()
        with ROOMS_CV:
            seat = _seat_of(room, b.get("token"))
            if seat is None:
                raise ApiError(403, "You're not seated in this room.")
            if int(b.get("base", -1)) != room["version"]:
                return h.send_json(409, {"error": "The game moved on; retrying.", **_room_public(room, seat)})
            room["state"] = b.get("state")
            room["version"] += 1
            room["touched"] = now
            ROOMS_CV.notify_all()
            v = room["version"]
        return h.send_json(200, {"version": v})
    raise ApiError(404, "Unknown room endpoint.")


# ---------------- signed-in lobby: who's online, challenges, games in progress ----------------
PRESENCE = {}      # user_id -> {"name", "seen"}
CHALLENGES = {}    # id -> challenge dict
LOBBY_VER = [0]
ONLINE_SECS = 45


def _bump():
    LOBBY_VER[0] += 1
    ROOMS_CV.notify_all()


def _lobby_view(u):
    now = time.time()
    online = sorted(({"id": uid, "name": p["name"]} for uid, p in PRESENCE.items() if now - p["seen"] < ONLINE_SECS and uid != u["id"]), key=lambda x: x["name"].lower())
    for cid in [c for c, ch in CHALLENGES.items() if now - ch["created"] > 3600]:
        CHALLENGES.pop(cid, None)
    incoming = [{"id": c["id"], "from": c["from_name"], "deck": (c["deck"] or {}).get("name")} for c in CHALLENGES.values() if c["to_id"] == u["id"] and c["status"] == "pending"]
    outgoing = []
    for c in CHALLENGES.values():
        if c["from_id"] != u["id"]:
            continue
        o = {"id": c["id"], "to": c["to_name"], "status": c["status"]}
        if c["status"] == "accepted" and c.get("room") in ROOMS:
            o["room"] = c["room"]
            o["token"] = ROOMS[c["room"]]["seats"][0]["token"]
        outgoing.append(o)
    games = []
    for r in ROOMS.values():
        for i, s in enumerate(r["seats"]):
            if s and s.get("uid") == u["id"] and not (r["state"] and r["state"].get("winner") is not None):
                opp = r["seats"][1 - i]
                games.append({"code": r["code"], "seat": i, "token": s["token"], "opponent": opp["name"] if opp else None,
                              "turn": (r["state"] or {}).get("turn", 0), "started": r["state"] is not None})
    return {"version": LOBBY_VER[0], "online": online, "incoming": incoming, "outgoing": outgoing, "games": games}


def lobby_route(h, method, path):
    u = h.require_user()
    parts = [p for p in path.split("/") if p][1:]  # lobby | challenges[/id/action]
    now = time.time()
    if parts == ["lobby"] and method == "GET":
        q = dict(p.split("=", 1) for p in (urlparse(h.path).query or "").split("&") if "=" in p)
        since = int(q.get("since") or -1)
        with ROOMS_CV:
            was_online = u["id"] in PRESENCE and now - PRESENCE[u["id"]]["seen"] < ONLINE_SECS
            PRESENCE[u["id"]] = {"name": u["username"], "seen": now}
            if not was_online:
                _bump()
            deadline = time.time() + 20
            while LOBBY_VER[0] <= since and time.time() < deadline:
                ROOMS_CV.wait(timeout=max(0.1, deadline - time.time()))
            PRESENCE[u["id"]]["seen"] = time.time()
            out = _lobby_view(u)
        return h.send_json(200, out)
    if parts == ["challenges"] and method == "POST":
        b = h.body()
        to = db().execute("SELECT id, username FROM users WHERE id = ?", (int(b.get("to") or 0),)).fetchone()
        if not to or to["id"] == u["id"]:
            raise ApiError(400, "Pick another signed-in player to challenge.")
        with ROOMS_CV:
            for c in CHALLENGES.values():
                if c["from_id"] == u["id"] and c["to_id"] == to["id"] and c["status"] == "pending":
                    raise ApiError(409, f"You already challenged {to['username']}.")
            cid = secrets.token_hex(6)
            CHALLENGES[cid] = {"id": cid, "from_id": u["id"], "from_name": u["username"], "to_id": to["id"], "to_name": to["username"],
                               "deck": b.get("deck"), "created": now, "status": "pending"}
            _bump()
        return h.send_json(200, {"id": cid})
    if len(parts) == 3 and parts[0] == "challenges" and method == "POST":
        cid, action = parts[1], parts[2]
        with ROOMS_CV:
            c = CHALLENGES.get(cid)
            if not c:
                raise ApiError(404, "That challenge is gone.")
            if action in ("decline", "cancel"):
                if u["id"] not in (c["to_id"], c["from_id"]):
                    raise ApiError(403, "Not your challenge.")
                c["status"] = "declined" if action == "decline" else "cancelled"
                _bump()
                return h.send_json(200, {"ok": True})
            if action == "accept":
                if c["to_id"] != u["id"] or c["status"] != "pending":
                    raise ApiError(409, "That challenge can't be accepted any more.")
                b = h.body()
                code = "".join(secrets.choice(ROOM_ALPHABET) for _ in range(5))
                while code in ROOMS:
                    code = "".join(secrets.choice(ROOM_ALPHABET) for _ in range(5))
                t0, t1 = secrets.token_urlsafe(16), secrets.token_urlsafe(16)
                ROOMS[code] = {"code": code, "version": 1, "state": None, "touched": now, "seats": [
                    {"name": c["from_name"], "deck": c["deck"], "token": t0, "uid": c["from_id"]},
                    {"name": u["username"], "deck": b.get("deck"), "token": t1, "uid": u["id"]}]}
                c["status"], c["room"] = "accepted", code
                _bump()
                return h.send_json(200, {"code": code, "seat": 1, "token": t1})
    raise ApiError(404, "Unknown lobby endpoint.")


ROUTES = {
    ("GET", "/api/status"): api_status,
    ("POST", "/api/register"): api_register,
    ("POST", "/api/login"): api_login,
    ("POST", "/api/logout"): api_logout,
    ("POST", "/api/password"): api_password,
    ("GET", "/api/decks"): api_decks_list,
    ("PUT", "/api/decks/:id"): api_deck_put,
    ("DELETE", "/api/decks/:id"): api_deck_delete,
    ("GET", "/api/collection"): api_collection_get,
    ("PUT", "/api/collection"): api_collection_put,
    ("GET", "/api/buildable"): api_buildable,
    ("GET", "/api/prefs"): api_prefs_get,
    ("PUT", "/api/prefs"): api_prefs_put,
    ("POST", "/api/tool/:id"): api_tool,
    ("POST", "/api/chat"): api_chat,
    ("GET", "/api/ai/setup"): api_ai_setup_get,
    ("POST", "/api/local/export"): api_local_export,
    ("POST", "/api/ai/setup"): api_ai_setup_post,
}


def lan_addresses():
    ips = set()
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("10.255.255.255", 1))
        ips.add(s.getsockname()[0])
        s.close()
    except OSError:
        pass
    return sorted(ips)


ENGINE = None


class Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = False  # on Windows reuse lets a second copy share the port

    def handle_error(self, request, client_address):
        if isinstance(sys.exc_info()[1], (ConnectionError, TimeoutError)):
            return  # the other side hung up (a closed tab, the launcher's status check): nothing to report
        super().handle_error(request, client_address)


def mlptcg_on(port):
    """Is a copy of MLPTCG already answering on this port? (No proxy: this is always this PC.)"""
    try:
        op = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with op.open(f"http://127.0.0.1:{port}/api/status", timeout=3) as r:
            return r.status == 200
    except Exception:
        return False


def main():
    global ENGINE
    init_db()
    build_data_js()
    ENGINE = Engine()
    host, port = CFG["host"], int(CFG["port"])
    if "--port" in sys.argv:  # e.g. a second copy for testing: python server/app.py --port 8766
        port = int(sys.argv[sys.argv.index("--port") + 1])
        host = "127.0.0.1"
    elif os.environ.get("PORT", "").isdigit() and int(os.environ["PORT"]) != port:
        port, host = int(os.environ["PORT"]), "127.0.0.1"
    srv = None
    for p in [port] + list(range(port + 1, port + 21)):
        try:
            srv = Server((host, p), Handler)
        except OSError:
            if p == port and mlptcg_on(port):
                print(f"MLPTCG is already running on port {port}. Open http://localhost:{port}")
                return
            continue
        if p != port:
            print(f"Port {port} is used by another program, so MLPTCG is using port {p}.")
            port = p
            if "--port" not in sys.argv and not os.environ.get("PORT"):
                CFG["port"] = p
                save_config(CFG)
        break
    if srv is None:
        print(f"Couldn't start: ports {port}-{port + 20} are all in use.")
        sys.exit(1)
    updater.start_background(CFG)
    want = CFG.pop("setup_ai", None)  # chosen in MLPTCG-Setup.exe: install the AI assistant on first start
    if want:
        save_config(CFG)
        try:
            ai_setup.start(CFG, save_config, want)
        except ValueError:
            pass
    print("MLPTCG is running.")
    print(f"  On this PC:      http://localhost:{port}")
    if host == "0.0.0.0":
        for ip in lan_addresses():
            print(f"  On your Wi-Fi:   http://{ip}:{port}")
    print(f"  Invite code for friends: {CFG['invite_code']}  (change it in config.json)")
    st = ai.status(CFG)
    print("  Local AI: " + ("ready (" + CFG["model"] + ")" if st["ready"] else st["message"]))
    print("Press Ctrl+C to stop.")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    try:
        main()
    except Exception:
        import traceback
        print("MLPTCG's server stopped because of an error:")
        traceback.print_exc()
        sys.exit(1)
