// 👕 Closet: background removal for item photos (used by server/closet.js).
//
// Engines, best available first:
//   1. Photoroom API (optional, paid: about $0.02 a photo) when config.json has "photoroomKey" (Settings › Photos).
//   2. IMG.LY's ISNet model running on this computer (free, no key). It is about 130 MB, so it is not in package.json:
//      the first photo installs it once into the private state folder (the engine folder in the Closet's
//      own folder, see server/paths.js), and the files for other systems and GPU add-ons are deleted after (about 190 MB stays).
//      License: AGPL-3.0, fine for your own app; see docs/RESEARCH.md.
//   3. None: the photo is kept as it is, and "Remove background" can be pressed again later.
//
// cut(srcJpg, outBase) writes <outBase>-cut.png (transparent) and <outBase>-studio.jpg (on a soft white, for the
// marketplaces, which want JPEG). Returns { ok, engine, msg }.
import { STATE } from "./paths.js";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const PKG = "@imgly/background-removal-node@1.4.5";
export const ENGINE_DIR = path.join(STATE, "engine");
const STUDIO_BG = { r: 250, g: 250, b: 250 };

export function createCutout({ readCfg = () => ({}), fetchImpl = (...a) => globalThis.fetch(...a), engineDir = ENGINE_DIR, log = () => {}, allowInstall = true } = {}) {
  let local = null; // { removeBackground, sharp }
  let installing = null; // promise while npm runs
  let state = fs.existsSync(path.join(engineDir, "node_modules", "@imgly", "background-removal-node")) ? "ready" : "missing"; // missing|installing|ready|failed
  let lastErr = "";

  function info() {
    const pr = !!readCfg().photoroomKey;
    return { engine: pr ? "photoroom" : state === "ready" ? "local" : "none", local: state, photoroom: pr, msg: lastErr };
  }

  function install() {
    if (installing) return installing;
    if (!allowInstall) return Promise.resolve(false);
    state = "installing"; lastErr = "";
    fs.mkdirSync(engineDir, { recursive: true });
    if (!fs.existsSync(path.join(engineDir, "package.json"))) fs.writeFileSync(path.join(engineDir, "package.json"), JSON.stringify({ name: "closet-engine", private: true }, null, 2));
    installing = new Promise((done) => {
      const win = process.platform === "win32";
      const p = spawn(win ? "npm.cmd" : "npm", ["install", PKG, "--no-audit", "--no-fund", "--omit=dev"], { cwd: engineDir, shell: win, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
      let err = "";
      p.stderr.on("data", (d) => { err = (err + d).slice(-800); });
      p.on("error", (e) => { err = e.message; });
      p.on("close", (code) => {
        installing = null;
        if (code === 0) { prune(engineDir); state = "ready"; log("background removal installed"); done(true); }
        else { state = "failed"; lastErr = "Couldn't install background removal: " + (err.trim().split("\n").pop() || "npm exited " + code); log(lastErr); done(false); }
      });
    });
    return installing;
  }

  async function loadLocal() {
    if (local) return local;
    const req = createRequire(path.join(engineDir, "package.json"));
    const entry = req.resolve("@imgly/background-removal-node");
    const bg = await import(pathToFileURL(entry).href);
    const sharpMod = await import(pathToFileURL(req.resolve("sharp")).href);
    // its model files sit next to its code; by default it looks under the current folder's node_modules
    local = { removeBackground: bg.removeBackground, sharp: sharpMod.default || sharpMod, publicPath: pathToFileURL(path.dirname(entry)).href + "/" };
    return local;
  }

  async function sharpOnly() { // sharp for the white studio copy, also when Photoroom does the cut
    if (state !== "ready") return null;
    try { return (await loadLocal()).sharp; } catch { return null; }
  }

  async function cut(src, outBase) {
    const cfg = readCfg();
    const cutPath = outBase + "-cut.png", studioPath = outBase + "-studio.jpg";
    let png = null, engine = "none";
    try {
      if (cfg.photoroomKey) {
        const fd = new FormData();
        fd.append("image_file", new Blob([fs.readFileSync(src)], { type: "image/jpeg" }), "photo.jpg");
        const r = await fetchImpl("https://sdk.photoroom.com/v1/segment", { method: "POST", headers: { "x-api-key": String(cfg.photoroomKey) }, body: fd, signal: AbortSignal.timeout(60000) });
        if (!r.ok) throw new Error(`Photoroom answered ${r.status}`);
        png = Buffer.from(await r.arrayBuffer()); engine = "photoroom";
      } else {
        if (state !== "ready") {
          const ok = await install();
          if (!ok) return { ok: false, engine: "none", msg: lastErr || "Background removal isn't set up." };
        }
        const { removeBackground, publicPath } = await loadLocal();
        const blob = await removeBackground(pathToFileURL(src).href, { publicPath, model: "medium", output: { format: "image/png", quality: 1 } });
        png = Buffer.from(await blob.arrayBuffer()); engine = "local";
      }
    } catch (e) {
      lastErr = String(e.message || e).slice(0, 200);
      return { ok: false, engine, msg: lastErr };
    }
    fs.writeFileSync(cutPath, png);
    const sharp = await sharpOnly();
    if (sharp) {
      // trim the empty edges, then centre on a soft white square with a little room: how resale photos look
      const trimmed = await sharp(png).trim({ threshold: 1 }).toBuffer({ resolveWithObject: true }).catch(() => null);
      const buf = trimmed ? trimmed.data : png, w = trimmed ? trimmed.info.width : null, h = trimmed ? trimmed.info.height : null;
      const side = Math.round(Math.max(w || 1200, h || 1200) * 1.12);
      await sharp({ create: { width: side, height: side, channels: 3, background: STUDIO_BG } })
        .composite([{ input: buf, gravity: "centre" }]).jpeg({ quality: 88, mozjpeg: true }).toFile(studioPath);
      fs.writeFileSync(cutPath, buf);
    }
    lastErr = "";
    return { ok: true, engine, msg: "" };
  }

  return { cut, info, install, sharpOnly };
}

// keep only this computer's ONNX runtime (the package ships every system's, plus a 460 MB GPU add-on)
export function prune(dir) {
  const base = path.join(dir, "node_modules", "onnxruntime-node", "bin", "napi-v3");
  if (!fs.existsSync(base)) return;
  for (const os of fs.readdirSync(base)) {
    const osDir = path.join(base, os);
    if (os !== process.platform) { fs.rmSync(osDir, { recursive: true, force: true }); continue; }
    for (const arch of fs.readdirSync(osDir)) {
      const archDir = path.join(osDir, arch);
      if (arch !== process.arch) { fs.rmSync(archDir, { recursive: true, force: true }); continue; }
      for (const f of fs.readdirSync(archDir)) if (/providers_(cuda|tensorrt)/.test(f)) fs.rmSync(path.join(archDir, f), { force: true });
    }
  }
}
