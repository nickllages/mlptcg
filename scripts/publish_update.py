"""Publish an update: rebuild the website and push it to GitHub Pages.

The installed Android/iOS apps check https://nickllages.github.io/mlptcg-site/update.json when they
open, download the files that changed and switch to them the next time they start. So this one
command updates the website and every installed app, with no new download from the app store.

    python scripts/publish_update.py              # build, commit and push the site
    python scripts/publish_update.py -m "text"    # with your own commit message

GitHub Pages takes a minute or two to go live, and caches files for up to 10 minutes.

When you add or update a native plugin (anything in mobile/package.json), raise versionCode and the
"webMinNative" note in mobile/android/app/build.gradle and ship a new build through the store: web
updates are only offered to apps whose versionCode is at least update.json's minNative (webMinNative).
A new build that only changes native looks (such as the icon) raises versionCode alone.
"""
import argparse
import os
import subprocess
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_site  # noqa: E402

SITE = build_site.OUT


def git(*args, check=True):
    return subprocess.run(["git", "-C", SITE, *args], check=check, capture_output=True, text=True)


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("-m", "--message", help="commit message for the site repo")
    ap.add_argument("--no-push", action="store_true", help="build and commit, but don't push")
    args = ap.parse_args()

    version, _ = build_site.main()
    if not os.path.isdir(os.path.join(SITE, ".git")):
        sys.exit("site/ isn't a git repo. Clone it first:\n  git clone https://github.com/nickllages/mlptcg-site.git site")
    git("add", "-A")
    if not git("status", "--porcelain").stdout.strip():
        print("Nothing changed since the last publish.")
        return
    git("commit", "-q", "-m", args.message or f"Update {version}")
    if args.no_push:
        print(f"Committed {version} in site/ (not pushed).")
        return
    r = git("push", "-q", check=False)
    if r.returncode:
        sys.exit("Push failed:\n" + r.stderr)
    print(f"Published {version}. Installed apps download it the next time they open.")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
