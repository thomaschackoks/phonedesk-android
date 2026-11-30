#!/usr/bin/env bash
# Signs the release APK.   usage: sign-release.sh <unsigned.apk> <signed.apk>
#
# With NEW_KEYSTORE_B64 + NEW_KEYSTORE_PASSWORD set (GitHub secrets): signs with the new private key and
# a key-rotation proof from the legacy (public) key, so existing installs update and the legacy key
# can no longer sign updates for phones that took this build.
# Without them: signs with the legacy key only (what older builds did) and warns loudly.
set -euo pipefail
IN="$1"; OUT="$2"
HERE="$(cd "$(dirname "$0")" && pwd)"
BT="${ANDROID_HOME:-}/build-tools/35.0.0"
APKSIGNER="${APKSIGNER:-$BT/apksigner}"
ZIPALIGN="${ZIPALIGN:-$BT/zipalign}"
LEGACY="$HERE/legacy-key/phonedesk-legacy.keystore"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT

"$ZIPALIGN" -f -p 4 "$IN" "$TMP/aligned.apk"

if [ -n "${NEW_KEYSTORE_B64:-}" ] && [ -n "${NEW_KEYSTORE_PASSWORD:-}" ]; then
  printf '%s' "$NEW_KEYSTORE_B64" | base64 -d > "$TMP/new.jks"
  "$APKSIGNER" rotate --out "$TMP/lineage" \
    --old-signer --ks "$LEGACY" --ks-pass pass:phonedesk \
    --new-signer --ks "$TMP/new.jks" --ks-pass env:NEW_KEYSTORE_PASSWORD
  "$APKSIGNER" sign --min-sdk-version 29 --lineage "$TMP/lineage" \
    --ks "$LEGACY" --ks-pass pass:phonedesk \
    --next-signer --ks "$TMP/new.jks" --ks-pass env:NEW_KEYSTORE_PASSWORD \
    --out "$OUT" "$TMP/aligned.apk"
  echo "Signed with the NEW key (rotated from the legacy key)."
else
  echo "::warning::NEW_KEYSTORE_B64 / NEW_KEYSTORE_PASSWORD are not set. Signing with the PUBLIC legacy key; anyone can forge updates until the secrets are added."
  "$APKSIGNER" sign --min-sdk-version 29 --ks "$LEGACY" --ks-pass pass:phonedesk --out "$OUT" "$TMP/aligned.apk"
fi
"$APKSIGNER" verify -v --print-certs "$OUT" | head -12
