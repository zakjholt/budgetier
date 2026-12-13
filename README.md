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

The phone apps are built with [Capacitor](https://capacitorjs.com), the same way Actual's own mobile apps are.

## Develop

Needs Node 22.18+ and git.

```sh
npm run setup     # fetches Actual at the commit in ACTUAL_COMMIT into vendor/, installs
npm run dev       # http://localhost:5180
npm test          # integration tests (needs a local Actual sync server, see below)
```

`vendor/actual` is a pinned checkout of Actual. This app is linked into it as `packages/signal`, so it is built with Actual's own toolchain and can use its engine and data layer directly. To move to a newer Actual, change `ACTUAL_COMMIT` and run `npm run setup` again.

### Tests

The tests render the Signal UI in jsdom while Actual's real backend runs in the same process (Node + SQLite) and syncs with a real Actual sync server. Start one locally first:

```sh
cd vendor/actual/packages/sync-server && npx vite build
ACTUAL_DATA_DIR=/tmp/ss ACTUAL_PORT=5006 node build/app.js &
curl -X POST localhost:5006/account/bootstrap -H 'content-type: application/json' -d '{"password":"test-password"}'
npm test
```

## Status

See [PARITY.md](PARITY.md) for which desktop features are done and how each was checked.
