# Changes to Actual

`scripts/setup.sh` applies each patch here to `vendor/actual` after checking
out the pinned commit. Keep them small; they're re-applied on every setup.

- `budgetier.patch`
  - `loot-core/src/server/budgetier/app.ts`: `budgetier/preview` runs one of
    Actual's budget actions with its writes held back and returns exactly
    what it would change; `budgetier/apply` writes chosen cells as one undo
    step; `budgetier/read-cells` reads cells back. `budgetier/run` records
    what an action wrote; Bills runs skip, post and link through it (a bill's
    `schedules_next_date` and a charge's `schedule` and `tombstone`), so each
    is undoable from Recent changes.
  - `loot-core/src/server/sync/index.ts`: `captureMessages`, which holds
    back the messages an action sends.
  - `desktop-client/src/hooks/useTransactionBatchActions.ts`:
    `setTransactionBatchConfirm`, so the app can preview and record a batch
    edit, duplicate or delete before it is sent.

To change a patch: edit the files in `vendor/actual`, then from there run
`git add -N packages/loot-core/src/server/budgetier && git diff -- packages/ > ../../patches/actual/budgetier.patch`.

Fixes to installed packages (not Actual's own code) are in
`scripts/patch-packages.mjs`, which setup runs after install. Today that is
react-aria's drag auto-scroll on desktop Safari.
