# Harmony Deck Lab

A deck builder, card database, tournament decklist browser, per-archetype card consensus and local AI assistant for the **Kayou My Little Pony Trading Card Game**. It runs on your own PC; you and your friends sign in from a browser or install it on your phones.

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
- The action rail sits beside the board, never under your hand, so every button stays clickable. Drag cards or click them and use the rail.

Online games live in the server's memory: restarting the server ends them.

## Running it

Two shortcuts on the Desktop and in the Start Menu:

- **Harmony Deck Lab** opens it in its own app window (Edge app mode: no tabs or address bar, its own taskbar icon). The server and local AI start hidden in the background, and closing the window stops the server if that shortcut started it.
- **Harmony Deck Lab (Browser)** opens it as a website in your normal browser.

Both run `launch.ps1` through `Harmony Deck Lab.vbs`. Messages from the hidden server go to `server.log`. The admin's account menu (top right) shows the invite code and the Wi-Fi address friends should open.

**`Start Deck Lab.cmd`** still runs the server in a visible console window if you prefer. The console prints:
- the address for other devices on your Wi-Fi (e.g. `http://192.168.1.20:8765`). Windows may ask to allow Python through the firewall the first time; allow it on private networks.
- the **invite code** friends need to create an account. The first account created needs no code and becomes the admin.

Requirements: Python 3.12 (standard library only, nothing to `pip install`). Optional: [Ollama](https://ollama.com) with `ollama pull qwen3:8b` for the AI.

## Phones (iPhone and Android)

The app is an installable web app (PWA):
- **iPhone / iPad:** open the address in Safari → Share → **Add to Home Screen**.
- **Android:** open it in Chrome → ⋮ → **Install app** / **Add to Home screen**.

Your phone has to reach the PC running the server: same Wi-Fi, or a private network like [Tailscale](https://tailscale.com) when you're away from home. Tailscale also gives you an HTTPS address, which Android needs for the full install experience and offline mode.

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

A public, read-only edition runs at **https://nickllages.github.io/harmony-deck-lab-site/** (repo `nickllages/harmony-deck-lab-site`, separate from this private one). It has the card database with prices, consensus, top decks, the deck builder (decks saved in the browser) and solo/hot-seat play. Accounts, collections, the AI assistant and online play need the app on your PC.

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

`mobile/` is a Capacitor 9 project that bundles the web app into native Android and iOS apps (app ID `io.github.nickllages.harmonydecklab`). They work offline and can connect to your PC's server from the banner's **Connect to your server** button. Build commands, signing, and step-by-step Google Play and App Store submission are in [mobile/STORE-GUIDE.md](mobile/STORE-GUIDE.md). A ready-to-install test APK is written to `mobile/dist/`.
