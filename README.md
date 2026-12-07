# Budgetier

A friendlier, phone-first web client for [Actual Budget](https://actualbudget.org), built for a household that shares one budget.

- **Jars**: each category is a jar that empties as you spend. Overspent jars show a dashed outline. Tap a jar to see its numbers and purchases, add or take out money, or move money in from another jar (or from money waiting for a jar). Switch to the list view to see the jars as progress bars instead; each device remembers your choice.
- **Manage jars**: add, rename, move, hide and delete jars and groups (deleting moves the jar's purchases and money to a jar you pick), and set targets: the same each month, refill up to an amount, or save a total by a date. Targets are stored as Actual budget templates (`#template 650`, `#template up to 200`, `#template 1200 by 2027-06`) in the jar's note, so they work in Actual too.
- **Agent suggestions**: an agent can read how your money is spent and suggest targets or jar changes. Each suggestion waits, with the agent's reasoning, until someone accepts (optionally changing the amount) or dismisses it.
- **Fill jars**: share out money waiting for a jar, with one tap to cover overspending or top jars up to their usual amount (the average put in over the last 3 months, rounded to the nearest $5).
- **Activity**: recent purchases, with uncategorized ones gathered at the top and one-tap suggestions from past payees. Tap any purchase to refile it.
- **Jar picker**: search jars, see how much is left in each and what will be left after this purchase (with a warning if it would overspend), and a suggested jar with the reason. Saving shows an Undo.
- **Splits**: divide a purchase across jars, with a running "left to assign" total, split evenly, and one tap to fill from a matching receipt's items.
- **Add**: a keypad for logging a purchase in a few seconds.
- **Themes**: *Jars* (calm and natural) or *Chunky* (thick outlines, hard shadows, bright colours). Pick one under Accounts › Look; it's remembered per device. Fonts are bundled with the app, so nothing is loaded from Google.
- **Receipts**: your agent (for example Hermes) sends receipts it finds in your email over MCP. Budgetier links it to the matching purchase, suggests a category per item, and once you confirm, writes a split transaction to Actual. Tax, shipping and tips are shared across items by price, so the split always adds up to the charge.

Your Actual server stays the source of truth. Budgetier connects to it with Actual's own client library (`@actual-app/api`) and syncs changes straight back.

```
 phones & laptops ──HTTPS──▶  budget.example.com  ──▶  Actual server
   (Google sign-in)            Budgetier (one container)
 Hermes agent ──MCP + token──▶  /mcp
```

## Setup

### 1. Google sign-in

Google sign-in is only used to know who you are. It asks for name and email address, and nothing else.

1. In the [Google Cloud console](https://console.cloud.google.com/), create a project (or reuse one).
2. **Google Auth Platform › Branding**: fill in the app name and your email. Under **Authorized domains**, add `example.com`.
3. **Audience**: choose **External**. Either add both of your Google accounts as **test users**, or press **Publish app**. With only name and email requested, Google doesn't need to review the app.
4. **Clients › Create client › Web application**:
   - Authorized JavaScript origin: `https://budget.example.com`
   - Authorized redirect URI: `https://budget.example.com/api/auth/google/callback`
5. Copy the client ID and secret into `.env`.

### 2. Settings

```sh
cp .env.example .env
openssl rand -base64 48   # SESSION_SECRET
openssl rand -hex 32      # MCP_TOKEN
```

Fill in the rest of `.env`. `ALLOWED_EMAILS` is the guest list: only these Google accounts can sign in. Find the budget's **Sync ID** in Actual under *Settings › Show advanced settings*.

### 3. Run it

```sh
cp docker-compose.example.yml docker-compose.yml
docker compose up -d --build
docker compose logs -f budgetier   # wait for "Budget loaded."
```

### 4. Reverse proxy

Point `budget.example.com` at the container's port 3000 with HTTPS. Nothing else is needed. Login cookies are marked secure because `PUBLIC_URL` starts with `https://`.

### 5. Add it to your home screen

Budgetier installs as an app and opens full screen, without the browser's address bar or toolbar.

- **iPhone (Safari):** Share › **Add to Home Screen**.
- **Android (Chrome):** menu › **Install app** (or **Add to Home screen**).

Long-pressing the icon on Android offers shortcuts to *Add a purchase* and *Fill jars*.

### 6. Connect Hermes

Add Budgetier to `~/.hermes/config.yaml`:

```yaml
mcp_servers:
  budgetier:
    url: "https://budget.example.com/mcp"
    headers:
      Authorization: "Bearer ${BUDGETIER_MCP_TOKEN}"
```

and put the token in `~/.hermes/.env`:

```sh
BUDGETIER_MCP_TOKEN=<the MCP_TOKEN from Budgetier's .env>
```

If Hermes runs on the same Docker network, it can use `http://budgetier:3000/mcp` instead.

Then give Hermes recurring jobs, for example:

> Every few hours, check both Gmail inboxes for purchase receipts from the last 3 days. For each one, call `budgetier.list_categories` once, then `budgetier.add_receipt` with the store, order date, total charged, order number, every line item with its price and a suggested category (exact names from list_categories), the inbox it came from as `inbox_owner`, and the email's message ID as `source_ref`. Skip newsletters, shipping notices without prices, and refunds.

> Once a month, call `budgetier.get_jars` and `budgetier.get_spending`, and suggest target changes or new jars where spending has clearly drifted from the plan. Give the numbers behind each suggestion, and check `budgetier.list_suggestions` first so you don't repeat one.

Amazon order emails no longer list items, only the total. Those receipts still match the charge, and you pick one category. Itemized Amazon splits can come later from an Amazon order export.

#### MCP tools

| Tool | What it does |
| --- | --- |
| `list_categories` | The budget's categories, by group, so the agent can suggest exact names. |
| `add_receipt` | Adds one receipt (store, total, date, items with prices and suggested categories). Pass `transaction_id` to link it to a known purchase; otherwise Budgetier looks for one. Resending the same `source_ref` is harmless. |
| `link_receipt` | Links a receipt to a purchase. The purchase must be for the receipt total (or a likely tip), and can't already have a receipt. |
| `list_receipts` | Recent receipts, their status and the purchase each is linked to. |
| `get_jars` | Every jar and group with ids, targets, and this month's put in / spent / left. |
| `get_spending` | Spending per jar per month (default: the last 6 complete months), monthly averages and top payees. |
| `get_transactions` | Purchases and income between two dates, with ids, optionally for one jar or payee, or only those without a jar. |
| `suggest_categories` | Suggests jars for up to 200 purchases at once, with a reason for the batch and optionally for each purchase. They arrive as one card to accept in full or in part. |
| `suggest_target` | Suggests a target for a jar, with a reason. |
| `suggest_new_jar` | Suggests a new jar (in an existing or new group), optionally with a target. |
| `suggest_jar_change` | Suggests renaming, moving, hiding, showing or deleting a jar. |
| `suggest_group_change` | Suggests creating, renaming or deleting a group. |
| `list_suggestions` | The agent's earlier suggestions and what happened to them. |

The agent can add receipts and read spending, but it can't change the budget: receipt splits and every suggestion wait for a person to accept them in the app. "Accept all" never includes deletions.

## How matching works

A receipt matches a charge on an on-budget account that:

- is for exactly the receipt total, or is up to 30% higher with a similar payee name (a tip added after the receipt), and
- posted between 2 days before and 10 days after the order date, and
- isn't already linked to another receipt, and isn't one you said was the wrong purchase.

Each receipt is linked to one purchase, and each purchase has at most one receipt. A single clear match is linked automatically and shows as **Linked, ready to file**; the purchase shows a receipt mark in Activity. Several possible charges, or a tip, show as **Check the match** until you pick one. You can unlink a purchase ("Not this purchase"; it won't be linked again automatically) or link any purchase by hand. Receipts whose charge hasn't posted yet wait and are checked again every 15 minutes.

Applying a receipt sets the category, or creates a split when items go to different categories, and adds a note like `Receipt: Target #9021-4411`. Each split line notes which items it covers.

## Development

```sh
npm install
npm test                                   # unit tests + an end-to-end test against a throwaway local Actual budget
npm run build --workspace web
npm run demo --workspace server            # sample data, no Google or Actual server needed
# open http://localhost:3000/api/auth/demo
```

For live development against your real Actual server, put a filled-in `.env` in the repo root with `PUBLIC_URL=http://localhost:5173`, add `http://localhost:5173/api/auth/google/callback` as a second redirect URI on the Google client, and run `npm run dev` (web on :5173, API on :3000).

Layout: `server/` (Fastify, Actual API, MCP endpoint, SQLite for receipts), `web/` (React + Vite).
