/* MLPTCG front end. Talks to the local server at /api; still usable read-only when the server is unreachable. */
(function () {
"use strict";
const D = window.MLP_DATA || {cards: [], decks: [], sprites: {}, built: ""};
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = s => String(s ?? "").replace(/[&<>"']/g, ch => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[ch]));
const pct = x => Math.round(x * 100) + "%";
const fmt1 = x => (Math.round(x * 10) / 10).toFixed(1);
const lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

/* ================= Cards ================= */
const C = Object.create(null);
for (const c of D.cards) C[c.id] = c;
const KEY = new Map();
function key(id) {
  if (!id) return id;
  if (KEY.has(id)) return KEY.get(id);
  const c = C[id]; const k = (c && c.copy) || id; let r = C[k] ? k : id;
  const s = k.replace(/^※/, "").replace(/-(S|TO|TOS)$/, "").replace(/^(.+-ER\d+)[DN]$/, "$1");
  if (C[s]) r = s; else { const s2 = s.replace(/P$/, ""); if (C[s2]) r = s2; }
  KEY.set(id, r); return r;
}
// Data fix: SD01-SPR06 "Meteor Shower" is an Event (the wiki lists it so; its text has no Item abilities).
if (C["SD01-SPR06"] && C["SD01-SPR06"].type === "item") C["SD01-SPR06"].type = "event";
// A few base cards only carry their rules text on an alternate-art copy (BP03-ER01/02): give the base card that text.
for (const c of D.cards) { const b = C[key(c.id)]; if (b && b !== c && !b.text && c.text && !/art card\)$/.test(c.text)) b.text = c.text; }
const TYPE_LABEL = {"character": "Character", "event": "Event", "item": "Item", "scene": "Scene", "story": "Story", "main-character": "Main Character", "token": "Token"};
const typeLabel = t => TYPE_LABEL[t] || (t || "Card");
const ZONE_OF = t => t === "main-character" ? "mc" : t === "scene" ? "scene" : t === "story" ? "story" : (t === "character" || t === "event" || t === "item") ? "main" : null;
const released = c => c && (c.status === "released" || c.status === "dream-only");
function txt(c) {
  if (!c) return "";
  let t = c.text;
  if (!t || /art card\)$/.test(t)) { const b = C[key(c.id)]; if (b && b !== c && b.text) t = b.text; }
  return t || "";
}
const CANON = D.cards.filter(c => key(c.id) === c.id && !/^※/.test(c.id));
const ALTS = new Map();
for (const c of D.cards) { const k = key(c.id); if (k !== c.id) { if (!ALTS.has(k)) ALTS.set(k, []); ALTS.get(k).push(c); } }
const SET_ORDER = ["SD01", "BP01", "BP02", "BP03", "BP04", "PR", "BP05", "SD02", "TR01", "TK"];
const setRank = s => { const i = SET_ORDER.indexOf(s); return i < 0 ? 50 : i; };
const cardSort = (a, b) => setRank(a.set) - setRank(b.set) || a.id.localeCompare(b.id, undefined, {numeric: true});

const ROWS = {};
for (const id in D.sprites) { const [s, i] = D.sprites[id]; ROWS[s] = Math.max(ROWS[s] || 0, Math.floor(i / 10) + 1); }
function artStyle(id) {
  const sp = D.sprites[id] || D.sprites[key(id)];
  if (!sp) return null;
  const [s, i] = sp, col = i % 10, row = Math.floor(i / 10), rows = ROWS[s];
  return `background-image:url(sprites/s${s}.jpg);background-size:1000% ${rows * 100}%;background-position:${col * 100 / 9}% ${rows > 1 ? row * 100 / (rows - 1) : 0}%`;
}
function art(id, cls) {
  const c = C[id] || C[key(id)]; const st = artStyle(id);
  if (st) return `<div class="art ${cls || ""}" style="${st}" role="img" aria-label="${esc(c ? c.name : id)}"></div>`;
  return `<div class="art art-ph ${cls || ""}"><span>${esc(c ? c.name : id)}</span><small>${esc(typeLabel(c && c.type))}</small></div>`;
}
/* Prices (average of PriceCharting completed sales and Sunshine Games store prices) */
const PRICES = (D.prices && D.prices.cards) || {};
const PRICE_SRC = (D.prices && D.prices.sources) || {};
const HIGH_RARITY = new Set(["SR", "GR", "SPR", "RR"]);
const isHighRarity = c => c && (HIGH_RARITY.has(String(c.rarity || "").replace("※", "")) || String(c.rarity || "").startsWith("※") || String(c.id).startsWith("※"));
const priceOf = id => PRICES[id] || PRICES[key(id)] || null;
const money = v => "$" + Number(v).toFixed(2);
function deckValue(zones) { let v = 0, n = 0; for (const z of zones) for (const [k, q] of Object.entries(z || {})) { const p = priceOf(k); if (p) { v += p.avg * q; n += q; } } return {v, n}; }
const pips = c => (c.cost != null ? `<span class="pip h" title="Harmony cost">${c.cost}</span>` : "") + (c.insp != null ? `<span class="pip i" title="Inspiration">${c.insp}</span>` : "");
const effectHtml = t => esc(t).replace(/\[([^\]]+)\]/g, '<span class="kw">[$1]</span>');

/* ================= Decks & archetypes ================= */
const sumM = m => { let s = 0; for (const v of m.values()) s += v; return s; };
const MC_NAMES = new Set(D.cards.filter(c => c.type === "main-character").map(c => c.name));
const CMC = new Set(["Apple Bloom", "Scootaloo", "Sweetie Belle"]);
const STYLE_TAGS = ["Aggro", "Midrange", "Control", "Combo", "Ramp", "Tempo", "Anti-Meta", "Inspo Boost Denial", "Items", "Events", "Budget", "Beginner Friendly"];
function deckThemes(main) {
  const total = sumM(main) || 1, share = new Map();
  for (const [k, q] of main) {
    const kws = new Set((C[k] && C[k].kw) || []);
    for (const w of kws) share.set(w, (share.get(w) || 0) + q);
    if ([...kws].some(w => CMC.has(w))) share.set("Cutie Mark Crusaders", (share.get("Cutie Mark Crusaders") || 0) + q);
  }
  return [...share].filter(([w, v]) => v / total >= 0.2 && !MC_NAMES.has(w) && !CMC.has(w)).map(([w]) => w);
}
const DECKS = D.decks.map(d => {
  const z = zone => { const m = new Map(); for (const [id, q] of (d[zone] || [])) { const k = key(id); m.set(k, (m.get(k) || 0) + q); } return m; };
  const main = z("main"), scene = z("scene"), story = z("story");
  const mcKey = d.mc ? key(d.mc) : null, mcCard = C[mcKey];
  let st = null; for (const k of story.keys()) { if (C[k]) { st = C[k]; break; } }
  const counts = {main: sumM(main), scene: sumM(scene), story: sumM(story)};
  const styles = new Set((d.tags || []).filter(t => STYLE_TAGS.includes(t)));
  if (d.style) { const p = String(d.style).split("·")[0].trim(); if (p) styles.add(p); }
  return Object.assign({}, d, {
    mainM: main, sceneM: scene, storyM: story, mcKey, arch: mcCard ? mcCard.name : "Unknown",
    storyTitle: st ? (st.title || st.name) : null, themes: deckThemes(main), styles: [...styles],
    tour: d.src === "dreamtcg" || (d.tags || []).some(t => /tournament/i.test(t)),
    counts, legal: counts.main === 50 && counts.scene === 15 && counts.story === 4 && !!mcKey
  });
});
const topOf = (ds, f) => { const m = new Map(); for (const d of ds) { const v = f(d); if (v) m.set(v, (m.get(v) || 0) + 1); } return [...m.entries()].sort((a, b) => b[1] - a[1]); };

/* Archetype catalogue: Main Characters, themes, playstyles and Main Character + theme combos. */
const ARCHES = (() => {
  const out = [], add = (id, label, kind, match, min) => {
    const ds = DECKS.filter(match);
    if (ds.length >= (min || 2)) { const mc = topOf(ds, d => d.mcKey)[0]; out.push({id, label, kind, match, decks: ds, mc: mc ? mc[0] : null}); }
  };
  for (const [name] of topOf(DECKS, d => d.arch)) if (name !== "Unknown") add("mc:" + name, name, "Main Character", d => d.arch === name, 1);
  const themes = topOf(DECKS.flatMap(d => d.themes.map(t => ({t}))), x => x.t).map(x => x[0]);
  for (const t of themes) add("theme:" + t, t, "Theme", d => d.themes.includes(t));
  for (const s of topOf(DECKS.flatMap(d => d.styles.map(t => ({t}))), x => x.t).map(x => x[0])) add("style:" + s, s, "Playstyle", d => d.styles.includes(s), 3);
  for (const m of out.filter(a => a.kind === "Main Character").map(a => a.label)) for (const t of themes) add("combo:" + m + "|" + t, m + " · " + t, "Main Character + Theme", d => d.arch === m && d.themes.includes(t), 3);
  out.push({id: "all", label: "All decks", kind: "Everything", match: () => true, decks: DECKS, mc: null});
  return out;
})();
const ARCH_BY_ID = new Map(ARCHES.map(a => [a.id, a]));
const MC_ARCH = name => ARCH_BY_ID.get("mc:" + name);

const PLAY = new Map();
for (const a of ARCHES.filter(x => x.kind === "Main Character")) {
  const ds = a.decks.filter(d => d.legal); if (!ds.length) continue;
  const agg = new Map();
  for (const d of ds) for (const zm of [d.mainM, d.sceneM, d.storyM]) for (const [k, q] of zm) { const x = agg.get(k) || {n: 0, c: 0}; x.n++; x.c += q; agg.set(k, x); }
  for (const [k, x] of agg) { if (!PLAY.has(k)) PLAY.set(k, []); PLAY.get(k).push({arch: a.label, rate: x.n / ds.length, avg: x.c / x.n, n: ds.length}); }
}
const USED = new Map();
for (const d of DECKS) for (const zm of [d.mainM, d.sceneM, d.storyM]) for (const k of zm.keys()) USED.set(k, (USED.get(k) || 0) + 1);

/* ================= Server, account and collection ================= */
const S = {online: false, me: null, own: {}, decks: lsGet("hdl-local-decks", []), ai: null, invite: null};
const STATIC_SITE = /\.github\.io$/i.test(location.hostname);
/* Server address: empty = same place the page came from (the PC app). The phone apps and the online edition
   can point at an MLPTCG server on your Wi-Fi or Tailscale; they then sign in with a token instead of a cookie. */
const IS_NATIVE = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
// Phones (the phone apps, and the website opened on a phone) have no deck assistant: it only runs in the Windows app.
// Everything about it is left out there: the Assistant page and menu entry, the builder's assistant window and button.
const NO_AI = IS_NATIVE || matchMedia("(pointer: coarse) and (max-width: 820px)").matches;
if (NO_AI) {
  document.documentElement.classList.add("no-ai");
  const mi = document.querySelector('.menu .mi[data-views="builder assistant"]');
  if (mi) { mi.dataset.views = "builder"; mi.innerHTML = `<a class="mbtn" href="#builder" data-view="builder">Build</a>`; }
  const os = document.getElementById("o-sub"); if (os) os.textContent = "Track which cards you own. The builder and the Top Decks list use it to show what you can build and what to swap.";
}
const apiBase = () => { const s = lsGet("hdl-server", ""); return s ? s.replace(/\/?$/, "/") : ""; };
const authHeaders = () => { const t = apiBase() ? lsGet("hdl-token", "") : ""; return t ? {"Authorization": "Bearer " + t} : {}; };
async function api(method, path, body) {
  // Cloud accounts: account requests go to Supabase (cloud.js); everything else (AI, tools) still goes to a server.
  if (S.cloud && path !== "/status") { const r = await MLPCloud.handle(method, path, body); if (r !== undefined) return r; }
  if (S.cloud && S.me && (path === "/chat" || path.startsWith("/tool/"))) body = Object.assign({}, body, {owned: S.own});
  const base = apiBase();
  const r = await fetch(base + "api" + path, {method, credentials: base ? "omit" : "same-origin", headers: Object.assign(body ? {"Content-Type": "application/json"} : {}, authHeaders()), body: body ? JSON.stringify(body) : undefined});
  let j = {}; try { j = await r.json(); } catch {}
  if (!r.ok) { const e = new Error(j.error || `Request failed (${r.status})`); e.status = r.status; throw e; }
  return j;
}
const owned = k => (S.me ? (S.own[k] || 0) : null);
function ownershipOf(d) {
  let need = 0, have = 0;
  for (const zm of [d.mainM, d.sceneM, d.storyM]) for (const [k, q] of zm) { need += q; have += Math.min(q, S.own[k] || 0); }
  if (d.mcKey) { need++; if (S.own[d.mcKey]) have++; }
  return need ? have / need : 0;
}
async function refreshAccount() {
  // S.server: an MLPTCG server answers (AI assistant, updates). S.online: accounts are available, from the cloud
  // (cloud.js) when it's set up, otherwise from the server's own database.
  S.cloud = !!(window.MLPCloud && MLPCloud.on());
  let st = null;
  if (!(STATIC_SITE && !apiBase())) { try { st = await api("GET", "/status"); } catch {} }  // the website has no server unless you connect one
  S.server = !!st; S.ai = st ? st.ai : null; S.lan = st ? st.lan || [] : []; S.canSetupAI = !!(st && st.can_setup_ai);
  if (st && st.ai_setup_busy && S.canSetupAI && !S.aiShown) { S.aiShown = true; setTimeout(showAISetup, 600); }  // started by the installer
  if (st && st.update && st.update.ready && !IS_NATIVE && !$("#ota-bar"))
    updateBar(st.update.error || "A new version of MLPTCG has been downloaded. It installs the next time you open MLPTCG (close it and open it again).");
  try {
    if (S.cloud) { S.invite = null; S.me = await MLPCloud.me(); }
    else { if (!st) throw new Error("no server"); S.me = st.user; S.invite = st.invite_code; }
    S.online = true;
    if (S.me) {
      const [c, dk] = await Promise.all([api("GET", "/collection"), api("GET", "/decks")]);
      S.own = c.collection || {}; S.decks = dk.decks || [];
    } else { S.own = {}; S.decks = lsGet("hdl-local-decks", []); }
  } catch { S.online = false; S.me = null; S.own = {}; S.decks = lsGet("hdl-local-decks", []); }
  S.meKnown = true; applyPalette(PALETTE); if ($("#v-settings") && !$("#v-settings").hidden) renderSettings();  // Spike's palette depends on the account
  $("#offline").hidden = S.online;
  if (!S.online && (STATIC_SITE || IS_NATIVE)) {
    $("#offline").innerHTML = `${IS_NATIVE ? "The card database, consensus, top decks, deck builder and solo play work right here on your phone, and decks save on this device." : "This is the online edition of MLPTCG. The card database, consensus, top decks, deck builder and solo play all work here, and decks save in this browser."} Online play works here too: in Play, join a public room or open your own. Accounts, collections${NO_AI ? "" : " and the AI assistant"} need an MLPTCG server running on a PC. <button class="btn small" id="connect-btn" style="margin-left:6px">${apiBase() ? "Change server" : "Connect to your server"}</button>`;
    $("#connect-btn").onclick = showConnect;
  }
  $$("[data-auth]").forEach(el => el.hidden = !S.me);
  const ub = $("#userbtn");
  ub.textContent = S.me ? S.me.username : (S.online ? "Sign in" : "Offline");
  ub.classList.toggle("signed", !!S.me);
  ub.disabled = !S.online;
}
const saveOwn = (() => {
  let pending = {}, t;
  return (k, q) => {
    S.own[k] = q; if (!q) delete S.own[k];
    pending[k] = q; clearTimeout(t);
    t = setTimeout(async () => { const body = {set: pending}; pending = {}; try { await api("PUT", "/collection", body); } catch (e) { toast("Couldn't save collection: " + e.message); } }, 450);
  };
})();

/* ================= Shared UI ================= */
let toastT;
function toast(msg) {
  let t = $(".toast"); if (!t) { t = document.createElement("div"); t.className = "toast"; t.setAttribute("role", "status"); document.body.appendChild(t); }
  t.textContent = msg; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => t.hidden = true, 2600);
}
async function copyText(text, okMsg) {
  try { await navigator.clipboard.writeText(text); toast(okMsg || "Copied"); }
  catch { openModal(`<h2 style="font-size:18px;margin-bottom:8px">Copy this list</h2><textarea id="m-copy" readonly>${esc(text)}</textarea><div class="btnrow" style="margin-top:10px"><button class="btn" data-close>Close</button></div>`); const ta = $("#m-copy"); ta.focus(); ta.select(); }
}
function openModal(html) { $("#layer").innerHTML = `<div class="modal"><div class="scrim" data-close></div><div class="box" role="dialog" aria-modal="true">${html}</div></div>`; }
let panelStack = [];
function closeLayer() { $("#layer").innerHTML = ""; panelStack = []; }
function openPanel(fn, push, after) { if (!push) panelStack = []; panelStack.push({fn, after}); renderPanel(); }
function renderPanel() {
  const top = panelStack[panelStack.length - 1]; if (!top) return closeLayer();
  const back = panelStack.length > 1 ? `<button class="btn small" data-back>← Back</button>` : `<span></span>`;
  $("#layer").innerHTML = `<div class="scrim" data-close></div><aside class="panel" role="dialog" aria-modal="true" tabindex="-1"><div class="panel-top">${back}<button class="btn small" data-close>Close</button></div><div id="panel-body">${top.fn()}</div></aside>`;
  if (top.after) top.after();
}
document.addEventListener("click", e => {
  if (e.target.closest("[data-close]")) { closeLayer(); return; }
  if (e.target.closest("[data-back]")) { panelStack.pop(); renderPanel(); return; }
  const own = e.target.closest("[data-own]");
  if (own) { const k = own.dataset.own, d = +own.dataset.d; const q = Math.max(0, Math.min(99, (S.own[k] || 0) + d)); saveOwn(k, q); $$(`[data-ownq="${CSS.escape(k)}"]`).forEach(x => x.textContent = q); return; }
  const rep = e.target.closest("[data-replace]");
  if (rep) { showReplacements(rep.dataset.replace, !!e.target.closest(".panel"), rep.dataset.swap === "1"); return; }
  const card = e.target.closest("[data-card]");
  if (card && !e.target.closest("[data-add],[data-inc],[data-dec],[data-noopen]")) { showCard(card.dataset.card, !!e.target.closest(".panel")); return; }
  const deck = e.target.closest("[data-deck]");
  if (deck) { showDeck(deck.dataset.deck, !!e.target.closest(".panel")); return; }
  const add = e.target.closest("[data-add]");
  if (add) { addToDeck(add.dataset.add, 1); return; }
});
document.addEventListener("keydown", e => { if (e.key === "Escape" && $("#layer").innerHTML) closeLayer(); });

function ownStepper(k) {
  if (!S.me) return "";
  return `<span class="stepper" data-noopen><button class="btn icon small" data-own="${esc(k)}" data-d="-1" aria-label="Own one fewer">−</button><span class="qn" data-ownq="${esc(k)}">${S.own[k] || 0}</span><button class="btn icon small" data-own="${esc(k)}" data-d="1" aria-label="Own one more">+</button></span>`;
}

function showCard(id, push) {
  const k = key(id);
  openPanel(() => {
    const c = C[k] || C[id];
    if (!c) return `<p>Card not found.</p>`;
    const t = txt(c), alts = ALTS.get(c.id) || [], play = (PLAY.get(c.id) || []).slice().sort((a, b) => b.rate - a.rate), zone = ZONE_OF(c.type);
    const facts = [`<span class="tag acc">${esc(typeLabel(c.type))}</span>`, c.set ? `<span class="tag">${esc(c.set)}${c.series ? " · " + esc(c.series) : ""}</span>` : "",
      c.rarity ? `<span class="tag">${esc(c.rarity)}</span>` : "", c.stage ? `<span class="tag">Stage ${esc(c.stage)}</span>` : "", c.everyday ? `<span class="tag acc">Everyday</span>` : "",
      released(c) ? "" : `<span class="tag warn">${c.status === "upcoming" ? "Not released yet" : c.status === "chinese-exclusive" ? "Chinese release only" : esc(c.status || "")}</span>`].join(" ");
    return `<div class="cd"><div>${art(c.id)}</div><div style="min-width:0">
        <div class="mono muted">${esc(c.id)}</div><h2>${esc(c.name)}</h2>
        ${c.title && c.type === "story" ? `<div class="muted">${esc(c.title)}${c.sub ? " · " + esc(c.sub.trim()) : ""}</div>` : ""}
        <div class="facts">${pips(c)} ${facts}</div>
        ${(c.kw && c.kw.length) ? `<div class="facts">${c.kw.map(x => `<span class="tag">${esc(x)}</span>`).join(" ")}</div>` : ""}
        ${S.me ? `<div style="display:flex;align-items:center;gap:8px;margin-top:8px"><b style="font-size:13px">In my collection</b>${ownStepper(c.id)}</div>` : ""}
        <div class="btnrow" style="margin-top:10px">
          ${zone ? `<button class="btn primary small" data-add="${esc(c.id)}">Add to deck</button>` : ""}
          ${zone && zone !== "mc" && S.server ? `<button class="btn small" data-replace="${esc(c.id)}">Find replacements</button>` : ""}
          ${c.img ? `<a class="btn small" href="${esc(c.img)}" target="_blank" rel="noopener">Full-size image</a>` : ""}
          ${c.wiki ? `<a class="btn small" href="${esc(c.wiki)}" target="_blank" rel="noopener">Wiki</a>` : ""}
        </div></div></div>
      ${t ? `<div class="effect">${effectHtml(t)}</div>` : `<div class="effect muted">No effect text on file for this card.</div>`}
      ${(() => { const rows = [c, ...alts].map(x => [x, PRICES[x.id]]).filter(r => r[1]);
        if (!rows.length) return isHighRarity(c) ? `<p class="muted" style="font-size:13px">No price data for this card yet.</p>` : "";
        return `<h3 style="font-size:15px;margin:16px 0 6px">Average price</h3><table class="mini-table"><tbody>${rows.map(([x, p]) => `<tr><td><span class="mono">${esc(x.id)}</span>${x.id.startsWith("※") ? ' <span class="tag">alt art</span>' : ""}</td><td class="num"><b>${money(p.avg)}</b></td><td class="muted" style="font-size:12px">${Object.entries(p.src).map(([s, v]) => `${esc((PRICE_SRC[s] || s).replace(/\s*\(.*\)/, ""))} ${money(v)}${s === "ebay" && p.ebay_listings ? ` (${p.ebay_listings} listings)` : ""}`).join(" · ")}</td></tr>`).join("")}</tbody></table><p class="muted" style="font-size:11px;margin:4px 0 0">PriceCharting = completed sales, ungraded. Sunshine Games = store price. eBay = median Buy It Now asking price. Updated ${esc((D.prices || {}).updated || "")}.</p>`; })()}
      <h3 style="font-size:15px;margin:16px 0 6px">Play rate by Main Character</h3>
      ${play.length ? `<table class="mini-table"><tbody>${play.map(p => `<tr><td>${esc(p.arch)}</td><td style="width:45%"><div class="rate"><div class="track"><div class="fill" style="width:${p.rate * 100}%"></div></div><b>${pct(p.rate)}</b></div></td><td class="num muted">${fmt1(p.avg)} avg · ${p.n} decks</td></tr>`).join("")}</tbody></table>` : `<p class="muted">Not in any complete decklist we collected.</p>`}
      ${alts.length ? `<h3 style="font-size:15px;margin:16px 0 6px">Other printings (${alts.length})</h3><p class="mono muted">${alts.map(a => esc(a.id)).join(" · ")}</p>` : ""}`;
  }, push);
}

/* Replacement finder (server engine). swap=true offers a "Swap in" button for the open deck. */
function showReplacements(id, push, swap) {
  const k = key(id), c = C[k] || {name: k};
  const mc = B.mc && C[B.mc] ? C[B.mc].name : null;
  let state = {loading: true, data: null, err: null, ownedOnly: false};
  const load = async () => {
    state.loading = true; renderPanel();
    const full = Object.entries(B.main).filter(([, q]) => q >= 4).map(([x]) => x);
    try { state.data = await api("POST", "/tool/find_replacements", {card: k, archetype: mc || undefined, owned_only: state.ownedOnly && !!S.me, limit: 10, exclude: swap ? full : []}); state.err = state.data.error || null; }
    catch (e) { state.err = e.message; }
    state.loading = false; renderPanel();
  };
  openPanel(() => {
    const opts = (state.data && state.data.options) || [];
    return `<h2 style="font-size:20px">Replacements for ${esc(c.name)}</h2><div class="mono muted">${esc(k)}${state.data && state.data.archetype ? " · ranked for " + esc(state.data.archetype) : ""}</div>
      ${S.me ? `<label class="check" style="margin-top:8px"><input type="checkbox" id="r-own" ${state.ownedOnly ? "checked" : ""}> Only cards I own</label>` : ""}
      ${state.loading ? `<p class="muted">Searching…</p>` : state.err ? `<p class="err">${esc(state.err)}</p>` : !opts.length ? `<p class="muted">No similar cards found.</p>` :
      `<div class="repl">${opts.map(o => `<div class="row"><div data-card="${esc(o.id)}">${art(o.id)}</div><div class="nm" data-card="${esc(o.id)}"><b>${esc(o.name)}</b><span><span class="mono">${esc(o.id)}</span>${o.cost != null ? ' · <span class="hcost">' + o.cost + " Harmony</span>" : ""}${o.owned != null ? ` · <span class="${o.owned ? "owned-tag" : "short-tag"}">own ${o.owned}</span>` : ""}${swap && B.main[o.id] ? ` · ${B.main[o.id]} already in deck` : ""}</span><div class="why">${esc((o.why || []).join(" · "))}</div></div>
        <div class="ctrl">${swap ? `<button class="btn small primary" data-swapin="${esc(o.id)}">Swap in</button>` : `<button class="btn small" data-add="${esc(o.id)}">Add</button>`}</div></div>`).join("")}</div>`}`;
  }, push, () => {
    const r = $("#r-own"); if (r) r.onchange = () => { state.ownedOnly = r.checked; load(); };
    $$("[data-swapin]").forEach(b => b.onclick = () => {
      const n = $("#panel-body") && b.dataset.swapin; const z = ZONE_OF((C[k] || {}).type);
      if (!z || z === "mc") return;
      const q = B[z][k] || 0; if (!q) { toast("That card isn't in your deck anymore"); return; }
      delete B[z][k]; B[z][n] = (B[z][n] || 0) + q; saveDraft(); renderBuilder(); closeLayer(); toast(`Swapped ${q}× ${c.name} for ${(C[n] || {}).name}`);
    });
  });
  load();
}

function deckText(name, mc, zones) {
  const line = (k, q) => `${q} ${C[k] ? C[k].name : k} (${k})`;
  let s = `${name}\n\nMain Character: ${mc ? (C[mc] ? C[mc].name : mc) + " (" + mc + ")" : "none"}\n`;
  const sec = (title, m) => { const arr = [...m.entries()].sort((a, b) => cmpCards(a[0], b[0])); s += `\n${title} (${sumM(m)})\n` + arr.map(([k, q]) => line(k, q)).join("\n") + "\n"; };
  sec("Main Deck", zones.main); sec("Scene Deck", zones.scene); sec("Story Deck", zones.story);
  return s;
}
const TYPE_ORDER = {"character": 0, "event": 1, "item": 2, "scene": 3, "story": 4};
const STAGE_N = {I: 1, II: 2, III: 3, IV: 4};
function cmpCards(a, b) {
  const x = C[a] || {}, y = C[b] || {};
  if (x.type === "story" && y.type === "story") return (STAGE_N[x.stage] || 9) - (STAGE_N[y.stage] || 9);
  return (TYPE_ORDER[x.type] ?? 9) - (TYPE_ORDER[y.type] ?? 9) || (x.cost ?? 0) - (y.cost ?? 0) || String(x.name).localeCompare(String(y.name)) || a.localeCompare(b);
}
function deckGrid(m) {
  const arr = [...m.entries()].sort((a, b) => cmpCards(a[0], b[0]));
  return `<div class="dl-grid">${arr.map(([k, q]) => { const o = owned(k); return `<button class="dl-card" data-card="${esc(k)}">${art(k)}<span class="q">${q}</span><small>${esc(C[k] ? C[k].name : k)}</small>${o != null && o < q ? `<small class="short-tag">own ${o}</small>` : ""}</button>`; }).join("")}</div>`;
}
const rankLabel = r => r === 1 ? "1st" : r === 2 ? "2nd" : r === 3 ? "3rd" : r ? r + "th" : "";
const deckToObj = d => ({name: d.name || "Imported deck", mc: d.mcKey, main: Object.fromEntries(d.mainM), scene: Object.fromEntries(d.sceneM), story: Object.fromEntries(d.storyM)});
function showDeck(id, push) {
  const d = DECKS.find(x => x.id === id); if (!d) return;
  openPanel(() => {
    const when = [d.event, d.date ? new Date(d.date + "T00:00").toLocaleDateString(undefined, {day: "numeric", month: "short", year: "numeric"}) : "", d.place].filter(Boolean).map(esc).join(" · ");
    const own = S.me ? ownershipOf(d) : null;
    return `<div style="display:flex;gap:14px;align-items:center">
        <div style="width:72px;flex:0 0 72px" data-card="${esc(d.mcKey || "")}">${d.mcKey ? art(d.mcKey) : ""}</div>
        <div style="min-width:0">
          ${d.rank ? `<span class="rank r${d.rank}">${rankLabel(d.rank)}</span> ` : ""}<span class="tag">${d.src === "dreamtcg" ? "DreamTCG" : "PonyRec"}</span> ${own != null ? `<span class="owned-tag">you own ${pct(own)}</span>` : ""}
          <h2 style="font-size:22px;margin-top:4px">${esc(d.name || "Untitled deck")}</h2>
          <div class="muted" style="font-size:13px">${d.player ? "by " + esc(d.player) : ""}${when ? (d.player ? " · " : "") + when : ""}</div>
          <div class="facts">${esc(d.arch)} ${d.storyTitle ? `<span class="tag">${esc(d.storyTitle)}</span>` : ""} ${d.themes.map(t => `<span class="tag acc">${esc(t)}</span>`).join(" ")} ${(d.tags || []).filter(t => t !== "Tournament").map(t => `<span class="tag">${esc(t)}</span>`).join(" ")} ${d.legal ? "" : `<span class="tag warn">Incomplete: ${d.counts.main}/${d.counts.scene}/${d.counts.story}</span>`}</div>
        </div></div>
      ${d.desc ? `<div class="effect" style="font-size:14px">${esc(d.desc)}</div>` : ""}
      <div class="btnrow" style="margin-top:12px">
        <button class="btn primary small" id="p-open">Open in builder</button>
        <button class="btn small" id="p-copy">Copy list</button>
        ${S.me ? `<button class="btn small" id="p-addcoll">Add all to my collection</button>` : ""}
        <a class="btn small" href="${esc(d.url)}" target="_blank" rel="noopener">View on ${d.src === "dreamtcg" ? "DreamTCG" : "PonyRec"}</a>
      </div>
      <div class="dl-zone"><h3>Main Deck (${d.counts.main})</h3>${deckGrid(d.mainM)}</div>
      <div class="dl-zone"><h3>Scene Deck (${d.counts.scene})</h3>${deckGrid(d.sceneM)}</div>
      <div class="dl-zone"><h3>Story Deck (${d.counts.story})</h3>${deckGrid(d.storyM)}</div>`;
  }, push, () => {
    $("#p-open").onclick = () => { loadIntoBuilder(deckToObj(d)); closeLayer(); location.hash = "builder"; };
    $("#p-copy").onclick = () => copyText(deckText(d.name || "Deck", d.mcKey, {main: d.mainM, scene: d.sceneM, story: d.storyM}), "Decklist copied");
    const ac = $("#p-addcoll");
    if (ac) ac.onclick = async () => {
      const set = {}; for (const zm of [d.mainM, d.sceneM, d.storyM]) for (const [k, q] of zm) set[k] = Math.max(S.own[k] || 0, q);
      if (d.mcKey) set[d.mcKey] = Math.max(S.own[d.mcKey] || 0, 1);
      try { const r = await api("PUT", "/collection", {set}); S.own = r.collection; toast("Added this deck's cards to your collection"); renderPanel(); } catch (e) { toast(e.message); }
    };
  });
}

function segBind(el, onChange) {
  el.addEventListener("click", e => { const b = e.target.closest("button[data-v]"); if (!b) return; $$("button", el).forEach(x => x.setAttribute("aria-pressed", String(x === b))); onChange(b.dataset.v); });
}
const segSet = (el, v) => $$("button", el).forEach(x => x.setAttribute("aria-pressed", String(x.dataset.v === v)));

/* Searchable archetype picker with a live dropdown. */
function archCombo(input, list, getValue, onPick, opts) {
  opts = opts || {};
  let items = [], active = -1;
  const label = id => (ARCH_BY_ID.get(id) || {}).label || "";
  const hl = (s, q) => { if (!q) return esc(s); const i = s.toLowerCase().indexOf(q); return i < 0 ? esc(s) : esc(s.slice(0, i)) + "<mark>" + esc(s.slice(i, i + q.length)) + "</mark>" + esc(s.slice(i + q.length)); };
  function open() {
    const q = input.value.trim().toLowerCase();
    const showAll = !q || q === label(getValue()).toLowerCase();
    let pool = ARCHES.filter(a => opts.anyLabel ? a.id !== "all" : true);
    if (!showAll) pool = pool.filter(a => a.label.toLowerCase().includes(q) || a.kind.toLowerCase().includes(q));
    pool = pool.slice().sort((a, b) => {
      if (!showAll) { const as = a.label.toLowerCase().startsWith(q), bs = b.label.toLowerCase().startsWith(q); if (as !== bs) return as ? -1 : 1; }
      return 0;
    });
    const order = ["Main Character", "Theme", "Playstyle", "Main Character + Theme", "Everything"];
    const grouped = order.map(kind => [kind, pool.filter(a => a.kind === kind).slice(0, showAll && kind === "Main Character + Theme" ? 8 : 40)]).filter(g => g[1].length);
    items = [];
    if (opts.anyLabel) items.push({id: "", label: opts.anyLabel, kind: "", decks: DECKS});
    grouped.forEach(([, arr]) => items.push(...arr));
    let html = opts.anyLabel ? `<li role="option" data-i="0" aria-selected="false"><span class="ph">All</span><span><b>${esc(opts.anyLabel)}</b></span><span class="n">${DECKS.length}</span></li>` : "";
    let i = opts.anyLabel ? 1 : 0;
    for (const [kind, arr] of grouped) {
      html += `<li class="grp" role="presentation">${esc(kind)}</li>`;
      for (const a of arr) {
        html += `<li role="option" id="${list.id}-o${i}" data-i="${i}" aria-selected="false">${a.mc ? art(a.mc) : `<span class="ph">${esc(a.kind[0])}</span>`}<span><b>${hl(a.label, showAll ? "" : q)}</b><small>${a.decks.filter(d => d.tour).length} tournament</small></span><span class="n">${a.decks.length} decks</span></li>`;
        i++;
      }
    }
    if (!items.length) html = `<li class="grp" role="presentation">No archetype matches “${esc(input.value)}”</li>`;
    list.innerHTML = html; list.hidden = false; input.setAttribute("aria-expanded", "true");
    active = items.length ? (showAll ? Math.max(0, items.findIndex(a => a.id === getValue())) : 0) : -1; mark();
  }
  function close() { list.hidden = true; input.setAttribute("aria-expanded", "false"); input.value = getValue() ? label(getValue()) : ""; }
  function mark() {
    $$("li[data-i]", list).forEach(li => li.setAttribute("aria-selected", String(+li.dataset.i === active)));
    const el = $(`li[data-i="${active}"]`, list); if (el) { el.scrollIntoView({block: "nearest"}); input.setAttribute("aria-activedescendant", el.id || ""); }
  }
  function pick(i) { const a = items[i]; if (!a) return; onPick(a.id); input.value = a.id ? a.label : ""; list.hidden = true; input.setAttribute("aria-expanded", "false"); input.blur(); }
  input.addEventListener("focus", () => { input.select(); open(); });
  input.addEventListener("input", open);
  input.addEventListener("keydown", e => {
    if (e.key === "ArrowDown") { e.preventDefault(); if (list.hidden) open(); active = Math.min(items.length - 1, active + 1); mark(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); active = Math.max(0, active - 1); mark(); }
    else if (e.key === "Enter") { e.preventDefault(); if (active >= 0) pick(active); }
    else if (e.key === "Escape") { close(); input.blur(); }
  });
  list.addEventListener("mousedown", e => { const li = e.target.closest("li[data-i]"); if (li) { e.preventDefault(); pick(+li.dataset.i); } });
  input.addEventListener("blur", () => setTimeout(() => { if (document.activeElement !== input) close(); }, 120));
  return {sync: () => { if (document.activeElement !== input) input.value = getValue() ? label(getValue()) : ""; }};
}

/* ================= Consensus ================= */
const CS = Object.assign({arch: ARCHES[0] ? ARCHES[0].id : "all", source: "all", mc: "", story: "", legal: true}, lsGet("hdl-cs", {}));
if (!ARCH_BY_ID.has(CS.arch)) CS.arch = ARCHES[0].id;
function csDecks(ignore) {
  const a = ARCH_BY_ID.get(CS.arch); let ds = a ? a.decks : [];
  if (CS.source === "tour") ds = ds.filter(d => d.tour); else if (CS.source === "community") ds = ds.filter(d => !d.tour);
  if (CS.legal) ds = ds.filter(d => d.legal);
  if (ignore !== "mc" && CS.mc) ds = ds.filter(d => d.mcKey === CS.mc);
  if (ignore !== "story" && CS.story) ds = ds.filter(d => d.storyTitle === CS.story);
  return ds;
}
function consensus(ds) {
  const n = ds.length, zones = {};
  for (const z of ["main", "scene", "story"]) {
    const agg = new Map();
    for (const d of ds) for (const [k, q] of d[z + "M"]) { let a = agg.get(k); if (!a) { a = {k, decks: 0, copies: 0, dist: [0, 0, 0, 0, 0]}; agg.set(k, a); } a.decks++; a.copies += q; a.dist[Math.min(q, 5) - 1]++; }
    zones[z] = [...agg.values()].map(a => Object.assign(a, {rate: a.decks / n, avg: a.copies / a.decks})).sort((x, y) => y.rate - x.rate || y.avg - x.avg);
  }
  return {n, zones};
}
const lvl = r => r >= .8 ? ["staple", "Staple"] : r >= .5 ? ["core", "Core"] : r >= .2 ? ["flex", "Flex"] : ["tech", "Tech"];
function consensusDeck(ds, cons) {
  const a = ARCH_BY_ID.get(CS.arch);
  const deck = {name: (a ? a.label : "Deck") + " consensus", mc: null, main: {}, scene: {}, story: {}};
  const mcs = topOf(ds, d => d.mcKey); if (mcs.length) deck.mc = mcs[0][0];
  const sameMc = deck.mc ? ds.filter(d => d.mcKey && C[d.mcKey] && C[d.mcKey].name === C[deck.mc].name) : ds;
  const base = sameMc.length ? consensus(sameMc) : cons;
  let tot = 0;
  for (const x of base.zones.main) { if (tot >= 50) break; let q = Math.min(4, Math.max(1, Math.round(x.avg))); q = Math.min(q, 50 - tot); deck.main[x.k] = q; tot += q; }
  tot = 0;
  for (const x of base.zones.scene) { if (tot >= 15) break; const c = C[x.k] || {}; let q = Math.max(1, Math.round(x.avg)); if (!c.everyday) q = Math.min(q, 4); q = Math.min(q, 15 - tot); deck.scene[x.k] = q; tot += q; }
  if (tot < 15) { const ev = Object.keys(deck.scene).find(k => (C[k] || {}).everyday); if (ev) deck.scene[ev] += 15 - tot; }
  const st = topOf(sameMc.length ? sameMc : ds, d => d.storyTitle);
  if (st.length) { const d = (sameMc.length ? sameMc : ds).find(x => x.storyTitle === st[0][0]); for (const k of d.storyM.keys()) deck.story[k] = 1; }
  return deck;
}
const csCombo = archCombo($("#c-arch-q"), $("#c-arch-list"), () => CS.arch, id => { CS.arch = id || "all"; CS.mc = ""; CS.story = ""; renderConsensus(); });
function renderConsensus() {
  csCombo.sync();
  const a = ARCH_BY_ID.get(CS.arch);
  $("#c-picked").innerHTML = a ? `${a.mc ? art(a.mc) : ""}<div><h2>${esc(a.label)}</h2><small>${esc(a.kind)} · ${a.decks.length} decks, ${a.decks.filter(d => d.tour).length} from tournaments</small></div>` : "";
  const mcOpts = topOf(csDecks("mc"), d => d.mcKey);
  if (CS.mc && !mcOpts.some(x => x[0] === CS.mc)) CS.mc = "";
  $("#c-mc").innerHTML = `<option value="">Any printing</option>` + mcOpts.map(([k, n]) => `<option value="${esc(k)}" ${k === CS.mc ? "selected" : ""}>${esc(C[k] ? C[k].name : k)} ${esc(k)} (${n})</option>`).join("");
  const stOpts = topOf(csDecks("story"), d => d.storyTitle);
  if (CS.story && !stOpts.some(x => x[0] === CS.story)) CS.story = "";
  $("#c-story").innerHTML = `<option value="">Any story</option>` + stOpts.map(([k, n]) => `<option value="${esc(k)}" ${k === CS.story ? "selected" : ""}>${esc(k)} (${n})</option>`).join("");
  segSet($("#c-source"), CS.source); $("#c-legal").checked = CS.legal; lsSet("hdl-cs", CS);
  const ds = csDecks();
  if (!ds.length) { $("#c-summary").innerHTML = ""; $("#c-zones").innerHTML = `<div class="empty">No decks match these filters. Try “All decks” or turn off “Complete 70-card decks only”.</div>`; return; }
  const cons = consensus(ds);
  const staples = cons.zones.main.filter(x => x.rate >= .8).length, flex = cons.zones.main.filter(x => x.rate >= .2 && x.rate < .5).length;
  const tm = topOf(ds, d => d.storyTitle)[0], mcTop = topOf(ds, d => d.arch);
  const typeSplit = {character: 0, event: 0, item: 0};
  for (const d of ds) for (const [k, q] of d.mainM) { const t = (C[k] || {}).type; if (t in typeSplit) typeSplit[t] += q; }
  const per = t => fmt1(typeSplit[t] / ds.length);
  $("#c-summary").innerHTML = `
    <div class="stat"><b>${ds.length}</b><span>decks · ${ds.filter(d => d.tour).length} from tournaments</span></div>
    <div class="stat"><b>${staples}</b><span>Main Deck staples (80%+)</span></div>
    <div class="stat"><b>${flex}</b><span>contested flex slots (20–49%)</span></div>
    <div class="stat"><b>${per("character")} / ${per("event")} / ${per("item")}</b><span>avg Characters / Events / Items</span></div>
    ${a && a.kind !== "Main Character" && mcTop.length > 1 ? `<div class="stat"><b style="font-size:16px;line-height:1.3">${mcTop.slice(0, 3).map(([m, n]) => esc(m) + " " + pct(n / ds.length)).join(", ")}</b><span>Main Characters played</span></div>` : `<div class="stat"><b style="font-size:16px;line-height:1.3">${tm ? esc(tm[0]) : "–"}</b><span>most common Story${tm ? " · " + pct(tm[1] / ds.length) : ""}</span></div>`}`;
  const zoneTable = (z, title, showDist) => {
    const rows = cons.zones[z];
    return `<div class="zone"><h2>${title}<small>${rows.length} different cards seen</small></h2><div class="tablewrap"><table>
      <thead><tr><th>Card</th><th>Type</th><th>Play rate</th><th class="num">Avg copies</th>${showDist ? "<th>Copies run</th>" : ""}<th>Consensus</th>${S.me ? "<th>Own</th>" : ""}</tr></thead>
      <tbody>${rows.map(x => { const c = C[x.k] || {name: x.k}; const [lc, ll] = lvl(x.rate); const mx = Math.max(...x.dist.slice(0, 4), 1); const sn = txt(c); const o = owned(x.k);
        return `<tr data-card="${esc(x.k)}"><td><div class="cardcell">${art(x.k)}<span style="min-width:0"><b>${esc(c.name)}</b><span class="mono muted">${esc(x.k)}</span>${sn ? `<span class="snip" title="${esc(sn)}">${esc(sn)}</span>` : ""}</span></div></td>
        <td><span style="display:flex;gap:4px;align-items:center">${pips(c)}<span class="muted" style="font-size:12px">${esc(c.type === "story" ? "Stage " + (c.stage || "") : typeLabel(c.type))}</span></span></td>
        <td><div class="rate"><div class="track"><div class="fill" style="width:${x.rate * 100}%"></div></div><b>${pct(x.rate)}</b></div><span class="muted" style="font-size:11px">${x.decks} of ${cons.n}</span></td>
        <td class="num"><b>${fmt1(x.avg)}</b></td>
        ${showDist ? `<td><div class="dist" title="Decks running 1 / 2 / 3 / 4 copies: ${x.dist.slice(0, 4).join(" / ")}">${x.dist.slice(0, 4).map(v => `<i style="height:${Math.max(4, v / mx * 100)}%;${v ? "" : "opacity:.15"}"></i>`).join("")}</div><div class="dist-l"><span>1</span><span>2</span><span>3</span><span>4</span></div></td>` : ""}
        <td><span class="lvl ${lc}">${ll}</span></td>${o != null ? `<td><span class="${o >= Math.round(x.avg) ? "owned-tag" : "short-tag"}">${o}</span></td>` : ""}</tr>`; }).join("")}</tbody></table></div></div>`;
  };
  $("#c-zones").innerHTML = zoneTable("main", "Main Deck", true) + zoneTable("scene", "Scene Deck", false) + zoneTable("story", "Story Deck", false);
}
segBind($("#c-source"), v => { CS.source = v; renderConsensus(); });
$("#c-mc").addEventListener("change", e => { CS.mc = e.target.value; renderConsensus(); });
$("#c-story").addEventListener("change", e => { CS.story = e.target.value; renderConsensus(); });
$("#c-legal").addEventListener("change", e => { CS.legal = e.target.checked; renderConsensus(); });
const zonesToMaps = d => ({main: new Map(Object.entries(d.main)), scene: new Map(Object.entries(d.scene)), story: new Map(Object.entries(d.story))});
$("#c-build").addEventListener("click", () => { const ds = csDecks(); if (!ds.length) return toast("No decks to build from"); loadIntoBuilder(consensusDeck(ds, consensus(ds))); location.hash = "builder"; toast("Consensus deck loaded into the builder"); });
$("#c-copy").addEventListener("click", () => { const ds = csDecks(); if (!ds.length) return; const d = consensusDeck(ds, consensus(ds)); copyText(deckText(d.name, d.mc, zonesToMaps(d)), "Consensus list copied"); });

/* ================= Top decks ================= */
const DS = Object.assign({source: "tour", arch: "", q: "", own: false}, lsGet("hdl-ds", {}));
if (DS.arch && !ARCH_BY_ID.has(DS.arch)) DS.arch = "";
function deckCard(d) {
  const sub = d.src === "dreamtcg" ? [d.player].filter(Boolean) : [d.player ? "by " + d.player : "", d.style || ""].filter(Boolean);
  const own = S.me ? ownershipOf(d) : null;
  return `<button class="deck" data-deck="${esc(d.id)}">${d.mcKey ? art(d.mcKey) : ""}<span class="info">
    <span style="display:flex;gap:6px;align-items:center">${d.rank ? `<span class="rank r${d.rank}">${rankLabel(d.rank)}</span>` : ""}${own != null ? `<span class="owned-tag">own ${pct(own)}</span>` : ""}</span>
    <b>${esc(d.name || d.arch)}</b><span>${esc(d.arch)}${d.storyTitle ? " · " + esc(d.storyTitle) : ""}</span><span>${sub.map(esc).join(" · ")}</span>
    ${d.themes.length || (d.src === "ponyrec" && d.tags && d.tags.length) ? `<span>${[...d.themes.map(t => `<span class="tag acc">${esc(t)}</span>`), ...(d.src === "ponyrec" ? (d.tags || []).slice(0, 2).map(t => `<span class="tag">${esc(t)}</span>`) : [])].join(" ")}</span>` : ""}
  </span></button>`;
}
const dCombo = archCombo($("#d-arch-q"), $("#d-arch-list"), () => DS.arch, id => { DS.arch = id; renderDecks(); }, {anyLabel: "Any archetype"});
function renderDecks() {
  segSet($("#d-source"), DS.source); dCombo.sync(); $("#d-q").value = DS.q;
  lsSet("hdl-ds", DS);
  let ds = DS.arch ? (ARCH_BY_ID.get(DS.arch) || {decks: []}).decks.slice() : DECKS.slice();
  if (DS.source === "tour") ds = ds.filter(d => d.tour); else if (DS.source === "community") ds = ds.filter(d => !d.tour);
  const q = DS.q.trim().toLowerCase();
  if (q) ds = ds.filter(d => [d.name, d.player, d.event, d.arch, d.storyTitle, d.themes.join(" "), (d.tags || []).join(" ")].join(" ").toLowerCase().includes(q) || [...d.mainM.keys(), ...d.sceneM.keys()].some(k => (C[k] && C[k].name.toLowerCase().includes(q)) || k.toLowerCase() === q));
  if (!ds.length) { $("#d-list").innerHTML = `<div class="empty">No decks match. Clear the search or pick another archetype.</div>`; return; }
  const events = new Map(), loose = [];
  for (const d of ds) { if (d.src === "dreamtcg") { const k = d.event + "|" + d.date; if (!events.has(k)) events.set(k, []); events.get(k).push(d); } else loose.push(d); }
  const evs = [...events.values()].sort((a, b) => String(b[0].date).localeCompare(String(a[0].date)));
  let h = evs.map(list => { const e = list[0]; list.sort((a, b) => (a.rank || 99) - (b.rank || 99));
    return `<div class="event"><h2>${esc(e.event)}</h2><div class="when">${e.date ? new Date(e.date + "T00:00").toLocaleDateString(undefined, {weekday: "short", day: "numeric", month: "long", year: "numeric"}) : ""}${e.place ? " · " + esc(e.place) : ""} · ${list.length} placing decks</div><div class="decks">${list.map(deckCard).join("")}</div></div>`; }).join("");
  if (loose.length) { loose.sort((a, b) => (b.tour - a.tour) || a.order - b.order); h += `<div class="event"><h2>${DS.source === "tour" ? "Tournament finishes posted on PonyRec" : "PonyRec decks"}</h2><div class="when">${loose.length} decks, newest first</div><div class="decks">${loose.map(deckCard).join("")}</div></div>`; }
  $("#d-list").innerHTML = h;
}
segBind($("#d-source"), v => { DS.source = v; renderDecks(); });
$("#d-q").addEventListener("input", debounce(e => { DS.q = e.target.value; renderDecks(); }, 180));

/* ================= Card database ================= */
const KS = Object.assign({q: "", type: "", set: "", cost: "", kw: "", sort: "set", unrel: false, owned: false}, lsGet("hdl-ks", {}));
let kLimit = 120;
const KW_LIST = (() => { const m = new Map(); for (const c of CANON) for (const k of (c.kw || [])) m.set(k, (m.get(k) || 0) + 1); return [...m.entries()].filter(x => x[1] >= 3).sort((a, b) => a[0].localeCompare(b[0])).map(x => x[0]); })();
const SETS = [...new Set(CANON.map(c => c.set).filter(Boolean))].sort((a, b) => setRank(a) - setRank(b) || a.localeCompare(b));
function filterCards(s) {
  const q = (s.q || "").trim().toLowerCase();
  return CANON.filter(c => {
    if (!s.unrel && !released(c)) return false;
    if (s.type && c.type !== s.type) return false;
    if (s.set && c.set !== s.set) return false;
    if (s.cost !== "" && s.cost != null) { if (s.cost === "7+" ? !(c.cost >= 7) : c.cost !== Number(s.cost)) return false; }
    if (s.kw && !(c.kw || []).includes(s.kw)) return false;
    if (s.owned && S.me && !(S.own[c.id] > 0)) return false;
    if (s.high && !isHighRarity(c)) return false;
    if (q) { const hay = (c.name + " " + c.id + " " + (c.kw || []).join(" ") + " " + txt(c) + " " + (c.title || "")).toLowerCase(); if (!q.split(/\s+/).every(w => hay.includes(w))) return false; }
    return true;
  });
}
function sortCards(list, how) {
  if (how === "name") return list.sort((a, b) => a.name.localeCompare(b.name) || cardSort(a, b));
  if (how === "cost") return list.sort((a, b) => (a.cost ?? 99) - (b.cost ?? 99) || cardSort(a, b));
  if (how === "played") return list.sort((a, b) => (USED.get(b.id) || 0) - (USED.get(a.id) || 0) || cardSort(a, b));
  if (how === "price") return list.sort((a, b) => ((priceOf(b.id) || {}).avg || -1) - ((priceOf(a.id) || {}).avg || -1) || cardSort(a, b));
  return list.sort(cardSort);
}
const typeOpts = sel => `<option value="">All types</option>` + ["character", "event", "item", "scene", "story", "main-character", "token"].map(t => `<option value="${t}" ${t === sel ? "selected" : ""}>${typeLabel(t)}</option>`).join("");
const costOpts = sel => `<option value="">Any cost</option>` + ["0", "1", "2", "3", "4", "5", "6", "7+"].map(v => `<option ${v === String(sel) ? "selected" : ""}>${v}</option>`).join("");
const setOpts = sel => `<option value="">All sets</option>` + SETS.map(s => `<option ${s === sel ? "selected" : ""}>${esc(s)}</option>`).join("");
function renderCards() {
  $("#k-q").value = KS.q; $("#k-type").innerHTML = typeOpts(KS.type); $("#k-set").innerHTML = setOpts(KS.set); $("#k-cost").innerHTML = costOpts(KS.cost);
  $("#k-kw").innerHTML = `<option value="">Any keyword</option>` + KW_LIST.map(k => `<option ${k === KS.kw ? "selected" : ""}>${esc(k)}</option>`).join("");
  $("#k-sort").value = KS.sort; $("#k-unrel").checked = KS.unrel; $("#k-owned").checked = KS.owned; $("#k-high").checked = !!KS.high; lsSet("hdl-ks", KS);
  const list = sortCards(filterCards(KS), KS.sort);
  $("#k-sub").textContent = `${list.length} of ${CANON.filter(c => KS.unrel || released(c)).length} cards. Search by name, effect text, keyword or card number.`;
  $("#k-grid").innerHTML = list.length ? list.slice(0, kLimit).map(c => { const o = owned(c.id), p = isHighRarity(c) ? priceOf(c.id) : null; return `<button class="tile" data-card="${esc(c.id)}">${art(c.id)}<b>${esc(c.name)}</b><span class="meta">${pips(c)}<span class="mono muted">${esc(c.id)}</span>${o ? `<span class="owned-tag">×${o}</span>` : ""}${p ? `<span class="price-tag" title="Average price">${money(p.avg)}</span>` : ""}</span></button>`; }).join("") : `<div class="empty" style="grid-column:1/-1">No cards match. Try fewer filters.</div>`;
  $("#k-more").hidden = list.length <= kLimit; $("#k-more").textContent = `Show more (${list.length - kLimit} left)`;
}
$("#k-q").addEventListener("input", debounce(e => { KS.q = e.target.value; kLimit = 120; renderCards(); }, 180));
for (const [id, f] of [["k-type", "type"], ["k-set", "set"], ["k-cost", "cost"], ["k-kw", "kw"], ["k-sort", "sort"]]) $("#" + id).addEventListener("change", e => { KS[f] = e.target.value; kLimit = 120; renderCards(); });
$("#k-unrel").addEventListener("change", e => { KS.unrel = e.target.checked; renderCards(); });
$("#k-owned").addEventListener("change", e => { KS.owned = e.target.checked; renderCards(); });
$("#k-high").addEventListener("change", e => { KS.high = e.target.checked; kLimit = 120; renderCards(); });
$("#k-more").addEventListener("click", () => { kLimit += 120; renderCards(); });

/* ================= Deck builder ================= */
const newId = () => "d" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const blankDeck = () => ({id: newId(), name: "New deck", mc: null, main: {}, scene: {}, story: {}});
let B = lsGet("hdl-draft", null) || blankDeck();
const BS = {q: "", type: "", cost: "", fit: true, owned: false};
const saveDraft = () => lsSet("hdl-draft", B);
const zsum = o => Object.values(o || {}).reduce((a, b) => a + b, 0);
function loadIntoBuilder(d) {
  B = {id: d.id || newId(), name: d.name || "New deck", mc: d.mc ? key(d.mc) : null, main: {}, scene: {}, story: {}};
  for (const z of ["main", "scene", "story"]) for (const k in (d[z] || {})) { const kk = key(k); B[z][kk] = (B[z][kk] || 0) + d[z][k]; }
  saveDraft(); renderBuilder();
}
function addToDeck(id, n) {
  const k = key(id), c = C[k]; if (!c) return;
  const z = ZONE_OF(c.type);
  if (!z) return toast("Tokens can't go in a deck");
  if (z === "mc") { B.mc = k; toast(`${c.name} set as Main Character`); }
  else {
    const next = (B[z][k] || 0) + n;
    if (next <= 0) delete B[z][k]; else B[z][k] = next;
    if (n > 0) {
      if (z === "main" && next > 4) toast(`${c.name}: over the 4-copy limit`);
      else if (z === "scene" && next > 4 && !c.everyday) toast(`${c.name} isn't Everyday: max 4`);
      else if ($("#v-builder").hidden) toast(`Added ${c.name} to ${B.name}`);
    }
  }
  saveDraft(); if (!$("#v-builder").hidden) renderBuilder();
}
function validate() {
  const out = [], m = zsum(B.main), s = zsum(B.scene), st = zsum(B.story);
  out.push(B.mc ? ["ok", "Main Character chosen"] : ["bad", "Choose a Main Character"]);
  out.push(m === 50 ? ["ok", "Main Deck has 50 cards"] : ["bad", `Main Deck has ${m} of 50 cards`]);
  out.push(s === 15 ? ["ok", "Scene Deck has 15 cards"] : ["bad", `Scene Deck has ${s} of 15 cards`]);
  const over = Object.entries(B.main).filter(([, q]) => q > 4).map(([k]) => C[k] ? C[k].name + " (" + k + ")" : k);
  if (over.length) out.push(["bad", "Over 4 copies: " + over.join(", ")]);
  const sover = Object.entries(B.scene).filter(([k, q]) => q > 4 && !(C[k] || {}).everyday).map(([k]) => C[k] ? C[k].name : k);
  if (sover.length) out.push(["bad", "Only Everyday Scenes can exceed 4: " + sover.join(", ")]);
  const sk = Object.keys(B.story), titles = new Set(sk.map(k => (C[k] || {}).title || (C[k] || {}).name)), stages = sk.map(k => (C[k] || {}).stage);
  if (st !== 4 || titles.size > 1 || new Set(stages).size !== 4 || Object.values(B.story).some(q => q > 1)) out.push(["bad", st === 0 ? "Add a 4-card Story (stages I–IV, one title)" : "Story needs exactly stages I, II, III and IV of one title"]);
  else out.push(["ok", "Story is complete"]);
  const dv = deckValue([B.main, B.scene, B.story, B.mc ? {[B.mc]: 1} : {}]);
  if (dv.n) out.push(["ok", `Estimated value ${money(dv.v)} (average prices for ${dv.n} of the cards)`]);
  const unrel = [...Object.keys(B.main), ...Object.keys(B.scene), ...Object.keys(B.story), B.mc].filter(k => k && C[k] && !released(C[k]));
  if (unrel.length) out.push(["warn", `${unrel.length} card${unrel.length > 1 ? "s are" : " is"} not released in English yet`]);
  if (S.me) {
    let short = 0; for (const z of ["main", "scene", "story"]) for (const [k, q] of Object.entries(B[z])) short += Math.max(0, q - (S.own[k] || 0));
    if (B.mc && !S.own[B.mc]) short++;
    out.push(short ? ["warn", `You're missing ${short} card${short > 1 ? "s" : ""} from your collection. Use “Swap” to find replacements.`] : ["ok", "You own every card in this deck"]);
  }
  return out;
}
function cardRow(k, q, zone, extra) {
  const c = C[k] || {name: k}; const o = owned(k);
  const short = zone && o != null && o < q;
  return `<div class="row"><div data-card="${esc(k)}">${art(k)}</div><div class="nm" data-card="${esc(k)}" title="${esc(txt(c))}"><b>${esc(c.name)}</b><span><span class="mono">${esc(k)}</span>${c.cost != null ? ' · <span class="hcost">' + c.cost + " Harmony</span>" : ""}${c.stage ? " · Stage " + esc(c.stage) : ""}${c.everyday ? " · Everyday" : ""}${extra || ""}${short ? ` · <span class="short-tag">own ${o}/${q}</span>` : (!zone && o) ? ` · <span class="owned-tag">own ${o}</span>` : ""}</span></div>
    <div class="ctrl">${short && S.server && zone !== "story" ? `<button class="btn small" data-replace="${esc(k)}" data-swap="1">Swap</button>` : ""}${zone ? `<button class="btn icon small" data-dec="${esc(k)}" aria-label="Remove one ${esc(c.name)}">−</button><span class="qn">${q}</span>` : ""}<button class="btn icon small" data-inc="${esc(k)}" aria-label="Add one ${esc(c.name)}">+</button></div></div>`;
}
function renderBuilder() {
  $("#b-name").value = B.name;
  $("#b-type").innerHTML = typeOpts(BS.type); $("#b-cost").innerHTML = costOpts(BS.cost); $("#b-arch").checked = BS.fit; $("#b-owned").checked = BS.owned;
  const mcName = B.mc && C[B.mc] ? C[B.mc].name : null;
  const pr = k => { const p = (PLAY.get(k) || []).find(x => x.arch === mcName); return p ? p.rate : -1; };
  let list = filterCards({q: BS.q, type: BS.type, cost: BS.cost, unrel: false, owned: BS.owned}).filter(c => c.type !== "token");
  if (BS.fit && mcName) list = list.filter(c => c.type !== "story" || txt(c).includes(mcName) || pr(c.id) > 0);
  list.sort((a, b) => (mcName ? pr(b.id) - pr(a.id) : 0) || cardSort(a, b));
  $("#b-results").innerHTML = list.length ? list.slice(0, 150).map(c => { const z = ZONE_OF(c.type); const q = z && z !== "mc" ? (B[z][c.id] || 0) : 0; const p = mcName ? pr(c.id) : -1;
    return cardRow(c.id, q, null, `${p > 0 ? ` · <b style="color:var(--accent)">${pct(p)} of ${esc(mcName)} decks</b>` : ""}${q ? ` · ${q} in deck` : ""}`); }).join("") + (list.length > 150 ? `<p class="muted" style="padding:8px">Showing 150 of ${list.length}. Narrow the search to see more.</p>` : "") : `<div class="empty">No cards match.</div>`;
  const mc = B.mc && C[B.mc];
  const mainArches = ARCHES.filter(a => a.kind === "Main Character");
  $("#b-mc").innerHTML = mc ? `<div data-card="${esc(B.mc)}">${art(B.mc)}</div><div style="flex:1;min-width:0"><div class="muted" style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.05em">Main Character</div><b style="font-family:var(--f-display);font-size:17px">${esc(mc.name)}</b> <span class="mono muted">${esc(B.mc)}</span>${S.me && !S.own[B.mc] ? ` <span class="short-tag">not owned</span>` : ""}</div><button class="btn small" id="b-mcx">Change</button>`
    : `<div style="flex:1"><b>No Main Character yet.</b><div class="muted" style="font-size:13px">Pick one to see the cards its players run.</div><div class="btnrow" style="margin-top:6px">${mainArches.map(a => `<button class="btn small" data-add="${esc(a.mc)}">${esc(a.label)}</button>`).join("")}</div></div>`;
  const zoneBlock = (z, title, target) => { const n = zsum(B[z]); const arr = Object.entries(B[z]).sort((a, b) => cmpCards(a[0], b[0]));
    return `<div class="zonehead"><h3>${title}</h3><span class="count ${n === target ? "good" : n > target ? "bad" : ""}">${n} / ${target}</span></div>${arr.length ? arr.map(([k, q]) => cardRow(k, q, z)).join("") : `<p class="muted" style="font-size:13px;margin:6px 0">Empty. Add cards from the search panel.</p>`}`; };
  $("#b-zones").innerHTML = zoneBlock("main", "Main Deck", 50) + zoneBlock("scene", "Scene Deck", 15) + zoneBlock("story", "Story Deck", 4);
  $("#b-checks").innerHTML = validate().map(([l, m]) => `<li class="${l}">${esc(m)}</li>`).join("");
  $("#b-mcount").textContent = `(${zsum(B.main)}/${zsum(B.scene)}/${zsum(B.story)})`;
  const cv = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (const [k, q] of Object.entries(B.main)) { const c = C[k]; if (c) cv[Math.min(8, c.cost || 0)] += q; }
  const mx = Math.max(...cv, 1);
  $("#b-curve").innerHTML = cv.map((v, i) => `<div><em>${v || ""}</em><i style="height:${v / mx * 70}%"></i>${i === 8 ? "8+" : i}</div>`).join("");
  const arch = mc ? MC_ARCH(mc.name) : null;
  if (arch) {
    const ds = arch.decks.filter(d => d.legal); const cons = consensus(ds.length ? ds : arch.decks);
    const sug = [...cons.zones.main, ...cons.zones.scene, ...cons.zones.story].filter(x => x.rate >= .3 && !B.main[x.k] && !B.scene[x.k] && !B.story[x.k]).sort((a, b) => b.rate - a.rate).slice(0, 18);
    $("#b-sugg").innerHTML = sug.length ? sug.map(x => { const o = owned(x.k); return `<button data-add="${esc(x.k)}" title="Add ${esc((C[x.k] || {}).name)}">${art(x.k)}<span><b>${esc((C[x.k] || {}).name || x.k)}</b>${pct(x.rate)} · avg ${fmt1(x.avg)}${o != null ? ` · own ${o}` : ""}</span></button>`; }).join("") : `<p class="muted" style="font-size:13px">Your deck already has every card that 30%+ of ${esc(mc.name)} players run.</p>`;
  } else $("#b-sugg").innerHTML = `<p class="muted" style="font-size:13px">Choose a Main Character to see suggestions.</p>`;
  renderSaved();
}
function renderSaved() {
  const el = $("#b-saved"); if (!el) return;
  const list = S.decks.slice().sort((a, b) => (b.updated || 0) - (a.updated || 0));
  // The dropdown at the top: open any saved deck to keep editing it.
  const open = list.some(d => d.id === B.id);
  $("#b-open").innerHTML = `<option value="">${list.length ? (open ? "Editing a saved deck" : "Open a saved deck…") : "No saved decks yet"}</option>` + list.map(d => `<option value="${esc(d.id)}" ${d.id === B.id ? "selected" : ""}>${esc(d.name)} (${zsum(d.main)}/${zsum(d.scene)}/${zsum(d.story)})</option>`).join("");
  $("#b-open").disabled = !list.length;
  $("#b-savedn").textContent = list.length ? `${list.length} saved${S.me ? " to your account" : " on this device"}` : "";
  el.innerHTML = list.length ? list.map(d => `<div class="saved"><div style="width:30px">${d.mc ? art(d.mc) : ""}</div><div class="nm" data-load="${esc(d.id)}"><b>${esc(d.name)}</b><span>${zsum(d.main)}/${zsum(d.scene)}/${zsum(d.story)} · ${d.updated ? new Date(d.updated).toLocaleDateString() : ""}${d.id === B.id ? " · open now" : ""}</span></div><button class="btn small" data-load="${esc(d.id)}">Open</button><button class="btn small" data-del="${esc(d.id)}" aria-label="Delete ${esc(d.name)}">Delete</button></div>`).join("")
    : `<p class="muted" style="font-size:13px">No saved decks yet. ${S.me ? "Press “Save deck” to keep this one." : S.online ? "Sign in to save decks to your account, or save on this device." : "Decks save on this device."}</p>`;
}
async function saveDeck() {
  if (!B.name || B.name === "New deck") { const mc = C[B.mc]; B.name = mc ? mc.name + " deck" : "Untitled deck"; }
  const copy = JSON.parse(JSON.stringify(B));
  if (S.me) {
    try { const r = await api("PUT", "/decks/" + encodeURIComponent(copy.id), copy); const i = S.decks.findIndex(d => d.id === copy.id); if (i >= 0) S.decks[i] = r.deck; else S.decks.push(r.deck); toast(`Saved “${copy.name}” to your account`); }
    catch (e) { toast("Couldn't save: " + e.message); }
  } else {
    copy.updated = Date.now(); const i = S.decks.findIndex(d => d.id === copy.id); if (i >= 0) S.decks[i] = copy; else S.decks.push(copy);
    lsSet("hdl-local-decks", S.decks); toast(S.online ? `Saved on this device. Sign in to keep it in your account.` : `Saved “${copy.name}” on this device`);
  }
  renderBuilder();
}
$("#builder").addEventListener("click", e => {
  const inc = e.target.closest("[data-inc]"); if (inc) { addToDeck(inc.dataset.inc, 1); return; }
  const dec = e.target.closest("[data-dec]"); if (dec) { addToDeck(dec.dataset.dec, -1); return; }
  if (e.target.closest("#b-mcx")) { B.mc = null; saveDraft(); renderBuilder(); return; }
  const ld = e.target.closest("[data-load]"); if (ld) { const d = S.decks.find(x => x.id === ld.dataset.load); if (d) { loadIntoBuilder(d); toast(`Opened ${d.name}`); } return; }
  const del = e.target.closest("[data-del]");
  if (del) { const d = S.decks.find(x => x.id === del.dataset.del); if (!d) return;
    openModal(`<h2 style="font-size:18px">Delete “${esc(d.name)}”?</h2><p class="muted">This removes the saved deck. The deck open in the builder stays until you change it.</p><div class="btnrow"><button class="btn" data-close>Keep it</button><button class="btn primary" id="m-del">Delete deck</button></div>`);
    $("#m-del").onclick = async () => { closeLayer();
      if (S.me) { try { await api("DELETE", "/decks/" + encodeURIComponent(d.id)); } catch (er) { return toast(er.message); } }
      S.decks = S.decks.filter(x => x.id !== d.id); if (!S.me) lsSet("hdl-local-decks", S.decks); renderSaved(); toast("Deck deleted"); }; }
});
$("#b-name").addEventListener("input", e => { B.name = e.target.value || "Untitled deck"; saveDraft(); });
$("#b-q").addEventListener("input", debounce(e => { BS.q = e.target.value; renderBuilder(); }, 160));
$("#b-type").addEventListener("change", e => { BS.type = e.target.value; renderBuilder(); });
$("#b-cost").addEventListener("change", e => { BS.cost = e.target.value; renderBuilder(); });
$("#b-arch").addEventListener("change", e => { BS.fit = e.target.checked; renderBuilder(); });
$("#b-owned").addEventListener("change", e => { BS.owned = e.target.checked; renderBuilder(); });
segBind($("#b-mtabs"), v => { $("#builder").dataset.show = v; });
$("#b-open").addEventListener("change", e => { const d = S.decks.find(x => x.id === e.target.value); if (d) { loadIntoBuilder(d); toast(`Opened ${d.name}`); } });
$("#b-new").addEventListener("click", () => { B = blankDeck(); saveDraft(); renderBuilder(); toast("Started a new deck"); });
$("#b-save").addEventListener("click", saveDeck);
$("#b-copy").addEventListener("click", () => copyText(deckText(B.name, B.mc, zonesToMaps(B)), "Decklist copied"));
$("#b-ask").addEventListener("click", () => { location.hash = "assistant"; setTimeout(() => sendChat(S.me ? "Check my open deck and suggest improvements, and replacements for cards I don't own." : "Check my open deck and suggest improvements."), 50); });
function parseList(text) {
  const d = {name: "Imported deck", mc: null, main: {}, scene: {}, story: {}}; let n = 0; const miss = [];
  const lines = text.split(/\n/);
  const first = lines.find(l => l.trim()); if (first && !/[A-Z]{2}\d{2}/.test(first) && !/^\s*\d/.test(first)) d.name = first.replace(/^=+|=+$/g, "").trim().slice(0, 60);
  for (const line of lines) {
    const m = line.match(/※?(?:[A-Z]{2}\d{2}[A-Z]?-[A-Z]+\d+[A-Z]?|PR\d+)/i); if (!m) continue;
    const id = m[0].toUpperCase(); const k = key(id); if (!C[k]) { miss.push(id); continue; }
    const rest = line.replace(m[0], " "); const qm = rest.match(/(?:^|\s)[x×]?\s*(\d{1,2})\s*[x×]?(?=\s|$)/i); const q = qm ? parseInt(qm[1], 10) : 1;
    const z = ZONE_OF(C[k].type);
    d.all = d.all || {}; d.all[k] = (d.all[k] || 0) + q;
    if (z === "mc") d.mc = k; else if (z) d[z][k] = (d[z][k] || 0) + (z === "story" ? 1 : q);
    n++;
  }
  return {d, n, miss};
}
$("#b-import").addEventListener("click", () => {
  openModal(`<h2 style="font-size:18px;margin-bottom:6px">Import a decklist</h2><p class="muted" style="font-size:13px;margin-top:0">Paste a list from this app, DreamTCG or PonyRec. Each line needs a card number, like “4x Applejack (BP02-CR04)” or “BP02-CR04 x4”.</p><textarea id="m-imp" placeholder="4 Applejack (BP02-CR04)"></textarea><div class="btnrow" style="margin-top:10px"><button class="btn" data-close>Cancel</button><button class="btn primary" id="m-go">Import</button></div>`);
  $("#m-go").onclick = () => { const {d, n, miss} = parseList($("#m-imp").value); if (!n) return toast("No card numbers found in that text"); loadIntoBuilder(d); closeLayer(); toast(`Imported ${n} lines${miss.length ? `, ${miss.length} unknown` : ""}`); };
});

/* ================= Collection ================= */
const OS = {q: "", type: "", set: "", show: "all"}; let oLimit = 80;
function renderCollection() {
  if (!S.me) {
    $("#o-body").hidden = true;
    $("#o-gate").innerHTML = S.online ? `<div class="signin-card"><h2>Sign in to track your cards</h2><p class="muted">${S.cloud ? "Your collection is saved to your MLPTCG account, so it's on every device you sign in on." : "Your collection is stored in the MLPTCG database on the PC running the server, under your own account."}</p><button class="btn primary" id="o-signin">Sign in or create an account</button></div>`
      : `<div class="signin-card"><h2>Can't reach your account</h2><p class="muted">${S.cloud ? "Check your internet connection, then reload." : "Collections live in the MLPTCG database. Start the server on the host PC, then reload."}</p></div>`;
    const b = $("#o-signin"); if (b) b.onclick = () => showAuth();
    return;
  }
  $("#o-gate").innerHTML = ""; $("#o-body").hidden = false;
  const rel = CANON.filter(c => released(c) && c.type !== "token");
  const uniq = rel.filter(c => S.own[c.id] > 0).length, copies = Object.values(S.own).reduce((a, b) => a + b, 0);
  const playsets = rel.filter(c => c.type !== "main-character" && c.type !== "story" && (S.own[c.id] || 0) >= 4).length;
  const build = DECKS.filter(d => d.legal).map(d => [ownershipOf(d), d]).sort((a, b) => b[0] - a[0]);
  const cv = deckValue([S.own]);
  $("#o-summary").innerHTML = `<div class="stat"><b>${uniq}</b><span>of ${rel.length} released cards owned</span></div><div class="stat"><b>${copies}</b><span>copies in total</span></div><div class="stat"><b>${playsets}</b><span>full playsets (4+)</span></div><div class="stat"><b>${build.filter(x => x[0] >= 1).length}</b><span>complete decks you can build today</span></div><div class="stat"><b>${money(cv.v)}</b><span>estimated value of ${cv.n} priced cards</span></div>`;
  $("#o-type").innerHTML = typeOpts(OS.type); $("#o-set").innerHTML = setOpts(OS.set); segSet($("#o-show"), OS.show);
  let list = filterCards({q: OS.q, type: OS.type, set: OS.set, unrel: false}).filter(c => c.type !== "token");
  if (OS.show === "owned") list = list.filter(c => S.own[c.id] > 0); else if (OS.show === "missing") list = list.filter(c => !(S.own[c.id] > 0));
  list.sort(cardSort);
  $("#o-list").innerHTML = list.length ? list.slice(0, oLimit).map(c => `<div class="row"><div data-card="${esc(c.id)}">${art(c.id)}</div><div class="nm" data-card="${esc(c.id)}"><b>${esc(c.name)}</b><span><span class="mono">${esc(c.id)}</span> · ${esc(typeLabel(c.type))}${c.cost != null ? ' · <span class="hcost">' + c.cost + " Harmony</span>" : ""}</span></div><div class="ctrl">${ownStepper(c.id)}<button class="btn small" data-set4="${esc(c.id)}" title="Set to 4">4</button></div></div>`).join("") : `<div class="empty">No cards match.</div>`;
  $("#o-more").hidden = list.length <= oLimit; $("#o-more").textContent = `Show more (${list.length - oLimit} left)`;
}
$("#o-list").addEventListener("click", e => { const b = e.target.closest("[data-set4]"); if (b) { saveOwn(b.dataset.set4, 4); $$(`[data-ownq="${CSS.escape(b.dataset.set4)}"]`).forEach(x => x.textContent = 4); } });
$("#o-q").addEventListener("input", debounce(e => { OS.q = e.target.value; oLimit = 80; renderCollection(); }, 180));
$("#o-type").addEventListener("change", e => { OS.type = e.target.value; renderCollection(); });
$("#o-set").addEventListener("change", e => { OS.set = e.target.value; renderCollection(); });
segBind($("#o-show"), v => { OS.show = v; oLimit = 80; renderCollection(); });
$("#o-more").addEventListener("click", () => { oLimit += 80; renderCollection(); });
$("#o-export").addEventListener("click", () => copyText(Object.entries(S.own).sort().map(([k, q]) => `${q} ${(C[k] || {}).name || ""} (${k})`).join("\n"), "Collection copied"));
$("#o-import").addEventListener("click", () => {
  openModal(`<h2 style="font-size:18px;margin-bottom:6px">Import cards into your collection</h2><p class="muted" style="font-size:13px;margin-top:0">One card per line with its card number and count, e.g. “3 Applejack (BP02-CR04)”. Decklists work too.</p><textarea id="m-imp"></textarea>
    <div class="seg" id="m-mode" style="margin-top:8px"><button data-v="add" aria-pressed="true">Add to what I own</button><button data-v="set" aria-pressed="false">Set these counts</button><button data-v="replace" aria-pressed="false">Replace my collection</button></div>
    <div class="btnrow" style="margin-top:10px"><button class="btn" data-close>Cancel</button><button class="btn primary" id="m-go">Import</button></div>`);
  let mode = "add"; segBind($("#m-mode"), v => mode = v);
  $("#m-go").onclick = async () => {
    const {d, n} = parseList($("#m-imp").value); if (!n) return toast("No card numbers found");
    const set = {}; for (const [k, q] of Object.entries(d.all || {})) set[k] = mode === "add" ? (S.own[k] || 0) + q : q;
    try { const r = await api("PUT", "/collection", {set, replace: mode === "replace"}); S.own = r.collection; closeLayer(); renderCollection(); toast(`Imported ${Object.keys(set).length} cards`); } catch (e) { toast(e.message); }
  };
});

/* ================= Assistant ================= */
let CHAT = lsGet("hdl-chat", []);
function mdLite(s) {
  let h = esc(s);
  h = h.replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/`([^`]+)`/g, "<code>$1</code>");
  h = h.replace(/\[deck:([A-Za-z0-9_-]+)\]/g, (m, id) => `<span class="dlink" data-deck="${id}">open deck</span>`);
  h = h.replace(/\[\[coach\]\]/g, `<a class="btn small primary" href="#builder" style="margin-top:6px">Build it with me in the Deck Builder →</a>`);
  h = h.replace(/(※?(?:[A-Z]{2}\d{2}[A-Z]?-[A-Z]+\d+[A-Z]?|PR\d{2,}))/g, (m, id) => C[key(id)] ? `<span class="cid" data-card="${esc(key(id))}">${m}</span>` : m);
  const lines = h.split(/\n/); let out = "", inList = false;
  for (const ln of lines) {
    const li = ln.match(/^\s*(?:[-*•]|\d+\.)\s+(.*)$/);
    if (li) { if (!inList) { out += "<ul>"; inList = true; } out += `<li>${li[1]}</li>`; }
    else { if (inList) { out += "</ul>"; inList = false; } if (ln.trim()) out += `<p style="margin:4px 0">${ln.replace(/^#+\s*/, "")}</p>`; }
  }
  if (inList) out += "</ul>";
  return out;
}
function renderChat(typing) {
  const log = $("#a-log");
  if (!CHAT.length) {
    log.innerHTML = `<div class="msg bot"><p style="margin:0">Hi! I can find cards that fit a criteria, find decks built around a strategy, and suggest replacements for cards you don't own. ${S.me ? "I can see your collection." : "Sign in so I can use your collection."}</p></div>`;
  } else log.innerHTML = CHAT.map(m => m.role === "user" ? `<div class="msg user">${esc(m.content)}</div>` :
    `<div class="msg bot">${mdLite(m.content)}${(m.cards || []).length ? `<div class="strip">${m.cards.slice(0, 14).map(k => `<button data-card="${esc(k)}" title="${esc((C[k] || {}).name || k)}">${art(k)}</button>`).join("")}</div>` : ""}<div class="meta">${esc(m.engine === "built-in" ? "Built-in helper" : (m.engine || ""))}${m.seconds ? " · " + m.seconds + " s" : ""}${m.note ? " · " + esc(m.note) : ""}</div></div>`).join("");
  if (typing) log.innerHTML += `<div class="typing">${S.ai && S.ai.ready ? "Thinking with the local model… usually 5–30 seconds" : "Searching…"}</div>`;
  log.scrollTop = log.scrollHeight;
}
function renderAssistant() {
  const st = $("#a-status");
  if (!S.server) st.innerHTML = `<i></i><span>The assistant runs in the MLPTCG app for Windows (see Download), or on a connected MLPTCG server.</span>`;
  else st.innerHTML = `<i class="${S.ai && S.ai.ready ? "on" : ""}"></i><span>${S.ai && S.ai.ready ? "Local AI ready: " + esc(S.ai.model) : "Built-in helper (the local AI isn't set up)"}</span>${S.canSetupAI ? ` <button class="btn small" id="a-setup" type="button">${S.ai && S.ai.ready ? "AI settings" : "Set up the AI"}</button>` : ""}`;
  const sb = $("#a-setup"); if (sb) sb.onclick = showAISetup;
  renderChat();
}
let chatBusy = false;
async function sendChat(text) {
  text = (text || "").trim(); if (!text || chatBusy) return;
  if (!S.server) return toast("The assistant needs the MLPTCG app for Windows or a connected server");
  const inBuilder = !$("#v-builder").hidden;
  CHAT.push({role: "user", content: text}); $("#a-in").value = ""; chatBusy = true; $("#a-send").disabled = true;
  if (inBuilder) renderCoach(); else renderChat(true);
  try {
    const r = await api("POST", "/chat", {messages: CHAT.map(m => ({role: m.role, content: m.content})).slice(-10), deck: (inBuilder || $("#a-deck").checked) ? B : null});
    CHAT.push({role: "assistant", content: (r.reply || "") + (r.coach && !inBuilder ? "\n\n[[coach]]" : ""), cards: r.cards || [], engine: r.engine, seconds: r.seconds, note: r.note});
    if (r.coach && !r.coach.error) startCoach(text, r.coach);
  } catch (e) { CHAT.push({role: "assistant", content: "Something went wrong: " + e.message, engine: ""}); }
  chatBusy = false; $("#a-send").disabled = false; lsSet("hdl-chat", CHAT.slice(-40));
  if (inBuilder) renderCoach(); else renderChat();
}
$("#a-form").addEventListener("submit", e => { e.preventDefault(); sendChat($("#a-in").value); });
$("#a-in").addEventListener("keydown", e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendChat($("#a-in").value); } });
$("#a-chips").addEventListener("click", e => { const b = e.target.closest("button"); if (b) sendChat(b.textContent); });
$("#a-clear").addEventListener("click", () => { CHAT = []; lsSet("hdl-chat", CHAT); renderChat(); });

/* ================= Deck coach: builds a planned deck with you, card by card ================= */
let COACH = lsGet("hdl-coach", null);
const saveCoach = () => lsSet("hdl-coach", COACH);
function startCoach(goal, plan) {
  const modify = (plan.sources || []).some(s => /current deck/i.test(s.name));
  if (!modify) { B = blankDeck(); B.name = (plan.sources || []).map(s => s.name).join(" + ").slice(0, 50) + (plan.strategy ? " (" + plan.strategy.trim().slice(0, 24) + ")" : ""); saveDraft(); }
  const steps = [];
  if (plan.main_character && plan.main_character.id) steps.push({k: "mc"});
  if ((plan.story || []).length) steps.push({k: "story"});
  if (modify) (plan.cuts || []).forEach((c, i) => steps.push({k: "cut", i}));
  (plan.steps || []).forEach((s, i) => steps.push({k: "card", i}));
  if ((plan.scene || []).length) steps.push({k: "scene"});
  steps.push({k: "done"});
  COACH = {goal, plan, steps, at: 0, open: true, alts: false};
  saveCoach(); renderCoach();
  if (!$("#v-builder").hidden) renderBuilder();
}
function coachNext() {
  if (!COACH) return;
  COACH.at++; COACH.alts = false;
  while (COACH.at < COACH.steps.length) {
    const st = COACH.steps[COACH.at];
    if (st.k === "card" && zsum(B.main) >= 50) { COACH.at = COACH.steps.findIndex(x => x.k === "scene" || x.k === "done"); continue; }
    break;
  }
  saveCoach(); renderCoach();
}
function coachAddMain(k, q) { const kk = key(k); B.main[kk] = Math.min(4, (B.main[kk] || 0) + q); if (zsum(B.main) > 50) B.main[kk] -= zsum(B.main) - 50; if (B.main[kk] <= 0) delete B.main[kk]; saveDraft(); renderBuilder(); }
function coachAct(a, arg) {
  const p = COACH && COACH.plan; if (!p) return;
  const st = COACH.steps[COACH.at];
  if (a === "stop") { COACH = null; saveCoach(); renderCoach(); return; }
  if (a === "alts") { COACH.alts = !COACH.alts; saveCoach(); renderCoach(); return; }
  if (a === "why") {
    const s = st.k === "card" ? p.steps[st.i] : null;
    const what = s ? `${s.name} (${s.id})` : st.k === "mc" ? `${p.main_character.name} (${p.main_character.id}) as Main Character` : st.k === "story" ? `the Story "${p.story[0].title}"` : "this choice";
    sendChat(`In two or three sentences, why is ${what} a good pick for a deck combining ${p.sources.map(x => x.name).join(" and ")}${p.strategy ? " with a " + p.strategy + " twist" : ""}?`);
    return;
  }
  if (st.k === "mc" && a === "yes") { B.mc = key(p.main_character.id); saveDraft(); renderBuilder(); }
  if (st.k === "story" && a === "yes") { B.story = {}; p.story.forEach(s => B.story[key(s.id)] = 1); saveDraft(); renderBuilder(); }
  if (st.k === "cut" && a === "yes") { const c = p.cuts[st.i]; delete B.main[key(c.id)]; saveDraft(); renderBuilder(); }
  if (st.k === "card") {
    const s = p.steps[st.i];
    if (a === "yes") coachAddMain(s.id, s.qty);
    if (a === "one") coachAddMain(s.id, 1);
    if (a === "alt") coachAddMain(arg, s.qty);
    if (a === "rest") { for (let j = st.i; j < p.steps.length && zsum(B.main) < 50; j++) coachAddMain(p.steps[j].id, p.steps[j].qty); COACH.at = COACH.steps.findIndex(x => x.k === "scene" || x.k === "done") - 1; }
  }
  if (st.k === "scene" && a === "yes") { B.scene = {}; p.scene.forEach(s => B.scene[key(s.id)] = s.qty); saveDraft(); renderBuilder(); }
  if (st.k === "done" && a === "save") { saveDeck(); COACH = null; saveCoach(); renderCoach(); return; }
  coachNext();
}
function coachStepHtml() {
  const p = COACH.plan, st = COACH.steps[COACH.at] || {k: "done"};
  const prog = `<div class="cw-prog"><span>${esc((p.sources || []).map(s => s.name).join(" + "))}${p.strategy ? " · " + esc(p.strategy.trim()) : ""}</span><b>${zsum(B.main)}/50 · ${zsum(B.scene)}/15 · ${zsum(B.story)}/4</b></div>`;
  const btns = list => `<div class="cw-btns">${list.map(([a, l, cls, arg]) => `<button class="btn small ${cls || ""}" data-coach="${a}"${arg ? ` data-arg="${esc(arg)}"` : ""}>${l}</button>`).join("")}</div>`;
  const cardBlock = (id, title, sub, why) => `<div class="cw-card"><div data-card="${esc(id)}" style="width:56px;flex:0 0 56px">${art(id)}</div><div style="min-width:0"><b>${esc(title)}</b><div class="mono muted" style="font-size:11px">${esc(sub)}</div>${why && why.length ? `<ul>${why.map(w => `<li>${esc(w)}</li>`).join("")}</ul>` : ""}</div></div>`;
  if (st.k === "mc") return prog + `<div class="cw-step">Step 1 · Main Character</div>` + cardBlock(p.main_character.id, p.main_character.name, p.main_character.id, [p.main_character.why]) + btns([["yes", "Use this Main Character", "primary"], ["why", "Why?"], ["no", "Skip"], ["stop", "Stop"]]);
  if (st.k === "story") return prog + `<div class="cw-step">Story · ${esc(p.story[0].title || "")}</div>` + `<div class="cw-story">${p.story.map(s => `<div data-card="${esc(s.id)}">${art(s.id)}<small>${esc(s.stage || "")}</small></div>`).join("")}</div>` + `<p class="muted" style="font-size:12px;margin:4px 0">The most common Story among these decks for ${esc(p.main_character.name || "this Main Character")}.</p>` + btns([["yes", "Add this Story", "primary"], ["why", "Why?"], ["no", "Skip"]]);
  if (st.k === "cut") { const c = p.cuts[st.i]; return prog + `<div class="cw-step">Cut from your deck?</div>` + cardBlock(c.id, c.name + " ×" + c.qty, c.id, [c.why]) + btns([["yes", "Cut it", "primary"], ["no", "Keep it"]]); }
  if (st.k === "card") {
    const s = p.steps[st.i], have = B.main[key(s.id)] || 0;
    const own = owned(s.id);
    const planned = p.steps.filter(x => !x.backup).length;
    return prog + `<div class="cw-step">${s.backup ? "Backup pick" : `Card ${st.i + 1} of ${planned}`} · ${esc(typeLabel(s.type))}${s.cost != null ? " · " + s.cost + " Harmony" : ""}${have ? ` · ${have} already in deck` : ""}${own != null ? ` · you own ${own}` : ""}</div>`
      + cardBlock(s.id, `${s.name} ×${s.qty}`, s.id, s.why)
      + (COACH.alts ? `<div class="cw-alts">${(s.alternatives || []).length ? s.alternatives.map(a => `<button class="btn small" data-coach="alt" data-arg="${esc(a.id)}"><span class="mono">${esc(a.id)}</span> ${esc(a.name)}${a.cost != null ? " · " + a.cost : ""}</button>`).join("") : `<span class="muted" style="font-size:12px">No close alternatives.</span>`}</div>` : "")
      + btns([["yes", `Add ×${s.qty}`, "primary"], ["one", "Add 1"], ["no", "Skip"], ["alts", COACH.alts ? "Hide alternatives" : "Alternative"], ["why", "Why?"], ["rest", "Add the rest"], ["stop", "Stop"]]);
  }
  if (st.k === "scene") return prog + `<div class="cw-step">Scene Deck</div><ul class="cw-list">${p.scene.map(s => `<li><span class="mono">${esc(s.id)}</span> ${esc(s.name)} ×${s.qty}${s.everyday ? " (Everyday)" : ""}</li>`).join("")}</ul>` + btns([["yes", "Add these Scenes", "primary"], ["no", "Skip"]]);
  return prog + `<div class="cw-step">Done</div><p style="font-size:13px;margin:4px 0">Your deck is ${zsum(B.main)}/50, ${zsum(B.scene)}/15, ${zsum(B.story)}/4. Check the rule list on the right, then save it.</p>` + btns([["save", "Save deck", "primary"], ["stop", "Close"]]);
}
function renderCoach() {
  if (NO_AI) { const old = $("#coachwin"); if (old) old.remove(); return; }
  let w = $("#coachwin");
  if (!w) { w = document.createElement("aside"); w.id = "coachwin"; w.className = "coachwin"; document.body.appendChild(w); }
  const show = !$("#v-builder").hidden;
  w.hidden = !show; if (!show) return;
  const collapsed = lsGet("hdl-coach-collapsed", false);
  w.classList.toggle("collapsed", collapsed);
  const aiOn = S.ai && S.ai.ready;
  if (collapsed) { w.innerHTML = `<button class="cw-pill" data-coach="expand"><i class="${aiOn ? "on" : ""}"></i>Assistant${COACH ? " · building" : ""}</button>`; return; }
  const recent = CHAT.slice(-4);
  w.innerHTML = `<div class="cw-head"><b>Assistant</b><span class="cw-tag">${S.server ? (aiOn ? "Local AI" : "Built-in helper") : "Needs the PC app"}</span><button class="btn icon small" data-coach="collapse" aria-label="Collapse assistant">–</button></div>
    <div class="cw-body">${COACH ? coachStepHtml() : `<p style="font-size:13px;margin:0 0 6px">I can build a deck with you card by card, rework your open deck, or explain how anything in the app works.</p><div class="chips cw-chips"><button>Combine a Hearth's Warming Eve deck with a Rarity plan control deck</button><button>Rework my open deck to be more aggressive</button><button>Build a Nightmare Night Fluttershy deck with tokens</button><button>How do I save and share a deck?</button></div>`}
      <div class="cw-log" id="cw-log">${recent.map(m => m.role === "user" ? `<div class="msg user">${esc(m.content)}</div>` : `<div class="msg bot">${mdLite(m.content)}</div>`).join("")}${chatBusy ? `<div class="typing">Thinking…</div>` : ""}</div></div>
    <form class="cw-form" id="cw-form"><input id="cw-in" placeholder="${S.server ? "Ask or describe the deck you want…" : "The assistant needs the MLPTCG app for Windows"}" ${S.server ? "" : "disabled"} autocomplete="off"><button class="btn small primary" ${S.online ? "" : "disabled"}>Send</button></form>`;
  const lg = $("#cw-log"); if (lg) lg.scrollTop = lg.scrollHeight;
  $("#cw-form").onsubmit = e => { e.preventDefault(); const v = $("#cw-in").value; $("#cw-in").value = ""; sendChat(v); };
}
document.addEventListener("click", e => {
  const w = e.target.closest("#coachwin"); if (!w) return;
  const b = e.target.closest("[data-coach]");
  if (b) {
    const a = b.dataset.coach;
    if (a === "collapse" || a === "expand") { lsSet("hdl-coach-collapsed", a === "collapse"); renderCoach(); return; }
    coachAct(a, b.dataset.arg); return;
  }
  const chip = e.target.closest(".cw-chips button"); if (chip) sendChat(chip.textContent);
});

/* ================= Connect to a server (phone apps / online edition) ================= */
function showConnect() {
  const cur = lsGet("hdl-server", "");
  openModal(`<h2 style="font-size:18px">Connect to your MLPTCG server</h2>
    <p class="muted" style="font-size:13px">Use the address shown in the PC app's account menu, like <span class="mono">http://192.168.0.170:8765</span> on the same Wi-Fi, or a Tailscale address when you're away.${STATIC_SITE ? " Browsers only allow https addresses from this website; plain http works in the phone apps." : ""}</p>
    <form class="form" id="cn-form"><label>Server address<input id="cn-url" value="${esc(cur)}" placeholder="http://192.168.0.170:8765" inputmode="url" autocomplete="off"></label>
    <div class="err" id="cn-err"></div>
    <div class="btnrow">${cur ? `<button type="button" class="btn" id="cn-clear">Disconnect</button>` : ""}<button type="button" class="btn" data-close>Cancel</button><button class="btn primary" id="cn-go">Connect</button></div></form>`);
  const clear = $("#cn-clear"); if (clear) clear.onclick = async () => { lsSet("hdl-server", ""); lsSet("hdl-token", ""); closeLayer(); await refreshAccount(); route(); toast("Disconnected"); };
  $("#cn-form").onsubmit = async e => {
    e.preventDefault();
    let u = ($("#cn-url").value || "").trim(); if (!u) return;
    if (!/^https?:\/\//i.test(u)) u = "http://" + u;
    $("#cn-go").disabled = true; $("#cn-err").textContent = "Checking…";
    try {
      const r = await fetch(u.replace(/\/?$/, "/") + "api/status", {credentials: "omit"});
      if (!r.ok) throw new Error("status " + r.status);
      lsSet("hdl-server", u); if (u !== cur) lsSet("hdl-token", "");
      closeLayer(); await refreshAccount(); route(); toast("Connected. Sign in at the top right.");
    } catch (er) { $("#cn-err").textContent = "Couldn't reach an MLPTCG server there. Check the address, that the PC app is running, and that your phone is on the same network."; $("#cn-go").disabled = false; }
  };
}

/* ================= Account ================= */
function showAuth(mode) {
  mode = mode || "in";
  const g = S.cloud && !IS_NATIVE && MLPCloud.googleOn();
  openModal(`<div class="seg" id="au-mode" style="margin-bottom:12px"><button data-v="in" aria-pressed="${mode === "in"}">Sign in</button><button data-v="up" aria-pressed="${mode === "up"}">Create account</button></div>
    ${g ? `<button type="button" class="btn gbtn" id="au-google"><svg viewBox="0 0 48 48" width="18" height="18" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.6 5.4 2.7 13.3l7.9 6.1C12.5 13.6 17.8 9.5 24 9.5z"/><path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 6.9l7.4 5.7c4.3-4 6.9-9.9 6.9-17.1z"/><path fill="#FBBC05" d="M10.6 28.6c-.5-1.4-.8-3-.8-4.6s.3-3.2.8-4.6l-7.9-6.1C1 16.6 0 20.2 0 24s1 7.4 2.7 10.7l7.9-6.1z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.4-5.7c-2.1 1.4-4.8 2.3-8.5 2.3-6.2 0-11.5-4.1-13.4-9.9l-7.9 6.1C6.6 42.6 14.6 48 24 48z"/></svg>Continue with Google</button>
    <div class="or-line"><span>or with a username</span></div>` : ""}
    <form class="form" id="au-form">
      <label>Username<input id="au-u" autocomplete="username" required></label>
      <label>Password${pwField("au-p", mode === "in" ? "current-password" : "new-password")}</label>
      <label id="au-inv-l" ${mode === "in" || S.cloud ? "hidden" : ""}>Invite code<input id="au-inv" autocomplete="off" placeholder="Ask whoever runs the server"></label>
      <p class="muted" id="au-hint" style="font-size:12px;margin:0" ${mode === "in" ? "hidden" : ""}>${S.cloud ? "One account for the website, the apps and the PC app: your decks, collection and settings follow you to every device. No email needed. At least 8 characters. Pick a password you'll remember: you type it in each app, and there's no password reset." : "Passwords are stored as salted PBKDF2 hashes on the host PC. At least 8 characters. The very first account needs no invite code and becomes the admin."}</p>
      <div class="err" id="au-err"></div>
      <p class="muted au-help" id="au-help" hidden></p>
      <div class="btnrow"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary" id="au-go" type="submit">${mode === "in" ? "Sign in" : "Create account"}</button></div>
    </form>`);
  segBind($("#au-mode"), v => showAuth(v));
  if ($("#au-google")) $("#au-google").onclick = async () => { $("#au-google").disabled = true; try { await MLPCloud.google(); } catch (er) { $("#au-err").textContent = er.message; $("#au-google").disabled = false; } };
  $("#au-u").focus();
  $("#au-form").onsubmit = async e => {
    e.preventDefault(); $("#au-err").textContent = ""; $("#au-help").hidden = true; $("#au-go").disabled = true;
    try {
      const res = await api("POST", mode === "in" ? "/login" : "/register", {username: $("#au-u").value, password: $("#au-p").value, invite: mode === "up" ? $("#au-inv").value : undefined});
      if (res.token && apiBase()) lsSet("hdl-token", res.token);
      const local = lsGet("hdl-local-decks", []);
      await refreshAccount();
      for (const d of local) if (!S.decks.some(x => x.id === d.id)) { try { const r = await api("PUT", "/decks/" + encodeURIComponent(d.id), d); S.decks.push(r.deck); } catch {} }
      if (local.length) lsSet("hdl-local-decks", []);
      closeLayer(); toast(`Signed in as ${S.me.username}`); route();
    } catch (er) {
      $("#au-err").textContent = er.message; $("#au-go").disabled = false;
      // In the apps, a wrong password is often one the browser filled in on the website: it isn't offered here.
      if (S.cloud && mode === "in" && /wrong username or password/i.test(er.message) && (S.server || IS_NATIVE)) {
        $("#au-help").innerHTML = "Signed in on the website without typing your password? Your browser filled it in there, and it can't do that in " +
          (IS_NATIVE ? "this app" : "the PC app") + ". On the website, click your name at the top right and use <b>Change password</b> to set one you know " +
          "(your browser fills in the current one), then sign in here with it. Usernames don't care about capitals; passwords do.";
        $("#au-help").hidden = false;
      }
    }
  };
}
/* A password box with a Show button, and a note when Caps Lock is on (both help when a password has to be typed). */
function pwField(id, autocomplete, extra) {
  return `<span class="pwwrap"><input id="${id}" type="password" autocomplete="${autocomplete}" required ${extra || ""}><button type="button" class="pweye" data-pw="${id}" aria-pressed="false" aria-label="Show password">Show</button></span><span class="capsnote" data-caps="${id}" hidden>Caps Lock is on</span>`;
}
document.addEventListener("click", e => {
  const b = e.target.closest(".pweye"); if (!b) return;
  e.preventDefault();
  const inp = document.getElementById(b.dataset.pw); if (!inp) return;
  const show = inp.type === "password";
  inp.type = show ? "text" : "password";
  b.textContent = show ? "Hide" : "Show"; b.setAttribute("aria-pressed", String(show)); b.setAttribute("aria-label", show ? "Hide password" : "Show password");
  inp.focus();
});
for (const ev of ["keydown", "keyup"]) document.addEventListener(ev, e => {
  const inp = e.target; if (!inp || !inp.closest || !inp.closest(".pwwrap") || !e.getModifierState) return;
  const note = document.querySelector(`[data-caps="${inp.id}"]`); if (note) note.hidden = !e.getModifierState("CapsLock");
});
function showAccount() {
  openModal(`<h2 style="font-size:20px">${esc(S.me.username)}${S.me.is_admin ? ` <span class="tag acc">admin</span>` : ""}</h2>
    ${S.invite ? `<p style="font-size:14px">Invite code for friends: <b class="mono" style="font-size:15px">${esc(S.invite)}</b><br><span class="muted" style="font-size:12px">Change it in config.json on the host PC.</span></p>` : ""}
    ${(S.lan || []).length ? `<p style="font-size:14px">Friends on your Wi-Fi open: ${S.lan.map(u => `<b class="mono">${esc(u)}</b>`).join(" or ")}</p>` : ""}
    ${S.cloud && S.server ? `<p style="font-size:14px">Had an account in this PC's own MLPTCG before? <button class="btn small" id="ac-import" type="button">Copy its decks and collection here</button></p>` : ""}
    ${S.canSetupAI && !NO_AI ? `<p style="font-size:14px">AI assistant: <b>${S.ai && S.ai.ready ? "ready (" + esc(S.ai.model) + ")" : "not set up"}</b> <button class="btn small" id="ac-ai" type="button">${S.ai && S.ai.ready ? "AI settings" : "Set up"}</button></p>` : ""}
    ${S.me.google ? `<p class="muted" style="font-size:13px">You sign in with Google.</p>` : `<form class="form" id="pw-form" style="margin-top:10px"><b style="font-size:14px">Change password</b>
      <label>Current password${pwField("pw-old", "current-password")}</label>
      <label>New password${pwField("pw-new", "new-password", 'minlength="8"')}</label>
      <p class="muted" style="font-size:12px;margin:0">Pick one you'll remember: you type it to sign in on the apps and the PC app.</p>
      <div class="err" id="pw-err"></div>
      <div class="btnrow"><button class="btn" type="submit">Change password</button></div></form>`}
    <div class="btnrow" style="margin-top:16px;justify-content:space-between"><button class="btn" data-close>Close</button><button class="btn primary" id="ac-out">Sign out</button></div>`);
  if ($("#pw-form")) $("#pw-form").onsubmit = async e => { e.preventDefault(); try { const r = await api("POST", "/password", {old: $("#pw-old").value, new: $("#pw-new").value}); if (r.token && apiBase()) lsSet("hdl-token", r.token); closeLayer(); toast("Password changed"); } catch (er) { $("#pw-err").textContent = er.message; } };
  if ($("#ac-ai")) $("#ac-ai").onclick = () => { closeLayer(); showAISetup(); };
  if ($("#ac-import")) $("#ac-import").onclick = () => { closeLayer(); showImportLocal(); };
  $("#ac-out").onclick = async () => { try { await api("POST", "/logout"); } catch {} lsSet("hdl-token", ""); closeLayer(); await refreshAccount(); toast("Signed out"); route(); };
}
$("#userbtn").addEventListener("click", () => S.me ? (S.me.chosen === false ? showPickName() : showAccount()) : S.online ? showAuth() : null);

/* First Google sign-in: the account got a username made from the Google name; offer to pick one (once). */
function showPickName() {
  openModal(`<h2 style="font-size:20px">Pick your username</h2><p class="muted" style="font-size:14px">This is the name other players see. You can choose it once.</p>
    <form class="form" id="pn-form"><label>Username<input id="pn-u" value="${esc(S.me.username)}" autocomplete="off" required maxlength="24"></label>
    <div class="err" id="pn-err"></div><div class="btnrow"><button class="btn primary" id="pn-go">Save</button></div></form>`);
  $("#pn-u").select();
  $("#pn-form").onsubmit = async e => {
    e.preventDefault(); $("#pn-err").textContent = ""; $("#pn-go").disabled = true;
    try { await MLPCloud.setUsername($("#pn-u").value); await refreshAccount(); closeLayer(); toast(`Welcome, ${S.me.username}`); route(); }
    catch (er) { $("#pn-err").textContent = er.message; $("#pn-go").disabled = false; }
  };
}

/* Copy decks and collection from an account in the PC server's own database (from before cloud accounts). */
function showImportLocal() {
  openModal(`<h2 style="font-size:20px">Copy from this PC</h2><p class="muted" style="font-size:14px">Sign in with the account you used in this PC's MLPTCG before cloud accounts. Its decks and collection are added to <b>${esc(S.me.username)}</b>; nothing is deleted.</p>
    <form class="form" id="im-form"><label>Old username<input id="im-u" autocomplete="off" required></label><label>Old password<input id="im-p" type="password" autocomplete="off" required></label>
    <div class="err" id="im-err"></div><div class="btnrow"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary" id="im-go">Copy</button></div></form>`);
  $("#im-form").onsubmit = async e => {
    e.preventDefault(); $("#im-err").textContent = ""; $("#im-go").disabled = true;
    try {
      const r = await fetch(apiBase() + "api/local/export", {method: "POST", credentials: "same-origin", headers: {"Content-Type": "application/json"}, body: JSON.stringify({username: $("#im-u").value, password: $("#im-p").value})});
      const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || "Couldn't read that account.");
      let n = 0;
      for (const d of j.decks || []) { if (!S.decks.some(x => x.id === d.id)) { await api("PUT", "/decks/" + encodeURIComponent(d.id), d); n++; } }
      const set = {}; for (const [k, q] of Object.entries(j.collection || {})) if (q > (S.own[k] || 0)) set[k] = q;
      if (Object.keys(set).length) await api("PUT", "/collection", {set});
      await refreshAccount(); closeLayer(); route();
      toast(`Copied ${n} deck${n === 1 ? "" : "s"} and ${Object.keys(set).length} collection entr${Object.keys(set).length === 1 ? "y" : "ies"}`);
    } catch (er) { $("#im-err").textContent = er.message; $("#im-go").disabled = false; }
  };
}

/* AI assistant setup: optional. Installs Ollama and a model on the host PC from the app (see server/ai_setup.py). */
async function showAISetup() {
  let st; try { st = await api("GET", "/ai/setup"); } catch (e) { toast(e.message); return; }
  const cur = st.models.some(m => m.id === st.model) ? st.model : st.models[0].id;
  openModal(`<h2 style="font-size:20px">AI assistant</h2>
    <p style="font-size:14px">MLPTCG works without it: a built-in helper answers card and deck questions. The local AI understands plain English much better and runs privately on this PC, using <a href="https://ollama.com" target="_blank" rel="noopener">Ollama</a> (free).</p>
    <div class="form"><label>Model<select id="ai-model">${st.models.map(m => `<option value="${esc(m.id)}" ${m.id === cur ? "selected" : ""}>${esc(m.label)}</option>`).join("")}</select></label></div>
    <p class="muted" style="font-size:12px" id="ai-what"></p>
    <div id="ai-prog" style="margin:10px 0" hidden><div class="ai-bar"><i></i></div><p style="font-size:13px;margin:6px 0 0" id="ai-msg"></p></div>
    <div class="err" id="ai-err"></div>
    <div class="btnrow" style="justify-content:space-between;margin-top:12px"><button class="btn" data-close>Close</button><button class="btn primary" id="ai-go"></button></div>`);
  const what = s => $("#ai-what").textContent = s.installed ? (s.running ? "Ollama is installed and running." : "Ollama is installed but not running; setup will start it.") : (s.windows ? "Setup downloads Ollama from ollama.com (about 2 GB), checks its signature and installs it for this Windows user. By installing it you accept Ollama's license." : "Install Ollama from ollama.com/download first, then press Download the model.");
  const show = s => {
    if (!$("#ai-go")) return false;
    what(s);
    const ready = S.ai && S.ai.ready && s.model === $("#ai-model").value;
    $("#ai-go").textContent = s.busy ? "Working…" : s.installed ? (ready ? "Ready" : "Download the model") : "Install and set up";
    $("#ai-go").disabled = s.busy || ready || (!s.installed && !s.windows);
    $("#ai-model").disabled = s.busy;
    $("#ai-prog").hidden = !(s.busy || s.stage === "done");
    $("#ai-msg").textContent = s.message || "";
    $(".ai-bar i").style.width = s.progress != null ? Math.round(s.progress * 100) + "%" : "100%";
    $(".ai-bar").classList.toggle("indet", s.busy && s.progress == null);
    $("#ai-err").textContent = s.error || "";
    return s.busy;
  };
  const poll = async () => { try { const s = await api("GET", "/ai/setup"); if (show(s)) setTimeout(poll, 1000); else { await refreshAccount(); if ($("#ai-go")) show(s); if (s.stage === "done") toast("The AI assistant is ready"); } } catch {} };
  $("#ai-model").onchange = () => show(st);
  $("#ai-go").onclick = async () => { try { const s = await api("POST", "/ai/setup", {model: $("#ai-model").value}); show(s); setTimeout(poll, 800); } catch (e) { $("#ai-err").textContent = e.message; } };
  if (show(st)) setTimeout(poll, 800);
}

/* ================= Main menu dropdowns and colour theme ================= */
function closeMenus(except) { $$(".menu .mi.open").forEach(mi => { if (mi !== except) { mi.classList.remove("open"); const b = $(".mbtn", mi); if (b) b.setAttribute("aria-expanded", "false"); } }); }
document.addEventListener("click", e => {
  const btn = e.target.closest(".menu button.mbtn");
  if (btn) { const mi = btn.parentElement; const open = !mi.classList.contains("open"); closeMenus(mi); mi.classList.toggle("open", open); btn.setAttribute("aria-expanded", String(open)); if (open) { const first = $(".drop a", mi); if (first && e.detail === 0) first.focus(); } return; }
  if (!e.target.closest(".menu .drop")) closeMenus();
});
document.addEventListener("keydown", e => { if (e.key === "Escape") closeMenus(); });
const THEMES = ["system", "dark", "light"];
const THEME_LABEL = {system: "◐ Auto", dark: "☾ Dark", light: "☀ Light"};
function applyTheme(t) {
  if (t === "dark" || t === "light") document.documentElement.dataset.theme = t; else delete document.documentElement.dataset.theme;
  const b = $("#themebtn"); if (b) { b.textContent = THEME_LABEL[t]; b.title = `Colour theme: ${t === "system" ? "follows your device" : t}. Click to change.`; }
  const dark = t === "dark" || (t === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  const meta = $('meta[name="theme-color"]'); if (meta) meta.content = dark ? getComputedStyle(document.documentElement).getPropertyValue("--bg").trim() || "#141018" : getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || "#B8306F";
}
let THEME = lsGet("hdl-theme", "system"); if (!THEMES.includes(THEME)) THEME = "system";
applyTheme(THEME);
$("#themebtn").addEventListener("click", () => { THEME = THEMES[(THEMES.indexOf(THEME) + 1) % THEMES.length]; lsSet("hdl-theme", THEME); applyTheme(THEME); toast(THEME === "system" ? "Theme follows your device" : `${THEME[0].toUpperCase() + THEME.slice(1)} mode`); });
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => applyTheme(THEME));

/* How to Play: fill the picture rows with real cards (from the local sprite sheets, so they work offline too). */
function renderRules() {
  for (const row of document.querySelectorAll("#v-rules [data-rpics]")) {
    if (row.dataset.done) continue;
    const ids = row.dataset.rpics.split(" "), caps = (row.dataset.caps || "").split("|");
    if (!ids.every(id => C[id])) continue;
    row.innerHTML = ids.map((id, i) => `<figure data-card="${esc(id)}" role="button" tabindex="0" aria-label="${esc(C[id].name)}: read the card">${art(id)}<figcaption>${esc(caps[i] || C[id].name)}</figcaption></figure>`).join("");
    row.dataset.done = "1";
  }
}
// The table diagram: each zone explains itself, and each step of a turn lights up the zones it uses.
const RULE_ZONES = {
  rival: ["Your rival's Adventure Zone", "Their Characters stand here, one per column, facing yours."],
  contact: ["Contact", "From each player's second turn, Characters in the same column compare Inspiration. The higher one wins and the other retires. A Character with nobody opposite promotes your Story or clears a Plan."],
  adv: ["Your Adventure Zone", "Three columns for your Characters, one each. Items attach to a Character (one per Character)."],
  story: ["Story", "Four stages, I to IV. Your Main Character climbs them; reach Stage IV and you win. Face-down Plans under a stage block your rival until they clear them."],
  scene: ["Scene Zone", "One Scene comes in each turn. Tap an upright Scene for 1 Harmony; flip one face-down during a Contact to use its Inspire."],
  deck: ["Main Deck", "50 cards. You draw from here each turn, and lose if you have to draw from an empty deck."],
  rest: ["Retirement Area", "The discard pile: retired Characters, used Events and discarded cards."],
  hand: ["Your hand", "The cards you can play. Only you can see them."],
};
const RULE_PHASES = {
  start: [["deck", "scene"], "1 · Start", "Untap everything, draw a card (the first player skips the very first draw), then put the top card of your Scene Deck into your Scene Zone."],
  main: [["scene", "adv", "hand"], "2 · Main", "Tap Scenes for Harmony and spend it: play Characters into your columns, cast Events, attach Items."],
  contact: [["adv", "rival", "contact", "story"], "3 · Contact", "Each column compares Inspiration with the one across. Each player may flip a Scene for its Inspire first. Losers retire; an unopposed Character promotes your Story or clears a Plan."],
  end: [["hand", "rest"], "4 · End", "Check your hand size and discard down if needed; \"until end of turn\" effects stop."],
};
const RULE_ORDER = ["start", "main", "contact", "end"];
let rulePhase = null;
function ruleShow(zones, title, text, phase) {
  $$("#v-rules .rz").forEach(g => g.classList.toggle("on", zones.includes(g.dataset.zone)));
  const svg = $("#v-rules .rtable"); if (svg) svg.classList.toggle("dim", zones.length > 0);
  $$("#v-rules [data-phase]").forEach(b => { const on = b.dataset.phase === phase; b.classList.toggle("on", on); if (b.getAttribute("role") === "tab") b.setAttribute("aria-selected", String(on)); });
  const info = $("#r-info"); if (info) info.innerHTML = `<b>${esc(title)}</b>${esc(text)}`;
  rulePhase = phase || null;
  const nx = $("#r-next"); if (nx) nx.textContent = !phase ? "Play a turn ▸" : phase === "end" ? "Start again ↺" : "Next step ▸";
}
function rulePhaseGo(ph) { const [z, t, x] = RULE_PHASES[ph]; ruleShow(z, t, x, ph); }
document.addEventListener("click", e => {
  if (!e.target.closest || !e.target.closest("#v-rules")) return;
  const z = e.target.closest(".rz"); if (z) { const [t, x] = RULE_ZONES[z.dataset.zone]; ruleShow([z.dataset.zone], t, x, null); return; }
  const ph = e.target.closest("[data-phase]"); if (ph) { rulePhaseGo(ph.dataset.phase); return; }
  if (e.target.closest("#r-next")) rulePhaseGo(rulePhase && rulePhase !== "end" ? RULE_ORDER[RULE_ORDER.indexOf(rulePhase) + 1] : "start");
});
document.addEventListener("keydown", e => {
  if ((e.key === "Enter" || e.key === " ") && e.target.closest && e.target.closest("#v-rules .rz, #v-rules figure[data-card]")) { e.preventDefault(); e.target.click(); }
});
/* ================= Routing & start ================= */
const VIEWS = ["consensus", "decks", "cards", "builder", "collection", "assistant", "play", "rules", "download", "settings"];
const RENDER = {consensus: renderConsensus, decks: renderDecks, cards: renderCards, builder: renderBuilder, collection: renderCollection, assistant: renderAssistant,
  play: () => { if (window.HDLSim) window.HDLSim.show(); }, rules: renderRules, download: () => {}, settings: renderSettings};
window.HDL = {C, key, art, artStyle, esc, txt, typeLabel, released, ZONE_OF, cmpCards, DECKS, ARCHES, S, toast, openModal, closeLayer, lsGet, lsSet, apiBase, authHeaders, api,
  getDeck: () => B, consensusFor: (archId) => { const a = ARCH_BY_ID.get(archId); const ds = a ? a.decks.filter(d => d.legal) : []; if (!ds.length) return null; const keep = CS.arch; CS.arch = archId; const d = consensusDeck(ds, consensus(ds)); CS.arch = keep; return d; },
  route: () => route()};
function route() {
  let v = VIEWS.includes(location.hash.slice(1)) ? location.hash.slice(1) : "play";  // the simulator is the start page
  if (v === "assistant" && NO_AI) { history.replaceState(null, "", "#builder"); v = "builder"; }
  for (const x of VIEWS) { const el = $("#v-" + x); if (el) el.hidden = x !== v; }
  if (v !== "play" && window.HDLSim) window.HDLSim.hide();
  $$(".menu a[data-view]").forEach(a => { if (a.dataset.view === v) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); });
  $$(".menu .mi").forEach(mi => { mi.classList.toggle("active", mi.dataset.views.split(" ").includes(v)); closeMenus(); });
  RENDER[v]();
  renderCoach();
}
window.addEventListener("hashchange", () => { closeLayer(); route(); window.scrollTo(0, 0); });
const nTour = DECKS.filter(d => d.src === "dreamtcg").length, nPr = DECKS.length - nTour;
const evN = new Set(DECKS.filter(d => d.src === "dreamtcg").map(d => d.event + d.date)).size;
$("#foot").innerHTML = `A fan-made tool, not affiliated with Kayou or Hasbro. <a href="#settings">Settings and data sources</a>`;
const DATA_HTML = `<p>Data collected ${esc(D.built || "")}: ${nPr} public decks from <a href="https://ponyrec.net" target="_blank" rel="noopener">PonyRec</a> and ${nTour} placing decks from ${evN} events on <a href="https://dreamtcg.vercel.app/topdecks/" target="_blank" rel="noopener">DreamTCG</a>.</p><p>Card data and images from PonyRec, English effect text from DreamTCG.</p><p>A fan-made tool, not affiliated with Kayou or Hasbro. <a href="privacy.html">Privacy policy</a></p>`;

/* ================= Settings ================= */
// Colour palettes: the default berry, the Mane Six, and Spike (only for the admin account, i.e. the app's owner).
const PALETTES = [
  // c: [main colour, second colour] in light mode, d: in dark mode (the same values as styles.css)
  {id: "", name: "Berry", sub: "MLPTCG default", c: ["#B8306F", "#137473"], d: ["#FF6CAE", "#48C7C3"]},
  {id: "twilight", name: "Twilight Sparkle", sub: "Magic", c: ["#7B3FB0", "#BA2C6F"], d: ["#B98AF0", "#F07AB6"]},
  {id: "applejack", name: "Applejack", sub: "Honesty", c: ["#A95012", "#32722F"], d: ["#F59A52", "#74C76A"]},
  {id: "fluttershy", name: "Fluttershy", sub: "Kindness", c: ["#7B6608", "#A84072"], d: ["#EBD15F", "#F49AC4"]},
  {id: "pinkie", name: "Pinkie Pie", sub: "Laughter", c: ["#B92F75", "#176E98"], d: ["#FF7EC0", "#6CCCF0"]},
  {id: "rarity", name: "Rarity", sub: "Generosity", c: ["#4B4FB5", "#226E95"], d: ["#9EA2F5", "#6FC8EE"]},
  {id: "rainbow", name: "Rainbow Dash", sub: "Loyalty", c: ["#176BAE", "#BE3323"], d: ["#6CC0F5", "#FF7A6B"]},
  {id: "spike", name: "Spike", sub: "Number one assistant", c: ["#6A3BAA", "#2A762F"], d: ["#B48CF2", "#85E07A"], admin: true},
];
// Until the account has loaded, keep a saved owner-only palette rather than flashing back to the default.
const paletteOk = id => { const p = PALETTES.find(x => x.id === id); return !!p && (!p.admin || !S.meKnown || !!(S.me && S.me.is_admin)); };
let PALETTE = lsGet("hdl-palette", "");
function applyPalette(id) {
  if (!paletteOk(id)) id = "";
  if (id) document.documentElement.dataset.palette = id; else delete document.documentElement.dataset.palette;
  applyTheme(THEME);  // the browser bar colour follows the palette too
}
function renderSettings() {
  applyPalette(PALETTE);
  if (!$("#st-palettes")) return;
  segSet($("#st-theme"), THEME);
  $("#st-palettes").innerHTML = PALETTES.filter(p => !p.admin || (S.me && S.me.is_admin)).map(p =>
    `<button class="pal" role="radio" aria-checked="${p.id === (paletteOk(PALETTE) ? PALETTE : "")}" data-pal="${p.id}"><span class="sw" style="--sa:${p.c[0]};--sh:${p.c[1]};--sad:${p.d[0]};--shd:${p.d[1]}"></span><span class="pn"><b>${esc(p.name)}</b><small>${esc(p.sub)}${p.admin ? " · only you" : ""}</small></span></button>`).join("");
  $("#st-data").innerHTML = DATA_HTML;
}
$("#st-theme")?.addEventListener("click", e => { const b = e.target.closest("button[data-v]"); if (!b) return; THEME = b.dataset.v; lsSet("hdl-theme", THEME); applyTheme(THEME); renderSettings(); });
$("#st-palettes")?.addEventListener("click", e => { const b = e.target.closest("[data-pal]"); if (!b) return; PALETTE = b.dataset.pal; lsSet("hdl-palette", PALETTE); applyPalette(PALETTE); renderSettings(); });
applyPalette(PALETTE);

/* Installable app (PWA) */
let installEvt = null;
window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); installEvt = e; const b = $("#install-btn"); b.style.display = "inline-flex"; });
$("#install-btn").addEventListener("click", async () => { if (!installEvt) return; installEvt.prompt(); installEvt = null; $("#install-btn").style.display = "none"; });
if ("serviceWorker" in navigator && window.isSecureContext) navigator.serviceWorker.register("sw.js").catch(() => {});

/* Over-the-air updates for the Android and iOS apps.
   The apps ship with a copy of the website. On start they compare that copy's update.json with the live site's. When
   the site is newer, they download only the files that changed into app storage (checking each file's SHA-256) and
   switch to them on the next start, or right away from the "Restart" bar. The new copy confirms itself once it has
   started; a copy that never starts is dropped, so a bad update can't lock the app. Installing a new app version from a
   store resets to the copy inside it (Capacitor does this), and update.json's minNative keeps web updates that need
   newer native code away from older apps. Publish an update with: python scripts/publish_update.py */
const UPDATE_SITE = "https://nickllages.github.io/mlptcg-site/";
const capPlugins = () => (window.Capacitor && window.Capacitor.Plugins) || {};
// Where downloaded copies live. iOS only restores a saved copy from Library/NoCloud/ionic_built_snapshots.
const otaDir = v => window.Capacitor && Capacitor.getPlatform && Capacitor.getPlatform() === "ios"
  ? {directory: "LIBRARY", path: "NoCloud/ionic_built_snapshots" + (v ? "/" + v : "")} : {directory: "DATA", path: "ota" + (v ? "/" + v : "")};
const sha256hex = async buf => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", buf)), b => b.toString(16).padStart(2, "0")).join("");
function b64(buf) { const u = new Uint8Array(buf); let s = ""; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); }
async function getJson(url) { const r = await fetch(url, {cache: "no-store"}); if (!r.ok) throw new Error(r.status); return r.json(); }
function updateBar(msg, btn, fn) {
  let bar = $("#ota-bar");
  if (!bar) { bar = document.createElement("div"); bar.id = "ota-bar"; bar.className = "ota-bar"; bar.setAttribute("role", "status"); document.body.appendChild(bar); }
  bar.innerHTML = `<span>${esc(msg)}</span>${btn ? `<button class="btn small primary">${esc(btn)}</button>` : ""}<button class="btn icon small" aria-label="Dismiss">×</button>`;
  if (btn) bar.querySelector(".primary").onclick = fn;
  bar.querySelector("[aria-label=Dismiss]").onclick = () => bar.remove();
}
async function otaStart() {
  const P = capPlugins(); if (!IS_NATIVE || !P.WebView || !P.Filesystem) return;
  let local; try { local = await getJson("update.json"); } catch { return; }
  const pend = lsGet("hdl-ota-pending", null);
  if (pend && pend.version === local.version) {
    // Running the downloaded copy and it started fine: keep it for future starts, tidy older copies.
    try { await P.WebView.persistServerBasePath(); } catch {}
    lsSet("hdl-ota-pending", null); toast("Updated to the latest version");
    try { const d = await P.Filesystem.readdir(otaDir()); for (const f of d.files || []) { const n = f.name || f; if (n !== local.version) await P.Filesystem.rmdir({...otaDir(n), recursive: true}).catch(() => {}); } } catch {}
  } else if (pend && pend.version > local.version) {
    // Started twice without confirming itself: drop it and don't download that version again.
    if ((pend.tries || 0) >= 2) { lsSet("hdl-ota-pending", null); lsSet("hdl-ota-bad", pend.version); P.Filesystem.rmdir({...otaDir(pend.version), recursive: true}).catch(() => {}); }
    else { pend.tries = (pend.tries || 0) + 1; lsSet("hdl-ota-pending", pend); try { await P.WebView.setServerBasePath({path: pend.path}); return; } catch {} }
  }
  setTimeout(() => otaCheck(local).catch(() => {}), 500);
}
// An update found right after the app opens installs straight away, unless the player has already started using it
// (then it waits for "Restart now" or the next start, so a game or deck in progress is never thrown away).
const OTA_T0 = Date.now(), OTA_NOW_MS = 20000;
let otaTouched = false;
for (const ev of ["pointerdown", "keydown"]) addEventListener(ev, () => { otaTouched = true; }, {capture: true, once: true});
async function otaSwitch(p) {
  const P = capPlugins(); p.tries = (p.tries || 0) + 1; lsSet("hdl-ota-pending", p);
  await P.WebView.setServerBasePath({path: p.path});
}
async function otaCheck(local) {
  const P = capPlugins();
  const remote = await getJson(UPDATE_SITE + "update.json?t=" + Date.now());
  if (!remote || !remote.version || !remote.files || remote.version <= local.version || remote.version === lsGet("hdl-ota-bad", null)) return;
  const info = P.App ? await P.App.getInfo().catch(() => null) : null;
  if ((remote.minNative || 0) > (parseInt(info && info.build, 10) || 0)) { updateBar("A new version of MLPTCG is available in the app store."); return; }
  const pend = lsGet("hdl-ota-pending", null);
  if (pend && pend.version === remote.version) { offerRestart(pend); return; }
  const {directory, path: dir} = otaDir(remote.version), files = local.files || {};
  for (const [path, hash] of Object.entries(remote.files)) {
    if (!/^[\w.\-\/]+$/.test(path) || path.includes("..")) continue;
    const same = files[path] === hash;
    const r = await fetch(same ? path : UPDATE_SITE + path + "?v=" + hash.slice(0, 12), {cache: "no-store"});
    if (!r.ok) throw new Error("download failed: " + path);
    const buf = await r.arrayBuffer();
    if (await sha256hex(buf) !== hash) throw new Error("file check failed: " + path);
    await P.Filesystem.writeFile({path: dir + "/" + path, data: b64(buf), directory, recursive: true});
  }
  // Keep the app's own service-worker stub, then write the manifest last so a half-finished download is never used.
  await P.Filesystem.writeFile({path: dir + "/sw.js", data: b64(await (await fetch("sw.js")).arrayBuffer()), directory, recursive: true});
  await P.Filesystem.writeFile({path: dir + "/update.json", data: JSON.stringify(remote), directory, encoding: "utf8", recursive: true});
  const uri = (await P.Filesystem.getUri({path: dir, directory})).uri;
  const next = {version: remote.version, path: decodeURIComponent(uri.replace(/^file:\/\//, "")), tries: 0};
  lsSet("hdl-ota-pending", next); offerRestart(next);
}
function offerRestart(p) {
  if (!otaTouched && Date.now() - OTA_T0 < OTA_NOW_MS) { otaSwitch(p).catch(() => offerRestart2(p)); return; }
  offerRestart2(p);
}
function offerRestart2(p) {
  updateBar("An update is ready. It installs the next time you open MLPTCG.", "Restart now", () =>
    otaSwitch(p).catch(() => toast("Couldn't restart; the update installs next time.")));
}

route();
(async () => {
  // Coming back from Google sign-in: finish it before loading the account.
  const back = window.MLPCloud && MLPCloud.on() ? await MLPCloud.finishRedirect() : null;
  const local = back && back.ok ? lsGet("hdl-local-decks", []) : [];
  await refreshAccount();
  if (back && back.error) toast("Google sign-in didn't finish: " + back.error);
  if (back && back.ok && S.me) {
    for (const d of local) if (!S.decks.some(x => x.id === d.id)) { try { const r = await api("PUT", "/decks/" + encodeURIComponent(d.id), d); S.decks.push(r.deck); } catch {} }
    if (local.length) lsSet("hdl-local-decks", []);
  }
  route();
  if (S.me && S.me.chosen === false) showPickName();
  else if (back && back.ok && S.me) toast(`Signed in as ${S.me.username}`);
})();
otaStart();
})();
