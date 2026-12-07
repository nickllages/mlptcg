/* Cloud accounts (Supabase): one account that works on the website, the phone apps and every PC, with decks,
   collection and settings saved online. Talks to Supabase's REST API directly (no SDK). The URL and key below are
   public by design: row-level security in the database (cloud/schema.sql) lets each person reach only their own rows.
   Usernames are turned into a login name "<username>@players.mlptcg.example" because Supabase logins are email-
   shaped; that address is reserved and never receives mail, and no real email is collected. */
(() => {
  const CFG = {url: "https://oqftxonyokelycycgbxe.supabase.co", key: "sb_publishable_LnDAxDM0bJYmQXkBj943gQ_uzJACLli", google: true};  // Supabase project URL and publishable (anon) key; google: offer "Continue with Google"
  const DOMAIN = "players.mlptcg.example";
  const SKEY = "hdl-cloud-session";
  const USER_RE = /^[A-Za-z0-9_.-]{3,24}$/;
  const on = () => !!(CFG.url && CFG.key);
  let sess = null;
  try { sess = JSON.parse(localStorage.getItem(SKEY) || "null"); } catch {}
  const save = s => { sess = s; if (s) localStorage.setItem(SKEY, JSON.stringify(s)); else localStorage.removeItem(SKEY); };
  const store = j => save({at: j.access_token, rt: j.refresh_token, exp: Date.now() + ((j.expires_in || 3600) - 60) * 1000, uid: j.user && j.user.id,
    prov: (j.user && j.user.app_metadata && j.user.app_metadata.provider) || (sess && sess.prov) || "email"});

  function friendly(j, status) {
    const m = (j && (j.msg || j.message || j.error_description || j.error)) || "";
    if (/invalid login credentials/i.test(m)) return "Wrong username or password.";
    if (/already registered|already exists|duplicate/i.test(m)) return "That username is taken.";
    if (/password should be|weak password/i.test(m)) return "Pick a longer password (at least 8 characters).";
    if (/rate limit|too many/i.test(m) || status === 429) return "Too many tries. Wait a minute and try again.";
    if (/email not confirmed/i.test(m)) return "This account isn't active yet (email confirmation is still on in Supabase).";
    if (/database error saving new user/i.test(m)) return "That username is taken.";
    if (/provider is not enabled|unsupported provider/i.test(m)) return "Google sign-in isn't switched on yet.";
    return m || `Request failed (${status})`;
  }
  async function raw(path, opt) {
    opt = opt || {};
    const h = Object.assign({apikey: CFG.key}, opt.headers || {});
    if (opt.body !== undefined) h["Content-Type"] = "application/json";
    if (opt.auth !== false) { const t = await token(); if (!t) { const e = new Error("Sign in first."); e.status = 401; throw e; } h.Authorization = "Bearer " + t; }
    const r = await fetch(CFG.url + path, {method: opt.method || "GET", headers: h, body: opt.body !== undefined ? JSON.stringify(opt.body) : undefined});
    const txt = await r.text(); let j = null; try { j = txt ? JSON.parse(txt) : null; } catch {}
    if (!r.ok) { const e = new Error(friendly(j, r.status)); e.status = r.status; throw e; }
    return j;
  }
  let refreshing = null;
  async function token() {
    if (!sess) return null;
    if (Date.now() < sess.exp) return sess.at;
    if (!refreshing) refreshing = (async () => {
      try {
        const r = await fetch(CFG.url + "/auth/v1/token?grant_type=refresh_token", {method: "POST", headers: {apikey: CFG.key, "Content-Type": "application/json"}, body: JSON.stringify({refresh_token: sess.rt})});
        const j = await r.json().catch(() => null);
        if (r.ok && j) store(j); else if (r.status === 400 || r.status === 401) save(null);
      } catch { /* offline: keep the session and try again later */ } finally { refreshing = null; }
    })();
    await refreshing;
    return sess && Date.now() < sess.exp ? sess.at : null;
  }
  const loginName = u => String(u || "").trim().toLowerCase() + "@" + DOMAIN;
  const checkUser = u => { u = String(u || "").trim(); if (!USER_RE.test(u)) throw new Error("Usernames are 3–24 letters, numbers, dots, dashes or underscores."); return u; };

  async function register(u, p) {
    u = checkUser(u);
    if (String(p || "").length < 8) throw new Error("Pick a longer password (at least 8 characters).");
    const j = await raw("/auth/v1/signup", {method: "POST", auth: false, body: {email: loginName(u), password: p, data: {username: u}}});
    if (!j || !j.access_token) throw new Error("The account was created but can't sign in yet: turn off email confirmation in Supabase.");
    store(j);
  }
  async function login(u, p) {
    u = checkUser(u);
    store(await raw("/auth/v1/token?grant_type=password", {method: "POST", auth: false, body: {email: loginName(u), password: p}}));
  }
  async function logout() { try { await raw("/auth/v1/logout", {method: "POST"}); } catch {} save(null); }
  async function me() {
    if (!sess) return null;
    const [rows, prefs] = await Promise.all([raw("/rest/v1/profiles?select=id,username,is_admin,chosen"), raw("/rest/v1/prefs?select=key,value")]);
    const p = rows && rows[0]; if (!p) return null;
    return {id: p.id, username: p.username, is_admin: p.is_admin ? 1 : 0, chosen: p.chosen !== false, google: !!(sess && sess.prov && sess.prov !== "email"),
      prefs: Object.fromEntries((prefs || []).map(r => [r.key, r.value]))};
  }

  /* Sign in with Google (OAuth with PKCE). The page goes to Google and comes back with ?code=..., which
     finishRedirect() trades for a session. Google refuses sign-in inside app WebViews, so the phone apps don't offer it. */
  const b64url = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  async function google() {
    const verifier = b64url(crypto.getRandomValues(new Uint8Array(48)));
    let challenge = verifier, method = "plain";
    if (window.crypto && crypto.subtle) {  // only in secure contexts (https, localhost); plain PKCE elsewhere, e.g. a PC's Wi-Fi address
      challenge = b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)))); method = "s256";
    }
    sessionStorage.setItem("hdl-oauth", JSON.stringify({verifier, hash: location.hash}));
    const back = location.origin + location.pathname;
    location.href = CFG.url + "/auth/v1/authorize?provider=google&redirect_to=" + encodeURIComponent(back) +
      "&code_challenge=" + encodeURIComponent(challenge) + "&code_challenge_method=" + method;
  }
  async function finishRedirect() {
    const q = new URLSearchParams(location.search);
    const code = q.get("code"), err = q.get("error_description") || q.get("error");
    if (!code && !err) return null;
    let saved = null; try { saved = JSON.parse(sessionStorage.getItem("hdl-oauth") || "null"); } catch {}
    sessionStorage.removeItem("hdl-oauth");
    history.replaceState(null, "", location.pathname + ((saved && saved.hash) || location.hash || ""));
    if (err) return {error: friendly({msg: err}, 400)};
    if (!saved || !on()) return null;
    try { store(await raw("/auth/v1/token?grant_type=pkce", {method: "POST", auth: false, body: {auth_code: code, code_verifier: saved.verifier}})); return {ok: true}; }
    catch (e) { return {error: e.message}; }
  }
  // Google accounts start with a username made from their Google name; they can pick their own once.
  async function setUsername(u) { u = checkUser(u); await raw("/rest/v1/rpc/set_username", {method: "POST", body: {new_name: u}}); }
  const cleanZone = z => { const o = {}; for (const [k, v] of Object.entries(z || {})) { const q = parseInt(v, 10); if (typeof k === "string" && k.length < 40 && q > 0 && q <= 60) o[k] = q; } return o; };
  const cleanDeck = (b, id) => ({id, name: String(b.name || "Untitled deck").slice(0, 80), mc: b.mc ? String(b.mc).slice(0, 40) : null,
    main: cleanZone(b.main), scene: cleanZone(b.scene), story: cleanZone(b.story), notes: String(b.notes || "").slice(0, 4000)});
  async function getCards() { const rows = await raw("/rest/v1/collections?select=cards"); return (rows && rows[0] && rows[0].cards) || {}; }
  async function putCards(cards) { await raw("/rest/v1/collections", {method: "POST", headers: {Prefer: "resolution=merge-duplicates,return=minimal"}, body: {cards, updated: new Date().toISOString()}}); }

  /* Answers the same requests, with the same replies, as the PC server's account endpoints, so the rest of the app
     doesn't need to know where accounts live. Returns undefined for anything that isn't about accounts. */
  async function handle(method, path, body) {
    body = body || {};
    if (path === "/register" && method === "POST") { await register(body.username, body.password); return {user: await me()}; }
    if (path === "/login" && method === "POST") { await login(body.username, body.password); return {user: await me()}; }
    if (path === "/logout" && method === "POST") { await logout(); return {ok: true}; }
    if (path === "/password" && method === "POST") {
      const u = await me(); if (!u) throw new Error("Sign in first.");
      try { await login(u.username, body.old); } catch { throw new Error("Your current password is wrong."); }
      if (String(body.new || "").length < 8) throw new Error("Pick a longer password (at least 8 characters).");
      await raw("/auth/v1/user", {method: "PUT", body: {password: body.new}}); return {ok: true};
    }
    if (path === "/decks" && method === "GET") {
      const rows = await raw("/rest/v1/decks?select=data,updated&order=updated.desc");
      return {decks: (rows || []).map(r => Object.assign({}, r.data, {updated: Date.parse(r.updated)}))};
    }
    const dm = path.match(/^\/decks\/(.+)$/);
    if (dm) {
      let id = decodeURIComponent(dm[1]);
      if (method === "DELETE") { await raw("/rest/v1/decks?id=eq." + encodeURIComponent(id), {method: "DELETE", headers: {Prefer: "return=minimal"}}); return {ok: true}; }
      if (method === "PUT") {
        if (!/^[A-Za-z0-9_-]{4,40}$/.test(id)) id = "d" + Math.random().toString(16).slice(2, 18);
        const d = cleanDeck(body, id), now = new Date();
        await raw("/rest/v1/decks", {method: "POST", headers: {Prefer: "resolution=merge-duplicates,return=minimal"}, body: {id, name: d.name, data: d, updated: now.toISOString()}});
        return {deck: Object.assign({}, d, {updated: now.getTime()})};
      }
    }
    if (path === "/collection" && method === "GET") return {collection: await getCards()};
    if (path === "/collection" && method === "PUT") {
      const cur = body.replace ? {} : await getCards();
      for (const [k, v] of Object.entries(body.set || {})) { const q = parseInt(v, 10); if (typeof k !== "string" || k.length >= 40) continue; if (q > 0 && q <= 999) cur[k] = q; else delete cur[k]; }
      await putCards(cur); return {collection: cur};
    }
    if (path === "/prefs" && method === "GET") { const u = await me(); return {prefs: u ? u.prefs : {}}; }
    if (path === "/prefs" && method === "PUT") {
      for (const [k, v] of Object.entries(body.set || {})) {
        if (v === null) await raw("/rest/v1/prefs?key=eq." + encodeURIComponent(k), {method: "DELETE", headers: {Prefer: "return=minimal"}});
        else await raw("/rest/v1/prefs", {method: "POST", headers: {Prefer: "resolution=merge-duplicates,return=minimal"}, body: {key: k, value: v}});
      }
      return {ok: true};
    }
    return undefined;
  }

  // Short-lived relay (TURN) logins for online games, from the turn-credentials function. Cached for 12 hours.
  async function iceServers() {
    const fallback = [{urls: "stun:stun.cloudflare.com:3478"}, {urls: "stun:stun.l.google.com:19302"}];
    if (!on()) return fallback;
    try {
      const c = JSON.parse(localStorage.getItem("hdl-ice") || "null");
      if (c && c.until > Date.now()) return c.list;
      const r = await fetch(CFG.url + "/functions/v1/turn-credentials", {method: "POST", headers: {apikey: CFG.key}});
      const j = await r.json();
      if (!r.ok || !Array.isArray(j.iceServers)) return fallback;
      const list = fallback.concat(j.iceServers);
      localStorage.setItem("hdl-ice", JSON.stringify({list, until: Date.now() + 12 * 3600e3}));
      return list;
    } catch { return fallback; }
  }

  // Public rooms: a live list of rooms waiting for an opponent, kept by Supabase Realtime presence (nothing is stored
  // in the database). A host shows up while it tracks its room and drops off when it untracks or its connection closes.
  // onList gets everyone else's rooms each time the list changes.
  function roomBoard(onList) {
    if (!on() || typeof WebSocket === "undefined") return null;
    const topic = "realtime:mlptcg-public-rooms", me = "c" + Math.random().toString(36).slice(2, 12);
    let ws = null, ref = 0, joined = false, closed = false, hb = 0, meta = null, state = {}, retry = 0;
    const send = (event, payload, t) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify({topic: t || topic, event, payload, ref: String(++ref), join_ref: "1"})); };
    const emit = () => onList(Object.entries(state).filter(([k, v]) => k !== me && v.length).map(([k, v]) => Object.assign({}, v[v.length - 1], {key: k})));
    const track = () => send("presence", meta ? {type: "presence", event: "track", payload: meta} : {type: "presence", event: "untrack"});
    function connect() {
      if (closed) return;
      ws = new WebSocket(CFG.url.replace(/^http/, "ws") + "/realtime/v1/websocket?apikey=" + encodeURIComponent(CFG.key) + "&vsn=1.0.0");
      ws.onopen = () => {
        retry = 0;
        send("phx_join", {config: {broadcast: {self: false}, presence: {key: me, enabled: true}, private: false}, access_token: CFG.key});
        hb = setInterval(() => send("heartbeat", {}, "phoenix"), 25000);
      };
      ws.onmessage = e => {
        let m; try { m = JSON.parse(e.data); } catch { return; }
        if (!m || m.topic !== topic) return;
        if (m.event === "phx_reply" && !joined && m.payload && m.payload.status === "ok") { joined = true; if (meta) track(); return; }
        if (m.event === "presence_state") { state = {}; for (const [k, v] of Object.entries(m.payload || {})) state[k] = (v && v.metas) || []; emit(); return; }
        if (m.event === "presence_diff") {
          const p = m.payload || {};
          for (const [k, v] of Object.entries(p.leaves || {})) { const gone = new Set(((v && v.metas) || []).map(x => x.phx_ref)); state[k] = (state[k] || []).filter(x => !gone.has(x.phx_ref)); if (!state[k].length) delete state[k]; }
          for (const [k, v] of Object.entries(p.joins || {})) state[k] = (state[k] || []).concat((v && v.metas) || []);
          emit();
        }
      };
      ws.onclose = () => { clearInterval(hb); joined = false; state = {}; if (!closed) { emit(); setTimeout(connect, Math.min(30000, 1000 * 2 ** retry++)); } };
    }
    connect();
    return {
      track(m) { meta = m; if (joined) track(); },
      untrack() { if (!meta) return; meta = null; if (joined) track(); },
      close() { closed = true; clearInterval(hb); try { ws.close(); } catch {} },
    };
  }

  window.MLPCloud = {on, handle, me, signedIn: () => !!sess, iceServers, roomBoard, getCards, putCards, loginName, google, finishRedirect, setUsername,
    googleOn: () => on() && CFG.google};
})();
