# PhoneDesk for Android

This is the phone half of PhoneDesk. With it, your phone connects to the PhoneDesk PC app over Wi-Fi, and you pair it once by checking that both screens show the same 4-digit number. You don't need Developer options or USB debugging.

**What it does:**
- **Mirror & control:** see and use the phone in a window on the PC. You can type with the PC keyboard and paste from the PC clipboard.
- **Phone sound on PC.**
- **Files both ways:**
  - **To the phone:** drag files onto the phone window on the PC. They're saved in the phone's Download/PhoneDesk folder.
  - **To the PC:** share files from the phone with **Send to PC**. They go to the PC's Downloads\PhoneDesk folder.
- **Phone notifications on the PC.**
- **Phone buttons from the PC:** back, home, recents, volume, play/pause and lock.

Desktop mode, app windows, the phone camera and PC-keyboard-only mode still need USB debugging, because Android only lets the debugging connection do those.

## Get the APK (GitHub builds it for you)

1. Sign in to [github.com](https://github.com) and create a new repository, for example `phonedesk-android`. Public or private both work.
2. On the new repository's page, click **uploading an existing file**.
3. Drag **everything inside this folder** into the page. Include the `.github` folder, which holds the build instructions. Then click **Commit changes**.
4. Open the **Actions** tab. A **Build APK** run starts by itself and takes about 5 minutes.
5. When it shows a green tick, open **Releases** on the right side of the repository page and download **PhoneDesk.apk**.

Every later change you upload builds a new APK in the same way. The app is always signed with the same key, so new versions install over the old one.

If the build shows a red ✕, open the run, click the failed step and copy the error lines.

**Or build it yourself:** open this folder in Android Studio and press **Run** with the phone plugged in.

## Install on the phone

**Easiest:** put `PhoneDesk.apk` in the `phone-app` folder of PhoneDesk on your PC and reopen PhoneDesk. The "Connect your phone" screen then shows a QR code. Scan it with the phone's camera to download and install the app straight from the PC.

Android will ask whether to allow installing apps from your browser or file manager. Allow it for this one install.

## First run on the phone

1. Open **PhoneDesk** on the phone. Your PC appears under **Computers on your Wi-Fi**. Tap it.
2. Check that the 4-digit number matches on both screens, then click **Connect** on the PC.
3. Under **Allow**, turn on what you want:
   - **Control from PC** opens Accessibility settings.
     - Find **PhoneDesk control** under *Downloaded apps* and turn it on.
     - If it's greyed out, Android is blocking it because the app wasn't installed from the Play Store. Go to **Settings › Apps › PhoneDesk › ⋮ (top right) › Allow restricted settings**, then try again.
   - **Sound on PC** asks for the audio permission.
   - **Notifications on PC** opens Notification access.
   - **Stay connected** keeps the connection alive when the screen is off.

**On iQOO and vivo phones, also do this:** go to **Settings › Battery › Background power consumption management › PhoneDesk** and choose **Allow**. Otherwise the phone may close the connection when it locks.

Every time the PC starts showing your screen, Android asks **Start now?**. That's Android's own rule for screen sharing, and no app can skip it.

## How it works

- **Finding the PC:** the phone sends a UDP broadcast on port 47823. The PC answers with its name and port, normally 7777.
- **Connection:** one WebSocket to `ws://<pc>:7777/link`.
  - **First pairing:** the PC shows a 4-digit code and you approve it. The phone then gets a token.
  - **Later:** the token is checked, and the phone connects with no prompt.
- **Screen:** captured with MediaProjection and encoded as H.264 with the phone's hardware encoder, using low-latency mode where available. Frames are dropped, not queued, when Wi-Fi is busy.
- **Sound:** captured with AudioPlaybackCapture as 48 kHz 16-bit stereo PCM, sent in 20 ms chunks.
- **Control:** an AccessibilityService that performs gestures, presses system buttons and types into the focused text field.

The source is in `app/src/main/java/com/thomas/phonedesk/`. The app needs Android 10 or newer.
