/* MLPTCG simulator.
   Rules engine (setup, mulligan, Plans, turn steps, Harmony, Contact Phase, Inspo Boost, Advance Story / Disrupt Plan,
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
  if (/had a Treat|has a Treat/i.test(d)) o.treat = true;
  if ((m = d.match(/(?:has had|has) an? (Treat|Present)/i))) o.tok = m[1][0].toUpperCase() + m[1].slice(1).toLowerCase();
  if ((m = d.match(/has no (Treat|Present)/i))) o.notok = m[1][0].toUpperCase() + m[1].slice(1).toLowerCase();
  if (/adorned with (?:an )?Items?/i.test(d)) { o.adorned = true; if (o.type === "item") o.type = /Character/i.test(d) ? "character" : null; if (!o.type) o.type = "character"; }
  if (/\bAdorning Items?\b/i.test(d)) { o.adorning = true; o.type = "item"; }
  return o;
}
function parseAct(cl) {
  cl = cl.trim(); let m;
  if ((m = cl.match(/^(?:it|they|this Character) gets? ([+-]\d+) Inspiration until the end of (this Contact|turn)$/i))) return {a: /Contact/i.test(m[2]) ? "cmod" : "mod", n: +m[1]};
  if ((m = cl.match(/^put (\d+) Treat on (?:it|them)$/i))) return {a: "tok", k: "Treat"};
  if ((m = cl.match(/^put (\d+) 「([^」]+)」(?: or 「[^」]+」)? on (?:it|them)$/i))) return {a: "tok", k: m[2]};
  if (/^add (?:it|them) to (?:your )?Hand$/i.test(cl)) return {a: "hand"};
  if (/^move (?:it|them) to (?:the |your )?Adventure Area$/i.test(cl)) return {a: "adv"};
  if (/^move (?:it|them) to (?:the |your )?Retirement Area$/i.test(cl)) return {a: "retire"};
  if ((m = cl.match(new RegExp("^(?:it|they) gets? ([+-]\\d+) Inspiration for each (.+?) in your " + ZONES_RE + " until the end of turn$", "i")))) return {a: "modeach", n: +m[1], what: parseDesc(m[2]), zone: zoneOf(m[3])};
  if (/^move (?:it|them) to an empty Slot in your Adventure Area$/i.test(cl)) return {a: "moveempty"};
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
function parseSentence(s) {
  s = s.trim().replace(/[.。]$/, "").replace(/^「[^」]*」\s*/, "").replace(/^When promoted to this stage,\s*/i, "");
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
  if ((m = s.match(/^Put (\d+) (?:Treat|「([^」]+)」) on each (.+?) in your Adventure Area$/i))) return [{t: "masstok", k: m[2] || "Treat", what: parseDesc(m[3])}];
  if (/^Only use when/i.test(s) || /^Only adorn/i.test(s) || /^\(.*\)$/.test(s)) return [];
  if ((m = s.match(/^If there (?:is any|are (\d+) or more) (other )?(.+?) in your (Adventure Area|Retirement Area|Scene Area|Hand|Story Area),\s*(.+)$/i))) {
    const inner = parseSentence(m[5]); if (!inner) return null;
    return [{t: "if", n: +(m[1] || 1), other: !!m[2], what: parseDesc(m[3]), zone: zoneOf(m[4]), ops: inner}];
  }
  const parts = s.split(/,\s*(?=(?:draw|discard|add \d|then)\b)/i);
  if (parts.length > 1) { const all = parts.map(p => parseSentence(p)); if (all.every(Boolean)) return all.flat(); }
  if ((m = s.match(/^(?:then )?Draw (\d+) cards?$/i))) return [{t: "draw", n: +m[1]}];
  if ((m = s.match(/^(?:then )?discard (\d+) cards?(?: from (?:your )?Hand)?$/i))) return [{t: "pick", who: "self", zone: "hand", n: +m[1], what: {kw: []}, acts: [{a: "discard"}], must: true, label: `Discard ${m[1]} card${+m[1] > 1 ? "s" : ""}`}];
  if ((m = s.match(/^add (\d+) Scenes?$/i))) return [{t: "addscene", n: +m[1]}];
  if ((m = s.match(/^This Character gets ([+-]\d+) Inspiration until the end of turn$/i))) return [{t: "selfmod", n: +m[1]}];
  if ((m = s.match(/^(All|Other) (.+?) in your Adventure Area get ([+-]\d+) Inspiration until the end of turn$/i))) return [{t: "massmod", other: /other/i.test(m[1]), what: parseDesc(m[2]), n: +m[3]}];
  if ((m = s.match(/^Reveal the top (\d+) cards? of (?:the|your) Deck, choose (\d+) (.+?) from them, add (?:it|them) to Hand, (?:and )?move the rest to (?:the )?(Retirement Area|bottom of (?:the|your) Deck)$/i)))
    return [{t: "reveal", n: +m[1], k: +m[2], what: parseDesc(m[3]), rest: /Retire/i.test(m[4]) ? "rest" : "bottom"}];
  if ((m = s.match(/^Your (.+?) gets ([+-]\d+) Inspiration until the end of this Contact$/i))) return [{t: "boost", what: parseDesc(m[1]), n: +m[2]}];
  if ((m = s.match(/^Choose (\d+) Plans? in (your|Rival's) Story Area, Look at (?:it|them)$/i))) return [{t: "lookplan", side: m[2].toLowerCase() === "your" ? "self" : "rival", n: +m[1]}];
  if ((m = s.match(/^Look at each Plan in (your|Rival's) Story Area(?:, then return them in (?:original|any) order)?$/i))) return [{t: "lookplan", side: m[1].toLowerCase() === "your" ? "self" : "rival", n: 4}];
  if ((m = s.match(/^Choose (\d+) Plans? in Rival's Story Area, Remove (?:it|them)$/i))) return [{t: "removeplan", n: +m[1]}];
  if ((m = s.match(/^Choose (\d+) (other )?(.*?)\s*in (your|Rival's) (Adventure Area|Retirement Area|Scene Area|Hand)(\s+to Retire)?(?:,\s*(.+))?$/i))) {
    const acts = [];
    if (m[6]) acts.push({a: "retire"});
    if (m[7]) for (const cl of m[7].split(/,\s*(?:and\s+)?/)) { const a = parseAct(cl); if (!a) return null; acts.push(a); }
    if (!acts.length) return null;
    return [{t: "pick", who: m[4].toLowerCase() === "your" ? "self" : "rival", zone: zoneOf(m[5]), n: +m[1], other: !!m[2], what: parseDesc(m[3]), acts, label: s}];
  }
  return null;
}
function parsePassive(s) {
  s = s.trim().replace(/[.。]$/, "").replace(/^「[^」]*」\s*/, ""); let m;
  if ((m = s.match(/^This Character gets ([+-]\d+) Inspiration for each (other )?(.+?) in your (Adventure Area|Retirement Area|Scene Area)$/i))) return {p: "each", amt: +m[1], other: !!m[2], what: parseDesc(m[3]), zone: zoneOf(m[4])};
  const turnOf = t => t ? (t.toLowerCase() === "your" ? "mine" : "theirs") : null;
  if ((m = s.match(/^While there (is any|is no|are (\d+)(?: or more)?) (other )?(.+?) in (your|Rival's) (Adventure Area|Retirement Area|Scene Area|Hand|Story Area), this Character gets ([+-]\d+) (Inspiration|Cost of Force of Harmony)(?: when played from Hand)?(?: in (your|Rival's) turn)?$/i)))
    return {p: "while", none: /is no/i.test(m[1]), n: +(m[2] || 1), other: !!m[3], what: parseDesc(m[4]), side: m[5].toLowerCase() === "your" ? "self" : "rival", zone: zoneOf(m[6]), amt: +m[7], stat: /Cost/i.test(m[8]) ? "cost" : "insp", turn: turnOf(m[9])};
  if ((m = s.match(/^(Other|All|Each) (.+?) in your Adventure Area gets? ([+-]\d+) Inspiration(?: in (your|Rival's) turn)?$/i))) return {p: "aura", other: /other/i.test(m[1]), what: parseDesc(m[2]), amt: +m[3], turn: turnOf(m[4]), self: !/other/i.test(m[1])};
  if ((m = s.match(/^While this Character has a Treat, it gets ([+-]\d+) Inspiration$/i))) return {p: "treatself", amt: +m[1]};
  if ((m = s.match(/^While this Character is [Aa]dorned with (?:an )?Item, it gets ([+-]\d+) Inspiration$/i))) return {p: "adornedself", amt: +m[1]};
  if ((m = s.match(new RegExp("^While there is any (.+?) in your " + ZONES_RE + ", adorned Character gets ([+-]\\d+) Inspiration$", "i")))) return {p: "adorn", amt: +m[3], cond: {what: parseDesc(m[1]), zone: zoneOf(m[2])}};
  if ((m = s.match(/^Adorned Character with Cost of Force of Harmony (\d+) or (less|more) gets ([+-]\d+) Inspiration$/i))) return {p: "adorn", amt: +m[3], cost: {lim: +m[1], dir: m[2].toLowerCase()}};
  if ((m = s.match(/^(?:While in (your|Rival's) turn,\s*)?[Aa]dorned Character gets ([+-]\d+) Inspiration(?: in (your|Rival's) turn)?$/i))) return {p: "adorn", amt: +m[2], turn: turnOf(m[1] || m[3])};
  if ((m = s.match(/^This Character gets ([+-]\d+) Cost of Force of Harmony when played from Hand for each (.+?) in your Adventure Area$/i))) return {p: "costeach", amt: +m[1], what: parseDesc(m[2])};
  if ((m = s.match(/^This Character gets ([+-]\d+) Inspiration(?: in (your|Rival's) turn)?$/i))) return {p: "flat", amt: +m[1], turn: m[2] ? (m[2].toLowerCase() === "your" ? "mine" : "theirs") : null};
  if (/When adorned Character Retires in Contact, move this Item to Retirement Area instead/i.test(s)) return {p: "itemsave"};
  if ((m = s.match(/^Only adorn (.+)$/i))) return {p: "onlyadorn", what: parseDesc(m[1])};
  if ((m = s.match(/^Only use when there (?:is any|are (\d+) or more) (other )?(.+?) in your (Adventure Area|Retirement Area|Scene Area|Hand)$/i))) return {p: "onlyuse", n: +(m[1] || 1), what: parseDesc(m[3]), zone: zoneOf(m[4])};
  return null;
}
const PARSED = new Map();
function parse(id) {
  const k = key(id);
  if (PARSED.has(k)) return PARSED.get(k);
  const cc = C[k] || C[id] || {}; let t = txt(cc) || "";
  if (/art card\)$/.test(t)) t = "";
  const grants = [];
  t = t.replace(/Adorned Character gains:?\s*["“]([^"”]+)["”]\.?/g, (m0, inner) => { grants.push(inner); return ""; });
  t = t.replace(/Adorned Character gains:\s*([\s\S]+)$/, (m0, inner) => { grants.push(inner); return ""; });
  const out = parseText(t, cc.type);
  if (grants.length) { out.grant = parseText(grants.join(" "), "character"); out.auto += out.grant.auto; out.manual += out.grant.manual; }
  PARSED.set(k, out);
  return out;
}
const TRIGGER_RE = /^(Appear|Farewell|Pre-plan|Adventure|Tap\b.*|Inspo Boost|Explore|Remove the Treat.*|Discard \d+ cards?)$/i;
function parseText(t, type) {
  const c = {type};
  t = t.replace(/\[([^\]]+)\]/g, (m0, x) => TRIGGER_RE.test(x.trim()) ? m0 : "「" + x + "」");
  const out = {appear: [], farewell: [], preplan: [], tap: [], act: [], explore: [], boost: [], story: [], event: [], passive: [], auto: 0, manual: 0};
  const add = (kind, body, extraOps) => {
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
    for (const sen of body.split(/(?<=[.。])\s+/)) {
      if (!sen.trim()) continue;
      if (kind === "passive") { const p = parsePassive(sen); if (p) { out.passive.push(p); out.auto++; } else if (sen.trim()) { out.passive.push({p: "manual", text: sen.trim()}); out.manual++; } continue; }
      const pp = parsePassive(sen);
      if (pp && (pp.p === "onlyuse" || pp.p === "onlyadorn")) { out.passive.push(pp); continue; }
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
    else if (has("Adventure") || !T.length) kind = c.type === "story" ? "story" : c.type === "event" ? "event" : (c.type === "scene" ? "boost" : "passive");
    else kind = "manualtag";
    const pre = [];
    if (tapTag && /discard (\d+) card/i.test(tapTag)) pre.push({t: "pick", who: "self", zone: "hand", n: +tapTag.match(/discard (\d+)/i)[1], what: {kw: []}, acts: [{a: "discard"}], must: true, label: "Discard a card to pay the cost"});
    if (T.some(x => /Remove the Treat on this Character/i.test(x))) pre.push({t: "removetreat"});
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
const CN = id => (C[key(id)] || C[id] || {name: id});
function viewSeat() {
  if (!G) return 0;
  if (NET) return NET.seat;
  if (G.goldfish) return 0;
  if (SET.follow) {
    if (G.pick) return G.pick.owner;
    if (G.pay) return G.pay.seat;
    if (G.phase === "mulligan") return G.p[G.first].mull == null ? G.first : other(G.first);
    return G.active;
  }
  return VIEW;
}
const canAct = seat => !NET || NET.seat === seat;
// Free-form tools (draw, search, move any card anywhere) skip the rules, so they're only offered in practice games,
// with Sandbox tools turned on, or while a "Resolve by hand" prompt asks you to carry out an effect yourself.
const freeOk = () => !!G && (G.goldfish || SET.sandbox || (G.pick && G.pick.kind === "manual" && canAct(G.pick.owner)));
const FREE_MSG = "Moving cards by hand is for practice games, or when a card says Resolve by hand. Sandbox tools in the settings allow it any time.";
// Hot-seat: both players share one screen, so a cover hides everything whenever the board turns to the other player.
let SEEN = null;
const covered = () => !!G && !NET && !G.goldfish && !G.tut && G.winner == null && SEEN !== viewSeat();
const nameOf = seat => (G && G.p[seat] ? G.p[seat].name : "Player " + (seat + 1));
function log(g, seat, msg) { g.log.push({s: seat, m: msg, t: Date.now()}); if (g.log.length > 250) g.log.splice(0, g.log.length - 250); }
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
function setWinner(g, seat, why) { if (g.winner != null) return; g.winner = seat; g.phase = "over"; g.pick = null; g.pay = null; log(g, seat, `🏆 ${g.p[seat].name} wins: ${why}.`); }
const slotCard = s => s && CN(s.c.id);
function matches(g, seat, card, d, slot) {
  if (!card) return false;
  const c = CN(card.id);
  if (d.kw && d.kw.length) { const kws = c.kw || []; if (!d.kw.some(k => kws.includes(k) || c.name === k)) return false; }
  if (d.type && c.type !== d.type) return false;
  const ins = slot ? inspOf(g, seat, slot) : (c.insp || 0);
  if (d.insMax != null && ins > d.insMax) return false;
  if (d.insMin != null && ins < d.insMin) return false;
  if (d.costMax != null && (c.cost || 0) > d.costMax) return false;
  if (d.costMin != null && (c.cost || 0) < d.costMin) return false;
  if (d.faceDown && !card.f) return false;
  if (d.faceUp && card.f) return false;
  if (d.untapped && card.t) return false;
  if (d.treat && !(slot && slot.tok && slot.tok.Treat)) return false;
  if (d.adorned && !(slot && slot.item)) return false;
  if (d.tok && !(slot && slot.tok && slot.tok[d.tok])) return false;
  if (d.notok && slot && slot.tok && slot.tok[d.notok]) return false;
  return true;
}
/* Pass the slot when a filter needs it; skip it for Inspiration filters inside passives to avoid loops. */
const slotFor = (d, s) => (d.insMax != null || d.insMin != null) ? null : s;
function countIn(g, seat, zone, d, exceptU) {
  const P = g.p[seat];
  if (zone === "adv") {
    if (d.adorning) return P.adv.filter(s => s && s.item).length;
    return P.adv.filter(s => s && s.c.u !== exceptU && matches(g, seat, s.c, d, INSP_DEPTH > 1 ? slotFor(d, s) : s)).length;
  }
  if (zone === "rest") return P.rest.filter(c => matches(g, seat, c, d)).length;
  if (zone === "scene") return P.scenes.filter(c => matches(g, seat, c, Object.assign({}, d, {type: null}))).length;
  if (zone === "hand") return P.hand.filter(c => matches(g, seat, c, d)).length;
  if (zone === "plan") return P.plans.filter(Boolean).length;
  return 0;
}
const passivesOf = slot => parse(slot.c.id).passive.concat(slot.item && parse(slot.item.id).grant ? parse(slot.item.id).grant.passive : []);
function turnOk(g, seat, t) { return !t || (t === "mine" ? g.active === seat : g.active !== seat); }
let INSP_DEPTH = 0;
function inspOf(g, seat, slot) {
  if (!slot) return 0;
  const c = CN(slot.c.id); let v = (c.insp || 0) + (slot.mod || 0) + (slot.cmod || 0);
  if (INSP_DEPTH > 2) return v;
  INSP_DEPTH++;
  try { return v + passiveInsp(g, seat, slot, c); } finally { INSP_DEPTH--; }
}
function passiveInsp(g, seat, slot, c) {
  let v = 0;
  for (const p of passivesOf(slot)) {
    if (p.p === "flat" && turnOk(g, seat, p.turn)) v += p.amt;
    if (p.p === "each") v += p.amt * countIn(g, seat, p.zone, p.what, p.other ? slot.c.u : null);
    if (p.p === "while" && p.stat === "insp" && turnOk(g, seat, p.turn)) {
      const sd = p.side === "self" ? seat : other(seat), n = countIn(g, sd, p.zone, p.what, p.other ? slot.c.u : null);
      if (p.none ? n === 0 : n >= p.n) v += p.amt;
    }
    if (p.p === "treatself" && slot.tok && slot.tok.Treat) v += p.amt;
    if (p.p === "adornedself" && slot.item) v += p.amt;
    if (p.p === "aura" && p.self && turnOk(g, seat, p.turn) && matches(g, seat, slot.c, p.what, slotFor(p.what, slot))) v += p.amt;
  }
  g.p[seat].adv.forEach(s2 => {
    if (!s2 || s2 === slot) return;
    for (const p of passivesOf(s2)) if (p.p === "aura" && turnOk(g, seat, p.turn) && matches(g, seat, slot.c, p.what, slotFor(p.what, slot))) v += p.amt;
  });
  if (slot.item) for (const p of parse(slot.item.id).passive) {
    if (p.p !== "adorn" || !turnOk(g, seat, p.turn)) continue;
    if (p.cond && countIn(g, seat, p.cond.zone, p.cond.what) < 1) continue;
    if (p.cost) { const cc = c.cost || 0; if (p.cost.dir === "less" ? cc > p.cost.lim : cc < p.cost.lim) continue; }
    v += p.amt;
  }
  return v;
}
function discountFor(g, seat, card) { const P = g.p[seat]; return (P.disc || []).findIndex(d => matches(g, seat, card, d.what)); }
function costOf(g, seat, card) {
  const c = CN(card.id); let v = c.cost || 0;
  const di = discountFor(g, seat, card); if (di >= 0) v -= g.p[seat].disc[di].n;
  for (const p of parse(card.id).passive) {
    if (p.p === "costeach") v += p.amt * countIn(g, seat, "adv", p.what);
    if (p.p === "while" && p.stat === "cost") { const sd = p.side === "self" ? seat : other(seat), n = countIn(g, sd, p.zone, p.what); if (p.none ? n === 0 : n >= p.n) v += p.amt; }
  }
  return Math.max(0, v);
}
const harmony = (g, seat) => g.p[seat].scenes.filter(s => !s.t).length;
function locate(g, u) {
  for (let s = 0; s < 2; s++) {
    const P = g.p[s];
    for (const z of ["hand", "main", "sdeck", "rest", "scenes"]) { const i = P[z].findIndex(c => c.u === u); if (i >= 0) return {s, z, i, card: P[z][i]}; }
    for (let col = 0; col < 3; col++) { const sl = P.adv[col]; if (!sl) continue; if (sl.c.u === u) return {s, z: "adv", col, card: sl.c, slot: sl}; if (sl.item && sl.item.u === u) return {s, z: "item", col, card: sl.item, slot: sl}; }
    const pi = P.plans.findIndex(c => c && c.u === u); if (pi >= 0) return {s, z: "plan", i: pi, card: P.plans[pi]};
  }
  const ri = (g.res || []).findIndex(c => c.u === u); if (ri >= 0) return {s: g.res[ri].owner, z: "res", i: ri, card: g.res[ri]};
  return null;
}
function detach(g, u) {
  const L = locate(g, u); if (!L) return null;
  const P = g.p[L.s];
  if (["hand", "main", "sdeck", "rest", "scenes"].includes(L.z)) { const c = P[L.z].splice(L.i, 1)[0]; delete c.t; delete c.f; return {card: c, from: L}; }
  if (L.z === "adv") { P.adv[L.col] = null; if (L.slot.item) P.rest.push(L.slot.item); return {card: L.slot.c, from: L}; }
  if (L.z === "item") { L.slot.item = null; return {card: L.card, from: L}; }
  if (L.z === "plan") { P.plans[L.i] = null; return {card: L.card, from: L}; }
  if (L.z === "res") { const c = g.res.splice(L.i, 1)[0]; delete c.owner; return {card: c, from: L}; }
  return null;
}
const newSlot = card => ({c: card, item: null, tok: {}, mod: 0, cmod: 0, tapped: false, prot: false});

/* ================= Effects queue ================= */
function queue(g, seat, card, kind, front) {
  const P = parse(card.id); let ops = (P[kind] || []).slice();
  if (!ops.length) return false;
  const e = {id: rid(), seat, card: {u: card.u, id: card.id}, kind, ops, i: 0};
  if (front && g.q.length) g.q.splice(1, 0, e); else g.q.push(e);
  return true;
}
function slotByU(g, u) { for (let s = 0; s < 2; s++) for (let c = 0; c < 3; c++) { const sl = g.p[s].adv[c]; if (sl && sl.c.u === u) return {s, c, sl}; } return null; }
function candidates(g, e, op) {
  const owner = e.seat, side = op.who === "rival" ? other(owner) : owner, P = g.p[side], out = [];
  if (op.zone === "adv" && op.what.adorning) P.adv.forEach((sl, col) => { if (sl && sl.item) out.push({z: "item", s: side, col}); });
  else if (op.zone === "adv") P.adv.forEach((sl, col) => { if (sl && !(op.other && sl.c.u === e.card.u) && matches(g, side, sl.c, op.what, sl)) out.push({z: "adv", s: side, col}); });
  if (op.zone === "rest") P.rest.forEach(c => { if (matches(g, side, c, op.what)) out.push({z: "rest", s: side, u: c.u}); });
  if (op.zone === "hand") P.hand.forEach(c => { if (!op.what.type && !op.what.kw.length ? true : matches(g, side, c, op.what)) out.push({z: "hand", s: side, u: c.u}); });
  if (op.zone === "scene") P.scenes.forEach(c => { if (matches(g, side, c, Object.assign({}, op.what, {type: null}))) out.push({z: "scene", s: side, u: c.u}); });
  if (op.acts.some(a => a.a === "adv") && !g.p[owner].adv.some(x => !x)) return [];
  return out;
}
const refKey = r => [r.z, r.s, r.col ?? r.u].join(":");
function applyActs(g, e, op, refs) {
  for (const r of refs) {
    for (const a of op.acts) {
      if (r.z === "item") {
        const sl = g.p[r.s].adv[r.col]; if (!sl || !sl.item) continue; const it = sl.item, nm = CN(it.id).name;
        if (a.a === "retire" || a.a === "discard") { sl.item = null; g.p[r.s].rest.push(it); log(g, e.seat, `${nm} went to the Rest Zone.`); }
        else if (a.a === "hand") { sl.item = null; g.p[r.s].hand.push(it); log(g, e.seat, `${nm} returned to Hand.`); }
        else if (a.a === "bottom") { sl.item = null; g.p[r.s].main.unshift(it); }
        continue;
      }
      if (r.z === "adv") {
        const sl = g.p[r.s].adv[r.col]; if (!sl) continue; const nm = CN(sl.c.id).name;
        if (a.a === "mod") { sl.mod += a.n; log(g, e.seat, `${nm} gets ${a.n > 0 ? "+" : ""}${a.n} Inspiration this turn.`); }
        else if (a.a === "modeach") { const n = a.n * countIn(g, e.seat, a.zone, a.what); sl.mod += n; log(g, e.seat, `${nm} gets ${n >= 0 ? "+" : ""}${n} Inspiration this turn.`); }
        else if (a.a === "moveempty") { const P2 = g.p[r.s], to = P2.adv.findIndex(x => !x); if (to >= 0) { P2.adv[to] = sl; P2.adv[r.col] = null; log(g, e.seat, `${nm} moved to another slot.`); } }
        else if (a.a === "cmod") sl.cmod += a.n;
        else if (a.a === "tok") { if (a.k === "Treat" && sl.tok.Treat) log(g, e.seat, `${nm} already has a Treat.`); else { sl.tok[a.k] = 1; log(g, e.seat, `Put a ${a.k} on ${nm}.`); } }
        else if (a.a === "retire") retireSlot(g, r.s, r.col, "effect");
        else if (a.a === "prot") { sl.prot = true; log(g, e.seat, `${nm} won't Retire in Contact this turn.`); }
        else if (a.a === "tap") sl.tapped = true; else if (a.a === "untap") sl.tapped = false;
        else if (a.a === "hand") { const d = detach(g, sl.c.u); if (d) { g.p[r.s].hand.push(d.card); log(g, e.seat, `${nm} returned to Hand.`); } }
        else if (a.a === "bottom") { const d = detach(g, sl.c.u); if (d) g.p[r.s].main.unshift(d.card); }
      } else {
        const L = locate(g, r.u); if (!L) continue; const nm = CN(L.card.id).name;
        if (a.a === "none") continue;
        if (a.a === "plan") {
          const P2 = g.p[e.seat]; let i = -1; for (let k = 3; k >= 0; k--) if (!P2.plans[k]) { i = k; break; }
          if (i < 0) { log(g, e.seat, "No empty Stage for a new Plan."); continue; }
          const d = detach(g, r.u); if (d) { P2.plans[i] = d.card; log(g, e.seat, `A card became a Plan on Stage ${STAGES[i]}.`); }
          continue;
        }
        if (a.a === "hand" || a.a === "discard" || a.a === "adv" || a.a === "retire" || a.a === "bottom") {
          const d = detach(g, r.u); if (!d) continue;
          if (a.a === "hand") { g.p[r.s].hand.push(d.card); log(g, e.seat, `Added ${nm} to Hand.`); }
          else if (a.a === "discard" || a.a === "retire") { g.p[r.s].rest.push(d.card); log(g, e.seat, `${a.a === "discard" ? "Discarded" : "Retired"} ${nm}.`); }
          else if (a.a === "bottom") g.p[r.s].main.unshift(d.card);
          else if (a.a === "adv") { const col = g.p[e.seat].adv.findIndex(x => !x); if (col >= 0) { g.p[e.seat].adv[col] = newSlot(d.card); log(g, e.seat, `${nm} moved to the Adventure Area.`); } else g.p[r.s].rest.push(d.card); }
        } else if (L.z === "scenes") {
          if (a.a === "untap") L.card.t = false; else if (a.a === "tap") L.card.t = true;
          else if (a.a === "faceup") L.card.f = false; else if (a.a === "facedown") L.card.f = true;
          log(g, e.seat, `${a.a === "faceup" ? "Turned up" : a.a === "untap" ? "Untapped" : "Changed"} ${nm}.`);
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
    case "masstok": P.adv.forEach(sl => { if (sl && matches(g, e.seat, sl.c, op.what, null) && !(op.k === "Treat" && sl.tok.Treat)) sl.tok[op.k] = 1; }); log(g, e.seat, `Put a ${op.k} on each matching Character.`); return "done";
    case "ifplans": if (g.p[other(e.seat)].plans.filter(Boolean).length > P.plans.filter(Boolean).length) e.ops.splice(e.i + 1, 0, ...op.ops); else log(g, e.seat, "Condition not met (Rival doesn't have more Plans)."); return "done";
    case "selfadv": {
      const col = P.adv.findIndex(x => !x); if (col < 0) { log(g, e.seat, "No empty slot, so it stays put."); return "done"; }
      const d = detach(g, e.card.u); if (!d) return "done";
      P.adv[col] = newSlot(d.card); log(g, e.seat, `${CN(d.card.id).name} moved to the Adventure Area.`); return "done";
    }
    case "win": setWinner(g, e.seat, `${CN(e.card.id).name} reached Stage IV`); return "done";
    case "selfmod": { const f = slotByU(g, e.card.u); if (f) { f.sl.mod += op.n; log(g, e.seat, `${CN(f.sl.c.id).name} gets ${op.n > 0 ? "+" : ""}${op.n} Inspiration this turn.`); } return "done"; }
    case "massmod": { const sd = op.side === "rival" ? other(e.seat) : e.seat; g.p[sd].adv.forEach(sl => { if (sl && !(op.other && sl.c.u === e.card.u) && matches(g, sd, sl.c, op.what, sl)) sl.mod += op.n; }); log(g, e.seat, `${sd === e.seat ? "Your" : "Rival's"} Characters get ${op.n > 0 ? "+" : ""}${op.n} Inspiration this turn.`); return "done"; }
    case "boost": {
      if (!g.ex || !g.ex.cur) return "done";
      const col = colFor(g, e.seat, g.ex.cur.i), sl = P.adv[col];
      if (sl && matches(g, e.seat, sl.c, op.what, null)) { sl.cmod += op.n; log(g, e.seat, `Inspo Boost: ${CN(sl.c.id).name} +${op.n} for this Contact.`); }
      else log(g, e.seat, `Inspo Boost had no effect (Character doesn't match).`);
      return "done";
    }
    case "removetreat": { const f = slotByU(g, e.card.u); if (f && f.sl.tok.Treat) { delete f.sl.tok.Treat; log(g, e.seat, `Removed the Treat on ${CN(f.sl.c.id).name}.`); } return "done"; }
    case "if": { const side = e.seat; const n = countIn(g, side, op.zone, op.what, op.other ? e.card.u : null); if (n >= op.n) e.ops.splice(e.i + 1, 0, ...op.ops); else if (op.else) e.ops.splice(e.i + 1, 0, ...op.else); else log(g, e.seat, `Condition not met; skipped.`); return "done"; }
    case "discount": P.disc = P.disc || []; P.disc.push({what: op.what, n: op.n}); log(g, e.seat, `Your next matching card costs ${op.n} less this turn.`); return "done";
    case "makeplan": { let i = -1; for (let k = 3; k >= 0; k--) if (!P.plans[k]) { i = k; break; } if (i < 0 || !P.main.length) { log(g, e.seat, "No empty Stage for a new Plan."); return "done"; } P.plans[i] = P.main.pop(); log(g, e.seat, `The top card of the deck became a Plan on Stage ${STAGES[i]}.`); return "done"; }
    case "choose": g.pick = {kind: "choose", owner: e.seat, options: op.options.map(o => ({label: o.label, text: o.text})), label: "Choose one effect"}; return "wait";
    case "lookplan": case "removeplan": {
      const side = op.t === "removeplan" || op.side === "rival" ? other(e.seat) : e.seat;
      const idx = g.p[side].plans.map((c, i) => c ? i : -1).filter(i => i >= 0);
      if (!idx.length) { log(g, e.seat, side === e.seat ? "You have no Plans." : "The rival has no Plans."); return "done"; }
      const n = Math.min(op.n, idx.length), all = op.t === "lookplan" && n >= idx.length;
      if (op.t === "lookplan") log(g, e.seat, `${g.p[e.seat].name} looks at ${all ? "every" : n} Plan${!all && n > 1 ? "s" : ""} in ${side === e.seat ? "their own" : `${g.p[side].name}'s`} Story Area.`);
      g.pick = {kind: op.t, owner: e.seat, side, n, idx, chosen: all ? idx.slice() : [], label: op.t === "lookplan" ? "Look at Plans" : "Choose a Plan to Remove"};
      return "wait";
    }
    case "reveal": {
      const cards = []; for (let i = 0; i < op.n && P.main.length; i++) cards.push(P.main.pop());
      log(g, e.seat, `Revealed ${cards.map(c => CN(c.id).name).join(", ") || "nothing"}.`);
      g.pick = {kind: "reveal", owner: e.seat, op, cards, chosen: [], label: `Choose up to ${op.k} from the revealed cards`};
      return "wait";
    }
    case "pick": {
      const cand = candidates(g, e, op);
      if (!cand.length) { log(g, e.seat, `No valid target for: ${op.label || "effect"}.`); return "done"; }
      if (op.must && cand.length <= op.n) { applyActs(g, e, op, cand); return "done"; }
      g.pick = {kind: "pick", owner: e.seat, op, cand, chosen: [], n: op.n, label: op.label || "Choose a target", qid: e.id};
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
function finishPick(g, skip) {
  const pk = g.pick; if (!pk) return; const e = g.q[0];
  g.pick = null;
  if (pk.kind === "pick" && !skip && e) applyActs(g, e, pk.op, pk.chosen);
  if (pk.kind === "reveal") {
    const P = g.p[pk.owner];
    for (const c of pk.cards) {
      if (!skip && pk.chosen.includes(c.u)) { P.hand.push(c); log(g, pk.owner, `Added ${CN(c.id).name} to Hand.`); }
      else if (pk.op.rest === "rest") P.rest.push(c); else P.main.unshift(c);
    }
  }
  if (e) e.i++;
  runQueue(g);
}

/* ================= Core actions ================= */
function retireSlot(g, seat, col, how) {
  const P = g.p[seat], sl = P.adv[col]; if (!sl) return false;
  const nm = CN(sl.c.id).name;
  if (how === "contact" && sl.prot) { log(g, seat, `${nm} won't Retire in Contact.`); return false; }
  if (how === "contact" && sl.item && parse(sl.item.id).passive.some(p => p.p === "itemsave")) { P.rest.push(sl.item); log(g, seat, `${CN(sl.item.id).name} went to the Rest Zone instead of ${nm}.`); sl.item = null; return false; }
  P.adv[col] = null;
  if (sl.item) P.rest.push(sl.item);
  P.rest.push(sl.c);
  log(g, seat, `${nm} retired${how === "contact" ? " in Contact" : ""}.`);
  queue(g, seat, sl.c, "farewell");
  const gr = sl.item && parse(sl.item.id).grant;
  if (gr && gr.farewell.length) g.q.push({id: rid(), seat, card: {u: sl.c.u, id: sl.c.id}, kind: "farewell", ops: gr.farewell.slice(), i: 0});
  return true;
}
function payHarmony(g, seat, n) {
  const P = g.p[seat]; const avail = P.scenes.filter(s => !s.t);
  if (avail.length < n) return false;
  const order = avail.slice().sort((a, b) => (b.f ? 1 : 0) - (a.f ? 1 : 0));
  for (let i = 0; i < n; i++) order[i].t = true;
  return true;
}
function onlyUseOk(g, seat, card) {
  const p = parse(card.id).passive.find(x => x.p === "onlyuse");
  return !p || countIn(g, seat, p.zone, p.what) >= p.n;
}
/* Play a card from hand. target = column for Characters/Items. Returns an error string or null. */
function playCard(g, seat, u, target, prepaid) {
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
    if (!onlyUseOk(g, seat, L.card)) return `${c.name} can't be played yet: its "Only use when" condition isn't met.`;
  } else return "Only Characters, Events and Items are played from hand.";
  if (!prepaid && cost > 0) {
    if (harmony(g, seat) < cost) return `Not enough Harmony: ${c.name} costs ${cost}, you have ${harmony(g, seat)} untapped Scenes.`;
    if (SET.autoPay) payHarmony(g, seat, cost);
    else { g.pay = {seat, need: cost, tapped: [], u, target}; return null; }
  }
  const di = discountFor(g, seat, L.card); if (di >= 0) P.disc.splice(di, 1);
  const d = detach(g, u);
  if (c.type === "character") { P.adv[target] = newSlot(d.card); log(g, seat, `Played ${c.name} (${cost} Harmony).`); queue(g, seat, d.card, "appear"); }
  else if (c.type === "item") { const sl = P.adv[target]; if (sl.item) { P.rest.push(sl.item); log(g, seat, `${CN(sl.item.id).name} went to the Rest Zone.`); } sl.item = d.card; log(g, seat, `${c.name} adorned ${CN(sl.c.id).name} (${cost} Harmony).`); queue(g, seat, d.card, "appear"); }
  else if (c.type === "event") {
    d.card.owner = seat; g.res = g.res || []; g.res.push(d.card);
    g.reveal = {id: d.card.id, seat, ts: Date.now()};
    log(g, seat, `Played ${c.name} (${cost} Harmony).`);
    if (!queue(g, seat, d.card, "event")) finishEntry(g, {kind: "event", card: d.card, seat});
  }
  return null;
}
function tapAbility(g, seat, col, kind) {
  const sl = g.p[seat].adv[col]; if (!sl) return "No Character there.";
  if (kind === "tap") { if (sl.tapped) return "That Character is already tapped."; sl.tapped = true; }
  if (kind === "act" && !sl.tok.Treat) return "It needs a Treat to use that ability.";
  log(g, seat, `${CN(sl.c.id).name} used its ${kind === "tap" ? "[Tap]" : "[Remove the Treat]"} ability.`);
  if (!queue(g, seat, sl.c, kind)) {
    const gr = sl.item && parse(sl.item.id).grant;
    if (gr && gr[kind].length) g.q.push({id: rid(), seat, card: {u: sl.c.u, id: sl.c.id}, kind, ops: gr[kind].slice(), i: 0});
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
}
function endTurn(g) {
  const P = g.p[g.active];
  if (P.hand.length > 10) { g.phase = "discard"; log(g, g.active, `Discard down to 10 cards.`); return; }
  for (const pl of g.p) { pl.adv.forEach(s => { if (s) { s.mod = 0; s.cmod = 0; s.prot = false; } }); pl.disc = []; }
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
    if (A && O) { g.ex.cur = {i: g.ex.i, kind: "contact"}; return; }
    if (A && !O) { g.ex.cur = {i: g.ex.i, kind: "solo"}; return; }
    g.ex.i++;
  }
  g.ex = {i: 3, cur: null, done: true};
  g.phase = "endready";
  log(g, g.active, `Contact Phase finished.`);
}
function resolveContact(g) {
  const a = g.active, o = other(a), i = g.ex.cur.i, ca = colFor(g, a, i), co = colFor(g, o, i);
  const A = g.p[a].adv[ca], O = g.p[o].adv[co]; if (!A || !O) { nextColumn(g); return; }
  const ia = inspOf(g, a, A), io = inspOf(g, o, O);
  log(g, a, `Contact: ${CN(A.c.id).name} (${ia}) vs ${CN(O.c.id).name} (${io}).`);
  const loseA = ia <= io, loseO = io <= ia;
  A.cmod = 0; O.cmod = 0;
  if (loseA) retireSlot(g, a, ca, "contact");
  if (loseO) retireSlot(g, o, co, "contact");
  g.ex.after = true;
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
function disruptPlan(g, seat, at) {
  const o = other(seat), i = at != null ? at : lowestPlan(g, o); if (i < 0 || !g.p[o].plans[i]) return "Your rival has no Plans left.";
  const P = g.p[o], card = P.plans[i]; P.plans[i] = null;
  const pre = /\[Pre-plan\]/i.test(txt(CN(card.id)));
  if (pre) {
    card.owner = o; g.res = g.res || []; g.res.push(card); g.reveal = {id: card.id, seat: o, ts: Date.now(), pre: true};
    log(g, seat, `Disrupted ${P.name}'s Stage ${STAGES[i]} Plan: ${CN(card.id).name} [Pre-plan] resolves.`);
    if (!queue(g, o, card, "preplan")) finishEntry(g, {kind: "preplan", card, seat: o});
  } else { P.hand.push(card); log(g, seat, `Disrupted ${P.name}'s Stage ${STAGES[i]} Plan; it returned to their hand.`); }
  return null;
}
function setupGame(decks, names, opts) {
  const g = {v: 1, id: rid(), turn: 0, first: opts.first, active: opts.first, phase: "mulligan", p: [], q: [], pick: null, pay: null, ex: null,
    log: [], winner: null, goldfish: !!opts.goldfish, res: [], reveal: null, created: Date.now()};
  g.p[0] = deckToPlayer(names[0], decks[0], opts.sleeves ? opts.sleeves[0] : SET.sleeve);
  g.p[1] = decks[1] ? deckToPlayer(names[1], decks[1], opts.sleeves ? opts.sleeves[1] : "teal") : emptyPlayer();
  for (let s = 0; s < 2; s++) if (!g.p[s].empty) draw(g, s, 5);
  log(g, g.first, `${g.p[g.first].name} goes first. Both players drew 5.`);
  return g;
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
  if (G && !NET && !G.tut) lsSet("hdl-sim-game", G);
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
  if (!face) return `<div class="${cls} back" data-u="${esc(card ? card.u : "")}" data-owner="${owner}" style="${sleeveCss(owner)}"${drag}${opts.ref ? ` data-ref="${esc(opts.ref)}"` : ""}><span>IV</span></div>`;
  return `<div class="${cls}" data-u="${esc(card.u)}" data-id="${esc(card.id)}" data-owner="${owner}"${drag}${opts.ref ? ` data-ref="${esc(opts.ref)}"` : ""}>${art(card.id)}</div>`;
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
      + (sl.item ? `<div class="itm">${cardHtml(sl.item, seat, {cls: "tiny " + (pk.has(`item:${seat}:${col}`) ? (ch.has(`item:${seat}:${col}`) ? "sel" : "drop-ok") : ""), drag: true, ref: `item:${seat}:${col}`})}</div>` : "")
      + Object.keys(sl.tok || {}).map((t, i) => `<span class="treat" style="top:${-8 + i * 20}px">${esc(t)}</span>`).join("")
      + (sl.prot ? `<span class="tapflag">Protected</span>` : "")
      + (() => { if (!canAct(seat) || g.winner != null) return ""; const p = parse(sl.c.id), gr = sl.item && parse(sl.item.id).grant;
          const canTap = !sl.tapped && (p.tap.length || (gr && gr.tap.length)), canAct2 = p.act.length && sl.tok.Treat;
          return canTap ? `<button class="abil" data-abil="tap:${seat}:${col}" title="Use this Character's [Tap] ability">Ability</button>` : canAct2 ? `<button class="abil" data-abil="act:${seat}:${col}" title="Remove its Treat to use the ability">Ability</button>` : ""; })();
  }
  const tt = TT.has(rk);
  return `<div class="slot ${sl ? "filled" : ""} ${cur ? "cur" : ""} ${pk.has(rk) || tt ? "drop-ok" : ""} ${tt ? "target" : ""}" data-drop="adv:${seat}:${col}" data-ref="${rk}"><span class="ord" title="Contact order">${ord}</span>${inner}${tt && !sl ? `<span class="tgt">Tap to place</span>` : ""}</div>`;
}
function sideHtml(seat, isOpp) {
  const g = G, P = g.p[seat];
  const cols = isOpp ? [2, 1, 0] : [0, 1, 2];
  const pk = pickSet(), ch = chosenSet();
  const scenes = P.scenes.map(s => { const rk = `scene:${seat}:${s.u}`; return cardHtml(s, seat, {face: !s.f, tap: s.t, cls: "small " + (pk.has(rk) ? "drop-ok " : "") + (ch.has(rk) ? "sel" : "") + (g.pay && g.pay.seat === seat && !s.t ? " drop-ok" : ""), ref: rk}); }).join("");
  const restTop = P.rest[P.rest.length - 1];
  const piles = `<div class="pile" data-pile="main:${seat}" data-drop="deck:${seat}">${P.main.length ? cardHtml({u: "deck-" + seat}, seat, {face: false, cls: "small"}) : `<div class="empty"></div>`}<span class="cnt">Deck ${P.main.length}</span></div>
    <div class="pile" data-pile="sdeck:${seat}">${P.sdeck.length ? cardHtml({u: "sdeck-" + seat}, seat, {face: false, cls: "small"}) : `<div class="empty"></div>`}<span class="cnt">Scenes ${P.sdeck.length}</span></div>
    <div class="pile" data-pile="rest:${seat}" data-drop="rest:${seat}">${restTop ? cardHtml(restTop, seat, {cls: "small"}) : `<div class="empty"></div>`}<span class="cnt">Rest ${P.rest.length}</span></div>`;
  const stages = [0, 1, 2, 3].map(i => {
    const sid = P.story[i], plan = P.plans[i];
    return `<div class="stage ${P.stage === i + 1 ? "on" : ""} ${P.stage > i + 1 ? "done" : ""}" ${canAct(seat) ? `data-drop="plan:${seat}"` : ""}>${sid ? cardHtml({u: `st-${seat}-${i}`, id: sid}, seat, {cls: "tiny"}) : `<div class="sc tiny back" style="${sleeveCss(seat)}"></div>`}${plan ? `<div class="plan">${cardHtml(plan, seat, {face: false, cls: "tiny"})}</div>` : ""}<span class="num">${STAGES[i]}</span></div>`;
  }).join("");
  const mc = P.mc ? `<div class="mcbox">${cardHtml({u: "mc-" + seat, id: P.mc}, seat, {cls: "small"})}<span class="lvl">${P.stage ? "Stage " + STAGES[P.stage - 1] : "Start"}</span></div>` : "";
  const oppHand = isOpp ? `<div class="opphand" title="${P.hand.length} cards in hand">${P.hand.slice(0, 12).map(c => cardHtml(c, seat, {face: false, cls: "tiny"})).join("")}<span class="zl" style="margin-left:22px">Hand ${P.hand.length}</span></div>` : "";
  const mat = bgCss(isOpp ? "oppMat" : "mat", isOpp ? SET.oppMat : SET.mat);
  return `<div class="side ${isOpp ? "opp" : "me"}" style="${mat}">
    <div class="srow adv">${cols.map(c => slotHtml(seat, c)).join("")}</div>
    <div class="srow mid"><div class="scenes" data-drop="scenes:${seat}"><span class="zl" style="margin-right:8px">Scenes · ${harmony(g, seat)} Harmony</span>${scenes}</div><div class="piles">${piles}</div></div>
    <div class="srow"><span class="zl">${esc(P.name)}</span><div class="story">${mc}${stages}</div><span style="flex:1"></span>${oppHand}</div>
  </div>`;
}
function phaseKey(g) { return g.phase === "discard" || g.phase === "endready" ? "end" : g.phase === "mulligan" ? "start" : g.phase; }
/* Left panel: the card being read (last tapped or hovered), with its live cost and Inspiration. */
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
  return `<div class="ins-card"><button class="ins-img" data-do="zoom" aria-label="Show ${esc(c.name)} larger">${img}</button>
    <div class="ins-head"><h3>${esc(c.name)}</h3><div class="meta">${esc(typeLabel(c.type))} · ${esc(key(pid))}</div>
      <div class="stats">${stat("Cost", cost, costNote, "cost")}${stat("Inspiration", insp, inspNote, "pow")}</div></div></div>
    ${(c.kw || []).length ? `<div class="meta kwl">${esc(c.kw.join(" · "))}</div>` : ""}
    <div class="tx">${t ? esc(t).replace(/\[([^\]]+)\]/g, '<span class="kw">[$1]</span>') : '<span style="opacity:.6">No effect text.</span>'}</div>${autoNote}`;
}
/* Right panel: what to do now. The turn prompt with its one big button, then actions for the selected card, then the log. */
function railHtml() {
  const g = G, me = viewSeat();
  const parts = [`<div class="box ${g.ex && g.ex.cur ? "exbox" : ""}">${promptHtml(me)}</div>`];
  const sa = selActions();
  if (sa) parts.push(`<div class="box selbox"><h4>${esc(CN(locate(g, SEL).card.id).name)}</h4>${sa}</div>`);
  parts.push(`<details class="box logbox" ${SET.logOpen ? "open" : ""}><summary><h4>Game log</h4></summary><div class="log" id="sim-log">${g.log.slice(-80).map(l => `<div class="${l.s === me ? "me" : ""}">${esc(l.m)}</div>`).join("")}</div></details>`);
  return parts.join("");
}
function openMenu() {
  const g = G, me = viewSeat(), live = g && canAct(me) && g.winner == null && g.phase !== "mulligan";
  const b = (k, label, cls, dis) => `<button class="btn ${cls || ""}" data-menu="${k}" ${dis ? "disabled" : ""}>${label}</button>`;
  openModal(`<h2 style="font-size:20px;margin-bottom:10px">Menu</h2>
    ${live ? `<div class="menugrp"><b>Deck and cards</b>${freeOk() ? `<div class="menubtns">${b("draw", "Draw 1")}${b("search", "Search deck")}${b("look", "Look at top cards")}${b("shuffle", "Shuffle deck")}${b("mill", "Mill 1")}${b("scene", "Add a Scene")}${b("untapall", "Untap my Scenes")}${b("coin", "Flip a coin")}</div>`
      : `<div class="menubtns">${b("coin", "Flip a coin")}</div><p class="muted" style="font-size:12px;margin:6px 0 0">Drawing, searching and moving cards by hand open up when a card says <b>Resolve by hand</b>, and in practice games. To allow them any time, turn on <b>Sandbox tools</b> in Table, sleeves and settings.</p>`}</div>` : ""}
    <div class="menugrp"><b>Table</b><div class="menubtns">${!NET && g && !g.goldfish ? b("flip", "Switch side") : ""}${b("settings", "Table, sleeves and settings")}${g && (g.tut || NET) ? "" : b("tutorial", "How to use the simulator")}</div></div>
    ${live && !g.tut ? `<div class="menugrp"><div class="menubtns">${b("concede", "Concede", "danger")}</div></div>` : ""}
    <div class="btnrow" style="justify-content:flex-end"><button class="btn primary" data-close>Close</button></div>`);
  $(".modal .box").addEventListener("click", e => {
    const x = e.target.closest("[data-menu]"); if (!x) return;
    const k = x.dataset.menu; closeLayer();
    if (k === "flip" || k === "settings") onDo(k);
    else if (k === "tutorial") { if (G && !G.tut && !NET && G.winner == null) lsSet("hdl-sim-game", G); startTutorial(null, true); }
    else onTool(k);
  });
}
function promptHtml(me) {
  const g = G, act = g.active;
  if (g.winner != null) return `<h4>Game over</h4><p style="margin:0 0 8px">${esc(nameOf(g.winner))} wins.</p><button class="sbtn go bigbtn" data-do="rematch">Rematch</button>`;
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
    if (pk.kind === "choose") return `<h4>Choose one · ${esc(CN((g.q[0] || {card: {id: ""}}).card.id).name || "")}</h4><div style="display:flex;flex-direction:column;gap:6px">${pk.options.map((o, i) => `<button class="sbtn" style="text-align:left;white-space:normal" data-choose="${i}"><b>${esc(o.label)}</b><br><span style="font-weight:400;font-size:12px">${esc(o.text)}</span></button>`).join("")}</div>`;
    if (pk.kind === "manual") return `<h4>Resolve by hand · ${esc(CN(pk.card.id).name)}</h4><p style="margin:0 0 8px;font-size:13px">${esc(pk.text)}</p><p style="margin:0 0 8px;font-size:12px;opacity:.75">Use drag and drop and the Selected card / Tools buttons to do this, then press Done.</p><button class="sbtn go" data-do="manualdone">Done</button>`;
    if (pk.kind === "lookplan") {
      const P = g.p[pk.side], left = pk.idx.filter(i => !pk.chosen.includes(i));
      const seen = pk.chosen.map(i => P.plans[i] ? `<div class="pp" data-hover="${esc(P.plans[i].id)}"><span>Stage ${STAGES[i]}</span><b>${esc(CN(P.plans[i].id).name)}</b></div>` : "").join("");
      return `<h4>Look at ${pk.side === pk.owner ? "your" : "the rival's"} Plans</h4>${seen ? `<div class="planpeek">${seen}</div>` : ""}${pk.chosen.length < pk.n
        ? `<p style="margin:0 0 8px;font-size:13px">Choose ${pk.n - pk.chosen.length} Plan${pk.n - pk.chosen.length > 1 ? "s" : ""} to look at:</p><div class="acts">${left.map(i => `<button class="sbtn sm" data-planpick="${i}">Stage ${STAGES[i]}</button>`).join("")}</div>`
        : `<p style="margin:0 0 8px;font-size:12px;opacity:.8">Only you can see these. They stay where they are.</p><button class="sbtn go" data-do="pickdone">Done</button>`}`;
    }
    if (pk.kind === "removeplan") return `<h4>Remove a Plan</h4><p style="margin:0 0 8px;font-size:13px">Choose ${pk.n - pk.chosen.length} of ${esc(nameOf(pk.side))}'s Plans to Remove:</p><div class="acts">${pk.idx.filter(i => !pk.chosen.includes(i)).map(i => `<button class="sbtn sm" data-planpick="${i}">Stage ${STAGES[i]}</button>`).join("")}</div>`;
    if (pk.kind === "reveal") return `<h4>Choose up to ${pk.op.k}</h4><div class="acts" style="margin-bottom:8px">${pk.cards.map(c => `<button class="sbtn sm ${pk.chosen.includes(c.u) ? "go" : ""}" data-revpick="${esc(c.u)}" ${matches(g, pk.owner, c, pk.op.what) ? "" : "disabled"} data-hover="${esc(c.id)}">${esc(CN(c.id).name)}</button>`).join("")}</div><button class="sbtn go" data-do="pickdone">Confirm</button>`;
    const listed = pk.op.zone === "rest" || pk.op.zone === "hand";
    const ch = new Set(pk.chosen.map(refKey));
    const btns = listed ? `<div class="acts" style="margin-bottom:8px">${pk.cand.map(r => { const L = locate(g, r.u); return L ? `<button class="sbtn sm ${ch.has(refKey(r)) ? "go" : ""}" data-pickref="${esc(refKey(r))}" data-hover="${esc(L.card.id)}">${esc(CN(L.card.id).name)}</button>` : ""; }).join("")}</div>` : "";
    return `<h4>Choose ${pk.n} · ${esc(CN((g.q[0] || {card: {id: ""}}).card.id).name || "")}</h4><p style="margin:0 0 8px;font-size:13px">${esc(pk.label)}</p>${btns}<p style="margin:0 0 8px;font-size:12px;opacity:.8">${listed ? "Pick from the list" : "Click a highlighted card on the board"} (${pk.chosen.length}/${Math.min(pk.n, pk.cand.length)}).</p><div class="acts">${pk.chosen.length ? `<button class="sbtn go" data-do="pickdone">Confirm</button>` : ""}${pk.op.must ? "" : `<button class="sbtn" data-do="pickskip">Skip</button>`}</div>`;
  }
  if (g.phase === "discard") return canAct(act) ? `<h4>Hand limit</h4><p style="margin:0">Click cards in your hand to discard down to 10 (${g.p[act].hand.length} now).</p>` : `<h4>End of turn</h4><p style="margin:0">${esc(nameOf(act))} is discarding to 10.</p>`;
  if (!canAct(act)) return `<h4>${esc(nameOf(act))}'s turn</h4><p style="margin:0">${g.ex && g.ex.cur && g.ex.cur.kind === "contact" ? "Contact in progress. You may flip your face-up Scenes for Inspo Boost." : "Waiting for your rival…"}</p>`;
  if (g.phase === "main") return `<h4>Main Phase</h4><p style="margin:0 0 8px;font-size:13px">Tap a card in your hand to play it. You have <b>${harmony(g, act)}</b> Harmony.</p><button class="sbtn go bigbtn" data-do="toexchange">${g.turn <= 2 ? "End turn" : "Go to Contact"}</button>${g.turn <= 2 ? `<p style="margin:6px 0 0;font-size:11px;opacity:.75">No Contact Phase on each player's first turn.</p>` : ""}`;
  if (g.phase === "exchange" && g.ex && g.ex.cur) {
    const a = act, o = other(a), i = g.ex.cur.i, A = g.p[a].adv[colFor(g, a, i)], O = g.p[o].adv[colFor(g, o, i)];
    if (g.ex.cur.kind === "contact" && !g.ex.after) return `<h4>Contact · column ${i + 1}</h4><div class="vs"><div class="p">${esc(CN(A.c.id).name)}<b>${inspOf(g, a, A)}</b></div><span>vs</span><div class="p">${esc(CN(O.c.id).name)}<b>${inspOf(g, o, O)}</b></div></div><p style="margin:0 0 8px;font-size:12px">Inspo Boost: click your face-up Scenes to flip them${SET.autoBoost ? " (matching boosts apply automatically)" : ""}. Turn player first, then the rival.</p><button class="sbtn go bigbtn" data-do="contact">Resolve Contact</button>`;
    if (g.ex.cur.kind === "solo") { const adv = canAdvance(g, a), dis = lowestPlan(g, o) >= 0;
      return `<h4>Contact · column ${i + 1}</h4><p style="margin:0 0 8px;font-size:13px">${esc(CN(A.c.id).name)} is unopposed. Choose one:</p><div class="acts"><button class="sbtn go" data-do="advance" ${adv ? "" : "disabled"}>Advance Story</button><button class="sbtn" data-do="disrupt" ${dis ? "" : "disabled"}>Disrupt Plan</button>${!adv && !dis ? `<button class="sbtn" data-do="skipcol">Skip (neither possible)</button>` : ""}</div>${!adv && dis ? `<p style="font-size:12px;margin:6px 0 0;opacity:.8">Advancing is blocked by the rival's Stage ${STAGES[g.p[a].stage]} Plan.</p>` : ""}`; }
    return `<p style="margin:0">Resolving effects…</p>`;
  }
  if (g.phase === "endready") return `<h4>End Phase</h4><button class="sbtn go bigbtn" data-do="endturn">End turn</button>`;
  return `<p style="margin:0">…</p>`;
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
    const p = parse(L.card.id), gr = L.slot.item && parse(L.slot.item.id).grant;
    if (p.tap.length || (gr && gr.tap.length)) main.push(b("tapab", L.slot.tapped ? "Ability used (tapped)" : "Use [Tap] ability", L.slot.tapped, "go bigbtn"));
    if (p.act.length) main.push(b("actab", "Use [Remove Treat] ability", !L.slot.tok.Treat, "go bigbtn"));
    if (!main.length && freeOk()) hint = "Tap an empty slot on your side to move this Character.";
    more.push(b("plus", "+1 Insp"), b("minus", "−1 Insp"), b("treat", L.slot.tok.Treat ? "Remove Treat" : "Add Treat"), b("tap", L.slot.tapped ? "Untap" : "Tap"),
      b("left", "Move ◀"), b("right", "Move ▶"), b("hand", "Return to hand"), b("retire", "Retire"));
  } else if (L.z === "item") more.push(b("rest", "Send to Rest"), b("hand", "Return to hand"));
  else if (L.z === "scenes") { const p = parse(L.card.id); if (p.explore.length) main.push(b("explore", "Use [Explore]", L.card.f, "go bigbtn")); more.push(b("tap", L.card.t ? "Untap" : "Tap"), b("flip", L.card.f ? "Turn face-up" : "Turn face-down"), b("rest", "Send to Rest")); }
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
  const reveal = g.reveal && Date.now() - g.reveal.ts < 4500 ? `<div class="reveal"><div class="sc" style="--cw:110px">${art(g.reveal.id)}</div><div><b>${esc(nameOf(g.reveal.seat))} ${g.reveal.pre ? "revealed a Pre-plan" : "played"}</b><div style="font-family:var(--f-display);font-size:18px">${esc(CN(g.reveal.id).name)}</div><p>${esc(txt(CN(g.reveal.id)))}</p></div></div>` : "";
  const roomInfo = NET ? ` · Room <b class="mono">${esc(NET.code)}</b>` : g.goldfish ? " · Practice" : " · Solo";
  const link = NET && NET.p2p ? (NET.seat === 1 ? (NET.p2p.conn ? `<span class="netchip ok">Connected</span>` : `<button class="sbtn sm go" data-do="reconnect">Reconnect</button>`) : (NET.p2p.conn ? `<span class="netchip ok">Connected</span>` : `<span class="netchip warn">Opponent offline</span>`)) : "";
  TT = tapTargets();
  return `<div class="sim-full" style="--scale:${SET.size}">
    <div class="sim-bar"><button class="sbtn sm" data-do="leave" aria-label="Leave the table">← Leave</button><span class="who">${esc(nameOf(me))} vs ${esc(nameOf(opp))}${roomInfo}</span>${link}<span class="sp"></span>
      ${!NET && !g.tut ? `<button class="sbtn sm" data-do="undo" ${HIST.length ? "" : "disabled"} aria-label="Undo">↶ Undo</button>` : ""}<button class="sbtn sm" data-do="menu" aria-haspopup="dialog">☰ Menu</button></div>
    <aside class="sim-insp" aria-label="Card details">${inspHtml()}</aside>
    <div class="sim-board" style="${bgCss("board", SET.board)}">
      ${sideHtml(opp, true)}
      <div class="midline" data-drop="play"><span class="turninfo">Turn ${g.turn || "–"} · ${g.winner != null ? "Game over" : g.active === me ? "Your turn" : esc(nameOf(g.active))}</span>
        <div class="phases">${PHASES.map(([k, l]) => `<span class="${k === pk ? "on" : ""}">${l}</span>`).join("")}</div>
        <span class="harm" title="Untapped Scenes you can spend">Harmony <b>${harmony(g, me)}</b></span><span class="harm opp-h">Rival <b>${harmony(g, opp)}</b></span></div>
      ${sideHtml(me, false)}
      ${reveal}
      ${g.winner != null ? `<div class="banner-win"><div><h2>${g.winner === me ? "You win!" : esc(nameOf(g.winner)) + " wins"}</h2><p>${esc((g.log.filter(l => l.m.startsWith("🏆")).pop() || {m: ""}).m.replace("🏆 ", ""))}</p><div class="acts" style="justify-content:center;margin-top:12px"><button class="sbtn go" data-do="rematch">Rematch</button><button class="sbtn" data-do="leave">Leave table</button></div></div></div>` : ""}
    </div>
    <div class="sim-hand" data-drop="hand:${me}">${!g.p[me].hand.length ? `<span class="hint">Your hand is empty.</span>` : covered() ? g.p[me].hand.map(c => cardHtml(c, me, {face: false})).join("") : g.p[me].hand.map(c => cardHtml(c, me, {drag: true, cls: g.phase === "discard" && g.active === me ? "drop-ok" : ""})).join("")}</div>
    <aside class="sim-side">${railHtml()}</aside>
    ${g.tut && TUT ? tutHtml() : ""}
    ${covered() ? `<div class="handoff" role="dialog" aria-modal="true" aria-label="Pass the device"><div><span class="ho-ico" aria-hidden="true">⇄</span><h2>${esc(nameOf(me))}</h2><p>Hand the device to ${esc(nameOf(me))}. Their cards stay hidden until they tap below.</p><button class="sbtn go bigbtn" data-do="showhand">Show ${esc(nameOf(me))}'s cards</button></div></div>` : ""}
    <div class="rotate-msg"><div><div class="rot-ico" aria-hidden="true">⟲</div><b>Turn your phone sideways</b><span>The table is laid out for landscape.</span></div></div>
  </div>`;
}
function render() {
  const r = root(); if (!r || !SHOWN) return;
  setOrientation(G ? "landscape" : null);
  if (!G) { r.innerHTML = lobbyHtml(); bindLobby(); if (!NET) startLobbyPoll(); return; }
  if (G.tut) tutCheck();
  const before = new Map();
  if (SET.anim) $$("[data-u]", r).forEach(el => { const u = el.dataset.u; if (u) before.set(u, el.getBoundingClientRect()); });
  const logEl = $("#sim-log"); const atBottom = !logEl || logEl.scrollTop + logEl.clientHeight >= logEl.scrollHeight - 20;
  r.innerHTML = boardHtml();
  tutHighlight();
  const lg = $("#sim-log"); if (lg && atBottom) lg.scrollTop = lg.scrollHeight;
  if (SET.anim && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
    $$("[data-u]", r).forEach(el => {
      const prev = before.get(el.dataset.u); if (!prev) return;
      const now = el.getBoundingClientRect(); const dx = prev.left - now.left, dy = prev.top - now.top;
      if (Math.abs(dx) > 2 || Math.abs(dy) > 2) el.animate([{translate: `${dx}px ${dy}px`}, {translate: "0 0"}], {duration: 260, easing: "cubic-bezier(.2,.8,.2,1)"});
    });
  }
  if (G.reveal && Date.now() - G.reveal.ts < 4500) { clearTimeout(render.rt); render.rt = setTimeout(render, 4600 - (Date.now() - G.reveal.ts)); }
}

/* ================= Lobby ================= */
function deckOptions() {
  const out = [];
  const B = H.getDeck();
  const n = o => Object.values(o || {}).reduce((a, b) => a + b, 0);
  if (B && (B.mc || n(B.main))) out.push({id: "builder", label: `Open in builder: ${B.name} (${n(B.main)}/${n(B.scene)}/${n(B.story)})`, deck: () => H.getDeck()});
  for (const d of (H.S.decks || [])) out.push({id: "saved:" + d.id, label: `My deck: ${d.name} (${n(d.main)}/${n(d.scene)}/${n(d.story)})`, deck: () => d});
  for (const a of H.ARCHES.filter(x => x.kind === "Main Character")) out.push({id: "cons:" + a.id, label: `Consensus ${a.label}`, deck: () => H.consensusFor(a.id)});
  for (const d of H.DECKS.filter(x => x.src === "dreamtcg" && x.legal).slice(0, 40)) out.push({id: "td:" + d.id, label: `Tournament: ${d.name || d.arch} (${d.arch}${d.rank ? ", #" + d.rank : ""})`, deck: () => ({name: d.name || d.arch, mc: d.mcKey, main: Object.fromEntries(d.mainM), scene: Object.fromEntries(d.sceneM), story: Object.fromEntries(d.storyM)})});
  return out;
}
function deckCheck(d) {
  if (!d) return "Pick a deck.";
  const n = o => Object.values(o || {}).reduce((a, b) => a + b, 0);
  if (!d.mc) return "That deck has no Main Character.";
  if (Object.keys(d.story || {}).length !== 4) return "That deck needs a 4-card Story.";
  if (n(d.main) < 10) return "That deck's Main Deck is too small to play.";
  return null;
}
function lobbyHtml() {
  const opts = deckOptions();
  const sel = (id, v) => `<select id="${id}">${opts.map(o => `<option value="${esc(o.id)}" ${o.id === v ? "selected" : ""}>${esc(o.label)}</option>`).join("")}</select>`;
  const saved = lsGet("hdl-sim-game", null);
  const name = SET.name || (H.S.me ? H.S.me.username : "");
  if (LOBBY.view === "wait" && NET) {
    const s0 = NET.seats && NET.seats[0], s1 = NET.seats && NET.seats[1];
    const status = NET.seat === 0 ? (s1 ? `<b>${esc(s1.name)}</b> joined with ${esc((s1.deck || {}).name || "a deck")}.` : "Waiting for your friend to join…") : `Joined <b>${esc((s0 || {}).name || "your friend")}</b>'s room.`;
    return `<div class="head"><div><h1>Online table</h1><p>${NET.seat === 0 ? "Send this room code to your friend. They open Play on the MLPTCG site or app, enter it under <b>Join with a code</b>, and press Join. Keep this page open while you play." : "Connected. The host starts the game."}</p></div></div>
      <div class="lobby"><div class="pane"><div class="code">${esc(NET.code)}</div><p style="margin-top:8px">${status}</p>
      ${NET.seat === 0 ? `<div class="btnrow"><button class="btn primary" id="l-startnet" ${s1 ? "" : "disabled"}>Start game</button><button class="btn" id="l-cancel">Cancel</button></div>` : `<p>Waiting for the host to start…</p><button class="btn" id="l-cancel">Leave</button>`}</div></div>`;
  }
  return `<div class="head"><div><h1>Play</h1><p>A full table for the MLP TCG: turn steps, Harmony, the Contact Phase, Plans and Story are handled for you, and card effects run automatically when the simulator can read them. Anything it can't read shows up as a prompt with the card text.</p></div>
      <div class="btnrow"><button class="btn" id="l-tutorial">How to use the simulator</button><button class="btn" id="l-settings">Table &amp; sleeves</button></div></div>
    ${saved && saved.winner == null ? `<div class="banner" style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap"><span>You have an unfinished solo game (turn ${saved.turn}).</span><button class="btn small primary" id="l-resume">Resume</button></div>` : ""}
    <div class="lobby">
      <div class="pane"><h2>Solo</h2><p>Practice against an empty board, or play both sides yourself.</p>
        <div class="form"><label>Your deck${sel("l-deck", LOBBY.deck)}</label>
          <label>Opponent<select id="l-mode"><option value="goldfish">No opponent (practice draws and combos)</option><option value="both" ${LOBBY.mode === "both" ? "selected" : ""}>Play both sides (hot-seat)</option></select></label>
          <label id="l-odeck-l" ${LOBBY.mode === "both" ? "" : "hidden"}>Opponent deck${sel("l-odeck", LOBBY.odeck)}</label>
          <label>Who goes first<select id="l-first"><option value="r">Random (rock-paper-scissors)</option><option value="0">Me</option><option value="1">Opponent</option></select></label>
          <div class="err" id="l-err"></div><button class="btn primary" id="l-solo">Start solo game</button></div></div>
      <div class="pane"><h2>Play a friend online</h2><p>Play anyone, anywhere, from the MLPTCG site or app: create a room and send your friend the code.${H.S.me && H.S.online ? " You can also challenge players signed in to your server." : ""}</p>
        <div class="form"><label>Your deck${sel("l-ndeck", LOBBY.ndeck)}</label>
          ${H.S.me && H.S.online && !H.S.cloud ? `<div id="l-online">${onlineHtml()}</div>` : ""}
          <label>Your name<input id="l-name" value="${esc(name)}" placeholder="Name shown at the table" ${H.S.me ? "readonly" : ""}></label>
          <div class="btnrow"><button class="btn primary" id="l-create">Create a room</button></div>
          <label>Or join with a code<input id="l-code" placeholder="e.g. K7Q2M" maxlength="5" style="text-transform:uppercase;letter-spacing:.2em"></label>
          <div class="err" id="l-nerr"></div><button class="btn" id="l-join">Join</button></div></div>
      <div class="pane"><h2>Harmony payment</h2><p>How Scenes get tapped when you play a card.</p>
        <div class="seg" id="l-pay"><button data-v="auto" aria-pressed="${SET.autoPay}">Automatic</button><button data-v="manual" aria-pressed="${!SET.autoPay}">Manual (I tap Scenes)</button></div>
        <p style="margin-top:10px;font-size:13px">Automatic taps face-down Scenes first so face-up ones stay ready for Inspo Boost. Manual asks you to click the Scenes yourself before the card resolves.</p>
        <label class="check" style="margin-top:6px"><input type="checkbox" id="l-boost" ${SET.autoBoost ? "checked" : ""}> Apply Inspo Boost effects automatically</label>
        <label class="check" style="margin-top:6px"><input type="checkbox" id="l-anim" ${SET.anim ? "checked" : ""}> Card animations</label></div>
    </div>`;
}
function bindLobby() {
  const segBind = (el, fn) => el && el.addEventListener("click", e => { const b = e.target.closest("button[data-v]"); if (!b) return; $$("button", el).forEach(x => x.setAttribute("aria-pressed", String(x === b))); fn(b.dataset.v); });
  const opt = id => deckOptions().find(o => o.id === id);
  const on = (id, ev, fn) => { const el = $("#" + id); if (el) el.addEventListener(ev, fn); };
  on("l-settings", "click", openSettings);
  on("l-mode", "change", e => { LOBBY.mode = e.target.value; $("#l-odeck-l").hidden = e.target.value !== "both"; });
  on("l-deck", "change", e => LOBBY.deck = e.target.value);
  on("l-odeck", "change", e => LOBBY.odeck = e.target.value);
  on("l-ndeck", "change", e => LOBBY.ndeck = e.target.value);
  segBind($("#l-pay"), v => { SET.autoPay = v === "auto"; saveSet(); });
  on("l-boost", "change", e => { SET.autoBoost = e.target.checked; saveSet(); });
  on("l-anim", "change", e => { SET.anim = e.target.checked; saveSet(); });
  on("l-resume", "click", () => { G = lsGet("hdl-sim-game", null); HIST = []; render(); });
  on("l-solo", "click", () => {
    const o1 = opt($("#l-deck").value), d1 = o1 && o1.deck(); const err = deckCheck(d1); if (err) { $("#l-err").textContent = err; return; }
    const both = $("#l-mode").value === "both"; let d2 = null;
    if (both) { const o2 = opt($("#l-odeck").value); d2 = o2 && o2.deck(); const e2 = deckCheck(d2); if (e2) { $("#l-err").textContent = "Opponent: " + e2; return; } }
    const fv = $("#l-first").value, first = fv === "r" ? (Math.random() < .5 ? 0 : 1) : +fv;
    const me = H.S.me ? H.S.me.username : (SET.name || "Player 1");
    gate(() => {
      webLandscape();
      G = setupGame([d1, d2], [me, both ? "Player 2" : "Practice dummy"], {first: both ? first : 0, goldfish: !both});
      if (!both) { G.p[1].mull = false; }
      HIST = []; VIEW = 0; SEL = null; afterChange();
    });
  });
  on("l-tutorial", "click", () => startTutorial(null, true));
  const nameVal = () => { if (H.S.me) return H.S.me.username; const v = ($("#l-name").value || "").trim().slice(0, 24) || "Player"; SET.name = v; saveSet(); return v; };
  on("l-create", "click", () => {
    const o = opt($("#l-ndeck").value), d = o && o.deck(); const err = deckCheck(d); if (err) { $("#l-nerr").textContent = err; return; }
    const nm = nameVal();
    gate(async () => {
      const b = $("#l-create"); if (b) { b.disabled = true; b.textContent = "Opening a room…"; }
      try { await p2pHost(nm, {name: d.name, mc: d.mc, main: d.main, scene: d.scene, story: d.story}); }
      catch (e) { const ne = $("#l-nerr"); if (ne) ne.textContent = e.message; else toast(e.message); if (b) { b.disabled = false; b.textContent = "Create a room"; } }
    });
  });
  on("l-join", "click", () => {
    const o = opt($("#l-ndeck").value), d = o && o.deck(); const err = deckCheck(d); if (err) { $("#l-nerr").textContent = err; return; }
    const code = ($("#l-code").value || "").trim().toUpperCase(); if (code.length !== 5) { $("#l-nerr").textContent = "Room codes have 5 characters."; return; }
    const nm = nameVal();
    gate(async () => {
      const b = $("#l-join"); if (b) { b.disabled = true; b.textContent = "Connecting…"; }
      try { await p2pJoin(code, nm, {name: d.name, mc: d.mc, main: d.main, scene: d.scene, story: d.story}); }
      catch (e) { const ne = $("#l-nerr"); if (ne) ne.textContent = e.message; else toast(e.message); if (b) { b.disabled = false; b.textContent = "Join"; } }
    });
  });
  on("l-cancel", "click", leave);
  on("l-startnet", "click", startNetGame);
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
    G = setupGame([s[0].deck, s[1].deck], [s[0].name, s[1].name], {first: Math.random() < .5 ? 0 : 1, sleeves: [SET.sleeve === "custom" ? "berry" : SET.sleeve, "teal"]});
    NET.version++; HIST = []; SEL = null; webLandscape(); p2pBroadcast(); render(); return;
  }
  NET.starting = true;
  const g = setupGame([s[0].deck, s[1].deck], [s[0].name, s[1].name], {first: Math.random() < .5 ? 0 : 1, sleeves: [SET.sleeve === "custom" ? "berry" : SET.sleeve, "teal"]});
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
    <label class="check"><input type="checkbox" id="st-boost" ${SET.autoBoost ? "checked" : ""}> Apply Inspo Boost automatically</label><br>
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
  $("#st-boost").addEventListener("change", e => { SET.autoBoost = e.target.checked; saveSet(); });
  $("#st-follow").addEventListener("change", e => { SET.follow = e.target.checked; saveSet(); render(); });
  $("#st-anim").addEventListener("change", e => { SET.anim = e.target.checked; saveSet(); });
  $("#st-sandbox").addEventListener("change", e => { SET.sandbox = e.target.checked; saveSet(); render(); });
}

/* ================= Interaction ================= */
function pickModal(title, cards, owner, actions, after) {
  const g = G;
  openModal(`<h2 style="font-size:18px;margin-bottom:8px">${esc(title)}</h2><div class="pickgrid">${cards.length ? cards.map(c => `<div class="pk">${art(c.id)}<small title="${esc(CN(c.id).name)}">${esc(CN(c.id).name)}</small><div class="acts">${actions.map(a => `<button class="btn" data-pa="${a.k}" data-u="${esc(c.u)}">${esc(a.label)}</button>`).join("")}</div></div>`).join("") : `<p class="muted">Nothing here.</p>`}</div><div class="btnrow" style="margin-top:10px;justify-content:flex-end"><button class="btn primary" data-close>Done</button></div>`);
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
  else if (where === "rest") { P.rest.push(d.card); log(g, seat, `${nm} → Rest Zone.`); if (d.from.z === "adv") queue(g, d.from.s, d.card, "farewell"); }
  else if (where === "top") { P.main.push(d.card); log(g, seat, `Put a card on top of the deck.`); }
  else if (where === "bottom") { P.main.unshift(d.card); log(g, seat, `Put a card on the bottom of the deck.`); }
  else if (where === "plan") { let i = -1; for (let k = 3; k >= 0; k--) if (!P.plans[k]) { i = k; break; } if (i < 0) { P.hand.push(d.card); return "Every Stage already has a Plan."; } P.plans[i] = d.card; log(g, seat, `Made a Plan on Stage ${STAGES[i]}.`); }
  else if (where === "scenes") { d.card.t = false; d.card.f = false; P.scenes.push(d.card); }
  return null;
}
function onDrop(u, target) {
  const g = G; const L = locate(g, u); if (!L) return;
  const [kind, s, col] = target.split(":"); const seat = s != null ? +s : L.s;
  if (!canAct(L.s)) return;
  if (kind === "adv") {
    if (seat !== L.s) { toast("Play cards on your own side."); return; }
    if (L.z === "hand") { if (g.active !== seat || g.phase !== "main") { toast("You can play cards in your Main Phase."); return; } commit(gg => playCard(gg, seat, u, +col)); return; }
    if (!freeOk()) { toast(FREE_MSG); return; }
    if (L.z === "adv" && !g.p[seat].adv[+col]) { commit(gg => { const P = gg.p[seat]; const sl = P.adv[L.col]; P.adv[L.col] = null; P.adv[+col] = sl; log(gg, seat, `${CN(sl.c.id).name} moved.`); }); return; }
    if ((L.z === "rest" || L.z === "res") && CN(L.card.id).type === "character" && !g.p[seat].adv[+col]) { commit(gg => { const d = detach(gg, u); gg.p[seat].adv[+col] = newSlot(d.card); log(gg, seat, `${CN(d.card.id).name} put into play.`); }); return; }
    return;
  }
  if (kind === "play") {
    if (L.z !== "hand") return;
    if (g.active !== L.s || g.phase !== "main") { toast("You can play cards in your Main Phase."); return; }
    commit(gg => playCard(gg, L.s, u, null)); return;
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
  if (el.dataset.id) { PREVIEW = el.dataset.id; PREVIEW_U = el.dataset.u || null; }
  if (g.pick && g.pick.kind === "pick" && canAct(g.pick.owner) && ref) {
    const [z, s, rest] = ref.split(":"); const r = (z === "adv" || z === "item") ? {z, s: +s, col: +rest} : {z: z === "scene" ? "scene" : z, s: +s, u: rest};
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
    commit(gg => { moveTo(gg, u, L.s, "rest"); if (gg.p[gg.active].hand.length <= 10) { gg.phase = "main"; endTurn(gg); } }); return;
  }
  // Inspo Boost: flip a face-up Scene during a Contact
  if (g.phase === "exchange" && g.ex && g.ex.cur && g.ex.cur.kind === "contact" && !g.ex.after && L && L.z === "scenes" && !L.card.f && canAct(L.s)) {
    commit(gg => { const sc = gg.p[L.s].scenes.find(x => x.u === u); sc.f = true; log(gg, L.s, `${gg.p[L.s].name} flipped ${CN(sc.id).name} for an Inspo Boost.`); if (SET.autoBoost) queue(gg, L.s, sc, "boost"); });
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
    flip: gg => { const l = locate(gg, u); l.card.f = !l.card.f; },
    plus: gg => { locate(gg, u).slot.mod++; }, minus: gg => { locate(gg, u).slot.mod--; },
    treat: gg => { const sl = locate(gg, u).slot; if (sl.tok.Treat) delete sl.tok.Treat; else sl.tok.Treat = 1; },
    left: gg => { const l = locate(gg, u), P = gg.p[l.s]; const to = l.col - 1; if (to < 0 || P.adv[to]) return "No empty slot on that side."; P.adv[to] = P.adv[l.col]; P.adv[l.col] = null; },
    right: gg => { const l = locate(gg, u), P = gg.p[l.s]; const to = l.col + 1; if (to > 2 || P.adv[to]) return "No empty slot on that side."; P.adv[to] = P.adv[l.col]; P.adv[l.col] = null; },
    tapab: gg => tapAbility(gg, L.s, L.col, "tap"), actab: gg => tapAbility(gg, L.s, L.col, "act"),
    explore: gg => { const l = locate(gg, u); l.card.f = true; log(gg, l.s, `Used [Explore] on ${CN(l.card.id).name}.`); queue(gg, l.s, l.card, "explore"); },
    toadv: gg => { const P = gg.p[L.s], col = P.adv.findIndex(x => !x); if (col < 0) return "All slots are full."; const d = detach(gg, u); P.adv[col] = newSlot(d.card); }
  };
  if (!["play", "tapab", "actab", "explore"].includes(a) && !freeOk()) { toast(FREE_MSG); return; }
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
    [{k: "hand", label: "To hand", fn: (gg, u) => { moveTo(gg, u, me, "hand"); shuffle(gg.p[me].main); }}, {k: "rest", label: "To Rest", fn: (gg, u) => { moveTo(gg, u, me, "rest"); shuffle(gg.p[me].main); }}]);
  if (t === "look") {
    openModal(`<h2 style="font-size:18px">Look at the top cards</h2><label class="field">How many<input type="number" id="m-n" min="1" max="20" value="3"></label><div class="btnrow" style="margin-top:10px"><button class="btn" data-close>Cancel</button><button class="btn primary" id="m-look">Look</button></div>`);
    $("#m-look").onclick = () => { const n = Math.max(1, Math.min(20, +$("#m-n").value || 3)); const top = P.main.slice(-n).reverse();
      pickModal(`Top ${n} of your deck (first = top)`, top, me, [{k: "hand", label: "Hand", fn: (gg, u) => moveTo(gg, u, me, "hand")}, {k: "rest", label: "Rest", fn: (gg, u) => moveTo(gg, u, me, "rest")}, {k: "bottom", label: "Bottom", fn: (gg, u) => moveTo(gg, u, me, "bottom")}]); };
  }
}
function onDo(a) {
  const g = G, me = viewSeat();
  if (a === "leave") { if (g && g.tut) { leave(); return; } if (NET || (g && g.winner == null && !confirmLeave)) { confirmLeaveModal(); return; } leave(); return; }
  if (a === "settings") { openSettings(); return; }
  if (a === "menu") { openMenu(); return; }
  if (a === "reconnect") { p2pReconnect(); return; }
  if (a === "undo") { onTool("undo"); return; }
  if (a === "zoom") { if (PREVIEW) openModal(`<div class="zoomcard">${art(PREVIEW)}</div><div class="btnrow" style="justify-content:center"><button class="btn primary" data-close>Close</button></div>`); return; }
  if (a === "tutnext") { tutNext(); return; }
  if (a === "tutend") { finishTutorial(); return; }
  if (a === "flip") { VIEW = other(viewSeat()); SET.follow = false; saveSet(); render(); return; }
  if (a === "showhand") { SEEN = viewSeat(); SEL = null; PREVIEW = null; PREVIEW_U = null; render(); return; }
  if (a === "rematch") {
    if (NET && NET.p2p) { if (NET.seat !== 0) { toast("The host starts the rematch."); return; } const s = NET.seats; G = setupGame([s[0].deck, s[1].deck], [s[0].name, s[1].name], {first: Math.random() < .5 ? 0 : 1}); NET.version++; SEL = null; p2pBroadcast(); render(); return; }
    if (NET) { if (NET.seat !== 0) { toast("The host starts the rematch."); return; } const s = NET.seats; const ng = setupGame([s[0].deck, s[1].deck], [s[0].name, s[1].name], {first: Math.random() < .5 ? 0 : 1}); net("PUT", "/rooms/" + NET.code, {token: NET.token, base: NET.version, state: ng}).then(r => { if (r.status === 200) { G = ng; NET.version = r.json.version; render(); } }); return; }
    const d = [0, 1].map(s => g.p[s].empty ? null : rebuildDeck(g.p[s]));
    G = setupGame(d, [g.p[0].name, g.p[1].name], {first: g.goldfish ? 0 : (Math.random() < .5 ? 0 : 1), goldfish: g.goldfish}); if (G.goldfish) G.p[1].mull = false; HIST = []; afterChange(); return;
  }
  const m = {
    keep: gg => mulligan(gg, gg.p[gg.first].mull == null ? gg.first : other(gg.first), false),
    mull: gg => mulligan(gg, gg.p[gg.first].mull == null ? gg.first : other(gg.first), true),
    toexchange: gg => startExchange(gg),
    contact: gg => resolveContact(gg),
    advance: gg => { const e = advanceStory(gg, gg.active); if (e) return e; gg.ex.after = true; },
    disrupt: gg => { const e = disruptPlan(gg, gg.active); if (e) return e; gg.ex.after = true; },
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
  openModal(`<h2 style="font-size:18px">Leave the table?</h2><p class="muted">${NET ? "You'll leave the online room." : "Your solo game is saved; resume it from Play."}</p><div class="btnrow"><button class="btn" data-close>Stay</button><button class="btn primary" id="m-leave">Leave</button></div>`);
  $("#m-leave").onclick = () => { closeLayer(); leave(); };
}
function rebuildDeck(P) {
  const d = {name: P.deckName, mc: P.mc, main: {}, scene: {}, story: {}};
  const all = [...P.main, ...P.hand, ...P.rest, ...P.plans.filter(Boolean), ...P.adv.flatMap(s => s ? [s.c, s.item].filter(Boolean) : []), ...((G.res || []).filter(c => c.owner === G.p.indexOf(P)))];
  for (const c of all) { const t = CN(c.id).type; if (t === "scene") d.scene[c.id] = (d.scene[c.id] || 0) + 1; else if (t !== "story" && t !== "main-character") d.main[c.id] = (d.main[c.id] || 0) + 1; }
  for (const c of [...P.sdeck, ...P.scenes]) d.scene[c.id] = (d.scene[c.id] || 0) + 1;
  for (const s of P.story) d.story[s] = 1;
  return d;
}

/* Pointer-based drag and drop (mouse, pen and touch) */
let drag = null;
document.addEventListener("pointerdown", e => {
  if (!SHOWN || !G) return;
  const el = e.target.closest("#sim-root [data-drag]"); if (!el || e.button > 0) return;
  drag = {el, u: el.dataset.u, x: e.clientX, y: e.clientY, started: false, id: e.pointerId, touch: e.pointerType === "touch", inHand: !!el.closest(".sim-hand")};
});
function endDrag() { if (!drag) return; if (drag.ghost) drag.ghost.remove(); drag.el.classList.remove("dragging"); $$(".drop-ok.hover").forEach(x => x.classList.remove("drop-ok", "hover")); drag = null; }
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
  }
  drag.ghost.style.left = (e.clientX - drag.ox) + "px"; drag.ghost.style.top = (e.clientY - drag.oy) + "px";
  const t = document.elementFromPoint(e.clientX, e.clientY); const dz = t && t.closest("[data-drop]");
  $$(".drop-ok.hover").forEach(x => x.classList.remove("drop-ok", "hover"));
  if (dz && !dz.classList.contains("drop-ok")) dz.classList.add("drop-ok", "hover");
  e.preventDefault();
}, {passive: false});
document.addEventListener("pointerup", e => {
  if (!drag || e.pointerId !== drag.id) return;
  const d = drag; drag = null;
  if (d.started) {
    d.ghost.remove(); d.el.classList.remove("dragging");
    $$(".drop-ok.hover").forEach(x => x.classList.remove("drop-ok", "hover"));
    const t = document.elementFromPoint(e.clientX, e.clientY); const dz = t && t.closest("[data-drop]");
    if (dz) { if (SEL === d.u) SEL = null; onDrop(d.u, dz.dataset.drop); }
    suppressClick = true; setTimeout(() => suppressClick = false, 50);
  }
});
let suppressClick = false;
document.addEventListener("click", e => {
  if (!SHOWN || !G || suppressClick) return;
  const r = root(); if (!r || !r.contains(e.target)) return;
  const dob = e.target.closest("[data-do]"); if (dob) { onDo(dob.dataset.do); return; }
  const sb = e.target.closest("[data-sel]"); if (sb) { onSel(sb.dataset.sel); return; }
  const tb = e.target.closest("[data-tool]"); if (tb) { onTool(tb.dataset.tool); return; }
  const ab = e.target.closest("[data-abil]");
  if (ab) { const [k, s, col] = ab.dataset.abil.split(":"); commit(gg => tapAbility(gg, +s, +col, k)); return; }
  const chz = e.target.closest("[data-choose]");
  if (chz) { const i = +chz.dataset.choose; commit(gg => { const pk = gg.pick, en = gg.q[0]; if (!pk || pk.kind !== "choose" || !en) return; const op = en.ops[en.i]; gg.pick = null; en.ops.splice(en.i + 1, 0, ...op.options[i].ops); log(gg, pk.owner, `Chose: ${op.options[i].label}.`); en.i++; runQueue(gg); }); return; }
  const pr = e.target.closest("[data-pickref]");
  if (pr) { const [z, s, u] = pr.dataset.pickref.split(":"); commit(gg => resolvePick(gg, {z, s: +s, u})); return; }
  const pp = e.target.closest("[data-planpick]");
  if (pp) { commit(gg => { const pk = gg.pick, i = +pp.dataset.planpick; if (!pk || !canAct(pk.owner) || !pk.idx.includes(i) || pk.chosen.includes(i)) return;
    pk.chosen.push(i);
    if (pk.kind === "removeplan") { disruptPlan(gg, pk.owner, i); if (pk.chosen.length >= pk.n) finishPick(gg); } }); return; }
  const rp = e.target.closest("[data-revpick]");
  if (rp) { commit(gg => { const pk = gg.pick; if (!pk) return; const u = rp.dataset.revpick; const i = pk.chosen.indexOf(u); if (i >= 0) pk.chosen.splice(i, 1); else if (pk.chosen.length < pk.op.k) pk.chosen.push(u); }); return; }
  const pile = e.target.closest("[data-pile]");
  if (pile) {
    const [z, s] = pile.dataset.pile.split(":"); const seat = +s; const P = G.p[seat];
    if (z === "rest") pickModal(`${P.name}'s Rest Zone`, P.rest.slice().reverse(), seat, canAct(seat) ? [{k: "hand", label: "To hand", fn: (gg, u) => moveTo(gg, u, seat, "hand")}, {k: "bottom", label: "Bottom", fn: (gg, u) => moveTo(gg, u, seat, "bottom")}] : []);
    else if (z === "main" && canAct(seat)) commit(gg => { if (gg.active === seat && gg.phase === "main") { draw(gg, seat, 1); log(gg, seat, "Drew 1 card."); } else return "Use Tools → Draw 1 to draw outside your Main Phase."; });
    return;
  }
  const card = e.target.closest("[data-u]");
  if (card) { onCardClick(card); return; }
  const slot = e.target.closest(".slot[data-ref]");
  if (slot && G.pick) { onCardClick(slot); return; }
  if (slot && SEL && TT.has(slot.dataset.ref)) { const u = SEL; SEL = null; onDrop(u, slot.dataset.drop); return; }
  if (SEL && !e.target.closest(".sim-side, .sim-insp, .sim-bar, .tut")) { SEL = null; render(); }
});
document.addEventListener("mouseover", e => {
  if (!SHOWN || !G) return;
  if (drag && drag.started) return;
  const el = e.target.closest("#sim-root [data-id], #sim-root [data-hover]"); if (!el || el.closest(".sim-insp")) return;
  const id = el.dataset.id || el.dataset.hover;
  if (id && id !== PREVIEW) { PREVIEW = id; PREVIEW_U = el.dataset.u || null; const pv = $(".sim-insp"); if (pv) pv.innerHTML = inspHtml(); }
});
document.addEventListener("toggle", e => {
  const d = e.target; if (!(d instanceof HTMLDetailsElement) || !d.closest("#sim-root")) return;
  if (d.classList.contains("logbox")) { SET.logOpen = d.open; saveSet(); if (d.open) { const lg = $("#sim-log"); if (lg) lg.scrollTop = lg.scrollHeight; } }
  if (d.classList.contains("more")) { SET.moreOpen = d.open; saveSet(); }
}, true);
document.addEventListener("keydown", e => {
  if (!SHOWN || !G || e.target.closest("input,textarea,select")) return;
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
  openModal(`<h2 style="font-size:20px">Quick tutorial first</h2><p class="muted">Before your first match, take a short guided tour of the table: reading cards, playing them, and moving through your turn. You only do this once${H.S.me ? " for your account, on any device" : ""}.</p><div class="btnrow" style="justify-content:flex-end"><button class="btn" id="m-skip">Skip and play</button><button class="btn primary" id="m-tut">Start the tutorial</button></div>`);
  $("#m-tut").onclick = () => { closeLayer(); startTutorial(run); };
  $("#m-skip").onclick = () => { closeLayer(); run(); };  // never block a game (a friend may be waiting for a room code)
}
const TUT_STEPS = [
  {t: "Welcome to the table", b: "This is a practice game for learning the controls. Your side is the bottom half; your rival sits at the top.", hl: ".sim-board"},
  {t: "Read any card", pos: "right", b: "Whenever you tap a card (or point at it with a mouse), its picture, cost, Inspiration and text show in the panel on the left. Tap the picture there to see it bigger.", hl: ".sim-insp", wait: () => !!PREVIEW, doText: "Tap any card on the table."},
  {t: "Pick a card to play", pos: "right", b: "Your hand is along the bottom. Swipe sideways to scroll it.", hl: g => g.tutCheap ? `.sim-hand [data-u="${g.tutCheap}"]` : ".sim-hand", wait: g => { const L = SEL && locate(g, SEL); return !!(L && L.z === "hand" && CN(L.card.id).type === "character"); }, doText: "Tap the glowing Character in your hand."},
  {t: "Play it", b: "Selected cards show their actions on the right. You can also tap a glowing empty slot, or drag the card up onto the board.", hl: ".slot.target, [data-sel=play]", wait: g => g.p[0].adv.some(Boolean), doText: "Press Play, or tap a glowing slot."},
  {t: "Harmony pays for cards", pos: "right", b: "Each upright Scene gives 1 Harmony. The simulator taps Scenes for you; you can tap them yourself instead in Menu → Table, sleeves and settings.", hl: ".side.me .scenes"},
  {t: "Your Story", pos: "right", b: "These four cards are your Story. Move through all four Stages to win. The small face-down cards are Plans: they block your rival from advancing until they're disrupted.", hl: ".side.me .story"},
  {t: "The next-step button", pos: "left", b: "The big button on the right always does the next step of your turn: Go to Contact, Resolve Contact, End turn and so on.", hl: ".sim-side .bigbtn", wait: g => g.turn >= 2, doText: "Press the big button to end this turn."},
  {t: "Contact", pos: "right", b: "From your second turn on, your Characters face your rival's column by column. The higher Inspiration wins the Contact. A Character with nobody opposite Advances your Story or Disrupts a Plan.", hl: ".midline"},
  {t: "Menu and Undo", pos: "left", b: "☰ Menu holds the extras: draw, search your deck, shuffle, flip a coin, table and sleeve styles, concede, and this tutorial. In solo games ↶ Undo takes back your last move.", hl: "[data-do=menu], [data-do=undo]"},
  {t: "You're ready", b: "That's all you need to play. Card effects run automatically when the simulator can read them; anything else shows up on the right with the card text.", final: true}
];
function startTutorial(after, replay) {
  const opts = deckOptions();
  const opt = opts.filter(o => /^(td|cons):/.test(o.id)).find(o => !deckCheck(o.deck())) || opts.find(o => !deckCheck(o.deck()));
  if (!opt) { toast("No deck is available for the tutorial."); return; }
  if (NET) { NET.alive = false; NET = null; }
  stopLobbyPoll(); webLandscape();
  const g = setupGame([opt.deck(), null], [H.S.me ? H.S.me.username : (SET.name || "You"), "Practice dummy"], {first: 0, goldfish: true});
  g.p[1].mull = false; mulligan(g, 0, false); g.tut = true;
  const P = g.p[0], h = harmony(g, 0), cheap = c => CN(c.id).type === "character" && costOf(g, 0, c) <= h;
  let ch = P.hand.find(cheap);
  if (!ch) { const i = P.main.findIndex(cheap); if (i >= 0) { ch = P.main.splice(i, 1)[0]; const back = P.hand.shift(); if (back) P.main.unshift(back); P.hand.push(ch); } }
  g.tutCheap = ch ? ch.u : null;
  TUT = {i: 0, after: after || null, replay: !!replay, pay: SET.autoPay};
  SET.autoPay = true;
  G = g; HIST = []; VIEW = 0; SEL = null; PREVIEW = null; PREVIEW_U = null;
  render();
}
function tutCheck() { while (TUT && G && G.tut && TUT_STEPS[TUT.i].wait && TUT_STEPS[TUT.i].wait(G)) TUT.i++; }
function tutHtml() {
  const st = TUT_STEPS[TUT.i];
  return `<div class="tut ${st.pos ? "pos-" + st.pos : ""}" role="dialog" aria-live="polite" aria-label="Tutorial"><div class="tut-n">Tutorial · ${TUT.i + 1} of ${TUT_STEPS.length}</div><h3>${st.t}</h3><p>${st.b}</p>
    ${st.wait ? `<p class="tut-do">${st.doText}</p><div class="tut-row"><button class="tut-skip" data-do="tutnext">Skip this step</button></div>` : `<div class="tut-row"><button class="sbtn go" data-do="tutnext">${st.final ? "Start playing" : "Next"}</button></div>`}
    ${TUT.replay && !st.final ? `<button class="tut-skip tut-end" data-do="tutend">End tutorial</button>` : ""}</div>`;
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
const soPlugin = () => (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.ScreenOrientation) || null;
function setOrientation(want) {
  if (ORIENT === want) return; ORIENT = want;
  const so = soPlugin();
  if (so) { Promise.resolve(want ? so.lock({orientation: "landscape"}) : so.unlock()).catch(() => {}); return; }
  if (!want && FS_BY_US) { FS_BY_US = false; try { if (screen.orientation && screen.orientation.unlock) screen.orientation.unlock(); } catch {} if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); }
}
/* Browsers only lock orientation in full screen, and only from a tap; iOS Safari can't, so it shows the rotate hint instead. */
function webLandscape() {
  if (soPlugin() || !matchMedia("(pointer: coarse)").matches || document.fullscreenElement || !document.documentElement.requestFullscreen) return;
  document.documentElement.requestFullscreen({navigationUI: "hide"}).then(() => { FS_BY_US = true; return screen.orientation && screen.orientation.lock ? screen.orientation.lock("landscape") : null; }).catch(() => {});
}

/* ================= Public ================= */
window.HDLSim = {
  show() { SHOWN = true; render(); },
  hide() { SHOWN = false; stopLobbyPoll(); setOrientation(null); },
  tutorial() { SHOWN = true; startTutorial(null, true); },
  _state: () => G, _parse: parse, _commit: commit,
  _tut: () => TUT, _tutDone: tutDone,
  _t: {setupGame, mulligan, playCard, queue, runQueue, finishPick, resolvePick, retireSlot, disruptPlan, advanceStory, tapAbility, settle, newSlot, mkCard, inspOf, costOf, candidates, matches, countIn, onlyUseOk, setG: g => { G = g; }}
};
loadCustom().then(() => { if (SHOWN) render(); });
if (location.hash === "#play") window.HDLSim.show();
})();
