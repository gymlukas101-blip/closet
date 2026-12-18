// 👕 Closet: updates by themselves. Nothing to press, nothing to install.
//
// Every 20 minutes the Closet asks GitHub which version is newest (one small request). The page shows a pop-up
// when a newer one is out, with Update now (on the Closet's computer). When there is a newer one it:
//   1. downloads it next to the code (.update/next) and checks it: every file parses, and the new version starts
//      and answers on a spare port with an empty data folder;
//   2. saves a copy of your data file and your keys (backups/ in your data folder);
//   3. waits until nothing is running (no post, no background removal, no sign-in window);
//   4. swaps the code, keeps the old code in .update/prev, and restarts (server/launch.js starts it again).
// If the new version stops within its first half minute, the launcher puts the old code back and that version is
// never tried again. Your data lives in its own folder (server/paths.js), which an update never writes to.
//
// A developer's copy (a git checkout) updates with `git pull --ff-only` instead, and only while it has no changes
// of its own. A file you changed by hand in a downloaded copy is saved to .update/yours/ before it's replaced.
//
//   CLOSET_REPO=owner/name   CLOSET_UPDATE_API=https://api.github.com   CLOSET_NO_UPDATE=1 (never update)
//   config.json "updateToken": a read-only GitHub token, only needed while the repository is private
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";

export const RESTART_CODE = 75; // main.js exits with this; launch.js starts it again
const CODE_DIRS = ["server", "web", "tests", "docs", ".github"]; // replaced whole: a file the new version dropped goes
const SKIP = new Set(["node_modules", ".git", ".update"]);
const sha256 = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const run = (cmd, args, opts = {}) => new Promise((done) => {
  let out = "";
  const win = process.platform === "win32" && /^(npm|npx)$/.test(cmd);
  const p = spawn(win ? cmd + ".cmd" : cmd, args, { windowsHide: true, shell: win, stdio: ["ignore", "pipe", "pipe"], ...opts });
  p.stdout.on("data", (d) => { out = (out + d).slice(-4000); }); p.stderr.on("data", (d) => { out = (out + d).slice(-4000); });
  p.on("error", (e) => done({ code: -1, out: String(e.message) }));
  p.on("close", (code) => done({ code, out }));
});
function walk(dir, base = dir, out = []) {
  for (const e of fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : []) {
    if (base === dir && SKIP.has(e.name)) continue;
    const f = path.join(dir, e.name);
    if (e.isDirectory()) walk(f, base, out); else if (e.isFile()) out.push(path.relative(base, f).split(path.sep).join("/"));
  }
  return out;
}
const freePort = () => new Promise((ok, bad) => { const s = net.createServer(); s.on("error", bad); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });

// a copy of the data file and the keys, kept in <data folder>/backups (the newest `keep` of each kind)
export function backupData(stateDir, tag, keep = 10) {
  const dir = path.join(stateDir, "backups");
  const made = [];
  try {
    fs.mkdirSync(dir, { recursive: true });
    for (const name of ["closet.json", "config.json"]) {
      const src = path.join(stateDir, name); if (!fs.existsSync(src)) continue;
      const stem = name.replace(/\.json$/, ""), dst = path.join(dir, `${stem}-${tag}.json`);
      fs.copyFileSync(src, dst); if (name === "config.json") try { fs.chmodSync(dst, 0o600); } catch {}
      made.push(dst);
      const kind = tag.replace(/[-\d]+.*$/, ""); // "daily" or "update"
      const old = fs.readdirSync(dir).filter((f) => f.startsWith(`${stem}-${kind}`)).sort().reverse().slice(keep);
      for (const f of old) fs.rmSync(path.join(dir, f), { force: true });
    }
  } catch {}
  return made;
}

export function createUpdater({ ROOT, stateDir, repo = process.env.CLOSET_REPO || "gymlukas101-blip/closet", branch = "main",
  api = process.env.CLOSET_UPDATE_API || "https://api.github.com", readCfg = () => ({}), fetchImpl = (...a) => globalThis.fetch(...a),
  log = () => {}, onState = () => {}, idle = () => true, restart = () => {}, canRestart = !!process.env.CLOSET_LAUNCHER, enabled = process.env.CLOSET_NO_UPDATE !== "1",
  now = () => new Date(), smokeMs = 25000, idleWaitMs = 60000, everyMs = 20 * 60_000, firstMs = 20000 } = {}) {
  const UP = path.join(ROOT, ".update"), NEXT = path.join(UP, "next"), PREV = path.join(UP, "prev"), FILE = path.join(stateDir, "update.json");
  const isGit = fs.existsSync(path.join(ROOT, ".git")), boot = Date.now().toString(36);
  // a data folder kept inside the code folder is never part of the code: not saved as "the old code", not put back
  const dataRel = path.relative(ROOT, stateDir).split(path.sep).join("/"), isData = (f) => !!dataRel && !dataRel.startsWith("..") && !path.isAbsolute(dataRel) && (f === dataRel || f.startsWith(dataRel + "/"));
  let mem = {}; try { mem = JSON.parse(fs.readFileSync(FILE, "utf8")); } catch {}
  let state = "idle", msg = "", working = null, timer = null, first = null, waiting = null;
  const keep = (o) => { Object.assign(mem, o); try { fs.mkdirSync(stateDir, { recursive: true }); fs.writeFileSync(FILE, JSON.stringify(mem, null, 1)); } catch {} };
  const bad = () => { try { return JSON.parse(fs.readFileSync(path.join(UP, "bad.json"), "utf8")); } catch { return []; } };
  const git = (...a) => run("git", a, { cwd: ROOT });
  // the launcher wrote what it did with the last update: it worked, or it put the old code back
  try {
    const a = JSON.parse(fs.readFileSync(path.join(UP, "applied.json"), "utf8"));
    if (a.rolledBack && mem.sha === a.sha) keep({ sha: a.from || "", files: mem.prevFiles || {}, last: { state: "rolled-back", sha: a.sha, at: a.at } });
  } catch {}

  async function current() {
    if (isGit) { const r = await git("rev-parse", "HEAD"); return r.code === 0 ? r.out.trim() : ""; }
    return mem.sha || "";
  }
  async function latest() {
    if (isGit) { // a cloned copy asks its own home, with the sign-in git already has (so a private home needs no token)
      const r = await run("git", ["ls-remote", "origin", "refs/heads/" + branch], { cwd: ROOT, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
      const sha = r.code === 0 ? (r.out.match(/^([0-9a-f]{40})\s+refs\/heads\//m) || [])[1] : "";
      if (sha) return sha;
    }
    const token = readCfg().updateToken;
    const r = await fetchImpl(`${api}/repos/${repo}/commits/${branch}`, { headers: { accept: "application/vnd.github.sha", "user-agent": "closet-updater", ...(token ? { authorization: `Bearer ${token}` } : {}) }, signal: AbortSignal.timeout(20000) });
    if (r.status === 401 || r.status === 403 || r.status === 404) throw Object.assign(new Error("The Closet's home on GitHub can't be read from here, so updates are off."), { quiet: true });
    if (!r.ok) throw new Error(`GitHub answered ${r.status}`);
    const sha = (await r.text()).trim();
    if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error("GitHub's answer wasn't a version");
    return sha;
  }
  async function download(sha) {
    const token = readCfg().updateToken;
    const r = await fetchImpl(`${api}/repos/${repo}/tarball/${sha}`, { redirect: "follow", headers: { "user-agent": "closet-updater", ...(token ? { authorization: `Bearer ${token}` } : {}) }, signal: AbortSignal.timeout(10 * 60000) });
    if (!r.ok || !r.body) throw new Error(`the download answered ${r.status}`);
    fs.rmSync(NEXT, { recursive: true, force: true }); fs.mkdirSync(NEXT, { recursive: true });
    const tgz = path.join(UP, "next.tgz"), out = fs.createWriteStream(tgz);
    for await (const chunk of r.body) if (!out.write(chunk)) await new Promise((ok) => out.once("drain", ok));
    await new Promise((ok, no) => out.end((e) => (e ? no(e) : ok())));
    const x = await run("tar", ["-xzf", tgz, "-C", NEXT, "--strip-components=1"]);
    fs.rmSync(tgz, { force: true });
    if (x.code !== 0) throw new Error("the download couldn't be unpacked");
  }
  // the new version, before it replaces anything: all there, every file parses, and it starts and answers
  async function verify() {
    for (const f of ["server/main.js", "server/launch.js", "web/index.html", "package.json"]) if (!fs.existsSync(path.join(NEXT, f))) throw new Error("the download is missing " + f);
    JSON.parse(fs.readFileSync(path.join(NEXT, "package.json"), "utf8"));
    for (const f of walk(NEXT).filter((f) => /^(server|web)\/.*\.(js|mjs)$/.test(f))) {
      const c = await run(process.execPath, ["--check", path.join(NEXT, f)]);
      if (c.code !== 0) throw new Error(`${f} doesn't parse`);
    }
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "closet-check-")), port = await freePort();
    const p = spawn(process.execPath, [path.join(NEXT, "server", "main.js")], { cwd: NEXT, windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, CLOSET_HOME: home, PORT: String(port), CLOSET_PHONE: "off", CLOSET_NO_UPDATE: "1", CLOSET_LAUNCHER: "" } });
    let out = ""; p.stdout.on("data", (d) => { out += d; }); p.stderr.on("data", (d) => { out = (out + d).slice(-2000); });
    try {
      const until = Date.now() + smokeMs; let up = false;
      while (Date.now() < until && p.exitCode === null && !(up = out.includes("Closet is running"))) await new Promise((r) => setTimeout(r, 150));
      if (!up) throw new Error("the new version didn't start" + (out.trim() ? ": " + out.trim().split("\n").pop().slice(0, 160) : ""));
      const a = await fetch(`http://127.0.0.1:${port}/api/closet`, { headers: { host: `localhost:${port}` }, signal: AbortSignal.timeout(8000) }).then((r) => r.json()).catch(() => null);
      const b = await fetch(`http://127.0.0.1:${port}/`, { headers: { host: `localhost:${port}` }, signal: AbortSignal.timeout(8000) }).then((r) => r.text()).catch(() => "");
      if (!a || !Array.isArray(a.items) || !/<title>Closet<\/title>/.test(b)) throw new Error("the new version started but didn't answer");
    } finally {
      p.kill(); await new Promise((r) => (p.exitCode !== null ? r() : p.once("close", r)));
      fs.rmSync(home, { recursive: true, force: true });
    }
  }
  const copy = (from, to) => { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(from, to); };
  function swap(sha, from) {
    const files = walk(NEXT).filter((f) => !isData(f)), mine = walk(ROOT).filter((f) => !isData(f)), known = mem.files || {}, stamp = now().toISOString().replace(/[:.]/g, "-"), saved = [];
    // the code as it is now, for the launcher to put back if the new one won't run
    fs.rmSync(PREV, { recursive: true, force: true });
    for (const f of mine) copy(path.join(ROOT, f), path.join(PREV, f));
    // from here until the last file is in, the code is half old, half new: the launcher puts the old back if it finds this
    fs.writeFileSync(path.join(UP, "applied.json"), JSON.stringify({ sha, from, at: now().toISOString(), swapping: true }));
    const setAside = (f) => { // a file changed by hand since the last update: kept, never lost
      const h = known[f]; if (!h || !fs.existsSync(path.join(ROOT, f)) || sha256(path.join(ROOT, f)) === h) return;
      copy(path.join(ROOT, f), path.join(UP, "yours", stamp, f)); saved.push(f);
    };
    const next = {}; let changed = 0;
    for (const f of files) {
      const src = path.join(NEXT, f), dst = path.join(ROOT, f), h = sha256(src);
      next[f] = h;
      if (fs.existsSync(dst) && sha256(dst) === h) continue;
      setAside(f); copy(src, dst); changed++;
      if (/\.(command|sh)$/.test(f)) try { fs.chmodSync(dst, 0o755); } catch {}
    }
    for (const f of mine) if (!(f in next) && CODE_DIRS.includes(f.split("/")[0])) { setAside(f); fs.rmSync(path.join(ROOT, f), { force: true }); changed++; }
    fs.rmSync(NEXT, { recursive: true, force: true });
    if (!changed) { fs.rmSync(path.join(UP, "applied.json"), { force: true }); keep({ sha, files: next }); return false; } // a fresh download that was already the newest
    fs.writeFileSync(path.join(UP, "applied.json"), JSON.stringify({ sha, from, at: now().toISOString(), fresh: true }));
    keep({ sha, at: now().toISOString(), files: next, prevFiles: known, last: { state: "updated", sha, from, at: now().toISOString(), saved } });
    return true;
  }
  async function whenIdle() {
    if (idle()) return;
    state = "waiting"; msg = "An update is ready. It goes in as soon as nothing is running."; onState();
    await new Promise((ok) => { waiting = setInterval(() => { if (idle()) { clearInterval(waiting); waiting = null; ok(); } }, idleWaitMs); waiting.unref?.(); });
  }

  // look for a newer version and, when there is one, put it in. force: asked for in Settings (also without a launcher)
  function check({ force = false } = {}) {
    if (working) return working;
    working = (async () => {
      try {
        if (!enabled && !force) { state = "off"; msg = ""; return info(); }
        state = "checking"; msg = "";
        const want = await latest(), have = await current();
        keep({ checkedAt: now().toISOString(), latest: want });
        if (want === have) { state = "current"; return info(); }
        if (bad().includes(want)) { state = "current"; msg = "The newest version didn't run on this computer, so the Closet kept the one that works."; return info(); }
        if (!canRestart) { state = "ready"; msg = "A newer version is out. Start the Closet with start.cmd (Windows) or start.command (Mac) and it updates by itself."; return info(); }
        if (isGit) {
          const st = await git("status", "--porcelain"), br = await git("rev-parse", "--abbrev-ref", "HEAD");
          if (st.code !== 0 || st.out.trim() || br.out.trim() !== branch) { state = "yours"; msg = `This copy has changes of its own (or isn't on ${branch}), so it's left alone. Update it with git.`; return info(); }
          const lock0 = fs.existsSync(path.join(ROOT, "package-lock.json")) ? sha256(path.join(ROOT, "package-lock.json")) : "";
          // nothing newer at this copy's own home (a fork, a mirror, or it is ahead): leave it, and save no copy for it
          const fetched = await git("fetch", "origin", branch), behind = fetched.code === 0 ? await git("rev-list", "--count", "HEAD..FETCH_HEAD") : { code: 1, out: "" };
          if (fetched.code !== 0) { state = "current"; msg = "This copy's home on GitHub couldn't be reached just now. It tries again later."; return info(); }
          const ahead = await git("rev-list", "--count", "FETCH_HEAD..HEAD");
          if (behind.code !== 0 || !(Number(behind.out.trim()) > 0) || ahead.code !== 0 || Number(ahead.out.trim()) > 0) { state = "yours"; msg = "This copy has work of its own (or follows another home than the Closet's), so it's left alone. Update it with git."; return info(); }
          await whenIdle();
          state = "updating"; msg = "Updating…";
          backupData(stateDir, "update-" + now().toISOString().slice(0, 19).replace(/[:T]/g, "-"));
          const pull = await git("pull", "--ff-only", "origin", branch);
          if (pull.code !== 0) throw new Error("git pull didn't work: " + pull.out.trim().split("\n").pop().slice(0, 160));
          if (lock0 !== (fs.existsSync(path.join(ROOT, "package-lock.json")) ? sha256(path.join(ROOT, "package-lock.json")) : "")) await run("npm", ["install", "--omit=dev", "--no-audit", "--no-fund"], { cwd: ROOT });
          const got = await current();
          if (got === have) { state = "yours"; msg = "This copy follows another home than the Closet's own, so it's left alone. Update it with git."; return info(); } // nothing came in: don't restart for it
          keep({ gitSha: got, at: now().toISOString(), last: { state: "updated", sha: got, from: have, at: now().toISOString(), saved: [] } });
        } else {
          state = "updating"; msg = "Getting the new version…";
          await download(want);
          // new packages first (adding one doesn't disturb the running version); put back if npm fails
          const lockOf = (dir) => (fs.existsSync(path.join(dir, "package-lock.json")) ? sha256(path.join(dir, "package-lock.json")) : "");
          if (lockOf(NEXT) !== lockOf(ROOT)) {
            const pk = ["package.json", "package-lock.json"], old = pk.map((f) => (fs.existsSync(path.join(ROOT, f)) ? fs.readFileSync(path.join(ROOT, f)) : null));
            for (const f of pk) if (fs.existsSync(path.join(NEXT, f))) fs.copyFileSync(path.join(NEXT, f), path.join(ROOT, f));
            const n = await run("npm", ["install", "--omit=dev", "--no-audit", "--no-fund"], { cwd: ROOT });
            if (n.code !== 0) { pk.forEach((f, i) => { if (old[i]) fs.writeFileSync(path.join(ROOT, f), old[i]); }); throw new Error("the new version's packages didn't install"); }
          }
          await verify();
          await whenIdle();
          state = "updating"; msg = "Updating…";
          backupData(stateDir, "update-" + now().toISOString().slice(0, 19).replace(/[:T]/g, "-"));
          if (!swap(want, have)) { state = "current"; msg = ""; return info(); }
        }
        log(`updated to ${want.slice(0, 7)}: restarting`);
        state = "restarting"; msg = "Updated. Starting again…";
        restart();
      } catch (e) {
        fs.rmSync(NEXT, { recursive: true, force: true });
        state = e.quiet ? "off" : "error"; msg = e.quiet ? e.message : "The update didn't go in (" + String(e.message || e).slice(0, 200) + "). The Closet keeps running as it is and tries again later.";
        if (!e.quiet) log("update: " + (e.message || e));
      } finally { working = null; onState(); }
      return info();
    })();
    return working;
  }
  function info() {
    const sha = isGit ? (mem.gitSha || mem.sha || "") : (mem.sha || "");
    // a newer version than this one is out (and isn't one that failed here): the page offers to put it in now
    const newer = !!(mem.latest && sha && mem.latest !== sha && !bad().includes(mem.latest));
    return { state, msg, boot, version: sha ? sha.slice(0, 7) : "", newer, latest: newer ? mem.latest.slice(0, 7) : "", checkedAt: mem.checkedAt || null, updatedAt: mem.at || null, last: mem.last || null, auto: enabled && canRestart, kind: isGit ? "git" : "download" };
  }
  return {
    check, info,
    async start() {
      if (isGit) keep({ gitSha: await current() });
      if (!enabled) { state = "off"; return; }
      first = setTimeout(() => check().catch(() => {}), firstMs); first.unref?.();
      timer = setInterval(() => check().catch(() => {}), everyMs); timer.unref?.();
    },
    stop() { clearTimeout(first); clearInterval(timer); clearInterval(waiting); },
  };
}
