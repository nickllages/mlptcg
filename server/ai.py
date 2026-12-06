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
    {"type": "function", "function": {
        "name": "plan_deck",
        "description": "Plan a new deck by combining or modifying existing decks with a twist, e.g. combine a Hearth's Warming Eve deck with a Rarity plan-control deck, or rework the user's current deck to be more aggressive. Returns the Main Character, Story, and a ranked card-by-card list with reasons. The app then walks the user through it card by card in the Deck Builder.",
        "parameters": {"type": "object", "properties": {
            "sources": {"type": "array", "items": {"type": "string"}, "description": "What to combine: Main Characters (Rarity), themes (Hearth's Warming Eve, Nightmare Night, Pet), 'Rarity · Hearth's Warming Eve', or 'my deck' for the deck open in the builder."},
            "strategy": {"type": "string", "description": "The twist or play style, e.g. 'plan control', 'aggro', 'removal', 'tokens', 'items'."},
            "main_character": {"type": "string", "description": "Main Character to use if the user named one (e.g. Rarity)."},
            "owned_only": {"type": "boolean", "description": "Only cards the user owns."}}}}},
    {"type": "function", "function": {
        "name": "app_help",
        "description": "How to use MLPTCG itself: screens, buttons, saving, collections, the simulator, playing friends, installing on a phone.",
        "parameters": {"type": "object", "properties": {"topic": {"type": "string"}}}}},
]

APP_GUIDE = {
    "consensus": "Consensus tab: type in the search box to pick an archetype (Main Character like Rarity, theme like Hearth's Warming Eve or Nightmare Night, playstyle like Aggro, or a combination like 'Pinkie Pie · Nightmare Night'). Filter to tournament results or community builds, a Main Character printing or a Story. Tables show each card's play rate, average copies and Staple/Core/Flex/Tech label. 'Build consensus deck' loads the typical list into the Deck Builder; 'Copy consensus list' copies it as text.",
    "top decks": "Top Decks tab: tournament results grouped by event and placing, plus PonyRec community decks. Search by deck, player, event or card. Click a deck to see the list, copy it, open it in the builder, or add all its cards to your collection. Signed in, 'Decks I can build first' sorts by how much of each deck you own.",
    "cards": "Cards tab: the card database. Search by name, effect text, keyword or card number; filter by type, set, cost and keyword; tick 'Include unreleased' for upcoming sets. Click a card for full text, play rates per Main Character, your owned count, 'Add to deck' and 'Find replacements'.",
    "builder": "Deck Builder tab: search on the left, deck on the right. Click + to add, - to remove; choose a Main Character first to rank cards by how often its players run them. Checks show 50/15/4, 4-copy limit, Everyday Scenes and the Story. Use Save deck (to your account when signed in, otherwise this browser), Import list (paste text with card numbers), Copy list, and 'Swap' on cards you don't own. The assistant window at the bottom right of the builder can build a deck with you card by card.",
    "collection": "Collection tab (sign in first): set how many of each card you own with - / + or '4', import a list, copy your collection, and see the decks you're closest to building. The builder, Top Decks and assistant all use it.",
    "assistant": "Assistant tab and the builder's assistant window: ask for cards that fit a description, decks built around a strategy, replacements for cards you don't own, a check of your open deck, or to combine/modify decks with a twist. It runs on a local model on the PC hosting the app; if that's off, a simpler built-in helper answers.",
    "play": "Play tab: the simulator. Practice with no opponent, play both sides (hot-seat), challenge a signed-in friend from 'Signed-in players online', or use a room code. Drag cards from your hand to the board or select a card and use the buttons in the right rail. Characters with a [Tap] ability show an 'Ability' button. Effects run automatically when possible; otherwise a 'Resolve by hand' prompt shows the text. Harmony payment can be Automatic or Manual. 'Table & sleeves' changes backgrounds, playmats and sleeves (or upload your own).",
    "account": "Sign in with the button at the top right. Friends need the invite code shown in the server console (the admin also sees it under their name). Change your password from the same menu.",
    "phone": "Install on a phone: iPhone Safari → Share → Add to Home Screen; Android Chrome → menu → Install app. The phone must reach the PC running the server (same Wi-Fi, or Tailscale when away). A public read-only edition also runs on GitHub Pages.",
    "rules": "How to Play tab: a short rules primer (deck sizes, turn phases, keywords) plus links to full rulings.",
}

SYSTEM = """You are the deckbuilding assistant inside MLPTCG, a fan app for the Kayou My Little Pony Trading Card Game.
Game basics: a deck is 1 Main Character, a 50-card Main Deck (Characters, Events, Items; max 4 copies per card number),
a 15-card Scene Deck (Scenes make Harmony; Everyday Scenes are unlimited, others max 4) and a 4-card Story (one title, stages I-IV).
Players tap Scenes for Harmony to play cards. Characters fight in 3 columns in the Contact phase by comparing Inspiration.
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
- When the user wants to build, combine, blend, mix or rework a deck, call plan_deck. Then briefly say which Main Character and Story you picked and why, name the 3-5 most important cards with reasons, and tell them the app will walk them through the rest card by card in the Deck Builder.
- When the user asks how to do something in the app, call app_help and answer with the exact tab and button names.

About the app (MLPTCG): tabs are Consensus, Top Decks, Cards, Builder, Collection, Assistant, Play and How to Play.
Sign in at the top right. Decks save to the account when signed in. The Play tab is a full simulator with online challenges.
"""


def status(cfg):
    try:
        with urllib.request.urlopen(cfg["ollama_url"].rstrip("/") + "/api/tags", timeout=2) as r:
            models = [m.get("name") for m in json.load(r).get("models", [])]
    except Exception:
        return {"ready": False, "model": cfg.get("model"), "message": "Ollama isn't running. The built-in helper will answer instead."}
    want = cfg.get("model", "")
    if not any(m == want or m.split(":")[0] == want or m == want + ":latest" for m in models):
        return {"ready": False, "model": want, "message": f"Ollama is running but the model {want} isn't downloaded. Set it up from the Assistant page or your account menu."}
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


def app_help(topic):
    t = (topic or "").lower()
    keys = {"consensus": ["consensus", "archetype", "staple", "play rate"], "top decks": ["top deck", "tournament", "decklist", "event"],
            "cards": ["card database", "cards tab", "search card", "unreleased"], "builder": ["builder", "build", "save", "import", "export", "swap", "copy list"],
            "collection": ["collection", "own", "binder"], "assistant": ["assistant", "ai", "helper", "chat"],
            "play": ["play", "simulator", "sim", "game", "friend", "challenge", "room", "sleeve", "playmat", "background", "harmony payment", "ability"],
            "account": ["sign in", "login", "log in", "account", "password", "invite"], "phone": ["phone", "iphone", "android", "install", "mobile", "app store"],
            "rules": ["rules", "how to play", "turn", "phase"]}
    hits = [k for k, ws in keys.items() if any(w in t for w in ws)] or list(APP_GUIDE)
    return {"guide": {k: APP_GUIDE[k] for k in hits[:3]}}


def _compact_plan(p):
    if not isinstance(p, dict) or p.get("error"):
        return p
    return {"sources": p["sources"], "main_character": p["main_character"], "story_title": (p["story"][0]["title"] if p["story"] else None),
            "top_cards": [{"id": s["id"], "name": s["name"], "qty": s["qty"], "why": s["why"][:2]} for s in p["steps"][:12]],
            "main_cards_planned": p["main_total"], "cuts_from_current_deck": [c["id"] for c in p.get("cuts", [])][:6]}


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
        if name == "plan_deck":
            srcs = args.get("sources") or []
            if isinstance(srcs, str):
                srcs = [srcs]
            use_base = any(str(s).lower() in ("my deck", "your deck", "current deck", "this deck", "open deck") for s in srcs) or args.get("modify")
            return engine.plan_deck(sources=srcs, strategy=args.get("strategy") or "", main_character=args.get("main_character"),
                                    base_deck=deck if use_base else None, owned=owned, owned_only=bool(args.get("owned_only")))
        if name == "app_help":
            return app_help(args.get("topic") or "")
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
    used, cards, last_options, coach = [], set(), [], None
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
                        "tools": used, "cards": sorted(mentioned | set(last_options[:8])), "seconds": round(time.time() - t0, 1), "coach": coach}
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
                if fn.get("name") == "plan_deck" and isinstance(result, dict) and not result.get("error"):
                    coach = result
                    cards.update([s["id"] for s in result["steps"]] + [s["id"] for s in result["story"]] + [result["main_character"]["id"] or ""])
                    convo.append({"role": "tool", "tool_name": "plan_deck", "content": _trim(_compact_plan(result))})
                    continue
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
    from engine import canon_text
    text = canon_text(text)
    low = text.lower()
    # How do I use the app?
    if re.search(r"\b(how (do|can|to)|where (is|do|can)|what does|help me use|how does)\b", low) and re.search(r"\b(app|tab|button|save|sign|install|collection|builder|simulator|play|friend|sleeve|import|consensus|assistant|phone)\b", low):
        g = app_help(text)["guide"]
        return {"reply": "\n".join(f"**{k.title()}**: {v}" for k, v in g.items()), "cards": []}
    # Build / combine / rework a deck
    if re.search(r"\b(combine|combining|blend|mix|merge|build me|make me|make a|build a|create a|rework|modify|twist|hybrid)\b", low):
        names = sorted(list(engine.archetypes) + list(engine.themes), key=len, reverse=True)
        srcs, rest = [], low
        for n in names:
            if n.lower() in rest:
                srcs.append(n); rest = rest.replace(n.lower(), " ")
        if re.search(r"\b(my|this|current|open) deck\b", low) and deck:
            srcs.append("my deck")
        mc = next((s for s in srcs if s in engine.archetypes), None)
        if "rarity" in low and "rarity" not in [s.lower() for s in srcs]:
            srcs.append("Rarity")
        r = engine.plan_deck(sources=srcs, strategy=rest, main_character=None, base_deck=deck if "my deck" in srcs else None, owned=owned)
        if r.get("error"):
            return {"reply": r["error"], "cards": []}
        top = r["steps"][:5]
        lines = [f"Plan from {' + '.join(s['name'] for s in r['sources'])}" + (f" with a {', '.join(r['twist_roles']).replace('-', ' ')} twist" if r["twist_roles"] else "") + ":",
                 f"- Main Character: **{r['main_character']['name']}** ({r['main_character']['id']}). {r['main_character']['why']}.",
                 f"- Story: **{r['story'][0]['title']}**" if r["story"] else "- Story: pick one in the builder",
                 "Key cards:"] + [f"- **{s['name']}** ({s['id']}) ×{s['qty']}: {'; '.join(s['why'][:2])}" for s in top] + \
                ["I'll walk you through every card in the Deck Builder so you can accept, skip or swap each one."]
        return {"reply": "\n".join(lines), "cards": [s["id"] for s in top], "coach": r}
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
