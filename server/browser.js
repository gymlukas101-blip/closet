// 👕 Closet: the browser the posting helper (server/post.mjs) works in. It uses Google Chrome when the computer has
// it; else Playwright's own Chromium, which the Closet downloads by itself, once (about 150 MB, a few minutes), the
// first time posting or a marketplace sign-in needs it. Nobody has to type a command: progress shows on the item and
// in Settings › Marketplaces, and a failed download can be started again there ("Set up the posting browser").
//
// install() → Promise<boolean> (one download at a time); info() → { state: idle|installing|ready|failed, pct, msg }.
import path from "node:path";
import fs from "node:fs";
import { createRequire } from "node:module";
import { spawn } from "node:child_process";

export function createBrowserSetup({ root, spawnImpl = spawn, log = () => {}, onChange = () => {} }) {
  let state = "idle", pct = 0, msg = "", running = null, lastPush = 0;
  const info = () => ({ state, pct, msg });
  const changed = (force = false) => { const t = Date.now(); if (force || t - lastPush > 700) { lastPush = t; onChange(); } };

  function cliPath() {
    try { return path.join(path.dirname(createRequire(path.join(root, "package.json")).resolve("playwright/package.json")), "cli.js"); }
    catch { return null; }
  }

  function install() {
    if (running) return running;
    const cli = cliPath();
    if (!cli || !fs.existsSync(cli)) {
      state = "failed"; msg = "The Closet's files are incomplete. Start it again with start.cmd or start.command, which repairs them.";
      changed(true); return Promise.resolve(false);
    }
    state = "installing"; pct = 0; msg = "Setting up the posting browser (one time, a few minutes)…"; changed(true);
    running = new Promise((done) => {
      let child, tail = "";
      try { child = spawnImpl(process.execPath, [cli, "install", "chromium"], { cwd: root, stdio: ["ignore", "pipe", "pipe"], windowsHide: true }); }
      catch (e) { child = null; tail = e.message; }
      const finish = (ok) => {
        running = null;
        state = ok ? "ready" : "failed"; pct = ok ? 100 : pct;
        msg = ok ? "The posting browser is ready." : "Couldn't download the posting browser. Check the internet connection, then press Set up the posting browser in Settings." + (tail ? ` (${tail.trim().split("\n").pop().slice(0, 120)})` : "");
        log(ok ? "posting browser installed" : "posting browser install failed: " + tail.slice(-200));
        changed(true); done(ok);
      };
      if (!child) return finish(false);
      const read = (d) => {
        const s = String(d); tail = (tail + s).slice(-600);
        const all = [...s.matchAll(/(\d{1,3})%/g)];
        if (all.length) { const n = Math.min(99, Number(all.at(-1)[1])); if (n !== pct) { pct = n; msg = `Setting up the posting browser: ${n}% (one time, a few minutes)…`; changed(); } }
      };
      child.stdout?.on("data", read); child.stderr?.on("data", read);
      child.on("error", (e) => { tail += "\n" + e.message; });
      child.on("close", (code) => finish(code === 0));
    });
    return running;
  }
  return { info, install };
}
