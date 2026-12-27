// One host and two guests in real browsers: files go both ways, byte for byte.
// Needs: npm install && npx playwright install chromium
const http = require("http"), fs = require("fs"), path = require("path"), assert = require("assert");
const { chromium } = require("playwright");
const { PeerServer } = require("peer");

const root = path.join(__dirname, "..");
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const lib = f => fs.readFileSync(require.resolve(f));

(async () => {
  const web = http.createServer((req, res) => {
    const file = path.join(root, req.url.split("?")[0] === "/" ? "index.html" : path.basename(req.url));
    if (!fs.existsSync(file)) { res.writeHead(404); return res.end() }
    res.writeHead(200, { "content-type": types[path.extname(file)] }); res.end(fs.readFileSync(file));
  }).listen(8765, "127.0.0.1");
  const signal = PeerServer({ host: "127.0.0.1", port: 9765, path: "/" });
  const browser = await chromium.launch({
    executablePath: process.env.CHROME || undefined,
    args: ["--no-sandbox", "--disable-features=WebRtcHideLocalIpsWithMdns"]
  });
  const errors = [];

  async function open(url) {
    const page = await (await browser.newContext({ acceptDownloads: true })).newPage();
    page.on("pageerror", e => errors.push(e.message));
    await page.addInitScript(() => window.PEER_OPTS = { host: "127.0.0.1", port: 9765, path: "/", config: { iceServers: [] } });
    for (const [match, file] of [["**/peerjs.min.js", "peerjs/dist/peerjs.min.js"], ["**/qrcode.js", "qrcode-generator/qrcode.js"]])
      await page.route(match, r => r.fulfill({ body: lib(file), contentType: "text/javascript", headers: { "access-control-allow-origin": "*" } }));
    await page.goto(url);
    return page;
  }
  const file = (name, bytes, mimeType = "application/octet-stream") =>
    ({ name, mimeType, buffer: require("crypto").randomBytes(bytes) });
  async function received(page, f) {
    const card = page.locator(".card", { hasText: "↓ " + f.name });
    await card.getByText("Save").waitFor({ timeout: 30000 });
    assert.strictEqual(await card.count(), 1, f.name + " arrived more than once");
    const [dl] = await Promise.all([page.waitForEvent("download"), card.getByText("Save").click()]);
    assert(f.buffer.equals(fs.readFileSync(await dl.path())), f.name + " differs");
  }

  try {
    const host = await open("http://127.0.0.1:8765/");
    const early = file("queued.bin", 300000);
    await host.setInputFiles("#pick", early);                       // picked before anyone joins
    const url = await host.getAttribute("#qr", "data-link");

    const a = await open(url);
    await received(a, early);
    const big = file("big video.mp4", 20 * 1024 * 1024, "video/mp4");
    await host.setInputFiles("#pick", big);
    await received(a, big);

    const b = await open(url);                                       // late joiner
    await received(b, early);
    await received(b, big);
    await host.getByText("2 devices connected").waitFor();

    const up = [file("from a.jpg", 500000, "image/jpeg"), file("empty.txt", 0, "text/plain")];
    await a.setInputFiles("#pick", up);
    for (const f of up) await received(host, f);
    assert.strictEqual(await b.getByText("from a.jpg").count(), 0, "guest files must stay with the host");

    const evil = file("x.svg", 100, "image/svg+xml");
    await b.setInputFiles("#pick", evil);
    await received(host, evil);
    assert.strictEqual(await host.locator(".card", { hasText: "x.svg" }).locator("img").count(), 0);

    await a.click("#retry");                                         // reconnect must not resend
    await host.getByText("2 devices connected").waitFor();
    await a.waitForTimeout(1500);
    assert.strictEqual(await a.getByText("↓ queued.bin").count(), 1);

    // far away: no QR, just the typed code, with a file chosen before connecting
    const code = await host.textContent("#code");
    assert.match(code, /^[0-9A-Z]{4}-[0-9A-Z]{4}$/);
    const far = await open("http://127.0.0.1:8765/");
    const mine = file("chosen first.bin", 200000);
    await far.setInputFiles("#pick", mine);
    await far.fill("#other", "nope");
    await far.click("#join button");
    await far.locator("#bad").waitFor();
    await far.fill("#other", " " + code.toLowerCase().replace("-", " ") + " ");
    await far.click("#join button");
    await received(host, mine);
    await received(far, early);
    assert(await far.locator("#invite").isHidden());
    await far.close({ runBeforeUnload: false });
    await host.getByText("2 devices connected").waitFor({ timeout: 30000 });

    await b.close({ runBeforeUnload: false });
    await host.getByText("1 device connected").waitFor({ timeout: 30000 });
    assert.deepStrictEqual(errors, []);
    console.log("All transfers passed");
  } catch (e) {
    console.error(e); process.exitCode = 1;
  }
  await browser.close(); web.close(); process.exit();
})();
