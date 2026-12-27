# File Swap

Send files both ways between devices by scanning a QR code, or from far away by typing a short code. No app, account or cable.

**Open it:** https://spencerrios64.github.io/file-swap/

## How to use

1. Open the page on your computer. It shows a QR code.
2. Scan it with a phone camera (yours or a friend's).
   **Far away?** Send them the site link and tell them the 8-character code under the
   QR code (by phone or message). They type it in and press **Connect**.
3. Pick, drop or paste files on either side. They show up on the other one. Tap **Save**.

Several devices can use the same code. Files added on the page with the QR code
go to everyone connected, including people who join later. Files sent by a phone
go to the page with the QR code only.

## Privacy

- Files go over an encrypted WebRTC connection and are not stored on a server.
  Some networks force them through a relay, still encrypted.
- The free [PeerJS](https://peerjs.com) service is used to introduce the devices.
- Anyone who has your QR code, typed code or link can connect while your page is open, get the
  files you have added there and send you files. Press **New code** to shut old links out.
- Only save files from people you trust.

## Limits

- Both pages must stay open during a transfer.
- Received files are held by the browser until saved, so very large videos can
  fail on phones with little memory.
- Between different networks, most home connections work directly. Some (often mobile
  data, offices and schools) need a relay. The app relies on PeerJS's free public
  relay, which may be unavailable, and then the two devices cannot connect.

## Run it yourself

The app is three static files (`index.html`, `style.css`, `app.js`). Host them anywhere
with HTTPS, for example GitHub Pages, at no cost.

## Android app

`android/` wraps the same page in an app that stays connected after you close it. The other
device needs no app. It needs Android 10 or later.

- Allow notifications and unrestricted battery use when it asks the first time. Without
  the second, Android cuts the connection when the phone sleeps.
- The phone stays partly awake while the app is connected, which uses battery. Press
  **Disconnect** in the notification, or **Disconnect and quit** in the app, when done.
- Some phone makers close background apps anyway: see [dontkillmyapp.com](https://dontkillmyapp.com).

To build it, open `android/` in Android Studio, or run `gradlew assembleRelease` there with
JDK 17 or later. The APK lands in `android/app/build/outputs/apk/release/`. If you host the
page elsewhere, change `SITE` in `Swap.kt` and the link in `AndroidManifest.xml`.

## Test

    npm install
    npx playwright install chromium
    npm test

## Licence

MIT
