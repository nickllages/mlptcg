/* MLPTCG simulator.
   Rules engine (setup, mulligan, Plans, turn steps, Harmony, Contact Phase, Inspo Boost, Promote Story / Intervene the Plan,
   hand limit, deck-out, win), an effect parser that automates common card text with target picking, and a
   "resolve by hand" prompt for anything it can't parse. Solo (goldfish or both sides) and online rooms. */
(function () {
"use strict";
const H = window.HDL;
if (!H) return;
const {C, key, art, esc, txt, typeLabel, toast, openModal, closeLayer, lsGet, lsSet} = H;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const other = s => 1 - s;
const rid = () => Math.random().toString(36).slice(2, 10);
const STAGES = ["I", "II", "III", "IV"];
// Unfinished solo games are no longer kept: clear one saved by an older version.
try { localStorage.removeItem("hdl-sim-game"); } catch {}
let RV_SEEN = 0;  // the reveal popup that has already animated in
const REVEAL_MS = 1000;  // how long a played Event or a revealed Plan stays on screen
// Each reveal is shown once per device, timed from when it first appeared here (not from the clock of the device that
// played it, which can be off in online games). Once it has run its time or been closed it never comes back, even if
// Undo or a resync brings the same reveal back into the game state.
const RV_T = new Map(), RV_DONE = new Set();
function rvLeft(rv) {
  if (!rv || RV_DONE.has(rv.ts)) return 0;
  if (!RV_T.has(rv.ts)) { if (Math.abs(Date.now() - rv.ts) > 120000) { RV_DONE.add(rv.ts); return 0; } RV_T.set(rv.ts, Date.now()); }
  const left = REVEAL_MS - (Date.now() - RV_T.get(rv.ts));
  if (left <= 0) { RV_DONE.add(rv.ts); RV_T.delete(rv.ts); return 0; }
  return left;
}
const PHASES = [["start", "Start"], ["main", "Main"], ["exchange", "Contact"], ["end", "End"]];

/* ================= Table customization ================= */
const MATS = {
  library: ["Golden Oak Library", "radial-gradient(130% 100% at 50% 0%, #6b4424 0%, #3a2413 55%, #1f130a 100%)"],
  acres: ["Sweet Apple Acres", "radial-gradient(90% 60% at 50% 120%, #2f5a20 0%, transparent 60%), linear-gradient(180deg,#86b95b 0%,#4c8a35 60%,#335f25 100%)"],
  cloudsdale: ["Cloudsdale", "radial-gradient(60% 40% at 20% 30%, rgba(255,255,255,.55), transparent 70%), radial-gradient(50% 35% at 80% 65%, rgba(255,255,255,.5), transparent 70%), linear-gradient(180deg,#8cc4f5,#4d7fc7)"],
  nightmare: ["Nightmare Night", "radial-gradient(circle at 84% 20%, #ffd27a 0 3%, rgba(255,210,122,.25) 4%, transparent 9%), linear-gradient(180deg,#2b1446,#120a22)"],
  hearth: ["Hearth's Warming", "radial-gradient(circle at 30% 30%, rgba(255,255,255,.16) 0 2px, transparent 3px) 0 0/28px 28px, linear-gradient(160deg,#8e1b2b,#4a0d17)"],
  canterlot: ["Canterlot", "radial-gradient(70% 50% at 50% 0%, rgba(255,214,120,.25), transparent 70%), linear-gradient(160deg,#5d3a8a,#2a1846)"],
  felt: ["Card table", "radial-gradient(120% 100% at 50% 50%, #2f7650 0%, #19432d 100%)"],
  slate: ["Slate", "linear-gradient(180deg,#2a2530,#17131c)"]
};
const SLEEVES = {
  berry: ["Berry", "linear-gradient(135deg,#d03a80,#7d1d4c)"],
  teal: ["Harmony", "linear-gradient(135deg,#1aa6a2,#0b5654)"],
  gold: ["Gold", "linear-gradient(135deg,#e7b75a,#9b6a1d)"],
  lavender: ["Lavender", "linear-gradient(135deg,#a98ae6,#5b3fa6)"],
  night: ["Starry", "radial-gradient(circle at 30% 30%, #fff 0 1px, transparent 2px) 0 0/12px 12px, linear-gradient(135deg,#25184a,#0e0a20)"],
  rainbow: ["Rainbow", "linear-gradient(180deg,#e5484d,#f5a524,#f5d90a,#30a46c,#3e63dd,#8e4ec6)"]
};
let SET = Object.assign({board: "slate", mat: "library", oppMat: "canterlot", sleeve: "berry", size: 1, anim: true,
  autoPay: true, autoBoost: true, follow: true, sandbox: false, name: ""}, lsGet("hdl-sim-set", {}));
const saveSet = () => lsSet("hdl-sim-set", SET);
const CUSTOM = {};
const idb = {
  db: null,
  open() { return this.db || (this.db = new Promise((res, rej) => { const r = indexedDB.open("hdl-sim", 1); r.onupgradeneeded = () => r.result.createObjectStore("img"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); })); },
  async get(k) { try { const db = await this.open(); return await new Promise(res => { const q = db.transaction("img").objectStore("img").get(k); q.onsuccess = () => res(q.result || null); q.onerror = () => res(null); }); } catch { return null; } },
  async set(k, v) { try { const db = await this.open(); await new Promise(res => { const tx = db.transaction("img", "readwrite"); if (v == null) tx.objectStore("img").delete(k); else tx.objectStore("img").put(v, k); tx.oncomplete = res; tx.onerror = res; }); } catch {} }
};
async function loadCustom() {
  for (const k of ["board", "mat", "oppMat", "sleeve"]) { const b = await idb.get("img-" + k); if (CUSTOM[k]) URL.revokeObjectURL(CUSTOM[k]); CUSTOM[k] = b ? URL.createObjectURL(b) : null; }
}
const bgCss = (which, preset) => (preset === "custom" && CUSTOM[which]) ? `background:url("${CUSTOM[which]}") center/cover` : `background:${(MATS[preset] || MATS.slate)[1]}`;
// The MLPTCG pony (the logo in the header) printed on the back of every sleeve, except a sleeve with your own picture.
const SLEEVE_MARK = `<svg class="sleevemark" viewBox="0 0 64 64" aria-hidden="true" focusable="false"><path class="b" d="M17 63C17 52 15 42 18 33 20 22 27 13 37 12c9-1 15 5 16 13 1 4 6 8 6 13s-4 8-9 8c-4 0-7-1-9 1-3 3-1 10 4 16z"/><path class="b" d="M31 15c0-5 1-9 3-12 3 3 6 7 7 10z"/><ellipse class="eye" cx="45.5" cy="27" rx="2.6" ry="3.4"/><path class="m" d="M34 12C26 12 17 19 15 30 13 40 12 52 8 62l11 1C18 52 16 42 19 33c2-8 8-15 15-17z"/><path class="m" d="M36 12c5-1 10 2 11 7-4-2-8-1-11 2 0-3-1-6 0-9z"/></svg>`;
const sleeveMark = seat => (G && seat === viewSeat() && SET.sleeve === "custom" && CUSTOM.sleeve) ? "" : SLEEVE_MARK;
function sleeveCss(seat) {
  const mine = G && seat === viewSeat();
  const s = mine ? SET.sleeve : ((G && G.p[seat] && G.p[seat].sleeve) || "teal");
  if (mine && s === "custom" && CUSTOM.sleeve) return `background:url("${CUSTOM.sleeve}") center/cover`;
  return `background:${(SLEEVES[s] || SLEEVES.berry)[1]}`;
}

/* ================= Effect parser ================= */
const zoneOf = z => /Adventure/i.test(z) ? "adv" : /Retire/i.test(z) ? "rest" : /Scene/i.test(z) ? "scene" : /Hand/i.test(z) ? "hand" : /Story/i.test(z) ? "plan" : "adv";
const ZONES_RE = "(Adventure Area|Retirement Area|Scene Area|Hand|Story Area)";
function parseDesc(d) {
  const o = {kw: []}; d = d || "";
  for (const m of d.matchAll(/「([^」]+)」/g)) o.kw.push(m[1]);
  if (/\bItems?\b/i.test(d)) o.type = "item"; else if (/\bEvents?\b/i.test(d)) o.type = "event"; else if (/\bScenes?\b/i.test(d)) o.type = "scene"; else if (/\bCharacters?\b/i.test(d)) o.type = "character";
  let m;
  if ((m = d.match(/Inspiration (\d+) or (less|more)/i))) o[m[2].toLowerCase() === "less" ? "insMax" : "insMin"] = +m[1];
  if ((m = d.match(/Cost of Force of Harmony (\d+) or (less|more)/i))) o[m[2].toLowerCase() === "less" ? "costMax" : "costMin"] = +m[1];
  if (/face-down/i.test(d)) o.faceDown = true;
  if (/face-up/i.test(d)) o.faceUp = true;
  if (/untapped/i.test(d)) o.untapped = true;
  else if (/\btapped\b/i.test(d)) o.tapped = true;
  if (/had a Treat|has a Treat/i.test(d)) o.treat = true;
  if ((m = d.match(/(?:has had|has) an? (Treat|Present)/i))) o.tok = m[1][0].toUpperCase() + m[1].slice(1).toLowerCase();
  if ((m = d.match(/has no (Treat|Present)/i))) o.notok = m[1][0].toUpperCase() + m[1].slice(1).toLowerCase();
  if (/^\s*Presents?\s*$/i.test(d)) o.tok = "Present";
  if (o.kw.includes("Inspo Boost")) { o.kw = o.kw.filter(k => k !== "Inspo Boost"); o.hasBoost = true; }
  if (/adorned with (?:an )?Items?/i.test(d)) { o.adorned = true; if (o.type === "item") o.type = /Character/i.test(d) ? "character" : null; if (!o.type) o.type = "character"; }
  if (/\bAdorning Items?\b/i.test(d)) { o.adorning = true; o.type = "item"; }
  return o;
}
function parseAct(cl) {
  cl = cl.trim(); let m;
  if ((m = cl.match(/^(?:it|they|this Character) gets? ([+-]\d+) Inspiration until the end of (this Contact|turn)$/i))) return {a: /Contact/i.test(m[2]) ? "cmod" : "mod", n: +m[1]};
  if ((m = cl.match(/^put (\d+) Treat on (?:it|them|each of them)(?: separately)?$/i))) return {a: "tok", k: "Treat"};
  if ((m = cl.match(/^put (\d+) 「([^」]+)」(?: or 「([^」]+)」)? on (?:it|them|each of them)(?: separately)?$/i))) return m[3] ? {a: "tok", k: m[2], alt: m[3]} : {a: "tok", k: m[2]};
  if (/^Remove the Treat on (?:it|them|this Character)$/i.test(cl)) return {a: "untreat"};
  if (/^(?:choose 1 Present on (?:it|that Character|this Character), )?Unwrap it$/i.test(cl)) return {a: "unwrap"};
  if ((m = cl.match(/^then if (?:that|this) Character has Inspiration (\d+) or more, draw (\d+) cards?$/i))) return {a: "ifinsp", n: +m[1], ops: [{t: "draw", n: +m[2]}]};
  if ((m = cl.match(/^(?:it|they) gets? ([+-]\d+) Inspiration until the end of turn, if it has Moved or Switched Positions in this turn, it gets ([+-]\d+) Inspiration instead$/i))) return {a: "modmoved", n: +m[1], alt: +m[2]};
  if (/^(?:they|these \d Characters) Switch Positions$/i.test(cl)) return {a: "swap2"};
  if (/^draw cards equal to the Cost of Force of Harmony of that Item$/i.test(cl)) return {a: "drawcost"};
  if (/^move (?:it|them) to the bottom of Rival's Scene Deck$/i.test(cl)) return {a: "sbottom"};
  if (/^Rival adds (\d+) Scenes?$/i.test(cl)) return {a: "rivalscene"};
  if (/^Rival can ?not use its 「Inspo Boost」 until the end of turn$/i.test(cl)) return {a: "noboost"};
  if (/^add (?:it|them) to (?:your )?Hand$/i.test(cl)) return {a: "hand"};
  if (/^move (?:it|them) to (?:the |your )?Adventure Area$/i.test(cl)) return {a: "adv"};
  if (/^move (?:it|them) to (?:the |your )?Retirement Area$/i.test(cl)) return {a: "retire"};
  if ((m = cl.match(new RegExp("^(?:it|they) gets? ([+-]\\d+) Inspiration for each (.+?) in your " + ZONES_RE + " until the end of turn$", "i")))) return {a: "modeach", n: +m[1], what: parseDesc(m[2]), zone: zoneOf(m[3])};
  if (/^move (?:it|them) to (?:an|1) empty Slot in your Adventure Area$/i.test(cl)) return {a: "moveempty"};
  if (/^move (?:it|them) to (?:the |your )?Story Area$/i.test(cl)) return {a: "plan"};
  if (/^(?:it|they) becomes? (?:the |a )?Plans?$/i.test(cl)) return {a: "none"};
  if (/^(?:it|they) won'?t Retire in Contact until the end of turn$/i.test(cl)) return {a: "prot"};
  if (/^untap (?:it|them)$/i.test(cl)) return {a: "untap"};
  if (/^tap (?:it|them)$/i.test(cl)) return {a: "tap"};
  if (/^turn (?:it|them) (?:face-)?up$/i.test(cl)) return {a: "faceup"};
  if (/^turn (?:it|them) (?:face-)?down$/i.test(cl)) return {a: "facedown"};
  if (/^(?:move|put) (?:it|them) (?:on|to) the bottom of (?:the |your )?Deck$/i.test(cl)) return {a: "bottom"};
  return null;
}
/* "it gets +2 Inspiration until the end of turn, then if ..., draw 2 cards": split on commas, longest clause that parses first. */
function actsOf(str) {
  const cls = str.split(/,\s*(?:and\s+)?/), acts = [];
  for (let i = 0; i < cls.length;) {
    let a = null, j;
    for (j = cls.length; j > i; j--) { a = parseAct(cls.slice(i, j).join(", ")); if (a) break; }
    if (!a) return null;
    acts.push(a); i = j;
  }
  return acts;
}
function parseSentence(s) {
  s = s.trim().replace(/[.。]$/, "").replace(/^「[^」]*」(?!\s*(?:and|or|in)\b)\s*/, "").replace(/^When promoted to this stage,\s*/i, "");
  s = s.replace(/^you (?:can|may) /i, "");
  if (!s) return [];
  let m;
  if (/you win the game/i.test(s)) return [{t: "win"}];
  if ((m = s.match(/^If Rival has more Plans than you in (?:the )?Story Area,\s*(.+)$/i))) { const inner = parseSentence(m[1]); return inner ? [{t: "ifplans", ops: inner}] : null; }
  if ((m = s.match(/^Draw (\d+) cards?, if there (?:is any|are (\d+) or more) (.+?) in your (Adventure Area|Retirement Area|Scene Area|Hand|Story Area), draw (\d+) cards? instead$/i)))
    return [{t: "if", n: +(m[2] || 1), what: parseDesc(m[3]), zone: zoneOf(m[4]), ops: [{t: "draw", n: +m[5]}], else: [{t: "draw", n: +m[1]}]}];
  if ((m = s.match(/^(?:Until the end of turn,\s*)?(?:your |the )?next (.+?) gets? -(\d+) Cost of Force of Harmony when played from Hand(?: until the end of turn)?$/i))) return [{t: "discount", what: parseDesc(m[1]), n: +m[2]}];
  if (/^move the top card of (?:the|your) Deck to (?:the )?Story Area, it becomes the Plan$/i.test(s)) return [{t: "makeplan"}];
  if ((m = s.match(/^Move (\d+) (?:cards? (?:from|in) (?:your )?)?Hand to (?:the )?Story Area, it becomes the Plan$/i))) return [{t: "pick", who: "self", zone: "hand", n: +m[1], what: {kw: []}, acts: [{a: "plan"}], must: true, label: "Choose a card in your hand to become a Plan"}];
  if (/^move this Character to (?:the |your )?Adventure Area$/i.test(s)) return [{t: "selfadv"}];
  if ((m = s.match(/^(?:then )?draw (\d+) (?:more )?cards? for each (other )?(.+?) in your (Adventure Area|Retirement Area|Scene Area|Hand|Story Area)$/i))) return [{t: "draweach", n: +m[1], other: !!m[2], what: parseDesc(m[3]), zone: zoneOf(m[4])}];
  if ((m = s.match(/^add (\d+) (face-up |face-down )?Scenes?(,\s*tap (?:it|them))?$/i))) return [{t: "addscene", n: +m[1], down: /down/i.test(m[2] || ""), tapped: !!m[3]}];
  if ((m = s.match(/^(All|Each|Other) (.+?) in (your|Rival's) Adventure Area gets? ([+-]\d+) Inspiration until the end of turn$/i))) return [{t: "massmod", other: /other/i.test(m[1]), what: parseDesc(m[2]), n: +m[4], side: m[3].toLowerCase() === "your" ? "self" : "rival"}];
  if ((m = s.match(/^Put (\d+) (?:Treat|「([^」]+)」) on each (.+?) in (your|your and your Rival's) Adventure Areas?$/i))) return [{t: "masstok", k: m[2] || "Treat", what: parseDesc(m[3]), both: /Rival/i.test(m[4])}];
  if (/^Only use when/i.test(s) || /^Only adorn/i.test(s) || /^\(.*\)$/.test(s)) return [];
  s = s.replace(/^then\s+/i, "").replace(/^you (?:can|may) /i, "");
  if (/^Until the end of turn, when Rival's Plan is Removed, add it to Hand instead of triggering Pre-plan effect$/i.test(s)) return [{t: "flag", k: "nopre"}];
  if ((m = s.match(/^Until the end of turn, ((?:each time|when(?:ever)?) [^,]+),\s*(.+)$/i))) { const tr = parseTrig(m[1]), ops = parseSentence(m[2]); return tr && ops ? [{t: "tmptrig", trig: Object.assign(tr, {ops})}] : null; }
  if ((m = s.match(/^Put (\d+) Treat on your (.+?) in this Contact$/i))) return [{t: "boosttok", k: "Treat", what: parseDesc(m[2])}];
  if ((m = s.match(/^put (\d+) (?:Treat|「([^」]+)」) on it$/i))) return [{t: "subjtok", k: m[2] || "Treat"}];
  if (/^untap this Character$/i.test(s)) return [{t: "selfuntap"}];
  if (/^Adorn 1 Character in your Adventure Area with this Item$/i.test(s)) return [{t: "pick", who: "self", zone: "adv", n: 1, what: {kw: []}, acts: [{a: "adornthis"}], must: true, label: "Choose a Character to adorn with this Item"}];
  if ((m = s.match(/^Rival can draw (\d+) cards?, if Rival does so, you draw (\d+) more cards?$/i))) return [{t: "rivaloffer", n: +m[1], k: +m[2]}];
  if ((m = s.match(/^Character that has had this Present gains a Tap ability until the end of turn: «(.+)»$/i))) { const ops = parseSentence(m[1]); return ops ? [{t: "granttap", ops}] : null; }
  if ((m = s.match(/^Reveal the top (\d+) cards? of your Scene Deck, choose (\d+) Scenes? from them, add (?:it|them) to (?:the |your )?Scene Area face-up(, tap (?:it|them))?, move the rest to the bottom of the Scene Deck$/i)))
    return [{t: "reveal", deck: "sdeck", n: +m[1], k: +m[2], what: {kw: []}, to: "scene", tapped: !!m[3], rest: "bottom"}];
  if ((m = s.match(/^Reveal the top (\d+) cards? of your Deck, choose 1 (Item|Character|Event) and 1 (Item|Character|Event) from them, add them to Hand, move the rest to the top of the Deck(?: in any order)?$/i)))
    return [{t: "reveal", n: +m[1], k: 2, what: {kw: []}, types: [m[2].toLowerCase(), m[3].toLowerCase()], to: "hand", rest: "top"}];
  if (/^Move the Present on this Character to 1 Character in your Adventure Area$/i.test(s)) return [{t: "passpresent"}];
  // "Choose 1 Event and 1 Item in your Retirement Area, add them to Hand": two separate choices with the same effect.
  if ((m = s.match(new RegExp("^choose (\\d+) ([^,]+?) and (\\d+) ([^,]+?) in (your|Rival's) " + ZONES_RE + ", (.+)$", "i")))) {
    const rest = m[7].replace(/\bthey get\b/gi, "it gets").replace(/\bthem\b/gi, "it");
    const a1 = parseSentence(`Choose ${m[1]} ${m[2]} in ${m[5]} ${m[6]}, ${rest}`), a2 = parseSentence(`Choose ${m[3]} ${m[4]} in ${m[5]} ${m[6]}, ${rest}`);
    if (a1 && a2) return a1.concat(a2);
  }
  if ((m = s.match(/^Rival reveals 1 card from Hand, you can discard 1 card that shares the same type with that card, if you do so, (.+)$/i))) {
    const ops = parseSentence(m[1]); if (!ops) return null;
    return [{t: "rivalreveal"}, {t: "pick", who: "self", zone: "hand", n: 1, upto: true, what: {kw: []}, acts: [{a: "discard"}], label: "You may discard 1 card of the same type", paid: true, sametype: true}, {t: "ifpaid", ops}];
  }
  if ((m = s.match(/^Move the (.+?) adorned with this Character to (?:the )?Retirement Area, (.+)$/i))) { const ops = parseSentence(m[2]); return ops ? [{t: "selfitemrest", what: parseDesc(m[1]), ops}] : null; }
  if ((m = s.match(/^(?:it|this Character|Character that has had this Present) gets ([+-]\d+) Inspiration until the end of turn$/i))) return [{t: "selfmod", n: +m[1]}];
  if ((m = s.match(new RegExp("^This Character gets ([+-]\\d+) Inspiration for each (other )?(.+?) in your " + ZONES_RE + " until the end of turn$", "i")))) return [{t: "selfmodeach", n: +m[1], other: !!m[2], what: parseDesc(m[3]), zone: zoneOf(m[4])}];
  if ((m = s.match(/^Move the top (\d+) cards? of your Deck to (?:the )?Retirement Area$/i))) return [{t: "mill", n: +m[1]}];
  if ((m = s.match(/^Move (\d+) (?:cards? from (?:your )?)?Hand to the bottom of your Deck$/i))) return [{t: "pick", who: "self", zone: "hand", n: +m[1], what: {kw: []}, acts: [{a: "bottom"}], must: true, label: "Choose a card in your hand to put on the bottom of your deck"}];
  if ((m = s.match(/^Choose (\d+) (?:cards? from )?Rival's Hand randomly, move (?:it|them) to (?:the )?Retirement Area$/i))) return [{t: "randdisc", n: +m[1]}];
  if ((m = s.match(/^Retire all (.+?) in (your|Rival's) Adventure Area$/i))) return [{t: "massretire", what: parseDesc(m[1]), side: m[2].toLowerCase() === "your" ? "self" : "rival"}];
  if (/^Draw cards until you have as many cards in Hand as Rival$/i.test(s)) return [{t: "drawto"}];
  if (/^Discard all cards in your Hand$/i.test(s)) return [{t: "discardall"}];
  if ((m = s.match(/^Discard up to (\d+) cards?, draw 1 card for each card discarded$/i))) return [{t: "pick", who: "self", zone: "hand", n: +m[1], upto: true, what: {kw: []}, acts: [{a: "discard"}], label: `Discard up to ${m[1]} cards`, paid: true}, {t: "drawpaid"}];
  if (/^(?:Reveal|Look at) the top card of (?:the|your) Deck, (?:put|move) it (?:at|to) the top or the bottom of (?:the|your) Deck$/i.test(s)) return [{t: "topbot", deck: "main", reveal: /^Reveal/i.test(s)}];
  if (/^Look at the top card of your Scene Deck, move it to the top or the bottom of the Scene Deck$/i.test(s)) return [{t: "topbot", deck: "sdeck"}];
  if ((m = s.match(/^Reveal the top card of (?:the|your) Deck, if it is (.+?), (.+)$/i))) { const ops = parseSentence(m[2]); return ops ? [{t: "revealif", what: parseDesc(m[1]), ops}] : null; }
  if ((m = s.match(/^discard (\d+) (.+?), if you do so, (.+)$/i))) {
    const ops = parseSentence(m[3]); if (!ops) return null;
    const what = /^cards?$/i.test(m[2]) ? {kw: []} : parseDesc(m[2]);
    return [{t: "pick", who: "self", zone: "hand", n: +m[1], what, acts: [{a: "discard"}], label: `You may discard ${m[1]} ${m[2]} for: ${m[3]}`, paid: true}, {t: "ifpaid", ops}];
  }
  if ((m = s.match(/^If the discarded card is (.+?), (.+)$/i))) { const ops = parseSentence(m[2]); return ops ? [{t: "iflastdisc", what: parseDesc(m[1]), ops}] : null; }
  if ((m = s.match(/^If the Pre-plan is (.+?), (.+)$/i))) { const ops = parseSentence(m[2]); return ops ? [{t: "ifinfo", what: parseDesc(m[1]), ops}] : null; }
  if ((m = s.match(/^choose 1 Present on (that|this) Character, Unwrap it$/i))) return [{t: "unwrapone", ref: m[1].toLowerCase() === "that" ? "last" : "self"}];
  if ((m = s.match(/^This Character Switches Positions with 1 (other )?(.*?)\s*in your Adventure Area(?:, these 2 Characters get ([+-]\d+) Inspiration until the end of turn)?$/i)))
    return [{t: "pick", who: "self", zone: "adv", n: 1, other: true, what: parseDesc(m[2]), acts: [{a: "swapself", n: +(m[3] || 0)}], label: "Choose a Character to switch positions with"}];
  if (/^Move this Character to an empty Slot in your Adventure Area$/i.test(s) || /^Move the Character that has had this Present to an empty Slot in your Adventure Area$/i.test(s)) return [{t: "selfmove"}];
  if (/^Move this Character to (?:the )?Story Area, it becomes the Plan$/i.test(s)) return [{t: "selfplan"}];
  if (/^Characters in your and your Rival's Adventure Areas won'?t Retire in Contact this turn$/i.test(s)) return [{t: "protall"}];
  if ((m = s.match(/^If there (is any|is no|are (\d+) or more) (other )?(.+?) in your (Adventure Area|Retirement Area|Scene Area|Hand|Story Area),\s*(.+?)(?: instead)?$/i))) {
    const inner = parseSentence(m[6]); if (!inner) return null;
    return [{t: "if", none: /is no/i.test(m[1]), n: +(m[2] || 1), other: !!m[3], what: parseDesc(m[4]), empty: /^empty Slots?$/i.test(m[4]), zone: zoneOf(m[5]), ops: inner}];
  }
  const parts = s.split(/(?<!if you do so),\s*(?=(?:draw|discard|add \d|then|choose \d|this Character (?:gets|Switches)|each Character|other Characters|Rival can draw)\b)/i);
  if (parts.length > 1) { const all = parts.map(p => parseSentence(p)); if (all.every(Boolean)) return all.flat(); }
  if ((m = s.match(/^(?:then )?Draw (\d+) cards?$/i))) return [{t: "draw", n: +m[1]}];
  if ((m = s.match(/^(?:then )?discard (\d+) cards?(?: from (?:your )?Hand)?$/i))) return [{t: "pick", who: "self", zone: "hand", n: +m[1], what: {kw: []}, acts: [{a: "discard"}], must: true, label: `Discard ${m[1]} card${+m[1] > 1 ? "s" : ""}`}];
  if ((m = s.match(/^add (\d+) Scenes?$/i))) return [{t: "addscene", n: +m[1]}];
  if ((m = s.match(/^This Character gets ([+-]\d+) Inspiration until the end of turn$/i))) return [{t: "selfmod", n: +m[1]}];
  if ((m = s.match(/^(All|Other) (.+?) in your Adventure Area get ([+-]\d+) Inspiration until the end of turn$/i))) return [{t: "massmod", other: /other/i.test(m[1]), what: parseDesc(m[2]), n: +m[3]}];
  if ((m = s.match(/^Reveal the top (\d+) cards? of (?:the|your) Deck, choose (\d+) (.+?) from them, (add (?:it|them) to Hand|move (?:it|them) to (?:the )?Adventure Area)(?:, (?:and )?move the rest to (?:the )?(Retirement Area|bottom of (?:the|your) Deck))?$/i)))
    return [{t: "reveal", n: +m[1], k: +m[2], what: /^(?:\d+ )?cards?$/i.test(m[3]) ? {kw: []} : parseDesc(m[3]), to: /Adventure/i.test(m[4]) ? "adv" : "hand", rest: !m[5] ? "top" : /Retire/i.test(m[5]) ? "rest" : "bottom"}];
  if ((m = s.match(/^Your (.+?) gets ([+-]\d+) Inspiration until the end of this Contact$/i))) return [{t: "boost", what: parseDesc(m[1]), n: +m[2]}];
  if ((m = s.match(/^Choose (\d+) Plans? in (your|Rival's) Story Area, Look at (?:it|them)$/i))) return [{t: "lookplan", side: m[2].toLowerCase() === "your" ? "self" : "rival", n: +m[1]}];
  if ((m = s.match(/^Look at each Plan in (your|Rival's) Story Area(?:, then return them in (?:original|any) order)?$/i))) return [{t: "lookplan", side: m[1].toLowerCase() === "your" ? "self" : "rival", n: 4}];
  if ((m = s.match(/^Choose (\d+) Plans? in Rival's Story Area, Remove (?:it|them)$/i))) return [{t: "removeplan", n: +m[1]}];
  // Scenes on both sides: "in each Scene Area" / "in your and your Rival's Scene Areas separately" = one on each side.
  if ((m = s.match(/^Choose (\d+) (.*?)\s*in (?:each Scene Area|your and your Rival's Scene Areas(?: separately)?),\s*(.+)$/i))) {
    const acts = actsOf(m[3]); if (!acts) return null;
    const n = /separately/i.test(s) && +m[1] > 1 ? Math.ceil(+m[1] / 2) : +m[1];
    return ["self", "rival"].map(who => ({t: "pick", who, zone: "scene", n, what: parseDesc(m[2]), acts, must: true, label: `${s} (${who === "self" ? "your side" : "rival's side"})`}));
  }
  if ((m = s.match(/^Choose (\d+) (face-up |face-down )?Scenes?,\s*(.+)$/i))) {
    const acts = actsOf(m[3]); if (!acts) return null;
    return [{t: "pick", who: "both", zone: "scene", n: +m[1], what: parseDesc(m[2] || ""), acts, label: s}];
  }
  if ((m = s.match(/^Choose (up to )?(\d+) (other )?(.*?)\s*in (your|Rival's) (Adventure Area|Retirement Area|Scene Area|Hand)(\s+to Retire)?(?:,\s*(.+))?$/i))) {
    const acts = [];
    if (m[7]) acts.push({a: "retire"});
    if (m[8]) { const more = actsOf(m[8]); if (!more) return null; acts.push(...more); }
    if (!acts.length) return null;
    return [{t: "pick", who: m[5].toLowerCase() === "your" ? "self" : "rival", zone: zoneOf(m[6]), n: +m[2], upto: !!m[1], other: !!m[3], what: parseDesc(m[4]), acts, label: s}];
  }
  return null;
}
const turnOf = t => t ? (t.toLowerCase() === "your" ? "mine" : "theirs") : null;
const sideOf = t => /and your Rival/i.test(t) ? "both" : /Rival/i.test(t) ? "rival" : "self";
/* Conditions written as "While ...," / "If ...," in front of a lasting effect. */
function parseCond(s) {
  let m;
  if (/^this Character has a Treat$/i.test(s)) return {k: "treat"};
  if (/^this Character is [Aa]dorned with (?:an )?Item$/i.test(s)) return {k: "adorned"};
  if ((m = s.match(/^there is (any|no) empty Slot in your Adventure Area$/i))) return {k: "emptyslot", none: /no/i.test(m[1])};
  if ((m = s.match(/^in (your|Rival's) turn$/i))) return {k: "turn", turn: turnOf(m[1])};
  if ((m = s.match(new RegExp("^there (is any|is no|are (\\d+)(?: or more)?) (other )?(.+?) in (your|Rival's) " + ZONES_RE + "$", "i"))))
    return {k: "count", none: /is no/i.test(m[1]), n: +(m[2] || 1), other: !!m[3], what: parseDesc(m[4]), side: sideOf(m[5]), zone: zoneOf(m[6])};
  if (/^Rival has more Plans than you in (?:the )?Story Area$/i.test(s)) return {k: "moreplans"};
  if (/^you have no more face-down Scenes than face-up Scenes in your Scene Area$/i.test(s)) return {k: "scenebal"};
  if (/^any face-down Scene in your Scene Area is turned up in this turn$/i.test(s)) return {k: "upturn"};
  return null;
}
/* Trigger clauses: "When a Treat is put on this Character", "Each time you discard a card", ... */
function parseTrig(s) {
  s = s.trim(); let m;
  const T = (ev, who, extra) => Object.assign({ev, who}, extra || {});
  if (/^When a Treat is put on this Character$/i.test(s)) return T("treatput", "self");
  if (/^When a Treat on this Character is Removed$/i.test(s)) return T("treatremove", "self");
  if (/^(?:Each time|When(?:ever)?) you discard a card$/i.test(s)) return T("discard", "mine");
  if (/^(?:Each time|When(?:ever)?) Rival discards a card$/i.test(s)) return T("discard", "rival");
  if (/^When this Character Intervenes the Plan$/i.test(s)) return T("intervene", "self");
  if ((m = s.match(/^When this Character Moves or Switches Positions in (?:your )?Adventure Area( the first time in each turn)?$/i))) return T("move", "self", {once: !!m[1]});
  if (/^When (?:a|your) Character Moves or Switches Positions in your Adventure Area$/i.test(s)) return T("move", "mine");
  if (/^When you trigger Pre-plan effect$/i.test(s)) return T("preplan", "mine");
  if (/^When your Plan is Removed$/i.test(s)) return T("planremoved", "mine");
  if ((m = s.match(/^(?:When|Each time) an? (.+?) in your Adventure Area Retires in Contact$/i))) return T("retirecontact", "mine", {what: parseDesc(m[1])});
  if (/^(?:When|Each time) Rival's Character Retires in Contact$/i.test(s)) return T("retirecontact", "rival");
  if (/^(?:When|Each time) a Character Retires in Contact$/i.test(s)) return T("retirecontact", "any");
  if (/^When adorned Character Retires in Contact$/i.test(s)) return T("retirecontact", "adorned");
  if (/^When you use an Event$/i.test(s)) return T("event", "mine");
  if (/^When you Adorn a Character with an Item from Hand$/i.test(s)) return T("adorn", "mine");
  if (/^When you Adorn this Character with an Item played from Hand$/i.test(s)) return T("adorn", "self");
  if (/^When a Character played from your Hand enters Adventure Area$/i.test(s)) return T("enter", "mine");
  if (/^Each time 1 Present in your Adventure Area is Unwrapped$/i.test(s)) return T("unwrap", "mine");
  if (/^When the Present on this Character is Unwrapped$/i.test(s)) return T("unwrap", "self");
  if ((m = s.match(/^When the Present on your (.+?) is Unwrapped$/i))) return T("unwrap", "mine", {what: parseDesc(m[1])});
  if (/^At the end of your turn$/i.test(s)) return T("endturn", "mine");
  if (/^When you untap Scene in your Scene Area by your effect$/i.test(s)) return T("untapscene", "mine");
  if (/^When Character in Rival's Adventure Area has its Inspiration reduced$/i.test(s)) return T("reduced", "rival");
  if (/^When an Adorning Item in your Adventure Area is moved to Retirement Area$/i.test(s)) return T("itemrest", "mine");
  if (/^Each time you add an Event to Hand from Retirement Area$/i.test(s)) return T("eventback", "mine");
  if (/^When this Present is Unwrapped$/i.test(s)) return T("present", "self");
  return null;
}
/* A lasting effect. May return an array (two effects in one sentence). */
function parsePassive(s) {
  s = s.trim().replace(/[.。]$/, "").replace(/^「[^」]*」(?!\s*(?:and|or|in)\b)\s*/, ""); let m;
  if (!s || /^\(.*\)$/s.test(s) || /^At the beginning of each turn, you can Unwrap this Present$/i.test(s) || /^Only 1 Treat can be placed on each Character$/i.test(s)) return {p: "note"};
  if (/^Only use when this Character is Adorned with an Item$/i.test(s)) return {p: "onlyuse", adorned: true};
  if (/^Only use when there is any empty Slot in your Adventure Area$/i.test(s)) return {p: "onlyuse", empty: true};
  if ((m = s.match(/^Only adorn (.+)$/i))) return {p: "onlyadorn", what: parseDesc(m[1])};
  if ((m = s.match(/^Only use when there (?:is any|are any|are (\d+) or more|are (\d+)) (other )?(.+?) in (your|Rival's) (Adventure Area|Retirement Area|Scene Area|Hand)$/i)))
    return {p: "onlyuse", n: +(m[1] || m[2] || 1), other: !!m[3], what: parseDesc(m[4]), side: /Rival/i.test(m[5]) ? "rival" : "self", zone: zoneOf(m[6])};
  if ((m = s.match(/^Only use when there is no (other )?(.+?) in your (Adventure Area|Retirement Area|Scene Area|Hand)$/i))) return {p: "onlyuse", none: true, other: !!m[1], what: parseDesc(m[2]), zone: zoneOf(m[3])};
  if ((m = s.match(/^Only use when there are (.+?) in your Adventure Area at the same time$/i))) return {p: "onlyuse", all: [...m[1].matchAll(/「([^」]+)」/g)].map(x => parseDesc(`「${x[1]}」`)), zone: "adv"};
  if (/^Only use when Rival has more Plans than you in Story Area$/i.test(s)) return {p: "onlyuse", cmp: "plan"};
  if (/^Only use when cards in your Hand are less than the cards in Rival's Hand$/i.test(s)) return {p: "onlyuse", cmp: "hand"};
  if (/^Only use when the number of Characters in your Adventure Area is less than the number of Characters in Rival's Adventure Area$/i.test(s)) return {p: "onlyuse", cmp: "adv"};
  // Item replacements: "If/When Adorned Character (would) Retire(s), move this Item to Retirement Area(, ...) instead"
  if ((m = s.match(/^(?:If|When) [Aa]dorned Character (?:would )?Retires?( in Contact)?, move this Item to (?:your )?Retirement Area(?:(?:,| and) (.+?))? instead$/i))) {
    const ops = m[2] ? parseSentence(m[2]) : []; return ops ? {p: "itemsave", contact: !!m[1], ops} : null;
  }
  if (/^If other Character in your Adventure Area would Retire in Contact, move that Character to your Hand instead$/i.test(s)) return {p: "savehand"};
  // Lead-in conditions
  let cond = null, turn = null;
  if ((m = s.match(/^(?:While|If) (.+?),\s*(.+)$/i))) { const c = parseCond(m[1]); if (c) { if (c.k === "turn") turn = c.turn; else cond = c; s = m[2]; } }
  if ((m = s.match(/^(.+?) in (your|Rival's) turn$/i)) && !turn) { turn = turnOf(m[2]); s = m[1]; }
  let cond2 = null;
  if ((m = s.match(/^(.+?) while Adorned with an Item$/i))) { if (cond) cond2 = {k: "adorned"}; else cond = {k: "adorned"}; s = m[1]; }
  const W = o => Object.assign(o, cond ? {cond} : {}, cond2 ? {cond2} : {}, turn ? {turn} : {});
  if ((m = s.match(/^This Character gets ([+-]\d+) Inspiration for each empty Slot in your Adventure Area$/i))) return W({p: "eachempty", amt: +m[1]});
  if ((m = s.match(new RegExp("^This Character gets ([+-]\\d+) Inspiration for each (other )?(.+?) in (your and your Rival's|your|Rival's) (Adventure Areas?|Retirement Area|Scene Area|Hand|Story Area)$", "i"))))
    return W({p: "each", amt: +m[1], other: !!m[2], what: parseDesc(m[3]), side: sideOf(m[4]), zone: zoneOf(m[5])});
  if ((m = s.match(/^This (?:Character|Item) gets ([+-]\d+) Cost of Force of Harmony when played from Hand for each (.+?) in (your and your Rival's|your|Rival's) (Adventure Areas?|Story Area)$/i)))
    return W({p: "costeach", amt: +m[1], what: parseDesc(m[2]), side: sideOf(m[3]), zone: zoneOf(m[4])});
  if ((m = s.match(/^(?:this Character|it) gets ([+-]\d+) Cost of Force of Harmony(?: when played from Hand)?$/i))) return W({p: "cost", amt: +m[1]});
  if ((m = s.match(/^(?:This Character|it) gets ([+-]\d+) Inspiration$/i))) return W({p: "flat", amt: +m[1]});
  if (/^this Character won'?t Retire in Contact$/i.test(s)) return W({p: "prot", how: "contact"});
  if (/^this Character won'?t Retire by effects of Events$/i.test(s)) return W({p: "prot", how: "event"});
  if ((m = s.match(/^(Other|All|Each)?\s*(.+?) in (your and your Rival's|your|Rival's) Adventure Areas? gets? ([+-]\d+) Inspiration$/i)) && !/^Adorned Character/i.test(m[2]))
    return W({p: "aura", other: /other/i.test(m[1] || ""), self: !/other/i.test(m[1] || ""), what: parseDesc(m[2]), amt: +m[4], side: sideOf(m[3])});
  if ((m = s.match(/^Adorned Character with Cost of Force of Harmony (\d+) or (less|more) gets ([+-]\d+) Inspiration$/i))) return W({p: "adorn", amt: +m[3], cost: {lim: +m[1], dir: m[2].toLowerCase()}});
  if ((m = s.match(/^Adorned Character gets ([+-]\d+) Inspiration, and gets (\d+) more Inspiration for each (.+?) in (your and your Rival's|your|Rival's) (Adventure Areas?|Retirement Area)$/i)))
    return [W({p: "adorn", amt: +m[1]}), W({p: "adorneach", amt: +m[2], what: parseDesc(m[3]), side: sideOf(m[4]), zone: zoneOf(m[5])})];
  if ((m = s.match(/^Adorned Character gets ([+-]\d+) Inspiration for each (.+?) in (your and your Rival's|your|Rival's) (Adventure Areas?|Retirement Area)$/i)))
    return W({p: "adorneach", amt: +m[1], what: parseDesc(m[2]), side: sideOf(m[3]), zone: zoneOf(m[4])});
  if ((m = s.match(/^[Aa]dorned Character gets ([+-]\d+) Inspiration$/i))) return W({p: "adorn", amt: +m[1]});
  if ((m = s.match(/^Characters next to adorned Character get ([+-]\d+) Inspiration$/i))) return W({p: "adjacent", amt: +m[1]});
  return null;
}
const PARSED = new Map();
/* "put 1 「A's Present」 or 「B's Present」 on it": the player picks which one first, then the target. */
function splitAlts(o) {
  const fix = ops => ops.map(op => {
    if (!op || typeof op !== "object") return op;
    if (op.ops) op.ops = fix(op.ops);
    if (op.options) op.options.forEach(x => { x.ops = fix(x.ops); });
    const a = op.t === "pick" && op.acts && op.acts.find(x => x.alt);
    if (!a) return op;
    const pick = k => Object.assign({}, op, {acts: op.acts.map(x => x === a ? {a: "tok", k} : x)});
    return {t: "choose", n: 1, options: [a.k, a.alt].map(k => ({label: `Put ${k}`, text: (op.label || "").replace(/「[^」]+」 or 「[^」]+」/, `「${k}」`), ops: [pick(k)]}))};
  });
  for (const k of Object.keys(o)) if (Array.isArray(o[k])) o[k] = fix(o[k]);
}
function parse(id) {
  const k = key(id);
  if (PARSED.has(k)) return PARSED.get(k);
  const cc = C[k] || C[id] || {}; let t = txt(cc) || "";
  if (/art card\)$/.test(t)) t = "";
  const grants = [];
  t = t.replace(/gains\s*["“]\[Adventure\]\[Tap\]\s*([^"”]+?)\.?["”]\s*until the end of turn/g, "gains a Tap ability until the end of turn: «$1»");
  t = t.replace(/Adorned Character gets ([+-]\d+) Inspiration and gains/g, "Adorned Character gets $1 Inspiration. Adorned Character gains");
  t = t.replace(/(\b(?:with|its|use|the) )\[([^\]]+)\]/gi, "$1「$2」");  // a keyword named inside a sentence, not an ability tag
  t = t.replace(/Adorned Character gains:?\s*["“]([^"”]+)["”]\.?/g, (m0, inner) => { grants.push(inner); return ""; });
  t = t.replace(/Adorned Character gains:\s*([\s\S]+)$/, (m0, inner) => { grants.push(inner); return ""; });
  const out = parseText(t, cc.type);
  splitAlts(out);
  if (grants.length) { out.grant = parseText(grants.join(" "), "character"); splitAlts(out.grant); out.auto += out.grant.auto; out.manual += out.grant.manual; }
  PARSED.set(k, out);
  return out;
}
const TRIGGER_RE = /^(Appear|Farewell|Pre-plan|Adventure|Tap\b.*|Inspo Boost|Explore|Remove the Treat.*|Discard \d+ cards?)$/i;
function parseText(t, type) {
  const c = {type};
  t = t.replace(/\[([^\]]+)\]/g, (m0, x) => TRIGGER_RE.test(x.trim()) ? m0 : "「" + x + "」");
  const out = {appear: [], farewell: [], preplan: [], tap: [], act: [], dact: [], explore: [], boost: [], story: [], event: [], passive: [], trig: [], auto: 0, manual: 0};
  const add = (kind, body, extraOps) => {
    body = body.replace(/^\s*,\s*/, "");
    const ops = extraOps ? extraOps.slice() : [];
    const menu = body.match(/^\s*Choose (\d+)\s*:\s*\n([\s\S]+)$/i);
    if (menu && kind !== "passive") {
      const options = menu[2].split(/\n+/).map(line => line.trim()).filter(Boolean).map(line => {
        const lm = line.match(/^「([^」]+)」\s*([\s\S]+)$/); const label = lm ? lm[1] : line.slice(0, 40); const eff = lm ? lm[2] : line;
        const oops = []; let okAll = true;
        for (const sen of eff.split(/(?<=[.。])\s+/)) { if (!sen.trim()) continue; const o = parseSentence(sen); if (o) oops.push(...o); else { oops.push({t: "manual", text: sen.trim()}); okAll = false; } }
        if (okAll) out.auto++; else out.manual++;
        return {label, text: eff, ops: oops};
      });
      ops.push({t: "choose", n: +menu[1], options});
      out[kind].push(...ops);
      return;
    }
    let lastTrig = null;
    for (const sen of body.split(/(?<=[.。][)"”]?)\s+/)) {
      if (!sen.trim()) continue;
      if (kind === "passive") {
        const s2 = sen.trim().replace(/^「[^」]*」(?!\s*(?:and|or|in)\b)\s*/, "").replace(/[.。]$/, "").trim();
        if (!s2) continue;
        const tm = !/instead$/i.test(s2) && s2.match(/^((?:When|Each time|Whenever|At the end of your turn)[^,]*),\s*(.+)$/i), tr = tm && parseTrig(tm[1]);
        if (tr) { const o2 = parseSentence(tm[2]); tr.ops = o2 || [{t: "manual", text: s2}]; out.trig.push(tr); lastTrig = tr; if (o2) out.auto++; else out.manual++; continue; }
        const p = parsePassive(sen);
        if (p) { out.passive.push(...[].concat(p)); out.auto++; lastTrig = null; continue; }
        if (lastTrig) { const o2 = parseSentence(sen); if (o2) { lastTrig.ops.push(...o2); out.auto++; } else { lastTrig.ops.push({t: "manual", text: s2}); out.manual++; } continue; }
        out.passive.push({p: "manual", text: sen.trim()}); out.manual++; continue;
      }
      const pp = parsePassive(sen);
      if (pp && !Array.isArray(pp) && (pp.p === "onlyuse" || pp.p === "onlyadorn")) { out.passive.push(pp); continue; }
      const ops2 = parseSentence(sen);
      if (ops2) { ops.push(...ops2); if (ops2.length) out.auto++; } else { ops.push({t: "manual", text: sen.trim()}); out.manual++; }
    }
    out[kind].push(...ops);
  };
  t = t.replace(/「[^」]*」(?=\s*\[)/g, "");
  const parts = t.split(/(\[[^\]]+\])/).filter(x => x.trim());
  let tags = [];
  const flush = body => {
    const T = tags.map(x => x.slice(1, -1).trim());
    const has = n => T.some(x => x.toLowerCase() === n.toLowerCase());
    const tapTag = T.find(x => /^Tap\b/i.test(x));
    let kind;
    if (has("Appear")) kind = "appear"; else if (has("Farewell")) kind = "farewell"; else if (has("Pre-plan")) kind = "preplan";
    else if (has("Inspo Boost")) kind = "boost"; else if (has("Explore")) kind = "explore";
    else if (tapTag) kind = "tap";
    else if (T.some(x => /Remove the Treat on this Character/i.test(x))) kind = "act";
    else if (T.some(x => /^Discard \d+ cards?$/i.test(x))) kind = "dact";
    else if (has("Adventure") || !T.length) kind = c.type === "story" ? "story" : c.type === "event" ? "event" : (c.type === "scene" ? "boost" : "passive");
    else kind = "manualtag";
    const pre = [];
    const discTag = T.find(x => /^(?:Tap\b.*)?Discard \d+ cards?$/i.test(x) || /^Tap\b.*discard \d+ card/i.test(x));
    if (discTag) pre.push({t: "pick", who: "self", zone: "hand", n: +discTag.match(/discard (\d+)/i)[1], what: {kw: []}, acts: [{a: "discard"}], must: true, label: "Discard a card to pay the cost"});
    if (T.some(x => /Remove the Treat on this Character/i.test(x))) pre.push({t: "removetreat"});
    if (T.some(x => /move 1 Plan in (?:your )?Story Area to (?:the )?Retirement Area/i.test(x))) pre.push({t: "planrest"});
    if (kind === "manualtag") { out.event.length || c.type !== "event" ? out.passive.push({p: "manual", text: tags.join("") + " " + body.trim()}) : null; out.manual++; return; }
    add(kind, body, pre);
  };
  let body = "";
  for (const p of parts) {
    if (/^\[[^\]]+\]$/.test(p)) { if (body.trim()) { flush(body); body = ""; tags = []; } tags.push(p); }
    else body += p;
  }
  if (body.trim() || tags.length) flush(body);
  return out;
}

/* ================= Game state helpers ================= */
let G = null, NET = null, VIEW = 0, SEL = null, HIST = [], PREVIEW = null, PREVIEW_U = null, SHOWN = false, LOBBY = {view: "home"}, TT = new Set();
const mkCard = id => ({u: rid(), id});
// CN_LAST remembers which card was last looked up under each name, so a log line can link the exact card it was about
// (several cards share a name, like the many Twilight Sparkles).
const CN_LAST = new Map();
const CN = id => { const c = C[key(id)] || C[id]; if (!c) return {name: id}; if (c.name) CN_LAST.set(c.name, id); return c; };
function viewSeat() {
  if (!G) return 0;
  if (NET) return NET.seat;
  if (G.goldfish) return 0;
  if (SET.follow) {
    if (G.pick) return G.pick.owner;
    if (G.pay) return G.pay.seat;
    if (boostSeat(G) != null) return boostSeat(G);
    if (G.phase === "decide") return decideSeat(G);
    if (G.phase === "mulligan") return G.p[G.first].mull == null ? G.first : other(G.first);
    return G.active;
  }
  return VIEW;
}
const canAct = seat => !NET || NET.seat === seat;
// Free-form tools (draw, search, move any card anywhere) skip the rules, so they're only offered in practice games,
// with Sandbox tools turned on, or while a "Resolve by hand" prompt asks you to carry out an effect yourself.
// Online, Sandbox tools stay off (both players would have to agree), so only "Resolve by hand" prompts open them.
const freeOk = () => !!G && (G.goldfish || (SET.sandbox && !NET) || (G.pick && G.pick.kind === "manual" && canAct(G.pick.owner)));
const FREE_MSG = "Moving cards by hand is for practice games, or when a card says Resolve by hand. Sandbox tools in the settings allow it any time.";
// Hot-seat: both players share one screen, so a cover hides everything whenever the board turns to the other player.
let SEEN = null;
const covered = () => !!G && !NET && !G.goldfish && !G.tut && G.winner == null && SEEN !== viewSeat() && !decideAnim(G) && !(G.phase === "decide" && G.decide.mode === "coin");
const nameOf = seat => (G && G.p[seat] ? G.p[seat].name : "Player " + (seat + 1));
function log(g, seat, msg) {
  let ids = null; const rx = logNames(g);
  if (rx) for (const k of String(msg).matchAll(rx)) { const id = CN_LAST.get(k[1]); if (id && LOGSET.has(id)) (ids = ids || {})[k[1]] = id; }
  g.log.push(ids ? {s: seat, m: msg, t: Date.now(), ids} : {s: seat, m: msg, t: Date.now()}); if (g.log.length > 250) g.log.splice(0, g.log.length - 250); }
function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
const stageOrder = id => ({I: 1, II: 2, III: 3, IV: 4}[CN(id).stage] || 9);
function deckToPlayer(name, d, sleeve) {
  const main = [], scene = [];
  for (const [k, q] of Object.entries(d.main || {})) for (let i = 0; i < q; i++) main.push(mkCard(key(k)));
  for (const [k, q] of Object.entries(d.scene || {})) for (let i = 0; i < q; i++) scene.push(mkCard(key(k)));
  const story = Object.keys(d.story || {}).map(key).sort((a, b) => stageOrder(a) - stageOrder(b)).slice(0, 4);
  return {name, deckName: d.name || "Deck", mc: d.mc ? key(d.mc) : null, stage: 0, story, plans: [null, null, null, null],
    main: shuffle(main), sdeck: shuffle(scene), hand: [], scenes: [], adv: [null, null, null], rest: [], mull: null, sleeve: sleeve || "berry", empty: false};
}
const emptyPlayer = () => ({name: "Practice dummy", deckName: "", mc: null, stage: 0, story: [], plans: [null, null, null, null], main: [], sdeck: [], hand: [], scenes: [], adv: [null, null, null], rest: [], mull: false, sleeve: "teal", empty: true});
function draw(g, seat, n) {
  const P = g.p[seat];
  for (let i = 0; i < n; i++) {
    if (!P.main.length) { if (!P.empty) setWinner(g, other(seat), `${P.name} had to draw from an empty Main Deck`); return; }
    P.hand.push(P.main.pop());
  }
}
function addScene(g, seat, faceDown) { const P = g.p[seat]; if (!P.sdeck.length) return false; const s = P.sdeck.pop(); s.t = false; s.f = !!faceDown; P.scenes.push(s); return true; }
function setWinner(g, seat, why) {
  if (g.winner != null) return; g.winner = seat; g.phase = "over"; g.pick = null; g.pay = null; log(g, seat, `🏆 ${g.p[seat].name} wins: ${why}.`);
  const m = g.match; if (!m) return;
  m.wins[seat]++;
  const need = Math.ceil(m.bo / 2);
  log(g, seat, m.wins[seat] >= need ? `${g.p[seat].name} wins the match ${m.wins[seat]}–${m.wins[other(seat)]}.` : `Match score: ${g.p[0].name} ${m.wins[0]}–${m.wins[1]} ${g.p[1].name}. ${g.p[other(seat)].name} goes first next game.`);
}
const matchOver = g => !g.match || Math.max(...g.match.wins) >= Math.ceil(g.match.bo / 2);
const slotCard = s => s && CN(s.c.id);
const isPresent = k => /Present$/i.test(k);
function hasTok(slot, k) { if (!slot || !slot.tok) return false; return k === "Present" ? Object.keys(slot.tok).some(isPresent) : !!slot.tok[k]; }
// A card's traits (the 「Nightmare Night」 / 「Unicorn」 an effect can choose). Events and Items have none: the card list
// tags them with whatever their own text mentions ("Choose 1 「Nightmare Night」…"), which doesn't make them one.
// The card list also tags a Character with the names its text mentions or that it's linked to (Angel carries
// 「Fluttershy」, Tank 「Rainbow Dash」, Twilight 「Spike」): another recurring character's name is never a trait of a
// card, so "choose 1 「Fluttershy」" or a Fluttershy Scene's Inspo Boost doesn't reach Angel.
let CHAR_NAMES = null;
function charNames() {
  if (CHAR_NAMES) return CHAR_NAMES;
  const n = {}; for (const id of Object.keys(C)) { const c = C[id]; if (c && c.type === "character" && !String(id).startsWith("※")) n[c.name] = (n[c.name] || 0) + 1; }
  CHAR_NAMES = new Set(Object.keys(n).filter(k => n[k] >= 2)); CHAR_NAMES.all = new Set(Object.keys(n));
  return CHAR_NAMES;
}
/* The card data lists printed traits together with names the card's text only mentions ("If there is any 「Flim」..."),
   so a mentioned Character name is never one of its own traits (Flam isn't a Flim, Spike isn't a Twilight Sparkle). */
function traits(c) {
  if (c.type === "event" || c.type === "item") return [];
  const names = charNames(), t = txt(c) || "";
  const mentioned = k => t.includes(`「${k}」`) || t.includes(`[${k}]`);
  const kw = (c.kw || []).filter(k => k === c.name || (c.name || "").includes(k) || !(names.has(k) || (names.all.has(k) && mentioned(k))));
  return kw.some(k => /^(Pegasus|Unicorn|Earth Pony|Alicorn)$/.test(k)) ? kw.filter(k => k !== "Pet") : kw;
}
function matches(g, seat, card, d, slot) {
  if (!card) return false;
  const c = CN(card.id);
  if (d.kw && d.kw.length) { const kws = traits(c); if (!d.kw.some(k => kws.includes(k) || c.name === k)) return false; }
  if (d.type && c.type !== d.type) return false;
  const ins = slot ? inspOf(g, seat, slot) : (c.insp || 0);
  if (d.insMax != null && ins > d.insMax) return false;
  if (d.insMin != null && ins < d.insMin) return false;
  if (d.costMax != null && (c.cost || 0) > d.costMax) return false;
  if (d.costMin != null && (c.cost || 0) < d.costMin) return false;
  if (d.faceDown && !card.f) return false;
  if (d.faceUp && card.f) return false;
  if (d.untapped && (slot ? slot.tapped : card.t)) return false;
  if (d.tapped && !(slot ? slot.tapped : card.t)) return false;
  if (d.treat && !(slot && slot.tok && slot.tok.Treat)) return false;
  if (d.adorned && !itemsOf(slot).length) return false;
  if (d.tok && !hasTok(slot, d.tok)) return false;
  if (d.notok && hasTok(slot, d.notok)) return false;
  if (d.hasBoost && !parse(card.id).boost.length) return false;
  return true;
}
/* Pass the slot when a filter needs it; skip it for Inspiration filters inside passives to avoid loops. */
const slotFor = (d, s) => (d.insMax != null || d.insMin != null) ? null : s;
function countIn(g, seat, zone, d, exceptU) {
  const P = g.p[seat];
  if (zone === "adv") {
    if (d.adorning) return P.adv.reduce((n, s) => n + itemsOf(s).length, 0);
    return P.adv.filter(s => s && s.c.u !== exceptU && matches(g, seat, s.c, d, INSP_DEPTH > 1 ? slotFor(d, s) : s)).length;
  }
  if (zone === "rest") return P.rest.filter(c => matches(g, seat, c, d)).length;
  if (zone === "scene") return P.scenes.filter(c => matches(g, seat, c, Object.assign({}, d, {type: null}))).length;
  if (zone === "hand") return P.hand.filter(c => matches(g, seat, c, d)).length;
  if (zone === "plan") return P.plans.filter(Boolean).length;
  return 0;
}
/* side: "self" | "rival" | "both", relative to seat */
function countSide(g, seat, side, zone, d, exceptU) {
  if (side === "both") return countIn(g, seat, zone, d, exceptU) + countIn(g, other(seat), zone, d, exceptU);
  return countIn(g, side === "rival" ? other(seat) : seat, zone, d, exceptU);
}
// A Character's own always-on effects, plus any its Item grants it and any aura the Item itself has ("Other Characters ... get +1").
const passivesOf = slot => parse(slot.c.id).passive.concat(...itemsOf(slot).map(it => { const ip = parse(it.id); return (ip.grant ? ip.grant.passive : []).concat(ip.passive.filter(p => p.p === "aura")); }));
function turnOk(g, seat, t) { return !t || (t === "mine" ? g.active === seat : g.active !== seat); }
/* Is a passive's lead-in condition met? seat = the card's owner, slot = the card in play (null for a card in hand). */
function condOk(g, seat, slot, p) {
  if (!turnOk(g, seat, p.turn)) return false;
  if (p.cond2 && !condOk(g, seat, slot, {cond: p.cond2})) return false;
  const c = p.cond; if (!c) return true;
  if (c.k === "upturn") return g.p[seat].upTurn === g.turn;
  if (c.k === "treat") return !!(slot && slot.tok && slot.tok.Treat);
  if (c.k === "adorned") return itemsOf(slot).length > 0;
  if (c.k === "count") { const n = countSide(g, seat, c.side, c.zone, c.what, c.other && slot ? slot.c.u : null); return c.none ? n === 0 : n >= c.n; }
  if (c.k === "emptyslot") return g.p[seat].adv.some(x => !x) !== !!c.none;
  if (c.k === "moreplans") return g.p[other(seat)].plans.filter(Boolean).length > g.p[seat].plans.filter(Boolean).length;
  if (c.k === "scenebal") { const sc = g.p[seat].scenes; return sc.filter(s => s.f).length <= sc.filter(s => !s.f).length; }
  return true;
}
let INSP_DEPTH = 0;
function inspOf(g, seat, slot) {
  if (!slot) return 0;
  const c = CN(slot.c.id); let v = (c.insp || 0) + (slot.mod || 0) + (slot.cmod || 0);
  if (INSP_DEPTH > 2) return Math.max(0, v);
  INSP_DEPTH++;
  try { return Math.max(0, v + passiveInsp(g, seat, slot, c)); } finally { INSP_DEPTH--; }
}
function passiveInsp(g, seat, slot, c) {
  let v = 0;
  for (const p of passivesOf(slot)) {
    if (!condOk(g, seat, slot, p)) continue;
    if (p.p === "flat") v += p.amt;
    if (p.p === "eachempty") v += p.amt * g.p[seat].adv.filter(x => !x).length;
    if (p.p === "each") v += p.amt * countSide(g, seat, p.side || "self", p.zone, p.what, p.other ? slot.c.u : null);
    if (p.p === "aura" && p.self && p.side !== "rival" && matches(g, seat, slot.c, p.what, slotFor(p.what, slot))) v += p.amt;
  }
  // Auras from other cards: own side ("your" / "your and your Rival's") and the rival's side ("Rival's" / both).
  for (let s = 0; s < 2; s++) g.p[s].adv.forEach((s2, col) => {
    if (!s2 || s2 === slot) return;
    for (const p of passivesOf(s2)) {
      if (p.p !== "aura") continue;
      const hits = s === seat ? p.side !== "rival" : p.side === "rival" || p.side === "both";
      if (hits && condOk(g, s, s2, p) && matches(g, seat, slot.c, p.what, slotFor(p.what, slot))) v += p.amt;
    }
    if (s === seat && Math.abs(col - g.p[s].adv.indexOf(slot)) === 1)
      for (const it of itemsOf(s2)) for (const p of parse(it.id).passive) if (p.p === "adjacent" && condOk(g, s, s2, p)) v += p.amt;
  });
  for (const it of itemsOf(slot)) for (const p of parse(it.id).passive) {
    if ((p.p !== "adorn" && p.p !== "adorneach") || !condOk(g, seat, slot, p)) continue;
    if (p.cost) { const cc = c.cost || 0; if (p.cost.dir === "less" ? cc > p.cost.lim : cc < p.cost.lim) continue; }
    v += p.p === "adorneach" ? p.amt * countSide(g, seat, p.side || "self", p.zone, p.what) : p.amt;
  }
  return v;
}
function discountFor(g, seat, card) { const P = g.p[seat]; return (P.disc || []).findIndex(d => matches(g, seat, card, d.what)); }
function costOf(g, seat, card) {
  const c = CN(card.id); let v = c.cost || 0;
  const di = discountFor(g, seat, card); if (di >= 0) v -= g.p[seat].disc[di].n;
  for (const p of parse(card.id).passive) {
    if (!condOk(g, seat, null, p)) continue;
    if (p.p === "costeach") v += p.amt * countSide(g, seat, p.side || "self", p.zone || "adv", p.what);
    if (p.p === "cost") v += p.amt;
  }
  return Math.max(0, v);
}
const harmony = (g, seat) => g.p[seat].scenes.filter(s => !s.t).length;
function locate(g, u) {
  for (let s = 0; s < 2; s++) {
    const P = g.p[s];
    for (const z of ["hand", "main", "sdeck", "rest", "scenes"]) { const i = P[z].findIndex(c => c.u === u); if (i >= 0) return {s, z, i, card: P[z][i]}; }
    for (let col = 0; col < 3; col++) { const sl = P.adv[col]; if (!sl) continue; if (sl.c.u === u) return {s, z: "adv", col, card: sl.c, slot: sl}; const it = itemsOf(sl).find(x => x.u === u); if (it) return {s, z: "item", col, card: it, slot: sl}; }
    const pi = P.plans.findIndex(c => c && c.u === u); if (pi >= 0) return {s, z: "plan", i: pi, card: P.plans[pi]};
  }
  const ri = (g.res || []).findIndex(c => c.u === u); if (ri >= 0) return {s: g.res[ri].owner, z: "res", i: ri, card: g.res[ri]};
  return null;
}
function detach(g, u) {
  const L = locate(g, u); if (!L) return null;
  const P = g.p[L.s];
  if (["hand", "main", "sdeck", "rest", "scenes"].includes(L.z)) { const c = P[L.z].splice(L.i, 1)[0]; delete c.t; delete c.f; return {card: c, from: L}; }
  if (L.z === "adv") { P.adv[L.col] = null; P.rest.push(...itemsOf(L.slot)); return {card: L.slot.c, from: L}; }
  if (L.z === "item") { dropItem(L.slot, L.card.u); return {card: L.card, from: L}; }
  if (L.z === "plan") { P.plans[L.i] = null; return {card: L.card, from: L}; }
  if (L.z === "res") { const c = g.res.splice(L.i, 1)[0]; delete c.owner; return {card: c, from: L}; }
  return null;
}
const newSlot = card => ({c: card, items: [], tok: {}, mod: 0, cmod: 0, tapped: false, prot: false});
/* A Character can be Adorned with any number of Items. (Older saved games kept a single "item".) */
const itemsOf = sl => !sl ? [] : sl.items || (sl.item ? [sl.item] : []);
function setItems(sl, list) { sl.items = list; delete sl.item; }
const addItem = (sl, card) => setItems(sl, itemsOf(sl).concat([card]));
const dropItem = (sl, u) => setItems(sl, itemsOf(sl).filter(x => x.u !== u));
function itemAt(g, s, u) { const P = g.p[s]; for (let col = 0; col < 3; col++) { const sl = P.adv[col]; const it = sl && itemsOf(sl).find(x => x.u === u); if (it) return {sl, col, it}; } return null; }

/* ================= Effects queue ================= */
function queue(g, seat, card, kind, front) {
  const P = parse(card.id); let ops = (P[kind] || []).slice();
  if (!ops.length) return false;
  const e = {id: rid(), seat, card: {u: card.u, id: card.id}, kind, ops, i: 0};
  if (front && g.q.length) g.q.splice(1, 0, e); else g.q.push(e);
  return true;
}
/* A Character put into the Adventure Area by an effect lands in the first free slot, then its owner picks the slot
   (when there's more than one free). Placing it there isn't a Move, so "when it Moves" abilities don't trigger. */
function placeAsk(g, s, sl) {
  const P = g.p[s], cur = P.adv.indexOf(sl); if (cur < 0) return [];
  const cols = P.adv.map((x, i) => !x || i === cur ? i : -1).filter(i => i >= 0);
  if (cols.length < 2) return [];
  return [{t: "choose", title: `Which slot should ${CN(sl.c.id).name} go in?`, options: cols.map(i => ({label: `Slot ${i + 1}`, text: "", ops: i === cur ? [] : [{t: "place", u: sl.c.u, col: i}]}))}];
}
function slotByU(g, u) { for (let s = 0; s < 2; s++) for (let c = 0; c < 3; c++) { const sl = g.p[s].adv[c]; if (sl && sl.c.u === u) return {s, c, sl}; } return null; }
function candidates(g, e, op) {
  if (op.who === "both") return candidates(g, e, Object.assign({}, op, {who: "self"})).concat(candidates(g, e, Object.assign({}, op, {who: "rival"})));
  const owner = e.seat, side = op.who === "rival" ? other(owner) : owner, P = g.p[side], out = [];
  if (op.zone === "adv" && op.what.adorning) P.adv.forEach(sl => { for (const it of itemsOf(sl)) out.push({z: "item", s: side, u: it.u}); });
  else if (op.zone === "adv") P.adv.forEach((sl, col) => { if (sl && !(op.other && sl.c.u === e.card.u) && matches(g, side, sl.c, op.what, sl)) out.push({z: "adv", s: side, col}); });
  if (op.zone === "rest") P.rest.forEach(c => { if (matches(g, side, c, op.what)) out.push({z: "rest", s: side, u: c.u}); });
  if (op.zone === "hand") P.hand.forEach(c => { if (!op.what.type && !op.what.kw.length ? true : matches(g, side, c, op.what)) out.push({z: "hand", s: side, u: c.u}); });
  if (op.zone === "scene") P.scenes.forEach(c => { if (matches(g, side, c, Object.assign({}, op.what, {type: null}))) out.push({z: "scene", s: side, u: c.u}); });
  if (op.acts.some(a => a.a === "adv") && !g.p[owner].adv.some(x => !x)) return [];
  // Only 1 Treat per Character: when the whole point is to put a Treat, a Character that already has one isn't a target.
  if (op.zone === "adv" && op.acts.length && op.acts.every(a => a.a === "tok" && a.k === "Treat")) return out.filter(r => !(r.z === "adv" && g.p[r.s].adv[r.col].tok.Treat));
  return out;
}
const refKey = r => [r.z, r.s, r.col ?? r.u].join(":");
// A card's data-ref ("adv:0:2", "hand:1:u12", …) as a target.
const refOf = ref => { const [z, s, rest] = ref.split(":"); return z === "adv" ? {z, s: +s, col: +rest} : {z, s: +s, u: rest}; };
function applyActs(g, e, op, refs) {
  if (op.acts.some(a => a.a === "swap2")) {
    if (refs.length === 2 && refs[0].z === "adv" && refs[1].z === "adv" && refs[0].s === refs[1].s) { swapSlots(g, refs[0].s, refs[0].col, refs[1].col); log(g, e.seat, "The two Characters switched positions."); }
    return;
  }
  for (const r of refs) {
    e.last = r;
    for (const a of op.acts) {
      if (r.z === "item") {
        if (a.a === "drawcost") { const n = e.lastCost || 0; if (n) { draw(g, e.seat, n); log(g, e.seat, `Drew ${n} card${n === 1 ? "" : "s"}.`); } continue; }
        const f = itemAt(g, r.s, r.u); if (!f) continue; const {sl, it} = f, nm = CN(it.id).name;
        if (a.a === "retire" || a.a === "discard") { e.lastCost = CN(it.id).cost || 0; dropItem(sl, it.u); g.p[r.s].rest.push(it); log(g, e.seat, `${nm} went to the Retirement Area.`); fire(g, "itemrest", {seat: r.s, id: it.id}); }
        else if (a.a === "hand") { dropItem(sl, it.u); g.p[r.s].hand.push(it); log(g, e.seat, `${nm} returned to Hand.`); }
        else if (a.a === "bottom") { dropItem(sl, it.u); g.p[r.s].main.unshift(it); }
        continue;
      }
      if (r.z === "adv") {
        const sl = g.p[r.s].adv[r.col]; if (!sl) continue; const nm = CN(sl.c.id).name;
        if (a.a === "mod") { sl.mod += a.n; log(g, e.seat, `${nm} gets ${a.n > 0 ? "+" : ""}${a.n} Inspiration this turn.`); if (a.n < 0) fire(g, "reduced", {seat: r.s, u: sl.c.u}); }
        else if (a.a === "modmoved") { const n = sl.moved ? a.alt : a.n; sl.mod += n; log(g, e.seat, `${nm} gets +${n} Inspiration this turn${sl.moved ? " (it moved this turn)" : ""}.`); }
        else if (a.a === "modeach") { const n = a.n * countIn(g, e.seat, a.zone, a.what); sl.mod += n; log(g, e.seat, `${nm} gets ${n >= 0 ? "+" : ""}${n} Inspiration this turn.`); }
        else if (a.a === "moveempty") {
          // Always ask where to: one button per empty slot (even when there's only one).
          const empty = g.p[r.s].adv.map((x, i) => x ? -1 : i).filter(i => i >= 0);
          if (!empty.length) log(g, e.seat, `No empty slot, so ${nm} stays put.`);
          else e.ops.splice(e.i + 1, 0, {t: "choose", title: `Where should ${nm} move?`, options: empty.map(i => ({label: `Move to slot ${i + 1}`, text: "", ops: [{t: "moveto", u: sl.c.u, col: i}]}))});
        }
        else if (a.a === "swapself") {
          const me = slotByU(g, e.card.u); if (!me || me.s !== r.s || me.c === r.col) continue;
          swapSlots(g, r.s, me.c, r.col); log(g, e.seat, `${CN(me.sl.c.id).name} switched positions with ${nm}.`);
          if (a.n) { me.sl.mod += a.n; sl.mod += a.n; log(g, e.seat, `Both get +${a.n} Inspiration this turn.`); }
        }
        else if (a.a === "cmod") sl.cmod += a.n;
        else if (a.a === "tok") putTok(g, r.s, sl, a.k, e.seat);
        else if (a.a === "untreat") removeTreat(g, r.s, sl, e.seat);
        else if (a.a === "unwrap") e.ops.splice(e.i + 1, 0, ...askUnwrapOps(sl, "effect"));
        else if (a.a === "adornthis") {
          const d = detach(g, e.card.u); if (!d) continue;
          addItem(sl, d.card); log(g, e.seat, `${CN(d.card.id).name} adorned ${nm}.`);
        }
        else if (a.a === "ifinsp") { if (inspOf(g, r.s, sl) >= a.n) e.ops.splice(e.i + 1, 0, ...a.ops); else log(g, e.seat, `${nm} has less than ${a.n} Inspiration, so no bonus.`); }
        else if (a.a === "retire") retireSlot(g, r.s, r.col, e.kind === "event" ? "event" : "effect");
        else if (a.a === "prot") { sl.prot = true; log(g, e.seat, `${nm} won't Retire in Contact this turn.`); }
        else if (a.a === "tap") { sl.tapped = true; log(g, e.seat, `Tapped ${nm}${r.s !== e.seat ? ` (${g.p[r.s].name}'s)` : ""}.`); }
        else if (a.a === "untap") { sl.tapped = false; log(g, e.seat, `Untapped ${nm}${r.s !== e.seat ? ` (${g.p[r.s].name}'s)` : ""}.`); }
        else if (a.a === "hand") { const d = detach(g, sl.c.u); if (d) { g.p[r.s].hand.push(d.card); log(g, e.seat, `${nm} returned to Hand.`); } }
        else if (a.a === "bottom") { const d = detach(g, sl.c.u); if (d) g.p[r.s].main.unshift(d.card); }
      } else {
        if (a.a === "rivalscene") { if (addScene(g, other(e.seat), false)) log(g, e.seat, `${g.p[other(e.seat)].name} added a Scene.`); continue; }
        const L = locate(g, r.u); if (!L) continue; const nm = CN(L.card.id).name;
        if (a.a === "none") continue;
        if (a.a === "sbottom") { const d = detach(g, r.u); if (d) { g.p[r.s].sdeck.unshift(d.card); log(g, e.seat, `${nm} went to the bottom of ${g.p[r.s].name}'s Scene Deck.`); } continue; }
        if (a.a === "noboost") { L.card.nb = g.turn; log(g, e.seat, `${g.p[r.s].name} can't use ${nm}'s Inspo Boost this turn.`); continue; }
        if (a.a === "plan") {
          const P2 = g.p[e.seat]; let i = -1; for (let k = 3; k >= 0; k--) if (!P2.plans[k]) { i = k; break; }
          if (i < 0) { log(g, e.seat, "No empty Stage for a new Plan."); continue; }
          const d = detach(g, r.u); if (d) { P2.plans[i] = d.card; log(g, e.seat, `A card became a Plan on Stage ${STAGES[i]}.`); }
          continue;
        }
        if (a.a === "hand" || a.a === "discard" || a.a === "adv" || a.a === "retire" || a.a === "bottom") {
          const d = detach(g, r.u); if (!d) continue;
          if (a.a === "hand") { g.p[r.s].hand.push(d.card); log(g, e.seat, `Added ${nm} to Hand.`); if (L.z === "rest" && CN(d.card.id).type === "event") fire(g, "eventback", {seat: r.s, id: d.card.id}); }
          else if (a.a === "discard" || a.a === "retire") {
            g.p[r.s].rest.push(d.card); log(g, e.seat, `${a.a === "discard" ? "Discarded" : "Retired"} ${nm}.`);
            if (a.a === "discard" && L.z === "hand") { e.paid = (e.paid || 0) + 1; e.lastDisc = d.card.id; fire(g, "discard", {seat: r.s, id: d.card.id}); }
          }
          else if (a.a === "bottom") g.p[r.s].main.unshift(d.card);
          else if (a.a === "adv") { const col = g.p[e.seat].adv.findIndex(x => !x); if (col >= 0) { const ns = newSlot(d.card); g.p[e.seat].adv[col] = ns; log(g, e.seat, `${nm} moved to the Adventure Area.`); e.ops.splice(e.i + 1, 0, ...placeAsk(g, e.seat, ns)); } else g.p[r.s].rest.push(d.card); }
        } else if (L.z === "scenes") {
          if (a.a === "untap") { L.card.t = false; if (r.s === e.seat) fire(g, "untapscene", {seat: r.s}); } else if (a.a === "tap") L.card.t = true;
          else if (a.a === "faceup") { L.card.f = false; g.p[r.s].upTurn = g.turn; } else if (a.a === "facedown") L.card.f = true;
          log(g, e.seat, `${a.a === "faceup" ? "Turned up" : a.a === "facedown" ? "Turned down" : a.a === "untap" ? "Untapped" : "Changed"} ${nm}${r.s !== e.seat ? ` (${g.p[r.s].name}'s)` : ""}.`);
        }
      }
    }
  }
}
function execOp(g, e, op) {
  const P = g.p[e.seat];
  switch (op.t) {
    case "draw": draw(g, e.seat, op.n); log(g, e.seat, `Drew ${op.n} card${op.n > 1 ? "s" : ""}.`); return "done";
    case "addscene": for (let i = 0; i < op.n; i++) { if (addScene(g, e.seat, op.down) && op.tapped) P.scenes[P.scenes.length - 1].t = true; } log(g, e.seat, `Added ${op.n} Scene${op.tapped ? " (tapped)" : ""}.`); return "done";
    case "draweach": { const n = op.n * countIn(g, e.seat, op.zone, op.what, op.other ? e.card.u : null); if (n) draw(g, e.seat, n); log(g, e.seat, `Drew ${n} card${n === 1 ? "" : "s"}.`); return "done"; }
    case "masstok": for (const s of op.both ? [e.seat, other(e.seat)] : [e.seat]) g.p[s].adv.forEach(sl => { if (sl && matches(g, s, sl.c, op.what, null)) putTok(g, s, sl, op.k, e.seat); }); return "done";
    case "subjtok": { const f = slotByU(g, e.subj) || slotByU(g, e.card.u); if (f) putTok(g, f.s, f.sl, op.k, e.seat); return "done"; }
    case "boosttok": {
      if (!g.ex || !g.ex.cur) return "done";
      const sl = P.adv[colFor(g, e.seat, g.ex.cur.i)];
      if (sl && matches(g, e.seat, sl.c, op.what, null)) putTok(g, e.seat, sl, op.k, e.seat); else log(g, e.seat, "Inspo Boost had no effect (Character doesn't match).");
      return "done";
    }
    case "selfuntap": { const f = slotByU(g, e.card.u); if (f) { f.sl.tapped = false; log(g, e.seat, `Untapped ${CN(f.sl.c.id).name}.`); } return "done"; }
    case "selfmodeach": { const f = slotByU(g, e.card.u); if (f) { const n = op.n * countIn(g, e.seat, op.zone, op.what, op.other ? e.card.u : null); f.sl.mod += n; log(g, e.seat, `${CN(f.sl.c.id).name} gets +${n} Inspiration this turn.`); } return "done"; }
    case "mill": { const got = []; for (let i = 0; i < op.n && P.main.length; i++) { const c = P.main.pop(); P.rest.push(c); got.push(CN(c.id).name); } log(g, e.seat, `Moved the top ${got.length} card${got.length === 1 ? "" : "s"} of the deck to the Retirement Area: ${got.join(", ") || "none"}.`); return "done"; }
    case "randdisc": { const R = g.p[other(e.seat)], got = []; for (let i = 0; i < op.n && R.hand.length; i++) { const c = R.hand.splice(Math.floor(Math.random() * R.hand.length), 1)[0]; R.rest.push(c); got.push(CN(c.id).name); } log(g, e.seat, `${R.name}'s random card${got.length > 1 ? "s" : ""} went to the Retirement Area: ${got.join(", ") || "none (empty hand)"}.`); return "done"; }
    case "massretire": { const sd = op.side === "rival" ? other(e.seat) : e.seat; for (let c = 0; c < 3; c++) { const sl = g.p[sd].adv[c]; if (sl && matches(g, sd, sl.c, op.what, sl)) retireSlot(g, sd, c, e.kind === "event" ? "event" : "effect"); } return "done"; }
    case "drawto": { const n = g.p[other(e.seat)].hand.length - P.hand.length; if (n > 0) { draw(g, e.seat, n); log(g, e.seat, `Drew ${n} card${n === 1 ? "" : "s"}.`); } else log(g, e.seat, "Already has as many cards as the rival."); return "done"; }
    case "discardall": { const n = P.hand.length; while (P.hand.length) { const c = P.hand.pop(); P.rest.push(c); fire(g, "discard", {seat: e.seat, id: c.id}); } e.paid = n; log(g, e.seat, `Discarded the whole hand (${n}).`); return "done"; }
    case "drawpaid": { const n = e.paid || 0; if (n) { draw(g, e.seat, n); log(g, e.seat, `Drew ${n} card${n === 1 ? "" : "s"}.`); } return "done"; }
    case "passpresent": {
      const ks = (g.leftToks || {})[e.card.u] || []; if (g.leftToks) delete g.leftToks[e.card.u];
      if (!ks.length) { log(g, e.seat, "It had no Present to pass on."); return "done"; }
      e.ops.splice(e.i + 1, 0, ...ks.map(k => ({t: "pick", who: "self", zone: "adv", n: 1, what: {kw: []}, acts: [{a: "tok", k}], must: true, label: `Choose a Character in your Adventure Area to receive the Present`})));
      return "done";
    }
    case "rivalreveal": {
      // The rival shows a card from their hand (chosen at random here); the next choice may only take a card of that type.
      const R = g.p[other(e.seat)], nx = e.ops[e.i + 1];
      if (!R.hand.length) { log(g, e.seat, `${R.name} has no cards in hand to reveal.`); e.ops.splice(e.i + 1, 2); return "done"; }
      const c = R.hand[Math.floor(Math.random() * R.hand.length)], t = CN(c.id).type;
      g.reveal = {id: c.id, seat: other(e.seat), ts: Date.now(), kind: "hand"};
      log(g, e.seat, `${R.name} revealed ${CN(c.id).name} (${t}) from their hand.`);
      if (nx && nx.sametype) e.ops[e.i + 1] = Object.assign({}, nx, {what: {kw: [], type: t}, label: `You may discard 1 ${t} (same type as ${CN(c.id).name})`});
      return "done";
    }
    case "ifpaid": if (e.paid) e.ops.splice(e.i + 1, 0, ...op.ops); else log(g, e.seat, "Nothing was discarded, so the rest doesn't happen."); return "done";
    case "iflastdisc": if (e.lastDisc && matches(g, e.seat, {id: e.lastDisc}, op.what)) e.ops.splice(e.i + 1, 0, ...op.ops); else log(g, e.seat, "The discarded card doesn't match; no bonus."); return "done";
    case "ifinfo": if (e.info && e.info.id && matches(g, e.seat, {id: e.info.id}, op.what)) e.ops.splice(e.i + 1, 0, ...op.ops); return "done";
    case "revealif": { const top = P.main[P.main.length - 1]; if (!top) return "done"; log(g, e.seat, `Revealed the top card: ${CN(top.id).name}.`); g.reveal = {id: top.id, seat: e.seat, ts: Date.now(), kind: "top"}; if (matches(g, e.seat, top, op.what)) e.ops.splice(e.i + 1, 0, ...op.ops); else log(g, e.seat, "It doesn't match."); return "done"; }
    case "topbot": {
      const pile = P[op.deck], top = pile[pile.length - 1]; if (!top) return "done";
      const nm = CN(top.id).name;
      if (op.reveal) { log(g, e.seat, `Revealed the top card: ${nm}.`); g.reveal = {id: top.id, seat: e.seat, ts: Date.now(), kind: "top"}; } else log(g, e.seat, `${P.name} looks at the top card of their ${op.deck === "sdeck" ? "Scene Deck" : "Deck"}.`);
      e.ops[e.i] = {t: "choose", options: [{label: `Leave ${nm} on top`, text: "", ops: []}, {label: `Put ${nm} on the bottom`, text: "", ops: [{t: "tobottom", deck: op.deck}]}]};
      g.pick = {kind: "choose", owner: e.seat, options: e.ops[e.i].options.map(o => ({label: o.label, text: o.text})), label: "Top or bottom"};
      return "wait";
    }
    case "tobottom": { const pile = P[op.deck]; if (pile.length) pile.unshift(pile.pop()); log(g, e.seat, "Put it on the bottom."); return "done"; }
    case "unwrapone": { const r = op.ref === "last" && e.last && e.last.z === "adv" ? e.last : null; const f = r ? {s: r.s, sl: g.p[r.s].adv[r.col]} : slotByU(g, e.card.u) || (e.last && e.last.z === "adv" ? {s: e.last.s, sl: g.p[e.last.s].adv[e.last.col]} : null); if (f && f.sl) { const asks = askUnwrapOps(f.sl, "effect"); if (!asks.length) log(g, e.seat, `${CN(f.sl.c.id).name} has no Present to Unwrap.`); e.ops.splice(e.i + 1, 0, ...asks); } return "done"; }
    case "askunwrap": {
      const f = slotByU(g, op.u); if (!f || !f.sl.tok) return "done";
      const ks = (op.ks || [op.k]).filter(k => f.sl.tok[k]); if (!ks.length) return "done";
      g.pick = {kind: "unwrap", owner: f.s, u: op.u, k: ks[0], ks, why: op.why, label: op.why === "start" ? `Unwrap ${ks[0]} on ${CN(f.sl.c.id).name}?` : `Unwrap a Present on ${CN(f.sl.c.id).name}`};
      return "wait";
    }
    case "selfmove": {
      const f = slotByU(g, e.card.u) || slotByU(g, e.subj); if (!f) return "done";
      const empty = g.p[f.s].adv.map((x, i) => x ? -1 : i).filter(i => i >= 0);
      if (!empty.length) { log(g, e.seat, "No empty slot to move to."); return "done"; }
      // Rainbow Dash's Present says "you can Move": staying put is allowed.
      const opt = e.info && e.info.id && (CN(e.info.id) || {}).type === "token";
      // Always ask where to, even with a single empty slot.
      e.ops[e.i] = {t: "choose", title: `Where should ${CN(f.sl.c.id).name} move?`, options: empty.map(i => ({label: `Move to slot ${i + 1}`, text: "", ops: [{t: "moveto", u: f.sl.c.u, col: i}]})).concat(opt ? [{label: "Stay where it is", text: "", ops: []}] : [])};
      g.pick = {kind: "choose", owner: e.seat, options: e.ops[e.i].options.map(o => ({label: o.label, text: o.text})), title: e.ops[e.i].title, label: "Choose an empty slot"};
      return "wait";
    }
    case "place": { const f = slotByU(g, op.u); if (!f || g.p[f.s].adv[op.col]) return "done"; g.p[f.s].adv[op.col] = f.sl; g.p[f.s].adv[f.c] = null; log(g, e.seat, `${CN(f.sl.c.id).name} goes in slot ${op.col + 1}.`); return "done"; }
    case "moveto": { const f = op.u ? slotByU(g, op.u) : slotByU(g, e.card.u) || slotByU(g, e.subj); if (!f || g.p[f.s].adv[op.col]) return "done"; g.p[f.s].adv[op.col] = f.sl; g.p[f.s].adv[f.c] = null; log(g, e.seat, `${CN(f.sl.c.id).name} moved to slot ${op.col + 1}.`); movedSlot(g, f.s, f.sl); return "done"; }
    case "selfplan": {
      const f = slotByU(g, e.card.u); if (!f) return "done";
      let i = -1; for (let k = 3; k >= 0; k--) if (!P.plans[k]) { i = k; break; }
      if (i < 0) { log(g, e.seat, "No empty Stage for a new Plan."); return "done"; }
      const d = detach(g, f.sl.c.u); if (d) { P.plans[i] = d.card; log(g, e.seat, `${CN(d.card.id).name} became a Plan on Stage ${STAGES[i]}.`); }
      return "done";
    }
    case "protall": g.p.forEach(pl => pl.adv.forEach(sl => { if (sl) sl.prot = true; })); log(g, e.seat, "No Character Retires in Contact this turn."); return "done";
    case "flag": P[op.k] = true; if (op.k === "nopre") log(g, e.seat, "This turn, the rival's Removed Plans go to Hand instead of triggering Pre-plan."); return "done";
    case "tmptrig": P.tmp = (P.tmp || []).concat([Object.assign({}, op.trig, {src: e.card})]); log(g, e.seat, "An effect lasts until the end of the turn."); return "done";
    case "ifplans": if (g.p[other(e.seat)].plans.filter(Boolean).length > P.plans.filter(Boolean).length) e.ops.splice(e.i + 1, 0, ...op.ops); else log(g, e.seat, "Condition not met (Rival doesn't have more Plans)."); return "done";
    case "selfadv": {
      const col = P.adv.findIndex(x => !x); if (col < 0) { log(g, e.seat, "No empty slot, so it stays put."); return "done"; }
      const d = detach(g, e.card.u); if (!d) return "done";
      const ns = newSlot(d.card); P.adv[col] = ns; log(g, e.seat, `${CN(d.card.id).name} moved to the Adventure Area.`); e.ops.splice(e.i + 1, 0, ...placeAsk(g, e.seat, ns)); return "done";
    }
    case "win": setWinner(g, e.seat, `${CN(e.card.id).name} reached Stage IV`); return "done";
    case "selfmod": { const f = slotByU(g, e.card.u); if (f) { f.sl.mod += op.n; log(g, e.seat, `${CN(f.sl.c.id).name} gets ${op.n > 0 ? "+" : ""}${op.n} Inspiration this turn.`); } return "done"; }
    case "massmod": { const sd = op.side === "rival" ? other(e.seat) : e.seat, hit = []; g.p[sd].adv.forEach(sl => { if (sl && !(op.other && sl.c.u === e.card.u) && matches(g, sd, sl.c, op.what, sl)) { sl.mod += op.n; hit.push(sl); } }); log(g, e.seat, `${sd === e.seat ? "Your" : "Rival's"} Characters get ${op.n > 0 ? "+" : ""}${op.n} Inspiration this turn.`); if (op.n < 0) hit.forEach(sl => fire(g, "reduced", {seat: sd, u: sl.c.u})); return "done"; }
    case "boost": {
      if (!g.ex || !g.ex.cur) return "done";
      const col = colFor(g, e.seat, g.ex.cur.i), sl = P.adv[col];
      if (sl && matches(g, e.seat, sl.c, op.what, null)) { sl.cmod += op.n; log(g, e.seat, `Inspo Boost: ${CN(sl.c.id).name} +${op.n} for this Contact.`); }
      else log(g, e.seat, `Inspo Boost had no effect (Character doesn't match).`);
      return "done";
    }
    case "removetreat": { const f = slotByU(g, e.card.u); if (f) removeTreat(g, f.s, f.sl, e.seat); return "done"; }
    case "planrest": {  // a cost: move 1 of your own Plans to the Retirement Area (you choose which when there's more than one)
      const idx = P.plans.map((x, i) => x ? i : -1).filter(i => i >= 0);
      if (!idx.length) { log(g, e.seat, "You have no Plan to move."); return "done"; }
      if (idx.length === 1) { e.ops.splice(e.i + 1, 0, {t: "planrestat", i: idx[0]}); return "done"; }
      e.ops[e.i] = {t: "planrest", options: idx.map(i => ({label: `Stage ${STAGES[i]} Plan`, text: `${CN(P.plans[i].id).name}: move it to the Retirement Area.`, ops: [{t: "planrestat", i}]}))};
      g.pick = {kind: "choose", owner: e.seat, options: e.ops[e.i].options.map(o => ({label: o.label, text: o.text})), label: "Choose a Plan to move to the Retirement Area"};
      return "wait";
    }
    case "planrestat": { const card = P.plans[op.i]; if (card) { P.plans[op.i] = null; P.rest.push(card); log(g, e.seat, `Moved the Stage ${STAGES[op.i]} Plan (${CN(card.id).name}) to the Retirement Area.`); } return "done"; }
    case "if": { const side = e.seat; const n = op.empty ? g.p[side].adv.filter(x => !x).length : countIn(g, side, op.zone, op.what, op.other ? e.card.u : null); if (op.none ? n === 0 : n >= op.n) e.ops.splice(e.i + 1, 0, ...op.ops); else if (op.else) e.ops.splice(e.i + 1, 0, ...op.else); else log(g, e.seat, `Condition not met; skipped.`); return "done"; }
    case "discount": P.disc = P.disc || []; P.disc.push({what: op.what, n: op.n}); log(g, e.seat, `Your next matching card costs ${op.n} less this turn.`); return "done";
    case "makeplan": { let i = -1; for (let k = 3; k >= 0; k--) if (!P.plans[k]) { i = k; break; } if (i < 0 || !P.main.length) { log(g, e.seat, "No empty Stage for a new Plan."); return "done"; } P.plans[i] = P.main.pop(); log(g, e.seat, `The top card of the deck became a Plan on Stage ${STAGES[i]}.`); return "done"; }
    case "choose": g.pick = {kind: "choose", owner: e.seat, options: op.options.map(o => ({label: o.label, text: o.text})), title: op.title, label: op.title || "Choose one effect"}; return "wait";
    case "lookplan": case "removeplan": {
      const side = op.t === "removeplan" || op.side === "rival" ? other(e.seat) : e.seat;
      const idx = g.p[side].plans.map((c, i) => c ? i : -1).filter(i => i >= 0);
      if (!idx.length) { log(g, e.seat, side === e.seat ? "You have no Plans." : "The rival has no Plans."); return "done"; }
      const n = Math.min(op.n, idx.length), all = op.t === "lookplan" && n >= idx.length;
      if (op.t === "lookplan") log(g, e.seat, `${g.p[e.seat].name} looks at ${all ? "every" : n} Plan${!all && n > 1 ? "s" : ""} in ${side === e.seat ? "their own" : `${g.p[side].name}'s`} Story Area.`);
      g.pick = {kind: op.t, owner: e.seat, side, n, idx, chosen: all ? idx.slice() : [], label: op.t === "lookplan" ? "Look at Plans" : "Choose a Plan to Remove"};
      return "wait";
    }
    case "rivaloffer": {
      const o = other(e.seat);
      if (g.p[o].empty) return "done";
      e.ops[e.i] = {t: "choose", options: [{label: `Draw ${op.n}`, text: `${P.name} then draws ${op.k} more.`, ops: [{t: "drawother", n: op.n}, {t: "draw", n: op.k}]}, {label: "Don't draw", text: "", ops: []}]};
      g.pick = {kind: "choose", owner: o, options: e.ops[e.i].options.map(x => ({label: x.label, text: x.text})), label: `${P.name} offers you a card`};
      return "wait";
    }
    case "drawother": draw(g, other(e.seat), op.n); log(g, other(e.seat), `${g.p[other(e.seat)].name} drew ${op.n} card${op.n > 1 ? "s" : ""}.`); return "done";
    case "granttap": { const f = slotByU(g, e.card.u); if (f) { f.sl.gtap = {turn: g.turn, ops: op.ops}; log(g, e.seat, `${CN(f.sl.c.id).name} gains a [Tap] ability this turn.`); } return "done"; }
    case "selfitemrest": {
      const f = slotByU(g, e.card.u);
      const it = f && itemsOf(f.sl).find(x => matches(g, e.seat, x, op.what));
      if (!it) { log(g, e.seat, "There's no matching Item on this Character."); return "done"; }
      dropItem(f.sl, it.u); P.rest.push(it); log(g, e.seat, `${CN(it.id).name} went to the Retirement Area.`); fire(g, "itemrest", {seat: e.seat, id: it.id});
      e.ops.splice(e.i + 1, 0, ...op.ops); return "done";
    }
    case "reveal": {
      const src = P[op.deck || "main"], cards = []; for (let i = 0; i < op.n && src.length; i++) cards.push(src.pop());
      log(g, e.seat, `Revealed ${cards.map(c => CN(c.id).name).join(", ") || "nothing"}.`);
      g.pick = {kind: "reveal", owner: e.seat, op, cards, chosen: [], label: `Choose up to ${op.k} from the revealed cards`};
      return "wait";
    }
    case "pick": {
      if (op.paid) e.paid = 0;
      const cand = candidates(g, e, op);
      if (!cand.length) { log(g, e.seat, `No valid target for: ${op.label || "effect"}.`); return "done"; }
      // An Event dropped onto a card aims at it: the first choice it fits is made with that card, without asking.
      const aimK = e.aim && refKey(e.aim), aim = aimK && cand.find(r => refKey(r) === aimK);
      if (aim) delete e.aim;
      if (op.must && !op.upto && cand.length <= op.n) { applyActs(g, e, op, cand); return "done"; }
      if (aim && Math.min(op.n || 1, cand.length) === 1) { applyActs(g, e, op, [aim]); return "done"; }
      g.pick = {kind: "pick", owner: e.seat, op, cand, chosen: aim ? [aim] : [], n: op.n, label: op.label || "Choose a target", qid: e.id};
      return "wait";
    }
    case "manual": g.pick = {kind: "manual", owner: e.seat, text: op.text, card: e.card, label: "Resolve by hand"}; return "wait";
  }
  return "done";
}
function finishEntry(g, e) {
  if (e.kind === "event" || e.kind === "preplan") {
    const i = (g.res || []).findIndex(c => c.u === e.card.u);
    if (i >= 0) { const c = g.res.splice(i, 1)[0]; delete c.owner; g.p[e.seat].rest.push(c); }
  }
}
function runQueue(g) {
  let guard = 0;
  while (g.q.length && !g.pick && g.winner == null && guard++ < 300) {
    const e = g.q[0];
    if (e.i >= e.ops.length) { finishEntry(g, e); g.q.shift(); continue; }
    const r = execOp(g, e, e.ops[e.i]);
    if (r === "wait") return;
    e.i++;
  }
  if (g.winner != null) { g.q = []; }
}
function resolvePick(g, ref) {
  const pk = g.pick; if (!pk) return;
  const e = g.q[0];
  if (pk.kind === "pick") {
    const k = refKey(ref);
    if (!pk.cand.some(r => refKey(r) === k)) return;
    const i = pk.chosen.findIndex(r => refKey(r) === k);
    if (i >= 0) pk.chosen.splice(i, 1); else pk.chosen.push(ref);
    if (pk.chosen.length >= Math.min(pk.n, pk.cand.length)) finishPick(g);
  }
}
/* Can this revealed card be chosen? ("choose 1 Item and 1 Character" allows one of each type.) */
function revOk(g, pk, c) {
  if (!matches(g, pk.owner, c, pk.op.what)) return false;
  if (!pk.op.types) return true;
  const t = CN(c.id).type;
  return pk.op.types.includes(t) && !pk.chosen.some(u => { const x = pk.cards.find(y => y.u === u); return x && CN(x.id).type === t; });
}
function finishPick(g, skip) {
  const pk = g.pick; if (!pk) return; const e = g.q[0];
  g.pick = null;
  if (pk.kind === "pick" && !skip && e) applyActs(g, e, pk.op, pk.chosen);
  if (pk.kind === "reveal") {
    const P = g.p[pk.owner];
    const pile = P[pk.op.deck || "main"];
    for (const c of pk.cards.slice().reverse()) {
      const col = P.adv.findIndex(x => !x), take = !skip && pk.chosen.includes(c.u);
      if (take && pk.op.to === "adv" && col >= 0) { const ns = newSlot(c); P.adv[col] = ns; log(g, pk.owner, `${CN(c.id).name} moved to the Adventure Area.`); if (e) e.ops.splice(e.i + 1, 0, ...placeAsk(g, pk.owner, ns)); }
      else if (take && pk.op.to === "scene") { c.f = false; c.t = !!pk.op.tapped; P.scenes.push(c); log(g, pk.owner, `Added ${CN(c.id).name} to the Scene Area${c.t ? ", tapped" : ""}.`); }
      else if (take && pk.op.to !== "adv") { P.hand.push(c); log(g, pk.owner, `Added ${CN(c.id).name} to Hand.`); }
      else if (take && pk.op.rest === "rest") { P.rest.push(c); log(g, pk.owner, `No empty slot for ${CN(c.id).name}, so it goes to the Retirement Area with the rest.`); }
      else if (take) { if (pk.op.rest === "top") pile.push(c); else pile.unshift(c); log(g, pk.owner, `No empty slot for ${CN(c.id).name}, so it goes back to the Deck with the rest.`); }
      else if (pk.op.rest === "rest") P.rest.push(c); else if (pk.op.rest === "top") pile.push(c); else pile.unshift(c);
    }
  }
  if (e) e.i++;
  runQueue(g);
}

/* ================= Triggers ("When ...", "Each time ...") ================= */
/* ev: what happened. info: {seat: whose card/side it happened to, u: the Character involved, id: the card involved}. */
function fire(g, ev, info) {
  for (let s = 0; s < 2; s++) {
    g.p[s].adv.forEach(sl => {
      if (!sl) return;
      const srcs = [[parse(sl.c.id).trig, false]];
      for (const it of itemsOf(sl)) { const ip = parse(it.id); srcs.push([ip.trig, true]); if (ip.grant) srcs.push([ip.grant.trig, false]); }
      for (const [list, fromItem] of srcs) for (const t of list || []) {
        if (t.ev !== ev || !trigHits(g, s, sl, t, info, fromItem)) continue;
        if (t.once) { sl.fired = sl.fired || {}; const k = ev + ":" + g.turn; if (sl.fired[k]) continue; sl.fired[k] = 1; }
        pushTrig(g, s, sl.c, t, info);
      }
    });
    for (const t of g.p[s].tmp || []) if (t.ev === ev && trigHits(g, s, null, t, info, false)) pushTrig(g, s, t.src, t, info);
  }
}
function trigHits(g, s, sl, t, info, fromItem) {
  if (t.who === "self") { if (fromItem || !sl || info.u !== sl.c.u) return false; }
  else if (t.who === "adorned") { if (!fromItem || !sl || info.u !== sl.c.u) return false; }
  else if (t.who === "mine" && info.seat !== s) return false;
  else if (t.who === "rival" && info.seat === s) return false;
  if (t.what) {
    const f = info.u ? slotByU(g, info.u) : null, card = info.id ? {id: info.id} : f ? f.sl.c : null;
    if (!card || !matches(g, info.seat, card, t.what, null)) return false;
  }
  return true;
}
function pushTrig(g, seat, card, t, info) {
  g.q.push({id: rid(), seat, card: {u: card.u, id: card.id}, kind: "trigger", ops: t.ops.slice(), i: 0, subj: info.u || null, info: {id: info.id || null}});
  log(g, seat, `${CN(card.id).name}'s ability triggers.`);
}
/* Only 1 Treat per Character. Putting one on fires "When a Treat is put on this Character". */
function putTok(g, s, sl, k, by) {
  const nm = CN(sl.c.id).name;
  if (k === "Treat" && sl.tok.Treat) { log(g, by, `${nm} already has a Treat (only 1 per Character).`); return false; }
  sl.tok[k] = isPresent(k) ? (sl.tok[k] || 0) + 1 : 1; log(g, by, `Put a ${k} on ${nm}.`);
  if (k === "Treat") fire(g, "treatput", {seat: s, u: sl.c.u});
  return true;
}
function removeTreat(g, s, sl, by) {
  if (!sl.tok.Treat) return false;
  delete sl.tok.Treat; log(g, by, `Removed the Treat on ${CN(sl.c.id).name}.`);
  fire(g, "treatremove", {seat: s, u: sl.c.u});
  return true;
}
const PRESENTS = {};
function presentCard(k) {
  const nm = k.toLowerCase();
  if (!(nm in PRESENTS)) PRESENTS[nm] = Object.keys(C).find(id => C[id] && C[id].type === "token" && (C[id].name || "").toLowerCase() === nm && txt(C[id])) || null;
  return PRESENTS[nm];
}
/* Unwrap a Present: its effect runs (for the Character it was on), then it's Removed. */
function unwrap(g, s, sl, k) {
  k = k || Object.keys(sl.tok).find(isPresent);
  if (!k) { log(g, s, `${CN(sl.c.id).name} has no Present to Unwrap.`); return false; }
  if (sl.tok[k] > 1) sl.tok[k]--; else delete sl.tok[k];
  log(g, s, `Unwrapped ${k} on ${CN(sl.c.id).name}.`);
  const tid = presentCard(k), t = tid && parse(tid).trig.find(x => x.ev === "present");
  const ops = t ? t.ops.slice() : [{t: "manual", text: `Resolve ${k}: ${tid ? txt(CN(tid)) : "see the token card"}`}];
  g.q.push({id: rid(), seat: s, card: {u: sl.c.u, id: sl.c.id}, kind: "trigger", ops, i: 0, subj: sl.c.u, info: {id: tid}});
  fire(g, "unwrap", {seat: s, u: sl.c.u});
  return true;
}
/* Tokens on a Character as little icons: a candy for a Treat, gift boxes for Presents (coloured for their pony, with a
   count when stacked). Any other token shows as a labelled pill. */
const PRESENT_COLORS = {"Twilight Sparkle": ["#A66BD3", "#F45B9A"], "Fluttershy": ["#F7E07A", "#F49AC2"], "Pinkie Pie": ["#F49AC2", "#34B8E6"],
  "Applejack": ["#F5A54A", "#D9363E"], "Rainbow Dash": ["#6CC6F0", "#E8433A"], "Rarity": ["#F3F1FA", "#5B4BB7"]};
function giftSvg(k) {
  const [box, rib] = PRESENT_COLORS[k.replace(/'s Present$/i, "")] || ["#F28C28", "#fff3d6"];
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 7.2C10.4 3.6 6.6 3.4 6.6 5.4S10 7.2 12 7.2zm0 0c1.6-3.6 5.4-3.8 5.4-1.8S14 7.2 12 7.2z" fill="none" stroke="${rib}" stroke-width="1.7" stroke-linejoin="round"/><rect x="4" y="11" width="16" height="10" rx="1.6" fill="${box}"/><rect x="3" y="7.4" width="18" height="4.6" rx="1.3" fill="${box}" stroke="rgba(0,0,0,.18)" stroke-width=".6"/><rect x="10.6" y="7.4" width="2.8" height="13.6" fill="${rib}"/></svg>`;
}
// A Treat: a wrapped candy.
const TREAT_SVG = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7.2 12 2.6 8.4v7.2zM16.8 12l4.6-3.6v7.2z" fill="#FFB347" stroke="#7a3b00" stroke-width=".8" stroke-linejoin="round"/><circle cx="12" cy="12" r="5.4" fill="#F28C28" stroke="#7a3b00" stroke-width=".8"/><path d="M9.2 9.6c1.4 1.6 4.2 3.2 5.8 2.6M9 13.2c1.6 1.4 3.8 2 5.4 1.2" fill="none" stroke="#FFE3B8" stroke-width="1.3" stroke-linecap="round"/></svg>`;
function tokHtml(sl) {
  const ks = Object.keys(sl.tok || {}).filter(k => sl.tok[k]);
  const icon = k => k === "Treat" ? TREAT_SVG : isPresent(k) ? giftSvg(k) : "";
  const iconKs = ks.filter(k => icon(k)).sort((a, b) => (b === "Treat") - (a === "Treat")), other = ks.filter(k => !icon(k));
  const icons = iconKs.length ? `<div class="presents">${iconKs.map(k => `<span class="pres${k === "Treat" ? " treaticon" : ""}" title="${esc(k)}${sl.tok[k] > 1 ? ` ×${sl.tok[k]}` : ""}" aria-label="${esc(k)}${sl.tok[k] > 1 ? `, ${sl.tok[k]}` : ""}">${icon(k)}${sl.tok[k] > 1 ? `<b>${sl.tok[k]}</b>` : ""}</span>`).join("")}</div>` : "";
  return icons + other.map((t, i) => `<span class="treat" style="top:${(iconKs.length ? 22 : -8) + i * 20}px">${esc(t)}${sl.tok[t] > 1 ? ` ×${sl.tok[t]}` : ""}</span>`).join("");
}
/* Unwrapping always asks first, in a Yes/No popup: at the beginning of your turn for each of your Presents
   ("At the beginning of each turn, you can Unwrap this Present"), and when another card's effect Unwraps one
   (with several Presents on that Character, you're asked about each until you say Yes to one). */
function presentText(k) {
  const id = presentCard(k), t = id ? (txt(CN(id)) || "").replace(/\s+/g, " ") : "";
  const m = t.match(/When this Present is Unwrapped,\s*(.+)$/i), r = m ? m[1].trim() : t; return r.charAt(0).toUpperCase() + r.slice(1);
}
function askUnwrapOps(sl, why) {
  const ks = Object.keys(sl.tok || {}).filter(isPresent);
  // An effect that Unwraps must Unwrap one: the popup only asks which (no "No"). At the start of the turn it's optional.
  if (why === "effect") return ks.length ? [{t: "askunwrap", u: sl.c.u, ks, why}] : [];
  return ks.flatMap(k => Array(Math.max(1, sl.tok[k] | 0)).fill(0).map(() => ({t: "askunwrap", u: sl.c.u, k, why})));
}
function presentsAtStart(g, seat) {
  const P = g.p[seat]; if (P.empty) return;
  const ops = P.adv.filter(Boolean).flatMap(sl => askUnwrapOps(sl, "start"));
  if (!ops.length) return;
  const sl = P.adv.find(x => x && hasTok(x, "Present"));
  g.q.push({id: rid(), seat, card: {u: sl.c.u, id: sl.c.id}, kind: "presents", ops, i: 0});
}
function answerUnwrap(g, yes, k) {
  const pk = g.pick, e = g.q[0]; if (!pk || pk.kind !== "unwrap" || !e) return "There's no Present waiting to be unwrapped.";
  if (!yes && pk.why !== "start") return "This effect Unwraps a Present: choose which one.";
  k = k && (pk.ks || [pk.k]).includes(k) ? k : pk.k;
  g.pick = null; e.i++;
  const f = slotByU(g, pk.u);
  if (yes && f && f.sl.tok[k]) {
    // The Present's effect (and anything reacting to it) resolves right away, before the next question.
    const n = g.q.length; unwrap(g, f.s, f.sl, k); g.q.unshift(...g.q.splice(n));
  } else if (f) log(g, pk.owner, `Kept ${k} on ${CN(f.sl.c.id).name} wrapped.`);
  runQueue(g);
  return null;
}
function movedSlot(g, s, sl) { sl.moved = g.turn; fire(g, "move", {seat: s, u: sl.c.u}); }
function swapSlots(g, s, a, b) {
  const P = g.p[s], x = P.adv[a], y = P.adv[b]; P.adv[a] = y; P.adv[b] = x;
  if (x) movedSlot(g, s, x); if (y) movedSlot(g, s, y);
}

/* ================= Core actions ================= */
/* how: "contact" | "effect" | "event" (Retired by an Event's effect). Returns true if it left play. */
function retireSlot(g, seat, col, how) {
  const P = g.p[seat], sl = P.adv[col]; if (!sl) return false;
  const nm = CN(sl.c.id).name;
  if (how === "contact" && sl.prot) { log(g, seat, `${nm} won't Retire in Contact.`); return false; }
  for (const p of passivesOf(sl)) if (p.p === "prot" && (p.how === how || (p.how === "event" && how === "event")) && condOk(g, seat, sl, p)) { log(g, seat, `${nm} won't Retire ${how === "contact" ? "in Contact" : "by an Event's effect"}.`); return false; }
  for (const it of itemsOf(sl)) {
    const sv = parse(it.id).passive.find(p => p.p === "itemsave" && (how === "contact" || !p.contact));
    if (sv) {
      P.rest.push(it); dropItem(sl, it.u);
      log(g, seat, `${CN(it.id).name} went to the Retirement Area instead of ${nm}.`);
      fire(g, "itemrest", {seat, id: it.id});
      if (sv.ops && sv.ops.length) g.q.push({id: rid(), seat, card: {u: sl.c.u, id: sl.c.id}, kind: "trigger", ops: sv.ops.slice(), i: 0});
      return false;
    }
  }
  if (how === "contact") {
    const saver = P.adv.find(s2 => s2 && s2 !== sl && passivesOf(s2).some(p => p.p === "savehand"));
    if (saver) { P.adv[col] = null; P.rest.push(...itemsOf(sl)); P.hand.push(sl.c); log(g, seat, `${nm} returned to Hand instead of Retiring (${CN(saver.c.id).name}).`); return true; }
  }
  P.adv[col] = null;
  P.rest.push(...itemsOf(sl));
  P.rest.push(sl.c);
  // Remember its Presents for a moment, for [Farewell] effects that pass them on ("Deliver Present").
  const pres = Object.keys(sl.tok || {}).filter(isPresent); if (pres.length) { g.leftToks = g.leftToks || {}; g.leftToks[sl.c.u] = pres; }
  log(g, seat, `${nm} retired${how === "contact" ? " in Contact" : ""}.`);
  queue(g, seat, sl.c, "farewell");
  for (const it of itemsOf(sl)) { const gr = parse(it.id).grant; if (gr && gr.farewell.length) g.q.push({id: rid(), seat, card: {u: sl.c.u, id: sl.c.id}, kind: "farewell", ops: gr.farewell.slice(), i: 0}); }
  if (how === "contact") {
    for (const it of itemsOf(sl)) for (const t of parse(it.id).trig) if (t.ev === "retirecontact" && t.who === "adorned") pushTrig(g, seat, sl.c, t, {u: sl.c.u});
    fire(g, "retirecontact", {seat, id: sl.c.id, u: sl.c.u});
  }
  return true;
}
function payHarmony(g, seat, n) {
  const P = g.p[seat]; const avail = P.scenes.filter(s => !s.t);
  if (avail.length < n) return false;
  const order = avail.slice().sort((a, b) => (b.f ? 1 : 0) - (a.f ? 1 : 0));
  for (let i = 0; i < n; i++) order[i].t = true;
  return true;
}
/* "Only use when …": the card (an Event, or a Character's ability) can only be used while this holds.
   The card being used doesn't count itself (an Event is no longer in hand once played). */
function onlyCondOk(g, seat, p, selfU, slot) {
  const me = g.p[seat], riv = g.p[other(seat)];
  if (p.adorned) return itemsOf(slot).length > 0;
  if (p.empty) return me.adv.some(x => !x);
  if (p.cmp === "plan") return riv.plans.filter(Boolean).length > me.plans.filter(Boolean).length;
  if (p.cmp === "hand") return me.hand.filter(c => c.u !== selfU).length < riv.hand.length;
  if (p.cmp === "adv") return me.adv.filter(Boolean).length < riv.adv.filter(Boolean).length;
  if (p.all) return p.all.every(w => countIn(g, seat, "adv", w) > 0);
  const side = p.side === "rival" ? other(seat) : seat;
  const ex = side === seat && (p.other || p.zone === "hand" || p.zone === "adv") ? selfU : null;
  const n = p.zone === "hand" && side === seat ? me.hand.filter(c => c.u !== selfU && matches(g, seat, c, p.what)).length : countIn(g, side, p.zone, p.what, ex);
  return p.none ? n === 0 : n >= p.n;
}
function onlyUseOk(g, seat, card, slot) {
  return parse(card.id).passive.filter(x => x.p === "onlyuse").every(p => onlyCondOk(g, seat, p, card.u, slot));
}
const onlyText = id => { const m = txt(CN(id)).match(/Only use when[^.。]*/i); return m ? m[0] + "." : "its condition isn't met."; };
/* Why a card in hand can't be played right now (null if it can): shown by dimming it in the hand. */
function playBlock(g, seat, card) {
  const P = g.p[seat], c = CN(card.id), cost = costOf(g, seat, card);
  if (busy(g) && ["character", "item", "event"].includes(c.type)) return BUSY_MSG;
  if (!["character", "item", "event"].includes(c.type)) return null;
  if (cost > harmony(g, seat)) return `Not enough Harmony (costs ${cost}).`;
  if (c.type === "character" && !P.adv.some(x => !x)) return "Your Adventure Area is full.";
  if (c.type === "item") {
    const oa = parse(card.id).passive.find(x => x.p === "onlyadorn");
    if (!P.adv.some(sl => sl && (!oa || matches(g, seat, sl.c, oa.what, null)))) return oa ? `Can only adorn ${oa.what.kw.join(" or ")}, and you have none in your Adventure Area.` : "You need a Character to adorn.";
  }
  if (c.type === "event") { if (!onlyUseOk(g, seat, card)) return onlyText(card.id); return eventNeeds(g, seat, card); }
  return null;
}
/* An Event whose effect starts by choosing a target can't be played with no legal target
   (e.g. "Choose 1 「Unicorn」 in your Adventure Area" with no Unicorn there). "Up to" choices may pick nothing. */
function eventNeeds(g, seat, card) {
  const ops = parse(card.id).event || [];
  const op = ops.find(o => o.t === "pick" || o.t === "manual") || null;
  if (!op || op.t !== "pick" || op.upto || op.optional || op.paid) return null;
  if (ops.indexOf(op) > 0 && ops.slice(0, ops.indexOf(op)).some(o => !["flag", "tmptrig"].includes(o.t))) return null;
  const e = {seat, card: {u: card.u, id: card.id}};
  const cand = candidates(g, e, op).filter(r => !(r.z === "hand" && r.u === card.u));
  return cand.length ? null : `${CN(card.id).name} can't be played: there's no legal target (${op.label || "nothing to choose"}).`;
}
/* A Scene's [Explore] can't be used when it would do nothing: its first choice needs a legal target
   (with "choose one" effects, at least one of the options must have one). */
function firstPickOk(g, e, ops) {
  const op = (ops || []).find(o => ["pick", "choose", "manual"].includes(o.t));
  if (!op || op.t === "manual") return true;
  if (op.t === "choose") return op.options.some(o => firstPickOk(g, e, o.ops));
  return !!(op.upto || op.optional || op.paid) || candidates(g, e, op).length > 0;
}
function exploreNeeds(g, seat, card) {
  const ops = parse(card.id).explore || [];
  if (!ops.length) return `${CN(card.id).name} has no [Explore] effect.`;
  if (card.f) return `${CN(card.id).name} is face-down: its [Explore] has already been used.`;
  return firstPickOk(g, {seat, card: {u: card.u, id: card.id}}, ops) ? null
    : `${CN(card.id).name}'s [Explore] would do nothing: there's no legal target (${firstLabel(ops) || "nothing to choose"}).`;
}
function firstLabel(ops) {
  const op = (ops || []).find(o => o.t === "pick" || o.t === "choose");
  return !op ? "" : op.t === "pick" ? op.label : firstLabel(op.options[0].ops);
}
function useExplore(g, u) {
  const l = locate(g, u); if (!l || l.z !== "scenes") return "Pick one of your Scenes.";
  if (busy(g)) return BUSY_MSG;
  const why = exploreNeeds(g, l.s, l.card); if (why) return why;
  l.card.f = true; log(g, l.s, `Used [Explore] on ${CN(l.card.id).name}.`); queue(g, l.s, l.card, "explore");
  return null;
}
/* Play a card from hand. target = column for Characters/Items. Returns an error string or null. */
// Nothing else can be played while an ability or effect is still resolving (or another card is being paid for).
const BUSY_MSG = "Finish the effect that's resolving first.";
const busy = g => !!(g.pick || g.pay || (g.q && g.q.length));
function playCard(g, seat, u, target, prepaid) {
  if (busy(g)) return BUSY_MSG;
  const P = g.p[seat]; const L = locate(g, u);
  if (!L || L.s !== seat || L.z !== "hand") return "That card isn't in your hand.";
  const c = CN(L.card.id), cost = costOf(g, seat, L.card);
  if (c.type === "character") {
    if (target == null) target = P.adv.findIndex(x => !x);
    if (target < 0 || P.adv[target]) return "Choose an empty Adventure slot. All three are full, or that one is taken.";
  } else if (c.type === "item") {
    if (target == null || !P.adv[target]) return "Drop the Item on one of your Characters.";
    const oa = parse(L.card.id).passive.find(x => x.p === "onlyadorn");
    if (oa && !matches(g, seat, P.adv[target].c, oa.what, null)) return `${c.name} can only adorn ${oa.what.kw.join(" or ")}.`;
  } else if (c.type === "event") {
    if (!onlyUseOk(g, seat, L.card)) return `${c.name} can't be played now: ${onlyText(L.card.id)}`;
    const need = eventNeeds(g, seat, L.card); if (need) return need;
  } else return "Only Characters, Events and Items are played from hand.";
  if (!prepaid && cost > 0) {
    if (harmony(g, seat) < cost) return `Not enough Harmony: ${c.name} costs ${cost}, you have ${harmony(g, seat)} untapped Scenes.`;
    if (SET.autoPay) payHarmony(g, seat, cost);
    else { g.pay = {seat, need: cost, tapped: [], u, target}; return null; }
  }
  const di = discountFor(g, seat, L.card); if (di >= 0) P.disc.splice(di, 1);
  const d = detach(g, u);
  if (c.type === "character") { P.adv[target] = newSlot(d.card); log(g, seat, `Played ${c.name} (${cost} Harmony).`); queue(g, seat, d.card, "appear"); fire(g, "enter", {seat, u: d.card.u}); }
  else if (c.type === "item") {
    const sl = P.adv[target];
    addItem(sl, d.card); log(g, seat, `${c.name} adorned ${CN(sl.c.id).name} (${cost} Harmony).`); queue(g, seat, d.card, "appear"); fire(g, "adorn", {seat, u: sl.c.u});
  }
  else if (c.type === "event") {
    d.card.owner = seat; g.res = g.res || []; g.res.push(d.card);
    g.reveal = {id: d.card.id, seat, ts: Date.now()};
    log(g, seat, `Played ${c.name} (${cost} Harmony).`);
    if (!queue(g, seat, d.card, "event")) finishEntry(g, {kind: "event", card: d.card, seat});
    else if (target && typeof target === "object") g.q[g.q.length - 1].aim = target;  // dropped onto this card
    fire(g, "event", {seat, id: d.card.id});
  }
  return null;
}
/* The ops an activated ability runs: the Character's own, else one its Item grants, else a [Tap] ability it gained. */
function abilOps(g, sl, kind) {
  const own = parse(sl.c.id)[kind]; if (own && own.length) return own;
  for (const it of itemsOf(sl)) { const gr = parse(it.id).grant; if (gr && gr[kind] && gr[kind].length) return gr[kind]; }
  if (kind === "tap" && sl.gtap && sl.gtap.turn === g.turn) return sl.gtap.ops;
  return [];
}
/* Why this ability can't be used right now, or null when every requirement is met: its own turn, every part of its cost
   ([Tap], removing the Treat, discarding), its "Only use when…" condition, and something for it to act on (a target to
   choose, a Present to unwrap, an empty slot to move to). The Ability buttons only show when this is null. */
function abilBlock(g, seat, col, kind) {
  const sl = g.p[seat] && g.p[seat].adv[col]; if (!sl) return "No Character there.";
  const ops = abilOps(g, sl, kind); if (!ops.length) return "It has no ability like that.";
  // Activated abilities are all [Adventure] abilities, and those are used only in their owner's own turn.
  if (g.active !== seat) return "[Adventure] abilities can only be used during your own turn.";
  if (g.winner != null || g.pick || g.pay || g.q.length) return "Finish the current step first.";
  const ou = parse(sl.c.id).passive.find(p => p.p === "onlyuse" && !onlyCondOk(g, seat, p, sl.c.u, sl));
  if (ou && ou.adorned) return "This ability can only be used while the Character is Adorned with an Item.";
  if (ou && ou.empty) return "This ability needs an empty slot in your Adventure Area.";
  if (ou) return `${CN(sl.c.id).name}'s ability can't be used now: ${onlyText(sl.c.id)}`;
  if (kind === "tap" && sl.tapped) return "That Character is already tapped.";
  if ((kind === "act" || ops.some(o => o.t === "removetreat")) && !(sl.tok && sl.tok.Treat)) return `${CN(sl.c.id).name} needs a Treat on it to use that ability.`;
  const disc = ops.find(o => o.t === "pick" && o.zone === "hand" && o.acts.some(a => a.a === "discard") && o.must);
  const need = disc ? disc.n : kind === "dact" ? 1 : 0;
  if (g.p[seat].hand.length < need) return `You need ${need} card${need === 1 ? "" : "s"} in hand to discard for that ability.`;
  if (ops.some(o => o.t === "unwrapone" && o.ref === "self") && !hasTok(sl, "Present")) return `${CN(sl.c.id).name} has no Present to unwrap.`;
  if (ops.some(o => o.t === "selfmove") && !g.p[seat].adv.some(x => !x)) return "There's no empty slot in your Adventure Area to move to.";
  if (ops.some(o => o.t === "planrest") && !g.p[seat].plans.some(Boolean)) return "You have no Plan to move to the Retirement Area.";
  // The effect itself: if it starts by choosing a target and there's none, there's nothing to use it on.
  // The effect itself: when every part of it is choosing a target and there's none at all, there's nothing to use it on.
  const effs = ops.filter(o => o !== disc && !["removetreat", "planrest"].includes(o.t)), src = {seat, card: {u: sl.c.u, id: sl.c.id}};
  if (effs.length && effs.every(o => o.t === "pick" && !candidates(g, src, o).length)) return `There's no valid target: ${effs[0].label || "nothing to choose"}.`;
  return null;
}
function tapAbility(g, seat, col, kind) {
  const why = abilBlock(g, seat, col, kind); if (why) return why;
  const sl = g.p[seat].adv[col];
  if (kind === "tap") sl.tapped = true;
  log(g, seat, `${CN(sl.c.id).name} used its ${kind === "tap" ? "[Tap]" : kind === "dact" ? "[Discard]" : "[Remove the Treat]"} ability.`);
  if (!queue(g, seat, sl.c, kind)) {
    const gr = itemsOf(sl).map(it => parse(it.id).grant).find(x => x && x[kind].length);
    if (gr) g.q.push({id: rid(), seat, card: {u: sl.c.u, id: sl.c.id}, kind, ops: gr[kind].slice(), i: 0});
    else if (kind === "tap" && sl.gtap && sl.gtap.turn === g.turn) g.q.push({id: rid(), seat, card: {u: sl.c.u, id: sl.c.id}, kind, ops: sl.gtap.ops.slice(), i: 0});
  }
  return null;
}
function beginTurn(g, seat) {
  g.active = seat; g.turn++; g.phase = "start"; g.ex = null;
  const P = g.p[seat];
  P.adv.forEach(s => { if (s) s.tapped = false; });
  P.scenes.forEach(s => { s.t = false; });
  log(g, seat, `— Turn ${g.turn}: ${P.name} —`);
  if (g.turn !== 1) { draw(g, seat, 1); if (g.winner != null) return; }
  addScene(g, seat, false);
  g.phase = "main";
  presentsAtStart(g, seat);
}
function endTurn(g) {
  const P = g.p[g.active];
  if (P.hand.length > 10) { g.phase = "discard"; log(g, g.active, `Discard down to 10 cards.`); return; }
  if (g.endFired !== g.turn) { g.endFired = g.turn; fire(g, "endturn", {seat: g.active}); if (g.q.length) runQueue(g); }
  for (const pl of g.p) { pl.adv.forEach(s => { if (s) { s.mod = 0; s.cmod = 0; s.prot = false; } }); pl.disc = []; pl.tmp = []; pl.nopre = false; }
  g.phase = "end";
  const next = g.goldfish ? g.active : other(g.active);
  if (g.goldfish) g.turn++;
  beginTurn(g, next);
}
/* Exchange: columns are checked from the first player's left. The second player's matching column is mirrored. */
const colFor = (g, seat, i) => seat === g.first ? i : 2 - i;
function startExchange(g) {
  if (g.turn <= 2) { log(g, g.active, `No Contact Phase on each player's first turn.`); endTurn(g); return; }
  g.phase = "exchange"; g.ex = {i: 0, cur: null}; seekColumn(g);
}
function seekColumn(g) {
  while (g.ex && g.ex.i < 3) {
    const a = g.active, o = other(a), ca = colFor(g, a, g.ex.i), co = colFor(g, o, g.ex.i);
    const A = g.p[a].adv[ca], O = g.p[o].adv[co];
    if (A && O) { g.ex.cur = {i: g.ex.i, kind: "contact"}; g.ex.boost = {stage: "active", flips: [0, 0]}; return; }
    if (A && !O) { g.ex.cur = {i: g.ex.i, kind: "solo"}; return; }
    g.ex.i++;
  }
  g.ex = {i: 3, cur: null, done: true};
  log(g, g.active, `Contact Phase finished.`);
  // Nothing happens in the End Phase but pressing End turn, so end the turn straight away (it still stops to discard
  // down to 10, and for any end-of-turn effects that need a choice).
  if (g.winner == null) endTurn(g); else g.phase = "endready";
}
function resolveContact(g) {
  const a = g.active, o = other(a), i = g.ex.cur.i, ca = colFor(g, a, i), co = colFor(g, o, i);
  const A = g.p[a].adv[ca], O = g.p[o].adv[co]; if (!A || !O) { nextColumn(g); return; }
  const ia = inspOf(g, a, A), io = inspOf(g, o, O);
  log(g, a, `Contact: ${CN(A.c.id).name} (${ia}) vs ${CN(O.c.id).name} (${io}).`);
  const loseA = ia <= io, loseO = io <= ia;
  g.clash = {ts: Date.now(), col: i, a: {s: a, id: A.c.id, v: ia, lose: loseA}, o: {s: o, id: O.c.id, v: io, lose: loseO}};
  A.cmod = 0; O.cmod = 0; g.ex.boost = null;
  if (loseA) retireSlot(g, a, ca, "contact");
  if (loseO) retireSlot(g, o, co, "contact");
  g.ex.after = true;
}
/* Inspo Boost, in priority order: the turn player flips first, then the rival; once the rival starts the turn player
   can't add more. Boosts last until the end of this Contact. */
const boostSeat = g => g.ex && g.ex.cur && g.ex.cur.kind === "contact" && !g.ex.after && g.ex.boost ? (g.ex.boost.stage === "active" ? g.active : g.ex.boost.stage === "rival" ? other(g.active) : null) : null;
/* A face-up Scene can only be flipped for Inspo Boost if its boost works on your Character in this Contact
   (e.g. a 「Rarity」 Scene can't be flipped for Applejack), it isn't blocked this turn, and a Treat boost has room. */
function boostFits(g, seat, sc) {
  if (!sc || sc.f || sc.nb === g.turn || !g.ex || !g.ex.cur) return false;
  const ops = parse(sc.id).boost; if (!ops.length) return false;
  const sl = g.p[seat].adv[colFor(g, seat, g.ex.cur.i)]; if (!sl) return false;
  return ops.some(op => op.t === "boost" ? matches(g, seat, sl.c, op.what, sl)
    : op.t === "boosttok" ? matches(g, seat, sl.c, op.what, sl) && !(op.k === "Treat" && sl.tok && sl.tok.Treat) : true);
}
const boostable = (g, seat) => g.p[seat].scenes.some(s => boostFits(g, seat, s));
function flipBoost(g, seat, u) {
  if (boostSeat(g) !== seat) return g.ex && g.ex.boost && g.ex.boost.stage === "rival" && seat === g.active ? "Your rival is boosting now; you can't add more." : "Wait for your turn to boost.";
  const sc = g.p[seat].scenes.find(x => x.u === u); if (!sc || sc.f) return "Pick a face-up Scene.";
  if (!boostFits(g, seat, sc)) {
    const sl = g.p[seat].adv[colFor(g, seat, g.ex.cur.i)];
    return !parse(sc.id).boost.length ? `${CN(sc.id).name} has no Inspo Boost.` : sc.nb === g.turn ? `${CN(sc.id).name}'s Inspo Boost can't be used this turn.`
      : `${CN(sc.id).name}'s Inspo Boost can't boost ${sl ? CN(sl.c.id).name : "that Character"}.`;
  }
  const b = g.ex.boost;
  if (b.undoSeat !== seat) { b.undo = []; b.undoSeat = seat; }
  b.undo.push(boostSnap(g, sc.id));
  sc.f = true; b.flips[seat]++;
  log(g, seat, `${g.p[seat].name} flipped ${CN(sc.id).name} for an Inspo Boost.`);
  queue(g, seat, sc, "boost");
  return null;
}
/* Undo an Inspo Boost: until a player hands over ("Done boosting" / "Resolve Contact"), they can take back their flips
   one at a time. Each flip saves the game as it was just before (without the log or older saves, to keep it small), so
   anything the boost set off (Treats, triggered effects) is undone too. A boost that drew, revealed or moved hidden
   cards can't be undone, so nobody can peek and take it back. */
function boostSnap(g, id) {
  const b = g.ex.boost, keep = b.undo, lg = g.log;
  b.undo = []; g.log = [];
  const snap = JSON.stringify(g);
  b.undo = keep; g.log = lg;
  return {id, snap};
}
function hiddenKey(g) { return JSON.stringify([g.p.map(P => [P.main.length, P.hand.length, (P.sdeck || []).length]), g.reveal && g.reveal.ts]); }
function canUndoBoost(g, seat) {
  const b = g.ex && g.ex.boost;
  return !!(b && boostSeat(g) === seat && b.undoSeat === seat && b.undo && b.undo.length && !g.pick && !g.q.length && !g.pay);
}
function undoBoost(g, seat) {
  if (!canUndoBoost(g, seat)) return "There's no boost to undo.";
  const b = g.ex.boost, last = b.undo[b.undo.length - 1], before = JSON.parse(last.snap);
  if (hiddenKey(before) !== hiddenKey(g)) return `${CN(last.id).name}'s boost drew or revealed cards, so it can't be undone.`;
  const stack = b.undo.slice(0, -1), lg = g.log;
  for (const k of Object.keys(g)) delete g[k];
  Object.assign(g, before);
  g.log = lg; g.ex.boost.undo = stack; g.ex.boost.undoSeat = seat;
  log(g, seat, `${g.p[seat].name} took back the Inspo Boost from ${CN(last.id).name}.`);
  return null;
}
/* "Done boosting": hand over to the rival, or resolve the Contact once both are done. */
function boostDone(g) {
  const b = g.ex && g.ex.boost; if (!b) return;
  b.undo = []; b.undoSeat = null;  // once handed over, boosts can't be taken back
  if (b.stage === "active" && boostable(g, other(g.active)) && !g.p[other(g.active)].empty) { b.stage = "rival"; return; }
  b.stage = "done"; resolveContact(g);
}
function nextColumn(g) { if (!g.ex) return; g.ex.i++; g.ex.cur = null; g.ex.after = false; seekColumn(g); }
function canAdvance(g, seat) { const P = g.p[seat], opp = g.p[other(seat)]; return P.stage < 4 && !opp.plans[P.stage]; }
function lowestPlan(g, seat) { return g.p[seat].plans.findIndex(x => x); }
function advanceStory(g, seat) {
  const P = g.p[seat]; if (!canAdvance(g, seat)) return "Your rival has a Plan on that Stage.";
  P.stage++;
  const sid = P.story[P.stage - 1];
  log(g, seat, `${P.name} advanced to Stage ${STAGES[P.stage - 1]}${sid && CN(sid).sub ? ": " + CN(sid).sub.trim() : ""}.`);
  if (sid) queue(g, seat, {u: "story-" + seat + "-" + P.stage, id: sid}, "story");
  if (P.stage >= 4) { runQueue(g); setWinner(g, seat, "reached Story Stage IV"); }
  return null;
}
function disruptPlan(g, seat, at, viaEffect) {
  const o = other(seat), i = at != null ? at : lowestPlan(g, o); if (i < 0 || !g.p[o].plans[i]) return "Your rival has no Plans left.";
  const P = g.p[o], card = P.plans[i]; P.plans[i] = null;
  const hasPre = /\[Pre-plan\]/i.test(txt(CN(card.id))), pre = hasPre && !g.p[seat].nopre && !viaEffect;
  // The Plan is revealed to both players either way.
  g.reveal = {id: card.id, seat: o, ts: Date.now(), kind: viaEffect ? "removed" : pre ? "pre" : hasPre ? "preblocked" : "plan", stage: i};
  if (viaEffect) { P.rest.push(card); log(g, seat, `Removed ${P.name}'s Stage ${STAGES[i]} Plan: ${CN(card.id).name} went to the Retirement Area.`); }
  else if (pre) {
    card.owner = o; g.res = g.res || []; g.res.push(card);
    log(g, seat, `Intervened ${P.name}'s Stage ${STAGES[i]} Plan: ${CN(card.id).name} [Pre-plan] resolves.`);
    if (!queue(g, o, card, "preplan")) finishEntry(g, {kind: "preplan", card, seat: o});
    fire(g, "preplan", {seat: o, id: card.id});
  } else if (hasPre) {
    // A Pre-plan card taken as a Plan always goes to the Retirement Area, even when its effect can't activate.
    P.rest.push(card); log(g, seat, `Intervened ${P.name}'s Stage ${STAGES[i]} Plan: ${CN(card.id).name}'s [Pre-plan] was blocked, and it went to the Retirement Area.`);
  } else { P.hand.push(card); log(g, seat, `Intervened ${P.name}'s Stage ${STAGES[i]} Plan: ${CN(card.id).name} was revealed and returned to their hand.`); }
  fire(g, "planremoved", {seat: o, id: card.id});
  return null;
}
function setupGame(decks, names, opts) {
  const g = {v: 1, id: rid(), turn: 0, first: opts.first, active: opts.first, phase: "mulligan", p: [], q: [], pick: null, pay: null, ex: null,
    log: [], winner: null, goldfish: !!opts.goldfish, res: [], reveal: null, created: Date.now()};
  g.p[0] = deckToPlayer(names[0], decks[0], opts.sleeves ? opts.sleeves[0] : SET.sleeve);
  g.p[1] = decks[1] ? deckToPlayer(names[1], decks[1], opts.sleeves ? opts.sleeves[1] : "teal") : emptyPlayer();
  for (let s = 0; s < 2; s++) if (!g.p[s].empty) draw(g, s, 5);
  if (opts.match) { g.match = opts.match; log(g, g.first, `Best of ${g.match.bo}: game ${g.match.game}. Score ${g.p[0].name} ${g.match.wins[0]}–${g.match.wins[1]} ${g.p[1].name}.`); }
  g.decideMode = opts.decide || null;
  if (opts.decide && !g.goldfish) {
    // Decide who goes first with a coin toss (Player 2 calls it) or rock-paper-scissors (both pick in secret).
    g.phase = "decide"; g.decide = {mode: opts.decide, caller: 1, call: null, flip: null, picks: [null, null], ts: 0, done: false};
    log(g, 0, opts.decide === "coin" ? `Coin toss for who goes first: ${g.p[1].name} calls it.` : "Rock-paper-scissors for who goes first.");
    return g;
  }
  log(g, g.first, `${g.p[g.first].name} goes first${g.match && g.match.game > 1 ? " (lost the last game)" : ""}. Both players drew 5.`);
  return g;
}
const RPS_BEATS = {rock: "scissors", paper: "rock", scissors: "paper"};
const DECIDE_MS = 3600;  // how long the coin / rock-paper-scissors reveal plays
const decideAnim = g => !!(g && g.decide && g.decide.ts && Date.now() - g.decide.ts < DECIDE_MS);
/* Whose input the decision is waiting on (hot-seat turns the board to them). */
function decideSeat(g) { const d = g.decide; if (!d || g.phase !== "decide") return null; return d.mode === "coin" ? d.caller : d.picks[0] ? 1 : 0; }
function decideAct(g, seat, v) {
  const d = g.decide; if (!d || g.phase !== "decide") return "That's already decided.";
  if (d.mode === "coin") {
    if (seat !== d.caller) return `${g.p[d.caller].name} calls the coin toss.`;
    if (v !== "heads" && v !== "tails") return null;
    d.call = v; d.flip = Math.random() < .5 ? "heads" : "tails"; d.ts = Date.now();
    return finishDecide(g, d.call === d.flip ? d.caller : other(d.caller), `${g.p[d.caller].name} called ${v}; the coin landed ${d.flip}.`);
  }
  if (!RPS_BEATS[v]) return null;
  if (d.picks[seat]) return "You already picked. Waiting for your rival.";
  d.picks[seat] = v;
  if (!d.picks[0] || !d.picks[1]) return null;
  const [a, b] = d.picks; d.last = [a, b]; d.ts = Date.now();
  if (a === b) { d.picks = [null, null]; d.tie = true; log(g, 0, `Rock-paper-scissors: both picked ${a}. Go again!`); return null; }
  d.tie = false;
  return finishDecide(g, RPS_BEATS[a] === b ? 0 : 1, `Rock-paper-scissors: ${g.p[0].name} ${a}, ${g.p[1].name} ${b}.`);
}
function finishDecide(g, w, msg) {
  g.decide.done = true; g.decide.winner = w;
  g.first = w; g.active = w; g.phase = "mulligan";
  log(g, w, `${msg} ${g.p[w].name} goes first.`);
  return null;
}
/* Options for the next game: in a best of three the loser of the last game goes first; otherwise decide again. */
function nextGameOpts(g) {
  const m = g.match;
  const mode = g.decideMode || (m && m.decide) || null;
  if (m && g.winner != null && Math.max(...m.wins) < Math.ceil(m.bo / 2)) return {first: other(g.winner), match: {bo: m.bo, wins: m.wins.slice(), game: m.game + 1, decide: mode}, decide: null};
  return {first: Math.random() < .5 ? 0 : 1, decide: mode, match: m ? {bo: m.bo, wins: [0, 0], game: 1, decide: mode} : null};
}
function mulligan(g, seat, redo) {
  const P = g.p[seat];
  if (redo) { P.main.unshift(...P.hand); P.hand = []; draw(g, seat, 5); log(g, seat, `${P.name} took a mulligan.`); }
  else log(g, seat, `${P.name} kept their hand.`);
  P.mull = !!redo;
  if (g.p.every(pl => pl.mull != null)) finishSetup(g);
}
function finishSetup(g) {
  g.p.forEach((P, s) => {
    if (P.empty) return;
    for (let i = 0; i < 4; i++) P.plans[i] = P.main.length ? P.main.pop() : null;
    addScene(g, s, s === g.first);
  });
  log(g, g.first, `Plans placed on Stages I–IV. Starting Scenes added.`);
  g.turn = 0; beginTurn(g, g.first);
}

/* ================= Commit / network ================= */
async function net(method, path, body) {
  if (H.S.cloud && path === "/prefs") { try { return {status: 200, json: await H.api(method, path, body)}; } catch (e) { return {status: e.status || 500, json: {error: e.message}}; } }
  const base = H.apiBase ? H.apiBase() : "";
  const r = await fetch(base + "api" + path, {method, credentials: base ? "omit" : "same-origin", headers: Object.assign(body ? {"Content-Type": "application/json"} : {}, H.authHeaders ? H.authHeaders() : {}), body: body ? JSON.stringify(body) : undefined});
  let j = {}; try { j = await r.json(); } catch {}
  return {status: r.status, json: j};
}
function settle(g) {
  runQueue(g);
  if (g.phase === "exchange" && g.ex && !g.q.length && !g.pick && g.winner == null) {
    if (g.ex.after) nextColumn(g);
  }
}
async function commit(fn) {
  if (!G) return;
  if (NET && NET.p2p) return p2pCommit(fn);
  if (!NET) {
    HIST.push(JSON.stringify(G)); if (HIST.length > 60) HIST.shift();
    const err = fn(G); if (typeof err === "string") { HIST.pop(); toast(err); return; }
    settle(G); afterChange(); return;
  }
  for (let attempt = 0; attempt < 5; attempt++) {
    const draft = JSON.parse(JSON.stringify(G));
    const err = fn(draft); if (typeof err === "string") { toast(err); return; }
    settle(draft);
    const r = await net("PUT", "/rooms/" + NET.code, {token: NET.token, base: NET.version, state: draft});
    if (r.status === 200) { G = draft; NET.version = r.json.version; afterChange(); return; }
    if (r.status === 409 && r.json) { G = r.json.state; NET.version = r.json.version; continue; }
    toast(r.json.error || "Couldn't reach the server."); return;
  }
  toast("The game was busy; try that again.");
}
function afterChange() {
  render();
}
async function poll() {
  const my = NET;
  while (NET === my && my.alive) {
    try {
      const r = await net("GET", `/rooms/${my.code}?since=${my.version}&token=${encodeURIComponent(my.token)}`);
      if (NET !== my) return;
      if (r.status === 200) {
        my.seats = r.json.seats;
        if (r.json.version > my.version || (!G && r.json.state)) { my.version = r.json.version; if (r.json.state) { G = r.json.state; } render(); }
        else if (!G) render();
        if (!G && !r.json.state && my.auto && my.seat === 0 && my.seats && my.seats[1]) startNetGame();
      } else if (r.status === 404 || r.status === 403) { toast(r.json.error || "The room closed."); leave(); return; }
      else await sleep(1500);
    } catch { await sleep(2000); }
  }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
function leave() {
  if (NET) { NET.alive = false; p2pClose(NET); }
  if (TUT) { SET.autoPay = TUT.pay; TUT = null; }
  NET = null; G = null; SEL = null; HIST = []; LOBBY.view = "home"; render();
}

/* ================= Peer-to-peer online rooms (no server needed) =================
   Works from the website and the apps between players anywhere. The host's device keeps the official game state, the
   way the server does for server rooms: the guest sends each move as a proposed new state plus the version it was based
   on, and the host accepts it if nothing changed meanwhile, otherwise it sends back the current state and the guest
   retries. PeerJS's free public broker introduces the two devices; the game data then goes device to device over WebRTC,
   through PeerJS's relay servers when a direct link isn't possible. */
const P2P_PREFIX = "mlptcg-room-";
// The website, the PC app and the phone apps all play each other through the same rooms. Both sides run the game
// rules, so they must be the same version: raise this when a change alters the game state or rules.
const P2P_PROTO = 2;
const P2P_OLD = "isn't up to date. On the website, reload the page; in the phone app, close it and open it again (it updates itself); on a PC, close and reopen MLPTCG.";
const CODE_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
let PEER_LIB = null;
function loadPeer() {
  const have = () => window.Peer || (window.peerjs && window.peerjs.Peer);
  if (have()) return Promise.resolve(have());
  return PEER_LIB || (PEER_LIB = new Promise((res, rej) => {
    const sc = document.createElement("script"); sc.src = "vendor/peerjs.min.js";
    sc.onload = () => have() ? res(have()) : rej(new Error("Online play didn't load."));
    sc.onerror = () => { PEER_LIB = null; rej(new Error("Online play didn't load. Check your internet connection.")); };
    document.head.appendChild(sc);
  }));
}
function peerErr(e) {
  const t = e && e.type;
  if (t === "peer-unavailable") return "No open room with that code. Check the code, and that your friend still has the room open.";
  if (t === "unavailable-id") return "That room code is taken.";
  if (t === "network" || t === "server-error" || t === "socket-error" || t === "socket-closed") return "Couldn't reach the online play service. Check your internet connection.";
  if (t === "browser-incompatible") return "This browser can't do online play. Try an up-to-date Chrome, Edge, Firefox or Safari.";
  return (e && e.message) || "Connection problem.";
}
async function newPeer(Peer, id) {
  // Relay (TURN) servers let players on mobile data or strict networks connect; cloud.js fetches short-lived ones.
  const iceServers = window.MLPCloud ? await MLPCloud.iceServers() : null;
  const opts = iceServers ? {debug: 0, config: {iceServers}} : {debug: 0};
  return new Promise((res, rej) => {
    const pr = id ? new Peer(id, opts) : new Peer(opts);
    const t = setTimeout(() => { pr.destroy(); rej(new Error("The online play service didn't answer. Try again.")); }, 15000);
    pr.on("open", () => { clearTimeout(t); res(pr); });
    pr.on("error", e => { clearTimeout(t); rej(Object.assign(new Error(peerErr(e)), {type: e && e.type})); });
  });
}
const pubSeats = my => my.seats.map(x => x && {name: x.name, deck: {name: (x.deck || {}).name}});
const okState = st => st && typeof st === "object" && Array.isArray(st.p) && st.p.length === 2 && Array.isArray(st.log);
async function p2pHost(name, deck) {
  const Peer = await loadPeer();
  let peer = null, code = "";
  for (let i = 0; i < 4 && !peer; i++) {
    code = Array.from({length: 5}, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join("");
    try { peer = await newPeer(Peer, P2P_PREFIX + code); } catch (e) { if (e.type !== "unavailable-id" || i === 3) throw e; }
  }
  stopLobbyPoll();
  const my = NET = {code, seat: 0, version: 0, alive: true, p2p: {peer, conn: null}, seats: [{name, deck}, null]};
  peer.on("connection", conn => {
    if (NET !== my) { conn.close(); return; }
    conn.on("data", m => hostMsg(my, conn, m));
    conn.on("close", () => { if (NET === my && my.p2p.conn === conn) { my.p2p.conn = null; toast(`${(my.seats[1] || {}).name || "Your opponent"} disconnected. They can rejoin with code ${my.code}.`); render(); } });
  });
  peer.on("disconnected", () => { if (NET === my && my.alive) try { peer.reconnect(); } catch {} });
  peer.on("error", e => { if (NET === my && e.type !== "peer-unavailable") toast(peerErr(e)); });
  LOBBY.view = "wait"; render();
}
function hostMsg(my, conn, m) {
  if (NET !== my || !m || typeof m !== "object") return;
  if (m.t === "hello") {
    const s1 = my.seats[1], cur = my.p2p.conn;
    if (m.proto !== P2P_PROTO) {
      const why = (m.proto || 0) < P2P_PROTO ? "Your MLPTCG " + P2P_OLD : "The host's MLPTCG " + P2P_OLD;
      conn.send({t: "bye", why}); setTimeout(() => conn.close(), 400);
      toast(`${String(m.name || "A player").slice(0, 24)} tried to join with a different version of MLPTCG. ${(m.proto || 0) < P2P_PROTO ? "They need to update." : "Yours needs updating: reload or reopen MLPTCG."}`);
      return;
    }
    if (s1 ? s1.token !== m.token : false) { conn.send({t: "bye", why: "That room already has two players."}); setTimeout(() => conn.close(), 400); return; }
    if (!s1) { const err = deckCheck(m.deck); if (err) { conn.send({t: "bye", why: "Your deck can't be used: " + err}); setTimeout(() => conn.close(), 400); return; } }
    if (cur && cur !== conn) try { cur.close(); } catch {}
    my.p2p.conn = conn;
    my.seats[1] = s1 || {name: String(m.name || "Guest").slice(0, 24), deck: m.deck, token: String(m.token || "")};
    conn.send({t: "state", proto: P2P_PROTO, seats: pubSeats(my), version: my.version, state: G});
    if (s1) toast(`${s1.name} reconnected.`);
    render(); return;
  }
  if (conn !== my.p2p.conn) return;
  if (m.t === "propose") {
    if (G && m.base === my.version && okState(m.state)) { my.version++; G = m.state; conn.send({t: "ok", id: m.id, version: my.version}); afterChange(); }
    else conn.send({t: "reject", id: m.id, version: my.version, state: G});
  }
}
function p2pBroadcast() {
  const my = NET; if (!my || !my.p2p || my.seat !== 0) return;
  const c = my.p2p.conn; if (c && c.open) c.send({t: "state", proto: P2P_PROTO, seats: pubSeats(my), version: my.version, state: G});
}
async function p2pJoin(code, name, deck) {
  const Peer = await loadPeer();
  const peer = await newPeer(Peer);
  const tk = "hdl-p2p-" + code, token = lsGet(tk, null) || rid() + rid(); lsSet(tk, token);
  stopLobbyPoll();
  const my = NET = {code, seat: 1, version: -1, alive: true, p2p: {peer, conn: null, pend: {}, hello: {name, deck, token, proto: P2P_PROTO}}, seats: null};
  try { await p2pConnect(my); } catch (e) { peer.destroy(); if (NET === my) NET = null; throw e; }
  LOBBY.view = "wait"; render();
}
function p2pConnect(my) {
  return new Promise((res, rej) => {
    let done = false;
    const fail = msg => { if (done) return; done = true; clearTimeout(t); rej(new Error(msg)); };
    const conn = my.p2p.peer.connect(P2P_PREFIX + my.code, {reliable: true});
    const t = setTimeout(() => fail("Couldn't connect to that room. Check the code, and that your friend still has it open."), 20000);
    const onErr = e => fail(peerErr(e));
    my.p2p.peer.once("error", onErr);
    conn.on("open", () => { if (done) return; done = true; clearTimeout(t); my.p2p.peer.off("error", onErr); my.p2p.conn = conn; my.lost = false; conn.send(Object.assign({t: "hello"}, my.p2p.hello)); res(); });
    conn.on("data", m => guestMsg(my, conn, m));
    conn.on("close", () => { if (NET === my && my.p2p.conn === conn) { my.p2p.conn = null; my.lost = true; render(); toast("Lost the connection to the host. Press Reconnect to try again."); } });
  });
}
function guestMsg(my, conn, m) {
  if (NET !== my || !m || typeof m !== "object" || conn !== my.p2p.conn) return;
  if (m.t === "state") {
    if (m.proto !== P2P_PROTO) { toast("The host's MLPTCG " + P2P_OLD + " Ask them to update, then join again."); leave(); return; }
    if (m.seats) my.seats = m.seats;
    if (okState(m.state) && m.version >= my.version) { my.version = m.version; G = m.state; }
    else if (!m.state) { my.version = m.version; G = null; }
    afterChange(); return;
  }
  if (m.t === "ok" || m.t === "reject") { const f = my.p2p.pend[m.id]; if (f) { delete my.p2p.pend[m.id]; f(m); } return; }
  if (m.t === "bye") { toast(m.why || "The host closed the room."); leave(); }
}
async function p2pReconnect() {
  const my = NET; if (!my || !my.p2p || my.seat !== 1 || my.p2p.conn) return;
  try { if (my.p2p.peer.disconnected) my.p2p.peer.reconnect(); await p2pConnect(my); toast("Reconnected"); } catch (e) { toast(e.message); }
}
async function p2pCommit(fn) {
  const my = NET;
  if (my.seat === 0) {
    const draft = JSON.parse(JSON.stringify(G));
    const err = fn(draft); if (typeof err === "string") { toast(err); return; }
    settle(draft); my.version++; G = draft; p2pBroadcast(); afterChange(); return;
  }
  for (let attempt = 0; attempt < 5; attempt++) {
    const c = my.p2p.conn; if (!c || !c.open) { toast("Not connected to the host. Press Reconnect."); return; }
    const draft = JSON.parse(JSON.stringify(G));
    const err = fn(draft); if (typeof err === "string") { toast(err); return; }
    settle(draft);
    const id = rid();
    const r = await new Promise(res => { my.p2p.pend[id] = res; c.send({t: "propose", id, base: my.version, state: draft}); setTimeout(() => { if (my.p2p.pend[id]) { delete my.p2p.pend[id]; res(null); } }, 10000); });
    if (NET !== my) return;
    if (!r) { toast("The host didn't answer. Try that again."); return; }
    if (r.t === "ok") { G = draft; my.version = r.version; afterChange(); return; }
    if (okState(r.state)) { G = r.state; my.version = r.version; }
  }
  toast("The game was busy; try that again.");
}
function p2pClose(my) {
  if (!my || !my.p2p) return;
  const c = my.p2p.conn;
  try { if (c && c.open && my.seat === 0) c.send({t: "bye", why: `${(my.seats[0] || {}).name || "The host"} closed the room.`}); } catch {}
  setTimeout(() => { try { my.p2p.peer.destroy(); } catch {} }, 300);
}
window.addEventListener("beforeunload", e => { if (NET && NET.p2p && NET.seat === 0 && G && G.winner == null) { e.preventDefault(); e.returnValue = ""; } });

/* ================= Rendering ================= */
const root = () => $("#sim-root");
function cardHtml(card, owner, opts) {
  opts = opts || {};
  const face = opts.face !== false;
  const cls = ["sc", opts.cls || "", opts.tap ? "tap" : "", SEL && card && SEL === card.u ? "sel" : "", opts.pick ? "pickable" : ""].join(" ");
  const drag = opts.drag && canAct(owner) ? ' data-drag="1"' : "";
  if (!face) return `<div class="${cls} back" data-u="${esc(card ? card.u : "")}" data-owner="${owner}" style="${sleeveCss(owner)}"${drag}${opts.ref ? ` data-ref="${esc(opts.ref)}"` : ""}>${sleeveMark(owner)}</div>`;
  return `<div class="${cls}" data-u="${esc(card.u)}" data-id="${esc(card.id)}" data-owner="${owner}"${drag}${opts.ref ? ` data-ref="${esc(opts.ref)}"` : ""}${opts.title ? ` title="${esc(opts.title)}"` : ""}>${art(card.id)}</div>`;
}
/* A landscape card (Story): the full image, falling back to the sprite when offline. */
function landHtml(id, u, owner) {
  const c = CN(id);
  const pic = c.img ? `<img src="${esc(c.img)}" alt="${esc(c.name)}" loading="lazy" draggable="false" onerror="this.replaceWith(Object.assign(document.createElement('div'),{className:'art',style:this.dataset.s}))" data-s="${esc(H.artStyle(key(id)) || "")}">` : art(id);
  return `<div class="sc land" data-u="${esc(u)}" data-id="${esc(id)}" data-owner="${owner}">${pic}</div>`;
}
const isLand = id => CN(id).type === "story";
/* The full card picture (readable), falling back to the sprite when it can't load. */
function bigArt(id) {
  const c = CN(id);
  return c.img ? `<img src="${esc(c.img)}" alt="${esc(c.name)}" loading="lazy" draggable="false" onerror="this.replaceWith(Object.assign(document.createElement('div'),{className:'art',style:this.dataset.s}))" data-s="${esc(H.artStyle(key(id)) || "")}">` : art(id);
}
const pickSet = () => new Set(G && G.pick && G.pick.kind === "pick" ? G.pick.cand.map(refKey) : []);
const chosenSet = () => new Set(G && G.pick && G.pick.kind === "pick" ? G.pick.chosen.map(refKey) : []);
function slotHtml(seat, col) {
  const g = G, P = g.p[seat], sl = P.adv[col];
  const ord = (seat === g.first ? col : 2 - col) + 1;
  const cur = g.ex && g.ex.cur && colFor(g, seat, g.ex.cur.i) === col;
  const pk = pickSet(), ch = chosenSet(), rk = `adv:${seat}:${col}`;
  let inner = "";
  if (sl) {
    const base = CN(sl.c.id).insp || 0, v = inspOf(g, seat, sl);
    inner = cardHtml(sl.c, seat, {tap: sl.tapped, drag: true, ref: rk, cls: pk.has(rk) ? (ch.has(rk) ? "sel" : "") : ""})
      + `<span class="ins ${v > base ? "up" : v < base ? "down" : ""}" title="Inspiration">${v}</span>`
      + itemsOf(sl).map((it, ii, all) => { const ir = `item:${seat}:${it.u}`; return `<div class="itm" style="--ii:${ii - (all.length - 1) / 2}" title="${esc(CN(sl.c.id).name)} is Adorned with ${esc(CN(it.id).name)}">${cardHtml(it, seat, {cls: (pk.has(ir) ? (ch.has(ir) ? "sel" : "drop-ok") : ""), drag: true, ref: ir})}</div>`; }).join("")
      + tokHtml(sl)
      + (sl.prot ? `<span class="tapflag">Protected</span>` : "")
      + (sl.cmod ? `<span class="bst" title="Inspo Boost for this Contact">${sl.cmod > 0 ? "+" : ""}${sl.cmod} boost</span>` : "")
      + (() => { if (!canAct(seat) || g.winner != null || g.active !== seat) return "";
          const canTap = !abilBlock(g, seat, col, "tap"), canAct2 = !abilBlock(g, seat, col, "act"), canD = !abilBlock(g, seat, col, "dact");
          return canTap ? `<button class="abil" data-abil="tap:${seat}:${col}" title="Use this Character's [Tap] ability">Ability</button>` : canAct2 ? `<button class="abil" data-abil="act:${seat}:${col}" title="Remove its Treat to use the ability">Ability</button>` : canD ? `<button class="abil" data-abil="dact:${seat}:${col}" title="Discard a card to use the ability">Ability</button>` : ""; })();
  }
  const tt = TT.has(rk);
  return `<div class="slot ${sl ? "filled" : ""} ${itemsOf(sl).length ? "has-item" : ""} ${cur ? "cur" : ""} ${pk.has(rk) || tt ? "drop-ok" : ""} ${tt ? "target" : ""}" data-drop="adv:${seat}:${col}" data-ref="${rk}"><span class="ord" title="Contact order">${ord}</span>${inner}${tt && !sl ? `<span class="tgt">Tap to place</span>` : ""}</div>`;
}
function sideHtml(seat, isOpp) {
  const g = G, P = g.p[seat];
  const cols = isOpp ? [2, 1, 0] : [0, 1, 2];
  const pk = pickSet(), ch = chosenSet();
  const scenes = P.scenes.map(s => { const rk = `scene:${seat}:${s.u}`; return cardHtml(s, seat, {face: !s.f, tap: s.t, cls: "small " + (pk.has(rk) ? "drop-ok " : "") + (ch.has(rk) ? "sel" : "") + (g.pay && g.pay.seat === seat && !s.t ? " drop-ok" : "") + (boostSeat(g) === seat && canAct(seat) && !g.pick && boostFits(g, seat, s) ? " drop-ok" : ""), ref: rk}); }).join("");
  const restTop = P.rest[P.rest.length - 1];
  // As on a real playmat: the Scene deck at the left end of the Scene row, Retirement in the right corner with the deck
  // right under it (mirrored for the player across the table).
  const sdeckPile = `<div class="pile sdeckp" data-pile="sdeck:${seat}">${P.sdeck.length ? cardHtml({u: "sdeck-" + seat}, seat, {face: false, cls: "small"}) : `<div class="empty"></div>`}<span class="cnt">Scenes ${P.sdeck.length}</span></div>`;
  const piles = `<div class="pile" data-pile="rest:${seat}" data-drop="rest:${seat}">${restTop ? cardHtml(restTop, seat, {cls: "small"}) : `<div class="empty"></div>`}<span class="cnt">Retirement ${P.rest.length}</span></div>
    <div class="pile" data-pile="main:${seat}" data-drop="deck:${seat}">${P.main.length ? cardHtml({u: "deck-" + seat}, seat, {face: false, cls: "small"}) : `<div class="empty"></div>`}<span class="cnt">Deck ${P.main.length}</span></div>`;
  // Story cards are landscape: show the whole picture in a landscape frame. Each Plan sits face-down under its Story
  // card with a strip showing, as on a real playmat. Pointing at a Story card enlarges it.
  // The Main Character stands on the Story stage it has reached (or on Start before Stage I).
  const mcCard = P.mc ? cardHtml({u: "mc-" + seat, id: P.mc}, seat, {cls: "small"}) : "";
  const stages = [0, 1, 2, 3].map(i => {
    const sid = P.story[i], plan = P.plans[i];
    const here = P.mc && P.stage === i + 1 ? `<div class="mcon" title="${esc(CN(P.mc).name)} is on Stage ${STAGES[i]}">${mcCard}</div>` : "";
    const st = sid ? landHtml(sid, `st-${seat}-${i}`, seat) : `<div class="sc land back" style="${sleeveCss(seat)}">${sleeveMark(seat)}</div>`;
    const pl = plan ? `<div class="plan" title="Stage ${STAGES[i]} Plan (face-down)">${cardHtml(plan, seat, {face: false, cls: "land"})}<span>Plan</span></div>` : "";
    return `<div class="stage ${P.stage === i + 1 ? "on" : ""} ${P.stage > i + 1 ? "done" : ""} ${plan ? "has-plan" : ""}" ${canAct(seat) ? `data-drop="plan:${seat}"` : ""}>${pl}${st}<span class="num">${STAGES[i]}</span>${here}</div>`;
  }).join("");
  const mc = P.mc ? `<div class="mcbox ${P.stage ? "left" : ""}">${P.stage ? `<div class="sc small mcghost"></div>` : mcCard}<span class="lvl">Start</span></div>` : "";
  const oppHand = isOpp ? `<div class="opphand" title="${P.hand.length} cards in hand" style="--n:${Math.min(P.hand.length, 12)}">${P.hand.slice(0, 12).map(c => cardHtml(c, seat, {face: false, cls: "tiny"})).join("")}<i class="brk"></i><span class="zl" style="margin-left:22px"><span class="nm">${esc(P.name)} · </span>Hand ${P.hand.length}</span></div>` : "";
  const mat = bgCss(isOpp ? "oppMat" : "mat", isOpp ? SET.oppMat : SET.mat);
  // Phones show the Scenes as one counter (upright, tapped, face-down), unless something needs a Scene tapped or picked.
  const sceneAct = (g.pay && g.pay.seat === seat) || (boostSeat(g) === seat && canAct(seat)) || [...pk].some(k => k.startsWith(`scene:${seat}:`));
  const hm = harmony(g, seat), up = P.scenes.filter(s => !s.f).length, fd = P.scenes.length - up, tp = P.scenes.filter(s => s.t).length;
  const sceneBox = PHONE.matches && !sceneAct
    ? `<button class="scenechip" data-scenes="${seat}" data-drop="scenes:${seat}" aria-label="Scenes: ${hm} Harmony to spend; ${up} face-up, ${fd} flipped face-down, ${tp} tapped" title="Harmony to spend · face-up · flipped · tapped"><b>${hm}</b><span><i class="sx up"></i>${up}<i class="sx fd"></i>${fd}<i class="sx tp"></i>${tp}</span></button>`
    : `<div class="scenes" data-drop="scenes:${seat}"><span class="zl" style="margin-right:8px">Scenes · ${harmony(g, seat)} Harmony</span>${scenes}</div>`;
  return `<div class="side ${isOpp ? "opp" : "me"}" style="${mat}">
    <div class="srow adv">${cols.map(c => slotHtml(seat, c)).join("")}</div>
    <div class="srow storyrow">${isOpp ? "" : `<span class="zl">${esc(P.name)}</span>`}<div class="story">${mc}${stages}</div><span style="flex:1"></span>${oppHand}</div>
    <div class="srow mid">${sdeckPile}${sceneBox}<div class="piles">${piles}</div></div>
  </div>`;
}
function phaseKey(g) { return g.phase === "discard" || g.phase === "endready" ? "end" : g.phase === "mulligan" ? "start" : g.phase; }
/* Left panel: the card being read (last tapped or hovered), with its live cost and Inspiration. */
// Card names in the game log become links to Card details. Only names of cards in this game are matched, longest
// first, so "Zecora" doesn't steal part of a longer name.
let LOGRX = null, LOGRX_KEY = "", LOGIDS = null, LOGSET = new Set();
function logNames(g) {
  const ids = new Set(), add = c => { if (c && c.id) ids.add(c.id); };
  for (const P of g.p) {
    for (const z of ["main", "hand", "rest", "sdeck", "scenes", "plans"]) (P[z] || []).forEach(add);
    (P.adv || []).forEach(sl => { if (sl) { add(sl.c); itemsOf(sl).forEach(add); } });
    if (P.mc) ids.add(P.mc);
  }
  (g.res || []).forEach(add);
  const ik = [...ids].sort().join(",");
  if (ik !== LOGRX_KEY) {
    LOGRX_KEY = ik; LOGIDS = new Map(); LOGSET = ids;
    for (const id of ids) { const c = C[key(id)] || C[id]; if (c && c.name && c.type !== "token" && !LOGIDS.has(c.name)) LOGIDS.set(c.name, id); }
    const names = [...LOGIDS.keys()].sort((a, b) => b.length - a.length).map(n => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    LOGRX = names.length ? new RegExp(`(?<![\\w'])(${names.join("|")})(?![\\w'])`, "g") : null;
  }
  return LOGRX;
}
function logLine(g, l) {
  const m = l.m, rx = logNames(g); if (!rx) return esc(m);
  let out = "", i = 0;
  for (const k of m.matchAll(rx)) { const id = (l.ids && l.ids[k[1]]) || LOGIDS.get(k[1]); out += esc(m.slice(i, k.index)) + `<span class="lcard" role="button" tabindex="0" data-logcard="${esc(id)}" data-hover="${esc(id)}">${esc(k[1])}</span>`; i = k.index + k[1].length; }
  return out + esc(m.slice(i));
}
function showLogCard(id) {
  PREVIEW = id; PREVIEW_U = null;
  // If the Card details panel was hidden with the Details button, bring it back so the card can be seen.
  if (inspHidden() && $(".sim-bar .insptog") && getComputedStyle($(".sim-bar .insptog")).display !== "none") { SET.inspOff = false; saveSet(); render(); return; }
  paintPreview();
}
/* Show the previewed card in the Card details panel (phones have no room for it: they hold a finger on a card). */
function paintPreview() {
  const pv = $("#sim-inspc"); if (pv) pv.innerHTML = inspHtml();
}

function inspHtml() {
  const pid = PREVIEW;
  if (!pid) return `<div class="ins-empty"><b>Card details</b><span>Tap any card to see its picture, cost, Inspiration and text here.</span></div>`;
  const g = G, c = CN(pid), p = parse(pid), t = txt(c);
  const L = PREVIEW_U && g ? locate(g, PREVIEW_U) : null;
  let cost = c.cost, costNote = "", insp = c.insp, inspNote = "";
  if (L && L.z === "hand" && c.cost != null) { const v = costOf(g, L.s, L.card); if (v !== c.cost) { cost = v; costNote = ` <s>${c.cost}</s>`; } }
  if (L && L.z === "adv") { const v = inspOf(g, L.s, L.slot); if (v !== c.insp) { insp = v; inspNote = ` <s>${c.insp}</s>`; } }
  const stat = (lbl, v, note, cls) => v == null ? "" : `<div class="st ${cls}"><span>${lbl}</span><b>${v}${note}</b></div>`;
  const autoNote = p.auto || p.manual ? `<div class="meta">${p.auto ? `✓ ${p.auto} automated` : ""}${p.manual ? `${p.auto ? " · " : ""}${p.manual} by hand` : ""}</div>` : "";
  const img = c.img ? `<img src="${esc(c.img)}" alt="${esc(c.name)}" onerror="this.replaceWith(Object.assign(document.createElement('div'),{className:'art',style:this.dataset.s}))" data-s="${esc(H.artStyle(key(pid)) || "")}">` : art(pid);
  return `<div class="ins-card"><button class="ins-img ${isLand(pid) ? "land" : ""}" data-do="zoom" aria-label="Show ${esc(c.name)} larger">${img}</button>
    <div class="ins-head"><h3>${esc(c.name)}</h3><div class="meta">${esc(typeLabel(c.type))} · ${esc(key(pid))}</div>
      <div class="stats">${stat("Cost", cost, costNote, "cost")}${stat("Inspiration", insp, inspNote, "pow")}</div></div></div>
    ${traits(c).length ? `<div class="meta kwl">${esc(traits(c).join(" · "))}</div>` : ""}
    <div class="tx">${t ? esc(t).replace(/\[([^\]]+)\]/g, '<span class="kw">[$1]</span>') : '<span style="opacity:.6">No effect text.</span>'}</div>${autoNote}`;
}
/* Right panel: what to do now. The turn prompt with its one big button, then actions for the selected card, then the log. */
/* Left column, under the card details: the selected card's actions, then the game log down to the bottom of the screen.
   The next step of the turn and anything to answer float in the corner (see dockHtml), on every screen size. */
function selBoxHtml(cls) {
  const sa = selActions(); if (!sa) return "";
  return `<div class="${cls}"><h4>${esc(CN(locate(G, SEL).card.id).name)}</h4>${sa}</div>`;
}
function logBoxHtml(me) {
  return `<div class="box logbox"><h4>Game log</h4><div class="log" id="sim-log">${G.log.slice(-150).map(l => `<div class="${l.s === me ? "me" : ""}">${logLine(G, l)}</div>`).join("")}</div></div>`;
}
// Narrow windows held upright (not phones) have no room for the left column.
const SLIM = matchMedia("(max-width: 760px) and (min-height: 561px)");
// (The Details button that hides the column only exists on touch screens.)
const sideCol = () => !PHONE.matches && !SLIM.matches && !(inspHidden() && matchMedia("(pointer: coarse)").matches);
/* The next step of the turn is a small round button in the corner (like the end-turn button in other card games);
   anything that needs an answer floats just above it, and can be tucked away. Without the left column, the selected
   card's actions float there too. */
let DOCK_MIN = null;
const dockKey = g => [g.phase, g.turn, g.pick ? g.pick.kind + (g.pick.chosen || []).length : "", g.pay ? 1 : 0, g.ex && g.ex.cur ? g.ex.cur.i : ""].join("|");
function dockHtml(me, extra) {
  const g = G, act = g.active;
  if (g.winner != null || covered() || g.phase === "decide" || (g.phase === "mulligan" && decideAnim(g))) return "";
  extra = extra || "";
  if (mullHere(g)) return extra ? `<div class="pdock">${extra}</div>` : "";
  if (!g.pick && !g.pay && !g.q.length && canAct(act) && (g.phase === "main" || g.phase === "endready")) {
    const end = g.phase === "endready" || g.turn <= 2;
    return `<div class="pdock">${extra}<button class="pnext bigbtn" data-do="${g.phase === "main" ? "toexchange" : "endturn"}" title="${end ? "End your turn" : "Go to the Contact Phase"}">${end ? "End turn" : "Contact<small>▸</small>"}</button></div>`;
  }
  const body = promptHtml(me), quiet = !/<button/.test(body);
  if (!body) return extra ? `<div class="pdock">${extra}</div>` : "";
  if (!quiet && DOCK_MIN === dockKey(g)) return `<div class="pdock">${extra}<button class="pnext show" data-do="dockmin" title="Show what to do next">Show<small>▴</small></button></div>`;
  return `<div class="pdock">${extra}<div class="pbox ${quiet ? "quiet" : ""} ${g.ex && g.ex.cur ? "exbox" : ""}">${quiet ? "" : `<button class="pd-min" data-do="dockmin" aria-label="Tuck this away" title="Tuck away">▾</button>`}${body}</div></div>`;
}
/* Phones: holding a finger on a card opens its details, with its abilities and moves underneath. */
let PEEK = null;
function peekHtml() {
  if (!PEEK) return "";
  if (PEEK.u && !locate(G, PEEK.u)) { PEEK = null; return ""; }
  PREVIEW = PEEK.id; PREVIEW_U = PEEK.u;
  const sa = PEEK.u && SEL === PEEK.u ? selActions() : "";
  return `<div class="sim-peek" id="sim-peek" role="dialog" aria-label="Card details"><button class="pk-x" data-do="peekclose" aria-label="Close" title="Close">×</button>${inspHtml()}${sa ? `<div class="pk-acts">${sa}</div>` : ""}</div>`;
}
function openLog() {
  const me = viewSeat();
  openModal(`<h2 style="font-size:20px;margin-bottom:10px">Game log</h2><div class="log modal-log">${G.log.slice(-120).map(l => `<div class="${l.s === me ? "me" : ""}">${logLine(G, l)}</div>`).join("")}</div>
    <div class="btnrow" style="justify-content:flex-end"><button class="btn primary" data-close>Close</button></div>`);
  const lg = $(".modal .modal-log"); if (lg) lg.scrollTop = lg.scrollHeight;
}
function openMenu() {
  const g = G, me = viewSeat(), live = g && canAct(me) && g.winner == null && g.phase !== "mulligan";
  const b = (k, label, cls, dis) => `<button class="btn ${cls || ""}" data-menu="${k}" ${dis ? "disabled" : ""}>${label}</button>`;
  openModal(`<h2 style="font-size:20px;margin-bottom:10px">Menu</h2>
    ${live ? `<div class="menugrp"><b>Deck and cards</b>${freeOk() ? `<div class="menubtns">${b("draw", "Draw 1")}${b("search", "Search deck")}${b("look", "Look at top cards")}${b("shuffle", "Shuffle deck")}${b("mill", "Mill 1")}${b("scene", "Add a Scene")}${b("untapall", "Untap my Scenes")}${b("coin", "Flip a coin")}</div>`
      : `<div class="menubtns">${b("coin", "Flip a coin")}</div><p class="muted" style="font-size:12px;margin:6px 0 0">Drawing, searching and moving cards by hand open up when a card says <b>Resolve by hand</b>, and in practice games. To allow them any time, turn on <b>Sandbox tools</b> in Table, sleeves and settings.</p>`}</div>` : ""}
    <div class="menugrp"><b>Table</b><div class="menubtns">${g && PHONE.matches ? b("log", "Game log") : ""}${!NET && g && !g.goldfish ? b("flip", "Switch side") : ""}${b("settings", "Table, sleeves and settings")}${g && (g.tut || NET) ? "" : b("tutorial", "How to use the simulator")}</div></div>
    ${live && !g.tut ? `<div class="menugrp"><div class="menubtns">${b("concede", "Concede", "danger")}</div></div>` : ""}
    <div class="btnrow" style="justify-content:flex-end"><button class="btn primary" data-close>Close</button></div>`);
  $(".modal .box").addEventListener("click", e => {
    const x = e.target.closest("[data-menu]"); if (!x) return;
    const k = x.dataset.menu; closeLayer();
    if (k === "flip" || k === "settings") onDo(k);
    else if (k === "tutorial") startTutorial(null, true);
    else if (k === "log") openLog();
    else onTool(k);
  });
}
/* Searches (look at the top cards, choose some) and picks from a Retirement Area or the rival's hand show the cards
   themselves in the middle of the table, big enough to read; tapping one chooses it. */
let PP_SEEN = "";
const pickOnTable = (pk, me) => pk.kind === "reveal" || (pk.kind === "pick" && (pk.op.zone === "rest" || (pk.op.zone === "hand" && pk.cand.some(r => r.s !== me))));
function pickPanelHtml(me) {
  const g = G, pk = g.pick;
  if (!pk || !canAct(pk.owner) || covered() || !pickOnTable(pk, me)) return "";
  const src = CN((g.q[0] || {card: {id: ""}}).card.id).name || "";
  let head, sub = "", cards, count, btns;
  if (pk.kind === "reveal") {
    head = `Choose up to ${pk.op.k}${pk.op.types ? ` (1 ${pk.op.types.join(" and 1 ")})` : ""}`;
    cards = pk.cards.map(c => { const on = pk.chosen.includes(c.u); return {id: c.id, attr: `data-revpick="${esc(c.u)}"`, on, off: !on && !revOk(g, pk, c)}; });
    count = `${pk.chosen.length}/${pk.op.k} chosen`;
    btns = `<button class="sbtn go" data-do="pickdone">${pk.chosen.length ? "Confirm" : "Take none"}</button>`;
  } else {
    const ch = new Set(pk.chosen.map(refKey));
    head = `Choose ${pk.n}`; sub = pk.label || "";
    cards = pk.cand.map(r => { const L = locate(g, r.u); return L ? {id: L.card.id, attr: `data-pickref="${esc(refKey(r))}"`, on: ch.has(refKey(r)), off: false} : null; }).filter(Boolean);
    count = `${pk.chosen.length}/${Math.min(pk.n, pk.cand.length)} chosen`;
    btns = (pk.chosen.length ? `<button class="sbtn go" data-do="pickdone">Confirm</button>` : "") + (pk.op.must ? "" : `<button class="sbtn" data-do="pickskip">Skip</button>`);
  }
  const pkey = [pk.kind, pk.label || "", (g.q[0] || {}).id || ""].join("|"), fresh = pkey !== PP_SEEN; PP_SEEN = pkey;
  return `<div class="pickpanel ${fresh ? "fresh" : ""}" role="dialog" aria-label="${esc(head)}"><div class="pp-head"><b>${esc(head)}</b>${src ? `<small>${esc(src)}</small>` : ""}${sub ? `<span>${esc(sub)}</span>` : ""}</div>
    <div class="pp-cards">${cards.map(c => `<button class="pp-card ${c.on ? "on" : ""}" ${c.attr} ${c.off ? "disabled" : ""} data-hover="${esc(c.id)}" title="${esc(CN(c.id).name)}" aria-pressed="${c.on}">${bigArt(c.id)}</button>`).join("")}</div>
    <div class="pp-foot"><span>${count}</span><div class="acts">${btns}</div></div></div>`;
}
/* A Contact plays out on the table for a moment: the two Characters meet, their Inspiration shows, and whoever Retires
   cracks and fades. Timed per device from when it first shows here, like the reveals. */
const CLASH_MS = 1900, CL_T = new Map(), CL_DONE = new Set();
function clashLeft(c) {
  if (!c || CL_DONE.has(c.ts)) return 0;
  if (!CL_T.has(c.ts)) { if (Math.abs(Date.now() - c.ts) > 60000) { CL_DONE.add(c.ts); return 0; } CL_T.set(c.ts, Date.now()); }
  const left = CLASH_MS - (Date.now() - CL_T.get(c.ts));
  if (left <= 0) { CL_DONE.add(c.ts); CL_T.delete(c.ts); return 0; }
  return left;
}
function clashHtml(me) {
  const c = G.clash; if (clashLeft(c) <= 0) return "";
  const el = CLASH_MS - clashLeft(c), d = ms => `style="animation-delay:${ms - el}ms"`;
  const top = c.a.s === me ? c.o : c.a, bot = c.a.s === me ? c.a : c.o;
  const card = (x, pos) => `<div class="cl-card ${pos} ${x.lose ? "lose" : "win"}" ${d(0)}><div class="cl-img" ${d(0)}>${bigArt(x.id)}<span class="cl-ret" ${d(700)}>Retired</span></div><b class="cl-v">${x.v}</b><small>${esc(CN(x.id).name)}</small></div>`;
  const res = c.a.lose && c.o.lose ? "Both Retire" : c.a.lose || c.o.lose ? `${esc(CN((c.a.lose ? c.o : c.a).id).name)} wins` : "";
  return `<div class="clash" role="status" aria-label="Contact in column ${c.col + 1}: ${esc(CN(c.a.id).name)} ${c.a.v} against ${esc(CN(c.o.id).name)} ${c.o.v}. ${res}" ${d(0)}>
    <div class="cl-head">Contact · column ${c.col + 1}</div>${card(top, "cl-top")}<div class="cl-boom" ${d(330)} aria-hidden="true">⚡</div>${card(bot, "cl-bot")}<div class="cl-res" ${d(750)}>${res}</div></div>`;
}
function promptHtml(me) {
  const g = G, act = g.active;
  if (g.winner != null) return `<h4>Game over</h4><p style="margin:0 0 8px">${esc(nameOf(g.winner))} wins.${matchLine(g)}</p><button class="sbtn go bigbtn" data-do="rematch">${rematchLabel(g)}</button>`;
  if (g.phase === "decide") { const ds = decideSeat(g); return `<h4>Who goes first?</h4><p style="margin:0;font-size:13px">${g.decide.mode === "coin" ? "Coin toss" : "Rock-paper-scissors"}: ${canAct(ds) ? "make your choice in the middle of the table." : `waiting for ${esc(nameOf(ds))}…`}</p>`; }
  if (g.phase === "mulligan" && decideAnim(g)) return `<h4>Who goes first?</h4><p style="margin:0;font-size:13px">Revealing…</p>`;
  if (g.phase === "mulligan") {
    const who = g.p[g.first].mull == null ? g.first : other(g.first);
    if (!canAct(who)) return `<h4>Mulligan</h4><p style="margin:0">Waiting for ${esc(nameOf(who))} to keep or mulligan…</p>`;
    return `<h4>${esc(nameOf(who))}: opening hand</h4><p style="margin:0 0 8px;font-size:13px">Keep these 5, or put them on the bottom and draw 5 new ones (once).</p><div class="acts"><button class="sbtn go" data-do="keep">Keep hand</button><button class="sbtn" data-do="mull">Mulligan</button></div>`;
  }
  if (g.pay) {
    if (!canAct(g.pay.seat)) return `<h4>Paying Harmony</h4><p style="margin:0">${esc(nameOf(g.pay.seat))} is tapping Scenes…</p>`;
    const c = CN((locate(g, g.pay.u) || {card: {id: ""}}).card.id);
    return `<h4>Pay ${g.pay.need} Harmony for ${esc(c.name || "the card")}</h4><p style="margin:0 0 8px;font-size:13px">Tap ${g.pay.need - g.pay.tapped.length} more upright Scene${g.pay.need - g.pay.tapped.length === 1 ? "" : "s"} on your side (they're outlined).</p><div class="acts"><button class="sbtn" data-do="paycancel">Cancel</button></div>`;
  }
  if (g.pick) {
    const pk = g.pick;
    if (!canAct(pk.owner)) return `<h4>Effect</h4><p style="margin:0">Waiting for ${esc(nameOf(pk.owner))}: ${esc(pk.label || "")}</p>`;
    if (pk.kind === "choose") return `<h4>${pk.title ? esc(pk.title) : `Choose one · ${esc(CN((g.q[0] || {card: {id: ""}}).card.id).name || "")}`}</h4><div style="display:flex;flex-direction:column;gap:6px">${pk.options.map((o, i) => `<button class="sbtn" style="text-align:left;white-space:normal" data-choose="${i}"><b>${esc(o.label)}</b><br><span style="font-weight:400;font-size:12px">${esc(o.text)}</span></button>`).join("")}</div>`;
    if (pk.kind === "unwrap") return ""; // asked in its own popup (unwrapHtml)
    if (pk.kind === "manual") return `<h4>Resolve by hand · ${esc(CN(pk.card.id).name)}</h4><p style="margin:0 0 8px;font-size:13px">${esc(pk.text)}</p><p style="margin:0 0 8px;font-size:12px;opacity:.75">Use drag and drop and the Selected card / Tools buttons to do this, then press Done.</p><button class="sbtn go" data-do="manualdone">Done</button>`;
    if (pk.kind === "lookplan") {
      const P = g.p[pk.side], left = pk.idx.filter(i => !pk.chosen.includes(i));
      const seen = pk.chosen.map(i => P.plans[i] ? `<div class="pp" data-hover="${esc(P.plans[i].id)}"><span>Stage ${STAGES[i]}</span><b>${esc(CN(P.plans[i].id).name)}</b></div>` : "").join("");
      return `<h4>Look at ${pk.side === pk.owner ? "your" : "the rival's"} Plans</h4>${seen ? `<div class="planpeek">${seen}</div>` : ""}${pk.chosen.length < pk.n
        ? `<p style="margin:0 0 8px;font-size:13px">Choose ${pk.n - pk.chosen.length} Plan${pk.n - pk.chosen.length > 1 ? "s" : ""} to look at:</p><div class="acts">${left.map(i => `<button class="sbtn sm" data-planpick="${i}">Stage ${STAGES[i]}</button>`).join("")}</div>`
        : `<p style="margin:0 0 8px;font-size:12px;opacity:.8">Only you can see these. They stay where they are.</p><button class="sbtn go" data-do="pickdone">Done</button>`}`;
    }
    if (pk.kind === "removeplan") return `<h4>Remove a Plan</h4><p style="margin:0 0 8px;font-size:13px">Choose ${pk.n - pk.chosen.length} of ${esc(nameOf(pk.side))}'s Plans to Remove:</p><div class="acts">${pk.idx.filter(i => !pk.chosen.includes(i)).map(i => `<button class="sbtn sm" data-planpick="${i}">Stage ${STAGES[i]}</button>`).join("")}</div>`;
    if (pickOnTable(pk, me)) return `<h4>Choose · ${esc(CN((g.q[0] || {card: {id: ""}}).card.id).name || "")}</h4><p style="margin:0">Pick the cards in the middle of the table.</p>`;
    if (pk.kind === "reveal") return `<h4>Choose up to ${pk.op.k}${pk.op.types ? ` (1 ${pk.op.types.join(" and 1 ")})` : ""}</h4><div class="acts" style="margin-bottom:8px">${pk.cards.map(c => `<button class="sbtn sm ${pk.chosen.includes(c.u) ? "go" : ""}" data-revpick="${esc(c.u)}" ${pk.chosen.includes(c.u) || revOk(g, pk, c) ? "" : "disabled"} data-hover="${esc(c.id)}">${esc(CN(c.id).name)}</button>`).join("")}</div><button class="sbtn go" data-do="pickdone">Confirm</button>`;
    const listed = pk.op.zone === "rest" || pk.op.zone === "hand";
    const ch = new Set(pk.chosen.map(refKey));
    const btns = listed ? `<div class="acts" style="margin-bottom:8px">${pk.cand.map(r => { const L = locate(g, r.u); return L ? `<button class="sbtn sm ${ch.has(refKey(r)) ? "go" : ""}" data-pickref="${esc(refKey(r))}" data-hover="${esc(L.card.id)}">${esc(CN(L.card.id).name)}</button>` : ""; }).join("")}</div>` : "";
    const fromHand = pk.op.zone === "hand" && pk.cand.every(r => r.s === me);
    return `<h4>Choose ${pk.n} · ${esc(CN((g.q[0] || {card: {id: ""}}).card.id).name || "")}</h4><p style="margin:0 0 8px;font-size:13px">${esc(pk.label)}</p>${fromHand ? "" : btns}<p style="margin:0 0 8px;font-size:12px;opacity:.8">${fromHand ? "Drag a card out of your hand, or tap it" : listed ? "Pick from the list" : "Click a highlighted card on the board"} (${pk.chosen.length}/${Math.min(pk.n, pk.cand.length)}).</p><div class="acts">${pk.chosen.length ? `<button class="sbtn go" data-do="pickdone">Confirm</button>` : ""}${pk.op.must ? "" : `<button class="sbtn" data-do="pickskip">Skip</button>`}</div>`;
  }
  if (g.phase === "discard") return canAct(act) ? `<h4>Hand limit</h4><p style="margin:0">Click cards in your hand to discard down to 10 (${g.p[act].hand.length} now).</p>` : `<h4>End of turn</h4><p style="margin:0">${esc(nameOf(act))} is discarding to 10.</p>`;
  if (g.phase === "exchange" && g.ex && g.ex.cur && g.ex.cur.kind === "contact" && !g.ex.after) return contactHtml();
  if (!canAct(act)) return `<h4>${esc(nameOf(act))}'s turn</h4><p style="margin:0">Waiting for your rival…</p>`;
  if (g.phase === "main") return `<h4>Main Phase</h4><p style="margin:0 0 8px;font-size:13px">Tap a card in your hand to play it. You have <b>${harmony(g, act)}</b> Harmony.</p><button class="sbtn go bigbtn" data-do="toexchange">${g.turn <= 2 ? "End turn" : "Go to Contact"}</button>${g.turn <= 2 ? `<p style="margin:6px 0 0;font-size:11px;opacity:.75">No Contact Phase on each player's first turn.</p>` : ""}`;
  if (g.phase === "exchange" && g.ex && g.ex.cur) {
    const a = act, o = other(a), i = g.ex.cur.i, A = g.p[a].adv[colFor(g, a, i)], O = g.p[o].adv[colFor(g, o, i)];
    if (g.ex.cur.kind === "solo") { const adv = canAdvance(g, a), dis = lowestPlan(g, o) >= 0;
      return `<h4>Contact · column ${i + 1}</h4><p style="margin:0 0 8px;font-size:13px">${esc(CN(A.c.id).name)} is unopposed. Choose one:</p><div class="acts"><button class="sbtn go" data-do="advance" ${adv ? "" : "disabled"}>Promote Story</button><button class="sbtn" data-do="disrupt" ${dis ? "" : "disabled"}>Intervene the Plan</button>${!adv && !dis ? `<button class="sbtn" data-do="skipcol">Skip (neither possible)</button>` : ""}</div>${!adv && dis ? `<p style="font-size:12px;margin:6px 0 0;opacity:.8">Promoting is blocked by the rival's Stage ${STAGES[g.p[a].stage]} Plan.</p>` : ""}`; }
    return `<p style="margin:0">Resolving effects…</p>`;
  }
  if (g.phase === "endready") return `<h4>End Phase</h4><button class="sbtn go bigbtn" data-do="endturn">End turn</button>`;
  return `<p style="margin:0">…</p>`;
}
/* Before the first turn: the coin toss or rock-paper-scissors, and its animated reveal (same for both players). */
const RPS_ICON = {rock: "✊", paper: "✋", scissors: "✌️"};
/* The opening hand: Keep or Mulligan sits in the middle of the table, so it can't be missed. */
const mullSeat = g => g.p[g.first].mull == null ? g.first : other(g.first);
const mullHere = g => g.phase === "mulligan" && !decideAnim(g) && g.winner == null && !covered() && canAct(mullSeat(g));
function mullHtml() {
  const g = G; if (!mullHere(g)) return "";
  return `<div class="decide mullbox" role="dialog" aria-label="Opening hand"><h3>${esc(nameOf(mullSeat(g)))}: opening hand</h3><p>Keep these 5, or put them on the bottom and draw 5 new ones (only once).</p><div class="acts"><button class="sbtn go bigbtn" data-do="keep">Keep hand</button><button class="sbtn bigbtn" data-do="mull">Mulligan</button></div></div>`;
}
function unwrapHtml() {
  const g = G, pk = g.pick; if (!pk || pk.kind !== "unwrap" || !canAct(pk.owner)) return "";
  const f = slotByU(g, pk.u), src = (g.q[0] || {card: {id: ""}}).card.id;
  const why = pk.why === "start" ? "Beginning of your turn" : `${esc(CN(src).name || "An effect")} Unwraps a Present`;
  const on = f ? ` · on ${esc(CN(f.sl.c.id).name)}` : "";
  if (pk.why === "start") return `<div class="decide unwrapbox" role="dialog" aria-label="Unwrap a Present"><h3>Unwrap ${esc(pk.k)}?</h3><p class="uw-why">${why}${on}</p><p>${esc(presentText(pk.k))}</p><div class="acts"><button class="sbtn go bigbtn" data-do="unwrapyes">Yes</button><button class="sbtn bigbtn" data-do="unwrapno">No</button></div></div>`;
  // Unwrapped by an effect: no "No". With one Present it's just a confirm; with several, pick which.
  const ks = pk.ks || [pk.k];
  if (ks.length === 1) return `<div class="decide unwrapbox" role="dialog" aria-label="Unwrap a Present"><h3>Unwrap ${esc(ks[0])}</h3><p class="uw-why">${why}${on}</p><p>${esc(presentText(ks[0]))}</p><div class="acts"><button class="sbtn go bigbtn" data-unwrap="${esc(ks[0])}">Unwrap</button></div></div>`;
  return `<div class="decide unwrapbox" role="dialog" aria-label="Choose a Present to Unwrap"><h3>Choose a Present to Unwrap</h3><p class="uw-why">${why}${on}</p><div class="uw-list">${ks.map(k => `<button class="sbtn" data-unwrap="${esc(k)}"><b>${esc(k)}</b><span>${esc(presentText(k))}</span></button>`).join("")}</div></div>`;
}
function decideHtml() {
  const g = G, d = g.decide; if (!d) return "";
  const anim = decideAnim(g);
  if (g.phase !== "decide" && !anim) return "";
  const me = viewSeat(), nm = s => esc(nameOf(s));
  const el = anim ? Date.now() - d.ts : 0, ad = ms => `style="animation-delay:${ms - el}ms"`;
  if (d.mode === "coin") {
    if (d.flip && anim) return `<div class="decide"><div class="coin ${d.flip}" ${ad(0)} aria-hidden="true"><div class="face h">H</div><div class="face t">T</div></div><p class="dres" ${ad(2200)}>${nm(d.caller)} called ${d.call}. It's <b>${d.flip}</b>!<br>${nm(d.winner)} goes first.</p></div>`;
    const ask = canAct(d.caller) && me === d.caller;
    return `<div class="decide"><div class="coin still" aria-hidden="true"><div class="face h">H</div><div class="face t">T</div></div><h3>Coin toss for who goes first</h3>${ask ? `<p>${nm(d.caller)}, call it:</p><div class="acts"><button class="sbtn go" data-decide="heads">Heads</button><button class="sbtn go" data-decide="tails">Tails</button></div>` : `<p>Waiting for ${nm(d.caller)} to call it…</p>`}</div>`;
  }
  if (anim && d.last) {
    const [a, b] = d.last;
    return `<div class="decide"><div class="rps"><div class="hand"><span class="shake" ${ad(0)}>${RPS_ICON[a]}</span><small>${nm(0)}</small></div><b>vs</b><div class="hand"><span class="shake" ${ad(0)}>${RPS_ICON[b]}</span><small>${nm(1)}</small></div></div><p class="dres" ${ad(2200)}>${d.tie ? `Both picked ${a}. Go again!` : `${nm(d.winner)} wins and goes first.`}</p></div>`;
  }
  const mine = d.picks[me];
  const ask = canAct(me) && !mine && decideSeat(g) === me || (NET && !mine);
  return `<div class="decide"><h3>Rock-paper-scissors for who goes first</h3>${ask ? `<p>${nm(me)}, pick in secret:</p><div class="acts">${Object.keys(RPS_ICON).map(k => `<button class="sbtn rpsb" data-decide="${k}"><span>${RPS_ICON[k]}</span>${k[0].toUpperCase() + k.slice(1)}</button>`).join("")}</div>` : mine ? `<p>You picked ${RPS_ICON[mine]} ${mine}. Waiting for ${nm(other(me))}…</p>` : `<p>Waiting for ${nm(decideSeat(g))} to pick…</p>`}</div>`;
}
/* The Contact panel: both Characters' live Inspiration (boosts included), whose turn it is to boost, and how much the
   other player boosted. */
function contactHtml() {
  const g = G, a = g.active, o = other(a), i = g.ex.cur.i, A = g.p[a].adv[colFor(g, a, i)], O = g.p[o].adv[colFor(g, o, i)];
  if (!A || !O) return `<p style="margin:0">Resolving…</p>`;
  const b = g.ex.boost || {stage: "active", flips: [0, 0]}, bs = boostSeat(g);
  const amt = s => (s === a ? A : O).cmod || 0;
  const scn = n => `${n} Scene${n === 1 ? "" : "s"}`;
  const chip = s => b.flips[s] ? `<span class="bchip" title="Inspo Boost this Contact">${amt(s) >= 0 ? "+" : ""}${amt(s)} boost</span>` : "";
  const head = `<h4>Contact · column ${i + 1}</h4><div class="vs"><div class="p">${esc(CN(A.c.id).name)}<b>${inspOf(g, a, A)}</b>${chip(a)}</div><span>vs</span><div class="p">${esc(CN(O.c.id).name)}<b>${inspOf(g, o, O)}</b>${chip(o)}</div></div>`;
  if (bs == null || g.pick) return head + `<p style="margin:0;font-size:13px">Resolving effects…</p>`;
  const r = other(bs), who = s => NET && s === NET.seat ? "You" : esc(nameOf(s));
  const note = b.flips[r] ? `<p class="oppboost">${who(r)} boosted ${amt(r) >= 0 ? "+" : ""}${amt(r)} (${scn(b.flips[r])} flipped).</p>`
    : bs === o ? `<p class="oppboost">${who(r)} didn't boost.</p>` : "";
  if (!canAct(bs)) return head + note + `<p style="margin:0;font-size:13px">${esc(nameOf(bs))} is choosing Inspo Boosts…</p>`;
  const can = boostable(g, bs), last = bs === o || g.p[o].empty || !boostable(g, o);
  const label = last ? "Resolve Contact" : b.flips[bs] ? "Done boosting" : "No boost";
  const help = can ? `Inspo Boost: click a highlighted face-up Scene to flip it (only Scenes that can boost ${esc(CN((bs === a ? A : O).c.id).name)}). Each boost applies right away.${bs === a && !last ? ` ${esc(nameOf(o))} boosts after you, and you can't add more once they start.` : ""}` : `You have no Inspo Boost that can boost ${esc(CN((bs === a ? A : O).c.id).name)}.`;
  const undo = canUndoBoost(g, bs) ? `<button class="sbtn undoboost" data-do="undoboost" title="Take back your last Inspo Boost (only until you hand over)">↶ Undo last boost</button>` : "";
  return head + note + `<p style="margin:0 0 8px;font-size:12px">${help}</p><div class="boostrow"><button class="sbtn go bigbtn" data-do="contact">${label}</button>${undo}</div>`;
}
function selActions() {
  if (!SEL || !G) return "";
  const g = G, L = locate(g, SEL); if (!L || !canAct(L.s)) return "";
  const c = CN(L.card.id);
  const b = (a, label, dis, cls) => `<button class="sbtn ${cls || "sm"}" data-sel="${a}" ${dis ? "disabled" : ""}>${label}</button>`;
  const main = [], more = []; let hint = "";
  const myMain = g.active === L.s && g.phase === "main" && !g.pick && !g.pay;
  if (L.z === "hand") {
    const cost = costOf(g, L.s, L.card);
    if (["character", "event"].includes(c.type)) main.push(b("play", `Play · ${cost} Harmony`, !myMain, "go bigbtn"));
    if (c.type === "character" && myMain) hint = "Or tap a glowing empty slot, or drag the card onto the board.";
    if (c.type === "item") hint = myMain ? `Tap one of your glowing Characters to adorn it (${cost} Harmony).` : "Items are played in your Main Phase onto one of your Characters.";
    if (!myMain && c.type !== "item") hint = g.active === L.s ? "Finish the current step first." : "You can play cards in your own Main Phase.";
    more.push(b("plan", "Make a Plan"), b("rest", "Discard"), b("top", "Top of deck"), b("bottom", "Bottom of deck"));
  } else if (L.z === "adv") {
    const why = {}; for (const k of ["tap", "act", "dact"]) if (abilOps(g, L.slot, k).length) why[k] = abilBlock(g, L.s, L.col, k);
    const tapLabel = abilOps(g, L.slot, "tap").some(o => o.t === "removetreat") ? "Use [Tap, Remove Treat] ability" : "Use [Tap] ability";
    if ("tap" in why) main.push(b("tapab", L.slot.tapped ? "Ability used (tapped)" : tapLabel, !!why.tap, "go bigbtn"));
    if ("act" in why) main.push(b("actab", "Use [Remove Treat] ability", !!why.act, "go bigbtn"));
    if ("dact" in why) main.push(b("dactab", "Use [Discard] ability", !!why.dact, "go bigbtn"));
    const firstWhy = Object.values(why).find(Boolean);
    if (main.length && firstWhy && Object.values(why).every(Boolean)) hint = firstWhy;
    if (hasTok(L.slot, "Present") && freeOk()) more.push(b("unwrap", "Unwrap Present", g.phase === "over" || !!g.pick, "go bigbtn"));
    if (!main.length && freeOk()) hint = "Tap an empty slot on your side to move this Character.";
    more.push(b("plus", "+1 Insp"), b("minus", "−1 Insp"), b("treat", L.slot.tok.Treat ? "Remove Treat" : "Add Treat"), b("tap", L.slot.tapped ? "Untap" : "Tap"),
      b("left", "Move ◀"), b("right", "Move ▶"), b("hand", "Return to hand"), b("retire", "Retire"));
  } else if (L.z === "item") more.push(b("rest", "Send to Retirement"), b("hand", "Return to hand"));
  else if (L.z === "scenes") { const p = parse(L.card.id); if (p.explore.length) main.push(b("explore", "Use [Explore]", L.card.f, "go bigbtn")); more.push(b("tap", L.card.t ? "Untap" : "Tap"), b("flip", L.card.f ? "Turn face-up" : "Turn face-down"), b("rest", "Send to Retirement")); }
  else if (L.z === "rest") more.push(b("hand", "To hand"), b("bottom", "Bottom of deck"), c.type === "character" ? b("toadv", "Put in play") : "");
  if (!freeOk()) more.length = 0;
  if (!main.length && !more.length) return "";
  const moreHtml = more.length ? (main.length || hint ? `<details class="more" ${SET.moreOpen ? "open" : ""}><summary>More actions</summary><div class="acts">${more.join("")}</div></details>` : `<div class="acts">${more.join("")}</div>`) : "";
  return `${main.length ? `<div class="mainacts">${main.join("")}</div>` : ""}${hint ? `<p class="hint">${hint}</p>` : ""}${moreHtml}`;
}
/* Where the selected card can go with a tap (empty slots for a Character, your Characters for an Item). */
function tapTargets() {
  const out = new Set(); if (!SEL || !G || G.pick || G.pay || G.winner != null) return out;
  const g = G, L = locate(g, SEL); if (!L || !canAct(L.s)) return out;
  const c = CN(L.card.id), P = g.p[L.s], myMain = g.active === L.s && g.phase === "main";
  if (L.z === "hand" && myMain && c.type === "character") P.adv.forEach((x, i) => { if (!x) out.add(`adv:${L.s}:${i}`); });
  if (L.z === "hand" && myMain && c.type === "item") P.adv.forEach((x, i) => { if (x) out.add(`adv:${L.s}:${i}`); });
  if (L.z === "adv" && freeOk()) P.adv.forEach((x, i) => { if (!x) out.add(`adv:${L.s}:${i}`); });
  if ((L.z === "rest") && c.type === "character" && freeOk()) P.adv.forEach((x, i) => { if (!x) out.add(`adv:${L.s}:${i}`); });
  return out;
}
function boardHtml() {
  const g = G, me = viewSeat(), opp = other(me);
  const pk = phaseKey(g);
  const rv = g.reveal, rvHead = !rv ? "" : rv.kind === "pre" || rv.pre ? `${esc(nameOf(rv.seat))}'s Stage ${STAGES[rv.stage || 0]} Plan was Intervened: Pre-plan!`
    : rv.kind === "plan" ? `${esc(nameOf(rv.seat))}'s Stage ${STAGES[rv.stage || 0]} Plan was Intervened. It goes back to their hand.`
    : rv.kind === "preblocked" ? `${esc(nameOf(rv.seat))}'s Stage ${STAGES[rv.stage || 0]} Plan was Intervened. Its Pre-plan was blocked; it goes to the Retirement Area.`
    : rv.kind === "removed" ? `${esc(nameOf(rv.seat))}'s Stage ${STAGES[rv.stage || 0]} Plan was Removed`
    : rv.kind === "hand" ? `${esc(nameOf(rv.seat))} revealed a card from their hand`
    : rv.kind === "top" ? `${esc(nameOf(rv.seat))} revealed the top card` : `${esc(nameOf(rv.seat))} played`;
  // The card's picture already shows its name and text, so the popup only adds what happened. It pops in once (not
  // again on every redraw while it's up), and the × closes it early.
  const rvOn = rvLeft(rv) > 0, rvFresh = rvOn && rv.ts !== RV_SEEN;
  if (rvOn) RV_SEEN = rv.ts;
  const reveal = rvOn ? `<div class="reveal ${rvFresh ? "fresh" : ""}" role="status"><button class="rv-x" data-do="closereveal" aria-label="Close" title="Close">×</button><div class="sc" data-hover="${esc(rv.id)}">${art(rv.id)}</div><div><b>${rvHead}</b>${CN(rv.id).img ? "" : `<div style="font-family:var(--f-display);font-size:18px">${esc(CN(rv.id).name)}</div><p>${esc(txt(CN(rv.id)))}</p>`}</div></div>` : "";
  const roomInfo = NET ? ` · Room <b class="mono">${esc(NET.code)}</b>` : g.goldfish ? " · Practice" : " · Solo";
  const link = NET && NET.p2p ? (NET.seat === 1 ? (NET.p2p.conn ? `<span class="netchip ok">Connected</span>` : `<button class="sbtn sm go" data-do="reconnect">Reconnect</button>`) : (NET.p2p.conn ? `<span class="netchip ok">Connected</span>` : `<span class="netchip warn">Opponent offline</span>`)) : "";
  TT = tapTargets();
  const inspOff = inspHidden();
  const phone = PHONE.matches, side = sideCol();
  const hp = pickSet(), hc = chosenSet();
  return `<div class="sim-full ${inspOff ? "insp-off" : ""} ${upright() ? "upright" : ""} ${phone ? "phone" : ""}" style="--scale:${SET.size}">
    <div class="sim-bar"><button class="sbtn sm" data-do="leave" aria-label="Leave the table">← Leave</button><span class="who">${esc(nameOf(me))} vs ${esc(nameOf(opp))}${roomInfo}</span>${link}<span class="sp"></span>
      <button class="sbtn sm insptog" data-do="insp" aria-pressed="${!inspOff}" title="Show or hide the Card details panel">${inspOff ? "▸ Details" : "◂ Details"}</button>
      ${!NET && !g.tut ? `<button class="sbtn sm" data-do="undo" ${HIST.length ? "" : "disabled"} aria-label="Undo">↶ Undo</button>` : ""}<button class="sbtn sm" data-do="menu" aria-haspopup="dialog">☰ Menu</button></div>
    <aside class="sim-insp" aria-label="Card details"><div class="insp-c" id="sim-inspc">${inspHtml()}</div>${side ? selBoxHtml("box selbox") + logBoxHtml(me) : ""}</aside>
    <div class="sim-board" style="${bgCss("board", SET.board)}">
      ${sideHtml(opp, true)}
      <div class="midline" data-drop="play"><span class="turninfo">Turn ${g.turn || "–"} · ${g.winner != null ? "Game over" : g.active === me ? "Your turn" : esc(nameOf(g.active))}</span>
        <div class="phases">${PHASES.map(([k, l]) => `<span class="${k === pk ? "on" : ""}">${l}</span>`).join("")}</div>
        <span class="harm" title="Untapped Scenes you can spend">Harmony <b>${harmony(g, me)}</b></span><span class="harm opp-h">Rival <b>${harmony(g, opp)}</b></span></div>
      ${sideHtml(me, false)}
      ${reveal}
      ${pickPanelHtml(me)}
      ${clashHtml(me)}
      ${decideHtml()}
      ${mullHtml()}
      ${unwrapHtml()}
      ${g.winner != null ? `<div class="banner-win"><div><h2>${g.winner === me ? "You win!" : esc(nameOf(g.winner)) + " wins"}</h2><p>${esc((g.log.filter(l => l.m.startsWith("🏆")).pop() || {m: ""}).m.replace("🏆 ", ""))}</p>${g.match ? `<p class="match-score">${matchLine(g)}</p>` : ""}<div class="acts" style="justify-content:center;margin-top:12px"><button class="sbtn go" data-do="rematch">${rematchLabel(g)}</button><button class="sbtn" data-do="leave">Leave table</button></div></div></div>` : ""}
    </div>
    <div class="sim-hand" data-drop="hand:${me}" style="--n:${g.p[me].hand.length}">${!g.p[me].hand.length ? `<span class="hint">Your hand is empty.</span>` : covered() || (decideAnim(g) && !NET) || g.phase === "decide" && !NET ? handView(g.p[me]).map(c => cardHtml(c, me, {face: false})).join("") : handView(g.p[me]).map(c => { const why = g.phase === "main" && g.active === me && !g.pick && !g.q.length ? playBlock(g, me, c) : null;
        const ref = `hand:${me}:${c.u}`;
        return cardHtml(c, me, {drag: true, ref, cls: (g.phase === "discard" && g.active === me || hp.has(ref) ? "drop-ok" : "") + (hc.has(ref) ? " picked" : "") + (why ? " cant" : ""), title: why || ""}); }).join("")}</div>
    ${dockHtml(me, phone || side ? "" : selBoxHtml("pbox selpbox"))}${phone ? peekHtml() : ""}
    ${g.tut && TUT ? tutHtml() : ""}
    ${covered() && !(clashLeft(g.clash) > 0) ? `<div class="handoff" role="dialog" aria-modal="true" aria-label="Pass the device"><div><span class="ho-ico" aria-hidden="true">⇄</span><h2>${esc(nameOf(me))}</h2><p>Hand the device to ${esc(nameOf(me))}. Their cards stay hidden until they tap below.</p><button class="sbtn go bigbtn" data-do="showhand">Show ${esc(nameOf(me))}'s cards</button></div></div>` : ""}
    <div class="rotate-msg"><div><div class="rot-ico" aria-hidden="true">⟲</div>${upright() ? "<b>Turn your phone upright</b><span>The table is laid out for holding the phone upright.</span>" : "<b>Turn your phone sideways</b><span>The table is laid out for landscape.</span>"}</div></div>
  </div>`;
}
function render() {
  pubSync(); roomFloat();
  const r = root(); if (!r || !SHOWN) return;
  setOrientation(G ? (upright() ? "portrait" : "landscape") : null);
  if (!G) { r.innerHTML = lobbyHtml(); bindLobby(); if (!NET) startLobbyPoll(); return; }
  if (G.tut) tutCheck();
  const before = new Map();
  if (SET.anim) $$("[data-u]", r).forEach(el => { const u = el.dataset.u; if (u) before.set(u, el.getBoundingClientRect()); });
  // The game log follows the newest line: it jumps to the bottom whenever something new is logged, and otherwise stays
  // where it was (so reading back through it isn't interrupted by unrelated redraws).
  const logEl = $("#sim-log"), logTop = logEl ? logEl.scrollTop : 0, logN = G.log.length;
  const followLog = !logEl || logN !== render.logN || logEl.scrollTop + logEl.clientHeight >= logEl.scrollHeight - 20;
  render.logN = logN;
  r.innerHTML = boardHtml();
  tutHighlight();
  const logScroll = () => { const l = $("#sim-log"); if (l) l.scrollTop = followLog ? l.scrollHeight : logTop; };
  logScroll();
  fitBoard();
  logScroll();  // the column can change height once the table is sized
  requestAnimationFrame(logScroll);  // before the cards start sliding: the slide offsets would count as overflow and shrink the table
  // and again once the slides finish and pictures and labels have settled (they can widen a row after the first measure)
  clearTimeout(render.ft); render.ft = setTimeout(() => { fitBoard(); if (followLog) logScroll(); }, 420);
  if (SET.anim && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
    $$("[data-u]", r).forEach(el => {
      const prev = before.get(el.dataset.u); if (!prev) return;
      const now = el.getBoundingClientRect(); const dx = prev.left - now.left, dy = prev.top - now.top;
      if (Math.abs(dx) > 2 || Math.abs(dy) > 2) el.animate([{translate: `${dx}px ${dy}px`}, {translate: "0 0"}], {duration: 260, easing: "cubic-bezier(.2,.8,.2,1)"});
    });
  }
  if (decideAnim(G)) { clearTimeout(render.dt); render.dt = setTimeout(render, DECIDE_MS + 100 - (Date.now() - G.decide.ts)); }
  if (rvLeft(G.reveal) > 0) { clearTimeout(render.rt); render.rt = setTimeout(render, rvLeft(G.reveal) + 100); }
  if (clashLeft(G.clash) > 0) { clearTimeout(render.ct); render.ct = setTimeout(render, clashLeft(G.clash) + 60); }
}

/* Size the cards to the screen. The CSS gives a first guess from the window size; this measures what the board really
   needs at that size and rescales every card (through --scale) until both players' sides exactly fill the space
   between the top bar and the hand, whatever the phone or window. Phones and small windows grow or shrink to fill;
   big desktop windows only shrink when something wouldn't fit, and otherwise keep the Card size setting. */
let FIT = 1;
// Card details panel: hidden by default on small landscape phones (it would leave the board too narrow), until the
// player opens or closes it themselves with the Details button.
const NARROW = matchMedia("(max-height: 560px) and (max-width: 719px)");
const inspHidden = () => SET.inspOff !== undefined ? SET.inspOff : NARROW.matches;
NARROW.addEventListener("change", () => { if (SET.inspOff === undefined && G && SHOWN) render(); });
const COMPACT = matchMedia("(max-height: 560px)");
// Phones (held either way) and other small touch screens: hold a card to read it, Scenes as a counter.
const PHONE = matchMedia("(max-height: 560px), (pointer: coarse) and (max-width: 820px)");
PHONE.addEventListener("change", () => { if (G && SHOWN) render(); });
SLIM.addEventListener("change", () => { if (G && SHOWN) render(); });
// The upright table (phones only): opponent at the top, your three columns in the middle, hand at the bottom.
const UPRIGHT_OK = matchMedia("(pointer: coarse)");
// Phones always play upright (the apps lock the screen that way). Tablets keep the sideways table: a touch screen
// whose short side is 600px or more isn't a phone.
const upright = () => UPRIGHT_OK.matches && Math.min(screen.width, screen.height) < 600;
const FIT_FILL = matchMedia("(pointer: coarse), (max-height: 560px), (max-width: 760px)");
function fitNeed(full) {
  const b = full.querySelector(".sim-board"); if (!b) return null;
  const parts = [...b.children].filter(e => e.matches(".side, .midline"));
  const availH = b.clientHeight, availW = b.clientWidth;
  if (!parts.length || !availH || !availW) return null;
  // Width: the normal layout already squeezes labels and gaps, so only real overflow counts (a few pixels are badges
  // that stick out on purpose; the Story row's grid column always grows to fit it).
  let rW = Infinity;
  // Measured from the children's edges, since the rival's rows run right to left and spill off the left side, which
  // scrollWidth doesn't count.
  // On phones held sideways the Story shares its column with the Scene row, so it has to fit too.
  for (const e of b.querySelectorAll(":scope > .side, :scope > .side > .srow.adv, :scope > .side > .srow.mid" + (COMPACT.matches || upright() ? ", :scope > .side > .srow.storyrow" : ""))) {
    let lo = Infinity, hi = -Infinity;
    for (const k of e.children) { const r = k.getBoundingClientRect(); if (r.width) { lo = Math.min(lo, r.left); hi = Math.max(hi, r.right); } }
    const cs = getComputedStyle(e), need = Math.max(e.scrollWidth, hi - lo + parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight));
    if (need > e.clientWidth + 6) rW = Math.min(rW, e.clientWidth / need);
  }
  // A side can also push wider than the board itself (its rows won't shrink below their cards), which the per-row
  // check above can't see because the row grew with it.
  // (Only the sides: the turn bar's text doesn't scale with the cards, so shrinking them can't make it fit.)
  for (const e of parts) if (e.matches(".side") && e.offsetWidth > availW + 6) rW = Math.min(rW, availW / e.offsetWidth);
  // Height: each part at its natural height.
  b.classList.add("fit-measure");
  const needH = parts.reduce((a, e) => a + e.offsetHeight, 0);
  b.classList.remove("fit-measure");
  return Math.min(availH / needH, rW);
}
/* Android can leave the page zoomed in a little after the phone turns sideways (it keeps a zoom level from the upright
   page, and the apps can't pinch it back). The table then covers just the part of the page that's on screen, so
   nothing is cut off at the right or the bottom. */
function fitViewport(full) {
  const v = window.visualViewport, z = v && Math.abs(v.scale - 1) > 0.004;
  Object.assign(full.style, z ? {left: v.offsetLeft + "px", top: v.offsetTop + "px", width: v.width + "px", height: v.height + "px", right: "auto", bottom: "auto"}
    : {left: "", top: "", width: "", height: "", right: "", bottom: ""});
}
function fitBoard() {
  const full = $(".sim-full"); if (!full) return;
  fitViewport(full);
  const fill = FIT_FILL.matches, want = fill ? Math.min(1, SET.size) : SET.size;
  let f = FIT;
  for (let i = 0; i < 8; i++) {
    full.style.setProperty("--scale", f.toFixed(3));
    const r = fitNeed(full); if (!r) { placeDock(); return; }
    if (r >= 1 && r < 1.02) break;
    f = Math.min(3, Math.max(0.4, f * Math.min(r > 1 ? r : r * 0.995, 1.6)));
  }
  full.style.setProperty("--scale", f.toFixed(3));
  if (fitNeed(full) < 1) f *= 0.96;  // didn't settle: stay safely inside rather than clip a card
  FIT = f;
  full.style.setProperty("--scale", (fill ? f * want : Math.min(want, f)).toFixed(3));
  placeDock();
}
/* The next-step button sits at the right end of the turn bar (halfway down the table), and anything that needs an
   answer floats just above it: the CSS reads the bar's height from --midy. */
function placeDock() {
  const full = $(".sim-full"), ml = full && $(".midline", full); if (!ml) return;
  const fr = full.getBoundingClientRect(), mr = ml.getBoundingClientRect();
  full.style.setProperty("--midy", Math.round(mr.top - fr.top + mr.height / 2) + "px");
}
let fitT = 0, fitT2 = 0;
// Fit again once things settle: a big jump (a phone turning sideways) can switch layouts mid-measure.
const refit = () => { clearTimeout(fitT); clearTimeout(fitT2); fitT = setTimeout(fitBoard, 80); fitT2 = setTimeout(fitBoard, 600); };
addEventListener("resize", refit);
addEventListener("orientationchange", refit);
if (window.visualViewport) { visualViewport.addEventListener("resize", refit); visualViewport.addEventListener("scroll", refit); }
if (window.ResizeObserver) new ResizeObserver(refit).observe(document.documentElement);  // catches every size change
if (document.fonts && document.fonts.ready) document.fonts.ready.then(refit);  // label heights change once fonts arrive

/* ================= Lobby ================= */
function deckOptions() {
  const out = [];
  const B = H.getDeck();
  const n = o => Object.values(o || {}).reduce((a, b) => a + b, 0);
  if (B && (B.mc || n(B.main))) out.push({id: "builder", label: `Open in builder: ${B.name} (${n(B.main)}/${n(B.scene)}/${n(B.story)})`, deck: () => H.getDeck()});
  for (const d of (H.S.decks || [])) out.push({id: "saved:" + d.id, label: `My deck: ${d.name} (${n(d.main)}/${n(d.scene)}/${n(d.story)})`, deck: () => d});
  // Ready to play straight away: the official starter decks only (one per Main Character, not the "upgraded" fan lists).
  for (const d of starterDecks()) out.push({id: "sd:" + d.mcKey, label: `Starter deck: ${d.name.replace(/\s*Starter Deck.*$/i, "")}`,
    deck: () => ({name: d.name.replace(/\s*-\s*Official$/i, ""), mc: d.mcKey, main: Object.fromEntries(d.mainM), scene: Object.fromEntries(d.sceneM), story: Object.fromEntries(d.storyM)})});
  return out;
}
function starterDecks() {
  const by = new Map();
  for (const d of H.DECKS) if (d.legal && /Starter Deck - Official$/i.test(d.name || "") && !/upgrad/i.test(d.name) && !by.has(d.mcKey)) by.set(d.mcKey, d);
  return [...by.values()].sort((x, y) => x.mcKey.localeCompare(y.mcKey));
}
function deckCheck(d) {
  if (!d) return "Pick a deck.";
  const n = o => Object.values(o || {}).reduce((a, b) => a + b, 0);
  if (!d.mc) return "That deck has no Main Character.";
  if (Object.keys(d.story || {}).length !== 4) return "That deck needs a 4-card Story.";
  if (n(d.main) < 10) return "That deck's Main Deck is too small to play.";
  return null;
}
/* Best of three: the score line and what the rematch button starts. */
function matchLine(g) {
  const m = g.match; if (!m) return "";
  const done = matchOver(g);
  return ` ${done ? `<b>${esc(nameOf(m.wins[0] > m.wins[1] ? 0 : 1))} wins the match</b>` : `Game ${m.game} of ${m.bo}`}: ${esc(nameOf(0))} ${m.wins[0]}–${m.wins[1]} ${esc(nameOf(1))}.`;
}
function rematchLabel(g) { return g.match ? (matchOver(g) ? "New match" : `Game ${g.match.game + 1} (${esc(nameOf(other(g.winner)))} goes first)`) : "Rematch"; }
/* Lobby choices for who goes first and the match length. */
function firstSel(id, v, online) {
  v = v || "coin";
  const o = [["coin", "Coin toss"], ["rps", "Rock-paper-scissors"]].concat(online ? [["r", "Random"], ["0", "Me (host)"], ["1", "My friend"]] : [["r", "Random"], ["0", "Me"], ["1", "Opponent"]]);
  return `<select id="${id}">${o.map(([k, l]) => `<option value="${k}" ${k === v ? "selected" : ""}>${l}</option>`).join("")}</select>`;
}
function boSel(id, v) { return `<select id="${id}"><option value="1">Single game</option><option value="3" ${v === "3" ? "selected" : ""}>Best of three (loser goes first next game)</option></select>`; }
function firstOpts(fv, bo) {
  fv = fv || "coin";
  const decide = fv === "coin" || fv === "rps" ? fv : null;
  const first = fv === "0" || fv === "1" ? +fv : Math.random() < .5 ? 0 : 1;
  return {first, decide, match: bo === "3" ? {bo: 3, wins: [0, 0], game: 1, decide} : null};
}
function lobbyHtml() {
  const opts = deckOptions();
  const sel = (id, v) => `<select id="${id}">${opts.map(o => `<option value="${esc(o.id)}" ${o.id === v ? "selected" : ""}>${esc(o.label)}</option>`).join("")}</select>`;
  const name = SET.name || (H.S.me ? H.S.me.username : "");
  if (LOBBY.view === "wait" && NET) {
    const s0 = NET.seats && NET.seats[0], s1 = NET.seats && NET.seats[1];
    const status = NET.seat === 0 ? (s1 ? `<b>${esc(s1.name)}</b> joined with ${esc((s1.deck || {}).name || "a deck")}.` : NET.pub ? "Listed under <b>Public rooms</b>. Waiting for someone to join…" : "Waiting for your friend to join…") : `Joined <b>${esc((s0 || {}).name || "your friend")}</b>'s room.`;
    return `<div class="head"><div><h1>Online table</h1><p>${NET.seat === 0 ? (NET.pub ? "Your room is in the public list on everyone's Play page, so anyone can join it. You can also send a friend the code. Keep this page open." : "Send this room code to your friend. They open Play on the MLPTCG site or app, enter it under <b>Join with a code</b>, and press Join. Keep this page open while you play.") : "Connected. The host starts the game."}</p></div></div>
      <div class="lobby"><div class="pane"><div class="code">${esc(NET.code)}</div><p style="margin-top:8px">${status}</p>
      ${NET.seat === 0 ? `<div class="form" style="margin-top:10px"><label>Who goes first${firstSel("l-nfirst", LOBBY.first, true)}</label><label>Match${boSel("l-nbo", LOBBY.bo)}</label></div>` : ""}
      ${NET.seat === 0 ? `<div class="btnrow go-row"><button class="btn primary" id="l-startnet" ${s1 ? "" : "disabled"}>Start game</button><button class="btn" id="l-cancel">Cancel</button></div>` : `<p>Waiting for the host to start…</p><button class="btn" id="l-cancel">Leave</button>`}</div></div>`;
  }
  return `<div class="head"><div><h1>Play</h1><p>A full table for the MLP TCG: turn steps, Harmony, the Contact Phase, Plans and Story are handled for you, and card effects run automatically when the simulator can read them. Anything it can't read shows up as a prompt with the card text.</p></div>
      <div class="btnrow"><button class="btn" id="l-tutorial"><span class="lt-long">How to use the simulator</span><span class="lt-short">Tutorial</span></button><button class="btn" id="l-settings"><span class="lt-long">Table &amp; sleeves</span><span class="lt-short">Settings</span></button></div></div>
    <div class="seg ltabs" role="tablist" aria-label="Solo or online"><button data-ltab="solo" aria-pressed="${LOBBY.tab !== "online"}">Solo</button><button data-ltab="online" aria-pressed="${LOBBY.tab === "online"}">Online<span class="pubn" id="l-pubn">${pubCount()}</span></button></div>
    <div class="lobby" data-tab="${LOBBY.tab === "online" ? "online" : "solo"}">
      <div class="pane lp-solo"><h2>Solo</h2><p>Practice against an empty board, or play both sides yourself.</p>
        <div class="form"><label>Your deck${sel("l-deck", LOBBY.deck)}</label>
          <label>Opponent<select id="l-mode"><option value="goldfish">No opponent (practice draws and combos)</option><option value="both" ${LOBBY.mode === "both" ? "selected" : ""}>Play both sides (hot-seat)</option></select></label>
          <label id="l-odeck-l" ${LOBBY.mode === "both" ? "" : "hidden"}>Opponent deck${sel("l-odeck", LOBBY.odeck)}</label>
          <label id="l-first-l" ${LOBBY.mode === "both" ? "" : "hidden"}>Who goes first${firstSel("l-first", LOBBY.first)}</label>
          <label id="l-bo-l" ${LOBBY.mode === "both" ? "" : "hidden"}>Match${boSel("l-bo", LOBBY.bo)}</label>
          <div class="err" id="l-err"></div><button class="btn primary" id="l-solo">Start solo game</button></div></div>
      <div class="pane lp-online"><h2>Play online</h2><p>Play anyone, anywhere, from the MLPTCG site or app: open a public room that anyone can join, join one from the list, or make a private room and send a friend the code.${H.S.me && H.S.online ? " You can also challenge players signed in to your server." : ""}</p>
        <div class="form"><label>Your deck${sel("l-ndeck", LOBBY.ndeck)}</label>
          ${H.S.me && H.S.online && !H.S.cloud ? `<div id="l-online">${onlineHtml()}</div>` : ""}
          <label>Your name<input id="l-name" value="${esc(name)}" placeholder="Name shown at the table" ${H.S.me ? "readonly" : ""}></label>
          <div class="btnrow"><button class="btn primary" id="l-createpub">Create a public room</button><button class="btn" id="l-create">Private room (code only)</button></div>
          ${window.MLPCloud && MLPCloud.on() ? `<div class="pubrooms"><b>Public rooms</b><div id="l-pub">${pubHtml()}</div></div>` : ""}
          <div class="codewrap"><label for="l-code">Or join with a code</label><div class="coderow"><input id="l-code" placeholder="Room code" maxlength="5" autocapitalize="characters" autocomplete="off" class="codein"><button class="btn" id="l-join">Join</button></div></div>
          <div class="err" id="l-nerr"></div></div></div>
      <div class="pane lp-pay"><h2>Harmony payment</h2><p>How Scenes get tapped when you play a card.</p>
        <div class="seg" id="l-pay"><button data-v="auto" aria-pressed="${SET.autoPay}">Automatic</button><button data-v="manual" aria-pressed="${!SET.autoPay}">Manual (I tap Scenes)</button></div>
        <p style="margin-top:10px;font-size:13px">Automatic taps face-down Scenes first so face-up ones stay ready for Inspo Boost. Manual asks you to click the Scenes yourself before the card resolves.</p>
        <label class="check" style="margin-top:6px"><input type="checkbox" id="l-anim" ${SET.anim ? "checked" : ""}> Card animations</label></div>
    </div>`;
}
function bindLobby() {
  const segBind = (el, fn) => el && el.addEventListener("click", e => { const b = e.target.closest("button[data-v]"); if (!b) return; $$("button", el).forEach(x => x.setAttribute("aria-pressed", String(x === b))); fn(b.dataset.v); });
  const opt = id => deckOptions().find(o => o.id === id);
  const on = (id, ev, fn) => { const el = $("#" + id); if (el) el.addEventListener(ev, fn); };
  on("l-settings", "click", openSettings);
  on("l-mode", "change", e => { LOBBY.mode = e.target.value; ["#l-odeck-l", "#l-first-l", "#l-bo-l"].forEach(q => $(q).hidden = e.target.value !== "both"); });
  on("l-first", "change", e => LOBBY.first = e.target.value);
  on("l-bo", "change", e => LOBBY.bo = e.target.value);
  on("l-nfirst", "change", e => LOBBY.first = e.target.value);
  on("l-nbo", "change", e => LOBBY.bo = e.target.value);
  on("l-deck", "change", e => LOBBY.deck = e.target.value);
  on("l-odeck", "change", e => LOBBY.odeck = e.target.value);
  on("l-ndeck", "change", e => LOBBY.ndeck = e.target.value);
  segBind($("#l-pay"), v => { SET.autoPay = v === "auto"; saveSet(); });
  on("l-anim", "change", e => { SET.anim = e.target.checked; saveSet(); });
  on("l-solo", "click", () => {
    const o1 = opt($("#l-deck").value), d1 = o1 && o1.deck(); const err = deckCheck(d1); if (err) { $("#l-err").textContent = err; return; }
    const both = $("#l-mode").value === "both"; let d2 = null;
    if (both) { const o2 = opt($("#l-odeck").value); d2 = o2 && o2.deck(); const e2 = deckCheck(d2); if (e2) { $("#l-err").textContent = "Opponent: " + e2; return; } }
    const fo = firstOpts(LOBBY.first, LOBBY.bo);
    const me = H.S.me ? H.S.me.username : (SET.name || "Player 1");
    gate(() => {
      webLandscape();
      G = setupGame([d1, d2], [me, both ? "Player 2" : "Practice dummy"], both ? fo : {first: 0, goldfish: true});
      if (!both) { G.p[1].mull = false; }
      HIST = []; VIEW = 0; SEL = null; afterChange();
    });
  });
  on("l-tutorial", "click", () => startTutorial(null, true));
  const nameVal = () => { if (H.S.me) return H.S.me.username; const v = ($("#l-name").value || "").trim().slice(0, 24) || "Player"; SET.name = v; saveSet(); return v; };
  const host = pub => {
    const o = opt($("#l-ndeck").value), d = o && o.deck(); const err = deckCheck(d); if (err) { $("#l-nerr").textContent = err; return; }
    const nm = nameVal();
    gate(async () => {
      const b = $(pub ? "#l-createpub" : "#l-create"), was = b && b.textContent; if (b) { b.disabled = true; b.textContent = "Opening a room…"; }
      try { await p2pHost(nm, {name: d.name, mc: d.mc, main: d.main, scene: d.scene, story: d.story}); if (pub && NET && NET.seat === 0) { NET.pub = true; render(); } }
      catch (e) { const ne = $("#l-nerr"); if (ne) ne.textContent = e.message; else toast(e.message); if (b) { b.disabled = false; b.textContent = was; } }
    });
  };
  on("l-create", "click", () => host(false));
  on("l-createpub", "click", () => host(true));
  const join = (code, b) => {
    const o = opt($("#l-ndeck").value), d = o && o.deck(); const err = deckCheck(d); if (err) { $("#l-nerr").textContent = err; return; }
    if (!/^[A-Z2-9]{5}$/.test(code)) { $("#l-nerr").textContent = "Room codes have 5 characters."; return; }
    const nm = nameVal();
    gate(async () => {
      const was = b && b.textContent; if (b) { b.disabled = true; b.textContent = "Connecting…"; }
      try { await p2pJoin(code, nm, {name: d.name, mc: d.mc, main: d.main, scene: d.scene, story: d.story}); }
      catch (e) { const ne = $("#l-nerr"); if (ne) ne.textContent = e.message; else toast(e.message); if (b && b.isConnected) { b.disabled = false; b.textContent = was; } }
    });
  };
  on("l-join", "click", () => join(($("#l-code").value || "").trim().toUpperCase(), $("#l-join")));
  on("l-pub", "click", e => { const b = e.target.closest("[data-pub]"); if (b) join(b.dataset.pub, b); });
  on("l-cancel", "click", leave);
  on("l-startnet", "click", startNetGame);
  // Phones show one of Solo and Online at a time (the tabs only appear on narrow screens).
  for (const b of document.querySelectorAll("[data-ltab]")) b.addEventListener("click", () => {
    LOBBY.tab = b.dataset.ltab; const lb = document.querySelector(".lobby[data-tab]"); if (lb) lb.dataset.tab = LOBBY.tab;
    for (const x of document.querySelectorAll("[data-ltab]")) x.setAttribute("aria-pressed", String(x === b));
  });
}

/* ================= Public rooms =================
   A live list of rooms waiting for an opponent, on everyone's Play page (website, PC and phone apps alike). A public
   room's host lists it while it waits; it drops off the list once someone joins, the host cancels, or the host's page
   closes. Joining still goes device to device like any room; the list only shares the code, name and deck name. */
let PUB = null;
LOBBY.pub = null;
function pubSync() {
  const want = (SHOWN || (NET && NET.pub)) && !G && window.MLPCloud && MLPCloud.on();
  if (want && !PUB) { PUB = MLPCloud.roomBoard(list => { LOBBY.pub = list; renderPub(); }); }
  if (!want && PUB) { PUB.close(); PUB = null; LOBBY.pub = null; }
  if (!PUB) return;
  const N = NET, open = N && N.p2p && N.seat === 0 && N.pub && !(N.seats && N.seats[1]);
  if (open) PUB.track({code: N.code, name: String((N.seats[0] || {}).name || "Player").slice(0, 24), deck: String(((N.seats[0] || {}).deck || {}).name || "").slice(0, 48), proto: P2P_PROTO, ts: N.pubTs || (N.pubTs = Date.now())});
  else PUB.untrack();
}
function pubHtml() {
  const L = LOBBY.pub;
  if (!L) return `<p class="muted pubnote">Looking for open rooms…</p>`;
  const rows = L.filter(r => /^[A-Z2-9]{5}$/.test(String(r.code || ""))).sort((a, b) => (a.ts || 0) - (b.ts || 0)).slice(0, 30);
  if (!rows.length) return `<p class="muted pubnote">No open rooms right now. Create a public room and anyone can join it.</p>`;
  const ago = t => { const m = Math.max(0, Math.round((Date.now() - (+t || Date.now())) / 60000)); return m < 1 ? "just opened" : m === 1 ? "open 1 minute" : `open ${m} minutes`; };
  return rows.map(r => { const ok = r.proto === P2P_PROTO;
    return `<div class="saved"><div class="nm"><b>${esc(String(r.name || "Player").slice(0, 24))}</b><span>${esc(String(r.deck || "A deck").slice(0, 48))} · ${ok ? ago(r.ts) : "different version of MLPTCG"}</span></div><button class="btn small ${ok ? "primary" : ""}" data-pub="${esc(r.code)}" ${ok ? "" : "disabled"}>Join</button></div>`; }).join("");
}
function renderPub() { const el = $("#l-pub"); if (el) el.innerHTML = pubHtml(); const n = $("#l-pubn"); if (n) n.textContent = pubCount(); }
function pubCount() { const n = (LOBBY.pub || []).filter(r => r.proto === P2P_PROTO && /^[A-Z2-9]{5}$/.test(String(r.code || ""))).length; return n ? String(n) : ""; }

/* An open room doesn't keep you on the Play page. Elsewhere in the app a small floating box shows the room; when someone
   joins (or the host starts the game) it flashes, so you know to go back. */
let FLOAT_KEY = "";
function roomFloat() {
  let el = document.getElementById("room-float");
  const N = NET;
  if (!N || SHOWN) { if (el) el.remove(); FLOAT_KEY = ""; return; }
  const host = N.seat === 0, s0 = N.seats && N.seats[0], s1 = N.seats && N.seats[1];
  const key = G ? (G.winner != null ? "over" : "game") : host ? (s1 ? "joined" : "wait") : (N.lost ? "lost" : "guest");
  const ready = key === "joined" || key === "game";
  const title = {over: "Your online game is over", game: host ? "Your online game is on" : "The game has started!", joined: `${String((s1 || {}).name || "Someone").slice(0, 24)} joined your room!`,
    wait: "Your room is open", guest: `In ${String((s0 || {}).name || "a friend").slice(0, 24)}'s room`, lost: "Lost the connection to the room"}[key];
  const sub = {over: "Go back for a rematch or to leave the table.", game: "Your opponent is waiting at the table.", joined: "Go back and start the game.",
    wait: `Code ${N.code} · ${N.pub ? "listed in Public rooms" : "waiting for your friend"}`, guest: "Waiting for the host to start…", lost: "Go back to reconnect."}[key];
  if (!el) {
    el = document.createElement("div"); el.id = "room-float"; el.setAttribute("role", "status"); el.setAttribute("aria-live", "polite");
    el.addEventListener("click", e => {
      const b = e.target.closest("[data-rf]"); if (!b) return;
      if (b.dataset.rf === "go") location.hash = "play";
      else if (b.dataset.rf === "close") leave();
    });
    document.body.appendChild(el);
  }
  if (key !== FLOAT_KEY) {
    if (ready && FLOAT_KEY) { try { navigator.vibrate && navigator.vibrate([180, 90, 180]); } catch {} }
    FLOAT_KEY = key;
    el.className = "room-float" + (ready ? " ready" : "");
    el.innerHTML = `<span class="rf-dot" aria-hidden="true"></span><div class="rf-txt"><b>${esc(title)}</b><span>${esc(sub)}</span></div>
      <button class="btn small ${ready ? "primary" : ""}" data-rf="go">${ready ? "Go back" : "Open"}</button>${host && !G ? `<button class="btn small icon" data-rf="close" aria-label="Close the room" title="Close the room">✕</button>` : ""}`;
  }
}

/* ================= Signed-in lobby: online players, challenges, games in progress ================= */
let LP = null;
LOBBY.joined = {};
function onlineHtml() {
  const L = LOBBY.online;
  if (!L) return `<p class="muted" style="font-size:13px;margin:4px 0">Looking for signed-in players…</p>`;
  const rows = [];
  for (const c of L.incoming) rows.push(`<div class="saved"><div class="nm"><b>${esc(c.from)} challenged you</b><span>${esc(c.deck || "Their deck")}</span></div><button class="btn small primary" data-ch="accept" data-id="${esc(c.id)}">Accept</button><button class="btn small" data-ch="decline" data-id="${esc(c.id)}">Decline</button></div>`);
  for (const g of L.games) rows.push(`<div class="saved"><div class="nm"><b>Game vs ${esc(g.opponent || "…")}</b><span>${g.started ? "Turn " + g.turn : "Starting"} · room ${esc(g.code)}</span></div><button class="btn small primary" data-ch="resume" data-code="${esc(g.code)}" data-seat="${g.seat}" data-token="${esc(g.token)}">Resume</button></div>`);
  for (const o of L.outgoing.filter(o => o.status === "pending" || o.status === "declined")) rows.push(`<div class="saved"><div class="nm"><b>${o.status === "pending" ? "Waiting for " + esc(o.to) + "…" : esc(o.to) + " declined"}</b><span>${o.status === "pending" ? "Challenge sent" : "Try someone else"}</span></div>${o.status === "pending" ? `<button class="btn small" data-ch="cancel" data-id="${esc(o.id)}">Cancel</button>` : ""}</div>`);
  const busy = new Set(L.outgoing.filter(o => o.status === "pending").map(o => o.to));
  const people = L.online.map(p => `<div class="saved"><div class="nm"><b>${esc(p.name)}</b><span>Online now</span></div><button class="btn small" data-ch="challenge" data-to="${p.id}" ${busy.has(p.name) ? "disabled" : ""}>${busy.has(p.name) ? "Challenged" : "Challenge"}</button></div>`).join("");
  return `<div style="display:flex;flex-direction:column;gap:6px;margin:4px 0 6px">${rows.join("")}<b style="font-size:13px;margin-top:4px">Signed-in players online</b>${people || `<p class="muted" style="font-size:13px;margin:0">Nobody else is online. Friends appear here when they open Play while signed in.</p>`}</div>`;
}
function renderOnline() { const el = $("#l-online"); if (el) el.innerHTML = onlineHtml(); }
function stopLobbyPoll() { if (LP) LP.alive = false; LP = null; }
function startLobbyPoll() {
  if (LP || !H.S.me || H.S.cloud || !SHOWN || G || NET) return;
  const my = LP = {ver: -1, alive: true};
  (async () => {
    while (LP === my && my.alive && SHOWN && !G && !NET && H.S.me) {
      try {
        const r = await net("GET", `/lobby?since=${my.ver}`);
        if (LP !== my || !my.alive) return;
        if (r.status === 200) {
          my.ver = r.json.version; LOBBY.online = r.json; renderOnline();
          const acc = r.json.outgoing.find(o => o.status === "accepted" && o.room && !LOBBY.joined[o.room] && r.json.games.some(g => g.code === o.room && !g.started));
          if (acc) { enterRoom(acc.room, acc.token, 0, true); return; }
        } else await sleep(3000);
      } catch { await sleep(3000); }
    }
    if (LP === my) LP = null;
  })();
}
function enterRoom(code, token, seat, auto) {
  stopLobbyPoll();
  LOBBY.joined[code] = 1;
  NET = {code, token, seat: +seat, version: -1, alive: true, auto: !!auto}; G = null; LOBBY.view = "wait"; render(); poll();
}
async function startNetGame() {
  if (!NET || NET.starting) return; const s = NET.seats || []; if (!s[0] || !s[1]) return;
  if (NET.p2p) {
    if (NET.seat !== 0) return;
    G = setupGame([s[0].deck, s[1].deck], [s[0].name, s[1].name], {...firstOpts(LOBBY.first, LOBBY.bo, true), sleeves: [SET.sleeve === "custom" ? "berry" : SET.sleeve, "teal"]});
    NET.version++; HIST = []; SEL = null; webLandscape(); p2pBroadcast(); render(); return;
  }
  NET.starting = true;
  const g = setupGame([s[0].deck, s[1].deck], [s[0].name, s[1].name], {...firstOpts(LOBBY.first, LOBBY.bo, true), sleeves: [SET.sleeve === "custom" ? "berry" : SET.sleeve, "teal"]});
  const r = await net("PUT", "/rooms/" + NET.code, {token: NET.token, base: NET.version, state: g});
  if (r.status === 200) { G = g; NET.version = r.json.version; render(); } else { NET.starting = false; if (r.status !== 409) toast(r.json.error || "Couldn't start; try again."); }
}
document.addEventListener("click", async e => {
  const b = e.target.closest("#sim-root [data-ch]"); if (!b || G) return;
  const act = b.dataset.ch;
  const deck = () => { const o = deckOptions().find(x => x.id === ($("#l-ndeck") || {}).value); const d = o && o.deck(); const err = deckCheck(d); if (err) { const ne = $("#l-nerr"); if (ne) ne.textContent = err; return null; } return {name: d.name, mc: d.mc, main: d.main, scene: d.scene, story: d.story}; };
  if (act === "challenge") { const d = deck(); if (!d) return; const to = +b.dataset.to; gate(async () => { b.disabled = true; const r = await net("POST", "/challenges", {to, deck: d}); if (r.status !== 200) toast(r.json.error || "Couldn't send the challenge."); else toast("Challenge sent"); }); }
  if (act === "accept") { const d = deck(); if (!d) return; const id = b.dataset.id; gate(async () => { const r = await net("POST", `/challenges/${id}/accept`, {deck: d}); if (r.status === 200) enterRoom(r.json.code, r.json.token, r.json.seat, false); else toast(r.json.error || "Couldn't accept."); }); }
  if (act === "decline" || act === "cancel") await net("POST", `/challenges/${b.dataset.id}/${act}`, {});
  if (act === "resume") enterRoom(b.dataset.code, b.dataset.token, b.dataset.seat, false);
});

/* ================= Settings ================= */
function openSettings() {
  const sw = (which, list, cur, cls) => `<div class="swatches ${cls || ""}" data-which="${which}">${Object.entries(list).map(([k, [n, css]]) => `<button aria-pressed="${k === cur}" data-v="${k}" style="background:${css}" title="${esc(n)}">${cls ? "" : esc(n)}</button>`).join("")}<button aria-pressed="${cur === "custom"}" data-v="custom" style="${CUSTOM[which] ? `background:url('${CUSTOM[which]}') center/cover` : "background:#444"}" title="Your image">${CUSTOM[which] ? "" : "Upload"}</button></div><input type="file" accept="image/*" hidden data-up="${which}">`;
  openModal(`<h2 style="font-size:20px">Table &amp; sleeves</h2>
    <div class="setrow"><b>Table background</b>${sw("board", MATS, SET.board)}</div>
    <div class="setrow"><b>Your playmat</b>${sw("mat", MATS, SET.mat)}</div>
    <div class="setrow"><b>Opponent's playmat</b>${sw("oppMat", MATS, SET.oppMat)}</div>
    <div class="setrow"><b>Card sleeves</b>${sw("sleeve", SLEEVES, SET.sleeve, "sleeves")}</div>
    <div class="setrow"><b>Card size</b><input type="range" id="st-size" min="0.8" max="1.3" step="0.05" value="${SET.size}" style="width:100%"></div>
    <div class="setrow"><b>Harmony payment</b><div class="seg" id="st-pay"><button data-v="auto" aria-pressed="${SET.autoPay}">Automatic</button><button data-v="manual" aria-pressed="${!SET.autoPay}">Manual</button></div></div>
    <label class="check"><input type="checkbox" id="st-follow" ${SET.follow ? "checked" : ""}> Hot-seat: turn the board to whoever is acting</label><br>
    <label class="check"><input type="checkbox" id="st-anim" ${SET.anim ? "checked" : ""}> Card animations</label><br>
    <label class="check"><input type="checkbox" id="st-sandbox" ${SET.sandbox ? "checked" : ""}> Sandbox tools: draw, search and move cards by hand at any time (games on this device only)</label>
    <p class="muted" style="font-size:12px">Uploaded images stay on this device. Online opponents see your sleeve colour, not your uploaded image.</p>
    <div class="btnrow" style="justify-content:flex-end"><button class="btn primary" data-close>Done</button></div>`);
  const box = $(".modal .box");
  box.addEventListener("click", async e => {
    const b = e.target.closest(".swatches button"); if (!b) return;
    const which = b.parentElement.dataset.which, v = b.dataset.v;
    if (v === "custom" && !CUSTOM[which]) { $(`[data-up="${which}"]`, box).click(); return; }
    SET[which] = v; saveSet(); $$("button", b.parentElement).forEach(x => x.setAttribute("aria-pressed", String(x === b))); render();
  });
  box.addEventListener("dblclick", e => { const b = e.target.closest('.swatches button[data-v="custom"]'); if (b) $(`[data-up="${b.parentElement.dataset.which}"]`, box).click(); });
  $$("[data-up]", box).forEach(inp => inp.addEventListener("change", async () => {
    const f = inp.files[0]; if (!f) return;
    if (f.size > 8e6) { toast("Pick an image under 8 MB"); return; }
    const which = inp.dataset.up; await idb.set("img-" + which, f); await loadCustom(); SET[which] = "custom"; saveSet(); closeLayer(); openSettings(); render();
  }));
  $("#st-size").addEventListener("input", e => { SET.size = +e.target.value; saveSet(); render(); });
  $("#st-pay").addEventListener("click", e => { const b = e.target.closest("button[data-v]"); if (!b) return; SET.autoPay = b.dataset.v === "auto"; saveSet(); $$("#st-pay button").forEach(x => x.setAttribute("aria-pressed", String(x === b))); });
  $("#st-follow").addEventListener("change", e => { SET.follow = e.target.checked; saveSet(); render(); });
  $("#st-anim").addEventListener("change", e => { SET.anim = e.target.checked; saveSet(); });
  $("#st-sandbox").addEventListener("change", e => { SET.sandbox = e.target.checked; saveSet(); render(); });
}

/* ================= Interaction ================= */
function pickModal(title, cards, owner, actions, after) {
  const g = G;
  openModal(`<h2 style="font-size:18px;margin-bottom:8px">${esc(title)}</h2><div class="pickgrid">${cards.length ? cards.map(c => `<div class="pk">${art(c.id)}<small title="${esc(CN(c.id).name)}">${esc(CN(c.id).name)}</small><div class="acts">${actions.filter(a => !a.ok || a.ok(c)).map(a => `<button class="btn" data-pa="${a.k}" data-u="${esc(c.u)}">${esc(a.label)}</button>`).join("")}</div></div>`).join("") : `<p class="muted">Nothing here.</p>`}</div><div class="btnrow" style="margin-top:10px;justify-content:flex-end"><button class="btn primary" data-close>Done</button></div>`);
  $(".modal .box").addEventListener("click", e => {
    const b = e.target.closest("[data-pa]"); if (!b) return;
    const a = actions.find(x => x.k === b.dataset.pa); const u = b.dataset.u;
    commit(gg => a.fn(gg, u)); b.closest(".pk").remove();
    if (after) after();
  });
  $(".modal .box").addEventListener("mouseover", e => { const pk = e.target.closest(".pk"); if (!pk) return; });
}
function moveTo(g, u, seat, where) {
  const d = detach(g, u); if (!d) return "Card not found.";
  const P = g.p[seat], nm = CN(d.card.id).name;
  if (d.from.z === "adv" && where !== "adv") { /* leaving play: Treats vanish, Farewell only on Retire */ }
  if (where === "hand") { P.hand.push(d.card); log(g, seat, `${nm} → hand.`); }
  else if (where === "rest") { P.rest.push(d.card); log(g, seat, `${nm} → Retirement Area.`); if (d.from.z === "adv") queue(g, d.from.s, d.card, "farewell"); }
  else if (where === "top") { P.main.push(d.card); log(g, seat, `Put a card on top of the deck.`); }
  else if (where === "bottom") { P.main.unshift(d.card); log(g, seat, `Put a card on the bottom of the deck.`); }
  else if (where === "plan") { let i = -1; for (let k = 3; k >= 0; k--) if (!P.plans[k]) { i = k; break; } if (i < 0) { P.hand.push(d.card); return "Every Stage already has a Plan."; } P.plans[i] = d.card; log(g, seat, `Made a Plan on Stage ${STAGES[i]}.`); }
  else if (where === "scenes") { d.card.t = false; d.card.f = false; P.scenes.push(d.card); }
  return null;
}
function onDrop(u, target, aim) {
  const g = G; const L = locate(g, u); if (!L) return;
  const [kind, s, col] = target.split(":"); const seat = s != null ? +s : L.s;
  if (!canAct(L.s)) return;
  if (kind === "adv") {
    if (seat !== L.s) { toast("Play cards on your own side."); return; }
    if (L.z === "hand") { if (g.active !== seat || g.phase !== "main") { toast("You can play cards in your Main Phase."); return; } commit(gg => playCard(gg, seat, u, +col)); return; }
    if (!freeOk()) { toast(FREE_MSG); return; }
    if (L.z === "adv" && !g.p[seat].adv[+col]) { commit(gg => { const P = gg.p[seat]; const sl = P.adv[L.col]; P.adv[L.col] = null; P.adv[+col] = sl; log(gg, seat, `${CN(sl.c.id).name} moved.`); movedSlot(gg, seat, sl); }); return; }
    if ((L.z === "rest" || L.z === "res") && CN(L.card.id).type === "character" && !g.p[seat].adv[+col]) { commit(gg => { const d = detach(gg, u); gg.p[seat].adv[+col] = newSlot(d.card); log(gg, seat, `${CN(d.card.id).name} put into play.`); }); return; }
    return;
  }
  if (kind === "play") {
    if (L.z !== "hand") return;
    if (g.active !== L.s || g.phase !== "main") { toast("You can play cards in your Main Phase."); return; }
    commit(gg => playCard(gg, L.s, u, aim || null)); return;
  }
  if (!freeOk()) { if (!(kind === "hand" && L.z === "hand")) toast(FREE_MSG); return; }
  if (kind === "hand") { if (L.z !== "hand") commit(gg => moveTo(gg, u, L.s, "hand")); return; }
  if (kind === "rest") { if (L.z === "adv") commit(gg => { retireSlot(gg, L.s, L.col, "effect"); }); else commit(gg => moveTo(gg, u, L.s, "rest")); return; }
  if (kind === "deck") { commit(gg => moveTo(gg, u, L.s, "top")); return; }
  if (kind === "plan") { if (L.z === "hand") commit(gg => moveTo(gg, u, L.s, "plan")); return; }
  if (kind === "scenes") { if (CN(L.card.id).type === "scene" && L.z !== "scenes") commit(gg => moveTo(gg, u, L.s, "scenes")); return; }
}
function onCardClick(el) {
  const g = G; const u = el.dataset.u; const ref = el.dataset.ref || (el.closest("[data-ref]") || {}).dataset?.ref;
  if (el.dataset.id) { PREVIEW = el.dataset.id; PREVIEW_U = el.dataset.u || null; paintPreview(); }
  if (g.pick && g.pick.kind === "pick" && canAct(g.pick.owner) && ref) {
    const r = refOf(ref);
    if (g.pick.cand.some(x => refKey(x) === refKey(r))) { commit(gg => resolvePick(gg, r)); return; }
  }
  const L = u ? locate(g, u) : null;
  if (g.pay && L && L.z === "scenes" && L.s === g.pay.seat && canAct(L.s)) {
    commit(gg => { const pay = gg.pay, sc = gg.p[pay.seat].scenes.find(x => x.u === u); if (!sc) return;
      if (sc.t && pay.tapped.includes(u)) { sc.t = false; pay.tapped = pay.tapped.filter(x => x !== u); return; }
      if (sc.t) return "That Scene is already tapped.";
      sc.t = true; pay.tapped.push(u);
      if (pay.tapped.length >= pay.need) { const p = Object.assign({}, pay); gg.pay = null; return playCard(gg, p.seat, p.u, p.target, true); } });
    return;
  }
  if (g.phase === "discard" && L && L.z === "hand" && L.s === g.active && canAct(L.s)) {
    commit(gg => { const id = L.card.id; moveTo(gg, u, L.s, "rest"); fire(gg, "discard", {seat: L.s, id}); if (gg.p[gg.active].hand.length <= 10) { gg.phase = "main"; endTurn(gg); } }); return;
  }
  // Inspo Boost: flip a face-up Scene during a Contact
  if (g.phase === "exchange" && g.ex && g.ex.cur && g.ex.cur.kind === "contact" && !g.ex.after && !g.pick && L && L.z === "scenes" && !L.card.f && canAct(L.s)) {
    commit(gg => flipBoost(gg, L.s, u));
    return;
  }
  if (L && L.z === "plan") return;
  // Click-to-attach: an Item selected in hand, then one of your Characters
  const S0 = SEL && locate(g, SEL);
  if (S0 && S0.z === "hand" && CN(S0.card.id).type === "item" && L && L.z === "adv" && L.s === S0.s && canAct(L.s)) {
    if (g.active !== L.s || g.phase !== "main") { toast("You can play cards in your Main Phase."); return; }
    const iu = SEL; SEL = null; commit(gg => playCard(gg, L.s, iu, L.col)); return;
  }
  SEL = u && L ? (SEL === u ? null : u) : null;
  render();
}
function onSel(a) {
  const g = G, L = locate(g, SEL); if (!L) return;
  const u = SEL;
  const map = {
    play: gg => playCard(gg, L.s, u, null),
    rest: gg => L.z === "adv" ? (retireSlot(gg, L.s, L.col, "effect"), null) : moveTo(gg, u, L.s, "rest"),
    top: gg => moveTo(gg, u, L.s, "top"), bottom: gg => moveTo(gg, u, L.s, "bottom"), plan: gg => moveTo(gg, u, L.s, "plan"),
    hand: gg => moveTo(gg, u, L.s, "hand"),
    retire: gg => { retireSlot(gg, L.s, L.col, "effect"); },
    tap: gg => { const l = locate(gg, u); if (l.z === "adv") l.slot.tapped = !l.slot.tapped; else if (l.z === "scenes") l.card.t = !l.card.t; },
    flip: gg => { const l = locate(gg, u); l.card.f = !l.card.f; if (!l.card.f) gg.p[l.s].upTurn = gg.turn; },
    plus: gg => { locate(gg, u).slot.mod++; }, minus: gg => { locate(gg, u).slot.mod--; },
    treat: gg => { const l = locate(gg, u); if (l.slot.tok.Treat) removeTreat(gg, l.s, l.slot, l.s); else putTok(gg, l.s, l.slot, "Treat", l.s); },
    unwrap: gg => { const l = locate(gg, u); unwrap(gg, l.s, l.slot); },
    left: gg => { const l = locate(gg, u), P = gg.p[l.s]; const to = l.col - 1; if (to < 0 || P.adv[to]) return "No empty slot on that side."; P.adv[to] = P.adv[l.col]; P.adv[l.col] = null; movedSlot(gg, l.s, P.adv[to]); },
    right: gg => { const l = locate(gg, u), P = gg.p[l.s]; const to = l.col + 1; if (to > 2 || P.adv[to]) return "No empty slot on that side."; P.adv[to] = P.adv[l.col]; P.adv[l.col] = null; movedSlot(gg, l.s, P.adv[to]); },
    tapab: gg => tapAbility(gg, L.s, L.col, "tap"), actab: gg => tapAbility(gg, L.s, L.col, "act"), dactab: gg => tapAbility(gg, L.s, L.col, "dact"),
    explore: gg => useExplore(gg, u),
    toadv: gg => { const P = gg.p[L.s], col = P.adv.findIndex(x => !x); if (col < 0) return "All slots are full."; const d = detach(gg, u); P.adv[col] = newSlot(d.card); }
  };
  if (!["play", "tapab", "actab", "dactab", "explore"].includes(a) && !freeOk()) { toast(FREE_MSG); return; }
  if (map[a]) { if (["rest", "hand", "retire", "plan", "top", "bottom", "toadv", "play"].includes(a)) SEL = null; commit(map[a]); }
}
function onTool(t) {
  const g = G, me = viewSeat(), P = g.p[me];
  if (["draw", "shuffle", "mill", "scene", "untapall", "search", "look"].includes(t) && !freeOk()) { toast(FREE_MSG); return; }
  if (t === "draw") commit(gg => { draw(gg, me, 1); log(gg, me, "Drew 1 card."); });
  if (t === "shuffle") commit(gg => { shuffle(gg.p[me].main); log(gg, me, "Shuffled the deck."); });
  if (t === "mill") commit(gg => { const Q = gg.p[me]; if (Q.main.length) { const c = Q.main.pop(); Q.rest.push(c); log(gg, me, `Milled ${CN(c.id).name}.`); } });
  if (t === "scene") commit(gg => { if (!addScene(gg, me, false)) return "Your Scene Deck is empty."; log(gg, me, "Added a Scene."); });
  if (t === "untapall") commit(gg => { gg.p[me].scenes.forEach(s => s.t = false); log(gg, me, "Untapped all Scenes."); });
  if (t === "coin") commit(gg => { log(gg, me, `Coin flip: ${Math.random() < .5 ? "Heads" : "Tails"}.`); });
  if (t === "undo" && HIST.length) { G = JSON.parse(HIST.pop()); afterChange(); }
  if (t === "concede") openModal(`<h2 style="font-size:18px">Concede this game?</h2><div class="btnrow"><button class="btn" data-close>Keep playing</button><button class="btn primary" id="m-conc">Concede</button></div>`), $("#m-conc").onclick = () => { closeLayer(); commit(gg => setWinner(gg, other(me), `${gg.p[me].name} conceded`)); };
  if (t === "search") pickModal("Your Main Deck (shuffled after you take a card)", P.main.slice().sort((a, b) => H.cmpCards(a.id, b.id)), me,
    [{k: "hand", label: "To hand", fn: (gg, u) => { moveTo(gg, u, me, "hand"); shuffle(gg.p[me].main); }}, {k: "rest", label: "To Retirement", fn: (gg, u) => { moveTo(gg, u, me, "rest"); shuffle(gg.p[me].main); }}]);
  if (t === "look") {
    openModal(`<h2 style="font-size:18px">Look at the top cards</h2><label class="field">How many<input type="number" id="m-n" min="1" max="20" value="3"></label><div class="btnrow" style="margin-top:10px"><button class="btn" data-close>Cancel</button><button class="btn primary" id="m-look">Look</button></div>`);
    $("#m-look").onclick = () => { const n = Math.max(1, Math.min(20, +$("#m-n").value || 3)); const top = P.main.slice(-n).reverse();
      pickModal(`Top ${n} of your deck (first = top)`, top, me, [{k: "hand", label: "Hand", fn: (gg, u) => moveTo(gg, u, me, "hand")}, {k: "rest", label: "Retirement", fn: (gg, u) => moveTo(gg, u, me, "rest")}, {k: "bottom", label: "Bottom", fn: (gg, u) => moveTo(gg, u, me, "bottom")}]); };
  }
}
function onDo(a) {
  const g = G, me = viewSeat();
  if (a === "leave") { if (g && g.tut) { leave(); return; } if (NET || (g && g.winner == null && !confirmLeave)) { confirmLeaveModal(); return; } leave(); return; }
  if (a === "settings") { openSettings(); return; }
  if (a === "menu") { openMenu(); return; }
  if (a === "peekclose") { PEEK = null; SEL = null; render(); return; }
  if (a === "dockmin") { DOCK_MIN = DOCK_MIN === dockKey(g) ? null : dockKey(g); render(); return; }
  if (a === "reconnect") { p2pReconnect(); return; }
  if (a === "undo") { onTool("undo"); return; }
  if (a === "zoom") { if (PREVIEW) openModal(`<div class="zoomcard ${isLand(PREVIEW) ? "land" : ""}">${isLand(PREVIEW) && CN(PREVIEW).img ? `<img src="${esc(CN(PREVIEW).img)}" alt="${esc(CN(PREVIEW).name)}">` : art(PREVIEW)}</div><div class="btnrow" style="justify-content:center"><button class="btn primary" data-close>Close</button></div>`); return; }
  if (a === "tutnext") { tutNext(); return; }
  if (a === "tutend") { finishTutorial(); return; }
  if (a === "flip") { VIEW = other(viewSeat()); SET.follow = false; saveSet(); render(); return; }
  if (a === "showhand") { SEEN = viewSeat(); SEL = null; PREVIEW = null; PREVIEW_U = null; render(); return; }
  if (a === "closereveal") { if (G.reveal) RV_DONE.add(G.reveal.ts); render(); return; }
  if (a === "insp") { SET.inspOff = !inspHidden(); saveSet(); render(); return; }
  if (a === "rematch") {
    if (NET && NET.p2p) { if (NET.seat !== 0) { toast("The host starts the rematch."); return; } const s = NET.seats; G = setupGame([s[0].deck, s[1].deck], [s[0].name, s[1].name], {...nextGameOpts(G), sleeves: G.p.map(p => p.sleeve)}); NET.version++; SEL = null; p2pBroadcast(); render(); return; }
    if (NET) { if (NET.seat !== 0) { toast("The host starts the rematch."); return; } const s = NET.seats; const ng = setupGame([s[0].deck, s[1].deck], [s[0].name, s[1].name], {...nextGameOpts(G), sleeves: G.p.map(p => p.sleeve)}); net("PUT", "/rooms/" + NET.code, {token: NET.token, base: NET.version, state: ng}).then(r => { if (r.status === 200) { G = ng; NET.version = r.json.version; render(); } }); return; }
    const d = [0, 1].map(s => g.p[s].empty ? null : rebuildDeck(g.p[s]));
    G = setupGame(d, [g.p[0].name, g.p[1].name], g.goldfish ? {first: 0, goldfish: true} : nextGameOpts(g)); if (G.goldfish) G.p[1].mull = false; HIST = []; afterChange(); return;
  }
  const m = {
    unwrapyes: gg => gg.pick && gg.pick.kind === "unwrap" && !canAct(gg.pick.owner) ? "Waiting for your rival." : answerUnwrap(gg, true),
    unwrapno: gg => gg.pick && gg.pick.kind === "unwrap" && !canAct(gg.pick.owner) ? "Waiting for your rival." : answerUnwrap(gg, false),
    keep: gg => mulligan(gg, gg.p[gg.first].mull == null ? gg.first : other(gg.first), false),
    mull: gg => mulligan(gg, gg.p[gg.first].mull == null ? gg.first : other(gg.first), true),
    toexchange: gg => startExchange(gg),
    contact: gg => boostDone(gg),
    undoboost: gg => { const st = boostSeat(gg); return st == null || !canAct(st) ? "There's no boost to undo." : undoBoost(gg, st); },
    advance: gg => { const e = advanceStory(gg, gg.active); if (e) return e; gg.ex.after = true; },
    disrupt: gg => {
      const a = gg.active, A = gg.p[a].adv[colFor(gg, a, gg.ex.cur.i)];
      const e = disruptPlan(gg, a); if (e) return e;
      if (A) fire(gg, "intervene", {seat: a, u: A.c.u});
      gg.ex.after = true;
    },
    skipcol: gg => { nextColumn(gg); },
    endturn: gg => endTurn(gg),
    manualdone: gg => finishPick(gg),
    pickdone: gg => finishPick(gg),
    pickskip: gg => finishPick(gg, true),
    paycancel: gg => { const pay = gg.pay; pay.tapped.forEach(u => { const sc = gg.p[pay.seat].scenes.find(x => x.u === u); if (sc) sc.t = false; }); gg.pay = null; }
  };
  if (m[a]) commit(m[a]);
}
let confirmLeave = false;
function confirmLeaveModal() {
  openModal(`<h2 style="font-size:18px">Leave the table?</h2><p class="muted">${NET ? "You'll leave the online room." : "This game will end. It isn't saved."}</p><div class="btnrow"><button class="btn" data-close>Stay</button><button class="btn primary" id="m-leave">Leave</button></div>`);
  $("#m-leave").onclick = () => { closeLayer(); leave(); };
}
function rebuildDeck(P) {
  const d = {name: P.deckName, mc: P.mc, main: {}, scene: {}, story: {}};
  const all = [...P.main, ...P.hand, ...P.rest, ...P.plans.filter(Boolean), ...P.adv.flatMap(s => s ? [s.c, ...itemsOf(s)] : []), ...((G.res || []).filter(c => c.owner === G.p.indexOf(P)))];
  for (const c of all) { const t = CN(c.id).type; if (t === "scene") d.scene[c.id] = (d.scene[c.id] || 0) + 1; else if (t !== "story" && t !== "main-character") d.main[c.id] = (d.main[c.id] || 0) + 1; }
  for (const c of [...P.sdeck, ...P.scenes]) d.scene[c.id] = (d.scene[c.id] || 0) + 1;
  for (const s of P.story) d.story[s] = 1;
  return d;
}

/* Your own hand order: drag a card sideways within the hand to rearrange it. Kept on this device only, as a display
   order (the game's hand list is untouched, so it costs no Undo step and nothing is sent to the rival). New cards go
   on the right. */
const HAND_ORD = new Map(); let handN = 0;
function handView(P) {
  for (const c of P.hand) if (!HAND_ORD.has(c.u)) HAND_ORD.set(c.u, ++handN);
  return P.hand.slice().sort((a, b) => HAND_ORD.get(a.u) - HAND_ORD.get(b.u));
}
// Where a card dropped at x would go among the other cards (centres measured when the drag began, so the gap that
// opens under the pointer doesn't move the target).
function handSlot(d, x) { let i = 0; for (const c of d.hcs || []) if (x > c.x) i++; return i; }
function clearHandGap(d) { if (d) d.gap = undefined; $$(".sim-hand .sc.gap-l, .sim-hand .sc.gap-r").forEach(k => k.classList.remove("gap-l", "gap-r")); }
function showHandGap(d, x) {
  const i = d.hcs && d.hcs.length ? handSlot(d, x) : -1;
  if (i === d.gap) return;
  clearHandGap(d); d.gap = i;
  if (i < 0) return;
  if (i < d.hcs.length) d.hcs[i].el.classList.add("gap-l"); else d.hcs[d.hcs.length - 1].el.classList.add("gap-r");
}
function reorderHand(d, x) {
  const P = G && G.p[viewSeat()]; if (!P || !P.hand.some(c => c.u === d.u)) return;
  const order = handView(P).map(c => c.u).filter(u => u !== d.u);
  order.splice(handSlot(d, x), 0, d.u);
  for (const u of order) HAND_ORD.set(u, ++handN);
  render();
}

/* Phones: no Card details panel and no side column. Holding a finger on a card opens its details with its abilities
   and moves (Play, Use [Tap] ability, Make a Plan…) and stays open until you tap outside it. A quick tap still selects
   the card, and moving the finger cancels (it's a drag or a scroll). */
let peekT = 0, peekAt = null, peekHeld = false;
function peekCancel() { clearTimeout(peekT); peekAt = null; }
document.addEventListener("pointerdown", e => {
  if (!SHOWN || !G || !PHONE.matches) return;
  const el = e.target.closest("#sim-root [data-id], #sim-root [data-hover]"); if (!el || el.closest("#sim-peek")) return;
  const id = el.dataset.id || el.dataset.hover; if (!id) return;
  peekCancel(); peekAt = [e.clientX, e.clientY];
  peekT = setTimeout(() => {
    peekAt = null;
    if (drag && drag.started) return;
    drag = null;  // held, not dragged
    const u = el.dataset.u || null, L = u && locate(G, u);
    PEEK = {id, u: L ? u : null}; peekHeld = true; PREVIEW = id; PREVIEW_U = PEEK.u;
    if (L && canAct(L.s) && L.z !== "plan") SEL = u;
    render();
  }, 320);
});
document.addEventListener("pointermove", e => {
  if (peekAt && Math.hypot(e.clientX - peekAt[0], e.clientY - peekAt[1]) > 12) peekCancel();
});
for (const ev of ["pointerup", "pointercancel"]) document.addEventListener(ev, () => {
  peekCancel();
  if (peekHeld) { peekHeld = false; suppressClick = true; setTimeout(() => suppressClick = false, 400); }
}, true);
document.addEventListener("contextmenu", e => { if (SHOWN && G && PHONE.matches && e.target.closest("#sim-root")) e.preventDefault(); });

/* Pointer-based drag and drop (mouse, pen and touch) */
let drag = null;
document.addEventListener("pointerdown", e => {
  if (!SHOWN || !G) return;
  const el = e.target.closest("#sim-root [data-drag]"); if (!el || e.button > 0) return;
  drag = {el, u: el.dataset.u, x: e.clientX, y: e.clientY, started: false, id: e.pointerId, touch: e.pointerType === "touch", inHand: !!el.closest(".sim-hand")};
});
/* What letting go of a hand card on the table does: play an Event, or discard (hand limit, or an effect that asks you to
   choose a card from your hand). The table shows it with a dashed outline while the card is held. */
function handDropMode(u) {
  const g = G, L = u && locate(g, u); if (!L || L.z !== "hand" || !canAct(L.s) || g.winner != null) return null;
  if (g.phase === "discard" && L.s === g.active) return {k: "discard", msg: "Drop to discard"};
  if (g.pick && g.pick.kind === "pick" && canAct(g.pick.owner) && g.pick.cand.some(r => refKey(r) === `hand:${L.s}:${u}`)) return {k: "pick", msg: g.pick.op.acts.some(a => a.a === "discard") ? "Drop to discard" : "Drop to choose this card"};
  if (CN(L.card.id).type === "event" && g.phase === "main" && g.active === L.s && !g.pick && !g.pay && !g.q.length) return {k: "play", msg: `Drop to play ${CN(L.card.id).name}`};
  return null;
}
function dropOutOfHand(u, mode, aim) {
  const g = G, L = locate(g, u); if (!L) return;
  if (mode.k === "play") { onDrop(u, "play", aim); return; }
  if (mode.k === "pick") { commit(gg => resolvePick(gg, {z: "hand", s: L.s, u})); return; }
  commit(gg => { const id = L.card.id; moveTo(gg, u, L.s, "rest"); fire(gg, "discard", {seat: L.s, id}); if (gg.p[gg.active].hand.length <= 10) { gg.phase = "main"; endTurn(gg); } });
}
function boardMsg(msg) { const b = $(".sim-board"); if (!b) return; if (msg) b.dataset.dropmsg = msg; else delete b.dataset.dropmsg; }
function endDrag() { if (!drag) return; boardMsg(null); clearHandGap(drag); if (drag.ghost) drag.ghost.remove(); drag.el.classList.remove("dragging"); $$(".drop-ok.hover").forEach(x => x.classList.remove("drop-ok", "hover")); drag = null; }
document.addEventListener("pointercancel", e => { if (drag && e.pointerId === drag.id) endDrag(); });
document.addEventListener("pointermove", e => {
  if (!drag || e.pointerId !== drag.id) return;
  if (!drag.started) {
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (Math.hypot(dx, dy) < (drag.touch ? 12 : 7)) return;
    // On touch, a sideways swipe in the hand scrolls it; dragging upward picks the card up.
    if (drag.touch && drag.inHand && Math.abs(dx) > Math.abs(dy)) { drag = null; return; }
    drag.started = true;
    const r = drag.el.getBoundingClientRect();
    const gh = drag.el.cloneNode(true); gh.classList.add("ghost"); gh.classList.remove("tap", "sel"); gh.style.width = r.width + "px"; gh.style.height = r.height + "px";
    document.body.appendChild(gh); drag.ghost = gh; drag.ox = e.clientX - r.left; drag.oy = e.clientY - r.top; drag.el.classList.add("dragging");
    if (drag.inHand) { drag.mode = handDropMode(drag.u); if (drag.mode) boardMsg(drag.mode.msg); }
    if (drag.inHand) drag.hcs = $$(".sim-hand .sc[data-u]").filter(k => k !== drag.el).map(k => { const q = k.getBoundingClientRect(); return {el: k, x: q.left + q.width / 2}; });
  }
  drag.ghost.style.left = (e.clientX - drag.ox) + "px"; drag.ghost.style.top = (e.clientY - drag.oy) + "px";
  const t = document.elementFromPoint(e.clientX, e.clientY); const dz = t && t.closest("[data-drop]");
  $$(".drop-ok.hover").forEach(x => x.classList.remove("drop-ok", "hover"));
  if (dz && !dz.classList.contains("drop-ok")) dz.classList.add("drop-ok", "hover");
  if (drag.inHand) { if (dz && dz.classList.contains("sim-hand")) showHandGap(drag, e.clientX); else clearHandGap(drag); }
  e.preventDefault();
}, {passive: false});
document.addEventListener("pointerup", e => {
  if (!drag || e.pointerId !== drag.id) return;
  const d = drag; drag = null;
  if (d.started) {
    d.ghost.remove(); d.el.classList.remove("dragging"); boardMsg(null);
    $$(".drop-ok.hover").forEach(x => x.classList.remove("drop-ok", "hover"));
    const t = document.elementFromPoint(e.clientX, e.clientY); const dz = t && t.closest("[data-drop]");
    clearHandGap(d);
    if (dz && d.inHand && dz.classList.contains("sim-hand")) reorderHand(d, e.clientX);
    else if (d.mode && t && !t.closest(".sim-hand") && (d.mode.k !== "play" || t.closest(".sim-board"))) { if (SEL === d.u) SEL = null; const rf = t.closest("[data-ref]"); dropOutOfHand(d.u, d.mode, rf ? refOf(rf.dataset.ref) : null); }
    else if (dz) { if (SEL === d.u) SEL = null; onDrop(d.u, dz.dataset.drop); }
    suppressClick = true; setTimeout(() => suppressClick = false, 50);
  }
});
let suppressClick = false;
document.addEventListener("click", e => {
  if (!SHOWN || !G || suppressClick) return;
  const r = root(); if (!r || !r.contains(e.target)) return;
  if (PEEK && !e.target.closest("#sim-peek")) { PEEK = null; SEL = null; render(); return; }
  const dob = e.target.closest("[data-do]"); if (dob) { onDo(dob.dataset.do); return; }
  const lc = e.target.closest("[data-logcard]"); if (lc) { showLogCard(lc.dataset.logcard); return; }
  const chip = e.target.closest("[data-scenes]");
  if (chip) {
    const s = +chip.dataset.scenes;
    // On phones the Scenes live behind this chip, so their [Explore] is offered here too.
    const acts = canAct(s) ? [{k: "explore", label: "Use [Explore]", ok: c => !c.f && parse(c.id).explore.length > 0, fn: (gg, u) => { closeLayer(); return useExplore(gg, u); }}] : [];
    pickModal(`${G.p[s].name}'s Scenes`, G.p[s].scenes.slice(), s, acts);
    return;
  }
  const sb = e.target.closest("[data-sel]"); if (sb) { PEEK = null; onSel(sb.dataset.sel); return; }
  const tb = e.target.closest("[data-tool]"); if (tb) { onTool(tb.dataset.tool); return; }
  const ab = e.target.closest("[data-abil]");
  if (ab) { const [k, s, col] = ab.dataset.abil.split(":"); commit(gg => tapAbility(gg, +s, +col, k)); return; }
  const dz = e.target.closest("[data-decide]");
  if (dz) { const v = dz.dataset.decide, seat = viewSeat(); commit(gg => decideAct(gg, seat, v)); return; }
  const uw = e.target.closest("[data-unwrap]");
  if (uw) { const k = uw.dataset.unwrap; commit(gg => gg.pick && gg.pick.kind === "unwrap" && !canAct(gg.pick.owner) ? "Waiting for your rival." : answerUnwrap(gg, true, k)); return; }
  const chz = e.target.closest("[data-choose]");
  if (chz) { const i = +chz.dataset.choose; commit(gg => { const pk = gg.pick, en = gg.q[0]; if (!pk || pk.kind !== "choose" || !en) return; const op = en.ops[en.i]; gg.pick = null; en.ops.splice(en.i + 1, 0, ...op.options[i].ops); log(gg, pk.owner, `Chose: ${op.options[i].label}.`); en.i++; runQueue(gg); }); return; }
  const pr = e.target.closest("[data-pickref]");
  if (pr) { const [z, s, u] = pr.dataset.pickref.split(":"); commit(gg => resolvePick(gg, {z, s: +s, u})); return; }
  const pp = e.target.closest("[data-planpick]");
  if (pp) { commit(gg => { const pk = gg.pick, i = +pp.dataset.planpick; if (!pk || !canAct(pk.owner) || !pk.idx.includes(i) || pk.chosen.includes(i)) return;
    pk.chosen.push(i);
    if (pk.kind === "removeplan") { disruptPlan(gg, pk.owner, i, true); if (pk.chosen.length >= pk.n) finishPick(gg); } }); return; }
  const rp = e.target.closest("[data-revpick]");
  if (rp) { commit(gg => { const pk = gg.pick; if (!pk) return; const u = rp.dataset.revpick; const i = pk.chosen.indexOf(u); if (i >= 0) pk.chosen.splice(i, 1); else { const c = pk.cards.find(x => x.u === u); if (c && pk.chosen.length < pk.op.k && revOk(gg, pk, c)) pk.chosen.push(u); } }); return; }
  const pile = e.target.closest("[data-pile]");
  if (pile) {
    const [z, s] = pile.dataset.pile.split(":"); const seat = +s; const P = G.p[seat];
    // Moving cards out of the Retirement Area by hand is only for practice, Sandbox tools, or a "Resolve by hand" prompt.
    if (z === "rest") pickModal(`${P.name}'s Retirement Area`, P.rest.slice().reverse(), seat, canAct(seat) && freeOk() ? [{k: "hand", label: "To hand", fn: (gg, u) => moveTo(gg, u, seat, "hand")}, {k: "bottom", label: "Bottom", fn: (gg, u) => moveTo(gg, u, seat, "bottom")}] : []);
    else if (z === "main" && canAct(seat) && freeOk()) commit(gg => { draw(gg, seat, 1); log(gg, seat, "Drew 1 card."); });
    return;
  }
  const card = e.target.closest("[data-u]");
  if (card) { onCardClick(card); return; }
  const slot = e.target.closest(".slot[data-ref]");
  if (slot && G.pick) { onCardClick(slot); return; }
  if (slot && SEL && TT.has(slot.dataset.ref)) { const u = SEL; SEL = null; onDrop(u, slot.dataset.drop); return; }
  if (SEL && !e.target.closest(".sim-insp, .sim-bar, .tut, .pdock, .pickpanel")) { SEL = null; render(); }
});
document.addEventListener("mouseover", e => {
  if (!SHOWN || !G) return;
  if (drag && drag.started) return;
  const el = e.target.closest("#sim-root [data-id], #sim-root [data-hover]"); if (!el || el.closest(".sim-insp, .insbox")) return;
  const id = el.dataset.id || el.dataset.hover;
  if (id && id !== PREVIEW) { PREVIEW = id; PREVIEW_U = el.dataset.u || null; paintPreview(); }
});
document.addEventListener("toggle", e => {
  const d = e.target; if (!(d instanceof HTMLDetailsElement) || !d.closest("#sim-root")) return;
  if (d.classList.contains("logbox")) { SET.logOpen = d.open; saveSet(); if (d.open) { const lg = $("#sim-log"); if (lg) lg.scrollTop = lg.scrollHeight; } }
  if (d.classList.contains("more")) { SET.moreOpen = d.open; saveSet(); }
}, true);
document.addEventListener("keydown", e => {
  if (!SHOWN || !G || e.target.closest("input,textarea,select")) return;
  if (e.key === "Enter" && e.target.closest("[data-logcard]")) { showLogCard(e.target.closest("[data-logcard]").dataset.logcard); return; }
  if (e.key === "Escape" && rvLeft(G.reveal) > 0 && $(".reveal")) { RV_DONE.add(G.reveal.ts); render(); return; }
  if (e.key === "Escape" && SEL) { SEL = null; render(); }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !NET && HIST.length) { e.preventDefault(); G = JSON.parse(HIST.pop()); afterChange(); }
});

/* ================= Tutorial (required once per account before the first match) ================= */
let TUT = null;
const tutKey = () => "hdl-sim-tutorial:" + (H.S.me ? "u:" + H.S.me.username.toLowerCase() : "guest");
async function tutDone() {
  const me = H.S.me;
  if (!me || !H.S.online) return !!lsGet(tutKey(), false);
  if (lsGet(tutKey(), false)) return true;
  if (!me.prefs) { try { const r = await net("GET", "/prefs"); me.prefs = r.status === 200 ? (r.json.prefs || {}) : {}; } catch { me.prefs = {}; } }
  if (me.prefs.sim_tutorial_done) { lsSet(tutKey(), true); return true; }
  // Finished it on this device before signing in: carry that over to the account.
  if (lsGet("hdl-sim-tutorial:guest", false)) { markTutDone(); return true; }
  return false;
}
function markTutDone() {
  lsSet(tutKey(), true);
  const me = H.S.me;
  if (me && H.S.online) { me.prefs = Object.assign(me.prefs || {}, {sim_tutorial_done: true}); net("PUT", "/prefs", {set: {sim_tutorial_done: true}}).catch(() => {}); }
}
async function gate(run) {
  if (await tutDone()) { run(); return; }
  openModal(`<h2 style="font-size:20px">Quick tutorial first</h2><p class="muted">Before your first match, take a short guided tour of the table: reading cards, playing them, and moving through your turn. You only do this once${H.S.me ? " for your account, on any device" : ""}. Played before? Skip it and you won't be asked again; the Tutorial button on this page still opens it any time.</p><div class="btnrow" style="justify-content:flex-end;flex-wrap:wrap"><button class="btn" id="m-later">Not now</button><button class="btn" id="m-skip">I've played before, skip it</button><button class="btn primary" id="m-tut">Start the tutorial</button></div>`);
  $("#m-tut").onclick = () => { closeLayer(); startTutorial(run); };
  // Never block a game (a friend may be waiting for a room code). Returning players skip it for good.
  $("#m-skip").onclick = () => { closeLayer(); markTutDone(); run(); };
  $("#m-later").onclick = () => { closeLayer(); run(); };
}
const TUT_STEPS = [
  {t: "Welcome to the table", b: "This is a practice game for learning the controls. Your side is the bottom half; your rival sits at the top.", hl: ".sim-board"},
  {t: "Read any card", pos: () => PHONE.matches ? "" : "right", b: () => PHONE.matches ? "Hold your finger on any card to read it: its picture, cost, Inspiration and text, with its abilities and moves underneath. Tap outside the box to close it." : "Whenever you tap a card (or point at it with a mouse), its picture, cost, Inspiration and text show in the panel on the left. Tap the picture there to see it bigger.", hl: () => PHONE.matches ? ".sim-hand" : ".sim-insp", wait: () => !!PREVIEW, doText: () => PHONE.matches ? "Hold your finger on any card." : "Tap any card on the table."},
  {t: "Pick a card to play", pos: "right", b: "Your hand is along the bottom. Swipe sideways to scroll it.", hl: g => g.tutCheap ? `.sim-hand [data-u="${g.tutCheap}"]` : ".sim-hand", wait: g => { const L = SEL && locate(g, SEL); return !!(L && L.z === "hand" && CN(L.card.id).type === "character"); }, doText: "Tap the glowing Character in your hand."},
  {t: "Play it", b: () => PHONE.matches ? "Tap a glowing empty slot, or drag the card up onto the board. Holding a card also shows a Play button." : "A selected card shows its actions under the card details. You can also tap a glowing empty slot, or drag the card up onto the board.", hl: ".slot.target, [data-sel=play]", wait: g => g.p[0].adv.some(Boolean), doText: "Press Play, or tap a glowing slot."},
  {t: "Harmony pays for cards", pos: "right", b: "Each upright Scene gives 1 Harmony. The simulator taps Scenes for you; you can tap them yourself instead in Menu → Table, sleeves and settings.", hl: ".side.me .scenes, .side.me .scenechip"},
  {t: "Your Story", pos: "right", b: "These four cards are your Story. Your Main Character stands on the Stage it has reached; get through all four to win. The face-down cards tucked under them are Plans: they block your rival from promoting until they're Intervened.", hl: ".side.me .story"},
  {t: "The next-step button", pos: "left", b: () => `The ${PHONE.matches ? "button in the bottom-right corner" : "button at the right end of the turn bar"} always does the next step of your turn: Contact, End turn and so on. Anything you need to answer pops up just above it.`, hl: ".pnext", wait: g => g.turn >= 2, doText: "Press the next-step button to end this turn."},
  {t: "Contact", pos: "right", b: "From your second turn on, your Characters face your rival's column by column. The higher Inspiration wins the Contact. A Character with nobody opposite Promotes your Story or Intervenes a Plan (the Plan is revealed to both players).", hl: ".midline"},
  {t: "Menu and Undo", pos: "left", b: "☰ Menu holds the extras: draw, search your deck, shuffle, flip a coin, table and sleeve styles, concede, and this tutorial. In solo games ↶ Undo takes back your last move.", hl: "[data-do=menu], [data-do=undo]"},
  {t: "You're ready", b: "That's all you need to play. Card effects run automatically when the simulator can read them; anything else pops up above the next-step button with the card text.", final: true}
];
function startTutorial(after, replay) {
  const opts = deckOptions();
  const opt = opts.filter(o => /^(td|cons):/.test(o.id)).find(o => !deckCheck(o.deck())) || opts.find(o => !deckCheck(o.deck()));
  if (!opt) { toast("No deck is available for the tutorial."); return; }
  if (NET) { NET.alive = false; NET = null; }
  stopLobbyPoll(); webLandscape();
  const g = setupGame([opt.deck(), null], [H.S.me ? H.S.me.username : (SET.name || "You"), "Practice dummy"], {first: 0, goldfish: true});
  g.p[1].mull = false; mulligan(g, 0, false); g.tut = true;
  // The Character to play: one you can afford, and preferably one with no effect when it comes into play (a choice
  // popping up would hide the next-step button the tutorial shows next).
  const P = g.p[0], h = harmony(g, 0), cheap = c => CN(c.id).type === "character" && costOf(g, 0, c) <= h;
  const quiet = c => cheap(c) && !(parse(c.id).appear || []).length;
  let ch = P.hand.find(quiet);
  if (!ch) { const i = P.main.findIndex(quiet); if (i >= 0) { ch = P.main.splice(i, 1)[0]; const back = P.hand.shift(); if (back) P.main.unshift(back); P.hand.push(ch); } }
  if (!ch) ch = P.hand.find(cheap);
  if (!ch) { const i = P.main.findIndex(cheap); if (i >= 0) { ch = P.main.splice(i, 1)[0]; const back = P.hand.shift(); if (back) P.main.unshift(back); P.hand.push(ch); } }
  g.tutCheap = ch ? ch.u : null;
  TUT = {i: 0, after: after || null, replay: !!replay, pay: SET.autoPay};
  SET.autoPay = true;
  G = g; HIST = []; VIEW = 0; SEL = null; PREVIEW = null; PREVIEW_U = null;
  render();
}
function tutCheck() { while (TUT && G && G.tut && TUT_STEPS[TUT.i].wait && TUT_STEPS[TUT.i].wait(G)) TUT.i++; }
function tutHtml() {
  const st = TUT_STEPS[TUT.i], pos = typeof st.pos === "function" ? st.pos() : st.pos, body = typeof st.b === "function" ? st.b() : st.b;
  return `<div class="tut ${pos ? "pos-" + pos : ""}" role="dialog" aria-live="polite" aria-label="Tutorial"><div class="tut-n">Tutorial · ${TUT.i + 1} of ${TUT_STEPS.length}</div><h3>${st.t}</h3><p>${body}</p>
    ${st.wait ? `<p class="tut-do">${typeof st.doText === "function" ? st.doText() : st.doText}</p><div class="tut-row"><button class="tut-skip" data-do="tutnext">Skip this step</button></div>` : `<div class="tut-row"><button class="sbtn go" data-do="tutnext">${st.final ? "Start playing" : "Next"}</button></div>`}
    ${!st.final ? `<button class="tut-skip tut-end" data-do="tutend">${TUT.after ? "Skip the tutorial and play" : "End tutorial"}</button>` : ""}</div>`;
}
function tutHighlight() {
  if (!TUT || !G || !G.tut) return;
  const st = TUT_STEPS[TUT.i]; const sel = typeof st.hl === "function" ? st.hl(G) : st.hl;
  if (sel) $$(sel, root()).forEach(el => el.classList.add("tut-hl"));
}
function tutNext() { if (!TUT) return; if (TUT_STEPS[TUT.i].final) { finishTutorial(); return; } TUT.i++; render(); }
function finishTutorial() {
  const t = TUT; TUT = null; if (t) SET.autoPay = t.pay;
  markTutDone();
  G = null; SEL = null; PREVIEW = null; PREVIEW_U = null; HIST = []; LOBBY.view = "home";
  render(); toast("Tutorial complete");
  if (t && t.after) t.after();
}

/* ================= Landscape on phones ================= */
let ORIENT = null, FS_BY_US = false;
// The apps hide Android's status and navigation bars at the table (swipe in from an edge to see them), so the game
// gets the whole screen. They come back when the player leaves the table.
function immersive(on) {
  const sb = window.Capacitor && Capacitor.Plugins && Capacitor.Plugins.SystemBars; if (!sb) return;
  Promise.resolve().then(() => on ? sb.hide() : sb.show()).catch(() => {});
}
document.addEventListener("visibilitychange", () => { if (!document.hidden && ORIENT) immersive(true); });
const soPlugin = () => (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.ScreenOrientation) || null;
function setOrientation(want) {
  if (ORIENT === want) return; ORIENT = want;
  immersive(!!want);
  const so = soPlugin();
  if (so) { Promise.resolve(want ? so.lock({orientation: want}) : so.unlock()).catch(() => {}); return; }
  if (!want && FS_BY_US) { FS_BY_US = false; try { if (screen.orientation && screen.orientation.unlock) screen.orientation.unlock(); } catch {} if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); }
}
/* Browsers only lock orientation in full screen, and only from a tap; iOS Safari can't, so it shows the rotate hint instead. */
function webLandscape() {
  if (soPlugin() || !matchMedia("(pointer: coarse)").matches || document.fullscreenElement || !document.documentElement.requestFullscreen) return;
  document.documentElement.requestFullscreen({navigationUI: "hide"}).then(() => { FS_BY_US = true; return screen.orientation && screen.orientation.lock ? screen.orientation.lock(upright() ? "portrait" : "landscape") : null; }).catch(() => {});
}

/* ================= Public ================= */
window.HDLSim = {
  show() { SHOWN = true; render(); },
  hide() { SHOWN = false; stopLobbyPoll(); pubSync(); roomFloat(); setOrientation(null); },
  tutorial() { SHOWN = true; startTutorial(null, true); },
  _state: () => G, _parse: parse, _commit: commit,
  _tut: () => TUT, _tutDone: tutDone,
  _t: {answerUnwrap, beginTurn, useExplore, exploreNeeds, setupGame, mulligan, playCard, queue, runQueue, finishPick, resolvePick, retireSlot, disruptPlan, advanceStory, tapAbility, settle, newSlot, mkCard, inspOf, costOf, candidates, matches, countIn, onlyUseOk, setWinner, nextGameOpts, decideAct, revOk, flipBoost, boostFits, eventNeeds, colFor, fire, endTurn, abilBlock, abilOps, putTok, hasTok, setG: g => { G = g; }}
};
loadCustom().then(() => { if (SHOWN) render(); });
if (location.hash === "#play") window.HDLSim.show();
})();
