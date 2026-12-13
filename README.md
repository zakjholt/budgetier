# Budgetier · Signal

A mobile client for [Actual Budget](https://actualbudget.org), for iPhone and Android, in the **Signal** style: dark, number-dense, with the desktop's Budgeted / Spent / Balance columns.

It connects to your own Actual sync server and works offline. Under the hood it runs **Actual's own engine** (loot-core) on the phone, the same code desktop Actual uses, so budget math, rules, schedules, budget automations and reports behave exactly as they do on desktop. Only the screens are new.

```
 Signal UI (React)  ──▶  Actual's data layer (redux, queries, spreadsheet)
                          │
                          ▼
                    loot-core engine in a Web Worker (SQLite/wasm, CRDT sync)
                          │
                          ▼
                   your Actual sync server
```

The phone apps are built with [Capacitor](https://capacitorjs.com). The native projects in `mobile/` are adapted from Actual's own iPhone and Android apps (MIT), so app lock, the share sheet, opening OFX/QIF files and server certificates work the same way. They keep Actual's `actualbudget://` link scheme, because the sync server sends OpenID and bank-link sign-ins back to that address. The app is called Budgetier on the phone (`app.budgetier`).

## Develop

Needs Node 22.18+ and git.

```sh
npm run setup     # fetches Actual at the commit in ACTUAL_COMMIT into vendor/, installs
npm run dev       # http://localhost:5180
npm test          # integration tests (needs a local Actual sync server, see below)
```

### Phone apps

```sh
npm run build:mobile                 # web build for the phones, into app/dist-mobile
cd mobile && npm run sync:android    # or sync:ios; copies it into the native projects
npm run open:android                 # Android Studio (or open:ios for Xcode, after `pod install` in mobile/ios/App)
```

#### Android releases

Every push to `main` builds an Android APK in GitHub Actions (`.github/workflows/android-release.yml`) and publishes it as a release tagged `v0.1.<run>`. To install and update it with Obtainium, add this repository's URL as an app source.

Releases are signed with your own key when these repository secrets are set: `ANDROID_KEYSTORE_BASE64` (the keystore file, base64), `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` and `ANDROID_KEY_PASSWORD`. Without them each build gets a throwaway key, so Android will refuse to update over the previous install.

To make the key and secrets (on a Mac; `keytool` comes with Java):

```sh
keytool -genkeypair -v -keystore budgetier.jks -alias budgetier -keyalg RSA -keysize 2048 -validity 10000
base64 -i budgetier.jks | pbcopy   # on Linux: base64 -w0 budgetier.jks
```

Then in the repository's Settings → Secrets and variables → Actions, add `ANDROID_KEYSTORE_BASE64` (paste), `ANDROID_KEYSTORE_PASSWORD` (the password you chose), `ANDROID_KEY_ALIAS` (`budgetier`) and `ANDROID_KEY_PASSWORD` (the same password; keytool's default keystore type keeps one password for both). Keep `budgetier.jks` and its password somewhere safe and out of the repository: every future update must be signed with it. The first build signed with your key can't update an install made with a throwaway key, so uninstall the old one once.

#### iPhone releases (TestFlight)

Every push to `main` also builds the iPhone app on a Mac runner (`.github/workflows/ios-testflight.yml`) and uploads it to TestFlight as version `0.1.<run>`, build `<run>`. It signs with Xcode's automatic signing and an App Store Connect API key, so no certificates or profiles live in the repository. Until the four secrets below are set, the workflow skips the build and says so in its summary.

One-time setup (needs a paid Apple Developer Program membership):

1. In App Store Connect → Apps, choose + → New App: platform iOS, any name that's free (for example "Budgetier"), bundle ID `app.budgetier` (if it isn't in the list, register it first under Certificates, Identifiers & Profiles → Identifiers), and any SKU.
2. In Users and Access → Integrations → App Store Connect API, generate a team key with the **Admin** role (Xcode's cloud signing needs it to create the distribution certificate). Download the `AuthKey_<id>.p8` file (it can only be downloaded once) and note the Key ID and the Issuer ID shown above the list.
3. Find your Team ID in the developer account under Membership details.
4. Add these repository secrets in Settings → Secrets and variables → Actions:
   - `APPLE_TEAM_ID`: the Team ID
   - `ASC_KEY_ID`: the Key ID
   - `ASC_ISSUER_ID`: the Issuer ID
   - `ASC_KEY_P8_BASE64`: the key file, base64: `base64 -i AuthKey_<id>.p8 | pbcopy`
5. Run the "iOS TestFlight" workflow from the Actions tab (or push to `main`). After Apple finishes processing the build, add yourself as an internal tester in TestFlight and install it with the TestFlight app.

Builds are marked for internal testing only, so they skip Apple's beta review. Keep the `.p8` file safe and out of the repository; you can revoke the key in App Store Connect at any time.

#### Receipts from Gmail (Android)

More → Receipts connects Gmail, read-only, with Google's own sign-in on the phone. The app then reads order confirmations and receipts from any store (and refunds), matches each one to the transaction it paid for by amount, date and payee, and shows it on that transaction: the store, total, order number, Amazon's item category and links to the order and the email. It checks by itself when the app opens, at most every 30 minutes. Receipts it can't match are listed there to link by hand.

The Gmail access token stays on the phone and is never saved. The links are saved in the budget as notes (`receipt:<transaction id>`), so they sync, encrypted when the budget is. Amazon's emails no longer name the items (since July 2026), only a category.

Google only lets an app read Gmail through a sign-in registered to it, so each person registers their own once:

1. Sign releases with your own key (the secrets above), so the app's fingerprint stays the same. Print it with `keytool -list -v -keystore budgetier.jks -alias budgetier` and copy the SHA-1 line.
2. In the Google Cloud console, make a project and enable the Gmail API.
3. Under Google Auth Platform, set up the consent screen as External, add the `gmail.readonly` scope under Data access, and under Audience either add yourself as a test user or publish the app. While it is in testing, Google may ask you to connect again every 7 days; once published, Google shows an "unverified app" warning that you can continue past for your own app.
4. Under Clients, create an OAuth client of type Android with package name `app.budgetier` and the SHA-1 from step 1.
5. Install the release, then More → Receipts → Connect Gmail.

The iPhone app and the web build don't have the Gmail sign-in yet.

`vendor/actual` is a pinned checkout of Actual. This app is linked into it as `packages/signal`, so it is built with Actual's own toolchain and can use its engine and data layer directly. To move to a newer Actual, change `ACTUAL_COMMIT` and run `npm run setup` again.

### Tests

The tests render the Signal UI in jsdom while Actual's real backend runs in the same process (Node + SQLite) and syncs with a real Actual sync server. Some tests also start a second device: a Node process running desktop Actual's engine through Actual's own API (`test/harness/desktop-peer.cjs`), and check that both devices agree on balances and budgets after syncing. Start a sync server locally first:

```sh
cd vendor/actual/packages/sync-server && npx vite build
NODE_ENV=development ACTUAL_DATA_DIR=/tmp/ss ACTUAL_PORT=5006 node build/app.js &  # development: no 500-requests-a-minute limit, which the suite passes
curl -X POST localhost:5006/account/bootstrap -H 'content-type: application/json' -d '{"password":"test-password"}'
npm test
```

## Status

See [PARITY.md](PARITY.md) for which desktop features are done and how each was checked.
