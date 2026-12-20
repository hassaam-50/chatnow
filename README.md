# ChatNow

A full-stack, friends-only web messenger with username/password authentication,
friend requests, private conversations, unread counters and a responsive UI.

**Live demo:** [chatnow-in.netlify.app](https://chatnow-in.netlify.app)

**Android app:** [Download ChatNow APK](https://chatnow-in.netlify.app/downloads/ChatNow.apk) (Android 8.0+, v1.1.0).
The signed APK opens the same live site and shares its accounts and messages.
Only the distributable APK is included in the repo; release signing keys remain private.

## Features
- Unique, case-insensitive usernames and password-protected accounts
- Friend requests by exact username, with accept, decline and cancel
- One-to-one messaging restricted to accepted friends by the server
- Message history, unread indicators, conversation search and previews
- Mobile-friendly dark interface
- Android 1.1 supports push alerts via Firebase Cloud Messaging, bound to a valid ChatNow session.

## Stack

| Layer | Technology |
|---|---|
| Frontend | HTML, CSS, JavaScript |
| API | Cloudflare Workers-compatible JavaScript |
| Data | Cloudflare D1 (SQLite) |
| Hosting | Netlify frontend and serverless API relay |
| Local development | Node.js built-in HTTP server and SQLite |

Password hashes use a unique salt and a private server-side pepper. Messages
are restricted by server authorization, but they are not end-to-end encrypted.
There is currently no password recovery or account recovery feature.

## Run locally

Install Node.js 22.13 or newer.

```sh
npm start
```

Open http://localhost:3000 in your browser. The development server creates
a separate local SQLite database and a private local password-hashing secret.
No external database or npm dependencies are required for local development.
The local database and secret are ignored by Git.

Run the isolated API and relay tests:

```sh
npm test
```

## Deployment architecture

The live site uses Netlify to serve the frontend and relay API requests to
a Cloudflare Worker connected to a D1 database. GitHub Pages alone cannot
execute this backend.

To deploy your own instance, create a D1 database, apply the ordered SQL
migrations under `drizzle/`, bind it as `DB`, and set the Worker secret
`AUTH_PEPPER` to a strong randomly generated private value. Run
`npm run build` to produce the Worker module under `dist/server/index.js`.
Deploy that Worker using your hosting provider.

On Netlify, use the included `netlify.toml` with the environment values
`CHATNOW_BACKEND_URL` (your Worker URL) and `CHATNOW_PUBLIC_ORIGIN` (your
Netlify site's origin). Configure them in the hosting dashboard, not in
committed files. The public source package intentionally excludes private
deployment identity, database contents, session tokens and production secrets.

## Android push notifications
Register an Android app with application ID `app.chatnow.mobile` in Firebase, enable FCM HTTP v1,
and configure a dedicated Firebase Cloud Messaging API Admin service account as the server-only
`FCM_SERVICE_ACCOUNT` JSON secret. Apply the additive `0003_push_devices.sql` migration.
The Android client asks for notification permission, associates its device token with the
existing authenticated session, and receives a sender-only notification for each saved message.
Logout and expired sessions prevent further notifications. No service account key or signing
key belongs in the repository, the browser, or the APK. See `android/README.md` for build steps.

## Source layout

- `public/` — frontend
- `worker/index.js` — API and database authorization
- `drizzle/` — database migrations
- `netlify/functions/chat-api.mjs` — Netlify relay
- `scripts/`, `tests/` — build and integration tests
- `local-server.mjs` — optional standalone developer server
