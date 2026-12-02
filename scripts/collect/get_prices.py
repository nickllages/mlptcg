"""Collect card prices into data/prices.json.

Sources (public pages, fetched politely once per run):
  - PriceCharting set price guides: ungraded prices based on completed sales (BP01, BP02, BP03, Promos).
  - Sunshine Games price guide: a US store's single-card prices (BP02).
Each card's "avg" is the mean of the sources that list it. Alt-art printings ([Shining], [Full Art]...) map to the
app's ※ card numbers. Run:  python scripts/collect/get_prices.py
"""
import html
import json
import os
import re
import sys
import time
import urllib.request
from datetime import date

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
UA = {"User-Agent": "Mozilla/5.0 (Harmony Deck Lab personal price tracker)"}
PC_SETS = ["my-little-pony-fantasy-wonderland", "my-little-pony-discord-edition", "my-little-pony-nightmare-night", "my-little-pony-promo"]
SUNSHINE = "https://www.sunshinegamesonline.com/my-little-pony-kayou-price-guide/"
ID_RE = r"(?:[A-Z]{2}\d{2}[A-Z]?-[A-Z]+\d+[A-Z]?|PR\d+)"


def get(url):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=40) as r:
        return r.read().decode("utf-8", "ignore")


def money(s):
    m = re.search(r"\$\s*([\d,]+\.\d{2})", s or "")
    return float(m.group(1).replace(",", "")) if m else None


def pricecharting():
    out = {}
    for slug in PC_SETS:
        try:
            s = get(f"https://www.pricecharting.com/console/{slug}")
        except Exception as e:
            print("  skipped", slug, e)
            continue
        for row in re.findall(r'<tr[^>]*id="product-\d+"[^>]*>(.*?)</tr>', s, flags=re.S):
            cells = re.findall(r"<td[^>]*>(.*?)</td>", row, flags=re.S)
            if len(cells) < 3:
                continue
            name = " ".join(html.unescape(re.sub(r"<[^>]+>", " ", cells[1])).split())
            m = re.search(r"#\s*(" + ID_RE + r")\s*$", name)
            price = money(re.sub(r"<[^>]+>", " ", cells[2]))
            if not m or price is None:
                continue
            cid = m.group(1)
            variant = re.search(r"\[([^\]]+)\]", name)
            if variant and re.search(r"Shining|Full Art|Alt|Signature|Parallel", variant.group(1), re.I):
                cid = "※" + cid
            # keep the lower price when two base variants (e.g. day/night scene art) share a number
            out[cid] = min(price, out.get(cid, price))
        print(f"  PriceCharting {slug}: {len(out)} cards so far")
        time.sleep(2)
    return out


def sunshine():
    out = {}
    try:
        s = get(SUNSHINE)
    except Exception as e:
        print("  skipped Sunshine Games", e)
        return out
    t = html.unescape(re.sub(r"<[^>]+>", "\n", re.sub(r"<script.*?</script>|<style.*?</style>", "", s, flags=re.S)))
    lines = [l.strip() for l in t.split("\n") if l.strip()]
    for i, l in enumerate(lines):
        if re.fullmatch("※?" + ID_RE, l):
            for j in range(i + 1, min(i + 8, len(lines))):
                if re.fullmatch("※?" + ID_RE, lines[j]):
                    break
                p = money(lines[j]) if "$" in lines[j] and re.search(r"\d", lines[j]) else (money("$" + lines[j]) if lines[j - 1] == "$" else None)
                if p is not None:
                    out[l] = p
                    break
    print(f"  Sunshine Games: {len(out)} cards")
    return out


def ebay_credentials():
    """From environment variables or config.json (never printed)."""
    cid, sec = os.environ.get("EBAY_CLIENT_ID"), os.environ.get("EBAY_CLIENT_SECRET")
    cfg = os.path.join(ROOT, "config.json")
    if (not cid or not sec) and os.path.exists(cfg):
        c = json.load(open(cfg, encoding="utf-8"))
        cid, sec = cid or c.get("ebay_client_id"), sec or c.get("ebay_client_secret")
    return (cid, sec) if cid and sec else (None, None)


EXCLUDE = re.compile(r"\b(lot|bundle|set of|playset|proxy|custom|fan ?made|chinese|simplified|thai|japanese|signed|signature|auto(graph)?|psa|bgs|cgc|graded|sealed|booster|box|pack)\b|\bx\s?\d\b|\d\s?x\b", re.I)
ALT = re.compile(r"※|\bshining\b|\balt(ernate)?[ -]?art\b|\bfull art\b|\bparallel\b", re.I)


def ebay(targets):
    """Median Buy It Now asking price per card number from eBay's official Browse API (US marketplace).
    targets: base card numbers to look up. Returns {card_or_※card: (median, listing_count)}."""
    import base64
    import statistics
    import urllib.parse
    cid, sec = ebay_credentials()
    if not cid:
        print("  eBay: no API keys (add ebay_client_id / ebay_client_secret to config.json); skipped")
        return {}
    req = urllib.request.Request("https://api.ebay.com/identity/v1/oauth2/token", method="POST",
                                 data=b"grant_type=client_credentials&scope=https%3A%2F%2Fapi.ebay.com%2Foauth%2Fapi_scope",
                                 headers={"Authorization": "Basic " + base64.b64encode(f"{cid}:{sec}".encode()).decode(),
                                          "Content-Type": "application/x-www-form-urlencoded"})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            token = json.load(r)["access_token"]
    except Exception as e:
        print("  eBay: sign-in with the API keys failed:", getattr(e, "code", e))
        return {}
    out = {}
    for n, base in enumerate(targets, 1):
        q = urllib.parse.quote(f"kayou my little pony {base}")
        url = (f"https://api.ebay.com/buy/browse/v1/item_summary/search?q={q}&limit=50"
               "&filter=buyingOptions:%7BFIXED_PRICE%7D,priceCurrency:USD,price:%5B0.25..2000%5D")
        try:
            r = urllib.request.Request(url, headers={"Authorization": "Bearer " + token, "X-EBAY-C-MARKETPLACE-ID": "EBAY_US"})
            with urllib.request.urlopen(r, timeout=30) as resp:
                items = json.load(resp).get("itemSummaries", [])
        except Exception as e:
            print("  eBay query failed for", base, getattr(e, "code", e))
            continue
        pat = re.compile(re.escape(base).replace(r"\-", r"[\s-]?"), re.I)
        buckets = {"base": [], "alt": []}
        for it in items:
            title = it.get("title", "")
            if not pat.search(title) or EXCLUDE.search(title):
                continue
            try:
                p = float(it["price"]["value"])
            except (KeyError, ValueError):
                continue
            buckets["alt" if ALT.search(title) else "base"].append(p)
        for b, key in (("base", base), ("alt", "※" + base)):
            ps = buckets[b]
            if len(ps) >= 2:
                out[key] = (round(statistics.median(ps), 2), len(ps))
        if n % 25 == 0:
            print(f"  eBay: {n}/{len(targets)} card numbers searched, {len(out)} prices")
        time.sleep(0.3)
    print(f"  eBay: {len(out)} prices from {len(targets)} card numbers")
    return out


def ebay_targets(have):
    """Base card numbers of SR-or-higher released cards with no price yet (all sets), BP04/starter first."""
    cards = json.load(open(os.path.join(ROOT, "data", "cards.json"), encoding="utf-8"))
    high = lambda c: re.sub("※", "", c.get("rarity") or "") in ("SR", "GR", "SPR", "RR") or (c.get("rarity") or "").startswith("※")
    want = []
    for c in cards:
        if not high(c) or c.get("status") not in ("released", "dream-only"):
            continue
        base = c["id"].lstrip("※")
        base = re.sub(r"[DNP]$", "", base) if re.search(r"-ER\d+[DN]$|\d+P$", base) else base
        if not re.fullmatch(r"(?:BP0\d|SD01[A-F]?)-[A-Z]+\d+|PR\d+", base):
            continue
        if c["id"] in have and base in have:
            continue
        if base not in want:
            want.append(base)
    return sorted(want, key=lambda b: (0 if re.match(r"(BP04|SD01)", b) else 1, b))


def main():
    pc, sg = pricecharting(), sunshine()
    eb = ebay(ebay_targets(set(pc) | set(sg)))
    cards = {}
    for cid in set(pc) | set(sg) | set(eb):
        src = {}
        if cid in pc:
            src["pricecharting"] = pc[cid]
        if cid in sg:
            src["sunshine"] = sg[cid]
        if cid in eb:
            src["ebay"] = eb[cid][0]
        cards[cid] = {"avg": round(sum(src.values()) / len(src), 2), "src": src}
        if cid in eb:
            cards[cid]["ebay_listings"] = eb[cid][1]
    out = {"updated": date.today().isoformat(),
           "sources": {"pricecharting": "PriceCharting (ungraded, completed sales)", "sunshine": "Sunshine Games (store price)",
                       "ebay": "eBay (median Buy It Now asking price, US)"},
           "cards": dict(sorted(cards.items()))}
    path = os.path.join(ROOT, "data", "prices.json")
    with open(path, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
    print(f"Wrote {len(cards)} prices to {path}")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
