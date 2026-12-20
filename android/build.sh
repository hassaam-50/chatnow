#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
: "${CHATNOW_KEYSTORE:?Set CHATNOW_KEYSTORE to the original ChatNow release PKCS12 signing key.}"
: "${CHATNOW_SIGNING_PASSWORD:?Set CHATNOW_SIGNING_PASSWORD to the signing key password.}"
test -f app/google-services.json || { echo 'Add the Firebase Android SDK configuration to app/google-services.json before building.' >&2; exit 1; }
gradle_cmd="${GRADLE_BIN:-gradle}"
"$gradle_cmd" --no-daemon :app:assembleRelease
mkdir -p build
cp app/build/outputs/apk/release/app-release.apk build/ChatNow.apk
