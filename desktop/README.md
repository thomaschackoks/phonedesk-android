# PhoneDesk

Run your Android phone on your Windows PC, and use your phone to control the PC.

The app is one screen of illustrated tiles. Click a tile to start it. Hover over a tile to see its options. A live tile has a coloured outline, and its ■ button stops it. Your phone's controls are in the dock at the bottom. Switch phones from the name at the top left. The sun/moon button switches between light, dark and matching Windows.

| Feature | What it does |
|---|---|
| **Mirror & control** | Phone screen in a window. Use it with mouse and keyboard. Optional sound on PC, phone screen off, recording. |
| **Desktop mode** | A separate DeX-style desktop with resizable app windows, while the phone's own screen stays free. |
| **Apps in windows** | Open any phone app in its own PC window, several at once. |
| **Phone as trackpad** | Your phone becomes a trackpad and keyboard for the PC, with media keys and shortcuts. Works with any phone, iPhone included. |
| **Cast PC to phone** | The PC screen shows on your phone over Wi-Fi, and you can control it by touch. |
| **Phone camera** | The phone's camera shown live in a window. |
| **Phone sound on PC** | The phone's audio plays through the PC's speakers. Turn it off or on at any time with the speaker button in the dock, the mirror window or the Mirror tile. |
| **PC keyboard → phone** | Type on the phone with the PC keyboard, without mirroring. |
| **Files** | Drag files in to send them to the phone's Downloads folder. Drop an `.apk` to install it. |
| **Quick controls** | Back, Home, Recents, volume, play/pause, notifications, screenshot, power. |

## Install (Windows 10/11)

1. Install **Node.js LTS** from https://nodejs.org. You only need to do this once.
2. Unzip this folder anywhere, for example `Documents\PhoneDesk`.
3. Double-click **`Start PhoneDesk.bat`**. The first run installs the app, which takes about a minute.
4. In the app, click **Download scrcpy**. scrcpy is the free mirroring engine and comes with adb.

To make a normal installer (`PhoneDesk Setup.exe`) instead, run `npm install` and then `npm run dist` in this folder. The installer appears in `dist\`.

## Connect with the phone app (easiest)

There are no developer settings, and PhoneDesk on the PC doesn't need to download anything.

1. Put **PhoneDesk.apk** in this folder's `phone-app` folder. You build the APK from the `PhoneDesk-Android` project; its README explains how.
2. Open PhoneDesk. The **Connect your phone** screen shows a QR code. Scan it with the phone's camera to install the app.
3. Open the app on the phone and tap your PC. When both screens show the same 4-digit number, click **Connect** on the PC.

After that, the phone reconnects by itself whenever both are on the same Wi-Fi. With the app you get:
- mirror and control
- phone sound
- files both ways
- notifications
- the phone buttons in the dock
- phone as trackpad and cast PC to phone, which work with any phone

Desktop mode, app windows, the camera and PC keyboard still need USB debugging. Their tiles show that.

If Windows Firewall asks about PhoneDesk, allow it on **Private networks**. The phone can't find the PC without it.

## Connect with USB debugging

**By USB (fastest, lowest lag)**
1. On the phone, go to Settings → About phone and tap **Build number** 7 times.
2. Go to Settings → System → Developer options and turn on **USB debugging**.
3. Plug the phone in and tap **Allow** on the phone.

**Over Wi-Fi with a QR code (easiest, Android 11+).** Click the phone name at the top left, then **Connect over Wi-Fi**. A QR code appears.
1. On the phone, go to Developer options → **Wireless debugging** and turn it on.
2. Tap **Pair device with QR code** and scan the code on the PC.
3. PhoneDesk finds the phone and connects. After this first pairing, it reconnects by itself whenever Wireless debugging is on and you're on the same Wi-Fi.

If Windows Firewall asks about **adb**, allow it on private networks. PhoneDesk needs that to find the phone.

**Other Wi-Fi options** (tabs in the same dialog):
- **Pair with code** (Android 11 or newer): on the phone, open Developer options → Wireless debugging → *Pair device with pairing code*.
- **Switch from USB** (any Android version): plug in once, click the button, then unplug.

## Phone as trackpad / Cast PC to phone

Open **Phone as trackpad** and scan the QR code with any phone on the same Wi-Fi. A web page opens on the phone; there's no app to install. It has three tabs:
- **Trackpad**: one finger moves the pointer and a tap clicks. A two-finger tap right-clicks and a two-finger drag scrolls. To drag something, tap once, then hold and drag.
- **Keyboard**: type into the box and the text appears on the PC. There are also Enter, arrow keys, copy/paste, Alt+Tab, show desktop, lock and media keys.
- **PC screen**: shows the PC screen after you click **Start casting** on the PC. Tap the picture to click there, press and hold to right-click, and use two fingers to scroll.

The first time, Windows Firewall will ask about PhoneDesk. Allow it on **Private networks**, or the phone can't reach the PC.

## Desktop mode tips

- Click **Prepare phone** once, then restart the phone. This turns on Android's hidden desktop settings (freeform windows and force desktop mode).
- How well it works depends on the phone. Samsung phones with One UI 8 / Android 16 get the full DeX-style desktop. Many other Android 10+ phones show a desktop launcher with windows. Some brands ignore these settings, and you get only a plain screen. If so, use **Apps in windows** instead.

## Requirements

- Android 5+ for mirroring. Android 10+ for desktop mode and app windows. Android 11+ for sound. Android 12+ for the camera.
- iPhones can't be mirrored or controlled from Windows; Apple doesn't allow it. An iPhone can still be used as a trackpad and keyboard, and to view the PC screen.

## If something goes wrong

- **Phone not listed.** Use a data cable, not a charge-only one. Accept the **Allow USB debugging** prompt on the phone. Try another USB port.
- **Laggy.** Use USB. In Settings, pick **Fastest** and set resolution to 1024.
- **"Unknown option" error.** Go to Settings → Engine → **Update**.
- **Sound crackles.** Turn off **Lowest latency** in Settings.
- **The phone app doesn't connect while the phone's VPN is on.** In the VPN app, turn on local network (LAN) access, or exclude PhoneDesk with split tunneling. Android's **Block connections without VPN** setting overrides both, so turn that off too if needed. If the VPN app has no such setting, connect the phone with Wireless debugging or a USB cable (see above): the phone app then reaches the PC through that connection, VPN on or not. Viewing the PC's screen on the phone still needs the VPN off.
- **The phone can't open the trackpad link.** The PC and phone must be on the same Wi-Fi, and PhoneDesk must be allowed through the firewall. Guest Wi-Fi networks often block devices from reaching each other.

Built on [scrcpy](https://github.com/Genymobile/scrcpy) (Apache 2.0) and Electron.
