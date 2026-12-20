# Feature parity with desktop Actual

Target: everything desktop Actual (26.12) does, on a phone, in the Signal style.

Legend: `[x]` built and tested · `[~]` built, partly tested or with known gaps · `[ ]` not built yet.

"Tested" means an automated test in `app/test` drives the Signal screens against Actual's real engine and a real Actual sync server. Signal runs desktop Actual's own engine (loot-core), so budget maths, rules and schedules are Actual's code, not a copy. `sync.test.tsx` and `encryption.test.tsx` also start a second device that runs desktop Actual's engine through Actual's Node API, and check that both devices show the same numbers after syncing.

Lines marked "Actual's page" are Actual's own phone screens, shown inside Signal with Signal's colours. Signal opens them; Actual's own tests cover what they do.

## Sync, files and sign-in
- [x] Connect to a self-hosted sync server, sign in with password; a wrong password is refused (`onboarding.test`)
- [~] Sign in with OpenID: offered when the server has it; used on an Android phone against a real server, not covered by an automated test (needs an OpenID provider)
- [x] List budgets on the server and on the device; open, download (`onboarding.test`, `sync.test`)
- [x] Create an empty budget or a demo budget (`onboarding.test`, `app.flow.test`)
- [x] First run: welcome screen with this phone, a server or the demo as equal choices; the first budget is made for you; Get started on the budget adds the first account, gives the money a job and asks for a first spend (`firstRun.test`, `firstRun.newServer.test` with a fresh server)
- [x] Close, duplicate and delete a budget from the file list (`onboarding.test`)
- [x] End-to-end encryption: turn on in settings; desktop Actual then needs the password, and opens it with the password (`encryption.test`)
- [~] Open an encrypted budget on a new phone: Actual's password screen; not tested from Signal
- [x] Sync (on open, on return, after changes and by pulling down); changes made in Signal reach desktop Actual and changes made on desktop reach Signal, with the same balances, budgets and To budget (`sync.test`)
- [~] Offline use, reset sync: handled by Actual's engine; not tested here
- [~] Multi-user servers: user and access pages are Actual's pages; not tested

## Budget
- [x] Envelope month view: To budget, Budgeted, Spent, Balance per category and group (`features.test`, `budget.test`)
- [x] Tracking month view (`budget.test`)
- [x] Switch budget type, both ways (`budget.test`)
- [x] Edit budgeted amount (`features.test`, `budget.test`). Typed digits fill from the cents, as in Actual's own phone app
- [x] Month menu: set to zero, 3-month average (`budget.test`). Copy last month, 6 and 12-month average and budget automations are in the same menu, not each tested
- [x] Move money between categories (`budget.test`)
- [~] Cover overspending, rollover, hold for next month, reset hold: cover goes one category at a time and can take from several, with suggestions and search; cover and rollover tested (`budget.test`), hold not tested
- [x] Category transactions for the month (`features.test`)
- [x] Goals (Actual's goal templates): what a goal still needs shows under the budgeted amount; every category sheet has a goal card, and the first goal saved turns on Actual's goal setting for the budget; a goal editor and a guided setup write `#template` lines to the category's notes and leave other lines alone. Actual's engine works out what each goal asks for, and Budgetier's own fill puts it in, in Actual's priority order, stopping at the monthly goal limit or when To budget runs out (`goals.test`, `goalSheet.test`, `fill.unit.test`, `goalLines.unit.test`). Desktop's own Apply budget template still ignores the limit. Actual's own automations editor is still offered when that feature is on, not tested
- [x] One tap per budget row opens that category's sheet, where budgeting, filling a goal and moving money happen, so nothing moves money in one stray tap (`budget.test`, `goals.test`)
- [~] Notes on months, groups and categories: opens Actual's notes editor; not tested
- [x] Categories: add, hide, show hidden (`budget.test`)
- [~] Rename and delete categories and groups, add a group: Actual's sheets; not tested
- [x] Drag to reorder categories (within and across groups), groups and accounts, from the budget menu and the accounts screen (`reorder.test`)

## Accounts and transactions
- [x] Accounts list: on budget, off budget, closed, net worth (`app.flow.test`, `accounts.test`)
- [x] Add a local account with a starting balance, in Budgetier's own sheet (`accounts.test`, `sync.test`, `firstRun.test`)
- [~] Rename, notes, close (moving the balance), reopen, delete an account: Actual's sheets; close and reopen tested (`accounts.test`), the rest not tested
- [x] Register: running balance, cleared and reconciled, upcoming scheduled transactions, all / on budget / off budget (`features.test`, `accounts.test`, `automation.test`)
- [x] Add, edit, duplicate, delete a transaction (`app.flow.test`, `files.test`, `accounts.test`)
- [x] Category picker and transfers between accounts (`features.test`). The picker suggests where the payee's past transactions went, with search (`categorize.test`)
- [x] Categorize uncategorized transactions one after another from the budget banner, "1 of N need a category" (`categorize.test`)
- [~] Payee picker with a new payee: Actual's picker; tests use existing payees
- [x] Split transactions (`features.test`)
- [x] Cleared switch (`accounts.test`, `categorize.test`), notes, tags in notes
- [x] Search and filters (`features.test`)
- [x] Select many and delete (`accounts.test`). Set category, payee, account, date, notes and cleared use Actual's batch editors, not each tested
- [x] Reconcile, including an adjustment for a difference (`accounts.test`)
- [x] Bills: every schedule once by date (no account and ended ones too), whether its category has the money, late bills on More with a link-skip-add sheet, a bill page, Budgetier's own add and edit form, and Repeat on a charge to make one (`bills.test`, `bills.unit.test`, `features.test`)
- [x] Rules as plain sentences, and an offer to remember a category for a payee after you pick one (`features.test`)
- [x] Undo and redo (`files.test`)
- [x] Pull down on the budget, accounts, account and report screens to sync (`categorize.test`)

## Automation
- [x] Rules fill in a new transaction as it is entered (`automation.test`)
- [x] Rules list and editor: Actual's pages; a payee rule is made and saved (`actual-pages.test`)
- [x] Upcoming schedules show in the register and can be posted from there (`automation.test`). Skip and complete are in the same menu
- [x] Schedules list and editor: Actual's pages; a monthly schedule is made and saved (`actual-pages.test`)
- [~] Payees (rename, merge, delete, payee rules), tags: Actual's pages; the payee list opens (`features.test`)

## Bank sync
- [~] GoCardless, SimpleFIN, Enable Banking, Pluggy, Akahu; link, unlink, sync: Actual's pages and Signal's sync buttons. Not tested: needs real bank accounts and provider keys

## Reports
- [x] The month in four answers, for any month: money kept, what's left for discretionary spending and how fast it's going, different from a usual month, and getting ahead (net worth, age of money) (`features.test`, `monthReport.unit.test`)
- [x] Choose your discretionary categories, the only ones reports look at; bills and savings start switched off, and choices sync with the budget (`features.test`, `monthReport.unit.test`)
- [x] One category's year: twelve months against plan and a usual month, where the money went, and plan a usual month for this month (`features.test`)
- [~] Dashboards and full reports (net worth, cash flow, spending, summary, calendar, custom): Actual's pages; linked, not tested
- [x] Edit dashboards on the phone: add, rename, delete and reorder pages; add, remove and reorder cards. Cards keep their size and are packed left to right, so the desktop grid layout is rearranged (`dashboards.test`)

## Import and export
- [x] Import transactions from QIF and OFX (`files.test`)
- [~] Import from CSV (column mapping) and CAMT.053: same import screen; not tested
- [~] Import a YNAB4, nYNAB or Actual budget: Actual's import screens; not tested
- [x] Back up the budget as a zip, from Settings (`files.test`)
- [x] Export an account's transactions as CSV, as filtered or searched (`files.test`)

## Settings and phone
- [x] Hide amounts, from Settings or the budget menu, for this phone only (`files.test`)
- [x] Number and date format and first day of week, in Budgetier's own Settings screen (`actual-pages.test`); budget type with one confirm (`budget.test`); early features (`features.test`); recalculate, repair transactions and reset sync in About and repair, recalculate tested (`features.test`). Signal's own register shows dates in fixed friendly forms
- [~] Currency (an early feature, shown in Number and date format), sign-in method and API keys (More, Your server): Actual's own controls, not tested. Language is offered only once translations ship with the app; schedule look-ahead is not offered
- [~] iPhone and Android apps (`mobile/`), adapted from Actual's own: app lock with Face ID or fingerprint, share sheet, open OFX/QIF files, server certificates. GitHub Actions builds a signed Android APK and an unsigned iPhone `.ipa` (for SideStore) on every push; the Android app is in use on a phone. Each native feature is not covered by an automated test

## Checks before each release
Every push to `main` runs the type check, the linter (oxlint, `app/.oxlintrc.json`) and every test above against a real Actual sync server before any APK or `.ipa` is built. Package versions are pinned by `actual-workspace.yarn.lock`. Locally: `npm run check`.

## Known issues
- Switching budget type: Actual 26.12's engine starts the switch while a sync is still writing, and one internal step reports an error (`sync/index.ts` calls `setBudgetType` without waiting). The switch still completes; the test setup ignores that one error.
- A tap on a sheet while Actual's previous sheet is still closing (about 0.2 s) is lost, as in Actual's own phone app.
- Budgetier and Actual's own app both claim the `actualbudget://` link, which the sync server uses to return from OpenID and bank sign-ins. With both on one phone, the phone may ask which app to open.

## Not verifiable in this sandbox
- How the screens look: no browser could run here, so there are no screenshots.
- Real bank connections (needs bank accounts and provider keys).
- Running on an iPhone or Android phone (no simulator here); GitHub Actions builds both apps.
- The phone's own file picker: tests hand the file to Actual's import screen directly.

## Beyond desktop Actual

- [x] Receipts from Gmail: reads order confirmations, receipts and refunds from any store, matches them to transactions by amount, date and payee, and shows them on the transaction; link and unlink by hand; links sync to other devices (`receipts.unit.test`, `receipts.test`, `sync.test`). Gmail is answered by a stand-in in tests. The Android sign-in (`GmailAuthPlugin`) is in use on a phone. Reading waits out Gmail's per-minute limit and keeps what it read; a check that stops, including the automatic one, says why on the Receipts screen, with a copyable details log (`receipts.test`). Open order only opens Amazon's own store sites. On the web, the own server container's Gmail helper keeps the sign-in on the server and checks in the background (`helper.test`, `receipts.helper.test`, docs/self-hosting.md). iPhone has no Gmail sign-in yet
- [x] Paper receipts: scan with the camera, read store, day and total on the phone (ML Kit / Vision, `TextReaderPlugin`), check and save; waiting receipts sync as notes and link themselves when the charge posts, allowing for a tip and posting delays; pick among a few, link by hand, unlink, delete; scan straight onto a transaction; tap the photo to see it full screen with pinch and double-tap zoom (`zoom.unit.test`, `receipts.scan.unit.test`, `receipts.scan.test`; the phone's reader is stood in for in tests). Not yet tried with the camera on a real phone
- [x] A receipt icon on transactions that have a linked receipt (`receipts.test`)

