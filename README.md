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

## iPhone / iPad home-screen app
The public site is also an installable progressive web app (PWA). Open it in
Safari, use **Add to Home Screen** and **Open as Web App** (when shown),
then launch ChatNow and log in. iOS/iPadOS 16.4+ can receive background Web Push
after the user taps Enable in the installed app. Notifications open ChatNow.
The same accounts, friends, and chats are used on all devices.

The server needs an additive `0004_web_push.sql` migration and an independent
server-only `WEB_PUSH_VAPID` secret containing `privateJwk` (P-256 EC private JWK)
and `publicKey` (base64url encoded, uncompressed 65-byte public key).
Keep the VAPID key stable across deployments; changing it invalidates existing
subscriptions. The public key is served by /api/web-push/key. The worker
validates Apple push endpoints, encrypts every notification (RFC 8291), signs
VAPID authorization (RFC 8292), and only sends to subscriptions attached to
active authenticated sessions. The service worker caches only an offline notice,
never chats or API data. Android continues using Firebase independently.

### Group chats

Create a named group from **New group** by selecting at least two accepted friends. Invitees do not need to be friends with each other. Any current group member can add their own accepted friends, or leave the group. The server atomically enforces a maximum of ten members, including the creator. New members see only messages sent after they join. Group conversations have separate membership, message history and read cursors in D1. Push notifications are delivered to other group members' two most recently registered devices per platform; message contents are not included in notifications.

The group API is shared by the web frontend, Android WebView and installed iPhone web app. The additive `0005_group_chats.sql` migration preserves existing accounts, friendships, direct messages and push registrations.

### Admin workspace

The normal login screen accepts the configured administrator's email address and opens a separate read-only directory of registered accounts and groups. Admin credentials are configured only on the backend: `CHATNOW_ADMIN_USERNAME` (lowercase email address) and `CHATNOW_ADMIN_VERIFIER` (secret `saltHex:pbkdf2Sha256Hex`, 16-byte salt, 100,000 iterations, 32-byte digest). Never include their production values in the repository. Regular accounts cannot obtain administrative sessions. Admin sessions expire after eight hours, and five login attempts are permitted per five minutes. Changing either configured credential invalidates earlier admin sessions. The directory exposes registration dates, usernames, group names, creators and membership counts, but no password data or chat messages.

### Account recovery

For any registered user, an authenticated administrator can choose **Reset password** in the Users directory and re-enter the administrator password. A cryptographically random, single-use recovery code is shown once and expires in 30 minutes; generating another code invalidates the previous unused one. Confirm the account owner's identity outside ChatNow and send the code privately only to that owner. The normal login screen's **Forgot password?** form accepts the username, code, and a new password chosen by the user. The old password and active sessions remain usable until redemption; on successful redemption the new hash replaces the old one, all existing sessions and notification-device registrations are revoked, and the code is atomically consumed. Accounts, messages, friendships, and groups remain intact. Passwords and recovery codes are never stored in plaintext. ChatNow has no email-based identity verification, so verifying the person requesting recovery remains the administrator's responsibility.
