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
// A second opinion for hard photos: every local cut-out is checked (how much of the piece is solid, and how much is
// half see-through). When it looks wrong (a blue jacket on a blue carpet, a cap filling the frame), BiRefNet-lite
// (MIT, about 224 MB, from the rembg project's GitHub release, checked by SHA-256) runs on that photo, and the better
// of the two is kept. If neither is good, the photo stays as taken and says why. BiRefNet needs a lot of memory for a
// moment (about 6 GB), so it runs only on computers with 12 GB or more, one photo at a time, in its own short process
// (server/cutout2.mjs). Tested on 29 real photos (docs/RESEARCH.md): it fixed all 9 the first engine got wrong.
//
// cut(srcJpg, outBase) writes <outBase>-cut.png (transparent) and <outBase>-studio.jpg (on a soft white, for the
// marketplaces, which want JPEG). Returns { ok, engine, msg }.
import { STATE } from "./paths.js";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import os from "node:os";
import { fileURLToPath } from "node:url";
const HERE = path.dirname(fileURLToPath(import.meta.url));

const PKG = "@imgly/background-removal-node@1.4.5";
export const ENGINE_DIR = path.join(STATE, "engine");
const STUDIO_BG = { r: 250, g: 250, b: 250 };
export const SECOND = {
  url: "https://github.com/danielgatis/rembg/releases/download/v0.0.0/BiRefNet-general-bb_swin_v1_tiny-epoch_232.onnx",
  sha256: "5600024376f572a557870a5eb0afb1e5961636bef4e1e22132025467d0f03333",
  file: "birefnet-general-lite.onnx", minMemory: 12e9,
};

// how good a cut-out looks, from its alpha channel: within the piece's box, the share that's solid and the share
// that's half see-through. A good one is mostly solid with a thin soft edge.
export function maskScore(alpha, width, height) {
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (alpha[y * width + x] > 20) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) return { solid: 0, semi: 0, ok: false, failed: true };
  let solid = 0, semi = 0, n = 0;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const a = alpha[y * width + x]; n++; if (a > 200) solid++; else if (a > 20) semi++; }
  solid /= n; semi /= n;
  return { solid, semi, ok: solid >= 0.3 && semi <= 0.06, failed: solid < 0.25 };
}
export const better = (a, b) => (b.solid - 3 * b.semi) > (a.solid - 3 * a.semi);

export function createCutout({ readCfg = () => ({}), fetchImpl = (...a) => globalThis.fetch(...a), engineDir = ENGINE_DIR, log = () => {}, allowInstall = true,
  second = SECOND, memory = os.totalmem(), onSecondReady = () => {} } = {}) {
  let local = null; // { removeBackground, sharp }
  let installing = null; // promise while npm runs
  let state = fs.existsSync(path.join(engineDir, "node_modules", "@imgly", "background-removal-node")) ? "ready" : "missing"; // missing|installing|ready|failed
  let lastErr = "";

  // ------------------------------------------------------------------ the second opinion (BiRefNet-lite)
  const modelPath = second ? path.join(engineDir, "models", second.file) : null;
  const canSecond = () => !!second && memory >= second.minMemory;
  let secondState = modelPath && fs.existsSync(modelPath) ? "ready" : "missing"; // missing|downloading|ready|failed
  let fetching = null, queue = Promise.resolve();
  function fetchSecond() {
    if (!canSecond() || secondState === "ready" || fetching || !allowInstall) return fetching || Promise.resolve(secondState === "ready");
    secondState = "downloading";
    fetching = (async () => {
      const part = modelPath + ".part";
      try {
        fs.mkdirSync(path.dirname(modelPath), { recursive: true });
        const r = await fetchImpl(second.url, { redirect: "follow", signal: AbortSignal.timeout(30 * 60000) });
        if (!r.ok || !r.body) throw new Error(`the download answered ${r.status}`);
        const crypto = await import("node:crypto");
        const hash = crypto.createHash("sha256"), out = fs.createWriteStream(part);
        for await (const chunk of r.body) { hash.update(chunk); if (!out.write(chunk)) await new Promise((ok) => out.once("drain", ok)); }
        await new Promise((ok, bad) => out.end((e) => (e ? bad(e) : ok())));
        if (hash.digest("hex") !== second.sha256) throw new Error("the download didn't match its checksum");
        fs.renameSync(part, modelPath);
        secondState = "ready"; log("second background remover ready"); onSecondReady();
        return true;
      } catch (e) {
        fs.rmSync(part, { force: true });
        secondState = "failed"; log("second background remover: " + (e.message || e)); return false;
      } finally { fetching = null; }
    })();
    return fetching;
  }
  // BiRefNet's cut-out of one photo, one at a time, in its own process (server/cutout2.mjs): the server stays quick,
  // and the memory it takes for a moment (about 6 GB) is all given back when the process ends
  function secondMask(src) {
    const job = queue.then(() => new Promise((ok, bad) => {
      const outPng = src + ".second.png";
      const p = spawn(process.execPath, [path.join(HERE, "cutout2.mjs"), engineDir, modelPath, src, outPng], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
      let out = "", err = "";
      const timer = setTimeout(() => p.kill(), 5 * 60000);
      p.stdout.on("data", (d) => { out += d; }); p.stderr.on("data", (d) => { err = (err + d).slice(-400); });
      p.on("error", (e) => { clearTimeout(timer); bad(e); });
      p.on("close", (code) => {
        clearTimeout(timer);
        let r = null; try { r = JSON.parse(out.trim().split("\n").pop()); } catch {}
        if (code !== 0 || !r || r.error) { fs.rmSync(outPng, { force: true }); return bad(new Error(r?.error || err.trim().split("\n").pop() || "stopped (" + code + ")")); }
        const png = fs.readFileSync(outPng); fs.rmSync(outPng, { force: true });
        ok({ png, score: r });
      });
    }));
    queue = job.catch(() => {});
    return job;
  }
  async function scorePng(png) {
    const sharp = await sharpOnly();
    const { data, info: im } = await sharp(png).ensureAlpha().extractChannel(3).raw().toBuffer({ resolveWithObject: true });
    return maskScore(data, im.width, im.height);
  }

  function info() {
    const pr = !!readCfg().photoroomKey;
    return { engine: pr ? "photoroom" : state === "ready" ? "local" : "none", local: state, photoroom: pr, msg: lastErr, second: canSecond() ? secondState : "off" };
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
        if (code === 0) { prune(engineDir); state = "ready"; log("background removal installed"); fetchSecond(); done(true); }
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

  // the first engine's cut-out of one photo, in its own short process (server/cutout1.mjs), one at a time
  let queue1 = Promise.resolve();
  function firstCut(src) {
    const job = queue1.then(() => new Promise((ok, bad) => {
      const outPng = path.join(os.tmpdir(), `closet-cut-${process.pid}-${Date.now()}.png`);
      const p = spawn(process.execPath, [path.join(HERE, "cutout1.mjs"), engineDir, src, outPng], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
      let out = "", err = "";
      const timer = setTimeout(() => p.kill(), 3 * 60000);
      p.stdout.on("data", (d) => { out += d; }); p.stderr.on("data", (d) => { err = (err + d).slice(-400); });
      p.on("error", (e) => { clearTimeout(timer); bad(e); });
      p.on("close", (code, signal) => {
        clearTimeout(timer);
        let r = null; try { r = JSON.parse(out.trim().split("\n").pop()); } catch {}
        try {
          // stopped from outside (too slow, out of memory): doing the same inside the server would take it down too
          if (signal || code === null) throw Object.assign(new Error("Removing the background took too long on this photo."), { final: true });
          if (code !== 0 || !r?.ok) throw new Error(r?.error || err.trim().split("\n").pop() || "stopped (" + code + ")");
          ok(fs.readFileSync(outPng));
        } catch (e) { bad(e); } finally { fs.rmSync(outPng, { force: true }); }
      });
    }));
    queue1 = job.catch(() => {});
    return job;
  }

  let sharpLib = null;
  async function sharpOnly() { // sharp for the white studio copy, also when Photoroom does the cut (sharp alone: loading the whole engine here holds the server up for seconds)
    if (state !== "ready") return null;
    if (sharpLib) return sharpLib;
    try { const m = await import(pathToFileURL(createRequire(path.join(engineDir, "package.json")).resolve("sharp")).href); return (sharpLib = m.default || m); } catch { return null; }
  }

  async function cut(src, outBase) {
    const cfg = readCfg();
    const cutPath = outBase + "-cut.png", studioPath = outBase + "-studio.jpg";
    let png = null, engine = "none", doubt = false;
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
        try { png = await firstCut(src); }
        catch (e) { // its own process didn't work on this computer: do it here, as before
          if (e.final) throw e;
          log("background remover, in its own process: " + (e.message || e));
          const { removeBackground, publicPath } = await loadLocal();
          const blob = await removeBackground(pathToFileURL(src).href, { publicPath, model: "medium", output: { format: "image/png", quality: 1 } });
          png = Buffer.from(await blob.arrayBuffer());
        }
        engine = "local";
        // the check, and the second opinion when it looks wrong
        const first = await scorePng(png);
        if (!first.ok) {
          // not downloaded yet: this photo uses the first result now, and is cut again once it arrives (doubt)
          if (canSecond() && secondState !== "ready") fetchSecond();
          let best = first, tried = false;
          if (canSecond() && secondState === "ready") {
            try { const two = await secondMask(src); tried = true; if (better(first, two.score)) { png = two.png; best = two.score; engine = "local2"; } }
            catch (e) { log("second background remover: " + (e.message || e)); }
          }
          doubt = !tried && canSecond();
          if (best.failed) {
            lastErr = "";
            return { ok: false, bad: true, engine, doubt, msg: "The background couldn't be removed cleanly, so this photo stays as taken. A photo of the whole piece on a plain background works best." };
          }
        }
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
    return { ok: true, engine, msg: "", doubt };
  }
  // a computer that already had the first engine: get the second one too (in the background)
  if (state === "ready") setTimeout(() => fetchSecond(), 5000).unref?.();

  return { cut, info, install, sharpOnly, fetchSecond };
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
