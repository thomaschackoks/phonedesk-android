# Legacy signing key (public on purpose)

`phonedesk-legacy.keystore` (password `phonedesk`) is the key the first PhoneDesk builds were signed with.
It was committed to this public repository, so **anyone can sign with it. Do not trust it for anything new.**

It is kept only so phones that already have PhoneDesk can update: `android/sign-release.sh` signs each release
with the new key (stored in GitHub secrets) plus a proof that the legacy key handed over to it (Android APK
Signature Scheme v3 key rotation). The legacy key has no rollback right in that proof, so a phone that has
installed a rotated build refuses an APK signed with only the legacy key.
