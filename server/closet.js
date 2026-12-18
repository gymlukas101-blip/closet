// 👕 Closet: the clothing inventory's server side. The site is web/ (served by server/main.js); rules shared with it are
// in web/logic.js; shapes in README.md; research in docs/RESEARCH.md.
//
// Storage (the Closet's own folder, server/paths.js): closet.json (written only here, whole, through a temporary file)
// and photos/:
//   <photo id>.jpg (as taken, at most 2048 px, resized by the site), <id>-cut.png (background removed), <id>-studio.jpg
//   (the cut-out on soft white: what the marketplaces get). That folder is outside the code and never committed.
//
// Routes (this computer or a paired phone; the phone key is checked in server/main.js before this runs):
//   GET    /api/closet                          everything the site shows
//   GET    /api/closet/events                   the same, pushed on every change (Server-Sent Events)
//   GET    /api/closet/photo/<file>             a photo
//   GET    /api/closet/export.csv               every item as a spreadsheet (for a cross-lister or your records)
//   POST   /api/closet/items                    a new item with its serial number
//   PATCH  /api/closet/items/<id>               your edits (web/logic.js applyEdit)
//   DELETE /api/closet/items/<id>
//   POST   /api/closet/items/<id>/photos[?role=item|flaw|tag]   one photo (body: the JPEG/PNG/WebP bytes); for the
//                                               piece itself (item, the default) the cut-out follows; flaw and tag
//                                               photos stay as taken
//   PATCH  /api/closet/items/<id>/photos/<pid> {role?, note?}   what a photo shows, and a note for the AI and buyers
//   DELETE /api/closet/items/<id>/photos/<pid>
//   POST   /api/closet/items/<id>/photos/<pid>/cut   remove the background again
//   POST   /api/closet/items/<id>/stats {platform, views?, likes?, offers?}   numbers you read on a marketplace
//   POST   /api/closet/items/<id>/stats/check   the helper reads them from your live listings (on this computer)
//   POST   /api/closet/items/<id>/review        the AI looks at why it hasn't sold and what to change (~30-90 s)
//   POST   /api/closet/items/<id>/fill          the AI (ChatGPT, OpenAI or Claude) fills in the listing and researches the price (takes ~30-90 s)
//   POST   /api/closet/items/<id>/publish {platforms?}   post (see "Posting" below)
//   POST   /api/closet/items/<id>/sold {where, price?}   you sold it (also found by itself from sale e-mails)
//   POST   /api/closet/items/<id>/unsold        undo a sale (marked by mistake): it and its listings go back as they were
//   POST   /api/closet/items/<id>/platform/<p> {state: live|removed|off, url?}   what you did yourself on a marketplace
//   POST   /api/closet/items/<id>/open/<p>      open your listing in the helper's signed-in window (to take it down)
//   POST   /api/closet/settings {prefix?, modes?, autoFill?, showRef?, auto?: {stats?, review?, reviewsPerDay?, notify?}}
//   POST   /api/closet/notify/test              a test message to your phone (Settings › Autopilot)
//   POST   /api/closet/signin/<p>               a sign-in window for that marketplace (on this computer); how it went
//                                               comes back in info.platforms[p].signin
//   POST   /api/closet/browser/setup            download the posting browser again (server/browser.js)
//   POST   /api/closet/mail/check               read sale e-mails now
//   POST   /api/closet/unmatched/<mailId> {itemId | dismiss}   a sale e-mail it couldn't match by itself
// Every POST/PATCH needs a JSON (or image) content type and DELETE is never a "simple" request, so another web page
// can't send one without a CORS preflight (never answered); an Origin, if sent, must be this server.
//
// Posting (per marketplace, settings.modes):
//   assist (default for Depop and Grailed): server/post.mjs opens the sell form in your signed-in browser on
//     this computer, uploads the photos and fills in what it finds; you check it and press Post; the listing link
//     comes back by itself.
//   auto (Depop, Grailed; opt-in): the same, and it presses Post when every field was found. Against the spirit of
//     the marketplaces' rules on bots; your account, your call (docs/RESEARCH.md).
//   kit (Vinted's only mode: its October 2026 terms ban third-party listing apps): the site gives you the text to
//     copy and the photos to save, opens Vinted, and you paste the listing link back.
// Sold anywhere → the item is sold, and every other live listing turns "Take down" until you confirm it's down.
//
// Autopilot (settings.auto; runs every 15 minutes while the Closet is on, see tick()):
//   fill:   photos added and nothing filled in yet (or a new tag or flaw photo on an item not yet listed): the AI fills
//           it in a few seconds after the last photo, even if the page was closed
//   stats:  once a day the helper reads every live listing out of sight: views, likes, offers, and whether the page
//           says sold or is gone (a listing to take down that's gone is marked taken down; a page that says sold
//           asks you to confirm the sale)
//   review: listings up two weeks or more get the AI's deeper look, each at most once a week, reviewsPerDay a day
//   notify: an ntfy topic (ntfy.sh, or your own https server): a message on your phone when something sells, needs
//           you or has new advice
import { STATE, browserDir } from "./paths.js";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import dns from "node:dns";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { PLATFORMS, PLATFORM, blankItem, applyEdit, applyFill, readyCheck, listingFor, orderedPhotos, markSold, unmarkSold, statusFromPlatforms, listingUrlOk,
  normalizeListingUrl, totals, serialOf, fromListing, listingMatch, MATCH_SURE, matchSale, netOf, roleOf, PHOTO_ROLES, photoNote, postingPhotos, CONDITION_LABEL, CATEGORY_LABEL, GENDER_LABEL, STATUS_LABEL, PSTATE_LABEL } from "../web/logic.js";
import { statsEntry, applyReview, insights, reviewBrief } from "../web/insights.js";
import { createBrowserSetup } from "./browser.js";
import { createCutout } from "./cutout.js";
import { backupData } from "./update.js";
import { createClosetAI, aiError, aiNeedsSignIn, MODEL } from "./ai.js";
const AI_NAME = { chatgpt: "ChatGPT", openai: "OpenAI", claude: "Claude" };
import { createClosetMail } from "./mail.js";
import { createComps, queryFor } from "./comps.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const MODES = { depop: ["assist", "auto"], grailed: ["assist", "auto"], vinted: ["kit"] };
const DEFAULT_MODES = { depop: "assist", grailed: "assist", vinted: "kit" };
// what Autopilot does (Settings › Autopilot). cuts: "off" | "ask" (a one-tap question) | "auto" (cuts by itself)
const AUTO_DEFAULT = { stats: true, review: true, reviewsPerDay: 2, notify: "", prices: true, vintedPrices: false, importDaily: true, cuts: "ask", cutsPerDay: 3, takeDown: true, comps: true };
const CUT_MAX = 20; // Autopilot never cuts more than this % at once by itself: a bigger cut is a question
const fmt$ = (n) => "$" + (Number(n) % 1 ? Number(n).toFixed(2) : Number(n));
// each marketplace's listing address (server/selectors.json), for Import: "https://www.depop.com/products/slug"
const PLATFORM_LISTING = Object.fromEntries(Object.entries(JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "selectors.json"), "utf8"))).filter(([k]) => k !== "_note").map(([k, v]) => [k, v.listing]));
const MAX_PHOTO = 12 * 1024 * 1024, MAX_PHOTOS = 12, MAX_ITEMS = 5000;
const id = (p) => p + crypto.randomBytes(6).toString("hex");

export function createCloset({ ROOT, dataDir = STATE, readCfg = () => ({}), cloud = false, appInfo = () => null, log = (...a) => console.log("[closet]", ...a),
  ai = null, chatgpt = null, cutout = null, mailFactory = createClosetMail, spawnImpl = spawn, postScript = path.join(HERE, "post.mjs"),
  fetchImpl = (...a) => globalThis.fetch(...a), lookupImpl = (h, o) => dns.promises.lookup(h, o), autoFillWait = 8000, tickMs = 15 * 60_000, importGapMs = 5 * 60_000, comps = null, takeDownWait = 10 * 60_000, priceWait = 20_000, paceMs = () => 30_000 + Math.random() * 30_000,
  canShowWindows = () => !cloud && (process.platform === "win32" || process.platform === "darwin" || !!process.env.DISPLAY || !!process.env.WAYLAND_DISPLAY), now = () => new Date() } = {}) {
  const FILE = path.join(dataDir, "closet.json"), PHOTOS = path.join(dataDir, "photos");
  const JOBS = path.join(STATE, "jobs");
  fs.mkdirSync(PHOTOS, { recursive: true });
  let st = load();
  // a photo the first background remover got wrong is cut again once the second one has downloaded
  const cut = cutout || createCutout({ readCfg, log, onSecondReady: () => {
    for (const it of st.items) for (const p of it.photos || []) if (p.cutDoubt && roleOf(p) === "item" && p.cut !== "working") { p.cut = "working"; put(it); cutLater(it.id, p.id); }
  } });
  // CLOSET_AI_STUB (tests and screenshots only): a JSON file with a ready-made fill, returned after 4 s instead of asking the AI
  const brain = ai || (process.env.CLOSET_AI_STUB ? { ready: () => true, fill: async () => { await new Promise((r) => setTimeout(r, 4000)); return { fill: JSON.parse(fs.readFileSync(process.env.CLOSET_AI_STUB, "utf8")), usage: { input: 0, output: 0, searches: 0 }, model: "stub" }; },
      review: async () => { await new Promise((r) => setTimeout(r, 3000)); return { review: JSON.parse(fs.readFileSync(process.env.CLOSET_AI_STUB.replace(/\.json$/, ".review.json"), "utf8")), usage: {}, model: "stub" }; } }
    : createClosetAI({ readCfg, chatgpt }));
  const sse = new Set();
  let saveT = null, pushT = null, mailStatus = { state: "off", msg: "" };
  const queue = []; let running = null; // posting jobs: { itemId, platform, mode }; running: the one being filled in now
  const busy = new Set(); // marketplaces whose browser profile is open (a window still up, or a sign-in): one window per profile
  const filling = new Set(), reviewing = new Set();
  const signins = {}; // marketplace → { state: working|signed-in|needs|error, msg, at }: the last sign-in window
  const browser = createBrowserSetup({ root: ROOT, spawnImpl, log, onChange: () => changed() });
  const market = comps || createComps({ dir: STATE, fetchImpl, log });

  function load() {
    let s = null;
    const ok = (x) => x && typeof x === "object" && Array.isArray(x.items);
    try { s = JSON.parse(fs.readFileSync(FILE, "utf8")); } catch {}
    if (!ok(s) && fs.existsSync(FILE) && fs.statSync(FILE).size > 0) {
      // the data file is there but can't be read (a crash or a full disk mid-save): keep it aside, never write over
      // it, and go on from the newest backup that reads
      try { fs.copyFileSync(FILE, FILE.replace(/\.json$/, "") + "-unreadable-" + Date.now() + ".json"); } catch {}
      const dir = path.join(dataDir, "backups");
      for (const f of (fs.existsSync(dir) ? fs.readdirSync(dir) : []).filter((f) => /^closet-.*\.json$/.test(f)).map((f) => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs })).sort((a, b) => b.t - a.t)) {
        try { const b = JSON.parse(fs.readFileSync(path.join(dir, f.f), "utf8")); if (ok(b)) { s = b; log("the data file couldn't be read: went on from the backup " + f.f); break; } } catch {}
      }
    }
    if (!ok(s)) s = { v: 1, seq: 0, items: [], settings: {}, unmatched: [], seenMail: [], mailMark: null };
    s.settings = { prefix: "CL", modes: { ...DEFAULT_MODES }, autoFill: true, showRef: true, ...s.settings };
    s.settings.auto = { ...AUTO_DEFAULT, ...(s.settings.auto || {}) };
    s.autoRan ||= {};
    s.settings.modes = { ...DEFAULT_MODES, ...s.settings.modes };
    for (const p of PLATFORMS) if (!MODES[p].includes(s.settings.modes[p])) s.settings.modes[p] = DEFAULT_MODES[p];
    s.unmatched ||= []; s.seenMail ||= []; s.signedOut ||= {}; s.refused ||= {}; s.ignored ||= {}; s.settings.shops ||= {}; s.shopAuto ||= {}; s.importMore ||= {};
    // the price each live listing shows (older data: the item's price)
    for (const it of s.items) for (const p of PLATFORMS) { const pl = it.platforms[p]; if (pl && ["live", "delist"].includes(pl.state) && pl.price === undefined) pl.price = it.price ?? null; }
    // a helper that was running when the server stopped is gone: its "posting" is a failed try now
    for (const it of s.items) for (const p of PLATFORMS) if (["posting", "queued"].includes(it.platforms[p]?.state)) { it.platforms[p].state = "error"; it.platforms[p].msg = "Stopped when the Closet restarted. Post again."; }
    // the same for a fill or a background removal that was under way: never "working" forever
    for (const it of s.items) {
      if (it.ai?.state === "working") it.ai = { ...it.ai, state: "error", msg: "Stopped when the Closet restarted. Press Fill in again." };
      if (it.review?.state === "working") it.review = { ...it.review, state: "error", msg: "Stopped when the Closet restarted. Press Ask AI again." };
      if (it.statsCheck?.state === "working") it.statsCheck = { state: "error", msg: "Stopped when the Closet restarted.", at: it.statsCheck.at };
      for (const ph of it.photos || []) if (ph.cut === "working") { ph.cut = false; ph.cutMsg = "Stopped when the Closet restarted. Press Remove background again."; }
    }
    return s;
  }
  function save() {
    clearTimeout(saveT);
    saveT = setTimeout(() => {
      const tmp = FILE + ".tmp";
      try { fs.writeFileSync(tmp, JSON.stringify(st, null, 1)); fs.renameSync(tmp, FILE); } catch (e) { log("save failed", e.message); }
    }, 80);
  }
  function changed() { save(); clearTimeout(pushT); pushT = setTimeout(push, 60); }
  function push() { const s = "event: state\ndata: " + JSON.stringify(view()) + "\n\n"; for (const r of sse) { try { r.write(s); } catch { sse.delete(r); } } }
  const flush = () => { clearTimeout(saveT); try { fs.writeFileSync(FILE + ".tmp", JSON.stringify(st, null, 1)); fs.renameSync(FILE + ".tmp", FILE); } catch {} };
  // one copy of the data file and the keys a day (backups/ in the data folder, the newest 14)
  let backupDay = "";
  function dailyBackup() { const d = now().toISOString().slice(0, 10); if (d === backupDay || !st.items.length) return; backupDay = d; flush(); backupData(dataDir, "daily-" + d, 14); }
  // nothing under way that a restart would cut short: no post, sign-in window, fill-in or background removal
  const idle = () => !running && !queue.length && !busy.size && !photosPending && !st.items.some((it) => it.ai?.state === "working" || it.review?.state === "working" || (it.photos || []).some((p) => p.cut === "working"));

  // signed in on this computer: a sign-in finished once, and no job has found it signed out since (st.signedOut)
  function signedIn(p) { return !st.signedOut?.[p] && fs.existsSync(path.join(browserDir(p), "account.json")); }
  function lostSignIn(p, why) { if (!st.signedOut[p]) { st.signedOut[p] = { at: now().toISOString(), why: String(why || "").slice(0, 200) }; notify(`Sign in to ${PLATFORM[p].name} again`, "The Closet was signed out. Open it on your computer and press Sign in.", { tags: ["key"] }); changed(); } }
  function view() {
    const c = cut.info();
    return {
      items: st.items, settings: st.settings, unmatched: st.unmatched, totals: totals(st.items, now().getTime()),
      info: {
        ai: { ready: brain.ready(), ...(brain.info ? brain.info() : { provider: "claude", model: MODEL }) }, cutout: c, mail: mailStatus, windows: canShowWindows(), cloud, app: appInfo(),
        platforms: Object.fromEntries(PLATFORMS.map((p) => [p, { mode: st.settings.modes[p], modes: MODES[p], signedIn: signedIn(p) && !st.signedOut[p], signedOut: st.signedOut[p] || null, refused: !!st.refused[p], signin: signins[p] || null }])),
        browser: browser.info(), nextSerial: serialOf(st.settings.prefix, st.seq + 1, now()),
        posting: running ? { itemId: running.itemId, platform: running.platform } : null, queue: queue.length, imports,
        auto: { statsAt: st.autoRan.stats || null, reviewsToday: st.autoRan.reviewDay === now().toISOString().slice(0, 10) ? st.autoRan.reviews || 0 : 0 },
      },
    };
  }
  const find = (iid) => st.items.find((x) => x.id === iid);
  function put(it) { stamp(it); const i = st.items.findIndex((x) => x.id === it.id); if (i >= 0) st.items[i] = it; changed(); return it; }
  // when each listing went live (liveAt, cleared when it comes down, so a relist counts afresh) and when the item was
  // first listed anywhere (listedAt, kept): Insights counts days on the market from these
  function stamp(it) {
    for (const p of PLATFORMS) {
      const s = it.platforms[p]; if (!s) continue;
      if (s.state === "live" && !s.liveAt) { s.liveAt = s.at || now().toISOString(); s.price = it.price ?? null; } // went up at this price
      if (s.state !== "delist" && s.downAt) s.downAt = null;
      if (s.state !== "live" && s.priceDue != null) s.priceDue = null;
      else if (["off", "removed"].includes(s.state) && s.liveAt) s.liveAt = null;
    }
    const first = PLATFORMS.map((p) => it.platforms[p]?.liveAt).filter(Boolean).sort()[0];
    if (first && (!it.listedAt || first < it.listedAt)) it.listedAt = first;
  }
  function logTo(it, what) { it.log.push({ at: now().toISOString(), what }); if (it.log.length > 60) it.log.splice(0, it.log.length - 60); }
  const photoPath = (pid, kind = "") => path.join(PHOTOS, pid + kind);
  // what a marketplace gets: the piece on soft white when there is one; flaw and tag photos as taken
  const postPhoto = (p) => (roleOf(p) === "item" && fs.existsSync(photoPath(p.id, "-studio.jpg")) ? photoPath(p.id, "-studio.jpg") : photoPath(p.id, ".jpg"));

  // ---------------------------------------------------------------- photos
  function sniff(buf) {
    if (buf[0] === 0xff && buf[1] === 0xd8) return "jpg";
    if (buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
    if (buf.slice(0, 4).toString() === "RIFF" && buf.slice(8, 12).toString() === "WEBP") return "webp";
    return null;
  }
  async function addPhoto(iid, buf, role = "item", { imported = false } = {}) {
    if (!PHOTO_ROLES.includes(role)) throw Object.assign(new Error("A photo shows the piece (item), a flaw or a tag."), { status: 400 });
    const kind = sniff(buf);
    if (!kind) throw Object.assign(new Error("That isn't a JPEG, PNG or WebP photo."), { status: 415 });
    let jpg = buf;
    if (kind !== "jpg") { const sharp = await cut.sharpOnly(); if (sharp) jpg = await sharp(buf).flatten({ background: "#ffffff" }).jpeg({ quality: 90 }).toBuffer(); }
    // looked up only now, after every wait: an edit made while the photo uploaded is kept
    const it = find(iid);
    if (!it) throw Object.assign(new Error("No such item."), { status: 404 });
    if (it.photos.length >= MAX_PHOTOS) throw Object.assign(new Error(`Up to ${MAX_PHOTOS} photos an item.`), { status: 409 });
    const pid = id("ph_");
    fs.writeFileSync(photoPath(pid, ".jpg"), jpg);
    // cut: true (done), false (failed: msg says why), "working", or null (a flaw or tag photo: kept as taken)
    it.photos.push({ id: pid, cut: role === "item" && !imported ? "working" : null, kind: jpg === buf ? kind : "jpg", role, note: "", ...(imported ? { imported: true } : {}) });
    if (role !== "item") it.photosChanged = now().toISOString(); // a new tag or flaw photo: worth filling in again
    // the cover is the piece: a tag or flaw photo is the cover only until the first photo of the piece arrives
    const cover = it.photos.find((p) => p.id === it.cover);
    if (!cover || (roleOf(cover) !== "item" && role === "item")) it.cover = pid;
    it.updated = now().toISOString();
    put(it);
    if (imported) return pid;
    if (role === "item") cutLater(it.id, pid);
    autoFillSoon(it.id);
    return pid;
  }
  // what a photo shows, and its note. Becoming the piece: its background comes off (again, if it was cut before).
  function setPhoto(it, pid, body) {
    const p = it.photos.find((x) => x.id === pid);
    if (!p) throw Object.assign(new Error("No such photo."), { status: 404 });
    if ("note" in body) p.note = photoNote(body.note);
    if ("role" in body) {
      if (!PHOTO_ROLES.includes(body.role)) throw Object.assign(new Error("A photo shows the piece (item), a flaw or a tag."), { status: 400 });
      const was = roleOf(p); p.role = body.role;
      if (body.role !== "item" && was !== body.role) { it.photosChanged = now().toISOString(); autoFillSoon(it.id); }
      if (was === "item" && body.role !== "item") { p.cutKept = p.cut === true; if (p.cut !== "working") p.cut = null; }
      else if (was !== "item" && body.role === "item") {
        if (p.cutKept && fs.existsSync(photoPath(pid, "-cut.png"))) p.cut = true;
        else if (p.cut !== "working") { p.cut = "working"; cutLater(it.id, pid); }
      }
      const cover = it.photos.find((x) => x.id === it.cover);
      if (cover === p && body.role !== "item") { const first = it.photos.find((x) => roleOf(x) === "item"); if (first) it.cover = first.id; }
      else if (cover && roleOf(cover) !== "item" && body.role === "item") it.cover = pid;
    }
    it.updated = now().toISOString();
    return put(it);
  }
  async function cutLater(iid, pid) {
    const r = await cut.cut(photoPath(pid, ".jpg"), photoPath(pid)).catch((e) => ({ ok: false, msg: e.message }));
    const it = find(iid); if (!it) return;
    const p = it.photos.find((x) => x.id === pid); if (!p) return;
    if (roleOf(p) !== "item") { p.cutKept = !!r.ok; p.cut = null; p.v = Date.now(); put(it); return; } // it became a flaw or tag photo meanwhile
    p.cut = r.ok ? true : false; p.cutMsg = r.ok ? "" : r.msg; p.v = Date.now();
    if (r.doubt) p.cutDoubt = true; else delete p.cutDoubt;
    // a cut-out judged wrong leaves no old one behind (the photo is shown as taken)
    if (!r.ok && r.bad) for (const k of ["-cut.png", "-studio.jpg"]) fs.rmSync(photoPath(pid, k), { force: true });
    p.studio = fs.existsSync(photoPath(pid, "-studio.jpg")); // the copy kit and posts use it only when it exists
    put(it);
  }
  function dropPhoto(it, pid) {
    const i = it.photos.findIndex((p) => p.id === pid);
    if (i < 0) return false;
    it.photos.splice(i, 1);
    for (const k of [".jpg", "-cut.png", "-studio.jpg"]) fs.rmSync(photoPath(pid, k), { force: true });
    if (it.cover === pid) it.cover = (it.photos.find((p) => roleOf(p) === "item") || it.photos[0])?.id || null;
    if (it.status === "ready" && !readyCheck(it).ok) it.status = "draft";
    put(it); return true;
  }

  // ---------------------------------------------------------------- AI (ChatGPT, OpenAI or Claude: server/ai.js)
  async function fill(iid) {
    const it0 = find(iid);
    if (!it0) throw Object.assign(new Error("No such item."), { status: 404 });
    if (!it0.photos.length) throw Object.assign(new Error("Add a photo first."), { status: 409 });
    if (filling.has(iid)) return;
    if (!brain.ready()) throw Object.assign(new Error("Connect ChatGPT in Settings first: then it fills this in."), { status: 409, need: "ai" });
    filling.add(iid);
    it0.ai = { ...it0.ai, state: "working", msg: "", need: "", at: now().toISOString() }; put(it0);
    try {
      // the original photos: labels and tags read best before the cut-out
      const photos = orderedPhotos(it0).map((p) => ({ path: photoPath(p.id, ".jpg"), mime: "image/jpeg", role: roleOf(p), note: p.note || "" }));
      const hint = {}; for (const k of it0.edited) hint[k] = it0[k];
      const r = await brain.fill(photos, hint);
      const it = find(iid); if (!it) return;
      put(applyFill(it, r.fill, now().toISOString(), AI_NAME[r.provider] || "AI"));
      if (st.settings.auto.comps && !(it.soldComps?.at && now() - Date.parse(it.soldComps.at) < 864e5)) lookComps(it.id).catch(() => {});
      log(`filled ${it.serial} (${r.usage.input} in, ${r.usage.output} out, ${r.usage.searches} searches)`);
    } catch (e) {
      const it = find(iid); if (!it) return;
      it.ai = { ...it.ai, state: "error", msg: aiError(e), need: aiNeedsSignIn(e) ? "ai" : "", at: now().toISOString() }; put(it);
    } finally { filling.delete(iid); }
  }

  // the AI's deeper look (Insights › Ask AI): why it hasn't sold and what to change
  async function review(iid, auto = false) {
    const it0 = find(iid);
    if (!it0) throw Object.assign(new Error("No such item."), { status: 404 });
    if (!it0.photos.length) throw Object.assign(new Error("Add a photo first."), { status: 409 });
    if (!brain.ready() || !brain.review) throw Object.assign(new Error("Connect ChatGPT in Settings first: then it can look at this listing."), { status: 409, need: "ai" });
    if (reviewing.has(iid)) return;
    reviewing.add(iid);
    it0.review = { ...(it0.review || {}), state: "working", msg: "", need: "", started: now().toISOString() }; put(it0);
    try {
      const ins = insights(it0, { now: now().getTime(), items: st.items });
      const photos = orderedPhotos(it0).map((p) => ({ path: photoPath(p.id, ".jpg"), mime: "image/jpeg", role: roleOf(p), note: p.note || "" }));
      const r = await brain.review(photos, reviewBrief(it0, ins));
      const it = find(iid); if (!it) return;
      applyReview(it, r.review, now().toISOString(), AI_NAME[r.provider] || "AI");
      logTo(it, `Looked over by ${AI_NAME[r.provider] || "AI"}` + (auto ? " (Autopilot)" : "") + (it.review.price ? ` · suggests $${it.review.price}` : ""));
      put(it);
      if (auto) notify(`New advice: ${it.title || it.serial}`, it.review.summary, { tags: ["bulb"], itemId: it.id });
      log(`reviewed ${it.serial} (${r.usage?.input || 0} in, ${r.usage?.output || 0} out, ${r.usage?.searches || 0} searches)`);
    } catch (e) {
      const it = find(iid); if (!it) return;
      it.review = { ...(it.review || {}), state: "error", msg: aiError(e), need: aiNeedsSignIn(e) ? "ai" : "" }; put(it);
    } finally { reviewing.delete(iid); }
  }

  // the helper reads views, likes and offers from your live listings (headless, with your signed-in profile)
  // quiet (Autopilot): no error when there's nothing to read, and a listing already being read is skipped
  function checkStats(it, quiet = false) {
    const live = PLATFORMS.filter((p) => ["live", "delist"].includes(it.platforms[p].state) && it.platforms[p].url
      && !queue.some((j) => j.itemId === it.id && j.platform === p && j.mode === "stats"));
    if (!live.length) { if (quiet) return []; throw Object.assign(new Error("It isn't live anywhere with a saved link yet."), { status: 409 }); }
    if (cloud) throw Object.assign(new Error("Reading the numbers needs the Closet running on your computer. Type them in instead."), { status: 409 });
    it.statsCheck = { state: "working", msg: `Reading ${live.map((p) => PLATFORM[p].name).join(" and ")}…`, at: now().toISOString(), left: live.length, found: 0, ...(quiet ? { quiet: true } : {}) };
    put(it);
    for (const p of live) queue.push({ itemId: it.id, platform: p, mode: "stats", url: it.platforms[p].url });
    next();
    return live;
  }
  function onStats(job, m) {
    const it = find(job.itemId); if (!it) return;
    const c = it.statsCheck || { state: "working", left: 1, found: 0 };
    if (m.state === "stats") {
      const nums = Object.fromEntries(["views", "likes", "offers"].filter((k) => Number.isInteger(m[k])).map((k) => [k, m[k]]));
      if (Object.keys(nums).length && statsEntry(it, job.platform, { ...nums, by: "helper" }, now().toISOString()).ok) c.found++;
      if (m.page === "sold" || m.page === "gone") pageSays(it, job.platform, m.page);
      return put(it);
    }
    if (m.state === "needs" && m.code === "signin") lostSignIn(job.platform, m.msg);
    if (!["closed", "error", "needs"].includes(m.state) || c.done?.includes(job.platform)) return;
    c.done = [...(c.done || []), job.platform];
    c.left = Math.max(0, (c.left || 1) - 1);
    if (m.state !== "closed") c.problem = m.code === "no-browser" ? "The posting browser isn't set up yet: Settings sets it up" : m.msg || "";
    // Autopilot's daily read: a page with no numbers (Grailed shows few) isn't worth a warning every day
    if (!c.left && c.quiet && !c.found) Object.assign(c, { state: "done", at: now().toISOString(), msg: "" });
    else if (!c.left) Object.assign(c, { state: c.found ? "done" : "error", at: now().toISOString(),
      msg: c.found ? `Read the numbers from ${c.found} marketplace${c.found === 1 ? "" : "s"}.` : `Couldn't find the numbers on the page${c.problem ? ": " + c.problem : ""}. Type them in instead.` });
    it.statsCheck = c; put(it);
  }

  // the helper found a listing page that says sold, or is gone. A listing you were to take down that's gone: it's
  // down. Anything else: you confirm (one tap on the home page), since a page can say "sold" about something else.
  function pageSays(it, p, what) {
    const s = it.platforms[p], name = PLATFORM[p].name;
    if (s.state === "delist" && what === "gone") { Object.assign(s, { state: "removed", msg: "", at: now().toISOString() }); logTo(it, `Taken down on ${name} (its page is gone)`); return; }
    if (it.status === "sold" || s.state !== "live") return;
    const uid = `page:${it.id}:${p}`;
    if (st.unmatched.some((u) => u.id === uid)) return;
    st.unmatched.unshift({ id: uid, where: p, page: what, subject: what === "sold" ? `Your ${name} listing page says it's sold` : `Your ${name} listing page is gone`,
      price: Number(it.price) || null, at: now().toISOString(), candidates: [it.id] });
    st.unmatched = st.unmatched.slice(0, 30);
    notify(what === "sold" ? `Sold on ${name}? ${it.title || it.serial}` : `${name} listing gone: ${it.title || it.serial}`,
      what === "sold" ? "Its listing page says sold. Open the Closet to confirm." : "Its listing page is gone (sold or taken down?). Open the Closet to check.", { tags: ["warning"], itemId: it.id });
  }

  // ---------------------------------------------------------------- autopilot
  const fillTimers = new Map();
  // fills in an item a few seconds after its last photo: never filled in, or a new tag or flaw photo since (only
  // before it's listed: a new price on a live listing would differ from the marketplaces')
  function autoFillSoon(iid) {
    if (st.settings.autoFill === false || autoFillWait == null || !brain.ready()) return;
    clearTimeout(fillTimers.get(iid));
    fillTimers.set(iid, setTimeout(() => {
      fillTimers.delete(iid);
      const it = find(iid); if (!it || !it.photos.length || filling.has(iid) || ["listed", "sold", "archived"].includes(it.status)) return;
      const a = it.ai?.state || "idle";
      if (a === "idle" || (a === "done" && it.photosChanged && it.photosChanged > it.ai.at)) fill(iid).catch(() => {});
    }, autoFillWait));
  }
  // a message on your phone (ntfy): topic, or a full https URL of your own ntfy server's topic
  async function notify(title, message, { tags = [], itemId = null } = {}) {
    const to = String(st.settings.auto?.notify || "").trim();
    if (!to) return false;
    const m = /^(https:\/\/[^/]+)\/([A-Za-z0-9_-]{1,64})$/.exec(to);
    const base = m ? m[1] : "https://ntfy.sh", topic = m ? m[2] : to;
    try {
      const r = await fetchImpl(base + "/", { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ topic, title: String(title).slice(0, 120), message: String(message || " ").slice(0, 1000), tags, priority: tags.includes("moneybag") ? 4 : 3 }) });
      if (!r.ok) throw new Error("HTTP " + r.status);
      return true;
    } catch (e) { log("notify failed:", e.message); return false; }
  }
  // the 15-minute round: the day's reads of the live listings, and the AI's look at slow ones
  async function tick() {
    const a = st.settings.auto, t = now(), out = { stats: 0, reviews: 0 };
    if (a.stats && !cloud && (!st.autoRan.stats || t - Date.parse(st.autoRan.stats) >= 22 * 3600e3)) {
      st.autoRan.stats = t.toISOString();
      for (const it of st.items) if (["listed", "sold"].includes(it.status)) { try { if (checkStats(it, true).length) out.stats++; } catch {} }
    }
    out.down = dueTakeDowns(); // also after a restart
    // new listings you made on the marketplaces themselves come in once a day
    out.imports = 0;
    runImports(); // one that waited for a busy marketplace
    for (const p of PLATFORMS) if (st.importMore[p] && !cloud && canShowWindows() && signedIn(p)) resumeImport(p); // the rest of a shop, after a restart
    // Vinted only when you press Bring in my listings: its rules are the strictest about tools reading it
    if (a.importDaily && !cloud && canShowWindows()) for (const p of PLATFORMS.filter((x) => x !== "vinted")) {
      const lastAt = st.autoRan.imported?.[p];
      if (signedIn(p) && !st.importMore[p] && (!lastAt || t - Date.parse(lastAt) >= 22 * 3600e3)) { try { importFrom(p, "daily"); out.imports++; } catch {} }
    }
    // price cuts: a question (one tap) or, if you chose it, by itself; only after a week listed and a week since the
    // last change, never under your lowest price, never more than CUT_MAX% at once by itself
    out.cuts = 0; out.asked = 0;
    if (a.cuts !== "off") {
      const day = t.toISOString().slice(0, 10);
      if (st.autoRan.cutDay !== day) Object.assign(st.autoRan, { cutDay: day, cuts: 0 });
      for (const it of st.items) {
        if (it.status !== "listed") continue;
        const ins = insights(it, { now: t.getTime(), items: st.items }), sg = ins.suggestion;
        if (sg.action !== "drop" || !sg.price || ins.days.listed < 7 || (ins.days.sincePrice ?? 99) < 7 || (ins.floor && sg.price < ins.floor)) continue;
        if (a.cuts === "auto" && sg.pct <= CUT_MAX && st.autoRan.cuts < a.cutsPerDay) {
          const old = it.price; st.autoRan.cuts++; out.cuts++;
          cutTo(it, sg.price, "Autopilot");
          notify(`Price cut: ${it.title || it.serial}`, `${fmt$(old)} → ${fmt$(sg.price)}. ${sg.title}.`, { tags: ["chart_with_downwards_trend"], itemId: it.id });
        } else if (!it.cutAsk || Number(it.cutAsk.price) !== Number(sg.price)) {
          it.cutAsk = { price: sg.price, from: it.price, pct: sg.pct, why: sg.title, at: t.toISOString() }; put(it); out.asked++;
          notify(`Cut ${it.title || it.serial} to ${fmt$(sg.price)}?`, `${sg.title}. One tap in the Closet.`, { tags: ["chart_with_downwards_trend"], itemId: it.id });
        }
      }
    }
    // what similar pieces sold for: once a week per item, a few a round, one at a time
    out.comps = 0;
    if (a.comps) {
      const due = st.items.filter((it) => ["listed", "ready"].includes(it.status) && queryFor(it) && it.soldComps?.state !== "working"
        && !(it.soldComps?.at && t - Date.parse(it.soldComps.at) < 7 * 864e5) && !(it.soldComps?.state === "error" && it.soldComps.tried && t - Date.parse(it.soldComps.tried) < 864e5)).slice(0, 3);
      for (const it of due) { out.comps++; await lookComps(it.id).catch(() => {}); const x = find(it.id); if (x?.soldComps?.state === "error") { x.soldComps.tried = t.toISOString(); } }
    }
    if (a.review && brain.ready() && brain.review) {
      const day = t.toISOString().slice(0, 10);
      if (st.autoRan.reviewDay !== day) Object.assign(st.autoRan, { reviewDay: day, reviews: 0 });
      for (const it of st.items) {
        if (st.autoRan.reviews >= a.reviewsPerDay) break;
        if (it.status !== "listed" || reviewing.has(it.id) || it.review?.state === "working" || !it.photos.length) continue;
        if (it.review?.at && t - Date.parse(it.review.at) < 7 * 864e5) continue;
        if (!["watch", "slow", "stale"].includes(insights(it, { now: t.getTime(), items: st.items }).stage)) continue;
        st.autoRan.reviews++; out.reviews++;
        review(it.id, true).catch(() => {});
      }
    }
    changed();
    return out;
  }
  let tickTimer = null, firstTick = null;

  // ---------------------------------------------------------------- your live listings follow the Closet
  // A price change here (yours, or Autopilot's cut) goes to each live listing: Depop and Grailed by the helper (in a
  // small window, your signed-in profile), Vinted too with "Vinted prices too" on; otherwise, or when the helper
  // can't, you change it there and press Done.
  const priceTimers = new Map(); let downTimer = null;
  const waitWords = () => { const m = Math.max(1, Math.round(takeDownWait / 60000)); return `${m} minute${m === 1 ? "" : "s"}`; };
  function syncPricesSoon(iid, wait = priceWait) { clearTimeout(priceTimers.get(iid)); priceTimers.set(iid, setTimeout(() => { priceTimers.delete(iid); syncPrices(iid); }, wait)); }
  function syncPrices(iid) {
    const it = find(iid); if (!it || it.status === "sold" || !(Number(it.price) > 0)) return;
    for (const p of PLATFORMS) {
      const s = it.platforms[p]; if (s.state !== "live") continue;
      for (let i = queue.length - 1; i >= 0; i--) if (queue[i].itemId === it.id && queue[i].platform === p && queue[i].mode === "reprice") queue.splice(i, 1);
      if (Number(s.price) === Number(it.price)) { if (s.priceDue != null) Object.assign(s, { priceDue: null, msg: "" }); continue; }
      const name = PLATFORM[p].name;
      // Vinted bans listing tools, so its prices are changed by the helper only with its own switch on (Settings › Autopilot)
      const byHelper = st.settings.auto.prices && (p === "vinted" ? st.settings.auto.vintedPrices : st.settings.modes[p] !== "kit") && s.url && canShowWindows() && signedIn(p);
      s.priceDue = it.price;
      s.msg = byHelper ? `Changing the price to ${fmt$(it.price)} on ${name}…` : `Change the price to ${fmt$(it.price)} on ${name}, then press Done.`;
      if (byHelper) queue.push({ itemId: it.id, platform: p, mode: "reprice", url: s.url, price: it.price });
    }
    put(it); next();
  }
  // a sold item's other listings come down by themselves after a short wait (time to undo a wrong sale)
  function planTakeDown(it) {
    if (!st.settings.auto.takeDown) return;
    let any = false;
    for (const p of PLATFORMS) {
      const s = it.platforms[p];
      if (s.state !== "delist" || s.downAt || st.settings.modes[p] === "kit" || !s.url || !canShowWindows() || !signedIn(p) || (s.downTries || 0) >= 2) continue;
      s.downAt = new Date(now().getTime() + takeDownWait).toISOString();
      s.msg = `Coming down by itself in ${waitWords()} (Autopilot). Undo the sale before then to keep it up.`;
      any = true;
    }
    if (any) { clearTimeout(downTimer); downTimer = setTimeout(dueTakeDowns, takeDownWait + 50); }
  }
  function takeDownNow(it, p) {
    const s = it.platforms[p];
    if (queue.some((j) => j.itemId === it.id && j.platform === p && j.mode === "delist")) return;
    Object.assign(s, { downAt: null, msg: "Taking it down…" });
    queue.push({ itemId: it.id, platform: p, mode: "delist", url: s.url });
  }
  function dueTakeDowns() {
    const t = now().getTime(); let n = 0;
    for (const it of st.items) if (it.status === "sold") for (const p of PLATFORMS) {
      const s = it.platforms[p];
      if (s.state === "delist" && s.downAt && Date.parse(s.downAt) <= t) { takeDownNow(it, p); put(it); n++; }
    }
    if (n) next();
    return n;
  }
  // what the helper said about a price change or a take-down
  function onEdit(job, m) {
    const it = find(job.itemId); if (!it) return;
    const s = it.platforms[job.platform], name = PLATFORM[job.platform].name;
    if (m.state === "needs" && m.code === "signin") lostSignIn(job.platform, m.msg);
    if (job.mode === "reprice") {
      if (m.state === "posting" || m.state === "review") s.msg = m.msg || s.msg;
      else if (m.state === "repriced") { Object.assign(s, { price: Number(m.price), msg: "" }); if (Number(s.priceDue) === Number(m.price)) s.priceDue = null; logTo(it, `Price on ${name} is now ${fmt$(m.price)}`); }
      else if (m.state === "closed") { if (s.priceDue != null) s.msg = `Did you save ${fmt$(s.priceDue)} on ${name}? If so, press Done.`; }
      else if (m.state === "needs" || m.state === "error") {
        s.priceDue = job.price;
        s.msg = `Couldn't change the price on ${name}${m.msg ? ` (${m.msg.replace(/\.$/, "")})` : ""}. Change it to ${fmt$(job.price)} there yourself, then press Done.`;
        notify(`Change the price on ${name}`, `${it.title || it.serial}: to ${fmt$(job.price)}. ${m.msg || ""}`, { tags: ["warning"], itemId: it.id });
      }
    } else {
      if (m.state === "posting") s.msg = m.msg || s.msg;
      else if (m.state === "removed") {
        Object.assign(s, { state: "removed", msg: "", downAt: null, at: now().toISOString() }); logTo(it, `Taken down on ${name} (Autopilot)`);
        notify(`Taken down on ${name}`, `${it.title || it.serial} is down on ${name}.`, { tags: ["white_check_mark"], itemId: it.id });
      } else if (m.state === "needs" || m.state === "error") {
        Object.assign(s, { downAt: null, downTries: (s.downTries || 0) + 1, msg: `${m.msg || "Couldn't take it down."} Press Take down to open it, delete it there, then press It's down.` });
        notify(`Take it down on ${name} yourself`, `${it.title || it.serial} sold. ${m.msg || ""}`, { tags: ["warning"], itemId: it.id });
      }
    }
    s.at = now().toISOString(); put(it);
  }
  // after a sign-in: what was waiting for it runs now
  function resumeAfterSignIn(p) {
    for (const it of st.items) {
      const s = it.platforms[p];
      if (s.state === "live" && s.priceDue != null) syncPricesSoon(it.id, 1000);
      if (s.state === "delist" && !s.downAt && it.status === "sold") planTakeDown(it);
    }
  }
  // ---------------------------------------------------------------- Import: what's already up on your accounts
  // The helper reads your own shop on each marketplace (post.mjs importShop) and sends back every listing the Closet
  // doesn't know yet. Each one becomes an item (its words, price and photos), or joins the item it already is (the same
  // piece posted on another marketplace: same title words, brand, size and price). A shop listing the Closet has as
  // live that's no longer in the shop gets its page read (sold? gone?). Runs after your first sign-in, then daily.
  const imports = {}; // marketplace → { state: waiting|working|done|needs|error, msg, at, read, added, linked, sold }
  const importQ = [];
  const moreTimers = {}; // marketplace → the timer for its next batch
  const IMPORT_BATCHES = 20; // at most this many batches in one go (a safety net: each batch reads only listings not read yet)
  const canonListing = (p, u) => { const re = new RegExp(PLATFORM_LISTING[p]); return (String(u || "").split(/[?#]/)[0].match(re)?.[0] || "").replace(/\/$/, ""); };
  function importFrom(p, why = "you", more = false) {
    if (cloud || !canShowWindows()) throw Object.assign(new Error("Bringing in listings needs the Closet running on your computer."), { status: 409 });
    if (!signedIn(p)) throw Object.assign(new Error(`Sign in to ${PLATFORM[p].name} first.`), { status: 409 });
    if (importQ.includes(p) || imports[p]?.state === "working") return imports[p];
    clearTimeout(moreTimers[p]); delete moreTimers[p];
    // the run of batches: what it already read (so the next batch never reads it again), saved so a restart goes on
    if (!more || !st.importMore[p]) st.importMore[p] = { seen: [], batches: 0, why };
    const was = more && imports[p] ? imports[p] : null;
    imports[p] = { state: "waiting", msg: `Waiting to read your ${PLATFORM[p].name} shop…`, at: now().toISOString(), read: was?.read || 0, added: was?.added || 0, linked: was?.linked || 0, sold: was?.sold || 0, why };
    importQ.push(p); changed(); setTimeout(runImports, 0);
    return imports[p];
  }
  function runImports() {
    const i = importQ.findIndex((p) => !busy.has(p) && !queue.some((j) => j.platform === p)); if (i < 0) return; // take-downs and price changes go first
    const p = importQ.splice(i, 1)[0]; busy.add(p);
    const name = PLATFORM[p].name, im = imports[p];
    Object.assign(im, { state: "working", msg: `Reading your ${name} shop…`, at: now().toISOString() });
    const known = [...st.items.map((it) => it.platforms[p]?.url).filter(Boolean), ...(st.ignored[p] || []), ...(st.importMore[p]?.seen || [])];
    fs.mkdirSync(JOBS, { recursive: true });
    const jf = path.join(JOBS, `import-${p}-${crypto.randomBytes(4).toString("hex")}.json`);
    fs.writeFileSync(jf, JSON.stringify({ platform: p, mode: "import", headless: true, known, shop: st.settings.shops[p] || "" }));
    const child = spawnImpl(process.execPath, [postScript, jf], { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    let buf = "", last = null;
    child.stdout.on("data", (d) => {
      buf += d; let k;
      while ((k = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, k); buf = buf.slice(k + 1);
        let m; try { m = JSON.parse(line); } catch { continue; }
        last = m;
        try { onImport(p, m); } catch (e) { log("import: " + e.message); }
      }
    });
    child.stderr.on("data", () => {});
    child.on("error", (e) => { last = { state: "error", msg: e.message }; });
    child.on("close", () => {
      fs.rmSync(jf, { force: true }); busy.delete(p);
      if (!last || !["done", "needs", "error"].includes(last.state)) onImport(p, { state: "error", msg: "The helper stopped." });
      // more of the shop to read: the next batch in a few minutes (take-downs and price changes go first in between);
      // after a restart, tick() goes on with it
      if (im.more && st.importMore[p]) moreTimers[p] = setTimeout(() => { delete moreTimers[p]; resumeImport(p); }, importGapMs);
      setTimeout(() => { next(); runImports(); }, 500);
    });
    changed();
  }
  function resumeImport(p) {
    const ch = st.importMore[p]; if (!ch || moreTimers[p] || importQ.includes(p) || imports[p]?.state === "working") return false;
    try { importFrom(p, ch.why === "you" ? "more" : ch.why || "more", true); return true; } catch { return false; }
  }
  function onImport(p, m) {
    const im = imports[p], name = PLATFORM[p].name, ch = st.importMore[p];
    // every listing this run read or passed over: the next batch skips it
    const u = canonListing(p, m.state === "found" ? m.listing?.url : m.state === "skip" ? m.url : "");
    if (u && ch && !ch.seen.includes(u) && ch.seen.length < 5000) ch.seen.push(u);
    if (m.state === "skip") return;
    if (m.state === "posting") { im.msg = m.msg || im.msg; return changed(); }
    if (m.state === "shop") {
      im.total = (m.links || []).length;
      // listings the Closet has live there that the shop no longer shows: read their pages (sold? gone?)
      const inShop = new Set((m.links || []).map((u) => canonListing(p, u)));
      if (inShop.size && m.own) for (const it of st.items) { // only your seller page is sure to show all of yours
        const s = it.platforms[p];
        if (it.status !== "sold" && s?.state === "live" && s.url && !inShop.has(canonListing(p, s.url))) checkStats(it, true);
      }
      im.msg = `Found ${inShop.size} listing${inShop.size === 1 ? "" : "s"} in your ${name} shop. Reading the new ones…`;
      return changed();
    }
    if (m.state === "found") { addFound(p, m.listing || {}); return; }
    if (m.state === "needs" && m.code === "signin") lostSignIn(p, m.msg);
    // a shop it found another way and confirmed is yours (a listing had your Edit button): kept for next time. Your
    // seller page isn't kept (it's found the sure way each time); a link you pasted yourself is never thrown away
    if (m.state === "done" && m.shop && !m.own && !st.settings.shops[p]) { st.settings.shops[p] = m.shop; st.shopAuto[p] = true; }
    if (m.state === "needs" && m.code === "shop" && st.shopAuto[p]) { delete st.settings.shops[p]; delete st.shopAuto[p]; } // not yours after all: found again next time
    if (["done", "needs", "error"].includes(m.state)) {
      if (ch && m.state === "done" && m.more) ch.batches++;
      const more = m.state === "done" && !!m.more && !!ch && ch.batches < IMPORT_BATCHES;
      im.more = more; m = { ...m, more };
      if (!more) delete st.importMore[p];
      const bits = [im.added && `${im.added} new item${im.added === 1 ? "" : "s"}`, im.linked && `${im.linked} matched to items you had`, im.sold && `${im.sold} sold or gone, left out`].filter(Boolean);
      Object.assign(im, { state: m.state, at: now().toISOString(), msg: m.state === "done" ? (bits.length ? `${name}: ${bits.join(", ")}${m.more ? " so far. Reading the rest in a few minutes…" : "."}` : m.more ? `${name}: reading more of your shop in a few minutes…` : `${name}: everything in your shop is already here.`) : m.msg || "It didn't work. Try again." });
      st.autoRan.imported = { ...(st.autoRan.imported || {}), [p]: now().toISOString() };
      if (m.state === "done" && !m.more && im.added + im.linked && im.why !== "you") notify(`Brought in from ${name}`, im.msg, { tags: ["inbox_tray"] });
      changed();
    }
  }
  function addFound(p, L) {
    const im = imports[p], name = PLATFORM[p].name, url = canonListing(p, L.url);
    if (!url || !L.title) return;
    if (L.sold || L.gone) { im.sold++; return changed(); }
    if (st.items.some((it) => canonListing(p, it.platforms[p]?.url) === url)) return;
    im.read++;
    const at = now().toISOString(), ref = refOf(p, url);
    // the same piece, already here (posted elsewhere, or added by hand): it joins that item
    let best = null, score = 0;
    for (const it of st.items) {
      if (["sold", "archived"].includes(it.status) || it.platforms[p].url) continue;
      const sc = listingMatch(it, L); if (sc > score) { best = it; score = sc; }
    }
    if (best && score >= MATCH_SURE) {
      Object.assign(best.platforms[p], { state: "live", url, ref, at, liveAt: at, msg: "", price: Number(L.price) || best.price || null }); // the price it shows there
      best.status = statusFromPlatforms(best);
      logTo(best, `Found in your ${name} shop`);
      if (!best.photos.length) fetchPhotos(best.id, L.photos);
      if (Number.isInteger(L.likes) || Number.isInteger(L.views)) statsEntry(best, p, { likes: L.likes ?? undefined, views: L.views ?? undefined, by: "helper" }, at);
      im.linked++; put(best); return;
    }
    if (st.items.length >= MAX_ITEMS) return;
    st.seq += 1;
    const it = fromListing(p, { ...L, url, ref }, { id: id("it_"), serial: serialOf(st.settings.prefix, st.seq, now()), at });
    if (L.currency && !/^usd$/i.test(L.currency)) logTo(it, `Its ${name} price is in ${String(L.currency).toUpperCase()}`);
    if (Number.isInteger(L.likes) || Number.isInteger(L.views)) statsEntry(it, p, { likes: L.likes ?? undefined, views: L.views ?? undefined, by: "helper" }, at);
    st.items.unshift(it); im.added++; changed();
    fetchPhotos(it.id, L.photos);
  }
  // the listing's own photos, downloaded one after another (kept as they are: they're what buyers see there). The ones
  // still to come are written on the item (pendingPhotos), so a restart or an update goes on where it stopped.
  let photoChain = Promise.resolve(), photosPending = 0;
  const PHOTO_MAX = 15 * 1024 * 1024;
  const publicHttps = (u) => { try { const x = new URL(u); return x.protocol === "https:" && !/^(localhost|0\.|10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[|.*\.local$|.*\.internal$)/i.test(x.hostname) && !/^\d+\.\d+\.\d+\.\d+$/.test(x.hostname); } catch { return false; } };
  const privateIp = (a) => { a = String(a).toLowerCase().replace(/^::ffff:/, "");
    return /^(0\.|10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|22[4-9]\.|2[3-5]\d\.)/.test(a) || a === "::" || a === "::1" || /^f[cd]|^fe[89ab]/.test(a); };
  // a public https address whose name leads to a public computer (never this one or one on its network)
  const safeUrl = async (u) => { if (!publicHttps(u)) return false; try { const a = await lookupImpl(new URL(u).hostname, { all: true }); return a.length > 0 && a.every((x) => !privateIp(x.address)); } catch { return false; } };
  async function getPhoto(u0) {
    let u = u0, r;
    for (let hop = 0; ; hop++) { // redirects one at a time, each checked before it's asked for
      if (!(await safeUrl(u))) return null;
      r = await fetchImpl(u, { redirect: "manual", headers: { "user-agent": "Mozilla/5.0 (Closet; your own listing photos)" }, signal: AbortSignal.timeout(30_000) });
      if (r.status < 300 || r.status >= 400) break;
      const to = r.headers?.get?.("location"); if (!to || hop >= 4) return null;
      u = new URL(to, u).href;
    }
    if (!r.ok) return null;
    if (Number(r.headers?.get?.("content-length")) > PHOTO_MAX) return null;
    if (!r.body?.getReader) { const b = Buffer.from(await r.arrayBuffer()); return b.length > PHOTO_MAX ? null : b; }
    const rd = r.body.getReader(), parts = []; let n = 0;
    for (;;) { const { done, value } = await rd.read(); if (done) break; n += value.length; if (n > PHOTO_MAX) { rd.cancel().catch(() => {}); return null; } parts.push(value); }
    return Buffer.concat(parts);
  }
  function fetchPhotos(iid, urls, resume = false) {
    const list = (urls || []).filter(publicHttps).slice(0, MAX_PHOTOS);
    const it0 = find(iid); if (!it0 || !list.length) return photoChain;
    if (!resume) { it0.pendingPhotos = [...new Set([...(it0.pendingPhotos || []), ...list])]; save(); }
    for (const u of list) {
      photosPending++;
      photoChain = photoChain.then(async () => {
        try {
          if (!find(iid)) return;
          const b = await getPhoto(u);
          if (b && find(iid)) await addPhoto(iid, b, "item", { imported: true });
        } catch (e) { log("import photo: " + String(e.message || e).slice(0, 120)); }
        finally {
          photosPending--;
          const it = find(iid); if (it?.pendingPhotos) { it.pendingPhotos = it.pendingPhotos.filter((x) => x !== u); if (!it.pendingPhotos.length) delete it.pendingPhotos; save(); }
        }
      });
    }
    return photoChain;
  }

  // what similar pieces sold for on Grailed (server/comps.js); saved on the item, shown in Insights
  const looking = new Set();
  async function lookComps(iid) {
    const it0 = find(iid); if (!it0 || looking.has(iid)) return;
    const q = queryFor(it0);
    if (!q) throw Object.assign(new Error("Add the brand or a title first."), { status: 409 });
    looking.add(iid);
    it0.soldComps = { ...(it0.soldComps || {}), state: "working", msg: "" }; put(it0);
    try {
      const r = await market.sold(q, { size: it0.size });
      const it = find(iid); if (!it) return;
      it.soldComps = { state: "done", source: "grailed", at: now().toISOString(), ...r }; put(it);
    } catch (e) {
      const it = find(iid); if (!it) return;
      it.soldComps = { ...(it.soldComps || {}), state: "error", msg: /Executable doesn't exist|playwright install|browserType\./i.test(String(e.message)) ? "The browser this needs isn't set up yet. Settings sets it up; then press Look it up again." : (String(e.message || "").split("\n")[0].slice(0, 160) || "Couldn't reach Grailed's search.") }; put(it);
    } finally { looking.delete(iid); }
  }
  // a price cut, by you (the one-tap question) or by Autopilot; the live listings follow
  function cutTo(it, price, by) {
    const old = it.price, r = applyEdit(it, { price }, now().toISOString());
    if (!r.ok) throw Object.assign(new Error(r.error), { status: 400 });
    r.item.cutAsk = null;
    logTo(r.item, `Price cut from ${fmt$(old)} to ${fmt$(price)}${by ? ` (${by})` : ""}`);
    put(r.item);
    syncPricesSoon(it.id, by === "Autopilot" ? 50 : priceWait);
    return r.item;
  }

  // ---------------------------------------------------------------- posting
  function publish(it, which) {
    const chk = readyCheck(it);
    if (!chk.ok) throw Object.assign(new Error("Still needs " + chk.miss.join(", ") + "."), { status: 409 });
    if (it.status === "sold" || it.status === "archived") throw Object.assign(new Error("This item is " + it.status + "."), { status: 409 });
    const list = (Array.isArray(which) && which.length ? which : PLATFORMS).filter((p) => PLATFORMS.includes(p));
    const out = [];
    for (const p of list) {
      const s = it.platforms[p];
      if (["live", "posting", "queued", "sold"].includes(s.state)) continue;
      const mode = st.settings.modes[p];
      if (mode === "kit") { Object.assign(s, { state: "review", need: "", msg: `Ready for you: save the photos, copy the words, post on ${PLATFORM[p].name}, then paste the listing's link here.`, at: now().toISOString() }); out.push(p); continue; }
      if (!canShowWindows()) { Object.assign(s, { state: "needs", need: "computer", msg: "Posting opens a browser on the computer the Closet runs on. Post from there, or post it yourself (copy & paste).", at: now().toISOString() }); out.push(p); continue; }
      // a marketplace that refuses the Closet's own window (found at sign-in): you post there yourself, copy & paste
      if (st.refused[p] && !signedIn(p)) { Object.assign(s, { state: "needs", need: "blocked", msg: `${PLATFORM[p].name} doesn't let the Closet's window in, so post it yourself: press Post it yourself and the Closet copies everything for you.`, at: now().toISOString() }); out.push(p); continue; }
      if (!signedIn(p)) { Object.assign(s, { state: "needs", need: "signin", msg: `Sign in to ${PLATFORM[p].name} first. Then press Post again.`, at: now().toISOString() }); out.push(p); continue; }
      Object.assign(s, { state: "queued", need: "", msg: "", at: now().toISOString() });
      queue.push({ itemId: it.id, platform: p, mode });
      out.push(p);
    }
    if (out.length) logTo(it, "Posting to " + out.map((p) => PLATFORM[p].name).join(", "));
    put(it);
    next();
    // how each one went, for the site to show (posting, waiting for you, or what's needed)
    return { platforms: out, results: out.map((p) => ({ platform: p, state: it.platforms[p].state, need: it.platforms[p].need || "", msg: it.platforms[p].msg || "" })) };
  }
  const FINAL = ["live", "needs", "error", "closed", "repriced", "removed"];
  const EDITS = ["reprice", "delist"]; // changes to your own live listing, by the helper
  function next() {
    if (running) return;
    const i = queue.findIndex((j) => !busy.has(j.platform));
    if (i < 0) return;
    const job = queue.splice(i, 1)[0];
    const it = find(job.itemId);
    const ps = it?.platforms[job.platform];
    if (!it || (job.mode === "reprice" && (it.status === "sold" || ps.state !== "live")) || (job.mode === "delist" && ps.state !== "delist")
      || (!["open", "stats", "reprice", "delist"].includes(job.mode) && (it.status === "sold" || ps.state !== "queued"))) return next();
    running = job; busy.add(job.platform);
    const listing = listingFor(job.platform, it, { ref: st.settings.showRef !== false });
    const photos = postingPhotos(it, PLATFORM[job.platform].photos).map(postPhoto);
    fs.mkdirSync(JOBS, { recursive: true });
    const jf = path.join(JOBS, `${it.id}-${job.platform}.json`);
    fs.writeFileSync(jf, JSON.stringify({ platform: job.platform, mode: job.mode, listing, photos, url: job.url, price: job.price, ...(job.mode === "stats" ? { headless: true } : EDITS.includes(job.mode) ? { background: true } : {}) }));
    if (!["stats", ...EDITS].includes(job.mode)) set(it.id, job.platform, { state: job.mode === "open" ? it.platforms[job.platform].state : "posting", msg: job.mode === "open" ? "Opened on your computer." : "Opening the sell page…" });
    const child = spawnImpl(process.execPath, [postScript, jf], { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    let buf = "", last = null, released = false;
    // the next post starts once this one has its answer, even if its window is still open (a security check to
    // solve, say); that marketplace's next post waits for the window to close, since a profile opens only once
    const release = () => {
      if (released) return; released = true;
      if (running === job) running = null;
      setTimeout(next, job.mode === "auto" || EDITS.includes(job.mode) ? paceMs() : 500); // by itself: never faster than a person
    };
    child.stdout.on("data", (d) => {
      buf += d; let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        let m; try { m = JSON.parse(line); } catch { continue; }
        last = m; if (job.mode === "stats") onStats(job, m); else if (EDITS.includes(job.mode)) onEdit(job, m); else onStep(job, m);
        if (FINAL.includes(m.state)) release();
      }
    });
    child.stderr.on("data", () => {});
    child.on("error", (e) => { last = { state: "error", msg: e.message }; });
    if (job.mode === "open") release(); // a window for you (to take a listing down): only its marketplace waits for it
    child.on("close", () => {
      fs.rmSync(jf, { force: true });
      if (job.mode === "stats") onStats(job, { state: last && FINAL.includes(last.state) ? "closed" : "error", msg: "The helper stopped." });
      else if (EDITS.includes(job.mode) && (!last || !FINAL.includes(last.state))) onEdit(job, { state: "error", msg: "The helper stopped." });
      else if (job.mode !== "open" && (!last || !FINAL.includes(last.state))) onStep(job, { state: "error", msg: "The helper stopped." });
      busy.delete(job.platform); setTimeout(runImports, 0); // an import that waited for this marketplace goes now
      if (released) setTimeout(next, 500); else release();
    });
  }
  function set(iid, p, patch) { const it = find(iid); if (!it) return null; Object.assign(it.platforms[p], patch, { at: now().toISOString() }); put(it); return it; }
  function onStep(job, m) {
    const it = find(job.itemId); if (!it) return;
    const s = it.platforms[job.platform];
    if (job.mode === "open") {
      // only showed you a page; if it couldn't, say so (the site then opens the link in your own browser)
      if (m.state === "error" || m.state === "needs") { Object.assign(s, { openFailed: true, msg: "The window couldn't open here. Press Take down again to open the listing in this browser." + (m.code === "no-browser" ? " (The posting browser is being set up.)" : "") }); put(it); if (m.code === "no-browser") browser.install(); }
      return;
    }
    if (m.code === "no-browser" && !job.retried) { // no Chrome and no Playwright Chromium yet: download it, then try this post again (once)
      Object.assign(s, { state: "posting", msg: "Setting up the posting browser (one time, a few minutes)…", at: now().toISOString() }); put(it);
      browser.install().then((ok) => {
        const cur = find(job.itemId); if (!cur || cur.status === "sold") return;
        const cs = cur.platforms[job.platform]; if (cs.state !== "posting") return;
        if (ok) { Object.assign(cs, { state: "queued", msg: "", at: now().toISOString() }); put(cur); queue.push({ itemId: job.itemId, platform: job.platform, mode: job.mode, retried: true }); next(); }
        else { Object.assign(cs, { state: "error", msg: browser.info().msg, at: now().toISOString() }); put(cur); }
      });
      return;
    }
    // sold meanwhile: only a listing that went up matters now (it has to come down); the rest would hide "Take down"
    if (it.status === "sold" && m.state !== "live") return;
    if (m.state === "live") {
      Object.assign(s, { state: "live", url: m.url || s.url, ref: refOf(job.platform, m.url) || s.ref, msg: "", at: now().toISOString() });
      if (it.status === "sold") { s.state = "delist"; s.msg = `Sold on ${PLATFORM[it.sold.where]?.name}: take this one down`; }
      logTo(it, "Live on " + PLATFORM[job.platform].name);
      it.status = statusFromPlatforms(it);
    } else if (m.state === "review" || m.state === "posting") Object.assign(s, { state: m.state, msg: m.msg || "" });
    else if (m.state === "needs") { Object.assign(s, { state: "needs", need: m.code || (/sign(ed)? in/i.test(m.msg || "") ? "signin" : "check"), msg: m.msg || "Needs you." }); if (s.need === "signin") lostSignIn(job.platform, m.msg); notify(`${PLATFORM[job.platform].name} needs you`, `${it.title || it.serial}: ${s.msg}`, { tags: ["warning"], itemId: it.id }); }
    else if (m.state === "closed") Object.assign(s, { state: "off", msg: "" });
    else if (m.state === "error") Object.assign(s, { state: "error", msg: m.code === "no-browser" ? "The posting browser couldn't start. Press Set up the posting browser in Settings, or post it yourself (copy & paste)." : m.msg || "It didn't work, for no reason the Closet could see. Press Try again." });
    s.at = now().toISOString();
    put(it);
  }
  const refOf = (p, url) => { const m = String(url || "").match(p === "depop" ? /\/products\/([^/?#]+)/ : /\/(?:listings|items)\/(\d+)/); return m ? m[1] : ""; };

  // ---------------------------------------------------------------- selling
  function sold(it, where, price, how) {
    const r = markSold(it, where, price, now().toISOString(), how); // one line in the history: "Sold on Grailed for $66 (from the sale e-mail)"
    if (!r.changed) return it;
    // a queued post for it is dropped
    for (let i = queue.length - 1; i >= 0; i--) if (queue[i].itemId === it.id) queue.splice(i, 1);
    st.unmatched = st.unmatched.filter((u) => !(u.page && u.candidates?.includes(it.id))); // its "page says sold" notes are answered
    planTakeDown(r.item);
    return put(r.item);
  }
  async function onSale(sale) {
    if (st.seenMail.includes(sale.mailId)) return;
    st.seenMail.push(sale.mailId); if (st.seenMail.length > 500) st.seenMail.splice(0, st.seenMail.length - 500);
    const m = matchSale(st.items, sale);
    // a sender the mail server couldn't confirm: never sold by itself, you decide (its item is the first pick)
    if (sale.verified === false) {
      st.unmatched.unshift({ id: sale.mailId, where: sale.where, subject: sale.subject, price: sale.price, at: sale.at, unverified: true,
        candidates: m.item ? [m.item.id] : m.candidates || [] });
      st.unmatched = st.unmatched.slice(0, 30); changed(); return;
    }
    if (m.item) {
      const it = sold(m.item, sale.where, sale.price, `found in the sale e-mail by its ${{ serial: "serial number", link: "listing link", title: "title" }[m.how] || m.how}`);
      const del = PLATFORMS.filter((p) => it.platforms[p].state === "delist"), auto = del.filter((p) => it.platforms[p].downAt).map((p) => PLATFORM[p].name), you = del.filter((p) => !it.platforms[p].downAt).map((p) => PLATFORM[p].name);
      notify(`Sold on ${PLATFORM[sale.where]?.name || "a marketplace"}: ${it.title || it.serial}`, (sale.price ? `For $${sale.price}. ` : "")
        + (auto.length ? `It comes down on ${auto.join(" and ")} by itself in ${waitWords()}. ` : "") + (you.length ? `Take it down on ${you.join(" and ")}.` : "") + (del.length ? "" : "Ship it!"), { tags: ["moneybag"], itemId: it.id });
    } else {
      notify(`A sale e-mail needs you`, `The Closet couldn't tell which item sold on ${PLATFORM[sale.where]?.name || "a marketplace"}. Open the Closet to pick it.`, { tags: ["moneybag"] });
      st.unmatched.unshift({ id: sale.mailId, where: sale.where, subject: sale.subject, price: sale.price, at: sale.at, candidates: m.candidates || [] });
      st.unmatched = st.unmatched.slice(0, 30);
    }
    changed();
  }
  const mail = mailFactory({
    readCfg, getMark: () => st.mailMark, setMark: (m) => { st.mailMark = m; save(); }, onSale,
    onStatus: (s) => { const was = JSON.stringify(mailStatus); mailStatus = s; if (JSON.stringify(s) !== was) changed(); },
  });

  // ---------------------------------------------------------------- CSV
  // plain words for a person or a spreadsheet: states as the site says them, dates in this computer's time, and photo
  // links that open from this computer (base: the address the export was asked from, e.g. http://localhost:5190)
  function csv(base = "") {
    const cols = ["Serial", "Status", "Title", "Brand", "Category", "Type", "For", "Size", "Colour", "Material", "Made in", "Condition", "Decade", "Price ($)",
      "Price range low ($)", "Price range high ($)", "You paid ($)", "Depop", "Depop link", "Grailed", "Grailed link", "Vinted", "Vinted link",
      "Sold on", "Sold for ($)", "You got after fees ($)", "Sold date", "Added", "Description", "Tags", "Photo"];
    const day = (iso) => { if (!iso) return ""; const d = new Date(iso); if (isNaN(d)) return ""; const z = (n) => String(n).padStart(2, "0");
      return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}:${z(d.getMinutes())}`; };
    // quoted when needed; a text cell that starts like a formula gets a ' so a spreadsheet never runs it (titles come from the web)
    const q = (v) => { let s = v == null ? "" : String(v); if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    const rows = st.items.map((it) => { const ph = orderedPhotos(it)[0];
      return [it.serial, STATUS_LABEL[it.status] || it.status, it.title, it.brand, CATEGORY_LABEL[it.category], it.subcategory, GENDER_LABEL[it.gender], it.size, it.color, it.material, it.origin,
        CONDITION_LABEL[it.condition], it.era, it.price, it.estimate?.low, it.estimate?.high, it.cost,
        ...PLATFORMS.flatMap((p) => [PSTATE_LABEL[it.platforms[p].state] || it.platforms[p].state, it.platforms[p].url || ""]),
        it.sold ? PLATFORM[it.sold.where]?.name || "Elsewhere" : "", it.sold?.price, it.sold?.net, day(it.sold?.at), day(it.at), it.description, it.tags.join(" "),
        ph ? `${base}/api/closet/photo/${ph.id}${ph.cut === true && ph.studio !== false ? "-studio" : ""}.jpg` : ""].map(q).join(","); });
    return [cols.join(","), ...rows].join("\r\n") + "\r\n";
  }

  // ---------------------------------------------------------------- HTTP
  function readRaw(req, max) {
    return new Promise((ok, bad) => {
      const chunks = []; let n = 0;
      req.on("data", (c) => { n += c.length; if (n > max) { bad(Object.assign(new Error("Too big (max " + Math.round(max / 1048576) + " MB)."), { status: 413 })); req.destroy(); } else chunks.push(c); });
      req.on("end", () => ok(Buffer.concat(chunks))); req.on("error", bad);
    });
  }
  async function json(req) { const b = await readRaw(req, 256 * 1024); if (!b.length) return {}; try { return JSON.parse(b.toString("utf8")); } catch { throw Object.assign(new Error("Bad JSON."), { status: 400 }); } }

  async function handle(req, res, parts) {
    const send = (code, obj) => { res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify(obj)); };
    const fail = (e) => send(e.status || 400, { ok: false, error: e.message, ...(e.need ? { need: e.need } : {}) });
    try {
      const [, , a, b, c, d, e2] = parts; // api closet a b c d
      if (req.method === "GET") {
        if (!a) return send(200, { ok: true, ...view() });
        if (a === "events") {
          res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive", "x-accel-buffering": "no" });
          res.write("retry: 2000\nevent: state\ndata: " + JSON.stringify(view()) + "\n\n");
          sse.add(res);
          const ka = setInterval(() => { try { res.write(": ping\n\n"); } catch {} }, 25000);
          req.on("close", () => { clearInterval(ka); sse.delete(res); });
          return;
        }
        if (a === "photo" && /^ph_[a-f0-9]{12}(\.jpg|-cut\.png|-studio\.jpg)$/.test(b || "")) {
          const f = path.join(PHOTOS, b);
          if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); }
          res.writeHead(200, { "content-type": b.endsWith(".png") ? "image/png" : "image/jpeg", "cache-control": "private, max-age=31536000, immutable" });
          return fs.createReadStream(f).pipe(res);
        }
        if (a === "export.csv") {
          // the Host was checked in server/main.js (this computer's names, or the Wi-Fi address with the phone key)
          const host = /^[a-z0-9.:[\]-]{1,100}$/i.test(String(req.headers.host || "")) ? `http://${req.headers.host}` : "";
          res.writeHead(200, { "content-type": "text/csv; charset=utf-8", "content-disposition": "attachment; filename=closet.csv" }); return res.end("﻿" + csv(host));
        }
        return send(404, { ok: false, error: "not found" });
      }
      // writes: a JSON or image body only (forces a CORS preflight on other sites' pages), and a matching Origin
      const ct = String(req.headers["content-type"] || "");
      const isPhoto = a === "items" && c === "photos" && !d && req.method === "POST";
      const bodyless = req.method === "DELETE" && !ct; // DELETE is never a "simple" request: other sites need a preflight for it too
      if (!bodyless && (isPhoto ? !/^image\/(jpeg|png|webp)\b/i.test(ct) : !/^application\/json\b/i.test(ct))) return send(415, { ok: false, error: isPhoto ? "Send the photo as image/jpeg, png or webp." : "Send JSON." });
      if (req.headers.origin && req.headers.origin !== `http://${req.headers.host}` && req.headers.origin !== `https://${req.headers.host}`) return send(403, { ok: false, error: "only from the Closet site" });
      // the whole body first, so no route holds an item across a wait (a copy held while a body arrives would
      // overwrite edits made meanwhile)
      const got = isPhoto || bodyless ? {} : await json(req), body = got && typeof got === "object" && !Array.isArray(got) ? got : {};
      const raw = isPhoto ? await readRaw(req, MAX_PHOTO) : null;

      if (a === "items" && !b && req.method === "POST") {
        if (st.items.length >= MAX_ITEMS) return send(409, { ok: false, error: "The closet is full." });
        st.seq += 1;
        const it = blankItem({ id: id("it_"), serial: serialOf(st.settings.prefix, st.seq, now()), at: now().toISOString() });
        st.items.unshift(it); changed();
        return send(200, { ok: true, item: it });
      }
      if (a === "settings" && req.method === "POST") {
        if (body.prefix !== undefined) { const p = String(body.prefix).toUpperCase().replace(/[^A-Z]/g, "").slice(0, 4); if (!p) return send(400, { ok: false, error: "The prefix is 1-4 letters." }); st.settings.prefix = p; }
        if (body.modes && typeof body.modes === "object") for (const [p, m] of Object.entries(body.modes)) {
          if (!PLATFORMS.includes(p) || !MODES[p].includes(m)) return send(400, { ok: false, error: `${PLATFORM[p]?.name || p} can't post in "${m}" mode.` });
          st.settings.modes[p] = m;
        }
        if (body.autoFill !== undefined) st.settings.autoFill = !!body.autoFill;
        // your shop's own address, when the Closet can't find it by itself (Import)
        if (body.shops && typeof body.shops === "object") for (const [p, u] of Object.entries(body.shops)) {
          if (!PLATFORMS.includes(p)) continue;
          const v = normalizeListingUrl(u);
          if (v && !listingUrlOk(p, v)) return send(400, { ok: false, error: `That isn't a ${PLATFORM[p].name} address.` });
          st.settings.shops[p] = v; delete st.shopAuto[p];
        }
        if (body.showRef !== undefined) st.settings.showRef = !!body.showRef;
        if (body.auto && typeof body.auto === "object") {
          const a = { ...st.settings.auto }, b2 = body.auto;
          for (const k of ["stats", "review", "prices", "vintedPrices", "importDaily", "takeDown", "comps"]) if (b2[k] !== undefined) a[k] = !!b2[k];
          if (b2.cuts !== undefined) { if (!["off", "ask", "auto"].includes(b2.cuts)) return send(400, { ok: false, error: "Price cuts: off, ask or auto." }); a.cuts = b2.cuts; }
          if (b2.cutsPerDay !== undefined) { const n = Number(b2.cutsPerDay); if (!Number.isInteger(n) || n < 0 || n > 10) return send(400, { ok: false, error: "Cuts a day: 0 to 10." }); a.cutsPerDay = n; }
          if (b2.reviewsPerDay !== undefined) { const n = Number(b2.reviewsPerDay); if (!Number.isInteger(n) || n < 0 || n > 10) return send(400, { ok: false, error: "Reviews a day: 0 to 10." }); a.reviewsPerDay = n; }
          if (b2.notify !== undefined) {
            const v = String(b2.notify || "").trim();
            if (v && !/^[A-Za-z0-9_-]{6,64}$/.test(v) && !/^https:\/\/[a-z0-9.-]+(:\d+)?\/[A-Za-z0-9_-]{1,64}$/i.test(v)) return send(400, { ok: false, error: "A topic is 6-64 letters, numbers, - or _ (or your own server's https://…/topic)." });
            a.notify = v;
          }
          const vintedOn = a.vintedPrices && !st.settings.auto.vintedPrices;
          st.settings.auto = a;
          // just switched on: Vinted prices that were waiting for you are changed by the helper now
          if (vintedOn) for (const it of st.items) if (it.status !== "sold" && it.platforms.vinted?.priceDue != null) syncPricesSoon(it.id, 0);
        }
        changed(); return send(200, { ok: true, settings: st.settings });
      }
      if (a === "notify" && b === "test" && req.method === "POST") {
        if (!st.settings.auto.notify) return send(409, { ok: false, error: "Type a topic first." });
        return (await notify("Closet test", "Messages from your Closet will show up here.", { tags: ["wave"] })) ? send(200, { ok: true }) : send(502, { ok: false, error: "Couldn't reach the message service. Check the topic and the internet connection." });
      }
      // bring in what's already up on your accounts (all signed-in marketplaces, or the ones named)
      if (a === "import" && !b && req.method === "POST") {
        const want = Array.isArray(body.platforms) ? body.platforms.filter((p) => PLATFORMS.includes(p)) : PLATFORMS.filter((p) => signedIn(p));
        if (!want.length) return send(409, { ok: false, error: "Sign in to Depop, Grailed or Vinted first (Settings › Marketplaces)." });
        for (const p of want) importFrom(p, "you");
        return send(200, { ok: true, imports });
      }
      if (a === "signin" && PLATFORMS.includes(b) && req.method === "POST") {
        if (!canShowWindows()) return send(409, { ok: false, error: "Sign-in opens a browser window, so it works only where the Closet runs on your computer." });
        if (busy.has(b)) return send(409, { ok: false, error: imports[b]?.state === "working" ? `The Closet is reading your ${PLATFORM[b].name} shop right now. Try again in a few minutes.` : `A ${PLATFORM[b].name} window is already open. Close it first.` });
        busy.add(b);
        signins[b] = { state: "working", msg: `A ${PLATFORM[b].name} window is open on this computer. Sign in there, then close it.`, at: now().toISOString() };
        const child = spawnImpl(process.execPath, [postScript, "--signin", b], { cwd: ROOT, stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
        // the helper's last line says how it went: signed in, not finished, or an error (no browser yet: set it up)
        let buf = "", last = null;
        child.stdout.on("data", (d) => { buf += d; let i; while ((i = buf.indexOf("\n")) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); try { const m = JSON.parse(l); if (m && m.state) last = m; } catch {} } });
        child.on("error", (e) => { last = { state: "error", msg: e.message }; });
        child.on("close", () => {
          busy.delete(b); setTimeout(runImports, 0);
          const at = now().toISOString(), name = PLATFORM[b].name;
          if (last?.code === "no-browser") { signins[b] = { state: "error", msg: "The posting browser is being set up first. Press Sign in again when it's ready.", at }; browser.install(); }
          else if (last?.state === "signed-in") {
            signins[b] = { state: "signed-in", msg: `Signed in to ${name}.`, at }; delete st.signedOut[b]; delete st.refused[b]; resumeAfterSignIn(b);
            // the first sign-in: what's already in that shop comes in by itself (Vinted: only when you press the button)
            if (st.settings.auto.importDaily && b !== "vinted" && !st.autoRan.imported?.[b]) setTimeout(() => { try { importFrom(b, "signin"); } catch {} }, 1500);
          }
          else if (last?.state === "needs" && last.code === "blocked") { signins[b] = { state: "needs", need: "blocked", msg: last.msg, at }; st.refused[b] = { at }; }
          else if (last?.state === "needs") signins[b] = { state: "needs", msg: `The ${name} sign-in didn't finish. Press Sign in and sign in before closing the window.`, at };
          else signins[b] = { state: "error", msg: `The ${name} window couldn't open${last?.msg ? ": " + String(last.msg).replace(/^The helper stopped: /, "").slice(0, 140) : "."}`, at };
          changed(); next();
        });
        changed();
        return send(200, { ok: true, msg: `A ${PLATFORM[b].name} window opened on this computer. Sign in there, then close it.` });
      }
      if (a === "browser" && b === "setup" && req.method === "POST") {
        if (!canShowWindows()) return send(409, { ok: false, error: "Do this on the computer the Closet runs on." });
        browser.install(); return send(200, { ok: true, msg: "Setting up the posting browser. It takes a few minutes; you can keep working." });
      }
      if (a === "mail" && b === "check" && req.method === "POST") { const r = await mail.check(); return send(200, { ok: true, ...r, mail: mailStatus }); }
      if (a === "unmatched" && b && req.method === "POST") {
        const u = st.unmatched.find((x) => x.id === decodeURIComponent(b));
        if (!u) return send(404, { ok: false, error: "Already handled." });
        if (body.itemId) { const it = find(body.itemId); if (!it) return send(404, { ok: false, error: "No such item." }); sold(it, u.where, u.price, u.page ? "its listing page, confirmed by you" : "sale e-mail, matched by you"); }
        st.unmatched = st.unmatched.filter((x) => x !== u); changed();
        return send(200, { ok: true });
      }
      if (a !== "items" || !b) return send(404, { ok: false, error: "not found" });
      const it = find(b);
      if (!it) return send(404, { ok: false, error: "No such item." });

      if (!c && req.method === "PATCH") {
        const r = applyEdit(it, body, now().toISOString());
        if (!r.ok) return send(400, r);
        if (r.changed.length) logTo(r.item, "Edited " + r.changed.join(", "));
        if (r.changed.includes("price")) { r.item.cutAsk = null; if (r.item.status === "listed") syncPricesSoon(r.item.id); }
        return send(200, { ok: true, item: put(r.item) });
      }
      if (!c && req.method === "DELETE") {
        for (const p of PLATFORMS) { const u = canonListing(p, it.platforms[p]?.url); if (u) st.ignored[p] = [...new Set([...(st.ignored[p] || []), u])].slice(-2000); }
        for (const p of it.photos) for (const k of [".jpg", "-cut.png", "-studio.jpg"]) fs.rmSync(photoPath(p.id, k), { force: true });
        st.items = st.items.filter((x) => x !== it); changed();
        return send(200, { ok: true });
      }
      if (c === "photos" && !d && req.method === "POST") {
        const role = new URL(req.url, "http://x").searchParams.get("role") || "item";
        const pid = await addPhoto(it.id, raw, role);
        return send(200, { ok: true, photo: pid });
      }
      if (c === "photos" && d && !e2 && req.method === "PATCH") return send(200, { ok: true, item: setPhoto(it, d, body) });
      if (c === "photos" && d && !e2 && req.method === "DELETE") return send(dropPhoto(it, d) ? 200 : 404, { ok: true });
      if (c === "photos" && d && e2 === "cut" && req.method === "POST") {
        const p = it.photos.find((x) => x.id === d); if (!p) return send(404, { ok: false, error: "No such photo." });
        p.cut = "working"; put(it); cutLater(it.id, d); return send(200, { ok: true });
      }
      if (c === "stats" && !d && req.method === "POST") {
        const r = statsEntry(it, body.platform, { ...body, by: "you" }, now().toISOString());
        if (!r.ok) return send(400, r);
        return send(200, { ok: true, item: put(it) });
      }
      if (c === "stats" && d === "check" && req.method === "POST") return send(200, { ok: true, platforms: checkStats(it) });
      if (c === "review" && req.method === "POST") {
        if (!it.photos.length) return send(409, { ok: false, error: "Add a photo first." });
        if (!brain.ready() || !brain.review) return send(409, { ok: false, error: "Connect ChatGPT in Settings first: then it can look at this listing.", need: "ai" });
        review(it.id).catch(() => {});
        return send(202, { ok: true });
      }
      if (c === "fill" && req.method === "POST") {
        if (!it.photos.length) return send(409, { ok: false, error: "Add a photo first." });
        if (!brain.ready()) return send(409, { ok: false, error: "Connect ChatGPT in Settings first: then it fills this in.", need: "ai" });
        fill(it.id).catch(() => {});
        return send(202, { ok: true });
      }
      if (c === "comps" && req.method === "POST") { if (!queryFor(it)) return send(409, { ok: false, error: "Add the brand or a title first." }); lookComps(it.id).catch(() => {}); return send(202, { ok: true }); }
      if (c === "cut" && req.method === "POST") {
        if (body.dismiss) { if (it.cutAsk) it.cutAsk.dismissed = true; return send(200, { ok: true, item: put(it) }); }
        if (it.status === "sold") return send(409, { ok: false, error: "This item is sold." });
        return send(200, { ok: true, item: cutTo(it, body.price, "") });
      }
      if (c === "takedown" && PLATFORMS.includes(d) && req.method === "POST") {
        const s = it.platforms[d];
        if (s.state !== "delist") return send(409, { ok: false, error: "Nothing to take down there." });
        if (st.settings.modes[d] === "kit" || !s.url || !canShowWindows() || !signedIn(d))
          return send(409, { ok: false, error: !signedIn(d) && canShowWindows() ? `Sign in to ${PLATFORM[d].name} first.` : "Take it down yourself.", need: !signedIn(d) && canShowWindows() && st.settings.modes[d] !== "kit" ? "signin" : "" });
        takeDownNow(it, d); put(it); next();
        return send(200, { ok: true });
      }
      if (c === "publish" && req.method === "POST") { return send(200, { ok: true, ...publish(it, body.platforms) }); }
      if (c === "sold" && req.method === "POST") {
        if (!PLATFORMS.includes(body.where) && body.where !== "elsewhere") return send(400, { ok: false, error: "Where did it sell?" });
        return send(200, { ok: true, item: sold(it, body.where, body.price, "marked by you") });
      }
      if (c === "unsold" && req.method === "POST") {
        const r = unmarkSold(it, now().toISOString());
        if (!r.changed) return send(409, { ok: false, error: "This item isn't sold." });
        return send(200, { ok: true, item: put(r.item) });
      }
      if (c === "platform" && PLATFORMS.includes(d) && req.method === "POST") {
        const s = it.platforms[d];
        if (body.state === "live" && body.price !== undefined && s.state === "live") { // you changed the price there yourself
          Object.assign(s, { price: Number(body.price), priceDue: null, msg: "", at: now().toISOString() });
          for (let i = queue.length - 1; i >= 0; i--) if (queue[i].itemId === it.id && queue[i].platform === d && queue[i].mode === "reprice") queue.splice(i, 1);
          logTo(it, `Price on ${PLATFORM[d].name} is now ${fmt$(body.price)} (changed by you)`);
          return send(200, { ok: true, item: put(it) });
        }
        if (body.state === "live") {
          const url = normalizeListingUrl(body.url);
          if (url && !listingUrlOk(d, url)) return send(400, { ok: false, error: `That isn't a ${PLATFORM[d].name} listing link. Open your listing on ${PLATFORM[d].name}, copy the address, and paste it here.` });
          Object.assign(s, { state: it.status === "sold" ? "delist" : "live", url: url || s.url, ref: refOf(d, url) || s.ref, msg: "", need: "", openFailed: false });
          logTo(it, "Live on " + PLATFORM[d].name + " (added by you)");
        } else if (body.state === "removed") { Object.assign(s, { state: "removed", msg: "", openFailed: false }); logTo(it, "Taken down on " + PLATFORM[d].name); }
        else if (body.state === "off") { Object.assign(s, { state: "off", msg: "" }); for (let i = queue.length - 1; i >= 0; i--) if (queue[i].itemId === it.id && queue[i].platform === d) queue.splice(i, 1); }
        else return send(400, { ok: false, error: "state is live, removed or off" });
        s.at = now().toISOString();
        it.status = statusFromPlatforms(it);
        return send(200, { ok: true, item: put(it) });
      }
      if (c === "open" && PLATFORMS.includes(d) && req.method === "POST") {
        const url = it.platforms[d].url;
        if (!url) return send(409, { ok: false, error: "No link saved for that listing." });
        if (!canShowWindows()) return send(409, { ok: false, error: "Open the link on your phone instead.", url });
        queue.unshift({ itemId: it.id, platform: d, mode: "open", url }); next();
        return send(200, { ok: true });
      }
      return send(404, { ok: false, error: "not found" });
    } catch (e) { return fail(e); }
  }

  return {
    handle, view, flush, push, idle, dailyBackup, // push: send the state again (a sign-in or key changed what the AI can do)
    start() { for (const it of st.items) if (it.pendingPhotos?.length) fetchPhotos(it.id, it.pendingPhotos, true); mail.start(); clearInterval(tickTimer); clearTimeout(firstTick); tickTimer = setInterval(() => { dailyBackup(); tick().catch(() => {}); }, tickMs); dailyBackup(); firstTick = setTimeout(() => tick().catch(() => {}), 60_000); },
    checkMail() { return mail.check().catch(() => {}); },
    stop() { mail.stop(); clearInterval(tickTimer); clearTimeout(firstTick); clearTimeout(downTimer); for (const t of [...fillTimers.values(), ...priceTimers.values(), ...Object.values(moreTimers)]) clearTimeout(t); flush(); for (const r of sse) try { r.end(); } catch {} },
    _test: { st: () => st, fill, review, onSale, publish, onStep, onStats, netOf, tick, notify, syncPrices, dueTakeDowns, lookComps },
  };
}
