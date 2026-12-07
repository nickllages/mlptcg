"""Build the public, static edition of MLPTCG into ./site for GitHub Pages.

Only website files go in (HTML, JS, CSS, card art, icons, card/deck/price data). No server code, no
database, no config. Without the server the site runs browsing, consensus, top decks, the deck builder
(decks saved in the browser) and solo play; accounts, collections and online play show a note.

    python scripts/build_site.py
"""
import hashlib
import json
import glob
import os
import re
import shutil
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WEB, DATA, OUT = os.path.join(ROOT, "web"), os.path.join(ROOT, "data"), os.path.join(ROOT, "site")
FILES = ["index.html", "cloud.js", "app.js", "styles.css", "sim.js", "sim.css", "sw.js", "manifest.webmanifest", "privacy.html"]
DIRS = ["icons", "sprites", "vendor"]
GRADLE = os.path.join(ROOT, "mobile", "android", "app", "build.gradle")
# Not part of app updates: the apps keep their own service-worker stub, and these are only for GitHub.
NOT_IN_UPDATE = {"update.json", "sw.js", "README.md", ".nojekyll", ".gitattributes", "MLPTCG-Setup.exe", "MLPTCG.apk"}
TEXT = (".html", ".js", ".css", ".json", ".webmanifest", ".txt", ".svg", ".md")


APK_INFO = {}


def native_build():
    """Web updates are only offered to apps at least this new (update.json's minNative): the "webMinNative" number noted
    in build.gradle, or the versionCode when there's none."""
    src = open(GRADLE, encoding="utf-8").read() if os.path.exists(GRADLE) else ""
    m = re.search(r"webMinNative\s+(\d+)", src) or re.search(r"versionCode\s+(\d+)", src)
    return int(m.group(1)) if m else 1


def write_update_manifest(previous):
    """update.json: what the Android/iOS apps compare against to download over-the-air updates.
    The version only changes when a file changes, so rebuilding without changes doesn't push an update."""
    files = {}
    for dp, dns, fns in os.walk(OUT):
        dns[:] = [d for d in dns if d != ".git"]
        for fn in fns:
            rel = os.path.relpath(os.path.join(dp, fn), OUT).replace(os.sep, "/")
            if rel not in NOT_IN_UPDATE:
                files[rel] = hashlib.sha256(open(os.path.join(dp, fn), "rb").read()).hexdigest()
    files = dict(sorted(files.items()))
    min_native = native_build()
    if previous and previous.get("files") == files and previous.get("minNative") == min_native:
        version = previous["version"]
    else:
        version = time.strftime("%Y.%m.%d.%H%M%S", time.gmtime())
    manifest = {"version": version, "minNative": min_native, "files": files}
    if APK_INFO:  # the newest APK on the Download page: Android apps with an older versionCode offer to download it
        manifest["apk"] = APK_INFO
    with open(os.path.join(OUT, "update.json"), "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=0)
    return version, previous is None or previous.get("version") != version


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


# Scripts and style sheets the page loads. GitHub Pages lets browsers keep files for 10 minutes, so right after a
# publish a browser could pair the new page with an old app.js (or the reverse) and break. Asking for each file with
# its content hash (app.js?v=1a2b3c4d5e) makes the page always load the exact files it was built with; unchanged files
# keep their address, so they stay cached.
ASSETS = ["styles.css", "data.js", "cloud.js", "app.js", "sim.css", "sim.js"]


def stamp_assets():
    page = os.path.join(OUT, "index.html")
    html = open(page, encoding="utf-8").read()
    for name in ASSETS:
        digest = hashlib.sha256(open(os.path.join(OUT, name), "rb").read()).hexdigest()[:10]
        attr = "href" if name.endswith(".css") else "src"
        old = f'{attr}="{name}"'
        if html.count(old) != 1:
            raise SystemExit(f"index.html should load {name} exactly once ({old})")
        html = html.replace(old, f'{attr}="{name}?v={digest}"')
    with open(page, "w", encoding="utf-8", newline="\n") as f:
        f.write(html)


def main():
    os.makedirs(OUT, exist_ok=True)
    try:
        previous = json.load(open(os.path.join(OUT, "update.json"), encoding="utf-8"))
    except (OSError, ValueError):
        previous = None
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
    # The Windows installer offered on the Download page (built from installer/ with Windows' own C# compiler).
    if sys.platform == "win32":
        sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
        import build_installer
        shutil.copy2(build_installer.build(), os.path.join(OUT, "MLPTCG-Setup.exe"))
    else:
        print("Not on Windows: the site is built without MLPTCG-Setup.exe")
    # The Android app offered on the Download page: the newest test APK in mobile/dist (built with the app, not stored in git).
    apks = sorted(glob.glob(os.path.join(ROOT, "mobile", "dist", "MLPTCG-*-test.apk")), key=os.path.getmtime)
    if apks:
        shutil.copy2(apks[-1], os.path.join(OUT, "MLPTCG.apk"))
        side = apks[-1][:-4] + ".json"  # written by mobile/scripts/build-apk.ps1
        if os.path.exists(side):
            info = json.load(open(side, encoding="utf-8-sig"))
            APK_INFO.update(code=int(info["code"]), name=str(info["name"]), url="MLPTCG.apk")
    else:
        print("No APK in mobile/dist: the site is built without MLPTCG.apk")
    open(os.path.join(OUT, ".nojekyll"), "w").close()
    with open(os.path.join(OUT, "README.md"), "w", encoding="utf-8") as f:
        f.write("# MLPTCG (online edition)\n\nCard database, per-archetype consensus, tournament decklists, deck builder and solo simulator "
                "for the Kayou My Little Pony Trading Card Game, as a static website.\n\nA fan-made tool, not affiliated with Kayou or Hasbro. "
                "Card images and text belong to their owners. Deck data from PonyRec and DreamTCG; prices from PriceCharting and Sunshine Games.\n")
    # Line endings: write text files with LF and tell git to store every file byte for byte, so what GitHub Pages
    # serves matches update.json's hashes on any PC (Windows git otherwise converts CRLF/LF on commit).
    for dp, dns, fns in os.walk(OUT):
        dns[:] = [d for d in dns if d != ".git"]
        for fn in fns:
            if fn.endswith(TEXT):
                fp = os.path.join(dp, fn)
                b = open(fp, "rb").read()
                if b"\r\n" in b:
                    open(fp, "wb").write(b.replace(b"\r\n", b"\n"))
    stamp_assets()
    with open(os.path.join(OUT, ".gitattributes"), "w", newline="\n") as f:
        f.write("* -text\n")
    version, changed = write_update_manifest(previous)
    total = sum(os.path.getsize(os.path.join(dp, fn)) for dp, _, fns in os.walk(OUT) if ".git" not in dp for fn in fns)
    print(f"Built {OUT} ({total / 1e6:.1f} MB), version {version}" + ("" if changed else " (no changes)"))
    return version, changed


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
