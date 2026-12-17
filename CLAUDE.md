# Notes for working on Budgetier

Budgetier is a mobile client for Actual Budget. The look is called Signal, and
the app lives in Actual's monorepo as `packages/signal` (a link to `app/`).
README.md has the full picture; this is what matters when changing code.

## Ground rules

- **Every push to `main` is a release.** `android-release.yml` publishes
  `v0.1.<run>` (APK, unsigned IPA, server container). Work on a branch: `ci.yml`
  runs the same checks there (type check, lint, unit tests, full tests).
- **Don't edit `vendor/`.** It's Actual at the commit in `ACTUAL_COMMIT`,
  fetched by `npm run setup`. Changes to Actual go in
  `patches/actual/budgetier.patch` (see `patches/actual/README.md`, and keep
  the hunk line counts right if you edit the patch by hand). Fixes to installed
  packages go in `scripts/patch-packages.mjs`.
- The phone runs Actual's own engine, so budget math, rules and templates
  should come from Actual's handlers (`send(...)`, AQL `q(...)`), not be
  rewritten here.

## Commands (from the repo root)

```sh
npm run setup      # fetch Actual, apply patches, install, build Actual's shared packages
npm run dev        # http://localhost:5180
npm run typecheck
npm run lint
npm run test:unit  # *.unit.test.ts, no server needed
npm test           # everything; needs a local sync server (README, "Tests")
npm run check      # typecheck + lint + test
```

## Conventions

- Bulk budget changes go through `changes/ChangesProvider`: preview first
  (`budgetier/preview`), apply exactly what was shown (`budgetier/apply`),
  and record it in Recent changes (`changes/journal.ts`) so it can be undone.
  Actions that can't be previewed run with `budgetier/run`, which records what
  they changed; it only takes the handlers in its `RECORDED` list in the patch.
- A change that can fail shows an error (`ui/errors.ts`, `useShowError`),
  never fails silently.
- Integration tests (`app/test/*.test.tsx`) render the app in jsdom with
  Actual's real engine and a real sync server; they share one app per file.
  Pure logic gets a `*.unit.test.ts`.
- UI text is plain and short, in sentence case, through `t(...)`.

## Moving to a new Actual

1. Put the new commit in `ACTUAL_COMMIT` and run `npm run setup`.
2. If a patch doesn't apply, fix it in `vendor/actual` and write it back as
   `patches/actual/README.md` says.
3. If packages changed: `YARN_ENABLE_IMMUTABLE_INSTALLS=false npm run setup && npm run lock`.
4. Run `npm run check`, and look at `PARITY.md` for what desktop Actual added.
