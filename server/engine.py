"""Deckbuilding engine: the replacement finder and which tournament decks a collection can build.

Pure Python, no dependencies. Loads data/cards.json and data/decks.json once at startup.
Every function returns plain dicts for the HTTP API.
"""
import json
import math
import os
import re
from collections import Counter, defaultdict

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ZONE_OF = {"main-character": "mc", "scene": "scene", "story": "story",
           "character": "main", "event": "main", "item": "main"}
RELEASED = {"released", "dream-only"}

# Words people use for a strategy, mapped to PonyRec's card "function families".
STOP = set("a an the of to in for and or with that this my me i is it on at by be as from your you can cards card "
           "deck decks find show give any some fit fits fitting would good like which what who into than more less "
           "want need looking look cost costs harmony inspiration play plays played run runs".split())
TOKEN_RE = re.compile(r"[a-z0-9']+")
CARD_ID_RE = re.compile(r"※?(?:[A-Z]{2}\d{2}[A-Z]?-[A-Z]+\d+[A-Z]?|PR\d+)", re.I)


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


def set_(x):
    return set(x or [])
