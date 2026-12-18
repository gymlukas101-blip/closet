// 👕 Closet posting helper: node server/post.mjs <job.json>      (started by server/closet.js, one at a time)
//                          node server/post.mjs --signin <platform> (the site's Settings › Sign in)
//                          node server/post.mjs --calibrate <platform>
//
// Works in a real Chrome window with the Closet's own profile for that marketplace (in the Closet's own folder, see
// server/paths.js), which you signed in to yourself with --signin. Your password goes only to the marketplace.
//
// A job: { platform, mode: "assist" | "auto" | "open", listing (web/logic.js listingFor), photos: [file paths],
//          url (mode "open": a listing to show you, e.g. to take it down), headless?, profile?, base?, listingRe? (tests) }
//   assist: opens the sell form, uploads the photos, fills what it can find, then waits for YOU to check it and press
//           Post. When the page turns into a listing, the link is sent back. (The default.)
//   auto:   the same, then presses Post itself, but only when every field was found; otherwise it falls back to assist.
//   open:   opens a page (your listing) and waits for you to close the window.
//   reprice: opens your listing's edit page and types the new price (job.price); presses Save itself, then checks
//           the listing shows it. A field or button it can't find: it leaves the window to you ("review").
//   delist: takes your listing down (sold elsewhere): Delete, then the confirm button; checks the page is gone. Can't
//           find them: "needs" (you take it down yourself).
//   Both run in a small window (background: started minimized) with your signed-in profile.
//   stats:  opens your listing without a window (headless), reads the views, likes and offers the page shows, and
//           whether it says sold or is gone (readPage), closes.
//           The marketplaces show few numbers: Depop shows likes (views only on boosted listings), Vinted shows
//           favourites ("interested"), Grailed hides most. Not checked against the live sites (docs/RESEARCH.md).
// Prints one JSON line per step: { state: posting|review|live|needs|error|closed|stats|repriced|removed, msg, price?, url?, filled?, missed?,
// views?, likes?, offers? }.
// Never types a password, never solves a check, never messages anyone. A sign-in page or a security check → "needs".
import { browserDir } from "./paths.js";
import { pickBrowser, openWindow } from "./realbrowser.js";
import { pageData, pickListing } from "./shopread.js";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SEL = JSON.parse(fs.readFileSync(path.join(HERE, "selectors.json"), "utf8"));
export const profileDir = (platform) => path.join(browserDir(platform), "profile");
const say = (o) => process.stdout.write(JSON.stringify(o) + "\n");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// one locator spec from selectors.json → a Playwright locator
export function locate(page, spec) {
  const i = spec.indexOf(":"), kind = spec.slice(0, i), rest = spec.slice(i + 1);
  if (kind === "label") return page.getByLabel(new RegExp(rest, "i"));
  if (kind === "placeholder") return page.getByPlaceholder(new RegExp(rest, "i"));
  if (kind === "css") return page.locator(rest);
  if (kind === "role") { const j = rest.indexOf(":"); return page.getByRole(rest.slice(0, j), { name: new RegExp(rest.slice(j + 1), "i") }); }
  throw new Error("bad selector " + spec);
}
async function firstVisible(page, specs) {
  for (const s of specs || []) {
    try { const l = locate(page, s); const n = await l.count(); for (let k = 0; k < Math.min(n, 4); k++) if (await l.nth(k).isVisible()) return l.nth(k); } catch {}
  }
  return null;
}

// fill one field: text boxes get typed into; a dropdown gets its option picked; a search box (brand) gets typed, then the
// first suggestion that matches is picked
async function fillField(page, el, value) {
  const tag = await el.evaluate((n) => n.tagName.toLowerCase()).catch(() => "");
  const role = await el.getAttribute("role").catch(() => null);
  if (tag === "select") {
    const opts = await el.locator("option").allTextContents();
    const pick = opts.find((o) => o.trim().toLowerCase() === String(value).toLowerCase()) || opts.find((o) => o.toLowerCase().includes(String(value).toLowerCase()));
    if (!pick) return false;
    await el.selectOption({ label: pick }); return true;
  }
  if (role === "combobox" || role === "button" || tag === "button") {
    await el.click();
    const opt = page.getByRole("option", { name: new RegExp("^\\s*" + escapeRe(value) + "\\b", "i") }).first();
    if (await opt.isVisible().catch(() => false)) { await opt.click(); return true; }
    await page.keyboard.press("Escape").catch(() => {});
    return false;
  }
  await el.click();
  await el.fill(String(value));
  // a suggestion list (brand / designer search): pick an exact match if one shows
  await sleep(700);
  const sug = page.getByRole("option", { name: new RegExp("^\\s*" + escapeRe(value) + "\\s*$", "i") }).first();
  if (await sug.isVisible().catch(() => false)) await sug.click().catch(() => {});
  return true;
}
// what a listing page says about itself: "sold" (Sold, Sold out, This item has sold…), "gone" (404, removed, no longer
// available), or null (still for sale, as far as the text shows). Only the page's main part is read.
export function readPage(text, status = 200) {
  if (status === 404 || status === 410) return "gone";
  const t = String(text || "");
  if (/\b(this (item|listing) (is|was|has been) (removed|deleted)|no longer available|page (not found|doesn't exist|does not exist)|couldn't find (that|this) (page|item))\b/i.test(t)) return "gone";
  if (/^\s*sold\s*$/im.test(t) || /\b(this (item|listing) (is|has|has been) sold|item (is )?sold|sold out|marked as sold)\b/i.test(t)) return "sold";
  return null;
}
// the counts a listing page's text shows: "124 views", "Views 124", "9 likes", "1.2k favourites", "3 members interested"
export function readCounts(text) {
  const t = String(text || "").replace(/\u00a0/g, " ");
  const N = "(\\d[\\d,]*(?:\\.\\d+)?\\s*[kK]?)";
  const words = { views: "views?", likes: "likes?|favou?rites?|hearts?|(?:members|people) interested", offers: "offers?" };
  const val = (s) => { const k = /k$/i.test(s.trim()); const n = Number(s.replace(/[,\s]|k$/gi, "")); return Number.isFinite(n) ? Math.round(k ? n * 1000 : n) : null; };
  const out = {};
  for (const [key, w] of Object.entries(words)) {
    const m = new RegExp(`(?:^|[^\\w.])${N}\\s*(?:${w})\\b`, "i").exec(t) || new RegExp(`\\b(?:${w})\\s*[:·]?\\s*${N}(?![\\w.])`, "i").exec(t);
    const v = m && val(m[1]);
    if (Number.isInteger(v) && v >= 0 && v < 1e7) out[key] = v;
  }
  return out;
}
const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

async function launch(platform, o = {}) {
  const { chromium } = await import("playwright");
  const dir = o.profile || profileDir(platform);
  fs.mkdirSync(dir, { recursive: true });
  const opts = { headless: !!o.headless, viewport: o.headless ? { width: 1280, height: 900 } : null, chromiumSandbox: process.env.CLOSET_NO_SANDBOX !== "1", args: o.headless ? [] : [o.background ? "--start-minimized" : "--start-maximized"] };
  // the same browser the profile was signed in with (server/realbrowser.js): a profile's sign-ins only open in it.
  // CLOSET_BROWSER: a Chromium to use instead. CLOSET_NO_SANDBOX=1: tests in a cloud container that runs as root only.
  const b = await pickBrowser(dir);
  if (!b) throw new Error("Executable doesn't exist: no Chrome, Edge or Playwright Chromium"); // → no-browser: the Closet downloads one
  return await chromium.launchPersistentContext(dir, { ...opts, executablePath: b.exe });
}
// what a page that a marketplace refused looks like: "you have been blocked" (Cloudflare), "Sorry, not authorized" (Depop)
async function refused(page) {
  const t = await page.evaluate(() => (document.title + " " + (document.body?.innerText || "").slice(0, 1500))).catch(() => "");
  return /you have been blocked|sorry, not authorized|403 forbidden|access denied|error 1020/i.test(t);
}
const refusedMsg = (p) => `${cap(p)} refused the posting window (“not authorized” or “blocked”). ${cap(p)} can block a window that a program fills in. Post this one yourself: the Closet copies everything for you (Post it yourself).`;

export async function runJob(job) {
  const P = SEL[job.platform];
  if (!P) return say({ state: "error", msg: "Unknown marketplace." });
  const sell = job.base ? job.base + new URL(P.sell).pathname : P.sell;
  const ctx = await launch(job.platform, job);
  let closed = false; ctx.on("close", () => { closed = true; });
  const page = ctx.pages()[0] || await ctx.newPage();
  const listingRe = new RegExp(job.listingRe || P.listing); // listingRe: tests only (a stand-in page)
  const isListing = (u) => listingRe.test(u);
  // the answer, then the window closes (after a moment on a new listing, so you see it went up), which frees this
  // marketplace's browser profile for the next post. keepOpen: a security check for you to solve in it.
  const finish = async (o, keepOpen = false) => {
    say(o);
    if (closed || (keepOpen && !job.headless)) return;
    if (!job.headless && o.state === "live") await sleep(4000);
    await ctx.close().catch(() => {});
  };
  try {
    if (job.mode === "stats") {
      // an empty 404/410 makes Chromium throw (ERR_HTTP_RESPONSE_CODE_FAILURE) instead of showing a page: that's gone too
      let resp, status = 0;
      page.on("response", (r) => { if (r.request().isNavigationRequest() && r.frame() === page.mainFrame()) status = r.status(); });
      try { resp = await page.goto(job.url, { waitUntil: "domcontentloaded", timeout: 45000 }); }
      catch (e) {
        if (!/ERR_HTTP_RESPONSE_CODE_FAILURE/.test(e.message)) throw e;
        if (status === 404 || status === 410) say({ state: "stats", page: "gone" }); // a 429 or 500 says nothing about the listing
        await ctx.close().catch(() => {});
        return say({ state: status === 404 || status === 410 ? "closed" : "error", msg: status === 404 || status === 410 ? "" : `The page answered ${status || "nothing"}.` });
      }
      await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
      const text = await page.evaluate(() => document.querySelector("main")?.innerText || document.body?.innerText || "").catch(() => "");
      const said = readPage(text, resp?.status() || 200);
      say({ state: "stats", ...readCounts(text), ...(said ? { page: said } : {}) });
      await ctx.close().catch(() => {});
      return say({ state: "closed", msg: "" });
    }
    if (job.mode === "import") return await importShop(job, P, ctx, page, isListing);
    if (job.mode === "reprice") return await reprice(job, P, ctx, page, finish, () => closed);
    if (job.mode === "delist") return await delist(job, P, ctx, page, finish);
    if (job.mode === "open") {
      await page.goto(job.url, { waitUntil: "domcontentloaded", timeout: 45000 }).catch(() => {});
      say({ state: "review", msg: "Opened. Close the window when you're done." });
      await waitClosed(ctx, () => closed, job.headless ? 1000 : 30 * 60_000);
      return say({ state: "closed", msg: "" });
    }
    say({ state: "posting", msg: "Opening the sell page…" });
    await page.goto(sell, { waitUntil: "domcontentloaded", timeout: 45000 });
    await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
    if (await refused(page)) return finish({ state: "needs", code: "blocked", msg: refusedMsg(job.platform) });
    if (new RegExp(P.signedOut, "i").test(page.url()) || await page.locator("input[type=password]").first().isVisible().catch(() => false)) {
      await ctx.close().catch(() => {});
      return say({ state: "needs", code: "signin", msg: `Not signed in to ${cap(job.platform)} any more. Sign in, then press Post again.` });
    }
    if (await page.locator("iframe[src*=captcha], iframe[title*=challenge i], #challenge-form").first().isVisible().catch(() => false)) {
      return finish({ state: "needs", code: "check", msg: "The site wants a security check. Solve it in the window, close it, then post again." }, true);
    }
    const filled = [], missed = [];
    // photos first (most forms unlock the rest after an upload); hidden file inputs still take files
    const file = page.locator("input[type=file]").first();
    if (job.photos?.length && await file.count()) {
      try { await file.setInputFiles(job.photos.filter((p) => fs.existsSync(p))); filled.push("photos"); await sleep(2500); }
      catch { missed.push("photos"); }
    } else if (job.photos?.length) missed.push("photos");
    const L = job.listing;
    const want = { title: L.title, description: L.description, price: String(L.price), brand: L.brand, size: L.size, condition: L.condition, category: L.subcategory || L.category, color: L.color };
    for (const [k, specs] of Object.entries(P.fields)) {
      const v = want[k];
      if (!v) continue;
      const el = await firstVisible(page, specs);
      if (!el) { missed.push(k); continue; }
      try { (await fillField(page, el, v)) ? filled.push(k) : missed.push(k); } catch { missed.push(k); }
      await sleep(250 + Math.random() * 350); // human pace
    }
    const must = ["photos", "description", "price"].concat(job.platform === "depop" ? [] : ["title"]);
    const blocking = missed.filter((m) => must.includes(m) || ["brand", "size", "category", "condition"].includes(m));
    let pressed = false;
    if (job.mode === "auto" && !blocking.length) {
      const btn = await firstVisible(page, P.submit);
      if (btn) { await sleep(1200); await btn.click().catch(() => {}); pressed = true; say({ state: "posting", msg: "Pressed Post…", filled, missed }); }
    }
    if (!pressed) say({ state: "review", msg: missed.length ? `Filled ${filled.length}. Fill in yourself: ${missed.join(", ")}. Then press Post.` : "Everything is filled in. Check it and press Post.", filled, missed });
    // wait for the page to become a listing (you pressed Post, or we did), or for the window to close
    const until = Date.now() + (job.headless ? 20_000 : 30 * 60_000);
    while (!closed && Date.now() < until) {
      for (const pg of ctx.pages()) if (isListing(pg.url())) return finish({ state: "live", msg: "Listed.", url: pg.url().split(/[?#]/)[0], filled, missed });
      await sleep(1000);
    }
    return finish(closed ? { state: "closed", msg: "The window was closed before the listing went up." } : { state: "error", msg: "Timed out waiting for Post." });
  } catch (e) {
    return finish({ state: "error", msg: String(e.message || e).split("\n")[0].slice(0, 200) });
  }
}
// ------------------------------------------------------------------ Import: what's already for sale on your account
// Finds your own shop (job.shop, else the profile link on the marketplace's home page, else its "my listings" page),
// scrolls it to the end, and reads each listing you have up that the Closet doesn't know yet (job.known: their links).
// Lines: { state: "shop", url, links: [every listing link seen] }, then { state: "found", listing } for each one read,
// then { state: "done", read, skipped }. No window (headless), your signed-in profile, a person's pace between pages.
// where your shop is: { url, own } (own: a page only your own listings are on, the seller pages). A shop found some
// other way (a link you pasted, the home page's profile link) is checked listing by listing (importShop).
async function findShop(job, P, page) {
  // a link that is your seller page itself (one of shopPages) shows only yours
  const path_ = (x) => { try { return new URL(x).pathname.replace(/\/$/, ""); } catch { return ""; } };
  if (job.shop) return { url: job.shop, own: (P.shopPages || []).some((u) => path_(u) === path_(job.shop)) };
  const base = job.base || "";
  for (const u of P.shopPages || []) {
    const url = base ? base + new URL(u).pathname : u;
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45000 }).catch(() => {});
    await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});
    const here = page.url();
    if (!new RegExp(P.signedOut, "i").test(here) && path_(here) === path_(url)) return { url: here, own: true }; // not sent to a sign-in page
  }
  // the home page's own profile link: an "account / profile / my shop" link in the page's header or menu, whose
  // address is a profile (never a link in the feed: those are other sellers)
  await page.goto(base ? base + "/" : P.home, { waitUntil: "domcontentloaded", timeout: 45000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});
  if (!P.profileLink) return null;
  const re = P.profileLink;
  const url = await page.evaluate(({ re, base, home }) => {
    const R = new RegExp(re), abs = (a) => a.href.replace(base, home);
    const links = [...document.querySelectorAll("header a[href], nav a[href], [role=menu] a[href], [role=navigation] a[href]")].filter((a) => R.test(abs(a)));
    const mine = links.find((a) => /profile|my shop|account|your shop|view shop|wardrobe/i.test([a.getAttribute("aria-label"), a.title, a.innerText, a.dataset?.testid].join(" "))) || links.find((a) => a.querySelector("img"));
    return mine ? mine.href : null;
  }, { re, base, home: P.home || "" }).catch(() => null);
  return url ? { url, own: false } : null;
}
async function importShop(job, P, ctx, page, isListing) {
  // one address per listing: "…/products/slug/edit/?x" and "…/products/slug" are the same listing
  const listingRe = new RegExp(job.listingRe || P.listing);
  const canon = (u) => (String(u).split(/[?#]/)[0].match(listingRe)?.[0] || "").replace(/\/$/, "");
  const end = async (o) => { await ctx.close().catch(() => {}); return say(o); };
  say({ state: "posting", msg: "Finding your shop…" });
  const found = await findShop(job, P, page);
  if (await refused(page)) return end({ state: "needs", code: "blocked", msg: `${cap(job.platform)} refuses the Closet's window, so it can't read your shop there.` });
  if (new RegExp(P.signedOut, "i").test(page.url())) return end({ state: "needs", code: "signin", msg: `Not signed in to ${cap(job.platform)} any more.` });
  if (!found) return end({ state: "needs", code: "shop", msg: `Couldn't find your ${cap(job.platform)} shop. Paste its link in Settings › Marketplaces.` });
  const shop = found.url;
  if (page.url() !== shop) await page.goto(shop, { waitUntil: "domcontentloaded", timeout: 45000 });
  await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
  if (await refused(page)) return end({ state: "needs", code: "blocked", msg: `${cap(job.platform)} refuses the Closet's window, so it can't read your shop there.` });
  if (await page.locator("iframe[src*=captcha], iframe[title*=challenge i], #challenge-form").first().isVisible().catch(() => false))
    return end({ state: "needs", code: "check", msg: `${cap(job.platform)} wants a security check. Open ${cap(job.platform)} in the Closet's window (Sign in) once, then try again.` });
  // scroll to the end: the shop loads more as you go; stop when nothing new shows three times
  const seen = new Map(); let calm = 0;
  for (let round = 0; round < (job.maxScrolls ?? 60) && calm < 3 && seen.size < (job.max ?? 400); round++) {
    // a listing card marked sold: a part of it that says just "Sold" (a badge over the photo), or its label says so
    const got = await page.evaluate(() => [...document.querySelectorAll("a[href]")].map((a) => ({ url: a.href.split(/[?#]/)[0],
      sold: [...a.querySelectorAll("*")].some((n) => !n.children.length && /^\s*sold( out)?\s*$/i.test(n.textContent || "")) || /^\s*sold\b/i.test(a.innerText || "") || /\bsold\b/i.test(a.getAttribute("aria-label") || "") }))).catch(() => []);
    let fresh = 0;
    for (const g of got) { g.url = canon(g.url); if (g.url && !seen.has(g.url)) seen.set(g.url, g.sold), fresh++; }
    calm = fresh ? 0 : calm + 1;
    await page.mouse.wheel(0, 2400).catch(() => {}); await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight)).catch(() => {});
    await sleep(job.scrollMs ?? 900);
  }
  const links = [...seen.keys()];
  say({ state: "shop", url: shop, own: found.own, links, soldBadges: links.filter((u) => seen.get(u)) });
  const known = new Set((job.known || []).map(canon).filter(Boolean));
  // a batch at a time (the marketplace's window is free for take-downs and price changes in between); the Closet
  // starts the next batch by itself
  const batch = job.batch ?? 30;
  let read = 0, skipped = 0, mine = 0, notMine = 0, more = false, landed = "";
  page.on("response", (r) => { try { if (r.request().isNavigationRequest() && r.frame() === page.mainFrame()) landed = r.url(); } catch {} }); // where a page sent us, even one that failed
  for (const url of links) {
    if (known.has(url) || seen.get(url)) { skipped++; continue; } // already here, or the shop marks it sold
    if (read >= batch) { more = true; break; }
    await sleep(job.paceMs ?? 1200 + Math.random() * 1300);
    try {
      const r = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45000 });
      await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});
      if (new RegExp(P.signedOut, "i").test(page.url())) return end({ state: "needs", code: "signin", msg: `Not signed in to ${cap(job.platform)} any more.` });
      // a shop that wasn't your seller page: only a listing with an Edit button for you is yours
      if (!found.own && !(await firstVisible(page, P.edit))) {
        notMine++; skipped++; say({ state: "skip", url, msg: "not yours" });
        if (!mine && notMine >= 3) return end({ state: "needs", code: "shop", msg: `That ${cap(job.platform)} shop doesn't look like yours (no Edit on its listings). Paste your own shop's link in Settings › Marketplaces.` });
        continue;
      }
      mine++;
      const d = await page.evaluate(pageData);
      const L = pickListing(d, { readCounts, readPage: (t) => readPage(t, r?.status() || 200) });
      L.url = url;
      read++; say({ state: "found", listing: L });
    } catch (e) {
      if (new RegExp(P.signedOut, "i").test(page.url()) || new RegExp(P.signedOut, "i").test(landed)) return end({ state: "needs", code: "signin", msg: `Not signed in to ${cap(job.platform)} any more.` }); // sent to a sign-in page that answered with an error
      say({ state: "skip", url, msg: String(e.message || e).split("\n")[0].slice(0, 120) }); skipped++;
    }
  }
  // the shop is yours for sure: the seller page, or a listing in it had your Edit button
  return end({ state: "done", read, skipped, more, own: !!found.own, shop: found.own || mine ? shop : "" });
}

// ------------------------------------------------------------------ price changes and take-downs on your own listing
// where the edit page is: an Edit link or button on the listing, else the marketplace's edit address (selectors.json)
async function openEdit(page, P, url) {
  const btn = await firstVisible(page, P.edit);
  if (btn) { await btn.click().catch(() => {}); await page.waitForLoadState("domcontentloaded").catch(() => {}); await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {}); return true; }
  if (P.editUrl) {
    const [from, to] = P.editUrl, re = new RegExp(from);
    if (re.test(url)) { await page.goto(url.replace(re, to), { waitUntil: "domcontentloaded", timeout: 45000 }); await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {}); return true; }
  }
  return false;
}
const dollars = (n) => Number(n).toFixed(2).replace(/\.00$/, "");
// does the page show this price? "$45", "$45.00", "US$45", "45 $"
const showsPrice = (text, price) => new RegExp(`(?:\\$|US\\$|USD\\s?)\\s?${dollars(price).replace(".", "\\.")}(?:\\.00)?(?!\\d)|(?<![\\d.])${dollars(price).replace(".", "\\.")}(?:\\.00)?\\s?\\$`).test(String(text || ""));
async function guard(page, P, job) {
  if (await refused(page)) return { state: "needs", code: "blocked", msg: refusedMsg(job.platform) };
  if (new RegExp(P.signedOut, "i").test(page.url()) || await page.locator("input[type=password]").first().isVisible().catch(() => false))
    return { state: "needs", code: "signin", msg: `Not signed in to ${cap(job.platform)} any more. Sign in, and it tries again.` };
  if (await page.locator("iframe[src*=captcha], iframe[title*=challenge i], #challenge-form").first().isVisible().catch(() => false))
    return { state: "needs", code: "check", msg: "The site wants a security check. Solve it in the window, then close it.", keepOpen: true };
  return null;
}
async function reprice(job, P, ctx, page, finish, isClosed) {
  say({ state: "posting", msg: `Changing the price to $${dollars(job.price)}…` });
  await page.goto(job.url, { waitUntil: "domcontentloaded", timeout: 45000 });
  await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
  const g = await guard(page, P, job); if (g) { const { keepOpen, ...o } = g; return finish(o, keepOpen); }
  if (!(await openEdit(page, P, job.url))) return finish({ state: "needs", code: "edit", msg: "Couldn't find the listing's Edit button." });
  const g2 = await guard(page, P, job); if (g2) { const { keepOpen, ...o } = g2; return finish(o, keepOpen); }
  const field = await firstVisible(page, P.fields.price);
  if (!field) return finish({ state: "needs", code: "edit", msg: "Couldn't find the price box on the edit page." });
  await field.click().catch(() => {}); await field.fill(""); await sleep(200); await field.fill(dollars(job.price));
  await sleep(400 + Math.random() * 400);
  const save = await firstVisible(page, P.save);
  if (save) {
    await save.click().catch(() => {});
    // saved: the page leaves the edit form (or the form says saved); then the listing must show the new price
    const until = Date.now() + 20_000; const editUrl = page.url();
    while (Date.now() < until && page.url() === editUrl && !(await page.getByText(/saved|updated/i).first().isVisible().catch(() => false))) await sleep(500);
    await page.goto(job.url, { waitUntil: "domcontentloaded", timeout: 45000 }).catch(() => {});
    await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});
    const text = await page.evaluate(() => document.querySelector("main")?.innerText || document.body?.innerText || "").catch(() => "");
    if (showsPrice(text, job.price)) return finish({ state: "repriced", price: job.price, msg: "" });
  }
  // couldn't press Save, or the listing doesn't show the price yet: you check it in the window
  if (job.headless) return finish({ state: "needs", code: "edit", msg: "Couldn't confirm the new price on the listing." });
  say({ state: "review", msg: `Check the price ($${dollars(job.price)}) in the window, press Save, then close it.` });
  const until = Date.now() + 15 * 60_000;
  while (!isClosed() && Date.now() < until) await sleep(1000);
  return finish({ state: "closed", msg: "" });
}
async function delist(job, P, ctx, page, finish) {
  const goneNow = async () => {
    let status = 0;
    const on = (r) => { if (r.request().isNavigationRequest() && r.frame() === page.mainFrame()) status = r.status(); };
    page.on("response", on);
    try { await page.goto(job.url, { waitUntil: "domcontentloaded", timeout: 45000 }); } catch (e) { if (!/ERR_HTTP_RESPONSE_CODE_FAILURE/.test(e.message)) throw e; }
    page.off("response", on);
    if (status === 404 || status === 410) return true;
    await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});
    if (await guard(page, P, job)) return false; // a sign-in page or a check isn't 'gone'
    const text = await page.evaluate(() => document.querySelector("main")?.innerText || document.body?.innerText || "").catch(() => "");
    // a deleted listing sends you elsewhere (your shop, the home page) or says it's gone
    return readPage(text, status) === "gone" || !new RegExp(P.listing).test(page.url()) && !new RegExp(job.listingRe || "^$").test(page.url());
  };
  say({ state: "posting", msg: "Taking it down…" });
  if (await goneNow()) return finish({ state: "removed", msg: "It was already down." });
  const g = await guard(page, P, job); if (g) { const { keepOpen, ...o } = g; return finish(o, keepOpen); }
  let del = await firstVisible(page, P.delete);
  if (!del && await openEdit(page, P, job.url)) del = await firstVisible(page, P.delete);
  if (!del) return finish({ state: "needs", code: "delist", msg: "Couldn't find Delete on the listing. Take it down yourself." });
  await sleep(500 + Math.random() * 500);
  page.on("dialog", (d) => d.accept().catch(() => {})); // a browser "Are you sure?" box
  await del.click().catch(() => {});
  await sleep(800);
  // the "Are you sure?" button: inside the dialog that opened, else anywhere
  const dlg = page.locator("[role=dialog]:visible, [role=alertdialog]:visible, dialog[open], [aria-modal=true]:visible").last();
  const yes = (await dlg.count().catch(() => 0) ? await firstVisible(dlg, P.confirm) : null) || await firstVisible(page, P.confirm);
  if (yes) { await yes.click().catch(() => {}); await sleep(1500); }
  await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});
  if (await goneNow()) return finish({ state: "removed", msg: "" });
  return finish({ state: "needs", code: "delist", msg: "Pressed Delete, but the listing still seems to be up. Check it yourself." });
}
async function waitClosed(ctx, isClosed, max) { const until = Date.now() + max; while (!isClosed() && Date.now() < until) await sleep(1000); if (!isClosed()) await ctx.close().catch(() => {}); }
const cap = (s) => s[0].toUpperCase() + s.slice(1);

// sign in yourself; the Closet keeps only the browser profile (like any browser remembers a sign-in)
// A plain window of the computer's own Chrome or Edge at the marketplace's sell page, with this marketplace's own
// profile (server/realbrowser.js). You sign in there and close it; the Closet then checks the profile once.
// o: { base, headless, profile, windowMs, everyMs, settleMs, checkMs } (tests: a stand-in site and quicker checks)
export async function signIn(platform, o = {}) {
  const P = SEL[platform];
  if (!P) return say({ state: "error", msg: "Unknown marketplace. Use depop, grailed or vinted." });
  const name = cap(platform), sell = o.base ? o.base + new URL(P.sell).pathname : P.sell;
  const timeoutMs = o.timeoutMs ?? 30 * 60e3;
  if (!o.headless) console.error(`\nCloset: sign in to ${name}\nA window opens. Sign in there yourself (your password goes only to ${name}), then close it.\n`);
  const profile = o.profile || profileDir(platform);
  const b = await pickBrowser(profile);
  if (!b) { const r = { state: "error", code: "no-browser", msg: "The posting browser isn't set up yet. The Closet is setting it up." }; say(r); return r; }
  // 1. the computer's own browser, opened like any other window: nothing drives or watches it, so the marketplace sees
  //    a normal visit. You sign in and close it (it can't close by itself: nothing is watching it).
  const win = openWindow({ exe: b.exe, profile, url: sell, headless: !!o.headless, noSandbox: process.env.CLOSET_NO_SANDBOX === "1" });
  say({ state: "window", msg: `Sign in to ${name} in the window that opened, then close it.` });
  await Promise.race([win.done, sleep(o.windowMs ?? timeoutMs)]);
  await win.close();
  // 2. one look in the Closet's own window (which says it's driven by a program): signed in, still signed out, or refused
  const v = await checkSignedIn(platform, { profile, sell, headless: o.headless, everyMs: o.everyMs, settleMs: o.settleMs, checkMs: o.checkMs });
  if (v === "signed-in") fs.writeFileSync(path.join(path.dirname(profile), "account.json"), JSON.stringify({ signedInAt: new Date().toISOString(), browser: b.kind }));
  const r = v === "signed-in" ? { state: "signed-in", msg: "Signed in." }
    : v === "blocked" ? { state: "needs", code: "blocked", msg: `${name} refuses the Closet's own window (its “not authorized” or “you have been blocked” page): ${name} doesn't let a program fill in its pages. So on ${name} you post with Post it yourself (the Closet copies everything for you), and sales still come in from your sale e-mails (Settings › Sale e-mails). If ${name} was blocked in the sign-in window too, that's your network: turn off any VPN or try another Wi-Fi, then press Sign in again.` }
    : { state: "needs", msg: "It doesn't look like the sign-in finished. Press Sign in, sign in, then close the window." };
  say(r);
  return r;
}
// the sell page in the Closet's own window, with the profile you just signed in with
async function checkSignedIn(platform, { profile, sell, headless, everyMs = 1500, settleMs = 4000, checkMs = 30000 }) {
  const P = SEL[platform];
  const ctx = await launch(platform, { profile, headless, background: true });
  try {
    const page = ctx.pages()[0] || await ctx.newPage();
    const opened = Date.now();
    await page.goto(sell, { waitUntil: "domcontentloaded", timeout: 45000 }).catch(() => {});
    const site = new URL(sell).hostname.replace(/^www\./, "").split(".")[0];
    let last = "", maybe = 0, out = 0;
    while (Date.now() - opened < checkMs) {
      await sleep(everyMs);
      if (await refused(page)) return "blocked";
      if (Date.now() - opened < settleMs) continue; // the sell page sends a signed-out visitor on after a moment
      const st = await look(page, site, P);
      const u = page.url();
      if (st === "form" && u === last) return "signed-in";
      last = st === "form" ? u : "";
      maybe = st === "maybe" && u.split(/[?#]/)[0].replace(/\/$/, "") === sell.split(/[?#]/)[0].replace(/\/$/, "") ? maybe + 1 : 0;
      if (maybe >= 3) return "signed-in"; // a marketplace that asks a signed-in seller something first
      out = st === "" ? out + 1 : 0;
      if (out >= 3) return "needs";
    }
    return "needs";
  } finally { await ctx.close().catch(() => {}); }
}
// what the page shows: "form" (the sell form: signed in for sure), "maybe" (on the marketplace, past its sign-in and
// sign-up pages, no password, email or user-name box, no "are you human?" check), or "" (not signed in yet)
async function look(page, site, P) {
  const u = page.url();
  if (!/^https?:/.test(u) || !new URL(u).hostname.includes(site) || new RegExp(P.signedOut, "i").test(u)) return "";
  return await page.evaluate(() => {
    const vis = (n) => { const r = n.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(n).visibility !== "hidden"; };
    const text = (document.title + " " + (document.body?.innerText || "").slice(0, 3000)).toLowerCase();
    if (/just a moment|attention required|verify you are (a )?human|checking your browser|refresh this page|enable javascript and cookies|access denied|captcha/.test(text)
      || document.querySelector("iframe[src*='challenges.cloudflare.com'],iframe[src*='captcha'],#challenge-running,#challenge-form")) return "";
    if ([...document.querySelectorAll("input[type=password],input[type=email],input[autocomplete=username],input[name*=email i],input[name*=username i],input[name*=login i]")].some(vis)) return "";
    const form = [...document.querySelectorAll("textarea,input")].some((n) => vis(n) && (n.tagName === "TEXTAREA"
      || /descri|title|price/i.test([n.name, n.id, n.placeholder, n.getAttribute("aria-label"), n.labels?.[0]?.innerText].join(" "))));
    return form ? "form" : "maybe";
  }).catch(() => "");
}

// what the sell form looks like to the helper: every input's label, placeholder and name, and a screenshot
async function calibrate(platform) {
  const ctx = await launch(platform);
  const page = ctx.pages()[0] || await ctx.newPage();
  await page.goto(SEL[platform].sell, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
  const dump = await page.evaluate(() => [...document.querySelectorAll("input,textarea,select,[role=combobox],button")].slice(0, 200).map((n) => ({
    tag: n.tagName.toLowerCase(), type: n.type || "", name: n.name || "", id: n.id || "", role: n.getAttribute("role") || "",
    placeholder: n.placeholder || "", aria: n.getAttribute("aria-label") || "", label: n.labels?.[0]?.innerText?.slice(0, 60) || "", text: n.tagName === "BUTTON" ? n.innerText.slice(0, 40) : "",
  })));
  const dir = path.join(path.dirname(profileDir(platform)), "calibrate");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "form.json"), JSON.stringify({ url: page.url(), at: new Date().toISOString(), fields: dump }, null, 2));
  await page.screenshot({ path: path.join(dir, "form.png"), fullPage: true }).catch(() => {});
  console.log("Saved " + dir);
  await ctx.close();
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [a, b] = process.argv.slice(2);
  try {
    if (a === "--signin") await signIn(b, process.argv[4] ? { base: process.argv[4] } : {});
    else if (a === "--calibrate") await calibrate(b);
    else if (a) await runJob(JSON.parse(fs.readFileSync(a, "utf8")));
    else console.log("usage: node server/post.mjs <job.json> | --signin <platform> | --calibrate <platform>");
  } catch (e) {
    // always end with a line the Closet understands, never a bare crash
    // no Chrome and no Playwright Chromium: the Closet downloads one by itself (server/browser.js) and tries again
    const noBrowser = /Executable doesn't exist|download new browsers|playwright install/i.test(String(e?.message));
    say(noBrowser ? { state: "error", code: "no-browser", msg: "The posting browser isn't set up yet. The Closet is setting it up." }
      : { state: "error", msg: "The helper stopped: " + String(e?.message || e).split("\n")[0].slice(0, 200) });
    process.exitCode = 1;
  }
}
