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

`vendor/actual` is a pinned checkout of Actual. This app is linked into it as `packages/signal`, so it is built with Actual's own toolchain and can use its engine and data layer directly. To move to a newer Actual, change `ACTUAL_COMMIT` and run `npm run setup` again.

### Tests

The tests render the Signal UI in jsdom while Actual's real backend runs in the same process (Node + SQLite) and syncs with a real Actual sync server. Some tests also start a second device: a Node process running desktop Actual's engine through Actual's own API (`test/harness/desktop-peer.cjs`), and check that both devices agree on balances and budgets after syncing. Start a sync server locally first:

```sh
cd vendor/actual/packages/sync-server && npx vite build
ACTUAL_DATA_DIR=/tmp/ss ACTUAL_PORT=5006 node build/app.js &
curl -X POST localhost:5006/account/bootstrap -H 'content-type: application/json' -d '{"password":"test-password"}'
npm test
```

## Status

See [PARITY.md](PARITY.md) for which desktop features are done and how each was checked.
