// 👕 Closet: start it with `npm start` (or start.cmd / start.command) and open http://localhost:5190.
//
// One small Node server, no build step: it serves the site (web/) and the API (server/closet.js, server/settings.js).
// Everything that is yours lives in the Closet's own folder (server/paths.js), never next to the code.
//
// Phone: the server also answers on this computer's Wi-Fi address, so your phone's camera can add clothes. A phone
// gets in only through the phone link in Settings (it holds a secret key; opening it once remembers the phone with a
// cookie). Anything else from the network gets "open the phone link". Set CLOSET_PHONE=off to answer this computer only.
//
//   PORT=5190 (default)   CLOSET_HOME=<folder> (default: server/paths.js)   CLOSET_PHONE=off
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import QRCode from "qrcode";
import { STATE, CONFIG } from "./paths.js";
import { createCloset } from "./closet.js";
import { createSettings } from "./settings.js";
import { createChatGPT } from "./openai.js";
import { createLogos } from "./logos.js";
import { createUpdater, RESTART_CODE } from "./update.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WEB = path.join(ROOT, "web");
const PORT = Number(process.env.PORT) || 5190;
const PHONE = process.env.CLOSET_PHONE !== "off";
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".png": "image/png", ".webmanifest": "application/manifest+json", ".svg": "image/svg+xml" };
const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

fs.mkdirSync(STATE, { recursive: true });
let closet = null;
let chatgpt = null;
const settings = createSettings({ cfgPath: CONFIG, onSaved: (id) => { if (id === "mail") closet?.checkMail(); closet?.push(); }, chatgpt: { start: (...a) => chatgpt.start(...a), signOut: (...a) => chatgpt.signOut(...a), status: () => chatgpt.status(), listModels: () => chatgpt.listModels() } });
chatgpt = createChatGPT({ read: settings.read, update: (fn) => { const r = settings.update(fn); setTimeout(() => closet?.push(), 0); return r; }, log: (m) => console.log("[closet]", m) });
let updater = null;
closet = createCloset({ ROOT, readCfg: settings.read, chatgpt, appInfo: () => updater?.info() || null });
// updates by themselves (server/update.js): checked hourly, put in while nothing is running, then started again
updater = createUpdater({ ROOT, stateDir: STATE, readCfg: settings.read, log: (m) => console.log("[closet]", m), idle: () => closet.idle(),
  restart: () => { closet.push(); setTimeout(() => { closet.stop(); process.exit(RESTART_CODE); }, 400); } });
// the ChatGPT sign-in stays fresh while the Closet runs unused (checked every 6 hours, refreshed once a week)
setTimeout(() => chatgpt.keepAlive(), 60_000).unref();
setInterval(() => chatgpt.keepAlive(), 6 * 3600_000).unref();
const logos = createLogos({ dir: path.join(STATE, "logos") });

// this computer's Wi-Fi / LAN address, for the phone link: virtual adapters (VirtualBox, VMware, Hyper-V, WSL, Docker,
// VPNs) are skipped, and Wi-Fi or Ethernet goes first
const VIRTUAL = /virtual|vbox|vmnet|vmware|hyper-v|vethernet|wsl|docker|veth|br-|tailscale|zerotier|utun|tun|tap|loopback/i;
const REAL = /wi-?fi|wlan|wireless|^en\d|^eth|ethernet/i;
function lanAddresses() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    if (VIRTUAL.test(name)) continue;
    for (const a of list || []) if (a.family === "IPv4" && !a.internal && !/^169\.254\./.test(a.address) && !/^192\.168\.56\./.test(a.address)) out.push({ name, address: a.address });
  }
  out.sort((a, b) => (REAL.test(b.name) ? 1 : 0) - (REAL.test(a.name) ? 1 : 0));
  return out.map((x) => x.address);
}
// the page a phone sees before it has the phone link (or with an old one): plain, in the Closet's look, light or dark
const page = (title, text) => `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><title>Closet</title>
<style>body{margin:0;font:17px/1.4 -apple-system,BlinkMacSystemFont,system-ui,sans-serif;padding:56px 24px;color:#1d1d1f;background:#f5f5f7;-webkit-font-smoothing:antialiased}
.card{max-width:440px;margin:0 auto;background:#fff;border-radius:22px;padding:28px 24px;box-shadow:0 6px 24px rgba(0,0,0,.06)}h1{font-size:28px;letter-spacing:-.02em;margin:8px 0 10px}p{margin:0;color:rgba(60,60,67,.75)}.i{font-size:44px}
@media (prefers-color-scheme:dark){body{background:#000;color:#f5f5f7}.card{background:#1c1c1e;box-shadow:none}p{color:rgba(235,235,245,.65)}}</style>
<div class="card"><div class="i">👕</div><h1>${title}</h1><p>${text}</p></div>`;
const cookieOf = (req, name) => (String(req.headers.cookie || "").split(/;\s*/).find((c) => c.startsWith(name + "=")) || "").slice(name.length + 1);
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };

function serveFile(res, rel) {
  const file = path.resolve(WEB, rel);
  if (!file.startsWith(WEB + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile() || !TYPES[path.extname(file)]) { res.writeHead(404); return res.end("Not found"); }
  res.writeHead(200, { "content-type": TYPES[path.extname(file)], "cache-control": "no-cache", "x-content-type-options": "nosniff" });
  fs.createReadStream(file).pipe(res);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://x");
    const local = LOOPBACK.has(req.socket.remoteAddress);
    if (local) {
      // this computer: only pages served by the Closet itself (blocks DNS rebinding through another site's name)
      const host = String(req.headers.host || "").replace(/:\d+$/, "");
      if (!["localhost", "127.0.0.1", "[::1]"].includes(host)) { res.writeHead(403); return res.end("Open the Closet at http://localhost:" + PORT); }
    } else {
      if (!PHONE) { res.writeHead(403); return res.end("The Closet answers only on its own computer."); }
      // the phone link: /pair?key=<secret> sets a cookie, then the site
      if (url.pathname === "/pair") {
        if (!same(url.searchParams.get("key") || "", settings.phoneKey())) { res.writeHead(403, { "content-type": "text/html; charset=utf-8" }); return res.end(page("This phone link is old", "Open the Closet on your computer, go to Settings › Phone, and scan the new code with this phone.")); }
        res.writeHead(302, { location: "/", "set-cookie": `closet_key=${settings.phoneKey()}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax` });
        return res.end();
      }
      if (!same(cookieOf(req, "closet_key"), settings.phoneKey())) {
        res.writeHead(401, { "content-type": "text/html; charset=utf-8" });
        return res.end(page("Closet", "Open the Closet on your computer, go to Settings › Phone, and scan the code with this phone."));
      }
    }
    const parts = url.pathname.split("/").filter(Boolean);
    if (parts[0] === "api") {
      if (parts[1] === "closet") return closet.handle(req, res, parts);
      if (parts[1] === "settings") return settings.handle(req, res, parts);
      if (parts[1] === "logo") return logos.handle(req, res, parts[2]);
      // Settings › Updates: look for a newer version now (this computer only)
      if (parts[1] === "update" && req.method === "POST") {
        if (!local) { res.writeHead(403, { "content-type": "application/json" }); return res.end('{"ok":false,"error":"Do this on the computer the Closet runs on."}'); }
        if (req.headers.origin && req.headers.origin !== `http://${req.headers.host}` && req.headers.origin !== `https://${req.headers.host}`) { res.writeHead(403, { "content-type": "application/json" }); return res.end('{"ok":false,"error":"only from the Closet site"}'); }
        const r = await Promise.race([updater.check({ force: true }), new Promise((ok) => setTimeout(() => ok(updater.info()), 8000))]);
        closet.push();
        res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" }); return res.end(JSON.stringify({ ok: true, update: r }));
      }
      // a QR code for a link on this site (labels, the phone link): drawn here, so the site needs no extra code
      if (parts[1] === "qr" && req.method === "GET") {
        const u = url.searchParams.get("u") || "";
        if (!/^https?:\/\/[^\s]{1,300}$/.test(u)) { res.writeHead(400); return res.end(); }
        const svg = await QRCode.toString(u, { type: "svg", margin: 0, errorCorrectionLevel: "M" });
        res.writeHead(200, { "content-type": "image/svg+xml", "cache-control": "no-store" }); return res.end(svg);
      }
      // the phone link, shown only on this computer
      if (parts[1] === "phone" && req.method === "GET") {
        res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
        if (!local) return res.end(JSON.stringify({ ok: true, here: "phone" }));
        const ip = lanAddresses()[0];
        // base: the address printed labels point at, so a phone can open them (localhost would mean the phone itself)
        return res.end(JSON.stringify({ ok: true, here: "computer", on: PHONE && !!ip, base: PHONE && ip ? `http://${ip}:${PORT}` : null,
          url: PHONE && ip ? `http://${ip}:${PORT}/pair?key=${settings.phoneKey()}` : null }));
      }
      res.writeHead(404, { "content-type": "application/json" }); return res.end('{"ok":false,"error":"not found"}');
    }
    if (req.method !== "GET" && req.method !== "HEAD") { res.writeHead(405); return res.end(); }
    return serveFile(res, url.pathname === "/" ? "index.html" : decodeURIComponent(url.pathname.slice(1)));
  } catch (e) {
    console.error("[closet] request failed:", e.message);
    if (!res.headersSent) res.writeHead(500); res.end();
  }
});

server.on("error", (e) => {
  if (e.code === "EADDRINUSE") console.error(`Port ${PORT} is busy: the Closet may already be running. Open http://localhost:${PORT}`);
  else console.error(e.message);
  process.exit(1);
});
server.listen(PORT, PHONE ? "0.0.0.0" : "127.0.0.1", () => {
  closet.start(); updater.start();
  console.log(`\n  👕 Closet is running: http://localhost:${PORT}\n  Your data: ${STATE}\n  Phone: ${PHONE ? "Settings › Phone shows the link" : "off"}\n`);
});
const stop = () => { closet.stop(); process.exit(0); };
process.on("SIGINT", stop); process.on("SIGTERM", stop);
