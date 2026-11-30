# PhoneDesk

Use your Android phone on your Windows PC: mirror and control it, hear its sound, use its camera, swap files, and see its notifications. It also works the other way: use the phone as a trackpad and keyboard for the PC, or view the PC's screen on the phone.

| Folder | What it is |
|---|---|
| `desktop/` | The Windows app (Electron). Builds `PhoneDesk-Setup-x.y.z.exe`. |
| `android/` | The phone app (Kotlin). Builds `PhoneDesk.apk`. |
| `site/` | The download website, published to GitHub Pages. |

## Download

**Website:** https://thomaschackoks.github.io/phonedesk-android/

Or open **Releases** on the right of this page. Each build has:
- **PhoneDesk-Setup-x64.exe** for Windows 10 and 11, and **PhoneDesk-Setup-arm64.exe** for Windows on Arm (Snapdragon). Run it, and it adds a Start menu and desktop shortcut. It also allows PhoneDesk on private networks in Windows Firewall, so phones can find the PC.
- **PhoneDesk.apk** for Android 10 and newer. It's also built into the Windows app, which shows a QR code so any phone can install it straight from the PC.

## Two ways to connect

| | Phone app (Wi-Fi) | USB debugging |
|---|---|---|
| Setup | Install the app, tap your PC, confirm the 4-digit number | Developer options and USB or wireless debugging |
| Mirror & control, sound, files, camera, PC keyboard → phone | ✅ | ✅ |
| Notifications on PC; trackpad, keyboard and PC screen inside the phone app | ✅ | – |
| Desktop mode, apps in their own windows | – | ✅ |

Desktop mode and app windows need USB debugging, because Android only lets the debugging connection open apps on an extra screen.

## Building

Every push to `main` builds both apps on GitHub Actions and publishes a release (`.github/workflows/build.yml`).

To run the Windows app from source:
```
cd desktop
npm install
npm start
```

**Signing:** releases are signed with a private key kept in GitHub secrets (`NEW_KEYSTORE_B64`, `NEW_KEYSTORE_PASSWORD`), plus a key-rotation proof from the first key so existing installs can still update. The first key is public in `android/legacy-key/` and is only there for that proof (see its README). Until the two secrets are set, the build falls back to the public first key and prints a warning. See `android/sign-release.sh`.
