// 👕 Closet: updating by itself (server/update.js, server/launch.js) against a stand-in GitHub on this computer.
// A copy of the app is run from a temporary folder with real-looking data; new versions are served as tarballs.
// Checks: a good update goes in and the app restarts by itself, the data folder is byte-for-byte the same after,
// a broken update is refused, one that crashes on start is rolled back, and hand-made changes are kept aside.
//   node tests/update.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import crypto from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "closet-update-"));
process.env.CLOSET_HOME = path.join(TMP, "unused-home");
const { createUpdater, backupData } = await import("../server/update.js");
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log("FAIL:", m); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 30000) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (await fn()) return true; } catch {} await sleep(200); } return false; };
const sha = (s) => crypto.createHash("sha1").update(s).digest("hex");
const hashDir = (dir) => { const out = {}; const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else out[path.relative(dir, f)] = crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex"); } }; walk(dir); return out; };

// the app's code as a version: a folder to change, then a tarball as GitHub serves one (one folder inside)
function makeVersion(name, change = () => {}) {
  const dir = path.join(TMP, "versions", name, "closet-" + name);
  fs.mkdirSync(dir, { recursive: true });
  for (const f of ["server", "web", "docs", "package.json", "package-lock.json", "README.md", "start.cmd", "start.command"]) fs.cpSync(path.join(ROOT, f), path.join(dir, f), { recursive: true });
  change(dir);
  const tgz = path.join(TMP, "versions", name + ".tgz");
  const r = spawnSync("tar", ["-czf", tgz, "-C", path.dirname(dir), path.basename(dir)]);
  if (r.status !== 0) throw new Error("tar failed");
  return { sha: sha(name), tgz, dir };
}
const V = {
  one: makeVersion("one"),
  two: makeVersion("two", (d) => { fs.appendFileSync(path.join(d, "web", "app.css"), "\n/* version two */\n"); fs.writeFileSync(path.join(d, "web", "new-in-two.js"), "export const two = 2;\n"); fs.rmSync(path.join(d, "docs", "RESEARCH.md")); }),
  broken: makeVersion("broken", (d) => fs.appendFileSync(path.join(d, "server", "closet.js"), "\nthis is not javascript (\n")),
  wontStart: makeVersion("wontStart", (d) => fs.appendFileSync(path.join(d, "server", "main.js"), "\nif (!process.env.CLOSET_NEVER) { console.error('boom'); process.exit(3); }\n")),
  // passes the check (which runs without the launcher), then crashes when really started
  crashes: makeVersion("crashes", (d) => fs.appendFileSync(path.join(d, "server", "main.js"), "\nif (process.env.CLOSET_LAUNCHER) setTimeout(() => { console.error('crash after update'); process.exit(9); }, 300);\n")),
  three: makeVersion("three", (d) => fs.appendFileSync(path.join(d, "web", "app.css"), "\n/* version three */\n")),
};
let head = V.one, asked = 0, auth = "";
const gh = http.createServer((req, res) => {
  auth = req.headers.authorization || "";
  if (/\/repos\/o\/r\/commits\/main$/.test(req.url)) { asked++; res.writeHead(200, { "content-type": "application/vnd.github.sha" }); return res.end(head.sha); }
  const m = req.url.match(/\/repos\/o\/r\/tarball\/([0-9a-f]{40})$/), v = m && Object.values(V).find((x) => x.sha === m[1]);
  if (v) { res.writeHead(200, { "content-type": "application/gzip" }); return fs.createReadStream(v.tgz).pipe(res); }
  res.writeHead(404); res.end();
});
await new Promise((r) => gh.listen(0, "127.0.0.1", r));
const API = `http://127.0.0.1:${gh.address().port}`;

// an installed copy: version one's code, the real node_modules (linked), and a data folder with things in it
const APP = path.join(TMP, "app"), HOME = path.join(TMP, "home");
fs.cpSync(V.one.dir, APP, { recursive: true });
fs.symlinkSync(path.join(ROOT, "node_modules"), path.join(APP, "node_modules"), "junction");
fs.mkdirSync(path.join(HOME, "photos"), { recursive: true });
const item = (n) => ({ id: "it_" + n, serial: `CL-26-000${n}`, at: "2026-12-01T10:00:00.000Z", updated: "2026-12-10T10:00:00.000Z", status: "listed", title: "Champion hoodie " + n, description: "Grey, size L.", brand: "Champion",
  category: "tops", subcategory: "Hoodie", gender: "men", size: "L", color: "Grey", material: "Cotton", origin: "USA", condition: "good", era: "1990s", tags: ["champion"], measurements: "", cost: 10, price: 45, floor: 30,
  estimate: { low: 35, mid: 45, high: 60 }, photos: [{ id: "ph_" + n, cut: true, kind: "jpg", role: "item", note: "" }], cover: "ph_" + n, edited: [], ai: { state: "done" },
  platforms: { depop: { state: "live", url: "https://www.depop.com/products/x" + n, price: 45, at: "2026-12-02T10:00:00.000Z" }, grailed: { state: "none" }, vinted: { state: "none" } }, sold: null,
  log: [{ at: "2026-12-02T10:00:00.000Z", what: "posted", platform: "depop" }], prices: [{ at: "2026-12-02T10:00:00.000Z", price: 50 }, { at: "2026-12-09T10:00:00.000Z", price: 45 }],
  stats: { depop: [{ at: "2026-12-05T10:00:00.000Z", views: 120, likes: 9 }, { at: "2026-12-12T10:00:00.000Z", views: 214, likes: 12 }] }, review: null });
const DATA = { v: 1, seq: 3, items: [item(1), item(2), item(3)], settings: { prefix: "AB", autoFill: false, showRef: true, owner: "Abhi" }, unmatched: [], seenMail: ["m1"], mailMark: null };
fs.writeFileSync(path.join(HOME, "closet.json"), JSON.stringify(DATA, null, 1));
fs.writeFileSync(path.join(HOME, "config.json"), JSON.stringify({ phoneKey: "k".repeat(32), chatgpt: { refresh: "rt_keep_me", email: "owner@example.com" } }));
for (const n of [1, 2, 3]) fs.writeFileSync(path.join(HOME, "photos", `ph_${n}.jpg`), "jpeg bytes " + n);
fs.mkdirSync(path.join(HOME, "browser", "depop", "profile"), { recursive: true });
fs.writeFileSync(path.join(HOME, "browser", "depop", "account.json"), '{"signedInAt":"2026-12-01T00:00:00.000Z"}');
fs.writeFileSync(path.join(HOME, "browser", "depop", "profile", "Cookies"), "cookie jar");

// ------------------------------------------------------------------ the updater by itself (no restart)
{
  const calls = [];
  const mk = (extra = {}) => createUpdater({ ROOT: APP, stateDir: HOME, repo: "o/r", api: API, canRestart: true, restart: () => calls.push("restart"), readCfg: () => ({}), smokeMs: 30000, idleWaitMs: 100, ...extra });
  let up = mk();
  let r = await up.check();
  ok(r.state === "current" && !calls.length && r.version === V.one.sha.slice(0, 7), `a fresh copy that's already the newest: noted, no restart (${JSON.stringify(r)})`);
  const dataBefore = hashDir(HOME); delete dataBefore["update.json"]; for (const f of Object.keys(dataBefore)) if (f.startsWith("backups")) delete dataBefore[f];

  head = V.broken; r = await mk().check();
  ok(r.state === "error" && /doesn't parse/.test(r.msg) && !calls.length && !fs.readFileSync(path.join(APP, "server", "closet.js"), "utf8").includes("not javascript"), `a version with a file that doesn't parse is refused (${r.msg})`);
  head = V.wontStart; r = await mk().check();
  ok(r.state === "error" && /didn't start/.test(r.msg) && !calls.length && !fs.readFileSync(path.join(APP, "server", "main.js"), "utf8").includes("boom"), `a version that doesn't start is refused (${r.msg})`);
  ok(!fs.existsSync(path.join(APP, ".update", "next")), "…and the refused download is cleared away");

  // a file changed by hand since the last update
  fs.appendFileSync(path.join(APP, "web", "app.css"), "\n/* my own tweak */\n");
  let busy = true; setTimeout(() => { busy = false; }, 700);
  head = V.two; up = mk({ idle: () => !busy });
  const t0 = Date.now(); r = await up.check();
  ok(calls.length === 1 && r.state === "restarting" && Date.now() - t0 >= 600, `a good update goes in, after waiting for what was running (${JSON.stringify(r).slice(0, 200)})`);
  ok(fs.readFileSync(path.join(APP, "web", "app.css"), "utf8").includes("version two") && fs.existsSync(path.join(APP, "web", "new-in-two.js")) && !fs.existsSync(path.join(APP, "docs", "RESEARCH.md")), "the new files are in and a dropped one is gone");
  const yours = path.join(APP, ".update", "yours"), kept = fs.existsSync(yours) ? fs.readdirSync(yours).map((d) => path.join(yours, d, "web", "app.css")).find((f) => fs.existsSync(f)) : null;
  ok(kept && fs.readFileSync(kept, "utf8").includes("my own tweak") && r.last.saved.includes("web/app.css"), "a file changed by hand is kept aside, not lost");
  ok(fs.readFileSync(path.join(APP, ".update", "prev", "web", "app.css"), "utf8").includes("my own tweak") && JSON.parse(fs.readFileSync(path.join(APP, ".update", "applied.json"), "utf8")).fresh === true, "the code from before is kept for the launcher");
  ok(fs.realpathSync(path.join(APP, "node_modules")) === fs.realpathSync(path.join(ROOT, "node_modules")), "node_modules is left alone");
  const dataAfter = hashDir(HOME); delete dataAfter["update.json"];
  const backups = Object.keys(dataAfter).filter((f) => f.startsWith("backups" + path.sep));
  for (const f of backups) delete dataAfter[f];
  const diff = [...new Set([...Object.keys(dataAfter), ...Object.keys(dataBefore)])].filter((f) => dataAfter[f] !== dataBefore[f]);
  ok(!diff.length, "the data folder is byte for byte the same (" + diff.join(", ") + "): inventory, keys, photos, marketplace sign-ins");
  ok(backups.some((f) => /closet-update-/.test(f)) && backups.some((f) => /config-update-/.test(f)) && fs.readFileSync(path.join(HOME, backups.find((f) => /closet-update-/.test(f))), "utf8") === fs.readFileSync(path.join(HOME, "closet.json"), "utf8"), "a copy of the data file and the keys was saved first");
  const n0 = asked; r = await mk().check();
  ok(r.state === "current" && asked === n0 + 1 && calls.length === 1, "asked again: already the newest, nothing downloaded");
  ok(r.newer === false && r.latest === "", "the newest: no update pop-up");
  await mk({ readCfg: () => ({ updateToken: "ghp_test" }) }).check();
  ok(auth === "Bearer ghp_test", "a private repository: the saved read-only token is sent");
  head = V.three; r = await mk({ canRestart: false }).check();
  ok(r.state === "ready" && /start\.cmd/.test(r.msg) && !fs.readFileSync(path.join(APP, "web", "app.css"), "utf8").includes("version three"), "started without the launcher: it says so and changes nothing");
  ok(r.newer === true && r.latest === V.three.sha.slice(0, 7) && r.version === V.two.sha.slice(0, 7), `a newer version is out: the page's pop-up gets both versions (${JSON.stringify(r).slice(0, 160)})`);
  { let told = 0; await mk({ canRestart: false, onState: () => told++ }).check(); ok(told >= 1, "…and the page hears about it at once (not at its next refresh)"); }
  r = await mk({ enabled: false }).check();
  ok(r.state === "off", "CLOSET_NO_UPDATE: never updates");
  const made = backupData(HOME, "daily-2026-12-17", 2); backupData(HOME, "daily-2026-12-18", 2); backupData(HOME, "daily-2026-12-19", 2);
  ok(made.length === 2 && fs.readdirSync(path.join(HOME, "backups")).filter((f) => f.startsWith("closet-daily")).length === 2, "daily copies: the newest ones are kept");
  for (const f of fs.readdirSync(path.join(HOME, "backups"))) if (/daily/.test(f)) fs.rmSync(path.join(HOME, "backups", f));
}

// ------------------------------------------------------------------ the whole thing: the running app updates and restarts by itself
{
  const port = 21000 + Math.floor(Math.random() * 20000);
  const get = (p) => fetch(`http://localhost:${port}${p}`, { signal: AbortSignal.timeout(5000) });
  const stateOf = async () => (await get("/api/closet")).json();
  head = V.two; // the copy is at two now
  let out = "";
  const app = spawn(process.execPath, [path.join(APP, "server", "launch.js")], { cwd: APP, stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, CLOSET_HOME: HOME, PORT: String(port), CLOSET_PHONE: "off", CLOSET_REPO: "o/r", CLOSET_UPDATE_API: API, CLOSET_SETTLE_MS: "6000", CLOSET_NO_UPDATE: "", CLOSET_LAUNCHER: "" } });
  app.stdout.on("data", (d) => (out += d)); app.stderr.on("data", (d) => (out += d));
  ok(await until(async () => (await get("/api/closet")).ok), `the app starts under its launcher (${out.slice(-300)})`);
  const before = await stateOf();
  ok(before.items.length === 3 && before.settings.prefix === "AB" && before.items[0].stats.depop.length === 2 && before.info.app?.version === V.two.sha.slice(0, 7), `it shows the saved closet and its version (${JSON.stringify(before.info.app)})`);
  const strip = (s) => JSON.stringify({ items: s.items, settings: s.settings, unmatched: s.unmatched });
  // a change made in the app, then an update
  const ed = await fetch(`http://localhost:${port}/api/closet/items/it_2`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ price: 41 }) }).then((r) => r.json()).catch((e) => ({ error: e.message }));
  ok(ed.ok !== false, `an edit before the update (${JSON.stringify(ed).slice(0, 120)})`);
  const mid = await stateOf();
  head = V.three;
  const pr = await fetch(`http://localhost:${port}/api/update`, { method: "POST" }).then((r) => r.json());
  ok(pr.ok, "Settings › Check now starts it");
  const updated = await until(async () => (await stateOf()).info.app?.version === V.three.sha.slice(0, 7), 60000);
  ok(updated, `the app came back by itself as the new version (${out.slice(-400)})`);
  const after = await stateOf();
  ok(strip(after) === strip(mid) && after.items.find((i) => i.id === "it_2").price === 41, "every item, price, view and like count, log and setting is the same after the update");
  ok(after.info.platforms.depop.signedIn === true && (await (await get("/api/settings")).json()).chatgpt?.email !== undefined, "the marketplace sign-in and the saved keys are still there");
  ok((await get("/api/closet/photo/ph_1")).status !== 500 && fs.readFileSync(path.join(HOME, "photos", "ph_1.jpg"), "utf8") === "jpeg bytes 1", "photos untouched");
  ok((await (await get("/app.css")).text()).includes("version three"), "the site serves the new code");
  await sleep(6500); // past the settle time: this version is a good one
  ok(JSON.parse(fs.readFileSync(path.join(APP, ".update", "applied.json"), "utf8")).fresh === false, "after half a minute running, the update counts as good");

  // a version that passes the checks but crashes once really started: rolled back, and not tried again
  head = V.crashes;
  await fetch(`http://localhost:${port}/api/update`, { method: "POST" }).catch(() => {});
  const back = await until(async () => /went back to the version that works/.test(out) && (await get("/api/closet")).ok, 60000);
  ok(back, `a version that crashes on start is rolled back by the launcher (${out.slice(-400)})`);
  const rb = await stateOf();
  ok(rb.info.app?.version === V.three.sha.slice(0, 7) && strip(rb) === strip(mid), `…to the version before, with the data as it was (${JSON.stringify(rb.info.app)})`);
  ok(!fs.readFileSync(path.join(APP, "server", "main.js"), "utf8").includes("crash after update"), "the old code is back in place");
  const again = await fetch(`http://localhost:${port}/api/update`, { method: "POST" }).then((r) => r.json());
  ok(again.update.state === "current" && /kept the one that works/.test(again.update.msg), `the bad version isn't tried again (${JSON.stringify(again.update)})`);
  app.kill("SIGTERM"); await until(() => app.exitCode !== null, 5000);
  ok(JSON.parse(fs.readFileSync(path.join(HOME, "closet.json"), "utf8")).items.length === 3, "stopped cleanly with the data saved");
}

// ------------------------------------------------------------------ safeguards found in review
{
  // the data folder kept inside the code folder: it is never copied as "old code", so a rollback can't rewind it
  const app = path.join(TMP, "app-in"), home = path.join(app, "data"), calls = [];
  fs.cpSync(V.one.dir, app, { recursive: true });
  fs.symlinkSync(path.join(ROOT, "node_modules"), path.join(app, "node_modules"), "junction");
  fs.mkdirSync(path.join(home, "photos"), { recursive: true });
  fs.writeFileSync(path.join(home, "closet.json"), JSON.stringify(DATA)); fs.writeFileSync(path.join(home, "photos", "ph_1.jpg"), "jpeg bytes");
  const mk = () => createUpdater({ ROOT: app, stateDir: home, repo: "o/r", api: API, canRestart: true, restart: () => calls.push("restart"), smokeMs: 30000, idleWaitMs: 100 });
  head = V.one; await mk().check();
  head = V.two; const r = await mk().check();
  ok(r.state === "restarting" && calls.length === 1 && r.boot, `data inside the code folder: the update still goes in (${JSON.stringify(r)})`);
  ok(fs.existsSync(path.join(app, ".update", "prev", "server", "main.js")) && !fs.existsSync(path.join(app, ".update", "prev", "data")), "…and the saved old code holds no copy of the data");
  ok(fs.readFileSync(path.join(home, "photos", "ph_1.jpg"), "utf8") === "jpeg bytes" && JSON.parse(fs.readFileSync(path.join(home, "closet.json"), "utf8")).items.length === 3, "…and the data is as it was");

  // an update cut off half-way (a power cut while files were being swapped): the launcher puts the old code back
  const mainJs = path.join(app, "server", "main.js"), good = fs.readFileSync(path.join(app, ".update", "prev", "server", "main.js"), "utf8");
  fs.writeFileSync(mainJs, "this is half a file (");
  fs.writeFileSync(path.join(app, ".update", "applied.json"), JSON.stringify({ sha: V.three.sha, from: V.one.sha, swapping: true }));
  const port = 5600 + Math.floor(Math.random() * 300); let out = "";
  const p = spawn(process.execPath, [path.join(app, "server", "launch.js")], { cwd: app, env: { ...process.env, CLOSET_HOME: home, PORT: String(port), CLOSET_PHONE: "off", CLOSET_NO_UPDATE: "1" }, stdio: ["ignore", "pipe", "pipe"] });
  p.stdout.on("data", (d) => { out += d; }); p.stderr.on("data", (d) => { out += d; });
  const up = await until(async () => (await fetch(`http://localhost:${port}/api/closet`)).ok, 30000);
  ok(up && /An update was cut off/.test(out) && fs.readFileSync(mainJs, "utf8") === good, `an update cut off half-way: the old code is put back and the Closet starts (${out.slice(-300)})`);
  let badList = []; try { badList = JSON.parse(fs.readFileSync(path.join(app, ".update", "bad.json"), "utf8")); } catch {}
  ok(!badList.includes(V.three.sha), "…and that version isn't marked as bad: it is tried again later");
  p.kill("SIGTERM"); await until(() => p.exitCode !== null, 5000);

  // a git copy whose own home has nothing newer than it (a fork, a mirror): no restart, or it would restart for ever
  const g = path.join(TMP, "app-git"), bare = path.join(TMP, "origin.git"), gcalls = [];
  fs.cpSync(V.one.dir, g, { recursive: true });
  const git = (cwd, ...a) => spawnSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=t", "-c", "init.defaultBranch=main", "-c", "commit.gpgsign=false", ...a], { cwd, encoding: "utf8" });
  git(g, "init", "-q"); git(g, "checkout", "-q", "-B", "main"); git(g, "add", "-A"); git(g, "commit", "-q", "-m", "one");
  git(TMP, "clone", "-q", "--bare", g, bare); git(g, "remote", "add", "origin", bare);
  if (fs.existsSync(path.join(g, ".git")) && git(g, "rev-parse", "HEAD").status === 0) {
    const gu = createUpdater({ ROOT: g, stateDir: path.join(TMP, "home-git"), repo: "o/r", api: API, canRestart: true, restart: () => gcalls.push("restart"), idleWaitMs: 100 });
    head = V.three; const gr = await gu.check();
    ok(["current", "yours"].includes(gr.state) && !gcalls.length, `a git copy with nothing new at its own home doesn't restart (${JSON.stringify(gr)})`);
    // its home gets a new commit: the copy asks git itself (no GitHub token needed), pulls it and restarts once
    const other = path.join(TMP, "other"); git(TMP, "clone", "-q", bare, other); git(other, "checkout", "-q", "-B", "main");
    fs.appendFileSync(path.join(other, "web", "app.css"), "\n/* from the other computer */\n"); git(other, "commit", "-qam", "two"); git(other, "push", "-q", "origin", "main");
    const want = git(other, "rev-parse", "HEAD").stdout.trim();
    const gr2 = await createUpdater({ ROOT: g, stateDir: path.join(TMP, "home-git"), repo: "o/r", api: "http://127.0.0.1:9", canRestart: true, restart: () => gcalls.push("restart"), idleWaitMs: 100 }).check();
    ok(gr2.state === "restarting" && gcalls.length === 1 && git(g, "rev-parse", "HEAD").stdout.trim() === want && fs.readFileSync(path.join(g, "web", "app.css"), "utf8").includes("from the other computer"), `a git copy takes a change pushed from another computer, by itself, without GitHub's API (${JSON.stringify(gr2)})`);
    // …and one with work of its own that isn't pushed is left alone
    fs.appendFileSync(path.join(g, "README.md"), "\nmine\n"); git(g, "commit", "-qam", "mine");
    fs.appendFileSync(path.join(other, "README.md"), "\ntheirs\n"); git(other, "commit", "-qam", "three"); git(other, "push", "-q", "origin", "main");
    const before = fs.existsSync(path.join(TMP, "home-git", "backups")) ? fs.readdirSync(path.join(TMP, "home-git", "backups")).length : 0;
    const gr3 = await createUpdater({ ROOT: g, stateDir: path.join(TMP, "home-git"), repo: "o/r", api: "http://127.0.0.1:9", canRestart: true, restart: () => gcalls.push("restart"), idleWaitMs: 100 }).check();
    const after = fs.existsSync(path.join(TMP, "home-git", "backups")) ? fs.readdirSync(path.join(TMP, "home-git", "backups")).length : 0;
    ok(gr3.state === "yours" && gcalls.length === 1 && before === after, `a git copy with unpushed work of its own is left alone, and no backup is made for it (${JSON.stringify(gr3)})`);
  }
}

// ------------------------------------------------------------------ a data file that can't be read
{
  const home = path.join(TMP, "home2"); fs.mkdirSync(path.join(home, "backups"), { recursive: true });
  fs.writeFileSync(path.join(home, "backups", "closet-daily-2026-12-16.json"), JSON.stringify(DATA));
  fs.writeFileSync(path.join(home, "closet.json"), '{"v":1,"items":[{"id":"it_1", "ti'); // cut off mid-save
  const { createCloset } = await import("../server/closet.js");
  const c = createCloset({ ROOT, dataDir: home, ai: { ready: () => false }, cutout: { info: () => ({}), cut: async () => ({ ok: false }) }, log: () => {} });
  ok(c.view().items.length === 3 && fs.readdirSync(home).some((f) => /^closet-unreadable-/.test(f)), "a data file cut off mid-save: kept aside, and the Closet goes on from the newest backup instead of starting empty");
  c.stop();
}

gh.close();
fs.rmSync(TMP, { recursive: true, force: true });
console.log(`update: ${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
