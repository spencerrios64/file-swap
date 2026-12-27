# Send to Phone

Move files between devices by scanning a QR code. No app, account or cable.

**Open it:** https://spencerrios64.github.io/send-to-phone/

## How to use

1. Open the page on your computer. It shows a QR code.
2. Scan it with a phone camera (yours or a friend's).
3. Pick, drop or paste files on either side. They show up on the other one. Tap **Save**.

Several devices can scan the same code. Files added on the page with the QR code
go to everyone connected, including people who join later. Files sent by a phone
go to the page with the QR code only.

## Privacy

- Files go over an encrypted WebRTC connection and are not stored on a server.
  Some networks force them through a relay, still encrypted.
- The free [PeerJS](https://peerjs.com) service is used to introduce the devices.
- Anyone who has your code or link can connect while your page is open, get the
  files you have added there and send you files. Press **New code** to shut old links out.
- Only save files from people you trust.

## Limits

- Both pages must stay open during a transfer.
- Received files are held by the browser until saved, so very large videos can
  fail on phones with little memory.

## Run it yourself

The app is three static files (`index.html`, `style.css`, `app.js`). Host them anywhere
with HTTPS, for example GitHub Pages, at no cost.

## Test

    npm install
    npx playwright install chromium
    npm test

## Licence

MIT
