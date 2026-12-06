# MLPTCG

A deck builder, card database, tournament decklist browser, per-archetype card consensus, game simulator and local AI assistant for the **Kayou My Little Pony Trading Card Game**. It runs on your own PC; you and your friends sign in from a browser or install it on your phones.

**Just want to look around?** The online edition runs in any browser with nothing to install: **https://nickllages.github.io/mlptcg-site/** (card database, prices, consensus, top decks, deck builder, your account and collection, solo play and **online play with anyone through a room code**). Its **Download** page walks you through installing the app.

**One account everywhere.** Accounts live online, so the same username and password work on the website, the phone apps and any PC, with your decks, collection and settings following you. No email is needed. See [Accounts and data](#accounts-and-data).

## Download and set up (Windows)

Running it on your PC adds the AI assistant and works offline.

**Easiest: the installer.** Download **[MLPTCG-Setup.exe](https://nickllages.github.io/mlptcg-site/MLPTCG-Setup.exe)** from the website's Download page and open it. It installs for your Windows user (no administrator needed), downloads a private copy of Python from python.org (checked against a fixed SHA-256) and the latest MLPTCG from GitHub, lets you pick a Desktop shortcut, starting with Windows and the optional AI assistant, and adds MLPTCG to Installed apps with an uninstaller. Windows may show "Windows protected your PC" because the installer isn't code-signed: click **More info → Run anyway**. Its source is [installer/MLPTCGSetup.cs](installer/MLPTCGSetup.cs); `python scripts/build_installer.py` builds it with the C# compiler that comes with Windows, and `scripts/build_site.py` puts it on the website. It also installs silently: `MLPTCG-Setup.exe /silent [/dir=PATH] [/desktop=0] [/startup=1] [/ai=qwen3:8b|qwen3:4b]`.

**By hand:**

1. **Download the app.** On this page click **Code → Download ZIP** and unzip it somewhere permanent, such as `C:\Users\<you>\mlptcg`. Or, with Git installed:
   ```powershell
   git clone https://github.com/nickllages/mlptcg.git
   ```
2. **Install Python 3.12 or newer** from [python.org](https://www.python.org/downloads/windows/). Tick **Add python.exe to PATH** in the installer. Nothing else needs installing: the app uses only Python's standard library.
3. **The AI assistant is optional, and there's nothing to install now.** Without it, a simpler built-in helper answers. Whenever you like, open **Assistant** (or your account menu) and press **Set up the AI**: MLPTCG downloads [Ollama](https://ollama.com) from ollama.com, checks its signature, installs it for your Windows user and downloads the model, with a progress bar. Pick Qwen3 8B (about 5 GB, 16 GB of RAM) or the lighter Qwen3 4B (about 2.5 GB, 8 GB of RAM).
4. **Create the shortcut.** In the app folder, right-click `scripts\create-shortcut.ps1` → **Run with PowerShell**, or run:
   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts\create-shortcut.ps1
   ```
   This adds an **MLPTCG** shortcut to your Desktop and Start Menu.
5. **Open MLPTCG.** The shortcut starts the server in the background and opens the app in its own window. If Windows asks whether to let Python through the firewall, allow it on **private networks** so phones on your Wi-Fi can connect.
6. **Sign in.** Click **Sign in** (top right) and use your MLPTCG account, or create one: just a username and password. If you used MLPTCG on this PC before online accounts existed, your account menu offers **Copy its decks and collection here**, which moves your old local decks and collection into your online account.

**Updates install themselves.** Every time you open MLPTCG it checks GitHub and installs any new version before starting; while it runs it also checks every few hours. Your `db/` and `config.json` are never touched. See [Updates on the PC](#updates-on-the-pc).

Prefer a console window? Double-click **`Start MLPTCG.cmd`** instead of the shortcut; it prints the address and invite code and stops when you close it.

### Friends and phones

- **Friends:** they can simply use the website or their own app with their own account. To share your PC's AI assistant, they open the Wi-Fi address from your account menu (e.g. `http://192.168.1.20:8765`) in any browser.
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
| **Assistant** | Ask in plain English: find cards that fit criteria, find decks built around a strategy, or replace cards you don't own. Runs on a local model (Qwen3 in Ollama, set up from the app); a built-in helper answers when it isn't set up. |
| **Play** | A full game table. See below. |

## The simulator (Play)

- **Rules handled for you:** shuffle, 5-card hands with one mulligan (first player decides first), 4 face-down Plans, starting Scenes (first player's face-down), draw/untap/add-Scene each turn, no Contact Phase on each player's first turn, the column-by-column Contacts in the first player's order, ties retiring both, Advance Story / Disrupt Plan (lowest Plan; Pre-plans resolve), the 10-card hand limit, deck-out and Stage IV wins.
- **Card effects run automatically** when the parser can read them (about 77% of released cards, 79% of cards in real decklists): draws, discards, +/− Inspiration, retiring with conditions, Treats, Rest Zone recursion, reveals, Scene effects, Inspo Boosts, "for each" and "while" bonuses, Item bonuses and granted abilities, Story stage effects. You pick targets by clicking highlighted cards. Anything it can't read appears as a **Resolve by hand** prompt with the card text.
- **Harmony payment:** Automatic (taps face-down Scenes first so face-up ones stay ready for Inspo Boost) or Manual (you click the Scenes). Switch it in Play or in Table & sleeves.
- **Modes:** practice with no opponent, hot-seat both sides, or **play a friend online**: one player taps **Create a room** and sends the 5-letter code, the other taps **Join**. It works from the website and the apps, on any network, with no PC or server: the two devices connect directly (peer-to-peer through the free PeerJS service, with a relay when a network blocks direct connections). The player who created the room keeps the game, so if they close the page the game ends; the other player can reload or lose signal and rejoin. On your own server you can also **challenge any signed-in friend** from the "Signed-in players online" list.
- **Table & sleeves:** 8 themed backgrounds and playmats, 6 sleeves, or upload your own images (kept on that device), plus card size and animations.
- **Layout:** the card you tap shows on the left (picture, live cost and Inspiration, text); the turn prompt and the selected card's actions are on the right, never under your hand. Tap a card then a glowing slot, or drag it. Extras (draw, search, shuffle, concede, table styles) live in **☰ Menu**.
- **Phones:** works with touch, and the table turns to landscape during a game (the rest of the app works either way).
- **Tutorial:** a short guided practice game is offered before your first match (you can skip it). Finishing it is saved to your account, so other devices don't ask again; replay it from Play or the Menu.
- **Hot-seat:** when the table turns to the other player, a cover hides the cards until they tap **Show cards**, so you can pass the device without seeing each other's hands.
- **Fair play:** drawing, searching and moving cards by hand are only offered in practice games or when a card says **Resolve by hand**. Turn on **Sandbox tools** in Table & sleeves to allow them any time in games on your own device.
- **Plans:** "Look at" effects show you the chosen Plans privately, and "Remove" effects let you pick which rival Plan goes.

Challenges between signed-in players live in the server's memory: restarting the server ends them. Room-code games don't touch the server.

## Running it (details)

The **MLPTCG** shortcut on the Desktop and in the Start Menu opens it in its own app window (Edge app mode: no tabs or address bar, its own taskbar icon). The server and local AI start hidden in the background, and closing the window stops the server if that shortcut started it. It runs `launch.ps1` through `MLPTCG.vbs`; `MLPTCG.vbs browser` opens it in your normal browser instead, if you ever want that. Messages from the hidden server go to `server.log`. The admin's account menu (top right) shows the invite code and the Wi-Fi address friends should open.

**`Start MLPTCG.cmd`** still runs the server in a visible console window if you prefer. The console prints:
- the address for other devices on your Wi-Fi (e.g. `http://192.168.1.20:8765`). Windows may ask to allow Python through the firewall the first time; allow it on private networks.
- the **invite code** friends need to create an account. The first account created needs no code and becomes the admin.

Requirements: Python 3.12 (standard library only, nothing to `pip install`). Optional: the local AI ([Ollama](https://ollama.com)), which the app installs for you from **Set up the AI**; only the PC's owner or the admin can start that.

Tailscale also gives your PC an HTTPS address, which Android needs for the full web-app install experience and offline mode.

## Accounts and data

Accounts, decks, collections and settings are stored online in a free [Supabase](https://supabase.com) project (Postgres), so they work from every device.

- **Usernames only.** Supabase logins look like email addresses, so the app signs you in as `<username>@players.mlptcg.example`, a reserved address that never receives mail. No real email or other personal details are collected.
- **Passwords** are handled by Supabase Auth (bcrypt-hashed; at least 8 characters). Each device keeps a session token in the browser's storage and refreshes it automatically.
- **Row-level security:** every table only lets a signed-in person read and change their own rows; visitors who aren't signed in can't read any table. The URL and publishable key in `web/cloud.js` are public by design.
- **Setup files:** `cloud/schema.sql` creates the tables, security rules and the profile trigger (the first account becomes the admin). `cloud/functions/turn-credentials/` is the Edge Function that hands out short-lived relay logins for online games (see below).
- **Online games** connect players directly (WebRTC through PeerJS). When two networks can't reach each other directly, the game goes through a [Cloudflare](https://developers.cloudflare.com/realtime/turn/) relay (free tier). The Edge Function keeps the Cloudflare secret (`CF_TURN_KEY_ID`, `CF_TURN_API_TOKEN` in Supabase → Edge Functions → Secrets) and gives the app logins that expire after a day.
- **The PC's old local database:** `db/harmony.db` (SQLite) still exists from before online accounts. Its accounts are no longer used for signing in; the account menu's **Copy its decks and collection here** asks for that old account's password once and copies its decks and collection to your online account. `db/` and `config.json` are in `.gitignore` and never reach GitHub.

`config.json` (created on first run; add `"auto_update": false` to stop automatic updates):

```json
{ "host": "0.0.0.0", "port": 8765, "invite_code": "…", "ollama_url": "http://127.0.0.1:11434", "model": "qwen3:8b", "allow_signup": true }
```

Set `"host": "127.0.0.1"` to make it reachable only from this PC, or `"allow_signup": false` once everyone has an account.

## Online edition (GitHub Pages)

A public edition runs at **https://nickllages.github.io/mlptcg-site/** (repo `nickllages/mlptcg-site`, a separate repo holding just the built site). It has the card database with prices, consensus, top decks, the deck builder, accounts and collections, solo, hot-seat and room-code online play, and a **Download** page for the app. Only the AI assistant needs the app on a PC.

To publish an update after changing the app or data, run one command:

```powershell
python scripts/publish_update.py
```

It rebuilds `site/`, commits it and pushes it to GitHub Pages. That updates the website and also every installed Android and iOS app (see [Over-the-air updates](#over-the-air-updates)). The first time on a new PC, clone the site repo into `site/`: `git clone https://github.com/nickllages/mlptcg-site.git site`.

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
server/updater.py  automatic updates for the PC app from GitHub
server/ai_setup.py one-click install of the optional local AI (Ollama + model)
web/               the app (index.html, app.js, styles.css, sprites/, icons/, manifest, service worker)
web/cloud.js       online accounts (Supabase REST, no SDK)
cloud/             Supabase schema and the relay-login Edge Function
data/              cards.json, decks.json, sprites.json, consensus-by-archetype.csv
scripts/collect/   data collection scripts (PowerShell)
```

A fan-made tool, not affiliated with Kayou or Hasbro. Card images and text belong to their owners.

## Mobile apps (Android and iOS)

`mobile/` is a Capacitor 9 project that bundles the web app into native Android and iOS apps (app ID `io.github.nickllages.mlptcg`). They work offline and can connect to your PC's server from the banner's **Connect to your server** button. Build commands, signing, and step-by-step Google Play and App Store submission are in [mobile/STORE-GUIDE.md](mobile/STORE-GUIDE.md). Building writes an installable test APK to `mobile/dist/` (build outputs aren't stored in this repo).

To try it on Windows without a phone, install Android Studio's emulator with an AVD named `MLPTCG_Phone`, then run `scripts\create-emulator-shortcut.ps1` for a Desktop shortcut that starts it; drag the APK onto the emulator window to install it.

### Updates on the PC

`server/updater.py` keeps PC installs up to date from this repo's `main` branch, so nobody has to download the ZIP again:

1. Every time MLPTCG opens, the launcher (`launch.ps1` or `Start MLPTCG.cmd`) runs `updater.py --launch` before starting the server: it asks GitHub for the newest commit and, if it's newer, downloads and installs it right away. Offline or slow, it gives up after 30 seconds and starts the version you have.
2. While the server runs it checks again about 15 seconds after starting and then every 6 hours, and downloads what it finds: a ZIP install saves the new ZIP in `.updates/`; a `git clone` install runs `git fetch`.
3. The app shows **A new version of MLPTCG has been downloaded** to the PC's own browser and to the admin; it installs the next time MLPTCG opens.
4. Installing: a ZIP install copies only the changed files and deletes files the new version dropped. A git install fast-forwards with `git merge --ff-only`, and only when the folder has no local changes.

It never writes `db/`, `config.json`, `server.log`, `site/` or build folders. To publish a PC update, push to `main`. To turn updates off on a PC, add `"auto_update": false` to its `config.json`. By hand: `python server/updater.py` checks and installs right away (close MLPTCG first); `--check` only downloads.

Installs downloaded before this updater existed need one last manual download.

### Over-the-air updates

The apps update themselves from the website, so people don't need to download a new version for each change:

1. When the app opens, it checks `https://nickllages.github.io/mlptcg-site/update.json` (a list of the site's files with their SHA-256 hashes).
2. If the website is newer, it downloads only the files that changed, checks each hash, and saves the new version on the phone.
3. If that finishes within 20 seconds of opening and you haven't touched the app yet, it switches to the new version straight away ("Updated to the latest version"). Otherwise a bar says **An update is ready**; it switches the next time the app opens, or right away with **Restart now**, so a game or deck you're working on is never interrupted.
4. If the new version fails to start twice, the app goes back to the version it shipped with.

`python scripts/publish_update.py` is all it takes to send one. Changes to the website files (HTML, JS, CSS, card data, images) travel this way. Changes to the native side don't: adding or updating a Capacitor plugin, the app icon, permissions or `capacitor.config.json`. For those, raise `versionCode` in `mobile/android/app/build.gradle`, publish the update, and release a new build through the store. `update.json` records that `versionCode` as `minNative`, so older apps aren't sent web files they can't run; they show "A new version is in the app store" instead. Installing a store update always resets the app to the files in that build.

Apps from version 1.1 (`versionCode` 2) on can update this way; anyone on the 1.0 test build has to install the new build once.

