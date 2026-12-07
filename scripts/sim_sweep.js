/* Card-effect sweep for the simulator (test helper, not shipped). Run it in the browser console on the Play page: paste this file, then runSweep(). */
window.runSweep = function () {
  const T = HDLSim._t, C = HDL.C, key = HDL.key, txt = HDL.txt, P = HDLSim._parse;
  const seen = new Set(), ids = [];
  for (const k in C) { const b = key(k); if (seen.has(b)) continue; seen.add(b); const c = C[b] || C[k]; if (c && txt(c) && c.type !== "token" && c.type !== "main-character") ids.push(b); }
  const byKw = kw => Object.keys(C).find(k => C[k].type === "character" && (C[k].kw || []).includes(kw) && key(k) === k);
  const uni = byKw("Unicorn"), peg = byKw("Pegasus"), ep = byKw("Earth Pony");
  const evId = Object.keys(C).find(k => C[k].type === "event" && key(k) === k), itId = Object.keys(C).find(k => C[k].type === "item" && key(k) === k);
  const deck = HDL.consensusFor("mc:Rarity");
  const chars = Object.keys(C).filter(k => C[k].type === "character" && key(k) === k && txt(C[k]) !== undefined);
  const findChar = (g, kw) => chars.find(k => T.matches(g, 0, {u: "x", id: k}, {kw: [kw]}));
  const presentKey = Object.keys(C).find(k => /Present/.test(C[k].name || "") && C[k].type === "token");
  function board(id) {
    const g = T.setupGame([deck, deck], ["A", "B"], {first: 0});
    T.mulligan(g, 0, false); T.mulligan(g, 1, false);
    g.turn = 3; g.phase = "main"; g.active = 0; g.q = []; g.pick = null;
    for (const s of [0, 1]) {
      const p = g.p[s];
      p.adv = [uni, peg, ep].map(id => T.newSlot(T.mkCard(id)));
      p.adv[0].tok.Treat = 1; p.adv[1].items = [T.mkCard(itId)];
      while (p.scenes.length < 7 && p.sdeck.length) { const sc = p.sdeck.pop(); sc.t = false; sc.f = p.scenes.length % 2 === 1; p.scenes.push(sc); }
      p.rest.push(T.mkCard(evId), T.mkCard(itId), T.mkCard(uni));
      while (p.hand.length < 5 && p.main.length) p.hand.push(p.main.pop());
      p.adv[2].tapped = true; const ts = p.scenes[1]; if (ts) ts.t = true;
    }
    // Characters the card's text names (「Pet」, 「Nightmare Night」 …) on both sides and in the Retirement Area.
    const kws = id ? [...new Set([...(txt(C[id]) || "").matchAll(/[「\[]([^」\]]+)[」\]]/g)].map(m => m[1]))] : [];
    let col = 0;
    for (const kw of kws) { const m = findChar(g, kw); if (!m) continue; if (col < 2) { g.p[0].adv[col] = T.newSlot(T.mkCard(m)); g.p[1].adv[col] = T.newSlot(T.mkCard(m)); col++; } g.p[0].rest.push(T.mkCard(m)); g.p[0].hand.push(T.mkCard(m)); }
    g.p[0].adv[0].tok.Treat = 1; g.p[0].adv[0].tok.Present = 1; g.p[0].adv[0].hadTreat = true; g.p[0].adv[1].items = [T.mkCard(itId)];
    return g;
  }
  const snap = g => JSON.stringify(g, (k, v) => (k === "log" || k === "reveal" || k === "created" || k === "ts") ? undefined : v);
  function auto(g, rec) {
    for (let i = 0; i < 60; i++) {
      T.runQueue(g); const pk = g.pick; if (!pk) break;
      if (pk.kind === "pick") { pk.chosen = pk.cand.slice(0, Math.min(pk.n, pk.cand.length)); T.finishPick(g); }
      else if (pk.kind === "reveal") { pk.chosen = pk.cards.filter(c => T.revOk(g, pk, c)).slice(0, pk.op.k || 1).map(c => c.u); T.finishPick(g); }
      else if (pk.kind === "choose") { const en = g.q[0], op = en.ops[en.i]; g.pick = null; en.ops.splice(en.i + 1, 0, ...op.options[0].ops); en.i++; }
      else if (pk.kind === "lookplan") { pk.chosen = pk.idx.slice(0, pk.n); T.finishPick(g); }
      else if (pk.kind === "removeplan") { for (const ix of pk.idx.slice(0, pk.n)) T.disruptPlan(g, pk.owner, ix, true); T.finishPick(g); }
      else if (pk.kind === "manual") { rec.manual.push(pk.text); T.finishPick(g); }
      else if (pk.kind === "unwrap") T.answerUnwrap(g, true);
      else { rec.err.push("unknown pick " + pk.kind); g.pick = null; break; }
    }
    if (g.q.length) rec.err.push("queue left " + g.q.length);
  }
  const res = [];
  for (const id of ids) {
    const c = C[id], p = P(id), rec = {id, type: c.type, err: [], manual: [], noop: [], ran: []};
    const step = (name, fn) => {
      let g; try { g = board(id); const pre = fn(g, true); if (pre === "skip") return; const before = snap(g); const r = fn(g, false); if (typeof r === "string" && r) { rec.err.push(name + ": refused: " + r); return; } auto(g, rec); rec.ran.push(name); if (snap(g) === before) rec.noop.push(name); }
      catch (e) { rec.err.push(name + ": " + e.message + " @ " + (e.stack || "").split("\n")[1]); }
    };
    if (c.type === "character") {
      step("play", (g, setup) => { if (setup) { g.p[0].adv[2] = null; const cd = T.mkCard(id); g.p[0].hand.push(cd); g._u = cd.u; return; } return T.playCard(g, 0, g._u, 2, true); });
      for (const kind of ["tap", "act", "dact"]) if (p[kind].length) step(kind, (g, setup) => { if (setup) { g.p[0].adv[2] = T.newSlot(T.mkCard(id)); if (kind === "act") g.p[0].adv[2].tok.Treat = 1; g.p[0].adv[2].items = [T.mkCard(itId)]; return; } return T.tapAbility(g, 0, 2, kind); });
      if (p.farewell.length) step("farewell", (g, setup) => { if (setup) { g.p[0].adv[2] = T.newSlot(T.mkCard(id)); g.p[0].adv[2].tok.Present = 1; return; } T.retireSlot(g, 0, 2, "effect"); });
    }
    if (p.preplan.length || /\[Pre-plan\]/.test(txt(c))) step("preplan", (g, setup) => { if (setup) { g.p[1].plans[0] = T.mkCard(id); return; } const before = g.p[1].rest.length; const r = T.disruptPlan(g, 0, 0); return r; });
    if (c.type === "event") step("play", (g, setup) => { if (setup) { const cd = T.mkCard(id); g.p[0].hand.push(cd); g._u = cd.u; return; } return T.playCard(g, 0, g._u, null, true); });
    if (c.type === "item") step("adorn", (g, setup) => {
      if (setup) { const oa = p.passive.find(x => x.p === "onlyadorn"); if (oa && oa.what.kw[0]) { const mid = Object.keys(C).find(k => C[k].type === "character" && key(k) === k && ((C[k].kw || []).includes(oa.what.kw[0]) || C[k].name === oa.what.kw[0])); if (mid) g.p[0].adv[2] = T.newSlot(T.mkCard(mid)); } g.p[0].adv[2].items = []; const cd = T.mkCard(id); g.p[0].hand.push(cd); g._u = cd.u; return; }
      return T.playCard(g, 0, g._u, 2, true); });
    if (c.type === "scene" && p.boost.length) step("boost", (g, setup) => {
      if (setup) { const w = p.boost[0].what || {kw: []}; const want = w.kw && w.kw[0]; const mid = want && Object.keys(C).find(k => C[k].type === "character" && key(k) === k && ((C[k].kw || []).includes(want) || C[k].name === want)); if (mid) g.p[0].adv[0] = T.newSlot(T.mkCard(mid)); g.p[0].adv[0].tok = {};
        g.phase = "exchange"; g.ex = {i: 0, cur: {i: 0, kind: "contact"}, boost: {stage: "active", flips: [0, 0]}}; const sc = T.mkCard(id); sc.f = false; sc.t = false; g.p[0].scenes.push(sc); g._u = sc.u; return; }
      return T.flipBoost(g, 0, g._u); });
    if (p.explore.length) step("explore", (g, setup) => { if (setup) return; T.queue(g, 0, T.mkCard(id), "explore"); });
    if (p.story.length) step("story", (g, setup) => { if (setup) return; T.queue(g, 0, T.mkCard(id), "story"); });
    for (const tr of p.trig) step("trig:" + tr.ev, (g, setup) => { if (setup) { if (c.type === "character") g.p[0].adv[2] = T.newSlot(T.mkCard(id)); return; } g.q.push({id: "t", seat: 0, card: {u: c.type === "character" ? g.p[0].adv[2].c.u : "x", id}, kind: "trigger", ops: tr.ops.slice(), i: 0}); });
    if (p.manual) rec.err.push("unparsed text (" + p.manual + ")");
    res.push(rec);
  }
  return res;
};
