"""Build the public, static edition of Harmony Deck Lab into ./site for GitHub Pages.

Only website files go in (HTML, JS, CSS, card art, icons, card/deck/price data). No server code, no
database, no config. Without the server the site runs browsing, consensus, top decks, the deck builder
(decks saved in the browser) and solo play; accounts, collections, the AI and online play show a note.

    python scripts/build_site.py
"""
import json
import os
import re
import shutil
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WEB, DATA, OUT = os.path.join(ROOT, "web"), os.path.join(ROOT, "data"), os.path.join(ROOT, "site")
FILES = ["index.html", "app.js", "styles.css", "sim.js", "sim.css", "sw.js", "manifest.webmanifest", "privacy.html"]
DIRS = ["icons", "sprites"]


def data_js():
    parts = {"prices": "null"}
    for name in ("cards", "decks", "sprites", "prices"):
        p = os.path.join(DATA, name + ".json")
        if os.path.exists(p):
            parts[name] = open(p, encoding="utf-8").read()
    cards = re.sub(r'"thumb":(null|"[^"]*"),', "", parts["cards"])
    built = time.strftime("%d %B %Y", time.localtime(os.path.getmtime(os.path.join(DATA, "decks.json")))).lstrip("0")
    js = "window.MLP_DATA={built:%s,cards:%s,decks:%s,sprites:%s,prices:%s};" % (json.dumps(built), cards, parts["decks"], parts["sprites"], parts["prices"])
    return js.replace("<", "\\u003c")


def main():
    os.makedirs(OUT, exist_ok=True)
    for entry in os.listdir(OUT):  # keep the site's own .git folder
        if entry == ".git":
            continue
        p = os.path.join(OUT, entry)
        shutil.rmtree(p) if os.path.isdir(p) else os.remove(p)
    for f in FILES:
        shutil.copy2(os.path.join(WEB, f), os.path.join(OUT, f))
    for d in DIRS:
        shutil.copytree(os.path.join(WEB, d), os.path.join(OUT, d))
    with open(os.path.join(OUT, "data.js"), "w", encoding="utf-8") as f:
        f.write(data_js())
    open(os.path.join(OUT, ".nojekyll"), "w").close()
    with open(os.path.join(OUT, "README.md"), "w", encoding="utf-8") as f:
        f.write("# Harmony Deck Lab (online edition)\n\nCard database, per-archetype consensus, tournament decklists, deck builder and solo simulator "
                "for the Kayou My Little Pony Trading Card Game, as a static website.\n\nA fan-made tool, not affiliated with Kayou or Hasbro. "
                "Card images and text belong to their owners. Deck data from PonyRec and DreamTCG; prices from PriceCharting and Sunshine Games.\n")
    total = sum(os.path.getsize(os.path.join(dp, fn)) for dp, _, fns in os.walk(OUT) if ".git" not in dp for fn in fns)
    print(f"Built {OUT} ({total / 1e6:.1f} MB)")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
