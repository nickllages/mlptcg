"""Harmony Deck Lab server.

Serves the web app, a small JSON API, a SQLite database of accounts, decks and card
collections, and the deckbuilding assistant. Standard library only.

    python server/app.py            # http://localhost:8765
"""
import hashlib
import hmac
import json
import os
import re
import secrets
import socket
import sqlite3
import sys
import threading
import time
from http import cookies
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from engine import Engine  # noqa: E402
import ai  # noqa: E402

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


# ---------------- config ----------------
def load_config():
    cfg = {"host": "0.0.0.0", "port": 8765, "invite_code": secrets.token_urlsafe(6),
           "ollama_url": "http://127.0.0.1:11434", "model": "qwen3:8b", "allow_signup": True}
    if os.path.exists(CONFIG_PATH):
        with open(CONFIG_PATH, encoding="utf-8") as f:
            cfg.update(json.load(f))
    with open(CONFIG_PATH, "w", encoding="utf-8") as f:
        json.dump(cfg, f, indent=2)
    return cfg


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
    srcs = [os.path.join(ROOT, "data", f) for f in ("cards.json", "decks.json", "sprites.json")]
    if os.path.exists(out) and all(os.path.getmtime(out) >= os.path.getmtime(s) for s in srcs):
        return
    parts = {}
    for s in srcs:
        with open(s, encoding="utf-8") as f:
            parts[os.path.basename(s)[:-5]] = f.read()
    cards = re.sub(r'"thumb":(null|"[^"]*"),', "", parts["cards"])
    built = time.strftime("%d %B %Y", time.localtime(os.path.getmtime(srcs[1]))).lstrip("0")
    js = ('window.MLP_DATA={built:%s,cards:%s,decks:%s,sprites:%s};' % (json.dumps(built), cards, parts["decks"], parts["sprites"]))
    with open(out, "w", encoding="utf-8") as f:
        f.write(js.replace("<", "\\u003c"))


# ---------------- request handling ----------------
class ApiError(Exception):
    def __init__(self, status, msg):
        super().__init__(msg)
        self.status, self.msg = status, msg


class Handler(BaseHTTPRequestHandler):
    server_version = "HarmonyDeckLab/1.0"
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        if args and "/api/" in str(args[0]):
            sys.stderr.write("%s %s\n" % (self.address_string(), fmt % args))

    # ---- helpers ----
    def send_json(self, status, obj, extra_headers=None):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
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
        return {"Set-Cookie": f"hdl_session={tok}; HttpOnly; SameSite=Strict; Path=/; Max-Age={SESSION_DAYS * 86400}"}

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
                if origin and urlparse(origin).netloc != self.headers.get("Host"):
                    raise ApiError(403, "Cross-site request refused.")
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
    h.send_json(200, {"user": u, "signup": CFG.get("allow_signup", True), "ai": ai.status(CFG),
                      "invite_code": CFG["invite_code"] if u and u["is_admin"] else None})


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
    h.send_json(200, {"user": {"id": cur.lastrowid, "username": name, "is_admin": 1 if first else 0}}, hdr)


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
    h.send_json(200, {"user": {"id": row["id"], "username": row["username"], "is_admin": row["is_admin"]}}, h.start_session(row["id"]))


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
    h.send_json(200, {"ok": True}, h.start_session(u["id"]))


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


def api_buildable(h, _):
    u = h.require_user()
    h.send_json(200, {"decks": ENGINE.buildable(h.owned(u), limit=None)})


def api_tool(h, name):
    """Direct access to the engine tools (used by the assistant's quick actions)."""
    u = h.current_user()
    b = h.body()
    owned = h.owned(u)
    h.send_json(200, ai.run_tool(ENGINE, name, b, owned))


def api_chat(h, _):
    u = h.current_user()
    b = h.body()
    msgs = [m for m in (b.get("messages") or []) if m.get("role") in ("user", "assistant") and isinstance(m.get("content"), str)][-12:]
    if not msgs:
        raise ApiError(400, "Say something first.")
    h.send_json(200, ai.chat(ENGINE, CFG, msgs, h.owned(u), b.get("deck")))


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
    ("POST", "/api/tool/:id"): api_tool,
    ("POST", "/api/chat"): api_chat,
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


def main():
    global ENGINE
    init_db()
    build_data_js()
    ENGINE = Engine()
    host, port = CFG["host"], int(CFG["port"])
    srv = ThreadingHTTPServer((host, port), Handler)
    srv.daemon_threads = True
    print("Harmony Deck Lab is running.")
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
    main()
