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

#### iPhone (SideStore)

Each release also has an unsigned iPhone build, `Budgetier-<version>.ipa`. Install it with [SideStore](https://sidestore.io) (or AltStore), which signs it on the phone with your free Apple ID: in SideStore, open My Apps → +, and choose the `.ipa` from the release (download it in Safari first). With a free Apple ID an app stays signed for 7 days, so keep SideStore's background refresh on, or open SideStore and refresh before then. To update, install the newer `.ipa` the same way; your budget stays on the phone.

#### iPhone (TestFlight, needs a paid Apple Developer membership)

`.github/workflows/ios-testflight.yml` archives the app with automatic signing and an App Store Connect API key and uploads it to TestFlight for internal testing. It only runs when started from the Actions tab, and skips unless these secrets are set:

1. In App Store Connect → Apps, choose + → New App: platform iOS, any name that's free (for example "Budgetier"), bundle ID `app.budgetier` (register it first under Certificates, Identifiers & Profiles → Identifiers if it isn't listed), and any SKU.
2. In Users and Access → Integrations → App Store Connect API, generate a team key with the **Admin** role (cloud signing needs it to create the distribution certificate). Download `AuthKey_<id>.p8` (only once) and note the Key ID and Issuer ID.
3. Find your Team ID under Membership details.
4. Add repository secrets `APPLE_TEAM_ID`, `ASC_KEY_ID`, `ASC_ISSUER_ID` and `ASC_KEY_P8_BASE64` (`base64 -i AuthKey_<id>.p8 | pbcopy`).
5. Run "iOS TestFlight" from the Actions tab, then add yourself as an internal tester in TestFlight.

#### Paper receipts (Android and iPhone)

More → Receipts → Scan a receipt opens the camera. The phone reads the store, the day and the total off the photo itself (Google's ML Kit on Android, Apple's Vision on iPhone; nothing is sent anywhere), and you check them before saving. A receipt with a blank tip line is marked "I added a tip after". You can also scan from a transaction, which links the receipt to it straight away.

A saved receipt waits until its charge posts, then links itself: the charge has to come within 2 days before to 10 days after the receipt's day, and be the exact total (or within 1% or 50 cents), or up to about a third more when a tip was added. It links on its own when the bank's payee looks like the store, or when only one charge has the exact total; when a few charges could be it, the Receipts screen asks you to pick one. A receipt with no charge after two weeks (paid cash?) is flagged too.

Waiting receipts are budget notes (`scan:<id>`), so they sync and any device can link them; once linked they're ordinary receipt links. The photo stays on the phone that took it. On the web there's no text reader, so you type the details in.

#### Receipts from Gmail (Android)

More → Receipts connects Gmail, read-only, with Google's own sign-in on the phone. The app then reads order confirmations and receipts from any store (and refunds), matches each one to the transaction it paid for by amount, date and payee, and shows it on that transaction: the store, total, order number, Amazon's item category and links to the order and the email. It checks by itself when the app opens, at most every 30 minutes. Receipts it can't match are listed there to link by hand.

The Gmail access token stays on the phone and is never saved. Each login on the Actual server connects its own Gmail, and on a shared phone each login keeps its own list. The links are saved in the budget as notes (`receipt:<transaction id>`), so they sync, encrypted when the budget is. Amazon's emails no longer name the items (since July 2026), only a category.

Google only lets an app read Gmail through a sign-in registered to it, so each person registers their own once:

1. Sign releases with your own key (the secrets above), so the app's fingerprint stays the same. Print it with `keytool -list -v -keystore budgetier.jks -alias budgetier` and copy the SHA-1 line.
2. In the Google Cloud console, make a project and enable the Gmail API.
3. Under Google Auth Platform, set up the consent screen as External, add the `gmail.readonly` scope under Data access, and under Audience either add yourself as a test user or publish the app. While it is in testing, Google may ask you to connect again every 7 days; once published, Google shows an "unverified app" warning that you can continue past for your own app.
4. Under Clients, create an OAuth client of type Android with package name `app.budgetier` and the SHA-1 from step 1.
5. Install the release, then More → Receipts → Connect Gmail.

The iPhone app doesn't have the Gmail sign-in yet. On the web, run Budgetier on your own server with its Gmail helper: it keeps the Gmail sign-in on your server, encrypted, and checks for receipts in the background. See [docs/self-hosting.md](docs/self-hosting.md).

#### Assistant (OpenRouter)

An Ask button on the budget, accounts, categories, transactions and reports opens a sheet that already knows what that screen shows. It uses your own [OpenRouter](https://openrouter.ai) account: More → Assistant → Sign in with OpenRouter (or use a code, or paste an API key), then pick a model.

- It reads the budget with a few tools (a month's budget, transactions, spending by category, accounts, upcoming bills). Payees, amounts, dates and categories are sent to the model; notes only if you turn that on.
- It can't change anything itself. Its suggestions (categorize, set or move budgeted money, add a rule) wait on a Review screen; you apply the ones you tick, and one Undo puts them all back. There are no delete tools.
- By default it only uses providers that keep no data (OpenRouter's zero data retention) and never ones that train on requests. "See what was sent last time" shows the full request.
- It stops at a monthly spending limit you set (counted on each device) and after a set number of steps per question.
- In the phone apps, sign-in comes back to the app by itself once you type your hosted Budgetier web address under More → Assistant (see [docs/self-hosting.md](docs/self-hosting.md)): OpenRouter only returns to https pages, so it returns to that web app's `/openrouter-return` page, which opens the app. Without it, the phone shows a code to paste.
- The key is kept in the iPhone Keychain or the Android Keystore. On the web it's kept on your Budgetier server when it runs the self-hosted helper (encrypted with `BUDGETIER_SECRET`), otherwise in the browser's storage.

#### Home values (RentCast)

More → Home values keeps an off-budget account at its home's estimated value. Pick the account, enter the address and your share, and Budgetier asks [RentCast](https://www.rentcast.io/api) for an estimate each month (or every 3 months, or only when you tap Check now).

- Each change is one cleared transaction in that account, payee "Home value", for the difference, with the estimate and its range in the note. Nothing else in the account changes.
- A change of more than 10% waits on the home's screen until you use it or keep the balance. On its own, a change under $100 is left out.
- It uses your own RentCast API key (the free plan includes 50 checks a month, then RentCast charges for each). Checks on their own stop at 45 a month, counted across devices. Only the address is sent.
- A home can also be kept by hand: type its value, and More shows a reminder after 3 months.
- The address box suggests US addresses while you type, from [Photon](https://photon.komoot.io), a free OpenStreetMap search. What you type there is sent to Photon.
- What's tracked is saved in the budget as notes, so every device sees it and only one checks each month. The key is kept like the assistant's: Keychain or Android Keystore, your Budgetier server's helper on the web, otherwise the browser's storage.

`vendor/actual` is a pinned checkout of Actual. This app is linked into it as `packages/signal`, so it is built with Actual's own toolchain and can use its engine and data layer directly. To move to a newer Actual, change `ACTUAL_COMMIT` and run `YARN_ENABLE_IMMUTABLE_INSTALLS=false npm run setup`, then `npm run lock`.

Package versions are pinned by `actual-workspace.yarn.lock` (Actual's lockfile plus this app's packages); `npm run setup` installs from it. After changing a dependency, run the same two commands and commit the lockfile.

### Tests

The tests render the Signal UI in jsdom while Actual's real backend runs in the same process (Node + SQLite) and syncs with a real Actual sync server. Some tests also start a second device: a Node process running desktop Actual's engine through Actual's own API (`test/harness/desktop-peer.cjs`), and check that both devices agree on balances and budgets after syncing. Start a sync server locally first:

```sh
cd vendor/actual/packages/sync-server && npx vite build
NODE_ENV=development ACTUAL_DATA_DIR=/tmp/ss ACTUAL_PORT=5006 node build/app.js &  # development: no 500-requests-a-minute limit, which the suite passes
curl -X POST localhost:5006/account/bootstrap -H 'content-type: application/json' -d '{"password":"test-password"}'
npm test
```

`npm run check` runs the type check, the linter (oxlint, configured in `app/.oxlintrc.json`) and the tests. The release workflow runs the same three before it builds anything, so a failing check stops the release.

## Status

See [PARITY.md](PARITY.md) for which desktop features are done and how each was checked.
