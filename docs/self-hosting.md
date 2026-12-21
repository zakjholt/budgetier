# Running Budgetier on your own server

Each release also publishes a container, `ghcr.io/zakjholt/budgetier`. It serves
Budgetier as a web app you can add to your home screen, and it includes a small
Gmail helper:

- Each login on your Actual server connects **its own** Gmail, once. The
  helper keeps Google's long-lived sign-in on your server, encrypted, and only
  ever sends it to Google. One login never sees, reads or disconnects
  another's Gmail.
- It checks Gmail for receipts **in the background** (every 30 minutes by
  default) and keeps the emails it finds, encrypted, so the app can match them
  as soon as you open it. This works on the web and in the phone apps.
- Only someone signed in to **your Actual server** can use it. Every request
  from the app carries its Actual sign-in, and the helper asks your Actual
  server whether it's valid and whose it is.

The budget itself still syncs through your Actual server, exactly as in the
phone apps.

In these steps, `budgetier.example.com` stands for the address you give
Budgetier, and `actual.example.com` for your Actual server.

## 1. Make a web sign-in for Gmail in Google Cloud

Use the same Google Cloud project you made for the Android app. The Gmail API
and the `gmail.readonly` permission are already set up there.

1. Open **APIs & Services → Credentials → Create credentials → OAuth client ID**.
2. Under **Application type**, pick **Web application**. Name it something like
   `Budgetier web`.
3. Under **Authorized JavaScript origins**, add
   `https://budgetier.example.com`.
4. Under **Authorized redirect URIs**, add
   `https://budgetier.example.com/api/gmail/callback`.
5. Click **Create**, then copy the **Client ID** and **Client secret**.

**Staying connected.** While the app's publishing status is **Testing**, Google
ends a Gmail sign-in after 7 days, so you'd connect again every week. To stay
connected, open **Google Auth Platform → Audience** and choose **Publish app**.
For an app only you use, Google doesn't review it. When you connect, you'll see
"Google hasn't verified this app": choose **Advanced**, then **Go to Budgetier**.
An unverified app is limited to 100 users. Whether to publish is your choice.
Testing works too, with the weekly reconnect. While it's in Testing, add every
Google account that will connect (yours, and a partner's) under **Audience →
Test users**, or Google refuses it.

## 2. Make a secret for the encrypted files

```sh
openssl rand -hex 32
```

Keep this value. If it's lost or changed, the helper can't read what it saved,
and you'll need to connect Gmail again.

## 3. Run the container

```yaml
# docker-compose.yml
services:
  budgetier:
    image: ghcr.io/zakjholt/budgetier:latest
    container_name: budgetier
    restart: unless-stopped
    ports:
      - "8080:8080" # or put it on your proxy's network instead
    volumes:
      - ./budgetier-data:/data
    environment:
      PUBLIC_URL: https://budgetier.example.com
      # Your Actual server. A name on the same Docker network works too,
      # e.g. http://actual_server:5006
      ACTUAL_SERVER_URL: https://actual.example.com
      GOOGLE_CLIENT_ID: "<client ID from step 1>"
      GOOGLE_CLIENT_SECRET: "<client secret from step 1>"
      BUDGETIER_SECRET: "<value from step 2>"
      CHECK_MINUTES: "30"
```

The `budgetier-data` folder needs to be writable by the container's user
(uid 1000): `mkdir budgetier-data && sudo chown 1000:1000 budgetier-data`.

**The first pull.** GitHub makes a new container package private. Either make
it public (on GitHub, open your profile, then **Packages → budgetier → Package
settings → Change visibility → Public**), or log in once with a token that can
read packages: `docker login ghcr.io -u zakjholt`.

## 4. Add a route on your reverse proxy

- Send `budgetier.example.com` to the container's port 8080.
- It has to be **HTTPS**, because Google's sign-in and the offline app need it.
- Leave the app's own `Cross-Origin-Opener-Policy` and
  `Cross-Origin-Embedder-Policy` headers alone. Actual's engine won't start
  without them, so don't let the proxy remove or replace them.

## 5. Use it

1. Open `https://budgetier.example.com`, enter your Actual server's
   address, sign in and open your budget.
2. Go to **More → Receipts → Connect Gmail**. Google asks you to pick the
   account and allow read-only access, then sends you back to Budgetier. Each
   person does this signed in with their own Actual login (with OpenID, each
   person's own sign-in); the Gmail belongs to that login.
3. To add it to your home screen: on iPhone, use Safari's **Share → Add to Home
   Screen**. On Android, use Chrome's **Install app**.

**Disconnect Gmail** on the Receipts screen tells Google to end that login's
sign-in, and deletes everything the helper saved for it.

Receipts found in either person's Gmail are linked to transactions in the
budget, and those links sync like the rest of the budget, so everyone who opens
the budget sees a linked receipt on its transaction. The list of receipts that
aren't matched yet, and the emails themselves, stay with the login whose Gmail
they came from.

## Signing in to OpenRouter from the phone apps

OpenRouter only sends a sign-in back to an https page, so the phone apps come
back through this web app. In the phone app, open **More → Assistant**, type
your Budgetier web address (`budgetier.example.com`) and tap **Sign in with
OpenRouter**. After **Authorize**, OpenRouter opens
`https://budgetier.example.com/openrouter-return`, which opens the app and
connects it. If the phone doesn't open the app, that page shows the code to
paste instead. The page keeps nothing; the rest of the sign-in stays on the
phone.

## Updating

Each release publishes `:latest` and a version tag such as `:0.1.32`.
`docker compose pull && docker compose up -d` updates it. Watchtower can do this
for you.

## What it saves

All of this is in the `/data` volume, encrypted with `BUDGETIER_SECRET`:

- `users/<login>/gmail.enc`: for each login that connected Gmail, its Gmail
  address and Google's sign-in. `<login>` is a hash of the Actual login's id.
- `users/<login>/messages.enc`: that login's receipt emails from the last 120
  days, so the app doesn't have to read them from Gmail again.

Versions before logins had their own Gmail kept one `gmail.enc` and
`messages.enc` for the whole server. The first time the right login uses the
app, they move to it: the login whose user name is that Gmail address, or
else the server's owner (or, on a server with only its password, its one
login). Until then, nobody's app uses them.
- `assistant.enc`: the assistant's OpenRouter key, once someone connects it in
  More → Assistant. The browser never gets the key; the app's requests to
  OpenRouter go through the helper. This needs only `BUDGETIER_SECRET` and
  `ACTUAL_SERVER_URL`, not the Google settings.
- `rentcast.enc`: Home values' RentCast key, once someone adds it in
  More → Home values. Like the assistant's key, the browser never gets it; the
  app sends a home's address and the helper asks RentCast for its estimate.

## When something's off

- `docker logs budgetier` shows what the helper did, and why a check stopped.
- The Receipts screen shows when your server last checked and what stopped it.
- **Untested:** signing in to Actual with OpenID from the web app. If your
  OpenID provider won't send you back to `budgetier.example.com`, add
  that address as an allowed return address there.
