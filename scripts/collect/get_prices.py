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


def main():
    pc, sg = pricecharting(), sunshine()
    cards = {}
    for cid in set(pc) | set(sg):
        src = {}
        if cid in pc:
            src["pricecharting"] = pc[cid]
        if cid in sg:
            src["sunshine"] = sg[cid]
        cards[cid] = {"avg": round(sum(src.values()) / len(src), 2), "src": src}
    out = {"updated": date.today().isoformat(),
           "sources": {"pricecharting": "PriceCharting (ungraded, completed sales)", "sunshine": "Sunshine Games (store price)"},
           "cards": dict(sorted(cards.items()))}
    path = os.path.join(ROOT, "data", "prices.json")
    with open(path, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
    print(f"Wrote {len(cards)} prices to {path}")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
