# Feature parity with desktop Actual

Target: everything desktop Actual (26.12) does, on a phone, in the Signal style.

Legend: `[x]` built and tested · `[~]` built, partly tested or with known gaps · `[ ]` not built yet.
"Tested" means an automated test drives the Signal UI against Actual's real engine and a real sync server (see README), and checks the result against what desktop Actual's engine computes for the same budget.

## Sync, files and sign-in
- [ ] Connect to a self-hosted sync server (URL), sign in with password
- [ ] Sign in with OpenID
- [ ] List budgets on the server and on the device; open, download
- [ ] Create a budget (empty), create a demo budget
- [ ] Close, rename, delete (device / server) a budget
- [ ] End-to-end encryption: unlock with password, enable, change key
- [ ] Sync status, sync now, offline use, reset sync
- [ ] Multi-user servers: budget owner and shared users (read)

## Budget
- [ ] Envelope budget month view: To budget, Budgeted, Spent, Balance per category and group
- [ ] Tracking budget month view (expected vs actual)
- [ ] Switch budget type
- [ ] Edit budgeted amount (keypad, math expressions)
- [ ] Month menu: copy last month, set to zero, set to 3/6/12-month average, apply budget automations, overwrite with automations, end-of-month cleanup
- [ ] Category menu: transfer to another category, cover overspending, carryover (rollover) toggle
- [ ] To budget menu: hold for next month, reset hold, move to a category
- [ ] Category transactions for the month
- [ ] Budget automations (goal templates): show goal status, edit templates, apply
- [ ] Notes on months, groups and categories (markdown)
- [ ] Categories and groups: add, rename, hide, delete (with reassignment), reorder, show hidden

## Accounts and transactions
- [ ] Accounts list: on budget, off budget, closed, balances, net worth
- [ ] Add account (on/off budget, starting balance); rename; notes; close (with balance transfer); reopen; delete; reorder
- [ ] Register: running balance, cleared/uncleared/reconciled, scheduled previews, all / on-budget / off-budget views
- [ ] Add / edit / delete / duplicate a transaction
- [ ] Payee picker (create payee), category picker, transfers between accounts
- [ ] Split transactions
- [ ] Cleared toggle, notes, tags in notes
- [ ] Search and filters
- [ ] Select many: delete, duplicate, set category / payee / account / date / notes, mark cleared, link schedule
- [ ] Reconcile
- [ ] Undo and redo

## Automation
- [ ] Rules: list, create, edit (all condition and action types, splits), stages, run on existing transactions, delete
- [ ] Schedules: list, create, edit (recurrence, amounts, end), post now, skip, complete, delete, upcoming
- [ ] Payees: list, rename, merge, delete, favourite, learn categories, payee rules
- [ ] Tags: list, create, color and description, delete

## Bank sync
- [ ] Providers: GoCardless, SimpleFIN, Enable Banking, Pluggy, Akahu (set up through the server)
- [ ] Link / unlink account, sync now, sync all, per-account sync settings

## Reports
- [ ] Dashboard with widgets; several dashboards
- [ ] Net worth, cash flow, spending, summary, calendar, markdown cards
- [ ] Custom reports (builder, saved reports)
- [ ] Add, remove, reorder widgets

## Import and export
- [ ] Import transactions: QIF, OFX/QFX, CAMT.053, CSV (column mapping)
- [ ] Import a budget: YNAB4, nYNAB, Actual export
- [ ] Export budget (zip), export transactions (CSV)

## Settings
- [ ] Currency, number format, hide decimals, date format, first day of week
- [ ] Privacy mode (hide amounts)
- [ ] Language
- [ ] Upcoming length for schedules
- [ ] Repair tools (fix splits, reset cache)
- [ ] App lock (biometric) on the phone

## Not verifiable in this sandbox
- Real bank connections (needs bank accounts and provider keys).
- Running on a physical iPhone or Android device (no simulator here); the native shells are built and checked for configuration only.
