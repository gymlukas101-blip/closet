// 👕 Closet: brand and marketplace logos for the site (GET /api/logo/<key>, server/main.js).
//
// Brands with a vector logo in web/brands.js (LOGOS) are drawn by the page itself and never reach here. For the rest,
// the brand's own website icon is fetched once from this computer and kept in the Closet's folder (logos/):
//   1. Google's public site-icon service (www.google.com/s2/favicons), which knows most brands' high-resolution icons;
//   2. else the brand site's own /apple-touch-icon.png.
// Only the brand's web address leaves this computer (never your items or anything else). A brand with no usable icon is
// asked again after 3 days; meanwhile the page shows the brand's name in text.
import fs from "node:fs";
import path from "node:path";
import { DOMAINS } from "../web/brands.js";

const RETRY_MS = 3 * 24 * 3600e3;
const MAX_BYTES = 300_000;

// the image's type and width from its first bytes (PNG, ICO, JPEG, GIF, WebP, SVG): small or unknown images are refused
export function sniff(buf) {
  if (buf.length > 24 && buf.readUInt32BE(0) === 0x89504e47) return { type: "image/png", width: buf.readUInt32BE(16) };
  if (buf.length > 10 && buf.readUInt16LE(0) === 0 && buf.readUInt16LE(2) === 1) return { type: "image/x-icon", width: buf[6] || 256 };
  if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8) return { type: "image/jpeg", width: 64 };
  if (buf.length > 10 && buf.toString("ascii", 0, 4) === "GIF8") return { type: "image/gif", width: buf.readUInt16LE(6) };
  if (buf.length > 16 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") return { type: "image/webp", width: 64 };
  return null; // SVG and anything else: not used (an SVG from another site could carry script)
}

export function createLogos({ dir, fetchImpl = (...a) => globalThis.fetch(...a), sources = null, timeoutMs = 8000 }) {
  fs.mkdirSync(dir, { recursive: true });
  const busy = new Map();
  const src = sources || ((domain) => [
    `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=128`,
    `https://${domain}/apple-touch-icon.png`,
  ]);

  async function grab(url) {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const r = await fetchImpl(url, { signal: ctl.signal, headers: { accept: "image/png,image/*;q=0.8" } });
      if (!r.ok) return null;
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length > MAX_BYTES) return null;
      const s = sniff(buf);
      return s && s.width >= 32 ? { buf, type: s.type } : null; // 16 px icons are blurry blobs: the name in text is better
    } catch { return null; }
    finally { clearTimeout(t); }
  }

  // the cached logo for a brand key: { file, type } or null
  async function get(key) {
    const domain = DOMAINS[key];
    if (!domain) return null;
    const file = path.join(dir, key), none = file + ".none";
    for (const ext of [".png", ".ico", ".jpg", ".gif", ".webp"]) if (fs.existsSync(file + ext)) return { file: file + ext, type: TYPE[ext] };
    if (fs.existsSync(none) && Date.now() - fs.statSync(none).mtimeMs < RETRY_MS) return null;
    if (!busy.has(key)) busy.set(key, (async () => {
      try {
        for (const url of src(domain)) {
          const got = await grab(url);
          if (got) {
            const ext = EXT[got.type];
            fs.writeFileSync(file + ext + ".tmp", got.buf); fs.renameSync(file + ext + ".tmp", file + ext);
            fs.rmSync(none, { force: true });
            return { file: file + ext, type: got.type };
          }
        }
        fs.writeFileSync(none, "");
        return null;
      } finally { busy.delete(key); }
    })());
    return busy.get(key);
  }

  async function handle(req, res, key) {
    if (req.method !== "GET" || !/^[a-z0-9]{1,40}$/.test(key || "")) { res.writeHead(404); return res.end(); }
    let got = null;
    try { got = await get(key); } catch {}
    if (!got) { res.writeHead(404, { "cache-control": "max-age=3600" }); return res.end(); }
    res.writeHead(200, { "content-type": got.type, "cache-control": "max-age=604800", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'" });
    fs.createReadStream(got.file).pipe(res);
  }
  return { get, handle };
}
const TYPE = { ".png": "image/png", ".ico": "image/x-icon", ".jpg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp" };
const EXT = Object.fromEntries(Object.entries(TYPE).map(([e, t]) => [t, e]));
