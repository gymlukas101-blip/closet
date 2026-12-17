// 👕 Closet: the launcher. start.cmd, start.command and `npm start` run this; it runs the Closet (server/main.js)
// and starts it again after an update (server/update.js). If a new version stops within its first half minute, it
// puts the code from before the update back (.update/prev), notes that version as one not to try again, and
// starts the old one. Your data folder is never touched here.
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const UP = path.join(ROOT, ".update"), APPLIED = path.join(UP, "applied.json"), PREV = path.join(UP, "prev");
const RESTART_CODE = 75, SETTLE_MS = Number(process.env.CLOSET_SETTLE_MS) || 30000;
const read = (f, d) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return d; } };
const write = (f, o) => { try { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(o)); } catch {} };
function walk(dir, base = dir, out = []) {
  for (const e of fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : []) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) walk(f, base, out); else if (e.isFile()) out.push(path.relative(base, f));
  }
  return out;
}
// the code from before the update, back where it was (files the update added to server/ and web/ go)
function rollBack(a, markBad = true) {
  if (!fs.existsSync(path.join(PREV, "server", "main.js"))) return false;
  const old = new Set(walk(PREV));
  for (const dir of ["server", "web"]) for (const f of walk(path.join(ROOT, dir))) if (!old.has(path.join(dir, f))) fs.rmSync(path.join(ROOT, dir, f), { force: true });
  for (const f of old) { fs.mkdirSync(path.dirname(path.join(ROOT, f)), { recursive: true }); fs.copyFileSync(path.join(PREV, f), path.join(ROOT, f)); }
  if (markBad) write(path.join(UP, "bad.json"), [...new Set([...read(path.join(UP, "bad.json"), []), a.sha])].slice(-20));
  write(APPLIED, { ...a, fresh: false, swapping: false, rolledBack: true });
  return true;
}

// an update that was cut off half-way (a power cut): put the old code back before starting
{ const a = read(APPLIED, null); if (a?.swapping && rollBack(a, false)) console.error("\n  An update was cut off, so the Closet went back to the version from before it.\n"); }

let child = null, stopping = false;
function start() {
  const began = Date.now();
  child = spawn(process.execPath, [path.join(ROOT, "server", "main.js")], { cwd: ROOT, stdio: "inherit", env: { ...process.env, CLOSET_LAUNCHER: "1" } });
  // an update that has run for half a minute is a good one
  const settle = setTimeout(() => { const a = read(APPLIED, null); if (a?.fresh) write(APPLIED, { ...a, fresh: false }); }, SETTLE_MS);
  child.on("exit", (code) => {
    clearTimeout(settle);
    if (stopping) return process.exit(code ?? 0);
    if (code === RESTART_CODE) return start();
    const a = read(APPLIED, null);
    if (code !== 0 && a?.fresh && Date.now() - began < SETTLE_MS && rollBack(a)) {
      console.error("\n  The update didn't run on this computer, so the Closet went back to the version that works.\n");
      return start();
    }
    process.exit(code ?? 0);
  });
}
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => { stopping = true; try { child?.kill(s); } catch {} });
start();
