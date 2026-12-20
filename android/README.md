# ChatNow Android 1.1.0 (push notification update)

Application ID: `app.chatnow.mobile`; minimum Android 8.0; same website, accounts, and messages at https://chatnow-in.netlify.app/.

- Android launcher and secure HTTPS-only WebView.
- Firebase Cloud Messaging delivers messages via Android's notification tray, including when the app is backgrounded.
- Android 13+ prompts users to permit notifications. Notification settings can also be changed in Android system settings.
- A notification shows the sender, not private message text. Tapping opens ChatNow.
- Each device's FCM registration is linked to an authenticated existing session on the ChatNow backend. Logout or session expiry stops that session's notifications.
- Devices without supported Google Play services and force-stopped apps may not receive notifications. Internet access is required.
- APK version code 2; sign with the **original** private release key to update installations of version 1.0.0 without uninstalling.

## Build

Use JDK 21, Gradle 8.11.1, Android SDK platform 35 and build tools 35.0.0.
Register package `app.chatnow.mobile` in the Firebase project and put its generated Android client configuration at `app/google-services.json`. This is not an admin credential.
Set `CHATNOW_KEYSTORE` and `CHATNOW_SIGNING_PASSWORD` securely and run `./build.sh` (optionally set GRADLE_BIN to a Gradle executable). Output: `build/ChatNow.apk`.

The server requires migration `0003_push_devices.sql`, FCM HTTP v1 enabled, a dedicated push service account with the Firebase Cloud Messaging API Admin role, and the service-account JSON in the server-only secret `FCM_SERVICE_ACCOUNT`. Never include this server credential or the Android release signing key in public source or the APK.

The version 1.0.0 signing backup remains necessary for future upgrades. Keep it private.
