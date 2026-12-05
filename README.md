# MLPTCG

A deck builder, card database, tournament decklist browser, per-archetype card consensus, game simulator and local AI assistant for the **Kayou My Little Pony Trading Card Game**. It runs on your own PC; you and your friends sign in from a browser or install it on your phones.

**Just want to look around?** The online edition runs in any browser with nothing to install: **https://nickllages.github.io/mlptcg-site/** (card database, prices, consensus, top decks, deck builder and solo play).

## Download and set up (Windows)

Running it on your PC adds accounts, collections, the AI assistant and online play with friends.

1. **Download the app.** On this page click **Code → Download ZIP** and unzip it somewhere permanent, such as `C:\Users\<you>\mlptcg`. Or, with Git installed:
   ```powershell
   git clone https://github.com/nickllages/mlptcg.git
   ```
2. **Install Python 3.12 or newer** from [python.org](https://www.python.org/downloads/windows/). Tick **Add python.exe to PATH** in the installer. Nothing else needs installing: the app uses only Python's standard library.
3. **Optional: the AI assistant.** Install [Ollama](https://ollama.com/download), then download the model (about 5 GB):
   ```powershell
   ollama pull qwen3:8b
   ```
   Without it, the assistant falls back to a simpler built-in helper.
4. **Create the shortcut.** In the app folder, right-click `scripts\create-shortcut.ps1` → **Run with PowerShell**, or run:
   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts\create-shortcut.ps1
   ```
   This adds an **MLPTCG** shortcut to your Desktop and Start Menu.
5. **Open MLPTCG.** The shortcut starts the server in the background and opens the app in its own window. If Windows asks whether to let Python through the firewall, allow it on **private networks** so phones on your Wi-Fi can connect.
6. **Create your account.** Click **Sign in** (top right) → create an account. The first account needs no invite code and becomes the admin. Your account menu then shows the **invite code** and the **Wi-Fi address** to give friends.

Everything you create stays on your PC in `db/harmony.db`; back that file up to keep everyone's decks and collections. To update later, download the new ZIP (or `git pull`) into the same folder: your `db/` and `config.json` are kept.

Prefer a console window? Double-click **`Start MLPTCG.cmd`** instead of the shortcut; it prints the address and invite code and stops when you close it.

### Friends and phones

- **Friends on your Wi-Fi:** they open the Wi-Fi address from your account menu (e.g. `http://192.168.1.20:8765`) in any browser and create an account with your invite code.
- **Phones:** open that same address, then on iPhone use Safari → Share → **Add to Home Screen**, or on Android use Chrome → ⋮ → **Install app**. The Android app (see [Mobile apps](#mobile-apps-android-and-ios)) can also connect to your PC from **Connect to your server**.
- **Away from home:** your PC has to be reachable. A private network like [Tailscale](https://tailscale.com) (free for personal use) connects your phone or a friend's device to your PC from anywhere.

## What's in it

| Screen | What it does |
| --- | --- |
| **Consensus** | Search any archetype (Main Character, themes like Nightmare Night or Hearth's Warming Eve, playstyles, or combinations) and see every card's play rate, average copies and Staple / Core / Flex / Tech label. Build the consensus list in one click. |
| **Top Decks** | Placing lists from DreamTCG tournaments plus PonyRec decks, grouped by event. Shows how much of each deck you own. |
| **Cards** | 773 released cards with effect text, searchable by name, text, keyword, cost and set. |
| **Builder** | Rule checks (1 / 50 / 15 / 4, 4-copy limit, Everyday Scenes), Harmony curve, suggestions from the archetype's consensus, and **Swap** buttons for cards you don't own. |
| **Collection** | Track what you own, import lists, and see which decks you're closest to building. |
| **Assistant** | Ask in plain English: find cards that fit criteria, find decks built around a strategy, or replace cards you don't own. Runs on a local model (Qwen3 8B in Ollama); falls back to a built-in helper if the model isn't running. |
| **Play** | A full game table. See below. |

## The simulator (Play)

- **Rules handled for you:** shuffle, 5-card hands with one mulligan (first player decides first), 4 face-down Plans, starting Scenes (first player's face-down), draw/untap/add-Scene each turn, no Exchange on each player's first turn, the column-by-column Exchange in the first player's order, ties retiring both, Advance Story / Disrupt Plan (lowest Plan; Pre-plans resolve), the 10-card hand limit, deck-out and Stage IV wins.
- **Card effects run automatically** when the parser can read them (about 77% of released cards, 79% of cards in real decklists): draws, discards, +/− Inspiration, retiring with conditions, Treats, Rest Zone recursion, reveals, Scene effects, Inspo Boosts, "for each" and "while" bonuses, Item bonuses and granted abilities, Story stage effects. You pick targets by clicking highlighted cards. Anything it can't read appears as a **Resolve by hand** prompt with the card text.
- **Harmony payment:** Automatic (taps face-down Scenes first so face-up ones stay ready for Inspo Boost) or Manual (you click the Scenes). Switch it in Play or in Table & sleeves.
- **Modes:** practice with no opponent, hot-seat both sides, room codes, or **challenge any signed-in friend** from the "Signed-in players online" list. Games in progress show a Resume button.
- **Table & sleeves:** 8 themed backgrounds and playmats, 6 sleeves, or upload your own images (kept on that device), plus card size and animations.
- **Layout:** the card you tap shows on the left (picture, live cost and Inspiration, text); the turn prompt and the selected card's actions are on the right, never under your hand. Tap a card then a glowing slot, or drag it. Extras (draw, search, shuffle, concede, table styles) live in **☰ Menu**.
- **Phones:** works with touch, and the table turns to landscape during a game (the rest of the app works either way).
- **Tutorial:** a short guided practice game runs before your first match. It's saved to your account, so other devices skip it; replay it from Play or the Menu.

Online games live in the server's memory: restarting the server ends them.

## Running it (details)

The **MLPTCG** shortcut on the Desktop and in the Start Menu opens it in its own app window (Edge app mode: no tabs or address bar, its own taskbar icon). The server and local AI start hidden in the background, and closing the window stops the server if that shortcut started it. It runs `launch.ps1` through `MLPTCG.vbs`; `MLPTCG.vbs browser` opens it in your normal browser instead, if you ever want that. Messages from the hidden server go to `server.log`. The admin's account menu (top right) shows the invite code and the Wi-Fi address friends should open.

**`Start MLPTCG.cmd`** still runs the server in a visible console window if you prefer. The console prints:
- the address for other devices on your Wi-Fi (e.g. `http://192.168.1.20:8765`). Windows may ask to allow Python through the firewall the first time; allow it on private networks.
- the **invite code** friends need to create an account. The first account created needs no code and becomes the admin.

Requirements: Python 3.12 (standard library only, nothing to `pip install`). Optional: [Ollama](https://ollama.com) with `ollama pull qwen3:8b` for the AI.

Tailscale also gives your PC an HTTPS address, which Android needs for the full web-app install experience and offline mode.

## Accounts and data

- Everything is stored in **`db/harmony.db`** (SQLite): `users`, `sessions`, `decks`, `collection`.
- Passwords are hashed with salted PBKDF2-SHA256 (240,000 rounds). Session cookies are random tokens stored only as SHA-256 hashes, `HttpOnly`, `SameSite=Strict`, 30-day expiry.
- No email or other personal details are collected.
- Failed sign-ins are throttled (8 tries per 10 minutes per username and address).
- `db/` and `config.json` are in `.gitignore`, so accounts and the invite code never reach GitHub. Back up `db/harmony.db` to keep everyone's decks.

`config.json` (created on first run):

```json
{ "host": "0.0.0.0", "port": 8765, "invite_code": "…", "ollama_url": "http://127.0.0.1:11434", "model": "qwen3:8b", "allow_signup": true }
```

Set `"host": "127.0.0.1"` to make it reachable only from this PC, or `"allow_signup": false` once everyone has an account.

## Online edition (GitHub Pages)

A public, read-only edition runs at **https://nickllages.github.io/mlptcg-site/** (repo `nickllages/mlptcg-site`, a separate repo holding just the built site). It has the card database with prices, consensus, top decks, the deck builder (decks saved in the browser) and solo/hot-seat play. Accounts, collections, the AI assistant and online play need the app on your PC.

To update it after changing the app or data:

```
python scripts/build_site.py
cd site
git add -A
git commit -m "Update site"
git push
```

## Card prices

`python scripts/collect/get_prices.py` refreshes `data/prices.json`: the average of PriceCharting (ungraded, completed sales; BP01, BP02, BP03, Promos), Sunshine Games store prices (BP02) and, when eBay API keys are set, eBay's median Buy It Now asking price for every SR+ card still missing a price (BP04 and starter decks first).

eBay keys (free): sign up at developer.ebay.com, create a **Production** keyset, then add them to `config.json` on this PC (it never goes to GitHub):

```json
"ebay_client_id": "your App ID",
"ebay_client_secret": "your Cert ID"
```

Listings with "lot", "signed", "graded", "Chinese", "sealed" and similar words are ignored; titles with "Shining", "※" or "alt art" count toward the ※ printing. A card needs at least 2 matching listings to get an eBay price. Mercari and CoolStuffInc aren't collected automatically: Mercari's terms forbid it, and CoolStuffInc was offline when this was written. Cards show a price chip when they're SR or higher; the Cards tab can filter to SR+ and sort by price; the builder and collection show an estimated value.

## Assistant: building decks with you

Ask it to combine or rework decks with a twist, e.g. "combine a Hearth's Warming Eve deck with a Rarity plan control deck". It plans the Main Character, Story and a ranked card list with reasons, then the assistant window in the Deck Builder walks you through it card by card (Add, Add 1, Skip, Alternative, Why?, Add the rest). It also answers questions about using the app.

## Refreshing the card and deck data

The data in `data/` was collected on 1 December 2026 from [PonyRec](https://ponyrec.net) (cards, images, 272 public decks) and [DreamTCG](https://dreamtcg.vercel.app) (English effect text, 67 tournament decks). The collection scripts are in `scripts/collect/`. After updating `data/*.json`, restart the server; `web/data.js` is rebuilt automatically.

## Project layout

```
server/app.py      HTTP server, accounts, decks, collection API (SQLite)
server/engine.py   card search, replacement finder, strategy deck search, deck analysis
server/ai.py       Ollama tool-calling assistant + built-in fallback
web/               the app (index.html, app.js, styles.css, sprites/, icons/, manifest, service worker)
data/              cards.json, decks.json, sprites.json, consensus-by-archetype.csv
scripts/collect/   data collection scripts (PowerShell)
```

A fan-made tool, not affiliated with Kayou or Hasbro. Card images and text belong to their owners.

## Mobile apps (Android and iOS)

`mobile/` is a Capacitor 9 project that bundles the web app into native Android and iOS apps (app ID `io.github.nickllages.mlptcg`). They work offline and can connect to your PC's server from the banner's **Connect to your server** button. Build commands, signing, and step-by-step Google Play and App Store submission are in [mobile/STORE-GUIDE.md](mobile/STORE-GUIDE.md). Building writes an installable test APK to `mobile/dist/` (build outputs aren't stored in this repo).
