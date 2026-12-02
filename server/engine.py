"""Deckbuilding engine: card search, replacement finder, strategy deck search and deck analysis.

Pure Python, no dependencies. Loads data/cards.json and data/decks.json once at startup.
Every function returns plain dicts so the HTTP API and the local AI model can both use them.
"""
import json
import math
import os
import re
from collections import Counter, defaultdict

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
STAGES = {"I": 1, "II": 2, "III": 3, "IV": 4}
ZONE_OF = {"main-character": "mc", "scene": "scene", "story": "story",
           "character": "main", "event": "main", "item": "main"}
RELEASED = {"released", "dream-only"}

# Words people use for a strategy, mapped to PonyRec's card "function families".
FAMILY_SYNONYMS = {
    "removal": ["removal", "remove", "retire", "kill", "destroy", "answer", "answers"],
    "card-advantage": ["draw", "draws", "drawing", "card advantage", "value", "refill"],
    "card-filtering": ["filter", "filtering", "search", "tutor", "dig", "look"],
    "ramp": ["ramp", "ramping", "harmony", "accelerate", "acceleration"],
    "self-buff": ["buff", "buffs", "pump", "grow", "bigger", "stronger"],
    "targeted-buff": ["buff", "buffs", "pump", "boost", "boosts"],
    "anthem": ["anthem", "team buff", "go wide", "go-wide", "swarm", "wide"],
    "protection": ["protect", "protection", "protected", "survive", "resilient"],
    "recursion": ["recursion", "recur", "recursive", "graveyard", "rest zone", "return", "reuse"],
    "give-token": ["token", "tokens", "treat", "treats"],
    "use-token": ["token", "tokens", "treat", "treats"],
    "debuff": ["debuff", "shrink", "weaken", "minus"],
    "tempo": ["tempo", "move", "moves", "switch", "reposition", "movement"],
    "plan-story": ["plan", "plans", "story", "advance", "stage", "progress"],
    "plan-disruption": ["plan disruption", "break plans", "plans"],
    "scene-engine": ["scene", "scenes", "inspire", "inspo"],
    "scene-disruption": ["scene disruption", "denial", "inspo boost denial", "deny"],
    "hand-disruption": ["hand disruption", "discard"],
    "win-condition": ["win", "finisher", "win condition"],
    "tribal-synergy": ["tribal", "synergy", "typal"],
}
STRATEGY_WORDS = {
    "aggro": {"cheap": 1.0, "low_curve": 1.0},
    "aggressive": {"cheap": 1.0, "low_curve": 1.0},
    "fast": {"cheap": 1.0, "low_curve": 1.0},
    "rush": {"cheap": 1.0, "low_curve": 1.0},
    "beatdown": {"cheap": .6, "low_curve": .8},
    "midrange": {"mid_curve": 1.0},
    "control": {"removal": 1.0, "debuff": .7, "scene-disruption": .5, "hand-disruption": .5, "high_curve": .4},
    "ramp": {"ramp": 1.0, "scene-engine": .6, "high_curve": .5},
    "big": {"high_curve": 1.0},
    "items": {"items": 1.0}, "item": {"items": 1.0}, "equipment": {"items": 1.0},
    "events": {"events": 1.0}, "event": {"events": 1.0}, "spells": {"events": 1.0},
    "tokens": {"give-token": 1.0, "use-token": 1.0}, "treats": {"give-token": 1.0, "use-token": 1.0},
    "wide": {"anthem": 1.0, "tribal-synergy": .6, "cheap": .4}, "swarm": {"anthem": 1.0, "cheap": .5},
    "tribal": {"tribal-synergy": 1.0, "anthem": .5},
    "draw": {"card-advantage": 1.0, "card-filtering": .5}, "value": {"card-advantage": 1.0, "recursion": .5},
    "recursion": {"recursion": 1.0}, "graveyard": {"recursion": 1.0},
    "movement": {"tempo": 1.0}, "move": {"tempo": 1.0}, "tempo": {"tempo": 1.0},
    "buff": {"self-buff": .8, "targeted-buff": .8, "anthem": .5}, "pump": {"self-buff": .8, "targeted-buff": .8},
    "protection": {"protection": 1.0}, "plans": {"plan-story": 1.0, "plan-disruption": .5},
    "story": {"plan-story": 1.0}, "disruption": {"scene-disruption": .7, "hand-disruption": .7, "plan-disruption": .7},
    "denial": {"scene-disruption": 1.0},
}
TYPE_WORDS = {"character": "character", "characters": "character", "pony": "character", "ponies": "character",
              "event": "event", "events": "event", "item": "item", "items": "item",
              "scene": "scene", "scenes": "scene", "story": "story", "stories": "story"}
STOP = set("a an the of to in for and or with that this my me i is it on at by be as from your you can cards card "
           "deck decks find show give any some fit fits fitting would good like which what who into than more less "
           "want need looking look cost costs harmony inspiration play plays played run runs".split())
TOKEN_RE = re.compile(r"[a-z0-9']+")
CARD_ID_RE = re.compile(r"※?(?:[A-Z]{2}\d{2}[A-Z]?-[A-Z]+\d+[A-Z]?|PR\d+)", re.I)


ALIASES = [
    (r"\bhearth'?s?\s*warming(?:\s*eve)?\b|\bhwe\b", "Hearth's Warming Eve"),
    (r"\bnightmare\s*night\b|\bnmn\b", "Nightmare Night"),
    (r"\bcmc\b|\bcutie\s*mark\s*crusaders?\b", "Cutie Mark Crusaders"),
    (r"\b(?:aj|apple\s*jack)\b", "Applejack"),
    (r"\b(?:rd|dashie|rainbow)\b(?!\s*dash)", "Rainbow Dash"),
    (r"\b(?:twi|twilight)\b(?!\s*sparkle)", "Twilight Sparkle"),
    (r"\b(?:flutters|shy)\b", "Fluttershy"),
    (r"\b(?:pinkie|pinky)\b(?!\s*pie)", "Pinkie Pie"),
    (r"\bpinky\s*pie\b", "Pinkie Pie"),
]


def canon_text(text):
    """Expand common nicknames and spellings so archetype names match."""
    t = text or ""
    for pat, rep in ALIASES:
        t = re.sub(pat, rep, t, flags=re.I)
    return t


def tokens(text):
    return [t for t in TOKEN_RE.findall((text or "").lower()) if t not in STOP and len(t) > 1]


class Engine:
    def __init__(self, data_dir=None):
        data_dir = data_dir or os.path.join(ROOT, "data")
        with open(os.path.join(data_dir, "cards.json"), encoding="utf-8") as f:
            self.all_cards = json.load(f)
        with open(os.path.join(data_dir, "decks.json"), encoding="utf-8") as f:
            raw_decks = json.load(f)
        self.by_id = {c["id"]: c for c in self.all_cards}
        pp = os.path.join(data_dir, "prices.json")
        self.prices = json.load(open(pp, encoding="utf-8")).get("cards", {}) if os.path.exists(pp) else {}
        self._key_cache = {}
        self.canon = [c for c in self.all_cards if self.key(c["id"]) == c["id"] and not c["id"].startswith("※")]
        self.canon_ids = {c["id"] for c in self.canon}
        self.names = defaultdict(list)
        for c in self.canon:
            self.names[c["name"].lower()].append(c["id"])
        self.keywords = sorted({k for c in self.canon for k in (c.get("kw") or [])}, key=lambda s: -len(s))
        self._prepare_decks(raw_decks)
        self._prepare_text_index()

    # ---------- identity ----------
    def key(self, cid):
        """Canonical card number: folds alt-art (※), day/night scene art and promo suffixes into the base card."""
        if not cid:
            return cid
        if cid in self._key_cache:
            return self._key_cache[cid]
        c = self.by_id.get(cid)
        k = (c or {}).get("copy") or cid
        r = k if k in self.by_id else cid
        s = re.sub(r"^※", "", k)
        s = re.sub(r"-(S|TO|TOS)$", "", s)
        s = re.sub(r"^(.+-ER\d+)[DN]$", r"\1", s)
        if s in self.by_id:
            r = s
        elif re.sub(r"P$", "", s) in self.by_id:
            r = re.sub(r"P$", "", s)
        self._key_cache[cid] = r
        return r

    def card(self, cid):
        return self.by_id.get(self.key(cid)) or self.by_id.get(cid)

    def text(self, c):
        t = c.get("text") or ""
        if not t or t.endswith("art card)"):
            base = self.by_id.get(self.key(c["id"]))
            if base and base is not c and base.get("text"):
                t = base["text"]
        return t

    def resolve(self, ref, arch=None):
        """Card number or name -> canonical card number. For shared names, picks the most played printing."""
        if not ref:
            return None
        ref = str(ref).strip()
        m = CARD_ID_RE.search(ref.upper().replace("※", "※"))
        if m:
            k = self.key(m.group(0).upper())
            if k in self.by_id:
                return k
        ids = self.names.get(ref.lower())
        if not ids:
            low = ref.lower()
            ids = [i for n, lst in self.names.items() if low in n for i in lst]
        if not ids:
            return None
        return max(ids, key=lambda i: (self.play_rate(i, arch), self.used_count(i), i in self.canon_ids))

    # ---------- decks ----------
    def _prepare_decks(self, raw):
        self.decks = []
        for d in raw:
            z = {}
            for zone in ("main", "scene", "story"):
                m = Counter()
                for cid, q in d.get(zone) or []:
                    m[self.key(cid)] += int(q)
                z[zone] = dict(m)
            mc = self.key(d["mc"]) if d.get("mc") else None
            mc_card = self.by_id.get(mc)
            story_card = next((self.by_id[k] for k in z["story"] if k in self.by_id), None)
            counts = {k: sum(v.values()) for k, v in z.items()}
            dd = dict(d)
            dd.update(main=z["main"], scene=z["scene"], story=z["story"], mc=mc,
                      arch=mc_card["name"] if mc_card else "Unknown",
                      story_title=(story_card.get("title") or story_card["name"]) if story_card else None,
                      tour=d.get("src") == "dreamtcg" or any("tournament" in (t or "").lower() for t in d.get("tags") or []),
                      counts=counts,
                      legal=counts["main"] == 50 and counts["scene"] == 15 and counts["story"] == 4 and bool(mc))
            dd["features"] = self.deck_features(dd["main"])
            self.decks.append(dd)
        mc_names = {c["name"] for c in self.all_cards if c.get("type") == "main-character"}
        for dd in self.decks:
            dd["themes"] = self.deck_themes(dd["main"], mc_names)
        self.deck_by_id = {d["id"]: d for d in self.decks}
        self.archetypes = Counter(d["arch"] for d in self.decks)
        self.themes = Counter(t for d in self.decks for t in d["themes"])
        # play rates per archetype over complete decks
        self.play = defaultdict(dict)
        self.used = Counter()
        for arch in self.archetypes:
            ds = [d for d in self.decks if d["arch"] == arch and d["legal"]]
            if not ds:
                continue
            agg = defaultdict(lambda: [0, 0])
            for d in ds:
                for zone in ("main", "scene", "story"):
                    for k, q in d[zone].items():
                        agg[k][0] += 1
                        agg[k][1] += q
            for k, (n, c) in agg.items():
                self.play[k][arch] = {"rate": n / len(ds), "avg": c / n, "decks": len(ds)}
        for d in self.decks:
            for zone in ("main", "scene", "story"):
                for k in d[zone]:
                    self.used[k] += 1

    CMC = {"Apple Bloom", "Scootaloo", "Sweetie Belle"}

    def deck_themes(self, main, mc_names):
        """Themes = card keywords on at least 20% of the Main Deck (Nightmare Night, Hearth's Warming Eve, Pet...)."""
        total = sum(main.values()) or 1
        share = Counter()
        for k, q in main.items():
            kws = set((self.by_id.get(k) or {}).get("kw") or [])
            for w in kws:
                share[w] += q
            if kws & self.CMC:
                share["Cutie Mark Crusaders"] += q
        return sorted(w for w, v in share.items() if v / total >= 0.2 and w not in mc_names and w not in self.CMC)

    def in_archetype(self, d, archetype):
        """Matches a Main Character name, a theme, or 'Main Character · Theme'."""
        a = (archetype or "").lower().strip()
        if not a:
            return True
        parts = [p.strip() for p in re.split(r"[·+/]| and ", a) if p.strip()]
        names = {d["arch"].lower()} | {t.lower() for t in d.get("themes") or []}
        return all(p in names for p in parts)

    def play_rate(self, k, arch=None):
        p = self.play.get(k, {})
        if arch:
            return (p.get(arch) or {}).get("rate", 0.0)
        return max((x["rate"] for x in p.values()), default=0.0)

    def used_count(self, k):
        return self.used.get(k, 0)

    def deck_features(self, main):
        total = sum(main.values()) or 1
        fam = Counter()
        types = Counter()
        cost = 0.0
        for k, q in main.items():
            c = self.by_id.get(k) or {}
            types[c.get("type")] += q
            cost += (c.get("cost") or 0) * q
            for f in c.get("fam") or []:
                fam[f] += q
        avg = cost / total
        f = {k: v / total for k, v in fam.items()}
        f["items"] = types["item"] / total
        f["events"] = types["event"] / total
        f["avg_cost"] = avg
        f["cheap"] = max(0.0, min(1.0, (3.6 - avg) / 1.2))
        f["low_curve"] = f["cheap"]
        f["high_curve"] = max(0.0, min(1.0, (avg - 3.4) / 1.2))
        f["mid_curve"] = max(0.0, 1 - abs(avg - 3.4) / 0.8)
        return f

    # ---------- text index ----------
    def _card_doc(self, c):
        fam = " ".join((c.get("fam") or [])).replace("-", " ")
        return " ".join([c["name"], c["name"], c.get("type") or "", " ".join(c.get("kw") or []), fam,
                         self.text(c), c.get("title") or "", c.get("sub") or ""])

    def _prepare_text_index(self):
        docs = {c["id"]: Counter(tokens(self._card_doc(c))) for c in self.canon}
        df = Counter()
        for tf in docs.values():
            df.update(tf.keys())
        n = len(docs)
        self.idf = {t: math.log((n + 1) / (v + 0.5)) for t, v in df.items()}
        self.vec = {}
        for cid, tf in docs.items():
            v = {t: (1 + math.log(q)) * self.idf[t] for t, q in tf.items()}
            norm = math.sqrt(sum(x * x for x in v.values())) or 1
            self.vec[cid] = {t: x / norm for t, x in v.items()}
        # effect-text-only vectors for replacement similarity
        self.tvec = {}
        for c in self.canon:
            tf = Counter(tokens(self.text(c) + " " + " ".join(c.get("fam") or []).replace("-", " ")))
            v = {t: (1 + math.log(q)) * self.idf.get(t, 1.0) for t, q in tf.items()}
            norm = math.sqrt(sum(x * x for x in v.values())) or 1
            self.tvec[c["id"]] = {t: x / norm for t, x in v.items()}

    @staticmethod
    def _cos(a, b):
        if len(a) > len(b):
            a, b = b, a
        return sum(x * b.get(t, 0.0) for t, x in a.items())

    def _query_vec(self, words):
        tf = Counter(words)
        v = {t: (1 + math.log(q)) * self.idf.get(t, 0.0) for t, q in tf.items() if t in self.idf}
        norm = math.sqrt(sum(x * x for x in v.values())) or 1
        return {t: x / norm for t, x in v.items()}

    # ---------- summaries ----------
    def card_summary(self, k, arch=None, owned=None, brief=False):
        c = self.by_id.get(k) or {}
        out = {"id": k, "name": c.get("name"), "type": c.get("type"), "cost": c.get("cost"),
               "inspiration": c.get("insp"), "set": c.get("set"), "rarity": c.get("rarity")}
        if c.get("type") == "story":
            out.update(stage=c.get("stage"), title=c.get("title"))
        if c.get("everyday"):
            out["everyday"] = True
        if not brief:
            out["keywords"] = c.get("kw") or []
            out["text"] = self.text(c)
            out["released"] = c.get("status") in RELEASED
        rates = self.play.get(k, {})
        if arch and arch in rates:
            out["play_rate_in_" + arch.replace(" ", "_")] = round(rates[arch]["rate"], 2)
        elif rates:
            best = max(rates.items(), key=lambda x: x[1]["rate"])
            out["most_played_in"] = {"archetype": best[0], "rate": round(best[1]["rate"], 2)}
        if owned is not None:
            out["owned"] = owned.get(k, 0)
        if k in self.prices:
            out["avg_price_usd"] = self.prices[k]["avg"]
        return out

    # ---------- card search ----------
    def parse_criteria(self, q):
        """Pull structured filters out of a plain-English request."""
        crit = {}
        low = " " + (q or "").lower() + " "
        for w, t in TYPE_WORDS.items():
            if re.search(r"\b" + w + r"\b", low):
                crit["type"] = t
        if "main character" in low:
            crit["type"] = "main-character"
        m = re.search(r"(?:cost|harmony)\s*(?:of\s*)?(\d+)\s*(?:or less|or lower|or under|and under|and below|-)", low) \
            or re.search(r"(?:under|below|less than|at most|<=?|max(?:imum)?)\s*(\d+)\s*(?:cost|harmony)?", low) \
            or re.search(r"(\d+)\s*(?:cost|harmony)?\s*or (?:less|lower|cheaper)", low)
        if m:
            v = int(m.group(1))
            crit["cost_max"] = v - 1 if re.search(r"(under|below|less than)\s*" + m.group(1), low) else v
        m = re.search(r"(\d+)\s*(?:\+|or more)\s*(?:cost|harmony)", low) or re.search(r"(?:cost|harmony)\s*(\d+)\s*(?:\+|or more)", low)
        if m:
            crit["cost_min"] = int(m.group(1))
        m = re.search(r"\b(?:costs?|harmony)\s*(?:of\s*)?(\d+)\b(?!\s*(?:or|\+|-))", low) or re.search(r"\b(\d+)[- ](?:cost|harmony)\b(?!\s*or)", low)
        if m and "cost_max" not in crit and "cost_min" not in crit:
            crit["cost_min"] = crit["cost_max"] = int(m.group(1))
        m = re.search(r"(\d+)\s*(?:\+|or more)\s*inspiration", low) or re.search(r"inspiration\s*(?:of\s*)?(\d+)\s*(?:\+|or more)", low)
        if m:
            crit["insp_min"] = int(m.group(1))
        kws = []
        for k in self.keywords:
            if re.search(r"\b" + re.escape(k.lower()) + r"s?\b", low):
                kws.append(k)
                low = low.replace(k.lower(), " ")
        if kws:
            crit["keywords"] = kws
        fams = [f for f, words in FAMILY_SYNONYMS.items() if any(re.search(r"\b" + re.escape(w) + r"\b", low) for w in words)]
        if fams:
            crit["families"] = fams
        if re.search(r"\b(i own|i have|my collection|owned|in my binder)\b", low):
            crit["owned_only"] = True
        m = re.search(r"\b(bp0\d|sd0\d[a-f]?|pr|tr01)\b", low)
        if m:
            crit["set"] = m.group(1).upper()
        for arch in self.archetypes:
            if arch.lower() in (q or "").lower():
                crit.setdefault("archetype", arch)
        return crit

    def search_cards(self, query="", type=None, cost_min=None, cost_max=None, insp_min=None, keywords=None,
                     families=None, text_contains=None, set=None, archetype=None, owned_only=False,
                     include_unreleased=False, owned=None, limit=12, **_):
        crit = self.parse_criteria(query) if query else {}
        type = type or crit.get("type")
        cost_min = cost_min if cost_min is not None else crit.get("cost_min")
        cost_max = cost_max if cost_max is not None else crit.get("cost_max")
        insp_min = insp_min if insp_min is not None else crit.get("insp_min")
        keywords = keywords or crit.get("keywords") or []
        families = families or crit.get("families") or []
        set = set or crit.get("set")
        archetype = archetype or crit.get("archetype")
        owned_only = owned_only or crit.get("owned_only", False)
        words = [w for w in tokens(query) if w not in {k.lower() for k in keywords}]
        qv = self._query_vec(words) if words else {}
        results = []
        for c in self.canon:
            k = c["id"]
            if not include_unreleased and c.get("status") not in RELEASED:
                continue
            if c.get("type") == "token":
                continue
            if type and c.get("type") != type:
                continue
            cost = c.get("cost")
            if cost_min is not None and (cost is None or cost < cost_min):
                continue
            if cost_max is not None and (cost is None or cost > cost_max):
                continue
            if insp_min is not None and (c.get("insp") or 0) < insp_min:
                continue
            if set and not (c.get("set") or "").upper().startswith(set.upper()):
                continue
            ckw = {x.lower() for x in c.get("kw") or []}
            if keywords and not all(x.lower() in ckw for x in keywords):
                continue
            if text_contains and text_contains.lower() not in self.text(c).lower():
                continue
            if owned_only and owned is not None and owned.get(k, 0) <= 0:
                continue
            fam_hit = len(set_(c.get("fam")) & set_(families)) if families else 0
            if families and not fam_hit and not qv:
                continue
            score = self._cos(qv, self.vec.get(k, {})) * 3 if qv else 0.0
            score += fam_hit * 1.2
            if archetype:
                score += self.play_rate(k, archetype) * 2.0
                if archetype.lower() in ckw:
                    score += 0.6
            score += min(self.used_count(k), 40) / 400
            if qv and score < 0.05 and not families:
                continue
            reasons = []
            if fam_hit:
                reasons.append("does " + ", ".join(sorted(set_(c.get("fam")) & set_(families))))
            if archetype and self.play_rate(k, archetype):
                reasons.append(f"in {round(self.play_rate(k, archetype) * 100)}% of {archetype} decks")
            results.append((score, k, reasons))
        results.sort(key=lambda x: (-x[0], x[1]))
        out = []
        for score, k, reasons in results[:max(1, min(int(limit or 12), 40))]:
            s = self.card_summary(k, archetype, owned)
            s["why"] = reasons
            out.append(s)
        applied = {k: v for k, v in dict(type=type, cost_min=cost_min, cost_max=cost_max, insp_min=insp_min, keywords=keywords,
                                         families=families, set=set, archetype=archetype, owned_only=owned_only).items() if v}
        return {"filters": applied, "count": len(results), "cards": out}

    # ---------- replacements ----------
    def find_replacements(self, card, archetype=None, owned=None, owned_only=False, exclude=None, limit=8, **_):
        k = self.resolve(card, archetype)
        if not k:
            return {"error": f"No card found for '{card}'."}
        c = self.by_id[k]
        zone = ZONE_OF.get(c.get("type"))
        if zone in (None, "mc"):
            return {"error": f"{c['name']} ({k}) is a {c.get('type')} card. Give a Main Deck, Scene or Story card to replace."}
        if not archetype:
            rates = self.play.get(k, {})
            if rates:
                archetype = max(rates.items(), key=lambda x: x[1]["rate"])[0]
        exclude = {self.key(x) for x in (exclude or [])}
        fam = set_(c.get("fam"))
        kw = {x.lower() for x in c.get("kw") or []}
        tv = self.tvec.get(k, {})
        cands = []
        for d in self.canon:
            j = d["id"]
            if j == k or j in exclude or d.get("status") not in RELEASED or d.get("type") == "token":
                continue
            if ZONE_OF.get(d.get("type")) != zone:
                continue
            if c.get("type") == "story" and d.get("stage") != c.get("stage"):
                continue
            if owned_only and owned is not None and owned.get(j, 0) <= 0:
                continue
            score, why = 0.0, []
            if d.get("type") == c.get("type"):
                score += 1.5
            else:
                score -= 0.5
            if d["name"] == c["name"] and c.get("type") == "character":
                score += 2.0
                why.append(f"also counts as 「{c['name']}」")
            f2 = set_(d.get("fam"))
            if fam or f2:
                jf = len(fam & f2) / max(1, len(fam | f2))
                score += jf * 3
                if fam & f2:
                    why.append("same role: " + ", ".join(sorted(fam & f2)))
            k2 = {x.lower() for x in d.get("kw") or []}
            if kw or k2:
                jk = len(kw & k2) / max(1, len(kw | k2))
                score += jk * 2
            sim = self._cos(tv, self.tvec.get(j, {}))
            score += sim * 4
            if sim > 0.35:
                why.append("similar effect text")
            if c.get("cost") is not None and d.get("cost") is not None:
                dc = abs(c["cost"] - d["cost"])
                score -= dc * 0.6
                why.append("same cost" if dc == 0 else f"cost {d['cost']} vs {c['cost']}")
            if c.get("insp") is not None and d.get("insp") is not None:
                score -= abs((c["insp"] - c.get("cost", 0)) - (d["insp"] - d.get("cost", 0))) * 0.2
            if archetype:
                pr = self.play_rate(j, archetype)
                score += pr * 2.5
                if pr >= 0.05:
                    why.append(f"in {round(pr * 100)}% of {archetype} decks")
            if owned is not None:
                have = owned.get(j, 0)
                if have:
                    score += 0.8
                    why.append(f"you own {have}")
            cands.append((score, j, why))
        cands.sort(key=lambda x: (-x[0], x[1]))
        out = []
        for score, j, why in cands[:max(1, min(int(limit or 8), 25))]:
            s = self.card_summary(j, archetype, owned)
            s["why"] = why[:4]
            s["match"] = round(score, 2)
            out.append(s)
        return {"replacing": self.card_summary(k, archetype, owned), "archetype": archetype, "options": out}

    # ---------- strategy deck search ----------
    def find_decks(self, strategy="", archetype=None, tournament_only=False, include_card=None, owned=None,
                   buildable_first=False, limit=8, complete_only=True, **_):
        words = tokens(strategy)
        targets = Counter()
        for w in words:
            for f, wt in STRATEGY_WORDS.get(w, {}).items():
                targets[f] += wt
        low = (strategy or "").lower()
        for f, syns in FAMILY_SYNONYMS.items():
            if any(re.search(r"\b" + re.escape(s) + r"\b", low) for s in syns):
                targets[f] += 0.6
        if not archetype:
            found = [a for a in list(self.archetypes) + list(self.themes) if a.lower() in low]
            archetype = " · ".join(found) if found else None
        inc = self.resolve(include_card, archetype) if include_card else None
        # baseline feature averages so we reward decks that lean into a strategy more than usual
        base = defaultdict(float)
        pool = [d for d in self.decks if d["legal"]] or self.decks
        for d in pool:
            for f, v in d["features"].items():
                base[f] += v / len(pool)
        qv = self._query_vec([w for w in words if w not in STRATEGY_WORDS])
        results = []
        for d in self.decks:
            if complete_only and not d["legal"]:
                continue
            if archetype and not self.in_archetype(d, archetype):
                continue
            if tournament_only and not d["tour"]:
                continue
            if inc and inc not in d["main"] and inc not in d["scene"] and inc not in d["story"]:
                continue
            score, why = 0.0, []
            for f, wt in targets.items():
                lean = d["features"].get(f, 0.0) - base.get(f, 0.0)
                score += lean * wt * (4 if f in ("cheap", "low_curve", "high_curve", "mid_curve") else 12)
            hay = " ".join(str(x or "") for x in (d.get("name"), d.get("desc"), d.get("style"), " ".join(d.get("tags") or []), d.get("story_title")))
            hv = Counter(tokens(hay))
            text_hit = sum(1 for w in words if w in hv)
            if text_hit:
                score += text_hit * 1.5
                why.append("described as " + ", ".join(sorted({w for w in words if w in hv})))
            if qv:
                score += sum(self._cos(qv, self.vec.get(k, {})) * q for k, q in d["main"].items()) / 25
            if d["tour"]:
                score += 0.4 + (0.3 if d.get("rank") == 1 else 0)
            top = sorted(((f, v - base.get(f, 0)) for f, v in d["features"].items()
                          if f not in ("avg_cost", "cheap", "low_curve", "high_curve", "mid_curve", "items", "events")),
                         key=lambda x: -x[1])[:3]
            own = self.ownership(d, owned) if owned is not None else None
            if buildable_first and own:
                score += own["pct"] * 3
            results.append((score, d, why, top, own))
        results.sort(key=lambda x: -x[0])
        out = []
        for score, d, why, top, own in results[:max(1, min(int(limit or 8), 30))]:
            item = {"id": d["id"], "name": d.get("name"), "archetype": d["arch"], "source": d.get("src"),
                    "player": d.get("player"), "event": d.get("event"), "date": d.get("date"), "rank": d.get("rank"),
                    "story": d.get("story_title"), "style": d.get("style"), "avg_cost": round(d["features"]["avg_cost"], 2),
                    "leans_into": [f for f, v in top if v > 0.02], "why": why, "tournament": d["tour"]}
            if own:
                item["you_own_pct"] = round(own["pct"] * 100)
                item["missing"] = own["missing"][:10]
            out.append(item)
        return {"strategy_targets": dict(targets), "archetype": archetype, "decks": out}

    def ownership(self, d, owned):
        need = have = 0
        missing = []
        for zone in ("main", "scene", "story"):
            for k, q in d[zone].items():
                h = min(q, (owned or {}).get(k, 0))
                need += q
                have += h
                if h < q:
                    missing.append({"id": k, "name": (self.by_id.get(k) or {}).get("name"), "need": q - h})
        if d.get("mc"):
            need += 1
            if (owned or {}).get(d["mc"], 0) > 0:
                have += 1
            else:
                missing.insert(0, {"id": d["mc"], "name": (self.by_id.get(d["mc"]) or {}).get("name"), "need": 1})
        return {"pct": have / need if need else 0, "missing": missing}

    def buildable(self, owned, archetype=None, limit=20):
        rows = []
        for d in self.decks:
            if not d["legal"] or (archetype and d["arch"] != archetype):
                continue
            o = self.ownership(d, owned)
            rows.append({"id": d["id"], "pct": round(o["pct"] * 100), "missing": sum(m["need"] for m in o["missing"])})
        rows.sort(key=lambda r: (-r["pct"], r["missing"]))
        return rows if limit is None else rows[:limit]

    # ---------- archetype consensus ----------
    def consensus(self, archetype, tournament_only=False, limit=25):
        ds = [d for d in self.decks if archetype and self.in_archetype(d, archetype) and d["legal"] and (d["tour"] or not tournament_only)]
        if not ds:
            return {"error": f"No complete decks for '{archetype}'. Main Characters: {', '.join(self.archetypes)}. Themes: {', '.join(t for t, n in self.themes.most_common(15))}"}
        out = {"archetype": archetype, "decks": len(ds)}
        for zone in ("main", "scene", "story"):
            agg = defaultdict(lambda: [0, 0])
            for d in ds:
                for k, q in d[zone].items():
                    agg[k][0] += 1
                    agg[k][1] += q
            rows = sorted(agg.items(), key=lambda x: (-x[1][0], -x[1][1]))[:limit]
            out[zone] = [{"id": k, "name": (self.by_id.get(k) or {}).get("name"), "type": (self.by_id.get(k) or {}).get("type"),
                          "cost": (self.by_id.get(k) or {}).get("cost"), "play_rate": round(n / len(ds), 2),
                          "avg_copies": round(c / n, 1)} for k, (n, c) in rows]
        return out

    # ---------- deck planning: blend or modify decks with a twist ----------
    def _norm_deck(self, deck):
        z = {}
        for zone in ("main", "scene", "story"):
            m = Counter()
            for k, q in (deck.get(zone) or {}).items():
                m[self.key(k)] += int(q)
            z[zone] = dict(m)
        return {"id": "yours", "name": deck.get("name") or "Your deck", "mc": self.key(deck.get("mc")) if deck.get("mc") else None,
                "main": z["main"], "scene": z["scene"], "story": z["story"], "legal": True, "tour": False}

    def plan_deck(self, sources=None, strategy="", main_character=None, base_deck=None, owned=None, owned_only=False, **_):
        """Rank cards for a new deck built from one or more source archetypes/decks plus a strategy twist.
        sources: archetype names, themes ('Hearth's Warming Eve'), 'Rarity · Nightmare Night', deck ids, or 'my deck'."""
        if isinstance(sources, str):
            sources = [s.strip() for s in re.split(r"\s*(?:\+|,| and | with )\s*", sources) if s.strip()]
        sources = [canon_text(s).strip() for s in (sources or []) if s]
        sources = [re.sub(r"\s*\b(deck|decks|plan|control|aggro|list)\b\s*", " ", s, flags=re.I).strip() or s for s in sources]
        main_character = canon_text(main_character) if main_character else None
        pools = []
        for s in sources:
            if s.lower() in ("my deck", "your deck", "current deck", "this deck", "open deck") and base_deck:
                continue
            ds = [d for d in self.decks if d["legal"] and self.in_archetype(d, s)]
            if not ds and s in self.deck_by_id:
                ds = [self.deck_by_id[s]]
            if not ds:
                k = s.lower()
                ds = [d for d in self.decks if d["legal"] and k in (d.get("name") or "").lower()]
            if ds:
                pools.append({"name": s, "decks": ds})
        base = self._norm_deck(base_deck) if base_deck and (base_deck.get("main") or base_deck.get("mc")) else None
        if base:
            pools.append({"name": "your current deck", "decks": [base], "base": True})
        if not pools and strategy:
            found = self.find_decks(strategy, limit=12)["decks"]
            ds = [self.deck_by_id[x["id"]] for x in found if x["id"] in self.deck_by_id]
            if ds:
                pools.append({"name": f"decks that play '{strategy}'", "decks": ds})
        if not pools:
            return {"error": "Tell me which decks to start from: a Main Character (" + ", ".join(self.archetypes) +
                             "), a theme (" + ", ".join(t for t, n in self.themes.most_common(8)) + "), or your current deck."}
        # Main Character: explicit, else the base deck's, else the most common Main Character in the last named source.
        mc = self.resolve(main_character) if main_character else None
        if mc and (self.by_id.get(mc) or {}).get("type") != "main-character":
            name = self.by_id[mc]["name"]
            mcs = Counter(d["mc"] for d in self.decks if d["arch"] == name and d["mc"])
            mc = mcs.most_common(1)[0][0] if mcs else None
        if not mc and base and base["mc"]:
            mc = base["mc"]
        if not mc:
            for p in reversed(pools):
                mcs = Counter(d["mc"] for d in p["decks"] if d.get("mc"))
                if mcs:
                    mc = mcs.most_common(1)[0][0]
                    break
        mc_card = self.by_id.get(mc) or {}
        mc_name = mc_card.get("name")
        mc_kw = set(mc_card.get("kw") or []) | ({mc_name} if mc_name else set())
        mc_names = {c["name"] for c in self.all_cards if c.get("type") == "main-character"}
        # strategy twist -> card roles
        targets = Counter()
        low = (strategy or "").lower()
        for w in tokens(strategy):
            for f, wt in STRATEGY_WORDS.get(w, {}).items():
                if f not in ("cheap", "low_curve", "high_curve", "mid_curve", "items", "events"):
                    targets[f] += wt
        for f, syns in FAMILY_SYNONYMS.items():
            if any(re.search(r"\b" + re.escape(s) + r"\b", low) for s in syns):
                targets[f] += 0.6
        want_items, want_events = "item" in low, "event" in low
        want_cheap = any(w in low for w in ("aggro", "fast", "cheap", "rush"))
        # per-source play rates
        rates = []
        for p in pools:
            agg = defaultdict(lambda: [0, 0])
            for d in p["decks"]:
                for k, q in d["main"].items():
                    agg[k][0] += 1
                    agg[k][1] += q
            n = len(p["decks"])
            rates.append({k: (a / n, c / a) for k, (a, c) in agg.items()})
        cands = set().union(*[set(r) for r in rates])
        scored = []
        for k in cands:
            c = self.by_id.get(k) or {}
            if c.get("status") not in RELEASED or ZONE_OF.get(c.get("type")) != "main":
                continue
            if owned_only and owned is not None and owned.get(k, 0) <= 0:
                continue
            rs = [r.get(k, (0, 0)) for r in rates]
            share = sum(x[0] for x in rs) / len(rs)
            score = share * 3 + max(x[0] for x in rs) * 0.8
            why = []
            for p, x in zip(pools, rs):
                if x[0] >= 0.15:
                    why.append(f"in {round(x[0] * 100)}% of {p['name']} decks")
            fam = set(c.get("fam") or [])
            hit = [f for f in fam if targets.get(f)]
            if hit:
                score += sum(targets[f] for f in hit) * 0.9
                why.append("adds " + ", ".join(sorted(hit)).replace("-", " ") + " for your twist")
            kws = set(c.get("kw") or [])
            if mc_name and (kws & mc_kw):
                score += 0.7
                if mc_name in kws:
                    why.append(f"counts as 「{mc_name}」 for your Main Character's effects")
                else:
                    why.append(f"shares the {', '.join(sorted(kws & mc_kw))} keyword with {mc_name}")
            elif kws & (mc_names - {mc_name}):
                score -= 1.4  # another pony's named card: weak without its support
            if want_items and c.get("type") == "item":
                score += 0.6
            if want_events and c.get("type") == "event":
                score += 0.6
            if want_cheap and (c.get("cost") or 0) <= 2:
                score += 0.3
            if mc_name:
                pr = self.play_rate(k, mc_name)
                score += pr * 0.8
                if pr >= 0.3 and not any(mc_name in w for w in why):
                    why.append(f"in {round(pr * 100)}% of all {mc_name} decks")
            if owned is not None:
                have = owned.get(k, 0)
                if have:
                    score += 0.25
                    why.append(f"you own {have}")
            avg = [x[1] for x in rs if x[0]]
            qty = max(1, min(4, round(sum(avg) / len(avg)))) if avg else 2
            scored.append((score, k, qty, why))
        scored.sort(key=lambda x: (-x[0], x[1]))
        steps, total, extra = [], 0, 0
        for score, k, qty, why in scored:
            if total >= 50:
                if extra >= 12 or score <= 0:
                    break
                extra += 1  # backups in case cards are skipped
            c = self.by_id[k]
            q = qty if total >= 50 else min(qty, 50 - total)
            steps.append({"id": k, "name": c["name"], "type": c.get("type"), "cost": c.get("cost"), "inspiration": c.get("insp"),
                          "qty": q, "why": why[:4] or ["fills out the curve"], "score": round(score, 2), "text": self.text(c), "backup": total >= 50})
            if total < 50:
                total += q
        # alternatives: next-best cards of the same type and similar cost that weren't picked
        picked = {s["id"] for s in steps}
        rest = [(sc, k) for sc, k, q, w in scored if k not in picked]
        for s in steps:
            alts = [k for sc, k in rest if self.by_id[k].get("type") == s["type"] and abs((self.by_id[k].get("cost") or 0) - (s["cost"] or 0)) <= 1][:3]
            s["alternatives"] = [{"id": k, "name": self.by_id[k]["name"], "cost": self.by_id[k].get("cost")} for k in alts]
        # scenes and story from the pool decks that share the Main Character (or all pools)
        same = [d for p in pools for d in p["decks"] if mc_name and (self.by_id.get(d.get("mc")) or {}).get("name") == mc_name] or [d for p in pools for d in p["decks"]]
        sc = Counter()
        for d in same:
            for k, q in d["scene"].items():
                sc[k] += q
        scene_plan, stotal = [], 0
        for k, q in sc.most_common():
            if stotal >= 15:
                break
            c = self.by_id.get(k) or {}
            per = round(q / max(1, len(same)))
            if per <= 0:
                continue
            per = min(per if c.get("everyday") else min(per, 4), 15 - stotal)
            scene_plan.append({"id": k, "name": c.get("name"), "qty": per, "everyday": bool(c.get("everyday"))})
            stotal += per
        if stotal < 15 and scene_plan:
            ev = next((s for s in scene_plan if s["everyday"]), None)
            if ev:
                ev["qty"] += 15 - stotal
        titles = Counter(d.get("story_title") for d in same if d.get("story_title"))
        story = []
        if titles:
            t = titles.most_common(1)[0][0]
            d = next(d for d in same if d.get("story_title") == t)
            story = sorted(d["story"].keys(), key=lambda k: STAGES.get((self.by_id.get(k) or {}).get("stage"), 9))
        cuts = []
        if base:
            keep = {s["id"] for s in steps}
            for k, q in base["main"].items():
                if k not in keep:
                    cuts.append({"id": k, "name": (self.by_id.get(k) or {}).get("name"), "qty": q,
                                 "why": f"only in {round(self.play_rate(k, mc_name) * 100)}% of {mc_name} decks and doesn't fit the twist" if mc_name else "doesn't fit the plan"})
        return {"sources": [{"name": p["name"], "decks": len(p["decks"])} for p in pools], "strategy": strategy, "twist_roles": sorted(targets),
                "main_character": {"id": mc, "name": mc_name, "why": f"Most common Main Character among {pools[-1]['name']} decks" if not main_character else "Your choice"},
                "story": [{"id": k, "name": (self.by_id.get(k) or {}).get("name"), "title": (self.by_id.get(k) or {}).get("title"), "stage": (self.by_id.get(k) or {}).get("stage")} for k in story],
                "steps": steps, "scene": scene_plan, "cuts": cuts[:15], "main_total": total}

    # ---------- deck analysis ----------
    def analyze_deck(self, deck, owned=None):
        main = {self.key(k): int(v) for k, v in (deck.get("main") or {}).items()}
        scene = {self.key(k): int(v) for k, v in (deck.get("scene") or {}).items()}
        story = {self.key(k): int(v) for k, v in (deck.get("story") or {}).items()}
        mc = self.key(deck.get("mc")) if deck.get("mc") else None
        issues = []
        if not mc:
            issues.append("No Main Character.")
        n_main, n_scene, n_story = sum(main.values()), sum(scene.values()), sum(story.values())
        if n_main != 50:
            issues.append(f"Main Deck has {n_main}/50.")
        if n_scene != 15:
            issues.append(f"Scene Deck has {n_scene}/15.")
        for k, q in main.items():
            if q > 4:
                issues.append(f"{k} has {q} copies (max 4).")
        for k, q in scene.items():
            if q > 4 and not (self.by_id.get(k) or {}).get("everyday"):
                issues.append(f"{k} is not an Everyday Scene: max 4.")
        stages = sorted((self.by_id.get(k) or {}).get("stage") or "?" for k in story)
        if n_story != 4 or len(set(stages)) != 4:
            issues.append("Story needs stages I-IV of one title.")
        arch = (self.by_id.get(mc) or {}).get("name") if mc else None
        f = self.deck_features(main)
        curve = Counter()
        for k, q in main.items():
            curve[min(8, (self.by_id.get(k) or {}).get("cost") or 0)] += q
        out = {"archetype": arch, "counts": {"main": n_main, "scene": n_scene, "story": n_story}, "issues": issues,
               "avg_cost": round(f["avg_cost"], 2), "curve": {str(i): curve[i] for i in range(9)},
               "items": round(f["items"] * n_main), "events": round(f["events"] * n_main),
               "roles": {k: round(v * n_main) for k, v in sorted(f.items(), key=lambda x: -x[1])
                         if k not in ("avg_cost", "cheap", "low_curve", "high_curve", "mid_curve", "items", "events") and v > 0}}
        if arch:
            cons = self.consensus(arch)
            if "main" in cons:
                out["missing_staples"] = [r for r in cons["main"] if r["play_rate"] >= 0.6 and r["id"] not in main][:10]
                out["unusual_picks"] = [{"id": k, "name": (self.by_id.get(k) or {}).get("name"),
                                         "play_rate": round(self.play_rate(k, arch), 2)} for k in main if self.play_rate(k, arch) < 0.1][:10]
        if owned is not None:
            short = []
            for zone in (main, scene, story):
                for k, q in zone.items():
                    if owned.get(k, 0) < q:
                        short.append({"id": k, "name": (self.by_id.get(k) or {}).get("name"), "need": q - owned.get(k, 0)})
            out["not_owned"] = short
        return out

    def deck_summary(self, deck_id):
        d = self.deck_by_id.get(deck_id)
        if not d:
            return {"error": "Unknown deck id."}
        name = lambda k: (self.by_id.get(k) or {}).get("name")
        return {"id": d["id"], "name": d.get("name"), "archetype": d["arch"], "player": d.get("player"), "event": d.get("event"),
                "rank": d.get("rank"), "story": d.get("story_title"), "description": (d.get("desc") or "")[:600],
                "main_character": {"id": d["mc"], "name": name(d["mc"])},
                "main": [{"id": k, "name": name(k), "qty": q} for k, q in sorted(d["main"].items(), key=lambda x: -x[1])],
                "scene": [{"id": k, "name": name(k), "qty": q} for k, q in d["scene"].items()],
                "story": [{"id": k, "name": name(k)} for k in d["story"]]}


def set_(x):
    return set(x or [])
