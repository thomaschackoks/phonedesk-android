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
- **PhoneDesk-mac-arm64.dmg** / **PhoneDesk-mac-x64.dmg** for Macs with Apple silicon / Intel.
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

**Before releasing publicly:** the Android signing key is in `android/app/phonedesk.keystore`, with its password in `android/app/build.gradle.kts`. That's convenient for personal use, but anyone with this repository could sign an app that installs as an update to yours. Before sharing the app widely:
1. Create a new key.
2. Store the key and its password as repository secrets.
3. Remove both from the code.
