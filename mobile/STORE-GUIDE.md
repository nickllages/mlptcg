# Publishing MLPTCG on Google Play and the App Store

The mobile apps are the full web app bundled inside a native shell (Capacitor 9), so everything works offline: card database with prices, consensus, top decks, deck builder and the simulator. Tapping **Connect to your server** (on the banner) links the app to the MLPTCG server on your PC for accounts, collections, the assistant and online games.

App ID / bundle ID: `io.github.nickllages.mlptcg` · Name: **MLPTCG** · Version 1.0 (1)

> **Licensing risk.** My Little Pony is a Hasbro trademark and the card images belong to Kayou. Both stores reject or remove apps that use other companies' characters or artwork without permission (Apple guideline 5.2.1, Google Play's intellectual property policy). Getting written permission from Kayou/Hasbro is the only reliable way through review. Sideloading the Android APK and sharing it with friends works regardless.

## Building

From `mobile/`:

| Command | Result |
| --- | --- |
| `npm run sync` | Rebuilds the web bundle from the app and copies it into both native projects |
| `npm run android:debug` | `android/app/build/outputs/apk/debug/app-debug.apk`, installable on any Android phone for testing |
| `npm run android:bundle` | `android/app/build/outputs/bundle/release/app-release.aab`, the file Google Play needs (signed once you've made an upload key) |
| `powershell -File scripts/make-icons.ps1` | Regenerates all icons and splash screens |

Before each store update, raise `versionCode` (and `versionName`) in `android/app/build.gradle`, and the version/build in Xcode. Web-only changes don't need a store update: `python scripts/publish_update.py` sends them to installed apps over the air (see the main README).

## Google Play

1. **Developer account.** Sign up at play.google.com/console (one-time US$25 fee, identity verification).
2. **Upload key.** Run `powershell -File scripts/create-upload-key.ps1` and choose a password. It saves the key to `%USERPROFILE%\MLPTCG-signing\` and lets Gradle sign release builds. Back that folder up; it never goes to GitHub.
3. **Build** with `npm run android:bundle`.
4. **Create the app** in Play Console: name, default language, App, Free.
5. **Store listing**: short and full description, the 512×512 icon (`web/icons/icon-512.png`), a 1024×500 feature graphic, and at least two phone screenshots.
6. **App content** forms:
   - Privacy policy URL: `https://nickllages.github.io/mlptcg-site/privacy.html`
   - Data safety: no data collected or shared by the developer (accounts live on the user's own server).
   - Ads: none. Content rating questionnaire. Target audience: 13+ is simplest.
7. **Testing.** New personal developer accounts must run a closed test with at least 12 testers for 14 days before production. Upload the AAB to the closed testing track and invite friends by email.
8. **Production.** Promote the release and submit for review.

## App Store (needs a Mac)

iPhone apps can only be built and uploaded with Xcode on macOS.

1. **Apple Developer Program** (US$99/year) at developer.apple.com.
2. On a Mac with Xcode: clone the repo, run `npm install` and `npm run sync` in `mobile/`, then open `ios/App/App.xcodeproj`.
3. **Signing & Capabilities**: choose your team; keep the bundle ID `io.github.nickllages.mlptcg`.
4. Pick **Any iOS Device**, then Product → **Archive** → Distribute App → App Store Connect.
5. In **App Store Connect**: create the app, add screenshots (6.9" and 6.5" iPhone, 13" iPad if you keep iPad support), description, privacy policy URL (above), and privacy labels "Data Not Collected".
6. Submit for review. Mention in the review notes that the server connection is optional and the app works offline.

The iOS project already allows connecting to a server on your local network (`NSAllowsLocalNetworking`, local-network permission text) and declares no special encryption.
