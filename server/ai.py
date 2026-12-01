"""Local deckbuilding assistant.

Uses a model running in Ollama on this PC (default qwen3:8b) with tool calling: the model asks
for card searches, replacements, deck searches and deck analysis, and the engine answers from the
real card and deck data. If Ollama isn't running, a rule-based helper answers instead.
"""
import json
import re
import time
import urllib.error
import urllib.request

TOOLS = [
    {"type": "function", "function": {
        "name": "search_cards",
        "description": "Search the card database. Use structured filters when the user gives criteria. Returns card numbers, names, cost, inspiration, keywords, effect text and play rates.",
        "parameters": {"type": "object", "properties": {
            "query": {"type": "string", "description": "Free-text description of what the card should do, e.g. 'draw a card when retired'."},
            "type": {"type": "string", "enum": ["character", "event", "item", "scene", "story", "main-character"]},
            "cost_min": {"type": "integer"}, "cost_max": {"type": "integer"},
            "insp_min": {"type": "integer", "description": "Minimum Inspiration."},
            "keywords": {"type": "array", "items": {"type": "string"}, "description": "Card keywords that must all be present, e.g. ['Pegasus'], ['Nightmare Night'], ['Rainbow Dash']."},
            "families": {"type": "array", "items": {"type": "string", "enum": [
                "removal", "card-advantage", "card-filtering", "ramp", "self-buff", "targeted-buff", "anthem", "protection",
                "recursion", "give-token", "use-token", "debuff", "tempo", "plan-story", "plan-disruption", "scene-engine",
                "scene-disruption", "hand-disruption", "win-condition", "tribal-synergy"]}, "description": "Card roles."},
            "text_contains": {"type": "string", "description": "Exact phrase that must appear in the effect text."},
            "archetype": {"type": "string", "description": "Main Character name to rank by how often that deck plays the card."},
            "owned_only": {"type": "boolean", "description": "Only cards in the user's collection."},
            "limit": {"type": "integer"}}}}},
    {"type": "function", "function": {
        "name": "find_replacements",
        "description": "Find substitutes for a card the user doesn't own or wants to cut. Ranks by same role, similar effect, cost, and how often the archetype plays them.",
        "parameters": {"type": "object", "required": ["card"], "properties": {
            "card": {"type": "string", "description": "Card number (preferred, e.g. BP01-SPR10) or exact name."},
            "archetype": {"type": "string", "description": "Main Character name of the deck."},
            "owned_only": {"type": "boolean", "description": "Only suggest cards the user owns."},
            "limit": {"type": "integer"}}}}},
    {"type": "function", "function": {
        "name": "find_decks",
        "description": "Find real decklists (PonyRec community decks and DreamTCG tournament results) that match a strategy, archetype or card.",
        "parameters": {"type": "object", "properties": {
            "strategy": {"type": "string", "description": "e.g. 'aggro movement', 'control with removal', 'tokens', 'items', 'ramp into big characters'."},
            "archetype": {"type": "string", "description": "Main Character (e.g. Applejack), theme (e.g. Nightmare Night, Hearth's Warming Eve, Pet, Villain) or both joined with · ."},
            "tournament_only": {"type": "boolean"},
            "include_card": {"type": "string", "description": "Card number or name the deck must play."},
            "buildable_first": {"type": "boolean", "description": "Prefer decks the user can build from their collection."},
            "limit": {"type": "integer"}}}}},
    {"type": "function", "function": {
        "name": "get_deck",
        "description": "Full decklist and description for a deck id returned by find_decks.",
        "parameters": {"type": "object", "required": ["deck_id"], "properties": {"deck_id": {"type": "string"}}}}},
    {"type": "function", "function": {
        "name": "archetype_consensus",
        "description": "Most played cards for an archetype (Main Character, theme such as Nightmare Night, or both), with play rate and average copies.",
        "parameters": {"type": "object", "required": ["archetype"], "properties": {
            "archetype": {"type": "string"}, "tournament_only": {"type": "boolean"}}}}},
    {"type": "function", "function": {
        "name": "analyze_current_deck",
        "description": "Check the deck the user has open in the builder: rule problems, curve, roles, missing staples, unusual picks, and cards they don't own.",
        "parameters": {"type": "object", "properties": {}}}},
]

SYSTEM = """You are the deckbuilding assistant inside Harmony Deck Lab, a fan app for the Kayou My Little Pony Trading Card Game.
Game basics: a deck is 1 Main Character, a 50-card Main Deck (Characters, Events, Items; max 4 copies per card number),
a 15-card Scene Deck (Scenes make Harmony; Everyday Scenes are unlimited, others max 4) and a 4-card Story (one title, stages I-IV).
Players tap Scenes for Harmony to play cards. Characters fight in 3 columns in the Exchange phase by comparing Inspiration.
You win by advancing your Main Character to Story stage IV. Effects referring to 「Name」 count every printing with that name.
Many cards share a name (e.g. dozens of "Applejack" cards), so always identify cards by card number, e.g. "Applejack (BP02-CR04)".

Rules for you:
- Use the tools for every fact about cards and decks. Never invent card numbers, effects or statistics.
- Prefer released cards. Mention play rates when they help ("in 93% of Applejack tournament decks").
- When the user doesn't own a card, use find_replacements with owned_only=true first, then without it if nothing fits.
- Only add filters the user asked for. Don't add a Main Character, tournament_only or text_contains on your own.
- Card text says "Retire" for removal; use families=["removal"] rather than text_contains.
- Only recommend cards and decks that appear in tool results. If a result has a "note" about dropped filters, tell the user.
- Keep answers short and practical: a few bullet points with card numbers and one-line reasons.
"""


def status(cfg):
    try:
        with urllib.request.urlopen(cfg["ollama_url"].rstrip("/") + "/api/tags", timeout=2) as r:
            models = [m.get("name") for m in json.load(r).get("models", [])]
    except Exception:
        return {"ready": False, "model": cfg.get("model"), "message": "Ollama isn't running. The built-in helper will answer instead."}
    want = cfg.get("model", "")
    if not any(m == want or m.split(":")[0] == want or m == want + ":latest" for m in models):
        return {"ready": False, "model": want, "message": f"Ollama is running but the model {want} isn't downloaded. Run: ollama pull {want}"}
    return {"ready": True, "model": want, "message": "Local AI ready"}


def _lev(a, b):
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        cur = [i]
        for j, cb in enumerate(b, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (ca != cb)))
        prev = cur
    return prev[-1]


def _fix_args(engine, args, deck):
    """Small models mistype card numbers and invent archetype names; snap them to real ones."""
    known = {a.lower(): a for a in list(engine.archetypes) + list(engine.themes)}
    arch = args.get("archetype")
    if arch:
        parts = [p.strip() for p in re.split(r"[·+/]", str(arch)) if p.strip()]
        if not all(p.lower() in known for p in parts):
            mc = engine.card(deck["mc"]) if deck and deck.get("mc") else None
            if mc:
                args["archetype"] = mc["name"]
            else:
                args.pop("archetype", None)
    elif deck and deck.get("mc") and engine.card(deck["mc"]):
        args["archetype"] = engine.card(deck["mc"])["name"]
    for f in ("card", "include_card"):
        ref = args.get(f)
        if not ref:
            continue
        m = re.search(r"※?(?:[A-Z]{2}\d{2}[A-Z]?-[A-Z]+\d+[A-Z]?|PR\d+)", str(ref), re.I)
        if m and engine.key(m.group(0).upper()) in engine.by_id:
            args[f] = engine.key(m.group(0).upper())
            continue
        pool = []
        if deck:
            for z in ("main", "scene", "story"):
                pool += list((deck.get(z) or {}).keys())
        if m:
            cand = pool or list(engine.canon_ids)
            best = min(cand, key=lambda k: _lev(k, m.group(0).upper()), default=None)
            if best and _lev(best, m.group(0).upper()) <= 2:
                args[f] = best
    return args


def run_tool(engine, name, args, owned, deck=None):
    args = dict(args or {})
    args.pop("owned", None)
    args = _fix_args(engine, args, deck)
    result = _run(engine, name, args, owned, deck)
    # If a search comes back empty, relax optional constraints one at a time and say so.
    relax = {"search_cards": ["text_contains", "query", "cost_min", "insp_min", "families", "keywords"],
             "find_decks": ["tournament_only", "include_card", "archetype_mc", "strategy"]}.get(name, [])
    dropped = []
    if name == "archetype_consensus" and isinstance(result, dict) and result.get("error") and args.get("tournament_only"):
        args["tournament_only"] = False
        dropped.append("tournament_only")
        result = _run(engine, name, args, owned, deck)
    while _empty(result) and relax:
        f = relax.pop(0)
        if f == "archetype_mc" and args.get("archetype") and "·" in str(args["archetype"]):
            parts = [p.strip() for p in str(args["archetype"]).split("·")]
            keep = [p for p in parts if p not in engine.archetypes]
            if keep and keep != parts:
                args["archetype"] = " · ".join(keep)
                dropped.append("Main Character")
                result = _run(engine, name, args, owned, deck)
            continue
        if args.get(f) not in (None, "", [], False):
            args.pop(f)
            dropped.append(f)
            result = _run(engine, name, args, owned, deck)
    if dropped and isinstance(result, dict):
        result["relaxed_filters"] = dropped
        result["note"] = "Nothing matched every filter, so these were dropped: " + ", ".join(dropped)
    return result


def _empty(r):
    if not isinstance(r, dict) or r.get("error"):
        return False
    for k in ("cards", "decks", "options"):
        if k in r:
            return not r[k]
    return False


def _run(engine, name, args, owned, deck):
    args = dict(args)
    try:
        if name == "search_cards":
            return engine.search_cards(owned=owned, **args)
        if name == "find_replacements":
            excl = args.pop("exclude", None)
            if excl is None and deck:
                excl = [k for k, q in (deck.get("main") or {}).items() if int(q) >= 4]
            return engine.find_replacements(owned=owned, exclude=excl, **args)
        if name == "find_decks":
            return engine.find_decks(owned=owned, **args)
        if name == "get_deck":
            return engine.deck_summary(args.get("deck_id"))
        if name == "archetype_consensus":
            return engine.consensus(args.get("archetype"), args.get("tournament_only", False))
        if name == "analyze_current_deck" or name == "analyze_deck":
            if not deck:
                return {"error": "No deck is open in the builder."}
            return engine.analyze_deck(deck, owned)
        if name == "buildable":
            return {"decks": engine.buildable(owned or {}, args.get("archetype"))}
    except TypeError as e:
        return {"error": f"Bad arguments for {name}: {e}"}
    return {"error": f"Unknown tool {name}"}


def _post(url, payload, timeout=180):
    req = urllib.request.Request(url, data=json.dumps(payload).encode(), headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.load(r)


def _trim(obj, limit=6000):
    s = json.dumps(obj, ensure_ascii=False)
    return s if len(s) <= limit else s[:limit] + '..."(truncated)"'


def chat(engine, cfg, messages, owned, deck=None):
    st = status(cfg)
    if not st["ready"]:
        out = fallback(engine, messages[-1]["content"], owned, deck)
        out["engine"] = "built-in"
        out["note"] = st["message"]
        return out
    sys_msg = SYSTEM
    if owned is not None:
        sys_msg += f"\nThe user is signed in and has {len(owned)} different cards in their collection."
    else:
        sys_msg += "\nThe user is not signed in, so their collection is unknown."
    if deck and (deck.get("main") or deck.get("mc")):
        mc = engine.card(deck.get("mc")) if deck.get("mc") else None
        sys_msg += f"\nThe builder has a deck open: '{deck.get('name')}', Main Character {mc['name'] + ' (' + mc['id'] + ')' if mc else 'not chosen'}, {sum((deck.get('main') or {}).values())} Main Deck cards."
        lines = []
        for z in ("main", "scene", "story"):
            for k, q in (deck.get(z) or {}).items():
                c = engine.card(k)
                if c:
                    o = "" if owned is None else f", owns {owned.get(engine.key(k), 0)}"
                    lines.append(f"{engine.key(k)} {c['name']} x{q} ({z}{o})")
        sys_msg += "\nOpen deck cards (copy these card numbers exactly):\n" + "\n".join(lines[:80])
        if mc:
            sys_msg += f"\nUse archetype '{mc['name']}' for this deck."
    convo = [{"role": "system", "content": sys_msg}] + [{"role": m["role"], "content": m["content"]} for m in messages]
    used, cards, last_options = [], set(), []
    url = cfg["ollama_url"].rstrip("/") + "/api/chat"
    t0 = time.time()
    try:
        for _ in range(6):
            resp = _post(url, {"model": cfg["model"], "messages": convo, "tools": TOOLS, "stream": False, "think": False,
                               "options": {"temperature": 0.3, "num_ctx": 16384}})
            msg = resp.get("message") or {}
            calls = msg.get("tool_calls") or []
            if not calls:
                text = re.sub(r"<think>.*?</think>", "", msg.get("content") or "", flags=re.S).strip()
                mentioned = set(_ids(engine, text))
                asked = set(_ids(engine, " ".join(m["content"] for m in messages)))
                if deck:
                    asked |= {engine.key(k) for z in ("main", "scene", "story") for k in (deck.get(z) or {})} | {engine.key(deck.get("mc") or "")}
                unsupported = mentioned - cards - asked
                if used and unsupported:
                    text += ("\n\n_Check: " + ", ".join(sorted(unsupported)) + " didn't come from the database search, so treat it with caution._")
                if used and last_options:
                    named = mentioned & set(last_options)
                    if not named:
                        text += "\n\nTop matches from the database:\n" + "\n".join(
                            f"- {engine.card(k)['name']} ({k})" for k in last_options[:5] if engine.card(k))
                return {"reply": text or "I couldn't come up with an answer. Try rephrasing.", "engine": cfg["model"],
                        "tools": used, "cards": sorted(mentioned | set(last_options[:8])), "seconds": round(time.time() - t0, 1)}
            convo.append({"role": "assistant", "content": msg.get("content") or "", "tool_calls": calls})
            for call in calls:
                fn = call.get("function") or {}
                args = fn.get("arguments") or {}
                if isinstance(args, str):
                    try:
                        args = json.loads(args)
                    except ValueError:
                        args = {}
                result = run_tool(engine, fn.get("name"), args, owned, deck)
                used.append({"tool": fn.get("name"), "args": args})
                cards.update(_ids(engine, json.dumps(result)))
                opts = result.get("options") or result.get("cards") or []
                if opts and isinstance(opts, list) and isinstance(opts[0], dict) and opts[0].get("id"):
                    last_options = [o["id"] for o in opts]
                convo.append({"role": "tool", "tool_name": fn.get("name"), "content": _trim(result)})
        return {"reply": "That took too many steps. Try a narrower question.", "engine": cfg["model"], "tools": used, "cards": []}
    except (urllib.error.URLError, TimeoutError, OSError) as e:
        out = fallback(engine, messages[-1]["content"], owned, deck)
        out.update(engine="built-in", note=f"The local model didn't respond ({e}). Answered with the built-in helper.")
        return out


def _ids(engine, text):
    found = set()
    for m in re.finditer(r"※?(?:[A-Z]{2}\d{2}[A-Z]?-[A-Z]+\d+[A-Z]?|PR\d+)", text or ""):
        k = engine.key(m.group(0))
        if k in engine.by_id:
            found.add(k)
    return list(found)[:40]


# ---------------- built-in helper (no model) ----------------
def _fmt_card(c):
    bits = [f"**{c['name']}** ({c['id']})"]
    meta = []
    if c.get("cost") is not None:
        meta.append(f"{c['cost']} Harmony")
    if c.get("inspiration") is not None:
        meta.append(f"{c['inspiration']} Insp")
    if c.get("owned") is not None:
        meta.append(f"own {c['owned']}")
    if meta:
        bits.append("· " + ", ".join(meta))
    if c.get("why"):
        bits.append("· " + "; ".join(c["why"]))
    return " ".join(bits)


def fallback(engine, text, owned, deck):
    low = text.lower()
    arch = None
    for a in engine.archetypes:
        if a.lower() in low:
            arch = a
    if deck and deck.get("mc") and not arch:
        mc = engine.card(deck["mc"])
        arch = mc["name"] if mc else None
    replace = re.search(r"\b(replace|replacement|substitute|instead of|swap|don'?t (own|have)|alternative)", low)
    if replace:
        ref = None
        m = re.search(r"※?(?:[A-Z]{2}\d{2}[A-Z]?-[A-Z]+\d+[A-Z]?|PR\d+)", text, re.I)
        if m:
            ref = m.group(0).upper()
        else:
            m = re.search(r"(?:replace|for|instead of|substitute|own|have)\s+[\"“']?([A-Za-z!' .-]{3,40}?)[\"”']?(?:\s+(?:in|for|with)\b|[?.!]|$)", text, re.I)
            ref = m.group(1).strip() if m else None
        if ref:
            r = engine.find_replacements(ref, archetype=arch, owned=owned, owned_only=False, limit=6)
            if "error" in r:
                return {"reply": r["error"], "cards": []}
            rep = r["replacing"]
            lines = [f"Options to replace **{rep['name']}** ({rep['id']})" + (f" in {r['archetype']}" if r.get("archetype") else "") + ":"]
            lines += ["- " + _fmt_card(c) for c in r["options"]]
            return {"reply": "\n".join(lines), "cards": [rep["id"]] + [c["id"] for c in r["options"]]}
        if deck and owned is not None:
            a = engine.analyze_deck(deck, owned)
            miss = a.get("not_owned") or []
            if not miss:
                return {"reply": "You own every card in the open deck.", "cards": []}
            lines = ["Cards in your open deck you don't own, with the best substitute you do own:"]
            ids = []
            for mm in miss[:8]:
                r = engine.find_replacements(mm["id"], archetype=arch, owned=owned, owned_only=True, exclude=list(deck.get("main", {}).keys()), limit=1)
                opt = (r.get("options") or [None])[0]
                ids.append(mm["id"])
                if opt:
                    ids.append(opt["id"])
                lines.append(f"- **{mm['name']}** ({mm['id']}) ×{mm['need']} → " + (_fmt_card(opt) if opt else "nothing similar in your collection"))
            return {"reply": "\n".join(lines), "cards": ids}
        return {"reply": "Tell me which card to replace, ideally by card number, like “replace BP01-SPR10”.", "cards": []}
    if re.search(r"\bdecks?\b|\bstrateg|\barchetype|\blist", low) and not re.search(r"\bcards?\b(?! advantage)", low):
        r = engine.find_decks(text, archetype=arch, owned=owned, buildable_first=bool(re.search(r"\b(own|build|collection)\b", low)), limit=6)
        if not r["decks"]:
            return {"reply": "No decks matched. Try naming a Main Character or a style like aggro, control, ramp or tokens.", "cards": []}
        lines = ["Decks that fit" + (f" ({', '.join(r['strategy_targets'])})" if r["strategy_targets"] else "") + ":"]
        for d in r["decks"]:
            extra = []
            if d.get("rank"):
                extra.append(f"#{d['rank']} at {d.get('event')}")
            if d.get("leans_into"):
                extra.append("leans into " + ", ".join(d["leans_into"]))
            if d.get("you_own_pct") is not None:
                extra.append(f"you own {d['you_own_pct']}%")
            lines.append(f"- **{d['name'] or d['archetype']}** [{d['archetype']}] avg cost {d['avg_cost']} · " + " · ".join(extra) + f" [deck:{d['id']}]")
        return {"reply": "\n".join(lines), "cards": [], "decks": [d["id"] for d in r["decks"]]}
    if re.search(r"\b(analy[sz]e|check|review|what('?s| is) wrong|improve)\b", low) and deck:
        a = engine.analyze_deck(deck, owned)
        lines = [f"**{deck.get('name', 'Your deck')}** · {a['counts']['main']}/50 main · avg cost {a['avg_cost']}"]
        lines += ["- " + i for i in a["issues"]] or ["- Deck is legal."]
        if a.get("missing_staples"):
            lines.append("Often played in " + (a["archetype"] or "this archetype") + " but missing here:")
            lines += [f"- **{m['name']}** ({m['id']}) in {round(m['play_rate'] * 100)}% of decks" for m in a["missing_staples"][:6]]
        return {"reply": "\n".join(lines), "cards": [m["id"] for m in a.get("missing_staples", [])]}
    r = engine.search_cards(text, archetype=arch, owned=owned, limit=10)
    if not r["cards"]:
        return {"reply": "No cards matched. Try a role (removal, draw, ramp), a keyword (Pegasus, Nightmare Night) or a cost (cost 3 or less).", "cards": []}
    f = r["filters"]
    head = "Cards matching " + (", ".join(f"{k}={v}" for k, v in f.items()) if f else "your search") + f" ({r['count']} found):"
    return {"reply": "\n".join([head] + ["- " + _fmt_card(c) for c in r["cards"]]), "cards": [c["id"] for c in r["cards"]]}
