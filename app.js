"use strict";
// The page that shows the QR code is the "host". Everyone who scans it, or types its code, is a "guest".
// Files travel both ways over WebRTC data channels; no server stores them.
const $ = id => document.getElementById(id);
const CHUNK = 64 * 1024, HIGH = 4 * 1024 * 1024;
const OPTS = window.PEER_OPTS || {};
const PREVIEW = /^(image\/(png|jpeg|gif|webp|avif|bmp)|video\/(mp4|webm|ogg|quicktime))$/;
const APP = window.FileSwapApp;   // only there inside the Android app (see android/)
if (APP) {
  // Closing the app hides the page, and hidden pages get slow timers. Timers in a worker keep their
  // pace, so transfers and PeerJS's keep-alive (which uses these too) do as well.
  const clock = new Worker(URL.createObjectURL(new Blob(["onmessage = e => setTimeout(() => postMessage(e.data[0]), e.data[1])"])));
  const due = new Map();
  let last = 0;
  window.setTimeout = (run, ms = 0, ...args) => { due.set(++last, () => run(...args)); clock.postMessage([last, ms]); return last };
  window.clearTimeout = id => { due.delete(id) };
  clock.onmessage = e => { const run = due.get(e.data); due.delete(e.data); if (run) run() };
}
const say = t => { $("status").textContent = t; if (APP) APP.status(t) };
const store = {
  get: k => { try { return localStorage.getItem(k) } catch { return null } },
  set: (k, v) => { try { localStorage.setItem(k, v) } catch {} }
};
const size = n => n < 1024 ? n + " B" : n < 1048576 ? (n / 1024).toFixed(0) + " KB" : n < 1073741824 ? (n / 1048576).toFixed(1) + " MB" : (n / 1073741824).toFixed(2) + " GB";
// Codes are 8 characters (40 random bits) without the look-alikes I, L, O and U.
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const newCode = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), b => ALPHABET[b % 32]).join("");
const pretty = code => code.slice(0, 4) + "-" + code.slice(4);
// Accepts a code as people type it, or a whole pasted link. Returns null if it is neither.
function parseCode(text) {
  const linked = /#from=(.+)$/.exec(text.trim());
  const code = (linked ? linked[1].replace(/^stp-/, "") : text)
    .toUpperCase().replace(/[\s-]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  return code.length === 8 && [...code].every(ch => ALPHABET.includes(ch)) ? code : null;
}

const links = new Set();   // open connections
const shared = [];         // files picked on this device

function row(name, bytes, way) {
  const el = document.createElement("div"); el.className = "card";
  const title = document.createElement("div"); title.className = "name"; title.textContent = way + " " + name;
  const info = document.createElement("div"); info.className = "mute";
  const bar = document.createElement("progress"); bar.max = 1;
  el.append(title, info, bar); $("list").prepend(el);
  const set = (frac, text) => { bar.value = frac; info.textContent = size(bytes) + " · " + text };
  set(0, "waiting");
  return { el, bar, set };
}

/* ---------- one connection, both directions ---------- */
function link(c) {
  const me = { c, queue: [], busy: false, ack: null, cur: null };
  c.on("open", () => {
    links.add(me);
    shared.forEach(item => enqueue(me, item));
    count();
  });
  c.on("data", d => receive(me, d));
  c.on("close", () => drop(me));
  // A phone that locks or loses signal never says goodbye: give it a few seconds, then drop it.
  c.on("iceStateChanged", s => {
    if (s === "disconnected") setTimeout(() => {
      if (c.peerConnection && c.peerConnection.iceConnectionState === "disconnected") { drop(me); c.close() }
    }, 8000);
  });
  return me;
}

function drop(me) {
  if (!links.delete(me)) return;
  if (me.cur) { me.cur.ui.set(0, "interrupted"); me.cur = null }
  if (me.ack) me.ack(false);
  me.queue.forEach(job => job.ui.set(0, "not sent, disconnected"));
  me.queue = [];
  count();
}

function enqueue(me, item) {
  if (item.done.has(me.c.peer)) return;   // this device already has it (reconnect)
  if (item.note) { item.note.el.remove(); item.note = null }
  me.queue.push({ item, ui: row(item.file.name, item.file.size, "↑") });
  pump(me);
}

async function pump(me) {
  if (me.busy) return;
  me.busy = true;
  while (me.queue.length && links.has(me)) {
    const { item, ui } = me.queue.shift();
    try {
      await send(me, item.file, ui);
      item.done.add(me.c.peer);
    } catch {
      ui.set(0, "failed, disconnected");
    }
  }
  me.busy = false;
}

async function send(me, file, ui) {
  const c = me.c, dc = c.dataChannel;
  const lost = () => { if (!links.has(me)) throw new Error("disconnected") };
  c.send(JSON.stringify({ t: "start", name: file.name, size: file.size, type: file.type }));
  for (let at = 0; at < file.size; at += CHUNK) {
    const part = await file.slice(at, at + CHUNK).arrayBuffer();
    while (dc.bufferedAmount > HIGH) { lost(); await new Promise(r => setTimeout(r, 20)) }
    lost();
    c.send(part);
    ui.set((at + part.byteLength) / file.size, "sending " + Math.floor(100 * (at + part.byteLength) / file.size) + "%");
  }
  const got = new Promise(r => me.ack = r);
  c.send(JSON.stringify({ t: "end" }));
  if (!await got) throw new Error("disconnected");
  me.ack = null;
  ui.set(1, "delivered ✓");
}

function receive(me, d) {
  if (typeof d !== "string") {
    const f = me.cur;
    if (!f) return;
    f.pending.push(d); f.got += d.byteLength;
    if (f.got > f.size) return me.c.close();
    // fold into Blobs so the browser can move big videos out of memory
    if (f.pending.length >= 256) { f.parts.push(new Blob(f.pending)); f.pending = [] }
    f.ui.set(f.got / f.size, "receiving " + Math.floor(100 * f.got / f.size) + "%");
    return;
  }
  let m;
  try { m = JSON.parse(d) } catch { return }
  if (m.t === "start") {
    const name = String(m.name), bytes = Number(m.size) || 0;
    me.cur = { name, size: bytes, type: String(m.type), parts: [], pending: [], got: 0, ui: row(name, bytes, "↓") };
  } else if (m.t === "end" && me.cur) {
    const f = me.cur; me.cur = null;
    if (f.got !== f.size) { f.ui.set(0, "incomplete"); return me.c.close() }
    finish(f);
    me.c.send(JSON.stringify({ t: "got" }));
  } else if (m.t === "got" && me.ack) {
    me.ack(true);
  }
}

function finish(f) {
  // Files come from other people: only plain pictures and videos keep their type.
  const kind = PREVIEW.exec(f.type);
  const blob = new Blob([...f.parts, ...f.pending], { type: kind ? f.type : "application/octet-stream" });
  const url = URL.createObjectURL(blob);
  f.ui.set(1, "received");
  f.ui.bar.remove();
  if (kind) {
    const m = document.createElement(f.type.startsWith("image/") ? "img" : "video");
    m.className = "pre"; m.src = url; m.controls = true; m.alt = f.name;
    f.ui.el.append(m);
  }
  if (APP) return f.ui.el.append(appSave(f.name, blob));
  const a = document.createElement("a");
  a.className = "btn"; a.href = url; a.download = f.name; a.textContent = "Save";
  f.ui.el.append(a);
}

// A WebView cannot download blobs, so the Android app takes the file in pieces.
function appSave(name, blob) {
  const b = document.createElement("button");
  b.textContent = "Save";
  b.onclick = async () => {
    b.disabled = true;
    const id = APP.saveStart(name, blob.type);
    let ok = id >= 0;
    try {
      for (let at = 0; ok && at < blob.size; at += 8 * CHUNK) {
        const url = await new Promise((yes, no) => {
          const r = new FileReader();
          r.onload = () => yes(r.result); r.onerror = () => no(r.error);
          r.readAsDataURL(blob.slice(at, at + 8 * CHUNK));
        });
        ok = APP.saveChunk(id, url.slice(url.indexOf(",") + 1));
        b.textContent = "Saving " + Math.floor(100 * at / blob.size) + "%";
      }
    } catch { ok = false }
    ok = id >= 0 && APP.saveEnd(id, ok);
    b.textContent = ok ? "Saved to Downloads ✓" : "Could not save, try again";
    b.disabled = ok;
  };
  return b;
}

/* ---------- picking files ---------- */
function add(files) {
  for (const f of files) {
    const item = { file: f, done: new Set(), note: null };
    shared.push(item);
    if (links.size) links.forEach(me => enqueue(me, item));
    else { item.note = row(f.name, f.size, "↑"); item.note.set(0, "will send when someone connects") }
  }
}
const zone = $("drop"), pick = $("pick");
zone.onclick = () => pick.click();
zone.onkeydown = e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick.click() } };
pick.onchange = () => { add(pick.files); pick.value = "" };
addEventListener("dragover", e => { e.preventDefault(); zone.classList.add("over") });
addEventListener("dragleave", e => { if (!e.relatedTarget) zone.classList.remove("over") });
addEventListener("drop", e => { e.preventDefault(); zone.classList.remove("over"); add(e.dataTransfer.files) });
addEventListener("paste", e => add(e.clipboardData.files));
addEventListener("beforeunload", e => { if ([...links].some(l => l.busy || l.cur)) e.preventDefault() });

/* ---------- roles ---------- */
const joining = new URLSearchParams(location.hash.slice(1)).get("from");
let count = () => {};
let hosting = null;
joining ? guest(joining) : host();
addEventListener("hashchange", () => location.reload());
addEventListener("pagehide", () => links.forEach(me => me.c.close()));   // tell the other side we left
zone.hidden = false;

function host() {
  $("invite").hidden = false;
  $("join").hidden = false;
  let code = parseCode(store.get("stp-code") || "");
  if (!code) { code = newCode(); store.set("stp-code", code) }
  const id = "stp-" + code;
  const url = location.href.split("#")[0] + "#from=" + id;
  const q = qrcode(0, "M"); q.addData(url); q.make();
  $("qr").src = q.createDataURL(6, 0);
  $("qr").dataset.link = url;
  $("code").textContent = pretty(code);
  const copy = (button, text) => $(button).onclick = () => (APP ? Promise.resolve(APP.copy(text)) : navigator.clipboard.writeText(text)).then(() => $(button).textContent = "Copied ✓");
  copy("copy", url);
  copy("copycode", pretty(code));
  $("reset").onclick = () => { store.set("stp-code", newCode()); location.reload() };

  count = () => {
    $("join").hidden = links.size > 0;   // joining someone else would cut off the people connected here
    say(links.size ? links.size + (links.size === 1 ? " device" : " devices") + " connected ✓" : "Ready. Waiting for someone to scan or type your code…");
  };
  let peer;
  const wake = () => { if (!peer.destroyed && peer.disconnected) peer.reconnect() };
  const start = () => {
    peer = hosting = new Peer(id, OPTS);
    peer.on("open", count);
    peer.on("connection", link);
    peer.on("disconnected", () => setTimeout(wake, 2000));
    peer.on("error", e => {
      say(e.type === "unavailable-id" ? "This page is already open in another tab. Close that one. Retrying…" : "Connection problem: " + e.type + ", retrying…");
      // Failing before the first "open" (say, no signal yet) is final for a Peer, so make a new one.
      setTimeout(() => { if (hosting && hosting === peer && peer.destroyed) start() }, 5000);
    });
  };
  start();
  // Sharing the code means switching apps, which can put the page to sleep on a phone.
  document.addEventListener("visibilitychange", () => { if (!document.hidden) wake() });
}

// Switch to being a guest without reloading, so files already chosen are still sent.
$("join").onsubmit = e => {
  e.preventDefault();
  const code = parseCode($("other").value);
  const own = code && "stp-" + code === hosting.id;
  $("bad").textContent = own ? "That is this page's own code. Type the other person's." : "A code has 8 letters and numbers.";
  $("bad").hidden = !!code && !own;
  if (!code || own) return;
  hosting.destroy(); hosting = null;
  links.forEach(drop);
  history.replaceState(null, "", "#from=stp-" + code);
  guest("stp-" + code);
};

function guest(from) {
  $("invite").hidden = true;
  $("join").hidden = true;
  $("retry").hidden = false;
  $("leave").hidden = false;
  $("leave").onclick = () => { history.replaceState(null, "", location.pathname + location.search); location.reload() };
  let me = null, timer = null;
  const peer = new Peer(OPTS);
  const later = () => { clearTimeout(timer); timer = setTimeout(connect, 3000) };
  count = () => {
    if (links.size) return say(APP ? "Connected ✓" : "Connected ✓ Keep this page open while files transfer.");
    say("Lost connection, retrying…"); later();
  };

  function connect() {
    clearTimeout(timer);
    if (me && links.has(me)) return;
    if (peer.destroyed) return location.reload();
    if (peer.disconnected) { peer.reconnect(); return later() }
    if (!peer.open) return later();
    say("Connecting…");
    if (me) me.c.close();
    const mine = me = link(peer.connect(from, { reliable: true, serialization: "raw" }));
    timer = setTimeout(() => { if (me === mine && !mine.c.open) connect() }, 12000);
  }
  peer.on("open", connect);
  peer.on("error", e => {
    say(e.type === "peer-unavailable" ? "Can't find that page. Check the code and that the other page is open. Retrying…" : "Connection problem: " + e.type + ", retrying…");
    later();
  });
  $("retry").onclick = () => { if (me) { const old = me; me = null; drop(old); old.c.close() } connect() };
  document.addEventListener("visibilitychange", () => { if (!document.hidden) connect() });
}

/* ---------- Android app ---------- */
// Called by the app with a scanned or opened link.
function joinFrom(text) {
  const code = parseCode(text);
  if (!code) return say("That QR code is not from File Swap.");
  if (hosting) { $("other").value = code; $("join").requestSubmit() }
  else location.hash = "#from=stp-" + code;
}
if (APP) {
  document.querySelectorAll(".app").forEach(el => el.hidden = false);
  $("scan").onclick = () => APP.scan();
  $("quit").onclick = () => APP.quit();
}
