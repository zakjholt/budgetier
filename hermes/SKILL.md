---
name: budgetier
description: Use when logging purchase receipts from email, categorizing uncategorized purchases, reviewing household spending, or suggesting budget targets and jar changes via the Budgetier MCP server.
version: 1.0.0
---

# Budgetier

Budgetier is the household's front end for Actual Budget. You can read spending,
add receipts, link receipts to purchases, and propose changes, but **you never
modify the budget directly** — receipts and suggestions wait in the app for a
person to confirm or dismiss.

## Core rules

- **Amounts are in US dollars** (e.g. `42.50`, not cents).
- **Use exact jar names** from `list_categories` (or `category_id` from `get_jars`).
- **Avoid duplicate suggestions:** always call `list_suggestions` before
  proposing new targets or jar/group changes so you don't repeat one that is
  already open or was recently dismissed.
- **Show real numbers in every `reason`:** write plain-English reasoning backed
  by actual figures (e.g. `"spent $612, $640 and $674 over the last three months"`).
- **Keep this skill in sync:** whenever Budgetier adds or changes MCP tools,
  this file is shipped with the app and auto-reloaded on deploy.

## Logging purchase receipts from email

1. Call `list_categories` once to get exact category names.
2. Skip newsletters, shipping updates without prices, and refunds.
3. For each purchase receipt, call `add_receipt` once per order (or once per
   separate charge if a store billed in multiple charges):
   - Pass `merchant` (plain store name, e.g. `"Target"`), `total` (including tax
     and shipping), `order_date` (`YYYY-MM-DD`), and `order_number` if shown.
   - Pass `source_ref` (e.g. the email message ID) so resending is idempotent.
   - Pass `inbox_owner` (the inbox email address) when known.
   - Include `items` with pre-tax line `price` (unit price x quantity) and a
     suggested `category` from `list_categories`. Omit `items` if the email only
     shows an order total (e.g. Amazon).
   - If you already know the matching purchase from `get_transactions`, pass
     `transaction_id` directly.
4. If a receipt shows up as `unmatched` or `review` in `list_receipts` and you
   can identify the matching charge via `get_transactions`, call `link_receipt`
   with `receipt_id` and `transaction_id` (the charge must match the receipt
   total, or be up to 30% higher for a tip).

## Filing uncategorized purchases

1. Call `get_transactions` with `from`, `to`, and `uncategorized_only: true`.
2. Call `list_categories` or `get_jars` for valid jar names/IDs.
3. Use `get_transactions` (filtered by `payee_contains`) or `get_spending` to
   check how past purchases from the same payee were filed when unsure.
4. Call `suggest_categories` with up to 200 items (`transaction_id`,
   `category_name` or `category_id`, plus an item-level `reason` when it differs
   from the batch `reason`).

## Retracting stale suggestions

`list_suggestions` returns each suggestion's `suggestion_id`, plus
`transaction_id` and `category_id` where they apply, so you can match open
suggestions to `get_transactions` rows without comparing payee text. When one of
your open suggestions has become wrong, call `dismiss_suggestions` with its
`ids` (up to 200). Dismissing writes nothing to the budget; it only stops the
suggestion waiting for a decision. Ids that are already decided are reported
per id and don't stop the rest.

## Budget & spending reviews

1. Call `get_jars` (current month) and `get_spending` (default: last 6 complete
   months; omit an in-progress month from averages).
2. Call `list_suggestions` first so you don't repeat open or recently dismissed
   proposals.
3. Propose concrete, evidence-backed changes:
   - `suggest_target`: `monthly` (put in each month), `upto` (refill up to),
     `by` (save total by `by_month` `YYYY-MM`), or `none` (remove target).
   - `suggest_new_jar`: in an existing `group_id` or `new_group_name`,
     optionally with a `target`.
   - `suggest_jar_change`: `rename`, `move`, `hide`, `show`, or `delete`
     (`delete` requires `move_to_category_id` for existing purchases/balance).
   - `suggest_group_change`: `create`, `rename`, or `delete` (deleting a
     non-empty group requires `move_to_category_id` outside that group).
