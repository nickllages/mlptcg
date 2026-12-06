/* Cloud accounts (Supabase): one account that works on the website, the phone apps and every PC, with decks,
   collection and settings saved online. Talks to Supabase's REST API directly (no SDK). The URL and key below are
   public by design: row-level security in the database (cloud/schema.sql) lets each person reach only their own rows.
   Usernames are turned into a login name "<username>@players.mlptcg.example" because Supabase logins are email-
   shaped; that address is reserved and never receives mail, and no real email is collected. */
(() => {
  const CFG = {url: "https://oqftxonyokelycycgbxe.supabase.co", key: "sb_publishable_LnDAxDM0bJYmQXkBj943gQ_uzJACLli"};  // Supabase project URL and publishable (anon) key
  const DOMAIN = "players.mlptcg.example";
  const SKEY = "hdl-cloud-session";
  const USER_RE = /^[A-Za-z0-9_.-]{3,24}$/;
  const on = () => !!(CFG.url && CFG.key);
  let sess = null;
  try { sess = JSON.parse(localStorage.getItem(SKEY) || "null"); } catch {}
  const save = s => { sess = s; if (s) localStorage.setItem(SKEY, JSON.stringify(s)); else localStorage.removeItem(SKEY); };
  const store = j => save({at: j.access_token, rt: j.refresh_token, exp: Date.now() + ((j.expires_in || 3600) - 60) * 1000, uid: j.user && j.user.id});

  function friendly(j, status) {
    const m = (j && (j.msg || j.message || j.error_description || j.error)) || "";
    if (/invalid login credentials/i.test(m)) return "Wrong username or password.";
    if (/already registered|already exists|duplicate/i.test(m)) return "That username is taken.";
    if (/password should be|weak password/i.test(m)) return "Pick a longer password (at least 8 characters).";
    if (/rate limit|too many/i.test(m) || status === 429) return "Too many tries. Wait a minute and try again.";
    if (/email not confirmed/i.test(m)) return "This account isn't active yet (email confirmation is still on in Supabase).";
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
    const [rows, prefs] = await Promise.all([raw("/rest/v1/profiles?select=id,username,is_admin"), raw("/rest/v1/prefs?select=key,value")]);
    const p = rows && rows[0]; if (!p) return null;
    return {id: p.id, username: p.username, is_admin: p.is_admin ? 1 : 0, prefs: Object.fromEntries((prefs || []).map(r => [r.key, r.value]))};
  }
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

  window.MLPCloud = {on, handle, me, signedIn: () => !!sess, iceServers, getCards, putCards, loginName};
})();
