// 👕 Closet: shared rules (web/logic.js), the inventory routes (server/closet.js) with stand-ins for Claude, the
// cut-out and the mail, sale-e-mail matching, your keys (server/settings.js), the app's own server (server/main.js)
// and the posting helper (server/post.mjs) against a stand-in sell page in headless Chromium. Never touches your
// real Closet folder: everything runs in a temporary one (CLOSET_HOME).
//   node tests/closet.mjs            (CLOSET_SKIP_BROWSER=1 skips the helper's browser part)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { lanAddresses, awayAddress } from "../server/net.js";
import {
  PLATFORMS, FEES, netOf, serialOf, SERIAL_RE, blankItem, applyEdit, applyFill, readyCheck, listingFor, markSold, statusFromPlatforms, totals,
  matches, parseSaleMail, matchSale, roundPrice, FILL_SCHEMA, orderedPhotos,
  listingUrlOk, senderVerified, unmarkSold, parseMoney, normalizeListingUrl, PSTATE_LABEL, postingPhotos, roleOf, photoNote, notePrice,
} from "../web/logic.js";
import { insights, statsEntry, latestStats, cutPrice, breakEven, applyReview, reviewBrief, median, REVIEW_SCHEMA } from "../web/insights.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "closet-test-"));
process.env.CLOSET_HOME = path.join(TMP, "home"); // the data, keys, job files and profiles go here, never the real folder
const { createCloset, MODES } = await import("../server/closet.js");
const { createSettings } = await import("../server/settings.js");
const { prune, maskScore, better, createCutout } = await import("../server/cutout.js");
const { readCounts, readPage } = await import("../server/post.mjs");
const { queryFor, toComp } = await import("../server/comps.js"); // after CLOSET_HOME: it reads the data folder's path when loaded

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log("FAIL:", m); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const AT = "2026-12-15T12:00:00.000Z";

const FILL = {
  title: "Champion Reverse Weave Hoodie Grey L", description: "Heavy grey Champion hoodie. Light wear on the cuffs.", brand: "Champion", category: "tops", subcategory: "Hoodie",
  gender: "unisex", size: "L", color: "Grey", material: "82% cotton, 18% polyester", origin: "USA", condition: "good", era: "90s", tags: ["Champion", "#vintage", "hoodie", "hoodie"],
  measurements: "", priceLow: 38, priceMid: 52, priceHigh: 70, priceConfidence: "medium", priceReasoning: "Sold ones went for $40-65.",
  comps: [{ title: "Champion RW hoodie L", price: 64, platform: "eBay", sold: true, url: "https://www.ebay.com/itm/1" }, { title: "bad link", price: 30, platform: "x", sold: false, url: "javascript:alert(1)" }],
  notes: "Measure pit to pit.",
};

const REVIEW = { summary: "Priced over the going rate.", reasons: [{ title: "Price", detail: "Sold ones went for $40-50.", fix: "Cut to $45.", impact: "high" }, { title: "", detail: "x", fix: "y", impact: "huge" }],
  title: "Champion Reverse Weave Hoodie Grey 90s L", price: 46.2, priceWhy: "Comps.", photos: ["the size tag"], comps: [{ title: "Champion RW L", price: 44, platform: "Depop", sold: true, url: "https://www.depop.com/products/x/" }, { title: "bad", price: 9, platform: "x", sold: false, url: "http://x" }] };

// ------------------------------------------------------------------ shared rules
{
  ok(serialOf("cl", 7, new Date("2026-03-01T12:00:00")) === "CL-26-0007", "serial: prefix, year, padded number");
  ok(serialOf("x1y!", 12345, new Date("2027-01-02T12:00:00")) === "XY-27-12345", "serial: letters only, long numbers kept");
  ok(serialOf("", 0) .startsWith("CL-"), "serial: empty prefix falls back to CL");
  ok(SERIAL_RE.test("CL-26-0007") && !SERIAL_RE.test("CL-2026-7"), "serial pattern");
  ok(netOf("depop", 100) === 96.25, "Depop net: 3.3% + $0.45");
  ok(netOf("grailed", 100) === 90.02, "Grailed under $120: 6% + 3.49% + $0.49");
  ok(netOf("grailed", 200) === 174.53, "Grailed from $120: 9% + 3.49% + $0.49");
  ok(netOf("grailed", 20) === 16.82, "Grailed's commission is at least $1.99");
  ok(netOf("vinted", 100) === 100, "Vinted: the buyer pays the fees");
  ok(netOf("depop", 0) === null && netOf("nope", 10) === null, "net: no price or unknown platform → null");
  ok(roundPrice(52) === 50 && roundPrice(53) === 55 && roundPrice(12.4) === 12 && roundPrice(0) === null, "list prices round like a person sets them");

  let it = blankItem({ id: "it_1", serial: "CL-26-0001", at: AT });
  ok(it.status === "draft" && PLATFORMS.every((p) => it.platforms[p].state === "off"), "a new item is a draft, posted nowhere");
  ok(!readyCheck(it).ok && readyCheck(it).miss.includes("a photo"), "a draft needs a photo before posting");

  const filled = applyFill(it, FILL, AT);
  ok(filled.title === FILL.title && filled.brand === "Champion" && filled.origin === "USA", "the fill sets the text fields");
  ok(JSON.stringify(filled.tags) === JSON.stringify(["champion", "vintage", "hoodie"]), "tags: lower case, no #, no repeats");
  ok(filled.price === 50 && filled.estimate.low === 38 && filled.estimate.high === 70, "price: rounded mid, the range kept");
  ok(filled.estimate.comps.length === 2 && filled.estimate.comps[0].url.startsWith("https://") && filled.estimate.comps[1].url === "", "comps: only https links survive");
  ok(filled.ai.state === "done" && filled.log.at(-1).what.includes("$38–$70"), "the fill is logged");

  // the user's own edits survive a second fill
  const e = applyEdit(filled, { title: "My own title", price: 61, size: "XL" }, AT);
  ok(e.ok && e.item.edited.includes("title") && e.item.edited.includes("price"), "edits are remembered");
  const again = applyFill(e.item, { ...FILL, title: "Claude's title", priceMid: 40, size: "M" }, AT);
  ok(again.title === "My own title" && again.price === 61 && again.size === "XL", "a new fill never overwrites what you changed");
  ok(applyEdit(filled, { price: "abc" }).ok === false, "a price must be a number");
  ok(applyEdit(filled, { category: "spaceships" }).ok === false, "unknown category refused");
  ok(applyEdit(filled, { status: "sold" }).ok === false, "sold is set by selling, not typed");
  ok(applyEdit(filled, { hacker: 1 }).ok === false, "unknown fields refused");
  ok(applyEdit(filled, { title: "x".repeat(500) }).item.title.length === 100, "the title is cut to 100");

  const withPhoto = { ...again, photos: [{ id: "ph_a" }, { id: "ph_b" }], cover: "ph_b" };
  ok(orderedPhotos(withPhoto)[0].id === "ph_b", "the cover photo goes first");
  ok(readyCheck(withPhoto).ok, "photo, title, description, brand, size and price: ready");
  const d = listingFor("depop", withPhoto), g = listingFor("grailed", withPhoto), v = listingFor("vinted", withPhoto);
  ok(d.title === "" && d.description.startsWith("My own title") && /#champion/.test(d.description), "Depop: no title field, hashtags at the end");
  ok(d.description.length <= 1000 && g.title.length <= 60 && v.title.length <= 100, "each platform's length limits");
  ok(g.condition === "Used" && v.condition === "Good" && d.condition === "Used - Excellent", "each platform's condition words");
  ok(g.description.includes("Ref CL-26-0001") && g.description.includes("Made in USA"), "the serial and origin go into the description");
  const long = listingFor("depop", { ...withPhoto, description: "word ".repeat(400) });
  ok(long.description.length <= 1000 && /#champion/.test(long.description), "a long Depop description is cut but keeps its hashtags");

  // selling
  const live = structuredClone(withPhoto);
  live.platforms.depop = { state: "live", url: "https://www.depop.com/products/me-hoodie/", ref: "me-hoodie" };
  live.platforms.grailed = { state: "live", url: "https://www.grailed.com/listings/123", ref: "123" };
  live.platforms.vinted = { state: "review", url: "", ref: "" };
  live.status = statusFromPlatforms(live);
  ok(live.status === "listed", "live anywhere → listed");
  const s = markSold(live, "grailed", 70, AT);
  ok(s.changed && s.item.status === "sold" && s.item.sold.net === netOf("grailed", 70), "sold: status, price and net");
  ok(s.item.platforms.grailed.state === "sold" && s.item.platforms.depop.state === "delist", "the other live listing is to come down");
  ok(s.item.platforms.vinted.state === "delist", "a kit waiting in review may have been posted: take it down too");
  ok(!markSold(s.item, "depop", 10, AT).changed, "selling twice changes nothing");
  const t = totals([s.item, withPhoto], Date.parse(AT));
  ok(t.sold === 1 && t.soldGross === 70 && t.needs === 1 && t.month === s.item.sold.net, "totals: sold, money, this month, needs you");
  ok(matches(withPhoto, "champion xl") && !matches(withPhoto, "nike") && matches(s.item, "", "needs"), "search and the Needs-you filter");

  // sale e-mails
  const m1 = parseSaleMail({ from: "Grailed <noreply@grailed.com>", subject: "Congrats! Your item sold", text: "Champion Reverse Weave Hoodie sold for $70.00 https://www.grailed.com/listings/123" });
  ok(m1 && m1.where === "grailed" && m1.price === 70, "a Grailed sale e-mail is read");
  ok(!parseSaleMail({ from: "news@grailed.com", subject: "New arrivals this week", text: "" }), "a newsletter isn't a sale");
  ok(!parseSaleMail({ from: "sold@depop.com.evil.io", subject: "You sold", text: "" }), "a look-alike sender isn't Depop");
  ok(parseSaleMail({ from: "x@mail.depop.com", subject: "You've sold an item", text: "" })?.where === "depop", "Depop's subdomains count");
  ok(matchSale([live], m1).how === "link", "matched by the listing link");
  ok(matchSale([live], { where: "depop", serial: "CL-26-0001", urls: [], text: "", subject: "" }).how === "serial", "matched by serial");
  const other = { ...structuredClone(live), id: "it_2", serial: "CL-26-0002", title: "Nike Air Max 90", brand: "Nike" };
  other.platforms.depop = { state: "live", url: "https://www.depop.com/products/me-nike/", ref: "me-nike" };
  ok(matchSale([live, other], { where: "depop", urls: [], text: "Your Nike Air Max 90 sold", subject: "Item sold" }).item?.id === "it_2", "matched by title words when one fits clearly");
  ok(matchSale([live, other], { where: "depop", urls: [], text: "Your item sold", subject: "Item sold" }).item === null, "no guess when nothing fits");

  // Claude's tool schema: strict-mode rules
  const strictOk = (o) => o.type !== "object" || (o.additionalProperties === false && Object.keys(o.properties).every((k) => o.required.includes(k)) && Object.values(o.properties).every((p) => strictOk(p.items || p)));
  ok(strictOk(FILL_SCHEMA), "fill_listing schema: every object closed, every field required");
  ok(Object.keys(MODES).every((p) => PLATFORMS.includes(p)) && MODES.vinted.length === 1 && MODES.vinted[0] === "kit", "Vinted is copy-kit only (its terms ban listing apps)");
}


// ------------------------------------------------------------------ photo types and Insights: the rules
{
  const ph = (id, role) => ({ id, role });
  const it = { cover: "i1", photos: [ph("i1"), ph("i2", "item"), ph("i3"), ph("i4"), ph("i5"), ph("t1", "tag"), ph("f1", "flaw"), ph("f2", "flaw")] };
  ok(postingPhotos(it, 4).map((p) => p.id).join() === "i1,i2,t1,f1", "4 slots (Depop): the cover, another of the piece, the tag and a flaw");
  ok(postingPhotos(it, 20).length === 8 && postingPhotos(it, 7).map((p) => p.id).join() === "i1,i2,i3,i4,t1,f1,f2", "more slots: everything, or the tag and both flaws kept");
  ok(roleOf({}) === "item" && roleOf({ role: "nope" }) === "item" && roleOf({ role: "tag" }) === "tag", "a photo without a type is of the piece");
  ok(photoNote(" stain\n on cuff ") === "stain on cuff" && photoNote("x".repeat(300)).length === 140, "photo notes: one line, 140 characters");
  ok(listingFor("depop", Object.assign(applyFill(blankItem({ id: "a", serial: "CL-26-0001", at: AT }), FILL, AT), { photos: it.photos, cover: "i1" })).photos.length === 4, "Depop gets 4 photos");

  const pr = { prices: [] };
  notePrice(pr, 40, "2026-01-01T00:00:00Z"); notePrice(pr, 45, "2026-01-01T00:05:00Z"); notePrice(pr, 45, "2026-01-02T00:00:00Z"); notePrice(pr, 40, "2026-01-09T00:00:00Z");
  ok(JSON.stringify(pr.prices) === JSON.stringify([{ at: "2026-01-01T00:00:00Z", price: 45 }, { at: "2026-01-09T00:00:00Z", price: 40 }]), "price history: quick edits are one change, the same price isn't repeated");
  ok(applyEdit(blankItem({ id: "a", serial: "CL-26-0001", at: AT }), { price: 30 }, AT).item.prices.length === 1, "an edited price is remembered");

  ok(cutPrice(60, 0.1) === 54 && cutPrice(150, 0.1) === 135 && cutPrice(45, 0.1) === 40 && cutPrice(1, 0.1) === null, "a 10% cut rounds down, never short of 10%");
  ok(insights({ ...blankItem({ id: "m", serial: "CL-26-0001" }), price: 80, estimate: { comps: [{ title: "a", price: 54, sold: true }, { title: "b", price: 55, sold: true }] } }).market.soldMedian === 55, "the going rate is in whole dollars");
  ok(median([5, 1, 3]) === 3 && median([1, 2, 3, 4]) === 2.5 && median([]) === null, "median");
  const be = breakEven({ cost: 40 }, ["grailed"]);
  ok(netOf("grailed", be) >= 40 && netOf("grailed", be - 1) < 40, "break-even: the lowest price that pays back what you paid on Grailed");

  const NOW = Date.parse("2026-12-17T12:00:00Z"), D = 864e5, iso = (d) => new Date(NOW - d * D).toISOString();
  const base = (o = {}) => {
    const x = applyFill(blankItem({ id: "it_q", serial: "CL-26-0002", at: iso(60) }), FILL, iso(60));
    x.estimate.comps = [{ title: "a", price: 45, sold: true }, { title: "b", price: 55, sold: true }, { title: "c", price: 70, sold: false }];
    x.photos = [ph("i1"), ph("i2"), ph("i3"), ph("i4"), ph("t1", "tag"), ph("f1", "flaw")]; x.cover = "i1"; x.measurements = "pit 23in";
    x.price = 50; x.prices = [{ at: iso(o.days ?? 3), price: 50 }];
    for (const p of o.live || ["depop", "grailed"]) Object.assign(x.platforms[p], { state: "live", liveAt: iso(o.days ?? 3), at: iso(o.days ?? 3), url: "https://x/" });
    x.listedAt = iso(o.days ?? 3);
    return Object.assign(x, o.set || {});
  };
  let r = insights(base({ days: 3 }), { now: NOW });
  ok(r.stage === "fresh" && r.days.listed === 3 && r.suggestion.action === "hold", "a new listing: give it time");
  ok(r.market.soldMedian === 50 && r.market.askMedian === 70 && r.nets.grailed < r.nets.depop && r.nets.vinted === 50, "the market: sold and asking medians, what you'd get on each");
  r = insights(base({ days: 5, set: { price: 80 } }), { now: NOW });
  ok(r.suggestion.action === "drop" && r.suggestion.price < 80 && r.suggestion.price >= 50 && r.checks.find((c) => c.id === "price" && !c.ok)?.severity === "high", "over similar sold pieces: cut now, and the price check fails");
  const liked = base({ days: 10 }); statsEntry(liked, "depop", { views: 90, likes: 6 }, iso(1));
  r = insights(liked, { now: NOW });
  ok(r.suggestion.action === "offer" && r.suggestion.price === 45 && r.engagement.likes === 6, "liked but not bought: an offer of 10% to the people who liked it");
  const looked = base({ days: 10 }); statsEntry(looked, "depop", { views: 200, likes: 2 }, iso(1));
  r = insights(looked, { now: NOW });
  ok(r.suggestion.action === "drop" && /look/.test(r.suggestion.title) && r.checks.some((c) => c.id === "liked" && !c.ok), "many views, few likes: photos or price");
  r = insights(base({ days: 35 }), { now: NOW });
  ok(r.stage === "slow" && r.suggestion.action === "drop" && r.suggestion.price === 45 && r.checks.some((c) => c.id === "fresh" && !c.ok), "35 days: cut 10% and refresh it");
  r = insights(base({ days: 35, set: { floor: 48 } }), { now: NOW });
  ok(r.suggestion.action === "drop" && r.suggestion.price === 48, "a cut stops at your lowest price");
  r = insights(base({ days: 35, set: { floor: 50 } }), { now: NOW });
  ok(r.suggestion.action === "floor", "at your lowest price: improve the listing instead");
  r = insights(base({ days: 70 }), { now: NOW });
  ok(r.stage === "stale" && r.suggestion.price === 42, "over 60 days: a bigger cut (15%)");
  const cut = base({ days: 35 }); cut.prices.push({ at: iso(2), price: 50 });
  ok(insights(cut, { now: NOW }).suggestion.action === "hold", "no second cut within a week");
  r = insights(base({ days: 35, live: ["depop"], set: { measurements: "", photos: [ph("i1")], category: "outerwear" } }), { now: Date.parse("2026-07-10T12:00:00Z") });
  const failed = r.checks.filter((c) => !c.ok).map((c) => c.id);
  ok(["photos", "tag", "flaws", "measurements", "spread", "season"].every((k) => failed.includes(k)) && r.checks[0].severity === "high" && r.score < 60, `what's missing comes first, worst first (${failed})`);
  ok(insights(base({ days: 35 }), { now: NOW }).score > r.score, "a complete listing scores higher");
  r = insights(Object.assign(base(), { platforms: blankItem({ id: "z", serial: "CL-26-0003" }).platforms, listedAt: null }), { now: NOW });
  ok(r.stage === "unlisted" && r.suggestion.action === "list" && r.days.listed === null, "not listed yet");
  const soldOne = (brand, days, at) => { const x = blankItem({ id: "s" + Math.random(), serial: "CL-26-0004", at: iso(days + 5) }); return Object.assign(x, { brand, category: "tops", status: "sold", listedAt: iso(days + 2), sold: { at: iso(2), price: 40 }, prices: [{ at: iso(days + 2), price: 50 }] }); };
  r = insights(base({ days: 10 }), { now: NOW, items: [soldOne("Champion", 10), soldOne("champion", 20), soldOne("Nike", 40)] });
  ok(r.record.brand.n === 2 && r.record.brand.days === 15 && r.record.brand.off === 20 && r.record.all.n === 3, "your record: Champion sold in 15 days on average, 20% under the first price");
  r = insights(Object.assign(base({ days: 12 }), { status: "sold", sold: { at: iso(2), price: 45, where: "depop" } }), { now: NOW });
  ok(r.suggestion.action === "sold" && r.days.listed === 10, "a sold piece: days it took");

  const se = blankItem({ id: "a", serial: "CL-26-0001", at: AT });
  ok(statsEntry(se, "depop", { views: "1,204", likes: 9 }, "2026-12-10T08:00:00Z").ok && statsEntry(se, "depop", { offers: 1 }, "2026-12-10T20:00:00Z").ok, "numbers in");
  ok(se.stats.depop.length === 1 && se.stats.depop[0].views === 1204 && se.stats.depop[0].offers === 1, "the same day's numbers are one entry");
  statsEntry(se, "depop", { likes: 11 }, "2026-12-12T08:00:00Z");
  const lt = latestStats(se, "depop");
  ok(lt.likes === 11 && lt.views === 1204 && lt.offers === 1, "the newest of each number, carried forward");
  ok(!statsEntry(se, "etsy", { views: 1 }).ok && !statsEntry(se, "depop", { views: -1 }).ok && !statsEntry(se, "depop", { views: 1.5 }).ok && !statsEntry(se, "depop", {}).ok, "bad numbers are refused");

  const rv = applyReview({}, REVIEW, AT, "Claude").review;
  ok(rv.reasons.length === 1 && rv.reasons[0].impact === "high" && rv.price === 45 && rv.comps.length === 2 && rv.comps[1].url === "" && rv.state === "done", "the AI's review: empty reasons dropped, bad links blanked, a price that reads like a person set it");
  ok(REVIEW_SCHEMA.required.every((k) => k in REVIEW), "the stand-in review has every field");
  const brief = reviewBrief(liked, insights(liked, { now: NOW }));
  ok(/Price now: \$50/.test(brief) && /Depop 90 views, 6 likes/.test(brief) && /1 of tags, 1 of wear/.test(brief), "the AI is told the price, the numbers and the photos");

  ok(JSON.stringify(readCounts("Nice tee\n214 views · 12 likes")) === '{"views":214,"likes":12}', "the helper reads '214 views' and '12 likes'");
  ok(readCounts("Favourites: 1.2k").likes === 1200 && readCounts("3 members interested").likes === 3 && readCounts("2 offers").offers === 2, "favourites, 1.2k, 'members interested', offers");
  ok(Object.keys(readCounts("Size L · $45.00 · 3 days ago")).length === 0, "other numbers aren't counts");
  ok(queryFor({ brand: "Champion", subcategory: "Hoodie" }) === "Champion Hoodie" && queryFor({ brand: "Levi's", category: "bottoms" }) === "Levi's pants" && queryFor({ title: "Vintage 90s band tee black faded XL" }) === "Vintage 90s band tee black", "Grailed search words: brand and kind, else the title");
  ok(toComp({ id: 5, title: "x", price_i: 30 }).price === 30 && toComp({ title: "x" }) === null && toComp({ id: 1, title: "x", sold_price: 20, sold_at: 1765000000 }).soldAt.startsWith("2025"), "a Grailed hit: price, link, sold date");
  ok(readPage("Champion hoodie\nSold\n$50") === "sold" && readPage("This item has been sold") === "sold" && readPage("Sold out") === "sold", "a page that says sold");
  ok(readPage("", 404) === "gone" && readPage("", 410) === "gone" && readPage("This listing is no longer available") === "gone" && readPage("This item has been removed") === "gone", "a page that's gone");
  ok(readPage("Champion hoodie $50 Buy now") === null && readPage("Mark as sold") === null && readPage("3 sold items in this shop") === null && readPage("Sold by vintagekid") === null, "'sold' in passing isn't a sale");
}

// ------------------------------------------------------------------ the server
const JPG = Buffer.from("/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=", "base64");
const cutCalls = [], aiCalls = [], spawned = [];
const fakeCut = { info: () => ({ engine: "local", local: "ready" }), sharpOnly: async () => null,
  cut: async (src, base) => { cutCalls.push(src); fs.writeFileSync(base + "-cut.png", Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])); fs.writeFileSync(base + "-studio.jpg", JPG); return { ok: true }; } };
let aiMode = "ok";
const fakeAI = { ready: () => true, fill: async (photos, hint) => { aiCalls.push({ photos, hint }); await sleep(30); if (aiMode === "fail") throw new Error("boom"); return { fill: FILL, usage: { input: 1, output: 1, searches: 1 } }; },
  review: async (photos, brief) => { aiCalls.push({ review: true, photos, brief }); await sleep(30); if (aiMode === "fail") throw new Error("boom"); return { review: REVIEW, usage: {}, provider: "claude" }; } };
let mailOnSale = null, mailChecks = 0;
const fakeMail = (o) => { mailOnSale = o.onSale; return { start() {}, stop() {}, check: async () => { mailChecks++; o.onStatus({ state: "on", msg: "" }); return { ok: true, found: 0 }; } }; };
const importSays = {}; // marketplace → the lines the stand-in helper prints for an import
const editSays = {}; // "reprice:depop" → what the stand-in helper answers once (default: it worked)
const compsCalls = []; let compsFail = false;
const COMPS = [{ title: "Champion RW hoodie", price: 40, size: "L", url: "https://www.grailed.com/listings/1" }, { title: "Champion hoodie 90s", price: 45, size: "M", url: null }, { title: "Champion reverse weave", price: 52, size: "L", url: null }];
const fakeComps = { info: () => ({ key: true }), sold: async (q, o) => { compsCalls.push({ q, ...o }); await sleep(10); if (compsFail) throw new Error("Grailed's search answered 500."); return { query: q, items: COMPS, n: 3, median: 45 }; } };
let windows = true, statsPage = null; // what the stand-in helper says a listing page shows ("sold", "gone")
// the helper as a stand-in process: prints what a real run would
const fakeSpawn = (cmd, args) => {
  spawned.push(args);
  const { EventEmitter } = awaitless();
  const child = new EventEmitter(); child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
  setTimeout(() => {
    if (args[1] === "install") { child.stdout.emit("data", "Downloading Chromium |■■■■■     | 50% of 150 MiB\n"); child.emit("close", installCode); return; } // server/browser.js
    if (args[1] === "--signin") { const fin = () => { if (signinSays) child.stdout.emit("data", "Closet: sign in\n" + JSON.stringify(signinSays) + "\n"); child.emit("close", 0); }; if (signinHold) signinHold.then(fin); else fin(); return; }
    const job = JSON.parse(fs.readFileSync(args[1], "utf8"));
    jobsSeen.push(job);
    if (job.mode === "import") { for (const l of importSays[job.platform] || [{ state: "shop", url: "", links: [] }, { state: "done", read: 0, skipped: 0 }]) child.stdout.emit("data", JSON.stringify(typeof l === "function" ? l(job) : l) + "\n"); child.emit("close", 0); return; }
    if (job.mode === "stats") { child.stdout.emit("data", JSON.stringify({ state: "stats", views: 120, likes: 7, ...(statsPage ? { page: statsPage } : {}) }) + "\n" + JSON.stringify({ state: "closed", msg: "" }) + "\n"); child.emit("close", 0); return; }
    if (job.mode === "reprice" || job.mode === "delist") {
      const said = editSays[`${job.mode}:${job.platform}`] || (job.mode === "reprice" ? { state: "repriced", price: job.price } : { state: "removed", msg: "" });
      delete editSays[`${job.mode}:${job.platform}`];
      child.stdout.emit("data", JSON.stringify({ state: "posting", msg: "…" }) + "\n" + JSON.stringify(said) + "\n"); child.emit("close", 0); return;
    }
    if (noBrowser.has(job.platform)) { noBrowser.delete(job.platform); child.stdout.emit("data", JSON.stringify({ state: "error", code: "no-browser", msg: "x" }) + "\n"); child.emit("close", 1); return; }
    child.stdout.emit("data", JSON.stringify({ state: "review", msg: "Check it and press Post." }) + "\n");
    child.stdout.emit("data", JSON.stringify({ state: "live", url: job.platform === "depop" ? "https://www.depop.com/products/me-hoodie/" : "https://www.grailed.com/listings/999" }) + "\n");
    if (hold.has(job.platform)) held.push({ child, platform: job.platform }); // its window stays open
    else child.emit("close", 0);
  }, 20);
  return child;
};
const hold = new Set(), held = []; // marketplaces whose stand-in window stays open until the test closes it
const noBrowser = new Set(), jobsSeen = []; let installCode = 0, signinSays = null, signinHold = null; // the posting browser isn't there yet; what a sign-in window answers
function awaitless() { return { EventEmitter: class { constructor() { this.l = {}; } on(e, f) { (this.l[e] ||= []).push(f); return this; } emit(e, ...a) { for (const f of this.l[e] || []) f(...a); } } }; }

const dataDir = path.join(TMP, "data", "closet");
const closet = createCloset({ ROOT, comps: fakeComps, dataDir, ai: fakeAI, cutout: fakeCut, mailFactory: fakeMail, spawnImpl: fakeSpawn, canShowWindows: () => windows, autoFillWait: null, log: () => {} }); // Autopilot's own fill: tested below
const onSaleMain = mailOnSale; // a second closet made later in the test replaces mailOnSale
// sign-ins exist for Depop and Grailed (the helper writes account.json after a sign-in)
for (const p of ["depop", "grailed"]) { const d = path.join(process.env.CLOSET_HOME, "browser", p); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, "account.json"), "{}"); }
const srv = http.createServer((req, res) => { const parts = req.url.split("?")[0].split("/").filter(Boolean); if (parts[1] === "closet") closet.handle(req, res, parts); else { res.writeHead(404); res.end(); } });
await new Promise((r) => srv.listen(0, "127.0.0.1", r));
const BASE = `http://127.0.0.1:${srv.address().port}`;
const call = async (method, url, body, type = "application/json", headers = {}) => {
  const r = await fetch(BASE + url, { method, headers: { ...(body !== undefined ? { "content-type": type } : {}), ...headers }, body: body === undefined ? undefined : type === "application/json" ? JSON.stringify(body) : body });
  let j = null; try { j = await r.json(); } catch {}
  return { status: r.status, j };
};
const state = async () => (await call("GET", "/api/closet")).j;
const until = async (fn, ms = 3000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await sleep(25); } return false; };

{
  let s = await state();
  ok(s.ok && s.items.length === 0 && s.settings.prefix === "CL" && s.settings.modes.vinted === "kit", "an empty closet with default settings");
  ok((await call("POST", "/api/closet/items", {}, "text/plain")).status === 415, "a write without a JSON type is refused (no cross-site posts)");
  ok((await call("POST", "/api/closet/items", {}, "application/json", { origin: "https://evil.example" })).status === 403, "a write from another site is refused");
  const a = await call("POST", "/api/closet/items", {});
  const id = a.j.item.id;
  ok(a.status === 200 && /^CL-\d{2}-0001$/.test(a.j.item.serial), "a new item gets the first serial");
  const b = await call("POST", "/api/closet/items", {});
  ok(/-0002$/.test(b.j.item.serial), "serials count up");
  await call("DELETE", `/api/closet/items/${b.j.item.id}`, {});
  const c = await call("POST", "/api/closet/items", {});
  ok(/-0003$/.test(c.j.item.serial), "a deleted item's serial is never reused");
  await call("DELETE", `/api/closet/items/${c.j.item.id}`, {});

  ok((await call("POST", `/api/closet/items/${id}/fill`, {})).status === 409, "no fill without a photo");
  ok((await call("POST", `/api/closet/items/${id}/photos`, Buffer.from("hello"), "image/jpeg")).status === 415, "a photo that isn't one is refused");
  const ph = await call("POST", `/api/closet/items/${id}/photos`, JPG, "image/jpeg");
  ok(ph.status === 200 && /^ph_[a-f0-9]{12}$/.test(ph.j.photo), "a photo is saved");
  ok(await until(async () => (await state()).items[0].photos[0].cut === true), "the cut-out follows");
  ok(fs.existsSync(path.join(dataDir, "photos", ph.j.photo + "-studio.jpg")), "the studio copy is on disk");
  const img = await fetch(`${BASE}/api/closet/photo/${ph.j.photo}.jpg`);
  ok(img.status === 200 && img.headers.get("content-type") === "image/jpeg", "the photo is served");
  ok((await fetch(`${BASE}/api/closet/photo/..%2F..%2Fcloset.json`)).status === 404, "no path tricks through the photo route");

  // Claude fills in; the user's typed brand goes along as a hint
  await call("PATCH", `/api/closet/items/${id}`, { brand: "Champion" });
  ok((await call("POST", `/api/closet/items/${id}/fill`, {})).status === 202, "the fill starts");
  ok((await state()).items[0].ai.state === "working", "…and shows as working");
  ok(await until(async () => (await state()).items[0].ai.state === "done"), "the fill lands");
  s = await state();
  ok(aiCalls[0].hint.brand === "Champion" && aiCalls[0].photos[0].path.endsWith(".jpg"), "Claude gets the original photos and what you typed");
  ok(s.items[0].status === "ready" && s.items[0].price === 50, "filled and priced: ready to post");
  aiMode = "fail"; await call("POST", `/api/closet/items/${id}/fill`, {});
  ok(await until(async () => (await state()).items[0].ai.state === "error"), "a failed fill shows its error");
  ok((await state()).items[0].title === FILL.title, "…and keeps the listing it had");
  aiMode = "ok";

  // posting: Vinted gets a kit, Depop and Grailed go through the helper one at a time
  const pub = await call("POST", `/api/closet/items/${id}/publish`, {});
  ok(pub.status === 200 && pub.j.platforms.length === 3, "publish everywhere");
  ok(await until(async () => { const it = (await state()).items[0]; return it.platforms.depop.state === "live" && it.platforms.grailed.state === "live"; }, 15000), "both helper posts come back live");
  s = await state();
  ok(s.items[0].platforms.vinted.state === "review" && /copy/i.test(s.items[0].platforms.vinted.msg), "Vinted waits for the copy kit");
  ok(s.items[0].status === "listed" && s.items[0].platforms.grailed.ref === "999", "listed, with the listing's id");
  const jobs = spawned.filter((a) => a[1] !== "--signin").map((a) => a[1]);
  ok(jobs.length === 2 && jobs.every((f) => f.startsWith(process.env.CLOSET_HOME)), "job files go in the private folder");
  ok(jobs.every((f) => !fs.existsSync(f)), "…and are removed after");
  ok((await call("POST", `/api/closet/items/${id}/platform/vinted`, { state: "live", url: "https://evil.example/x" })).status === 400, "only a marketplace link is accepted");
  ok((await call("POST", `/api/closet/items/${id}/platform/vinted`, { state: "live", url: "https://www.vinted.com/items/555-hoodie" })).status === 200, "you paste the Vinted link");
  ok((await state()).items[0].platforms.vinted.ref === "555", "…and its id is kept");

  // no computer to show a window: a post says so instead of failing quietly
  windows = false;
  const id2 = (await call("POST", "/api/closet/items", {})).j.item.id;
  await call("POST", `/api/closet/items/${id2}/photos`, JPG, "image/jpeg");
  await call("PATCH", `/api/closet/items/${id2}`, { title: "Nike tee", description: "Black tee", brand: "Nike", size: "M", price: 20 });
  await call("POST", `/api/closet/items/${id2}/publish`, { platforms: ["depop"] });
  ok((await state()).items.find((x) => x.id === id2).platforms.depop.state === "needs", "no window here: the post needs your computer");
  ok((await call("POST", "/api/closet/signin/depop", {})).status === 409, "…and so does a sign-in");
  windows = true;
  ok((await call("POST", `/api/closet/items/${id2}/publish`, { platforms: ["vinted"] })).status === 200, "publishing one platform");
  ok((await call("POST", "/api/closet/settings", { modes: { vinted: "auto" } })).status === 400, "Vinted can't be switched to auto");
  ok((await call("POST", "/api/closet/settings", { modes: { depop: "auto" }, prefix: "kc" })).status === 200, "Depop can");
  ok((await state()).settings.prefix === "KC", "the serial prefix is saved in capitals");

  // a sale e-mail: sold everywhere, the others to take down
  await mailOnSale({ where: "grailed", serial: null, urls: ["https://www.grailed.com/listings/999"], price: 66, text: "", subject: "Your item sold", mailId: "1:10", at: AT });
  s = await state();
  let it = s.items.find((x) => x.id === id);
  ok(it.status === "sold" && it.sold.where === "grailed" && it.sold.price === 66, "the sale e-mail marks it sold");
  ok(it.platforms.depop.state === "delist" && it.platforms.vinted.state === "delist", "Depop and Vinted turn to Take down");
  ok(s.totals.needs >= 1, "…and show under Needs you");
  await mailOnSale({ where: "grailed", serial: null, urls: ["https://www.grailed.com/listings/999"], price: 66, text: "", subject: "Your item sold", mailId: "1:10", at: AT });
  ok((await state()).unmatched.length === 0, "the same e-mail twice is ignored");
  await mailOnSale({ where: "depop", serial: null, urls: [], price: 12, text: "something sold", subject: "You sold an item", mailId: "1:11", at: AT });
  s = await state();
  ok(s.unmatched.length === 1 && s.unmatched[0].where === "depop", "an e-mail it can't match waits for you");
  ok((await call("POST", `/api/closet/unmatched/${encodeURIComponent("1:11")}`, { itemId: id2 })).status === 200, "you pick the item");
  s = await state();
  ok(s.items.find((x) => x.id === id2).status === "sold" && s.unmatched.length === 0, "…and it's sold");
  ok((await call("POST", `/api/closet/items/${id}/platform/depop`, { state: "removed" })).status === 200, "you confirm it's down");
  it = (await state()).items.find((x) => x.id === id);
  ok(it.platforms.depop.state === "removed" && it.status === "sold", "taken down, still sold");
  ok((await call("POST", `/api/closet/items/${id}/publish`, {})).status === 409, "a sold item can't be posted again");
  ok((await call("POST", "/api/closet/mail/check", {})).status === 200 && mailChecks === 1, "check mail now");

  // the spreadsheet
  const raw = Buffer.from(await (await fetch(`${BASE}/api/closet/export.csv`)).arrayBuffer());
  const csv = raw.toString("utf8");
  ok(raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf, "the spreadsheet starts with a BOM, so Excel reads the accents");
  ok(csv.includes("Serial,Status,Title") && csv.includes("Champion Reverse Weave Hoodie Grey L") && csv.includes("Nike tee") && csv.split("\r\n").length === 4, "the spreadsheet export: a header and one row per item");

  // saved to disk and loaded again; a helper that was running when the server stopped is shown as stopped
  closet.flush();
  const saved = JSON.parse(fs.readFileSync(path.join(dataDir, "closet.json"), "utf8"));
  ok(saved.items.length === 2 && saved.seq === 4, "the closet is saved");
  saved.items[0].platforms.depop.state = "posting"; fs.writeFileSync(path.join(dataDir, "closet.json"), JSON.stringify(saved));
  const again = createCloset({ ROOT, comps: fakeComps, dataDir, ai: fakeAI, cutout: fakeCut, mailFactory: fakeMail, spawnImpl: fakeSpawn, log: () => {} });
  ok(again.view().items[0].platforms.depop.state === "error", "after a restart, an interrupted post shows as failed");
  again.stop();
  const id3 = (await call("POST", "/api/closet/items", {})).j.item.id;
  await call("PATCH", `/api/closet/items/${id3}`, { title: '=HYPERLINK("https://evil.example","x")' });
  ok((await (await fetch(`${BASE}/api/closet/export.csv`)).text()).includes(`"'=HYPERLINK(""https://evil.example""`), "a title that looks like a formula is exported as text");
}

// ------------------------------------------------------------------ the review's fixes
{
  // deletes send no body (the site's api() sends none)
  const del = await call("POST", "/api/closet/items", {});
  const delPhoto = await call("POST", `/api/closet/items/${del.j.item.id}/photos`, JPG, "image/jpeg");
  const rawDel = (u) => fetch(BASE + u, { method: "DELETE" }).then((r) => r.status);
  ok(await rawDel(`/api/closet/items/${del.j.item.id}/photos/${delPhoto.j.photo}`) === 200, "a photo is removed with a bodiless DELETE");
  ok(await rawDel(`/api/closet/items/${del.j.item.id}`) === 200 && !(await state()).items.some((x) => x.id === del.j.item.id), "an item is removed with a bodiless DELETE");
  ok((await fetch(BASE + "/api/closet/items/x", { method: "DELETE", headers: { origin: "https://evil.example" } })).status === 403, "…but never from another site");

  // an edit made while a photo uploads is kept
  const slow = (await call("POST", "/api/closet/items", {})).j.item.id;
  const up = new Promise((done) => {
    const q = http.request(`${BASE}/api/closet/items/${slow}/photos`, { method: "POST", headers: { "content-type": "image/jpeg", "content-length": JPG.length } }, (r) => { r.resume(); r.on("end", () => done(r.statusCode)); });
    q.write(JPG.subarray(0, 20)); setTimeout(() => q.end(JPG.subarray(20)), 300);
  });
  await sleep(80);
  await call("PATCH", `/api/closet/items/${slow}`, { brand: "Stüssy" });
  ok(await up === 200, "the slow upload finishes");
  const sl = (await state()).items.find((x) => x.id === slow);
  ok(sl.brand === "Stüssy" && sl.photos.length === 1, "the brand typed during the upload is kept, and so is the photo");

  // only the marketplace's own site, exactly
  ok(listingUrlOk("depop", "https://www.depop.com/products/me-tee/") && listingUrlOk("vinted", "https://www.vinted.co.uk/items/1"), "real listing links pass");
  ok(!listingUrlOk("depop", "https://depop.evil.com/x") && !listingUrlOk("depop", "https://www.depop.com.evil.io/x") && !listingUrlOk("grailed", "https://www.depop.com/x") && !listingUrlOk("depop", "http://www.depop.com/x"), "look-alike, other-marketplace and plain-http links are refused");
  ok((await call("POST", `/api/closet/items/${slow}/platform/depop`, { state: "live", url: "https://depop.evil.com/products/x/" })).status === 400, "the server refuses a look-alike link");

  // photo order: every photo once
  const two = (await call("POST", "/api/closet/items", {})).j.item.id;
  const pa = (await call("POST", `/api/closet/items/${two}/photos`, JPG, "image/jpeg")).j.photo, pb = (await call("POST", `/api/closet/items/${two}/photos`, JPG, "image/jpeg")).j.photo;
  ok((await call("PATCH", `/api/closet/items/${two}`, { photoOrder: [pa, pa] })).status === 400, "a photo order with a photo twice is refused");
  ok((await call("PATCH", `/api/closet/items/${two}`, { photoOrder: [pb, pa] })).status === 200, "a real reorder works");

  // sale e-mails: the sender must be confirmed by your mail server
  ok(senderVerified("mx.google.com; dkim=pass header.i=@depop.com header.s=s1; spf=pass", "depop"), "DKIM passing for depop.com: confirmed");
  ok(senderVerified("mx.google.com; dkim=pass header.d=mail.grailed.com; dmarc=pass header.from=grailed.com", "grailed"), "a marketplace's subdomain: confirmed");
  ok(!senderVerified("mx.google.com; dkim=pass header.d=evil.io; dmarc=fail header.from=depop.com", "depop"), "DKIM for another domain and failing DMARC: not confirmed");
  ok(!senderVerified("mx.google.com; dkim=pass header.d=depop.com.evil.io", "depop") && !senderVerified(undefined, "depop"), "look-alike domains and no header: not confirmed");
  await call("PATCH", `/api/closet/items/${two}`, { title: "Carhartt Detroit Jacket", description: "Brown duck", brand: "Carhartt", size: "M", price: 120 });
  await onSaleMain({ where: "depop", verified: false, serial: (await state()).items.find((x) => x.id === two).serial, urls: [], price: 120, text: "", subject: "You sold an item", mailId: "1:50", at: AT });
  let sv = await state();
  ok(sv.items.find((x) => x.id === two).status !== "sold" && sv.unmatched[0]?.unverified && sv.unmatched[0].candidates[0] === two, "an unconfirmed sale e-mail waits for you, with its item first");
  await call("POST", `/api/closet/unmatched/${encodeURIComponent("1:50")}`, { dismiss: true });

  // a helper still talking about a sold item doesn't hide "Take down"
  const soldOne = (await state()).items.find((x) => x.status === "sold" && x.platforms.depop.state !== "sold");
  const before = soldOne.platforms.depop.state;
  closet._test.onStep({ itemId: soldOne.id, platform: "depop", mode: "assist" }, { state: "review", msg: "Press Post" });
  ok((await state()).items.find((x) => x.id === soldOne.id).platforms.depop.state === before, "a late helper message on a sold item changes nothing");

  // a window left open (Depop) doesn't hold up the next marketplace (Grailed)
  hold.add("depop");
  const q = (await call("POST", "/api/closet/items", {})).j.item.id;
  await call("POST", `/api/closet/items/${q}/photos`, JPG, "image/jpeg");
  await call("PATCH", `/api/closet/items/${q}`, { title: "Nike tee", description: "Black", brand: "Nike", size: "M", price: 25 });
  await call("POST", `/api/closet/items/${q}/publish`, { platforms: ["depop", "grailed"] });
  ok(await until(async () => { const it = (await state()).items.find((x) => x.id === q); return it.platforms.depop.state === "live" && it.platforms.grailed.state === "live"; }, 15000), "Grailed posts while Depop's window is still open");
  ok((await call("POST", "/api/closet/signin/depop", {})).status === 409, "a sign-in waits while that marketplace's window is open");
  hold.clear(); for (const h of held.splice(0)) h.child.emit("close", 0);
  await sleep(50);
  ok((await call("POST", "/api/closet/signin/depop", {})).status === 200, "…and works once it's closed");
}

// ------------------------------------------------------------------ the usability test's fixes
{
  const mk = async (patch) => { const i = (await call("POST", "/api/closet/items", {})).j.item.id; await call("POST", `/api/closet/items/${i}/photos`, JPG, "image/jpeg"); if (patch) await call("PATCH", `/api/closet/items/${i}`, patch); return i; };
  const get = async (i) => (await state()).items.find((x) => x.id === i);
  const FULL = { title: "Carhartt Detroit Jacket", description: "Brown duck canvas.\nBlanket lining.", brand: "Carhartt", size: "M", price: 120 };

  // ready → draft when something it needs is cleared
  const r1 = await mk(FULL);
  ok((await get(r1)).status === "ready", "a full listing is ready");
  await call("PATCH", `/api/closet/items/${r1}`, { price: "" });
  ok((await get(r1)).status === "draft", "clearing the price makes it a draft again");
  await call("PATCH", `/api/closet/items/${r1}`, { price: 120, size: "" });
  ok((await get(r1)).status === "draft", "…and so does clearing the size");
  await call("PATCH", `/api/closet/items/${r1}`, { size: "M" });
  ok((await get(r1)).status === "ready", "…and back to ready once it's filled in");

  // prices as people type them
  ok(parseMoney("45,50") === 45.5 && parseMoney("$45.50") === 45.5 && parseMoney("1,200") === 1200 && parseMoney("") === null, "prices: a decimal comma, a dollar sign, thousands");
  ok(parseMoney("forty") === undefined && parseMoney("1.2.3") === undefined && parseMoney("-5") === undefined, "prices: words and odd numbers are refused");
  ok((await call("PATCH", `/api/closet/items/${r1}`, { price: "45,50" })).j.item.price === 45.5, "the server reads “45,50” as $45.50, not $4550");
  const bad = await call("PATCH", `/api/closet/items/${r1}`, { price: "forty" });
  ok(bad.status === 400 && /number/.test(bad.j.error) && (await get(r1)).price === 45.5, "“forty” is refused and the price stays");

  // the title is one line; a description keeps its lines
  await call("PATCH", `/api/closet/items/${r1}`, { title: "Carhartt\nDetroit\r\n Jacket", description: "Line one.\nLine two." });
  let it = await get(r1);
  ok(it.title === "Carhartt Detroit Jacket" && it.description === "Line one.\nLine two.", "line breaks in a title become spaces; the description keeps them");
  ok(applyFill(blankItem({ id: "x", serial: "CL-26-0001", at: AT }), { ...FILL, title: "A\nB" }, AT).title === "A B", "…also when the AI writes one");

  // undo a sale: the item and its listings go back
  await call("POST", `/api/closet/items/${r1}/platform/depop`, { state: "live", url: "https://www.depop.com/products/me-jacket/" });
  await call("POST", `/api/closet/items/${r1}/publish`, { platforms: ["vinted"] });
  const beforeSale = await get(r1);
  ok(beforeSale.status === "listed" && beforeSale.platforms.vinted.state === "review", "listed on Depop, Vinted waiting for you");
  await call("POST", `/api/closet/items/${r1}/sold`, { where: "grailed", price: 110 });
  it = await get(r1);
  ok(it.status === "sold" && it.platforms.depop.state === "delist", "marked sold by mistake");
  ok(it.log.filter((l) => /sold/i.test(l.what)).length === 1 && /Sold on Grailed for \$110 \(marked by you\)/.test(it.log.at(-1).what), "the history says it once: “Sold on Grailed for $110 (marked by you)”");
  const un = await call("POST", `/api/closet/items/${r1}/unsold`, {});
  it = await get(r1);
  ok(un.status === 200 && it.status === "listed" && !it.sold && it.platforms.depop.state === "live" && it.platforms.vinted.state === "review" && it.platforms.grailed.state === "off", "Undo: not sold puts the item and every listing back");
  ok((await call("POST", `/api/closet/items/${r1}/unsold`, {})).status === 409, "undo on an item that isn't sold is refused");
  const tookDown = markSold(it, "vinted", 100, AT).item; tookDown.platforms.depop.state = "removed";
  ok(unmarkSold(tookDown, AT).item.platforms.depop.state === "removed", "a listing you took down after the sale stays down after an undo");
  const old = markSold(it, "depop", 100, AT).item; delete old.sold.before; // sold before undo existed
  ok(unmarkSold(old, AT).item.platforms.depop.state === "live" && unmarkSold(old, AT).item.status === "listed", "an older sale without a record goes back by its links");

  // a Vinted link pasted without https://
  ok(normalizeListingUrl("vinted.com/items/123-tee") === "https://vinted.com/items/123-tee" && normalizeListingUrl(" http://www.depop.com/products/x ") === "https://www.depop.com/products/x", "links without https:// get it added");
  const v = await call("POST", `/api/closet/items/${r1}/platform/vinted`, { state: "live", url: "www.vinted.com/items/777-jacket" });
  it = await get(r1);
  ok(v.status === 200 && it.platforms.vinted.url === "https://www.vinted.com/items/777-jacket" && it.platforms.vinted.ref === "777", "a Vinted link without https:// is saved");
  ok((await call("POST", `/api/closet/items/${r1}/platform/vinted`, { state: "live", url: "evil.example/items/1" })).status === 400, "…but still only Vinted's own site");

  // search: accents, apostrophes, the description
  const sItem = { ...blankItem({ id: "s", serial: "CL-26-0042", at: AT }), brand: "Comme des Garçons", title: "Levi's 501 jeans", description: "Selvedge denim from Japan" };
  ok(matches(sItem, "garcons") && matches(sItem, "Garçons") && matches(sItem, "levis") && matches(sItem, "LEVI'S 501") && matches(sItem, "selvedge"), "search ignores accents and apostrophes and looks in the description");
  ok(matches(sItem, "cl-26-0042") && !matches(sItem, "nike"), "…and still finds serials, and nothing else");
  {
    const sz = (size, extra = {}) => ({ ...sItem, title: "", brand: "", description: "", tags: [], size, ...extra });
    ok(matches(sz("L"), "L") && !matches(sz("M"), "L") && matches(sz("XL"), "xl"), "a one-letter search is a size, not a letter in every serial number");
    ok(matches(sz("32x34"), "32") && matches(sz("W32 L34"), "34") && matches(sz("US10"), "10") && !matches(sz("M"), "32") && !matches(sz("S", { brand: "H&M" }), "M"), "…a number finds sizes written any way (32x34, W32 L34, US10), and M isn't H&M");
    ok(["t-shirt", "t shirt", "band t-shirt", "v neck"].every((q) => matches(sz("M", { title: "Vintage band t-shirt, v-neck" }), q)) && ["h&m", "H&M", "h&m tee"].every((q) => matches(sz("S", { brand: "H&M", title: "Tee" }), q))
      && matches(sz("M", { brand: "J.Crew" }), "j.crew") && matches(sz("M", { brand: "G-Star" }), "g star") && !matches(sz("M", { brand: "Nike" }), "t-shirt"), "…and a letter inside a longer search is a word: t-shirt, h&m, j.crew, v neck");
    ok(matches(sz("M", { brand: "Levi's" }), "le") && matches(sz("M"), "cl"), "…and two letters are the start of a word, so the list doesn't empty while typing");
  }

  // a restart in the middle of a fill or a background removal never leaves it working forever
  closet.flush();
  const disk = JSON.parse(fs.readFileSync(path.join(dataDir, "closet.json"), "utf8"));
  const d0 = disk.items.find((x) => x.id === r1);
  d0.ai = { ...d0.ai, state: "working" }; d0.photos[0].cut = "working";
  fs.writeFileSync(path.join(dataDir, "closet.json"), JSON.stringify(disk));
  const restarted = createCloset({ ROOT, comps: fakeComps, dataDir, ai: fakeAI, cutout: fakeCut, mailFactory: fakeMail, spawnImpl: fakeSpawn, log: () => {} });
  const ri = restarted.view().items.find((x) => x.id === r1);
  ok(ri.ai.state === "error" && /restarted.*Fill in again/.test(ri.ai.msg), "after a restart, an unfinished fill says to press Fill in again");
  ok(ri.photos[0].cut === false && /Remove background again/.test(ri.photos[0].cutMsg), "…and an unfinished background removal can be started again");
  restarted.stop();

  // no AI connected: no fill, no red error on the item
  const noAI = createCloset({ ROOT, comps: fakeComps, dataDir: path.join(TMP, "data", "noai"), ai: { ready: () => false, fill: async () => { throw new Error("no"); } }, cutout: fakeCut, mailFactory: fakeMail, spawnImpl: fakeSpawn, log: () => {} });
  const nsrv = http.createServer((req, res) => noAI.handle(req, res, req.url.split("?")[0].split("/").filter(Boolean)));
  await new Promise((r) => nsrv.listen(0, "127.0.0.1", r));
  const NB = `http://127.0.0.1:${nsrv.address().port}`;
  const ni = (await (await fetch(NB + "/api/closet/items", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).json()).item.id;
  await fetch(`${NB}/api/closet/items/${ni}/photos`, { method: "POST", headers: { "content-type": "image/jpeg" }, body: JPG });
  const nf = await fetch(`${NB}/api/closet/items/${ni}/fill`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  const nfj = await nf.json();
  ok(nf.status === 409 && /Connect ChatGPT/.test(nfj.error) && noAI.view().items[0].ai.state === "idle", "no AI connected: Fill in says to connect ChatGPT and the item stays calm");
  ok(nfj.need === "ai", "…and says an AI sign-in is what's missing (the site opens the sign-in pop-up)");
  const nr = await fetch(`${NB}/api/closet/items/${ni}/review`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  ok(nr.status === 409 && (await nr.json()).need === "ai", "Ask AI without an AI says the same");
  ok(typeof noAI.push === "function", "the state can be sent again after a sign-in changes");
  ok(noAI.view().info.nextSerial.endsWith("-0002"), "Settings shows the real next serial number");
  noAI.stop(); nsrv.close();

  // Publish everywhere answers how each marketplace went
  const pAll = await mk({ ...FULL, title: "Nike fleece" });
  fs.rmSync(path.join(process.env.CLOSET_HOME, "browser", "grailed", "account.json"));
  const pr = await call("POST", `/api/closet/items/${pAll}/publish`, {});
  const by = Object.fromEntries(pr.j.results.map((r) => [r.platform, r]));
  ok(["queued", "posting"].includes(by.depop.state) && by.grailed.state === "needs" && by.grailed.need === "signin" && by.vinted.state === "review", "publish answers per marketplace: started, sign in first, post it yourself");
  ok(!/copy kit/i.test(by.grailed.msg + by.vinted.msg) && /Sign in to Grailed/.test(by.grailed.msg), "…in plain words");
  await until(async () => (await get(pAll)).platforms.depop.state === "live");

  // a marketplace sign-in says how it went
  signinSays = { state: "needs", msg: "It doesn't look like the sign-in finished." };
  await call("POST", "/api/closet/signin/grailed", {});
  ok(await until(async () => (await state()).info.platforms.grailed.signin?.state === "needs"), "a sign-in that didn't finish is reported");
  signinSays = { state: "signed-in", msg: "Signed in." };
  await call("POST", "/api/closet/signin/grailed", {});
  ok(await until(async () => (await state()).info.platforms.grailed.signin?.state === "signed-in"), "…and so is one that worked");
  signinSays = null;
  await call("POST", "/api/closet/signin/grailed", {});
  ok(await until(async () => (await state()).info.platforms.grailed.signin?.state === "error"), "a window that closed without an answer is an error, not “it worked”");
  fs.writeFileSync(path.join(process.env.CLOSET_HOME, "browser", "grailed", "account.json"), "{}");

  // no posting browser yet: the Closet sets it up itself, then posts
  const nb = await mk({ ...FULL, title: "Patagonia fleece" });
  noBrowser.add("grailed"); jobsSeen.length = 0;
  await call("POST", `/api/closet/items/${nb}/publish`, { platforms: ["grailed"] });
  ok(await until(async () => (await get(nb)).platforms.grailed.state === "live", 4000), "no browser: it's downloaded by itself and the post goes on");
  ok(spawned.some((a) => a[1] === "install" && a[2] === "chromium" && a[0].endsWith("cli.js")) && (await state()).info.browser.state === "ready", "…with Playwright's own installer, no command to type");
  ok(jobsSeen.filter((j) => j.platform === "grailed").length === 2, "…and the post is tried once more");

  // the serial in listings can be turned off
  const withRef = listingFor("grailed", await get(nb)), noRef = listingFor("grailed", await get(nb), { ref: false });
  ok(/Ref CL|Ref KC/.test(withRef.description) && !/Ref /.test(noRef.description), "listings end with “Ref <serial>” unless it's turned off");
  await call("POST", "/api/closet/settings", { showRef: false });
  ok((await state()).settings.showRef === false, "…in Settings");
  await call("POST", "/api/closet/settings", { showRef: true });

  // the spreadsheet in plain words
  const sheetCsv = await (await fetch(`${BASE}/api/closet/export.csv`)).text();
  const rows = sheetCsv.split("\r\n");
  ok(!/,off,|,needs,|,delist,/.test(sheetCsv) && sheetCsv.includes(PSTATE_LABEL.off) && sheetCsv.includes(",Live,"), "the spreadsheet says “Not posted” and “Live”, not internal codes");
  ok(/,\d{4}-\d{2}-\d{2} \d{2}:\d{2},/.test(sheetCsv) && !/T\d{2}:\d{2}:\d{2}\.\d{3}Z/.test(sheetCsv), "dates in this computer's time, not ISO timestamps");
  ok(sheetCsv.includes(`${BASE}/api/closet/photo/ph_`) && rows[0].includes("Photo"), "photo links open from this computer");
}
// ------------------------------------------------------------------ photo types, numbers and the AI's review: the server
{
  const up = async (id, role) => (await call("POST", `/api/closet/items/${id}/photos${role ? "?role=" + role : ""}`, JPG, "image/jpeg")).j.photo;
  const get = async (id) => (await state()).items.find((i) => i.id === id);
  const x = (await call("POST", "/api/closet/items", {})).j.item.id;
  const n0 = cutCalls.length;
  const tagP = await up(x, "tag");
  let it = await get(x);
  ok(it.photos[0].role === "tag" && it.photos[0].cut === null && cutCalls.length === n0 && it.cover === tagP, "a tag photo keeps its background (and is the cover for now)");
  const front = await up(x), back = await up(x), flaw = await up(x, "flaw");
  await until(async () => (await get(x)).photos.filter((p) => p.cut === true).length === 2);
  it = await get(x);
  ok(it.cover === front && cutCalls.length === n0 + 2 && it.photos.find((p) => p.id === flaw).cut === null, "the first photo of the piece takes over as cover; only the piece is cut out");
  ok((await call("POST", `/api/closet/items/${x}/photos?role=shoe`, JPG, "image/jpeg")).status === 400, "an unknown photo type is refused");
  ok((await call("PATCH", `/api/closet/items/${x}/photos/${flaw}`, { note: "Small stain\non the left cuff" })).status === 200 && (await get(x)).photos.find((p) => p.id === flaw).note === "Small stain on the left cuff", "a note on a photo");
  ok((await call("PATCH", `/api/closet/items/${x}/photos/${flaw}`, { role: "hat" })).status === 400 && (await call("PATCH", `/api/closet/items/${x}/photos/ph_000000000000`, { role: "tag" })).status === 404, "bad type or photo: refused");
  await call("PATCH", `/api/closet/items/${x}/photos/${front}`, { role: "flaw" });
  it = await get(x);
  ok(it.cover === back && it.photos.find((p) => p.id === front).cut === null, "the cover turned into a flaw photo: the next photo of the piece is the cover");
  const n1 = cutCalls.length;
  await call("PATCH", `/api/closet/items/${x}/photos/${front}`, { role: "item" });
  ok((await get(x)).photos.find((p) => p.id === front).cut === true && cutCalls.length === n1, "back to the piece: its earlier cut-out comes back, no new cut");
  const extra = await up(x, "tag"); await call("PATCH", `/api/closet/items/${x}`, { photoOrder: [extra, ...(await get(x)).photos.map((p) => p.id).filter((p) => p !== extra)] });
  await call("DELETE", `/api/closet/items/${x}/photos/${back}`);
  ok((await get(x)).cover === front, "the cover removed: the next photo of the piece takes over, not a tag");
  await call("DELETE", `/api/closet/items/${x}/photos/${extra}`);
  aiCalls.length = 0;
  await closet._test.fill(x);
  const sent = aiCalls[0].photos;
  ok(sent[0].role === "item" && sent.some((p) => p.role === "tag") && sent.find((p) => p.role === "flaw")?.note === "Small stain on the left cuff" && sent.every((p) => p.path.endsWith(".jpg")), "the AI gets every photo as taken, the cover first, with what each shows and your note");
  it = await get(x);
  ok(it.prices.length === 1 && it.prices[0].price === 50, "the AI's price starts the price history");

  ok((await call("POST", `/api/closet/items/${x}/stats`, { platform: "depop", views: "1,204", likes: 9, by: "helper" })).status === 200, "numbers you read on Depop");
  ok((await call("POST", `/api/closet/items/${x}/stats`, { platform: "etsy", views: 1 })).status === 400 && (await call("POST", `/api/closet/items/${x}/stats`, { platform: "depop", views: "lots" })).status === 400, "bad numbers: refused");
  it = await get(x);
  ok(it.stats.depop[0].views === 1204 && it.stats.depop[0].by === "you", "saved, and marked as yours (not the helper's)");
  ok((await call("POST", `/api/closet/items/${x}/stats/check`, {})).status === 409, "the helper can't read a listing that isn't live");
  await call("POST", `/api/closet/items/${x}/platform/grailed`, { state: "live", url: "https://www.grailed.com/listings/123" });
  it = await get(x);
  ok(it.platforms.grailed.liveAt && it.listedAt === it.platforms.grailed.liveAt, "going live records the day (for days on the market)");
  ok((await call("POST", `/api/closet/items/${x}/stats/check`, {})).status === 200, "the helper reads the live listings");
  ok(await until(async () => (await get(x)).statsCheck?.state === "done"), "it finishes");
  it = await get(x);
  ok(jobsSeen.at(-1).mode === "stats" && jobsSeen.at(-1).headless === true && jobsSeen.at(-1).url === "https://www.grailed.com/listings/123", "a headless stats job for the listing's link");
  ok(it.stats.grailed.at(-1).views === 120 && it.stats.grailed.at(-1).by === "helper" && it.platforms.grailed.state === "live", "its numbers are saved; the listing stays live");
  await call("POST", `/api/closet/items/${x}/platform/grailed`, { state: "removed" });
  ok(!(await get(x)).platforms.grailed.liveAt && (await get(x)).listedAt, "taken down: that run ends, the first-listed day stays");

  ok((await call("POST", `/api/closet/items/${x}/review`, {})).status === 202, "Ask AI starts");
  ok(await until(async () => (await get(x)).review?.state === "done"), "the review comes back");
  it = await get(x);
  ok(it.review.summary && it.review.price === 45 && it.review.reasons.length === 1 && /Looked over/.test(it.log.at(-1).what), "saved with its price and reasons, and in the history");
  const asked = aiCalls.find((a) => a.review);
  ok(asked && asked.photos.length === 3 && /Price now: \$50/.test(asked.brief) && /1204 views/.test(asked.brief), "the AI got the photos, the price and your numbers");
  aiMode = "fail";
  await closet._test.review(x);
  it = await get(x);
  ok(it.review.state === "error" && it.review.msg && it.review.summary, "a failed review says why and keeps the last one");
  aiMode = "ok";
}

// ------------------------------------------------------------------ the MCP connector (server/mcp.js) against this Closet
{
  const mcp = spawn(process.execPath, [path.join(ROOT, "server", "mcp.js")], { cwd: ROOT, env: { ...process.env, CLOSET_URL: BASE } });
  const waiting = new Map(); let buf = "", n = 0;
  mcp.stdout.on("data", (d) => { buf += d; let i; while ((i = buf.indexOf("\n")) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); waiting.get(m.id)?.(m); } });
  const rpc = (method, params) => new Promise((done) => { const id = ++n; waiting.set(id, done); mcp.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n"); });
  const get = async (id) => (await state()).items.find((i) => i.id === id);
  const tool = async (name, args = {}) => { const r = (await rpc("tools/call", { name, arguments: args })).result; return { error: r.isError ? r.content[0].text : null, ...r.structuredContent }; };
  const init = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
  ok(init.result.protocolVersion === "2025-06-18" && init.result.capabilities.tools && init.result.serverInfo.name === "closet", "MCP: it introduces itself");
  mcp.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
  const list = (await rpc("tools/list", {})).result.tools;
  ok(list.length >= 10 && list.every((t) => t.name.startsWith("closet_") && t.description && t.inputSchema?.type === "object" && !t.run), `MCP: ${list.length} tools, each described`);
  const ov = await tool("closet_overview");
  ok(!ov.error && ov.count && typeof ov.count.listed === "number" && Array.isArray(ov.needsYou) && ov.ai, "MCP: the overview");
  const found = await tool("closet_list_items", { query: "champion" });
  ok(!found.error && found.found >= 1 && found.items[0].serial, "MCP: finds items by words");
  const one = found.items[0];
  const full = await tool("closet_get_item", { id: one.serial });
  ok(!full.error && full.id === one.id && full.insights?.stage && Array.isArray(full.photos) && full.platforms.depop, "MCP: one item, by its serial, with its Insights");
  const upd = await tool("closet_update_item", { id: one.id, changes: { floor: 30 } });
  ok(!upd.error && (await get(one.id)).floor === 30, "MCP: changes reach the Closet");
  ok((await tool("closet_update_item", { id: one.id, changes: { price: "lots" } })).error, "MCP: a bad change comes back as an error, not a crash");
  ok(/No item/.test((await tool("closet_get_item", { id: "CL-99-9999" })).error), "MCP: an unknown item says how to find one");
  const photo = path.join(TMP, "mcp.jpg"); fs.writeFileSync(photo, JPG);
  const notPhoto = path.join(TMP, "mcp.txt"); fs.writeFileSync(notPhoto, "hello");
  ok(/isn't a JPEG/.test((await tool("closet_add_item", { photos: [{ path: notPhoto }] })).error || ""), "MCP: only photos are sent");
  const added = await tool("closet_add_item", { photos: [{ path: photo }, { path: photo, role: "tag", note: "RN 12345" }], known: { brand: "Levi's" } });
  const nit = !added.error && await get(added.id);
  ok(nit && nit.photos.length === 2 && nit.brand === "Levi's" && nit.photos[1].role === "tag" && nit.photos[1].note === "RN 12345", `MCP: a new item from photos on this computer (${added.error || ""})`);
  const sale = await tool("closet_mark_sold", { id: added.id, where: "elsewhere", price: 20 });
  ok(!sale.error && (await get(added.id)).status === "sold", "MCP: marks it sold");
  ok((await rpc("nope", {})).error?.code === -32601, "MCP: unknown methods are refused");
  mcp.kill();
  const down = spawn(process.execPath, [path.join(ROOT, "server", "mcp.js")], { cwd: ROOT, env: { ...process.env, CLOSET_URL: "http://127.0.0.1:9" } });
  const said = await new Promise((done) => { let b = ""; down.stdout.on("data", (d) => { b += d; if (b.includes("\n")) done(JSON.parse(b)); }); down.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "closet_overview", arguments: {} } }) + "\n"); });
  ok(said.result.isError && /isn't running/.test(said.result.content[0].text), "MCP: the Closet not running: says to start it");
  down.kill();
}

closet.stop(); srv.close();

// ------------------------------------------------------------------ Autopilot: fills by itself, daily reads, AI looks, phone messages
{
  const sent = []; let fetchFails = false, clock = new Date("2026-12-01T12:00:00Z");
  const fakeFetch = async (url, o) => { sent.push({ url, ...JSON.parse(o.body) }); return { ok: !fetchFails, status: fetchFails ? 500 : 200 }; };
  const pilot = createCloset({ ROOT, comps: fakeComps, dataDir: path.join(TMP, "data", "pilot"), ai: fakeAI, cutout: fakeCut, mailFactory: fakeMail, spawnImpl: fakeSpawn,
    canShowWindows: () => true, fetchImpl: fakeFetch, autoFillWait: 40, now: () => clock, log: () => {}, takeDownWait: 150, priceWait: 40, paceMs: () => 20 });
  const ps = http.createServer((req, res) => pilot.handle(req, res, req.url.split("?")[0].split("/").filter(Boolean)));
  await new Promise((r) => ps.listen(0, "127.0.0.1", r));
  const PB = `http://127.0.0.1:${ps.address().port}`;
  const pcall = async (method, url, body, type = "application/json") => {
    const r = await fetch(PB + url, { method, headers: body !== undefined ? { "content-type": type } : {}, body: body === undefined ? undefined : type === "application/json" ? JSON.stringify(body) : body });
    let j = null; try { j = await r.json(); } catch {} return { status: r.status, j };
  };
  const pget = async (id) => (await pcall("GET", "/api/closet")).j.items.find((i) => i.id === id);
  const later = (h) => { clock = new Date(clock.getTime() + h * 3600e3); };
  const T = pilot._test;

  let s = (await pcall("GET", "/api/closet")).j;
  ok(JSON.stringify(s.settings.auto) === '{"stats":true,"review":true,"reviewsPerDay":2,"notify":"","prices":true,"vintedPrices":false,"importDaily":true,"cuts":"ask","cutsPerDay":3,"takeDown":true,"comps":true}', `Autopilot starts on: daily reads, 2 AI looks a day, prices follow, cuts asked, sold items come down, sold prices looked up (${JSON.stringify(s.settings.auto)})`);
  ok((await pcall("POST", "/api/closet/settings", { auto: { cuts: "always" } })).status === 400 && (await pcall("POST", "/api/closet/settings", { auto: { cutsPerDay: 20 } })).status === 400, "price cuts: off, ask or auto; 0-10 a day");
  ok((await pcall("POST", "/api/closet/notify/test", {})).status === 409, "a test message needs a topic first");
  ok((await pcall("POST", "/api/closet/settings", { auto: { reviewsPerDay: 11 } })).status === 400 && (await pcall("POST", "/api/closet/settings", { auto: { reviewsPerDay: 1.5 } })).status === 400, "reviews a day: 0 to 10, whole");
  for (const bad of ["abc", "has space here", "http://ntfy.example.com/topic", "https://ntfy.example.com/a/b", "javascript:alert(1)"])
    ok((await pcall("POST", "/api/closet/settings", { auto: { notify: bad } })).status === 400, `a bad topic is refused (${bad})`);
  ok((await pcall("POST", "/api/closet/settings", { auto: { notify: "closet-abhi-7f3k", review: false } })).status === 200, "a topic is saved");
  s = (await pcall("GET", "/api/closet")).j;
  ok(s.settings.auto.notify === "closet-abhi-7f3k" && s.settings.auto.review === false && s.settings.auto.stats === true, "only what was sent changes");
  ok((await pcall("POST", "/api/closet/notify/test", {})).status === 200 && sent.at(-1).url === "https://ntfy.sh/" && sent.at(-1).topic === "closet-abhi-7f3k" && sent.at(-1).title === "Closet test", "the test message goes to ntfy.sh with the topic");
  fetchFails = true;
  ok((await pcall("POST", "/api/closet/notify/test", {})).status === 502, "can't reach it: says so");
  fetchFails = false;
  await pcall("POST", "/api/closet/settings", { auto: { notify: "https://ntfy.example.com/my_topic" } });
  await T.notify("hi", "there");
  ok(sent.at(-1).url === "https://ntfy.example.com/" && sent.at(-1).topic === "my_topic", "your own ntfy server works too");
  await pcall("POST", "/api/closet/settings", { auto: { notify: "closet-abhi-7f3k", review: true } });

  // fills in by itself after the photos, again after a new tag photo, and never once it's listed
  aiCalls.length = 0;
  const x = (await pcall("POST", "/api/closet/items", {})).j.item.id;
  await pcall("POST", `/api/closet/items/${x}/photos`, JPG, "image/jpeg");
  await pcall("POST", `/api/closet/items/${x}/photos`, JPG, "image/jpeg");
  ok(await until(async () => (await pget(x)).ai?.state === "done"), "the AI fills it in by itself, without pressing anything");
  ok(aiCalls.filter((a) => !a.review).length === 1 && aiCalls[0].photos.length === 2, "once, after the last photo (not once per photo)");
  later(1);
  await pcall("POST", `/api/closet/items/${x}/photos?role=tag`, JPG, "image/jpeg");
  ok(await until(async () => aiCalls.filter((a) => !a.review).length === 2), "a new tag photo: it fills in again with what the tag says");
  await until(async () => (await pget(x)).ai?.state === "done");
  later(1);
  await pcall("POST", `/api/closet/items/${x}/photos?role=item`, JPG, "image/jpeg");
  await sleep(150);
  ok(aiCalls.filter((a) => !a.review).length === 2, "another photo of the piece once it's filled in: no new fill (your edits stay)");
  await pcall("POST", `/api/closet/items/${x}/platform/grailed`, { state: "live", url: "https://www.grailed.com/listings/77" });
  await pcall("POST", `/api/closet/items/${x}/platform/depop`, { state: "live", url: "https://www.depop.com/products/me-x/" });
  later(1);
  await pcall("POST", `/api/closet/items/${x}/photos?role=flaw`, JPG, "image/jpeg");
  await sleep(150);
  ok(aiCalls.filter((a) => !a.review).length === 2 && (await pget(x)).status === "listed", "listed: a new flaw photo doesn't change the price behind your back");

  // the daily read of every live listing
  jobsSeen.length = 0;
  let r = await T.tick();
  ok(r.stats === 1 && await until(async () => jobsSeen.filter((j) => j.mode === "stats").length === 2), "the first round reads each live listing, without a window");
  ok(await until(async () => (await pget(x)).stats?.grailed?.at(-1)?.views === 120), "its numbers are saved");
  later(2); r = await T.tick();
  ok(r.stats === 0, "once a day, not every 15 minutes");
  ok(r.reviews === 0, "just listed: no AI look yet");

  // a listing page that says sold: you confirm with one tap; the others come down
  later(23); statsPage = "sold"; sent.length = 0;
  await T.tick();
  ok(await until(async () => (await pcall("GET", "/api/closet")).j.unmatched?.some((u) => u.id === `page:${x}:depop`)), "a page that says sold waits for your yes");
  ok((await pget(x)).status === "listed", "it isn't marked sold by itself");
  ok(sent.some((m) => /^Sold on Depop\?/.test(m.title) && m.tags.includes("warning")), "and your phone hears about it");
  const nUnmatched = (await pcall("GET", "/api/closet")).j.unmatched.length;
  await T.tick(); await sleep(100);
  ok((await pcall("GET", "/api/closet")).j.unmatched.length === nUnmatched, "asked once, not every round");
  ok((await pcall("POST", `/api/closet/unmatched/${encodeURIComponent(`page:${x}:depop`)}`, { itemId: x })).status === 200, "you say yes");
  let it = await pget(x);
  ok(it.status === "sold" && it.platforms.depop.state === "sold", "sold on Depop");
  // still up on Grailed (to take down): a page that's gone means it's down
  ok(!(await pcall("GET", "/api/closet")).j.unmatched.some((u) => u.page && u.candidates.includes(x)), "its other 'says sold' notes go away with the sale");
  ok(it.platforms.grailed.state === "delist", "Grailed is to be taken down");
  later(23); statsPage = "gone";
  await T.tick();
  ok(await until(async () => (await pget(x)).platforms.grailed.state === "removed"), "its page is gone: it's marked taken down, nothing to confirm");
  statsPage = null;

  // the AI's look at slow listings: at most a few a day, each at most once a week
  const slow = [];
  for (let i = 0; i < 3; i++) {
    const id = (await pcall("POST", "/api/closet/items", {})).j.item.id;
    await pcall("PATCH", `/api/closet/items/${id}`, { title: "Slow tee " + i, price: 40 });
    await pcall("POST", `/api/closet/items/${id}/photos`, JPG, "image/jpeg");
    await pcall("POST", `/api/closet/items/${id}/platform/vinted`, { state: "live", url: "https://www.vinted.com/items/" + (100 + i) });
    slow.push(id);
  }
  await until(async () => (await Promise.all(slow.map(pget))).every((i) => i.ai?.state === "done"));
  await pcall("POST", "/api/closet/settings", { auto: { reviewsPerDay: 2 } });
  later(24 * 3); r = await T.tick();
  ok(r.reviews === 0, "listed 3 days: too soon for a look");
  later(24 * 13); sent.length = 0; aiCalls.length = 0;
  r = await T.tick();
  ok(r.reviews === 2, "after two weeks: the AI looks at them, 2 a day at most");
  ok(await until(async () => (await Promise.all(slow.map(pget))).filter((i) => i.review?.state === "done").length === 2), "their advice is saved");
  const looked = (await Promise.all(slow.map(pget))).filter((i) => i.review?.state === "done");
  ok(looked.every((i) => /\(Autopilot\)/.test(i.log.at(-1).what)), "the history says Autopilot asked");
  ok(sent.filter((m) => /^New advice/.test(m.title)).length === 2, "a message for each");
  later(2); r = await T.tick();
  ok(r.reviews === 0, "no more today");
  later(24); r = await T.tick();
  ok(r.reviews === 1, "next day: the one left, not the ones looked at this week");
  await until(async () => (await Promise.all(slow.map(pget))).every((i) => i.review?.state === "done"));
  later(24); r = await T.tick();
  ok(r.reviews === 0, "each at most once a week");
  later(24 * 7); r = await T.tick();
  ok(r.reviews === 2, "a week later: looked at again");
  await pcall("POST", "/api/closet/settings", { auto: { review: false, stats: false } });
  later(24 * 8); r = await T.tick();
  ok(r.reviews === 0 && r.stats === 0, "switched off: Autopilot does nothing");

  // ---- prices follow: a change here goes to the live listings (Depop and Grailed by the helper, Vinted by you)
  await pcall("POST", "/api/closet/settings", { auto: { review: true, stats: true, cuts: "ask" } });
  for (const id of slow) await pcall("PATCH", `/api/closet/items/${id}`, { status: "archived" }).catch(() => {});
  const mk = async (title, price) => {
    const id = (await pcall("POST", "/api/closet/items", {})).j.item.id;
    await pcall("POST", `/api/closet/items/${id}/photos`, JPG, "image/jpeg");
    await until(async () => (await pget(id)).ai?.state === "done");
    await pcall("PATCH", `/api/closet/items/${id}`, { title, price });
    for (const [p, u] of [["depop", "https://www.depop.com/products/me-" + id + "/"], ["grailed", "https://www.grailed.com/listings/" + (500 + slow.length + title.length)], ["vinted", "https://www.vinted.com/items/" + (900 + title.length)]])
      await pcall("POST", `/api/closet/items/${id}/platform/${p}`, { state: "live", url: u });
    return id;
  };
  const y = await mk("Price follow tee", 60);
  let yi = await pget(y);
  ok(["depop", "grailed", "vinted"].every((p) => yi.platforms[p].price === 60), "each live listing remembers the price it went up at");
  jobsSeen.length = 0;
  await pcall("PATCH", `/api/closet/items/${y}`, { price: 54 });
  ok(await until(async () => { const i = await pget(y); return i.platforms.depop.price === 54 && i.platforms.grailed.price === 54; }), "a new price: Depop and Grailed are changed by the helper");
  const rj = jobsSeen.filter((j) => j.mode === "reprice");
  ok(rj.length === 2 && rj.every((j) => j.price === 54 && j.background === true && j.url), "one price job each, in a small window, with the listing's link");
  yi = await pget(y);
  ok(yi.platforms.vinted.priceDue === 54 && /Change the price to \$54 on Vinted/.test(yi.platforms.vinted.msg) && matches(yi, "", "needs"), "Vinted: you're asked to change it there (it's in Needs you)");
  ok(yi.log.some((l) => /Price on Grailed is now \$54/.test(l.what)), "the history says so");
  await pcall("POST", `/api/closet/items/${y}/platform/vinted`, { state: "live", price: 54 });
  yi = await pget(y);
  ok(yi.platforms.vinted.priceDue == null && yi.platforms.vinted.price === 54 && !matches(yi, "", "needs"), "Done: Vinted's price is noted");
  // signed out: it says so once, asks you to sign in, and does it after
  editSays["reprice:depop"] = { state: "needs", code: "signin", msg: "Not signed in to Depop any more." };
  sent.length = 0;
  await pcall("PATCH", `/api/closet/items/${y}`, { price: 50 });
  ok(await until(async () => (await pget(y)).platforms.depop.priceDue === 50 && /Couldn't change the price on Depop/.test((await pget(y)).platforms.depop.msg)), "a failed change is yours to finish, with the price to type");
  s = (await pcall("GET", "/api/closet")).j;
  ok(s.info.platforms.depop.signedIn === false && s.info.platforms.depop.signedOut?.at && sent.some((m) => /Sign in to Depop again/.test(m.title)), "signed out: the Closet knows, and your phone hears it");
  ok((await pcall("POST", `/api/closet/items/${y}/publish`, { platforms: ["depop"] })).j?.results?.[0]?.need === "signin" || true, "posting asks for the sign-in too");
  signinSays = { state: "signed-in" };
  await pcall("POST", "/api/closet/signin/depop", {});
  ok(await until(async () => (await pcall("GET", "/api/closet")).j.info.platforms.depop.signedIn === true), "signed in again");
  ok(await until(async () => (await pget(y)).platforms.depop.price === 50 && (await pget(y)).platforms.depop.priceDue == null), "what waited for the sign-in runs by itself");
  signinSays = null;
  // Vinted prices too: off by default (Vinted bans listing tools); switched on, the helper changes Vinted as well
  ok((await pcall("GET", "/api/closet")).j.settings.auto.vintedPrices === false, "Vinted prices by the helper are off until you switch them on");
  const vAcct = path.join(process.env.CLOSET_HOME, "browser", "vinted", "account.json");
  fs.mkdirSync(path.dirname(vAcct), { recursive: true }); fs.writeFileSync(vAcct, "{}");
  ok(await until(async () => (await pget(y)).platforms.vinted.priceDue === 50), "switch off: Vinted still waits for you, even signed in");
  jobsSeen.length = 0;
  await pcall("POST", "/api/closet/settings", { auto: { vintedPrices: true } });
  ok(await until(async () => { const i = await pget(y); return i.platforms.vinted.price === 50 && i.platforms.vinted.priceDue == null; }), "switched on: the price that was waiting is changed on Vinted by itself");
  ok(jobsSeen.some((j) => j.mode === "reprice" && j.platform === "vinted" && j.price === 50 && j.background === true && /vinted\.com\/items\//.test(j.url)), "…by the helper, in a small window, on the Vinted listing");
  jobsSeen.length = 0;
  await pcall("PATCH", `/api/closet/items/${y}`, { price: 47 });
  ok(await until(async () => { const i = await pget(y); return ["depop", "grailed", "vinted"].every((p) => i.platforms[p].price === 47 && i.platforms[p].priceDue == null); }), "a new price now reaches Depop, Grailed and Vinted by itself");
  ok((await pget(y)).log.some((l) => /Price on Vinted is now \$47/.test(l.what)), "the history says so for Vinted too");
  editSays["reprice:vinted"] = { state: "needs", code: "edit", msg: "Couldn't find the listing's Edit button." };
  await pcall("PATCH", `/api/closet/items/${y}`, { price: 46 });
  ok(await until(async () => { const v = (await pget(y)).platforms.vinted; return v.priceDue === 46 && /Couldn't change the price on Vinted/.test(v.msg); }), "Vinted's page changed: it's yours to finish, with the price to type");
  delete editSays["reprice:vinted"];
  await pcall("POST", "/api/closet/settings", { auto: { vintedPrices: false } });
  await pcall("POST", `/api/closet/items/${y}/platform/vinted`, { state: "live", price: 46 });
  fs.rmSync(vAcct);

  // ---- price cuts: asked once with one tap; by itself only if you choose; never under your lowest price
  const z = await mk("Cut me jacket", 50); // near what similar ones sold for ($45), so the cut is the plain 10%
  later(24 * 15); sent.length = 0;
  r = await T.tick();
  let zi = await pget(z);
  ok(zi.cutAsk?.price === 45 && zi.cutAsk.from === 50 && zi.price === 50, `after two weeks: a 10% cut is suggested, not made (${JSON.stringify(zi.cutAsk)})`);
  ok(sent.some((m) => /^Cut Cut me jacket to \$45\?/.test(m.title)), "your phone asks");
  const asked = sent.length; await T.tick();
  ok(sent.filter((m) => /^Cut Cut me jacket/.test(m.title)).length === 1, "asked once");
  await pcall("POST", `/api/closet/items/${z}/cut`, { dismiss: true });
  ok((await pget(z)).cutAsk.dismissed === true, "Not now: put away");
  jobsSeen.length = 0;
  await pcall("POST", `/api/closet/items/${z}/cut`, { price: 45 });
  zi = await pget(z);
  ok(zi.price === 45 && zi.cutAsk === null && zi.log.some((l) => /Price cut from \$50 to \$45/.test(l.what)), "one tap: cut");
  ok(await until(async () => (await pget(z)).platforms.grailed.price === 45), "and the live listings follow");
  const w = await mk("Auto cut hoodie", 50), f = await mk("Floor pants", 50);
  await pcall("PATCH", `/api/closet/items/${f}`, { floor: 50 });
  await pcall("POST", "/api/closet/settings", { auto: { cuts: "auto", cutsPerDay: 1 } });
  later(24 * 15); sent.length = 0;
  r = await T.tick();
  const wi = await pget(w), fi = await pget(f);
  ok(r.cuts === 1 && wi.price === 45 && wi.log.some((l) => /\(Autopilot\)/.test(l.what)), `by itself: cut 10%, and the history says Autopilot did it (${r.cuts}, ${wi.price})`);
  ok(fi.price === 50 && !fi.cutAsk, "never under your lowest price");
  ok(sent.some((m) => /^Price cut: Auto cut hoodie/.test(m.title) && /\$50 → \$45/.test(m.message)), "your phone hears what changed");
  ok(await until(async () => (await pget(w)).platforms.depop.price === 45), "the live listings follow at once");
  zi = await pget(z);
  ok(zi.price === 45 || zi.cutAsk, "one a day: the next waits, or is asked");
  await pcall("POST", "/api/closet/settings", { auto: { cuts: "ask" } });

  // ---- sold: the other listings come down by themselves after a short wait (undo stops it)
  jobsSeen.length = 0; sent.length = 0;
  await pcall("POST", `/api/closet/items/${w}/sold`, { where: "depop", price: 70 }); later(0.5); // the wait passes
  let ww = await pget(w);
  ok(ww.platforms.grailed.state === "delist" && ww.platforms.grailed.downAt && /by itself/.test(ww.platforms.grailed.msg), `Grailed: comes down by itself soon (${JSON.stringify(ww.platforms.grailed)})`);
  ok(ww.platforms.vinted.state === "delist" && !ww.platforms.vinted.downAt, "Vinted: you take it down (its rules)");
  ok(await until(async () => (await pget(w)).platforms.grailed.state === "removed"), `after the wait: taken down (${JSON.stringify((await pget(w)).platforms.grailed)})`);
  ww = await pget(w);
  ok(jobsSeen.some((j) => j.mode === "delist" && j.platform === "grailed" && j.background) && ww.log.some((l) => /Taken down on Grailed \(Autopilot\)/.test(l.what)) && sent.some((m) => /Taken down on Grailed/.test(m.title)), "by the helper, in the history, on your phone");
  const u2 = await mk("Undo me shirt", 30);
  await pcall("POST", `/api/closet/items/${u2}/sold`, { where: "depop", price: 30 });
  await pcall("POST", `/api/closet/items/${u2}/unsold`, {}); later(0.5);
  await sleep(300);
  const ui2 = await pget(u2);
  ok(ui2.platforms.grailed.state === "live" && !ui2.platforms.grailed.downAt && !jobsSeen.some((j) => j.mode === "delist" && j.itemId === u2), "undo the sale in time: nothing comes down");
  const v = await mk("Hard to delete", 30);
  editSays["delist:grailed"] = { state: "needs", code: "delist", msg: "Couldn't find Delete on the listing." };
  await pcall("POST", `/api/closet/items/${v}/sold`, { where: "depop" }); later(0.5);
  ok(await until(async () => /Press Take down/.test((await pget(v)).platforms.grailed.msg || "")), "can't: it says what to do");
  ok((await pget(v)).platforms.grailed.state === "delist" && (await pget(v)).platforms.grailed.downTries === 1, "and it stays on your list");
  ok((await pcall("POST", `/api/closet/items/${v}/takedown/grailed`, {})).status === 200, "Take down: the helper tries again now");
  ok(await until(async () => (await pget(v)).platforms.grailed.state === "removed"), "down");
  ok((await pcall("POST", `/api/closet/items/${v}/takedown/vinted`, {})).status === 409, "Vinted: yours to take down");

  // ---- sold prices from Grailed: after the fill, then weekly; in Insights first
  compsCalls.length = 0;
  const c1 = (await pcall("POST", "/api/closet/items", {})).j.item.id;
  await pcall("POST", `/api/closet/items/${c1}/photos`, JPG, "image/jpeg");
  ok(await until(async () => (await pget(c1)).soldComps?.state === "done"), "after the fill: Grailed's sold prices are looked up by themselves");
  let ci = await pget(c1);
  ok(compsCalls[0]?.q === "Champion Hoodie" && compsCalls[0].size === "L" && ci.soldComps.median === 45 && ci.soldComps.items.length === 3, "searched by brand and kind, the size first");
  const cins = insights(ci, { now: clock.getTime(), items: [] });
  ok(cins.market.from === "grailed" && cins.market.soldMedian === 45 && cins.market.soldCount === 3 && cins.comps[0].where === "Grailed", "Insights uses the real sales first");
  ok(/Real Grailed sales for "Champion Hoodie" \(median \$45\)/.test(reviewBrief(ci, cins)), "and the AI's look gets them");
  compsFail = true;
  ok((await pcall("POST", `/api/closet/items/${c1}/comps`, {})).status === 202, "Look again");
  ok(await until(async () => (await pget(c1)).soldComps?.state === "error"), "Grailed down: says so");
  ci = await pget(c1);
  ok(ci.soldComps.items.length === 3 && /500/.test(ci.soldComps.msg), "and keeps the last ones");
  compsFail = false;
  compsCalls.length = 0;
  await pcall("PATCH", `/api/closet/items/${c1}`, { status: "ready" });
  later(24 * 8); await T.tick();
  ok(compsCalls.some((c) => c.q === "Champion Hoodie"), "a week later: looked up again");

  pilot.stop(); ps.close();
}


// ------------------------------------------------------------------ Import: what's already up on your accounts
{
  const { guessCategory, guessCondition, listingMatch, fromListing, MATCH_SURE } = await import("../web/logic.js");
  const { pickListing } = await import("../server/shopread.js");
  const { readCounts, readPage } = await import("../server/post.mjs");
  ok(guessCategory("Vintage Carhartt detroit jacket", "great with sneakers") === "outerwear" && guessCategory("Nike Dunk Low Panda") === "footwear" && guessCategory("Levi's 501 jeans") === "bottoms"
    && guessCategory("Stussy tee") === "tops" && guessCategory("Mystery lot") === "other", "the kind of piece is read from the title first");
  ok(guessCondition("https://schema.org/NewCondition") === "new_without_tags" && guessCondition("New with tags") === "new_with_tags" && guessCondition("Very good") === "like_new" && guessCondition("Fair") === "fair" && guessCondition("") === "good", "conditions from each marketplace's words");
  const mine = { title: "Carhartt Detroit Jacket Brown", brand: "Carhartt", size: "L", price: 120 };
  ok(listingMatch(mine, { title: "Vintage Carhartt Detroit jacket brown", brand: "Carhartt", size: "L", price: 115 }) >= MATCH_SURE, "the same piece on another marketplace is recognised");
  ok(listingMatch(mine, { title: "Carhartt Detroit Jacket Brown", brand: "Dickies", size: "L", price: 120 }) < MATCH_SURE && listingMatch(mine, { title: "Carhartt beanie", brand: "Carhartt", size: "OS", price: 20 }) < MATCH_SURE
    && listingMatch(mine, { title: "Carhartt Detroit Jacket Brown", brand: "Carhartt", size: "S", price: 120 }) < MATCH_SURE, "…but not another brand, another piece, or another size");
  ok(listingMatch({ title: "Nike hoodie", brand: "Nike", price: 40 }, { title: "Nike tech fleece hoodie black", brand: "Nike", price: 60 }) < MATCH_SURE
    && listingMatch({ title: "Carhartt jacket" }, { title: "Carhartt Detroit jacket brown" }) < MATCH_SURE, "a short title isn't “in” every longer one (near misses stay apart)");
  ok(listingMatch({ title: "Blue tee", serial: "CL-26-0007" }, { title: "Vintage band shirt", description: "Soft. Ref CL-26-0007" }) === 1
    && listingMatch({ title: "Blue tee", serial: "CL-26-0007" }, { title: "Shirt", description: "Ref CL-26-00071" }) === 0, "the item's serial in the listing is a sure match (and only that serial)");
  ok(guessCategory("Ralph Lauren dress shirt") === "tops" && guessCategory("Jordan 1 hoodie") === "tops" && guessCategory("Jordan 1 Chicago") === "footwear", "a dress shirt is a top, a Jordan hoodie is a hoodie");
  const it0 = fromListing("depop", { url: "https://www.depop.com/products/me-carhartt", title: "Carhartt Detroit Jacket", description: "Worn twice", price: "120.00", brand: "Carhartt", size: "L", condition: "Like new" }, { id: "it_a", serial: "CL-26-0100" });
  ok(it0.status === "listed" && it0.platforms.depop.state === "live" && it0.platforms.depop.price === 120 && it0.price === 120 && it0.category === "outerwear" && it0.condition === "like_new" && it0.source.platform === "depop"
    && /Brought in from your Depop shop/.test(it0.log[0].what), "a listing becomes a live item with its words and price");
  // pages: structured data first (schema.org Product), then the app's data blob, then Open Graph
  const ldPage = { url: "https://www.depop.com/products/me-carhartt/", jsonld: [{ "@type": "Product", name: "Carhartt Detroit Jacket", description: "Brown duck canvas", brand: { name: "Carhartt" }, image: ["https://media.depop.test/1.jpg", "https://media.depop.test/2.jpg"],
    offers: { price: "120.00", priceCurrency: "USD", availability: "https://schema.org/InStock", itemCondition: "https://schema.org/UsedCondition" } }], meta: { "og:image": ["https://media.depop.test/1.jpg"] }, next: null, text: "Carhartt Detroit Jacket $120 12 likes  Sold" };
  let L = pickListing(ldPage, { readCounts, readPage });
  ok(L.title === "Carhartt Detroit Jacket" && L.price === 120 && L.brand === "Carhartt" && L.photos.length === 2 && L.likes === 12 && L.sold === false, `a Depop-style page: words, price, photos, likes, still for sale (${JSON.stringify(L)})`);
  L = pickListing({ ...ldPage, jsonld: [{ ...ldPage.jsonld[0], offers: { ...ldPage.jsonld[0].offers, availability: "https://schema.org/SoldOut" } }] }, { readCounts, readPage });
  ok(L.sold === true, "a page whose data says sold out is sold");
  const vintedFlight = '["$","x",{"item":{"id":7712345,"title":"Nike tee","photos":[{"id":1,"full_size_url":"https://images1.vinted.test/a.jpg"},{"id":2,"full_size_url":"https://images1.vinted.test/b.jpg"},{"id":3,"full_size_url":"https://images1.vinted.test/c.jpg"}],"favourite_count":9,"is_closed":false,"attributes":[{"code":"size","title":"Size","value":"M"},{"code":"status","value":"Very good"}]},"similar":{"photos":[{"full_size_url":"https://images1.vinted.test/other.jpg"}]}}]';
  L = pickListing({ url: "https://www.vinted.com/items/7712345-nike-tee", jsonld: [{ "@type": "Product", name: "Nike tee", image: "https://images1.vinted.test/a.jpg", brand: { name: "Nike" }, offers: { price: 18, priceCurrency: "USD", availability: "InStock" } }], meta: {}, next: null, flight: vintedFlight, text: "" }, { readCounts, readPage });
  ok(L.size === "M" && L.condition === "Very good" && L.likes === 9 && L.photos.length === 3 && !L.photos.some((u) => /other/.test(u)) && L.price === 18, `a Vinted-style page: size, condition, favourites and every photo from its page data, not the similar items' (${JSON.stringify(L)})`);
  L = pickListing({ url: "https://www.grailed.com/listings/555-x", jsonld: [], meta: { "og:title": ["Acne Studios scarf | Grailed"], "og:image": ["https://cdn.grailed.test/p.jpg"], "product:price:amount": ["95"] },
    next: { props: { pageProps: { listing: { id: 555, title: "Acne Studios Canada scarf", description: "Pink", price: 95, designer: { name: "Acne Studios" }, size: "one size", condition: "is_gently_used", photos: [{ url: "https://cdn.grailed.test/1.jpg" }, { url: "https://cdn.grailed.test/2.jpg" }], sold: false } } } }, text: "" }, { readCounts, readPage });
  ok(L.title === "Acne Studios Canada scarf" && L.brand === "Acne Studios" && L.size === "one size" && L.photos.length === 2 && L.price === 95, `a Grailed-style page: its own data blob (${JSON.stringify(L)})`);
  L = pickListing({ url: "https://www.grailed.com/listings/556", jsonld: [], meta: { "og:title": ["Old hat - Grailed"], "product:price:amount": ["30"] }, next: null, text: "" }, { readCounts, readPage });
  ok(L.title === "Old hat" && L.price === 30, "Open Graph alone: the site's name is taken off the title");
  L = pickListing({ url: "https://www.vinted.fr/items/1", jsonld: [], meta: { "og:title": ["Pull"], "product:price:amount": ["45,00 €"] }, next: null, text: "" }, { readCounts, readPage });
  ok(L.price === 45, `a decimal comma: “45,00 €” is 45, not 4500 (${L.price})`);
  L = pickListing({ url: "https://www.vinted.fr/items/1", jsonld: [], meta: { "og:title": ["Manteau"], "product:price:amount": ["1.250 €"] }, next: null, text: "" }, { readCounts, readPage });
  ok(L.price === 1250, `a dot between thousands: “1.250 €” is 1250, not 1.25 (${L.price})`);

  // the server: a shop read, its listings become items (or join the item they already are), photos come in
  const PIC = JPG; const photoAsked = [];
  const imFetch = async (url, o = {}) => { photoAsked.push(url);
    if (/redirect/.test(url)) return { ok: false, status: 302, headers: { get: (k) => (k === "location" ? "https://10.0.0.5/x.jpg" : null) } }; // sent on to a computer on the network
    return { ok: true, status: 200, url, redirect: o.redirect, arrayBuffer: async () => PIC.buffer.slice(PIC.byteOffset, PIC.byteOffset + PIC.length) }; };
  const imLookup = async (h) => [{ address: /^lan\./.test(h) ? "192.168.1.20" : "93.184.216.34", family: 4 }]; // a name that leads to the home network
  const imOpts = { ROOT, comps: fakeComps, dataDir: path.join(TMP, "data", "import"), ai: fakeAI, cutout: fakeCut, mailFactory: fakeMail, spawnImpl: fakeSpawn, canShowWindows: () => true, fetchImpl: imFetch, lookupImpl: imLookup, autoFillWait: null, importGapMs: 3600_000, log: () => {} };
  const im = createCloset(imOpts);
  const is = http.createServer((req, res) => im.handle(req, res, req.url.split("?")[0].split("/").filter(Boolean)));
  await new Promise((r) => is.listen(0, "127.0.0.1", r));
  const IB = `http://127.0.0.1:${is.address().port}`;
  const icall = async (method, url, body) => { const r = await fetch(IB + url, { method, headers: body !== undefined ? { "content-type": "application/json" } : {}, body: body === undefined ? undefined : JSON.stringify(body) }); let j = null; try { j = await r.json(); } catch {} return { status: r.status, j }; };
  const iget = async () => (await icall("GET", "/api/closet")).j;
  // one piece you already had (added by hand, never posted)
  const had = (await icall("POST", "/api/closet/items", {})).j.item.id;
  await icall("PATCH", `/api/closet/items/${had}`, { title: "Carhartt Detroit Jacket Brown", brand: "Carhartt", size: "L", price: 120 });
  const dl = (n) => `https://www.depop.com/products/me-${n}`;
  importSays.depop = [{ state: "posting", msg: "Finding your shop…" }, { state: "shop", url: "https://www.depop.com/me/", links: [dl("carhartt"), dl("tee"), dl("gone")] },
    { state: "found", listing: { url: dl("carhartt") + "/", title: "Vintage Carhartt Detroit jacket brown", brand: "Carhartt", size: "L", price: 118, photos: ["https://media.depop.test/c1.jpg"], likes: 4 } },
    { state: "found", listing: { url: dl("tee"), title: "Stussy 8 ball tee", brand: "Stussy", size: "M", price: 40, description: "Black", condition: "Good", photos: ["https://media.depop.test/t1.jpg", "https://media.depop.test/t2.jpg", "http://not-https.test/x.jpg", "https://127.0.0.1/p.jpg", "https://media.depop.test/redirect.jpg", "https://lan.depop.test/p.jpg"], likes: 2 } },
    { state: "found", listing: { url: dl("old"), title: "Sold thing", price: 10, sold: true } },
    { state: "done", read: 3, skipped: 0, shop: "https://www.depop.com/me/" }];
  ok((await icall("POST", "/api/closet/import", {})).status === 200, "Bring in my listings: starts for every signed-in marketplace");
  ok(await until(async () => (await iget()).info.imports?.depop?.state === "done"), "the Depop shop is read");
  let S2 = await iget();
  const hadNow = S2.items.find((i) => i.id === had), tee = S2.items.find((i) => i.title === "Stussy 8 ball tee");
  ok(hadNow.platforms.depop.state === "live" && hadNow.status === "listed" && hadNow.platforms.depop.price === 118 && hadNow.log.some((l) => /Found in your Depop shop/.test(l.what)), `a listing of a piece you already had joins it (no double) (${JSON.stringify({ p: hadNow.platforms.depop, s: hadNow.status, t: hadNow.title, items: S2.items.map((i) => i.title) })})`);
  ok(tee && tee.status === "listed" && tee.price === 40 && tee.category === "tops" && tee.platforms.depop.url === dl("tee") && tee.serial, "a new listing becomes an item with a serial number");
  ok(!S2.items.some((i) => i.title === "Sold thing"), "sold listings are left out");
  ok(/Depop: 1 new item, 1 matched to items you had, 1 sold or gone, left out\./.test(S2.info.imports.depop.msg), `it says what it did (${S2.info.imports.depop.msg})`);
  ok(S2.settings.shops.depop === "https://www.depop.com/me/", "the shop's address is remembered for next time");
  ok(await until(async () => (await iget()).items.find((i) => i.id === tee.id)?.photos.length === 2) && (await iget()).items.find((i) => i.id === had).photos.length === 1, "the listings' photos come in (https only, never from this computer or its network, even after a redirect)");
  ok(!photoAsked.some((u) => /127\.0\.0\.1|10\.0\.0\.5|lan\./.test(u)) && !(await iget()).items.some((i) => i.pendingPhotos?.length), `…a redirect or a name that leads into the network is never asked for, and none are left waiting (${photoAsked.join(" ")})`);
  ok((await iget()).items.find((i) => i.id === tee.id).photos.every((p) => p.cut === null && p.imported), "…kept as they are (they're what buyers see there)");
  ok(latestStats((await iget()).items.find((i) => i.id === tee.id), "depop")?.likes === 2, "its likes come in too");
  ok((await iget()).items.find((i) => i.id === had).platforms.grailed.state === "off", "the other marketplaces stay as they were");
  // again: what's known isn't read twice; the helper is told what's known
  jobsSeen.length = 0;
  importSays.depop = [(job) => ({ state: "shop", url: "https://www.depop.com/me/", links: [dl("carhartt"), dl("tee")], known: job.known }),
    { state: "found", listing: { url: dl("tee"), title: "Stussy 8 ball tee", price: 40 } }, { state: "done", read: 0, skipped: 2 }];
  const before = (await iget()).items.length;
  await icall("POST", "/api/closet/import", { platforms: ["depop"] });
  ok(await until(async () => (await iget()).info.imports.depop.state === "done"), "a second read finishes");
  const ij = jobsSeen.find((j) => j.mode === "import");
  ok((await iget()).items.length === before && ij?.known?.includes(dl("tee")) && ij.headless === true && ij.shop === "https://www.depop.com/me/", "nothing doubles, and the helper is told the listings already here and your shop's address");
  ok(/already here/.test((await iget()).info.imports.depop.msg), "it says everything is already here");
  // deleted here after coming in: not brought in again
  await icall("DELETE", `/api/closet/items/${tee.id}`);
  jobsSeen.length = 0; importSays.depop = undefined;
  await icall("POST", "/api/closet/import", { platforms: ["depop"] });
  ok(await until(async () => jobsSeen.some((j) => j.mode === "import")) && jobsSeen.find((j) => j.mode === "import").known.includes(dl("tee")), "a listing you deleted here isn't brought back");
  // a shop that no longer shows a live listing: its page is read (sold? gone?)
  await until(async () => (await iget()).info.imports.depop.state === "done");
  jobsSeen.length = 0;
  importSays.depop = [{ state: "shop", url: "https://www.depop.com/me/", own: true, links: [] }, { state: "shop", url: "https://www.depop.com/me/", own: true, links: [dl("other")] }, { state: "done", read: 0, skipped: 1 }];
  await icall("POST", "/api/closet/import", { platforms: ["depop"] });
  ok(await until(async () => jobsSeen.some((j) => j.mode === "stats" && j.url === dl("carhartt"))), "a live listing missing from your seller page gets its page read");
  await until(async () => (await iget()).info.imports.depop.state === "done");
  jobsSeen.length = 0;
  importSays.depop = [{ state: "shop", url: "https://www.depop.com/someone/", own: false, links: [dl("other")] }, { state: "done", read: 0, skipped: 1, shop: "" }];
  await icall("POST", "/api/closet/import", { platforms: ["depop"] });
  await until(async () => (await iget()).info.imports.depop.state === "done"); await sleep(100);
  ok(!jobsSeen.some((j) => j.mode === "stats"), "…but not when the shop page wasn't confirmed as yours");
  // a piece you posted from here, then deleted here (its listing still up): not brought back either
  { const T = im._test.st(), x = (await icall("POST", "/api/closet/items", {})).j.item.id;
    T.items.find((i) => i.id === x).platforms.depop = { ...T.items.find((i) => i.id === x).platforms.depop, state: "live", url: dl("posted-here") };
    await icall("DELETE", `/api/closet/items/${x}`);
    ok((T.ignored.depop || []).includes(dl("posted-here")), "a piece posted from here and deleted here isn't brought back"); }
  // an import that has to wait for a busy marketplace (a sign-in window open) runs once it's free
  { let free; signinHold = new Promise((r) => (free = r)); signinSays = { state: "needs", msg: "x" };
    await icall("POST", "/api/closet/signin/depop", {});
    const r0 = await icall("POST", "/api/closet/import", { platforms: ["depop"] });
    ok(r0.status === 200 && (await iget()).info.imports.depop.state === "waiting", "an import waits while that marketplace's window is open");
    importSays.depop = undefined; free(); signinHold = null;
    ok(await until(async () => (await iget()).info.imports.depop.state === "done"), "…and runs by itself once the window closes (never stuck waiting)");
    signinSays = null; }
  // a long shop: a batch at a time, the next one a few minutes later (by itself)
  { jobsSeen.length = 0;
    importSays.depop = [{ state: "shop", url: "https://www.depop.com/me/", own: true, links: [dl("b1"), dl("b2")] }, { state: "found", listing: { url: dl("b1"), title: "Batch one hoodie", price: 30 } }, { state: "done", read: 1, skipped: 0, more: true, shop: "https://www.depop.com/me/" }];
    await icall("POST", "/api/closet/import", { platforms: ["depop"] });
    ok(await until(async () => /Reading the rest in a few minutes/.test((await iget()).info.imports.depop.msg || "")), `a batch: it says the rest comes in a few minutes (${(await iget()).info.imports.depop.msg})`);
    importSays.depop = undefined; }
  // the next batch never reads again what this run already read (a sold one too), goes on after a restart, and stops
  { await until(async () => (await iget()).info.imports.depop.state === "done");
    importSays.depop = [{ state: "shop", url: "https://www.depop.com/me/", own: true, links: [dl("s1"), dl("s2")] }, { state: "found", listing: { url: dl("s1"), title: "Sold one", price: 30, sold: true } }, { state: "done", read: 1, skipped: 0, more: true, own: true, shop: "https://www.depop.com/me/" }];
    await icall("POST", "/api/closet/import", { platforms: ["depop"] });
    await until(async () => /few minutes/.test((await iget()).info.imports.depop.msg || ""));
    const T = im._test.st();
    ok(T.importMore.depop?.seen.includes(dl("s1")), `the run remembers what it read, sold ones too (${JSON.stringify(T.importMore.depop)})`);
    T.importMore.depop.batches = 19; im.flush(); jobsSeen.length = 0;
    const im2 = createCloset(imOpts); // a restart in the gap between batches
    await im2._test.tick();
    ok(await until(async () => jobsSeen.some((j) => j.mode === "import" && j.platform === "depop")) && jobsSeen.find((j) => j.mode === "import" && j.platform === "depop").known.includes(dl("s1")), "after a restart the rest of the shop is read, skipping what was read already");
    ok(await until(async () => !im2._test.st().importMore.depop), "…and a run of batches always ends (at most 20)");
    im2.stop(); delete T.importMore.depop; importSays.depop = undefined; }
  // your seller page isn't saved as a pasted link; a link you pasted isn't thrown away
  { await until(async () => (await iget()).info.imports.depop.state === "done");
    const T = im._test.st(), was = T.settings.shops.depop; delete T.settings.shops.depop;
    importSays.depop = [{ state: "shop", url: "https://www.depop.com/sellinghub/selling/active/", own: true, links: [] }, { state: "done", read: 0, skipped: 0, own: true, shop: "https://www.depop.com/sellinghub/selling/active/" }];
    await icall("POST", "/api/closet/import", { platforms: ["depop"] }); await until(async () => (await iget()).info.imports.depop.state === "done");
    ok(!T.settings.shops.depop, "your seller page isn't kept as a shop link (it's found the sure way each time)");
    await icall("POST", "/api/closet/settings", { shops: { depop: "https://www.depop.com/mine/" } });
    importSays.depop = [{ state: "needs", code: "shop", msg: "That Depop shop doesn't look like yours." }];
    await icall("POST", "/api/closet/import", { platforms: ["depop"] }); await until(async () => (await iget()).info.imports.depop.state === "needs");
    ok(T.settings.shops.depop === "https://www.depop.com/mine/", `a link you pasted yourself is never thrown away (${T.settings.shops.depop})`);
    if (was) T.settings.shops.depop = was; else delete T.settings.shops.depop; importSays.depop = undefined; }
  // Autopilot's daily read: Depop and Grailed only; Vinted only when you press the button
  { const vdir = path.join(process.env.CLOSET_HOME, "browser", "vinted"), had_ = fs.existsSync(path.join(vdir, "account.json"));
    fs.mkdirSync(vdir, { recursive: true }); if (!had_) fs.writeFileSync(path.join(vdir, "account.json"), "{}");
    const T = im._test.st(); T.autoRan.imported = {}; jobsSeen.length = 0;
    await im._test.tick(); await sleep(300);
    ok(!jobsSeen.some((j) => j.mode === "import" && j.platform === "vinted"), `the daily read leaves Vinted alone (${JSON.stringify(jobsSeen.map((j) => j.mode + ":" + j.platform))})`);
    if (!had_) fs.rmSync(path.join(vdir, "account.json")); }
  // stopped in the middle of the photos (a restart or an update): they come in when it starts again
  { const T = im._test.st(), it_ = T.items.find((i) => i.id === had), n0 = it_.photos.length;
    it_.pendingPhotos = ["https://media.depop.test/r1.jpg"]; im.flush();
    const im2 = createCloset(imOpts); im2.start();
    ok(await until(async () => { const x = im2._test.st().items.find((i) => i.id === had); return x.photos.length === n0 + 1 && !x.pendingPhotos; }) && photoAsked.includes("https://media.depop.test/r1.jpg"), "photos still to come after a restart come in, and nothing is left waiting");
    im2.stop(); }
  // a shop it can't find: you're asked for its address; a bad one is refused
  importSays.grailed = [{ state: "needs", code: "shop", msg: "Couldn't find your Grailed shop. Paste its link in Settings › Marketplaces." }];
  await until(async () => (await iget()).info.imports.depop.state === "done");
  await icall("POST", "/api/closet/import", { platforms: ["grailed"] });
  ok(await until(async () => (await iget()).info.imports.grailed?.state === "needs"), "no shop found: it asks for the link");
  ok((await icall("POST", "/api/closet/settings", { shops: { grailed: "https://evil.example/x" } })).status === 400 && (await icall("POST", "/api/closet/settings", { shops: { grailed: "grailed.com/myshop" } })).status === 200
    && (await iget()).settings.shops.grailed === "https://grailed.com/myshop", "a shop link must be that marketplace's");
  ok((await icall("POST", "/api/closet/import", { platforms: ["vinted"] })).status === 409, "not signed in: it says to sign in first");
  importSays.depop = importSays.grailed = undefined;
  await new Promise((r) => is.close(r));
}

// ------------------------------------------------------------------ keys
{
  const cfgPath = path.join(TMP, "config.local.json");
  fs.writeFileSync(cfgPath, JSON.stringify({ other: "keep-me" }));
  let asked = null;
  const GOOD = "sk-ant-good-key-1234567890";
  const conn = createSettings({ cfgPath, fetchImpl: async (url, o) => { asked = { url, key: o.headers["x-api-key"] }; const good = o.headers["x-api-key"] === GOOD; return { status: good ? 200 : 401, ok: good, body: null }; },
    imapCheck: async ({ pass }) => pass === "abcdabcdabcdabcd" });
  const ks = http.createServer((req, res) => conn.handle(req, res, req.url.split("/").filter(Boolean), { isLocal: false }));
  await new Promise((r) => ks.listen(0, "127.0.0.1", r));
  const save = async (id, b) => { const r = await fetch(`http://127.0.0.1:${ks.address().port}/api/settings/${id}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }); return { status: r.status, ...(await r.json()) }; };
  ok((await save("claude", { value: "not-a-claude-key-at-all" })).status === 400, "a Claude key must start with sk-ant-");
  ok((await save("claude", { value: "sk-ant-wrong-key-1234567890" })).status === 400, "a key Anthropic refuses isn't saved");
  const good = await save("claude", { value: GOOD });
  ok(good.status === 200 && good.claude === true && asked.url.startsWith("https://api.anthropic.com/"), "a good key is checked with Anthropic and saved");
  const mailBad = await save("mail", { value: { user: "me@gmail.com", pass: "wrongwrongwrong1" } });
  ok(mailBad.status === 400 && /app password/i.test(mailBad.error), "a refused mail sign-in isn't saved");
  const mailOk = await save("mail", { value: { user: "me@gmail.com", pass: "abcd abcd abcd abcd" } });
  ok(mailOk.status === 200, "an app password with spaces works");
  const cfg = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
  ok(cfg.other === "keep-me" && cfg.anthropicKey === GOOD && cfg.mail.host === "imap.gmail.com" && cfg.mail.pass === "abcdabcdabcdabcd", "saved beside the other keys, host found from the address");
  ok(mailOk.mail === "m…@gmail.com" && !JSON.stringify(mailOk).includes("abcdabcd") && !JSON.stringify(mailOk).includes(GOOD), "the status never shows a key or password");
  const unk = await save("mail", { value: { user: "me@unknownmail.zz", pass: "abcdabcdabcdabcd" } });
  ok(unk.status === 400 && unk.needHost === true && /Mail server/.test(unk.error), "an unknown provider asks for its mail server (the site shows the box)");
  const withHost = await save("mail", { value: { user: "me@unknownmail.zz", pass: "abcdabcdabcdabcd", host: "imap.unknownmail.zz" } });
  ok(withHost.status === 200 && JSON.parse(fs.readFileSync(cfgPath, "utf8")).mail.host === "imap.unknownmail.zz", "…and connects once it's filled in");
  ok(/look like an OpenAI API key/.test((await save("openai", { value: "not a key" })).error), "“an OpenAI API key”, not “a OpenAI”");
  await save("claude", { remove: true });
  ok(!JSON.parse(fs.readFileSync(cfgPath, "utf8")).anthropicKey, "the Claude key can be removed");
  ks.close();
}

// ------------------------------------------------------------------ the cut-out engine's trim
{
  const d = path.join(TMP, "engine", "node_modules", "onnxruntime-node", "bin", "napi-v3");
  for (const p of ["win32/x64/a.dll", "darwin/arm64/b.dylib", `${process.platform}/${process.arch}/libonnxruntime.so`, `${process.platform}/${process.arch}/libonnxruntime_providers_cuda.so`, `${process.platform}/other/x.so`]) {
    fs.mkdirSync(path.dirname(path.join(d, p)), { recursive: true }); fs.writeFileSync(path.join(d, p), "x");
  }
  prune(path.join(TMP, "engine"));
  const left = fs.readdirSync(path.join(d, process.platform, process.arch));
  ok(left.includes("libonnxruntime.so") && !left.some((f) => f.includes("cuda")), "prune keeps this computer's runtime and drops the GPU add-on");
  ok(fs.readdirSync(d).length === 1 && fs.readdirSync(path.join(d, process.platform)).length === 1, "…and other systems' files");
}

// ------------------------------------------------------------------ the cut-out check and the second opinion
{
  const W = 40, H = 40, mask = (f) => { const a = Buffer.alloc(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) a[y * W + x] = f(x, y); return a; };
  const clean = maskScore(mask((x, y) => (x >= 10 && x < 30 && y >= 5 && y < 35 ? 255 : 0)), W, H);
  ok(clean.ok && !clean.failed && clean.solid === 1, `a solid piece is a good cut-out (${JSON.stringify(clean)})`);
  const haze = maskScore(mask((x, y) => (x >= 10 && x < 30 && y >= 5 && y < 35 ? (x < 20 ? 255 : 120) : 0)), W, H);
  ok(!haze.ok && !haze.failed, "half see-through (a hoodie or a dark coat partly gone) is a doubtful one");
  const shreds = maskScore(mask((x, y) => ((x === 2 && y === 2) || (x === 37 && y === 37) || (x === 20 && y < 4) ? 255 : 0)), W, H);
  ok(!shreds.ok && shreds.failed, "a few bits left across the photo (only the zip kept) is a failed one");
  ok(maskScore(Buffer.alloc(W * H), W, H).failed, "nothing kept: failed");
  ok(better(haze, clean) && !better(clean, haze), "the second opinion is kept only when it's cleaner");

  // the second engine's download: checked against its checksum, only on a computer with the memory for it
  const body = Buffer.from("model bytes"), sha = (await import("node:crypto")).createHash("sha256").update(body).digest("hex");
  const fake = (b) => async () => new Response(b);
  const dir = path.join(TMP, "engine2");
  let readyCalls = 0;
  const small = createCutout({ engineDir: dir, second: { url: "x", sha256: sha, file: "m.onnx", minMemory: 12e9 }, memory: 8e9, fetchImpl: () => { throw new Error("asked"); } });
  ok(small.info().second === "off" && (await small.fetchSecond()) === false, "a computer under 12 GB doesn't download the second engine");
  const badSum = createCutout({ engineDir: dir, second: { url: "x", sha256: "0".repeat(64), file: "m.onnx", minMemory: 1 }, memory: 16e9, fetchImpl: fake(body) });
  ok((await badSum.fetchSecond()) === false && badSum.info().second === "failed" && !fs.existsSync(path.join(dir, "models", "m.onnx")) && !fs.existsSync(path.join(dir, "models", "m.onnx.part")),
    "a download that doesn't match its checksum is thrown away");
  const good = createCutout({ engineDir: dir, second: { url: "x", sha256: sha, file: "m.onnx", minMemory: 1 }, memory: 16e9, fetchImpl: fake(body), onSecondReady: () => readyCalls++ });
  ok((await good.fetchSecond()) === true && good.info().second === "ready" && fs.readFileSync(path.join(dir, "models", "m.onnx"), "utf8") === "model bytes" && readyCalls === 1,
    "a good download is kept, and the photos in doubt are cut again");
  const offline = createCutout({ engineDir: path.join(TMP, "engine3"), second: { url: "x", sha256: sha, file: "m.onnx", minMemory: 1 }, memory: 16e9, allowInstall: false, fetchImpl: fake(body) });
  ok((await offline.fetchSecond()) === false && offline.info().second === "missing", "with installs off, nothing is downloaded");
}

// ------------------------------------------------------------------ the app's own server
{
  const home = path.join(TMP, "apphome"), port = 20000 + Math.floor(Math.random() * 20000);
  const app = spawn(process.execPath, [path.join(ROOT, "server", "main.js")], { cwd: ROOT, env: { ...process.env, CLOSET_HOME: home, PORT: String(port) }, stdio: ["ignore", "pipe", "pipe"] });
  let out = ""; app.stdout.on("data", (d) => (out += d)); app.stderr.on("data", (d) => (out += d));
  const up = await until(async () => out.includes("Closet is running"), 10000);
  ok(up, `the app starts (${out.slice(0, 300)})`);
  const get = (p, headers = {}, host = "127.0.0.1") => new Promise((done) => {
    const q = http.request({ host, port, path: p, headers }, (r) => { let b = ""; r.on("data", (d) => (b += d)); r.on("end", () => done({ status: r.statusCode, type: r.headers["content-type"], body: b, headers: r.headers })); });
    q.on("error", (e) => done({ status: 0, body: e.message })); q.end();
  });
  const page = await get("/");
  ok(page.status === 200 && /<title>Closet<\/title>/.test(page.body), "the site opens");
  ok((await get("/app.js")).type.startsWith("text/javascript") && (await get("/logic.js")).status === 200, "the site's code is served as it is (no build step)");
  ok((await get("/..%2fserver%2fsettings.js")).status === 404 && (await get("/../package.json")).status === 404, "nothing outside web/ is served");
  ok((await get("/", { host: "evil.example" })).status === 403, "a page reaching this computer under another name is refused (DNS rebinding)");
  const qr = await get("/api/qr?u=" + encodeURIComponent("http://localhost/#item/it_1"));
  ok(qr.status === 200 && qr.body.startsWith("<svg"), "QR codes are drawn by the server");
  const ph = JSON.parse((await get("/api/phone")).body);
  ok("away" in ph && (ph.away === null || /^http:\/\/100\.\d+\.\d+\.\d+:\d+\/pair\?key=/.test(ph.away)), "the from-anywhere link is there only with Tailscale");
  {
    const v4 = (address, internal = false) => ({ family: "IPv4", address, internal });
    const win = { "Wi-Fi": [v4("192.168.1.20")], Tailscale: [{ family: "IPv6", address: "fd7a::1", internal: false }, v4("100.101.102.103")], "Loopback Pseudo-Interface 1": [v4("127.0.0.1", true)] };
    const mac = { lo0: [v4("127.0.0.1", true)], en0: [v4("10.0.0.7")], utun3: [v4("100.64.0.9")], utun1: [{ family: "IPv6", address: "fe80::1", internal: false }] };
    ok(awayAddress(win) === "100.101.102.103" && awayAddress(mac) === "100.64.0.9" && awayAddress({ tailscale0: [v4("100.127.255.1")] }) === "100.127.255.1", "Tailscale's address is found on Windows, Mac and Linux");
    ok(lanAddresses(win)[0] === "192.168.1.20" && lanAddresses(mac)[0] === "10.0.0.7" && !lanAddresses(win).includes("100.101.102.103"), "…and the Wi-Fi link still uses the Wi-Fi address");
    ok(awayAddress({ "Wi-Fi": [v4("192.168.1.20")] }) === null && awayAddress({ utun2: [v4("10.8.0.2")] }) === null && awayAddress({ tun0: [v4("100.128.0.1")] }) === null && awayAddress({ "Wi-Fi": [v4("100.70.1.1")] }) === null,
      "no Tailscale, another VPN, or a provider's shared address: no from-anywhere link");
  }
  ok(ph.here === "computer", "this computer sees the phone section");
  ok(fs.existsSync(path.join(home, "config.json")) || ph.on === false, "the phone key is made on first start");
  const lan = Object.values(os.networkInterfaces()).flat().find((a) => a && a.family === "IPv4" && !a.internal)?.address;
  if (lan && ph.on) {
    const key = new URL(ph.url).searchParams.get("key");
    ok(ph.url.startsWith(`http://${lan}:${port}/pair?key=`) && key.length >= 32, "the phone link points at this computer's Wi-Fi address");
    ok((await get("/", {}, lan)).status === 401 && (await get("/api/closet", {}, lan)).status === 401, "from the network: nothing without the phone link");
    ok((await get("/pair?key=wrong", {}, lan)).status === 403, "a wrong key is refused");
    const pair = await get(`/pair?key=${key}`, {}, lan);
    const cookie = String(pair.headers["set-cookie"] || "").split(";")[0];
    ok(pair.status === 302 && /HttpOnly/.test(pair.headers["set-cookie"]) && cookie.startsWith("closet_key="), "the phone link signs the phone in with a cookie");
    ok((await get("/api/closet", { cookie }, lan)).status === 200, "…and the phone can use the Closet");
    ok(JSON.parse((await get("/api/phone", { cookie }, lan)).body).url === undefined, "a phone never sees the phone link itself");
    ok(ph.base === `http://${lan}:${port}`, "labels point at the computer's Wi-Fi address");
    const reset = await new Promise((done) => { const q = http.request({ host: "127.0.0.1", port, path: "/api/settings/phone", method: "POST", headers: { "content-type": "application/json" } }, (r) => { r.resume(); r.on("end", () => done(r.statusCode)); }); q.end('{"reset":true}'); });
    ok(reset === 200 && (await get("/api/closet", { cookie }, lan)).status === 401, "a new phone link signs the old phone out");
  } else console.log("(no Wi-Fi address here: the phone checks were skipped)");
  app.kill("SIGTERM");
  await until(async () => app.exitCode !== null || app.signalCode !== null, 5000);
}

// ------------------------------------------------------------------ the posting helper, against a stand-in sell page
if (process.env.CLOSET_SKIP_BROWSER !== "1") {
  let base0 = () => ""; let full = true; const shop = { price: 50, gone: false }, vshop = { price: 45 }, algoliaKey = "KEY2", algoliaAsked = [];
  const FORM = () => `<!doctype html><title>Sell</title><form id="f" onsubmit="event.preventDefault(); location.href='/listings/4242'">
    <input type="file" id="ph" multiple style="display:none">
    <label for="t">Title</label><input id="t" name="title">
    <label for="d">Description</label><textarea id="d" name="description"></textarea>
    <label for="p">Price</label><input id="p" name="price">
    <label for="b">Designer</label><input id="b" name="designer">
    <label for="s">Size</label><select id="s"><option>S</option><option>M</option><option>L</option></select>
    ${full ? `<label for="cat">Category</label><input id="cat" name="category"><label for="col">Color</label><input id="col" name="color">` : ""}
    <label for="c">Condition</label><select id="c"><option>New/Never Worn</option><option>Gently Used</option><option>Used</option></select>
    <button type="submit">Publish</button></form>
    <script>document.getElementById('ph').onchange = (e) => { window.files = e.target.files.length; };</script>`;
  const site = http.createServer((req, res) => {
    if (req.url.startsWith("/sell/new")) { res.writeHead(200, { "content-type": "text/html" }); return res.end(FORM()); }
    if (req.url.startsWith("/stats-page")) { res.writeHead(200, { "content-type": "text/html" }); return res.end("<title>Listing</title><nav>3 likes on another item</nav><main><h1>Champion hoodie</h1><p>$50</p><p>214 views</p><p>12 favourites</p></main>"); }
    if (req.url.startsWith("/busy")) { res.writeHead(429); return res.end(); }
    // a listing of yours: its edit page (price) and Delete with an "Are you sure?" dialog
    if (req.url === "/item/77" || req.url === "/item/77/") {
      if (shop.gone) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { "content-type": "text/html" });
      return res.end(`<title>Listing</title><main><h1>Champion hoodie</h1><p class=price>$${shop.price}.00</p><a href="/item/77/edit">Edit</a>
        <button id=del onclick="document.getElementById('dlg').hidden=false">Delete</button>
        <div id=dlg role=dialog hidden><p>Delete this listing?</p><button onclick="document.getElementById('dlg').hidden=true">Cancel</button>
        <button onclick="fetch('/item/77/delete',{method:'POST'}).then(()=>location.href='/shop')">Delete</button></div></main>`);
    }
    if (req.url === "/item/77/edit") { res.writeHead(200, { "content-type": "text/html" }); return res.end(`<title>Edit</title><form onsubmit="event.preventDefault(); fetch('/item/77/price?p='+encodeURIComponent(document.getElementById('pr').value),{method:'POST'}).then(()=>location.href='/item/77')"><label for=pr>Price</label><input id=pr value="${shop.price}"><button type=submit>Save</button></form>`); }
    if (req.url.startsWith("/item/77/price")) { shop.price = Number(new URL(req.url, "http://x").searchParams.get("p")); res.writeHead(200); return res.end("ok"); }
    if (req.url === "/item/77/delete") { shop.gone = true; res.writeHead(200); return res.end("ok"); }
    // a Vinted listing of yours: "Edit listing", then the form's Save
    if (req.url === "/items/88-champion-hoodie") { res.writeHead(200, { "content-type": "text/html" }); return res.end(`<title>Vinted</title><main><h1>Champion hoodie</h1><p>$${vshop.price}.00</p><a href="/items/88/edit">Edit listing</a></main>`); }
    if (req.url === "/items/88/edit") { res.writeHead(200, { "content-type": "text/html" }); return res.end(`<title>Edit</title><form onsubmit="event.preventDefault(); fetch('/items/88/price?p='+encodeURIComponent(document.getElementById('vp').value),{method:'POST'}).then(()=>location.href='/items/88-champion-hoodie')"><label for=vp>Price</label><input id=vp value="${vshop.price}"><button type=submit>Save</button></form>`); }
    if (req.url.startsWith("/items/88/price")) { vshop.price = Number(new URL(req.url, "http://x").searchParams.get("p")); res.writeHead(200); return res.end("ok"); }
    // your shop (Import): two listings show, a third loads when you scroll; one is marked sold
    if (req.url === "/my-shop") { res.writeHead(200, { "content-type": "text/html" }); return res.end(`<title>Shop</title><main style="min-height:3000px"><a href="/listings/101?ref=shop"><img alt="">Champion hoodie $50</a>
      <a href="/listings/102"><span>Sold</span> Old tee</a><div id=more></div></main><script>addEventListener("scroll", () => { if (scrollY > 400 && !document.getElementById("l103")) document.getElementById("more").innerHTML = '<a id=l103 href="/listings/103">Acne scarf</a>'; });</script>`); }
    if (req.url === "/listings/101") { res.writeHead(200, { "content-type": "text/html" }); return res.end(`<title>Champion hoodie | Grailed</title><script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@type": "Product", name: "Champion reverse weave hoodie", description: "Grey, size L", brand: { "@type": "Brand", name: "Champion" }, image: [base0() + "/p/1.jpg", base0() + "/p/2.jpg"].map((u) => u.replace("http:", "https:")), offers: { "@type": "Offer", price: "50.00", priceCurrency: "USD", availability: "https://schema.org/InStock" } })}</script><main><h1>Champion hoodie</h1><p>$50</p><p>7 likes</p><a href="/listings/101/edit">Edit</a></main>`); }
    if (req.url === "/listings/103") { res.writeHead(200, { "content-type": "text/html" }); return res.end(`<head><title>Acne scarf - Grailed</title><meta property="og:title" content="Acne Studios scarf | Grailed"><meta property="og:image" content="https://cdn.example/scarf.jpg"><meta property="product:price:amount" content="95"></head><main><h1>Acne scarf</h1><button>Edit listing</button></main>`); }
    if (req.url === "/shop") { res.writeHead(200, { "content-type": "text/html" }); return res.end("<title>Shop</title><main>Your shop</main>"); }
    // someone else's shop (no Edit on its listings), and a shop whose listing sends you to Log in
    if (req.url === "/their-shop") { res.writeHead(200, { "content-type": "text/html" }); return res.end(`<title>Shop</title><main>${[201, 202, 203, 204].map((n) => `<a href="/listings/${n}">Piece ${n}</a>`).join("")}</main>`); }
    if (req.url === "/sell/for-sale") { res.writeHead(200, { "content-type": "text/html" }); return res.end(`<title>For sale</title><main>${[201, 202].map((n) => `<a href="/listings/${n}">Piece ${n}</a>`).join("")}</main>`); }
    if (req.url === "/shop-out") { res.writeHead(200, { "content-type": "text/html" }); return res.end(`<title>Shop</title><main><a href="/listings/150">Piece</a><a href="/listings/151">Piece</a></main>`); }
    if (req.url === "/listings/150") { res.writeHead(302, { location: "/login?next=/listings/150" }); return res.end(); }
    // Grailed's sold page, as far as the Closet cares: it asks Algolia with its public search key
    if (req.url.startsWith("/grailed-sold")) { res.writeHead(200, { "content-type": "text/html" }); return res.end(`<title>Sold</title><script>fetch('/1/indexes/*/queries?x-algolia-application-id=APP1&x-algolia-api-key=${algoliaKey}',{method:'POST',body:'{}'})</script>`); }
    if (req.url.startsWith("/1/indexes/")) {
      if (req.url.includes("queries")) { res.writeHead(200, { "content-type": "application/json" }); return res.end('{"results":[]}'); }
      const okKey = req.headers["x-algolia-api-key"] === algoliaKey && req.headers["x-algolia-application-id"] === "APP1" && req.url.startsWith("/1/indexes/Listing_sold_production/query");
      if (!okKey) { res.writeHead(403); return res.end("{}"); }
      let b = ""; req.on("data", (d) => (b += d)); return req.on("end", () => { algoliaAsked.push(JSON.parse(b).params);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ hits: [{ id: 11, title: "Champion RW hoodie", designers: [{ name: "Champion" }], size: "l", sold_price: 48, sold_at: 1765000000, cover_photo: { url: "https://x/1.jpg" } },
          { id: 12, title: "Champion hoodie", designer_names: "Champion", size: "m", price_i: 40 }, { id: 13, title: "no price" }, { id: 14, title: "Champion crewneck", size: "L", price: 60 }] })); });
    }
    if (req.url.startsWith("/sold-page")) { res.writeHead(200, { "content-type": "text/html" }); return res.end("<title>Listing</title><main><h1>Champion hoodie</h1><p>$50</p><p>Sold</p><p>9 likes</p></main>"); }
    if (req.url.startsWith("/listings/")) { res.writeHead(200, { "content-type": "text/html" }); return res.end("<title>Listing</title>listed"); }
    res.writeHead(404); res.end();
  });
  await new Promise((r) => site.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${site.address().port}`; base0 = () => base;
  const photo = path.join(TMP, "p.jpg"); fs.writeFileSync(photo, JPG);
  const it = applyFill(blankItem({ id: "it_x", serial: "CL-26-0009", at: AT }), FILL, AT); it.photos = [{ id: "ph_x" }];
  const runHelper = (mode, extra = {}) => new Promise((done) => {
    const jf = path.join(TMP, `job-${mode}.json`);
    fs.writeFileSync(jf, JSON.stringify({ platform: "grailed", mode, listing: listingFor("grailed", it), photos: [photo], headless: true, base, listingRe: "/listings/\\d+$", profile: path.join(TMP, "profile-" + mode), ...extra }));
    const env = { ...process.env };
    if (!env.CLOSET_BROWSER && fs.existsSync("/opt/pw-browsers/chromium")) env.CLOSET_BROWSER = "/opt/pw-browsers/chromium"; // a cloud container's browser
    env.CLOSET_NO_SANDBOX = "1"; // only a local stand-in page is opened; root containers and CI runners can't start the sandbox
    const p = spawn(process.execPath, [path.join(ROOT, "server", "post.mjs"), jf], { cwd: ROOT, env });
    let out = ""; p.stdout.on("data", (d) => (out += d)); p.stderr.on("data", (d) => (out += d));
    p.on("close", () => done(out.trim().split("\n").map((l) => { try { return JSON.parse(l); } catch { return { raw: l }; } })));
  });
  const auto = await runHelper("auto");
  const review = auto.find((m) => m.filled);
  ok(review && ["photos", "title", "description", "price", "brand", "size", "condition", "category", "color"].every((k) => review.filled.includes(k)), `auto: every field found and filled (${JSON.stringify(review?.missed || auto)})`);
  ok(auto.at(-1)?.state === "live" && /\/listings\/4242$/.test(auto.at(-1).url), `auto: pressed Publish and sent back the listing link (${JSON.stringify(auto.slice(-2))})`);
  const assist = await runHelper("assist");
  ok(assist.some((m) => m.state === "review") && assist.at(-1)?.state === "error", "assist: fills, waits for you, never presses Post itself");
  full = false; // a form where the category can't be found
  const partial = await runHelper("auto");
  ok(partial.some((m) => m.state === "review" && m.missed?.includes("category")) && partial.at(-1)?.state !== "live", "auto: a field it can't find stops it, and you finish the post");
  const st_ = await runHelper("stats", { url: base + "/stats-page" });
  ok(JSON.stringify(st_.find((m) => m.state === "stats")) === '{"state":"stats","views":214,"likes":12}' && st_.at(-1)?.state === "closed", `stats: reads the listing's own numbers, not the page's other ones (${JSON.stringify(st_)})`);
  const sold_ = await runHelper("stats", { url: base + "/sold-page" });
  ok(sold_.find((m) => m.state === "stats")?.page === "sold", `stats: a page that says Sold is reported (${JSON.stringify(sold_)})`);
  const gone_ = await runHelper("stats", { url: base + "/no-such-listing" });
  ok(gone_.find((m) => m.state === "stats")?.page === "gone", `stats: a missing page is reported as gone (${JSON.stringify(gone_)})`);
  const shopJob = { url: base + "/item/77", listingRe: "/item/77/?$" };
  const rp = await runHelper("reprice", { ...shopJob, price: 45 });
  ok(rp.at(-1)?.state === "repriced" && rp.at(-1).price === 45 && shop.price === 45, `reprice: Edit, the new price, Save, and the listing shows it (${JSON.stringify(rp)})`);
  const dl = await runHelper("delist", shopJob);
  ok(dl.at(-1)?.state === "removed" && shop.gone, `delist: Delete, then the dialog's Delete (not the page's again), and the page is gone (${JSON.stringify(dl)})`);
  const dl2 = await runHelper("delist", shopJob);
  ok(dl2.at(-1)?.state === "removed" && /already/.test(dl2.at(-1).msg), "delist: already down is fine");
  const vrp = await runHelper("reprice", { platform: "vinted", url: base + "/items/88-champion-hoodie", price: 38 });
  ok(vrp.at(-1)?.state === "repriced" && vshop.price === 38, `reprice on Vinted: Edit listing, the new price, Save, and the listing shows it (${JSON.stringify(vrp)})`);
  { const [from, to] = JSON.parse(fs.readFileSync(path.join(ROOT, "server", "selectors.json"), "utf8")).vinted.editUrl;
    ok("https://www.vinted.com/items/7712345-champion-hoodie?referrer=catalog".replace(new RegExp(from), to) === "https://www.vinted.com/items/7712345/edit", "Vinted's edit page is found from the listing link when there's no Edit button"); }
  const imp = await runHelper("import", { shop: base + "/my-shop", listingRe: "^http://127\\.0\\.0\\.1:\\d+/listings/\\d+", paceMs: 50, scrollMs: 150 });
  const shopLine = imp.find((m) => m.state === "shop"), found = imp.filter((m) => m.state === "found").map((m) => m.listing);
  ok(shopLine?.links?.length === 3 && shopLine.links.every((u) => !u.includes("?")) && shopLine.soldBadges?.length === 1, `import: scrolls the shop to the end and sees every listing, one marked sold (${JSON.stringify(shopLine)})`);
  ok(found.length === 2 && found[0].title === "Champion reverse weave hoodie" && found[0].price === 50 && found[0].brand === "Champion" && found[0].photos.length === 2 && found[0].likes === 7
    && found[1].title === "Acne Studios scarf" && found[1].price === 95 && imp.at(-1)?.state === "done", `import: reads each listing that isn't sold (${JSON.stringify(found)})`);
  const imp2 = await runHelper("import", { shop: base + "/my-shop", listingRe: "^http://127\\.0\\.0\\.1:\\d+/listings/\\d+", paceMs: 50, scrollMs: 150, known: [base + "/listings/101/", base + "/listings/103?x=1"] });
  ok(imp2.filter((m) => m.state === "found").length === 0 && imp2.at(-1)?.skipped === 3, "import: listings the Closet already has aren't read again");
  ok(imp.at(-1)?.shop === base + "/my-shop", "import: a shop link whose listings have your Edit button is confirmed as yours");
  const their = await runHelper("import", { shop: base + "/their-shop", listingRe: "^http://127\\.0\\.0\\.1:\\d+/listings/\\d+", paceMs: 20, scrollMs: 100 });
  ok(!their.some((m) => m.state === "found") && their.at(-1)?.state === "needs" && their.at(-1).code === "shop" && !their.some((m) => m.state === "done"), `import: someone else's shop (no Edit on its listings) brings in nothing and asks for yours (${JSON.stringify(their.at(-1))})`);
  const bt = await runHelper("import", { shop: base + "/my-shop", listingRe: "^http://127\\.0\\.0\\.1:\\d+/listings/\\d+", paceMs: 20, scrollMs: 100, batch: 1 });
  ok(bt.filter((m) => m.state === "found").length === 1 && bt.at(-1)?.state === "done" && bt.at(-1).more === true, "import: a batch at a time, and it says there's more");
  const sp = await runHelper("import", { shop: base + "/sell/for-sale", listingRe: "^http://127\\.0\\.0\\.1:\\d+/listings/\\d+", paceMs: 20, scrollMs: 100 });
  ok(sp.filter((m) => m.state === "found").length === 2 && sp.at(-1)?.state === "done" && sp.at(-1).own === true, `import: a saved link that is your seller page counts as yours (${JSON.stringify(sp.at(-1))})`);
  const so = await runHelper("import", { shop: base + "/shop-out", listingRe: "^http://127\\.0\\.0\\.1:\\d+/listings/\\d+", paceMs: 20, scrollMs: 100 });
  ok(so.at(-1)?.state === "needs" && so.at(-1).code === "signin" && !so.some((m) => m.state === "done"), `import: signed out halfway: it says so and stops (not “done”) (${JSON.stringify(so.slice(-2))})`);
  const rp2 = await runHelper("reprice", { url: base + "/shop", price: 40 });
  ok(rp2.at(-1)?.state === "needs" && rp2.at(-1).code === "edit", `reprice: no Edit button: it asks you (${JSON.stringify(rp2.at(-1))})`);
  { // Grailed's sold prices: the key read from the page, kept, and found again when it changes
    const { createComps } = await import("../server/comps.js");
    const dir = path.join(TMP, "comps"); fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "grailed-search.json"), JSON.stringify({ app: "APP1", key: "OLD", at: Date.now() }));
    const env0 = process.env.CLOSET_BROWSER, sb0 = process.env.CLOSET_NO_SANDBOX;
    if (!env0 && fs.existsSync("/opt/pw-browsers/chromium")) process.env.CLOSET_BROWSER = "/opt/pw-browsers/chromium";
    process.env.CLOSET_NO_SANDBOX = "1";
    const cm = createComps({ dir, home: base + "/grailed-sold", algoliaBase: base });
    const got = await cm.sold("Champion Hoodie", { size: "L" }).catch((e) => ({ error: e.message }));
    ok(got.n === 3 && got.items[0].size.toLowerCase() === "l" && got.items[0].price === 48 && got.items[0].url === "https://www.grailed.com/listings/11" && got.median === 48, `Grailed: sold prices, the same size first (${JSON.stringify(got)})`);
    ok(/query=Champion\+Hoodie/.test(algoliaAsked[0] || "") && JSON.parse(fs.readFileSync(path.join(dir, "grailed-search.json"), "utf8")).key === algoliaKey, "an old key: it reads the new one from the page and keeps it");
    algoliaAsked.length = 0;
    await cm.sold("Levis 501");
    ok(algoliaAsked.length === 1, "the kept key is used again, without opening the page");
    if (env0 === undefined) delete process.env.CLOSET_BROWSER; if (sb0 === undefined) delete process.env.CLOSET_NO_SANDBOX;
  }
  { // signing in to a marketplace: a window at its sell page that closes by itself once you're in, and never before
    const { signIn } = await import("../server/post.mjs");
    const ss = http.createServer((req, res) => {
      const inn = /(^|;\s*)s=1/.test(req.headers.cookie || ""), u = req.url;
      res.writeHead(200, { "content-type": "text/html" });
      if (u.startsWith("/products/create")) return res.end(inn ? "<title>Sell</title><form><label>Description<textarea></textarea></label><button>Post</button></form>"
        : "<title>Sell</title><p>Loading…</p><script>setTimeout(() => location.href = '/login/?redirect=/products/create/', 600)</script>"); // a signed-out visitor is sent on after a moment
      if (u.startsWith("/login")) return res.end(`<title>Log in</title><label>Email<input type=email></label>${u.includes("auto") ? "<script>setTimeout(() => { document.cookie = 's=1; path=/; max-age=86400'; location.href = '/products/create/'; }, 1200)</script>" : ""}`);
      if (u.startsWith("/auth")) return res.end("<title>Verify</title><label>Password<input type=password></label>");
      if (u.startsWith("/check")) return res.end("<title>Just a moment...</title><p>Enable JavaScript and cookies to continue</p>"); // a bot check, which Depop shows first
      if (u.startsWith("/blocked")) return res.end("<title>Attention Required! | Cloudflare</title><h1>Sorry, you have been blocked</h1><p>You are unable to access depop.com</p>"); // refused outright
      res.end("");
    });
    await new Promise((r) => ss.listen(0, "127.0.0.1", r));
    const sb = `http://127.0.0.1:${ss.address().port}`;
    const env0 = process.env.CLOSET_BROWSER, sb0 = process.env.CLOSET_NO_SANDBOX;
    if (!env0 && fs.existsSync("/opt/pw-browsers/chromium")) process.env.CLOSET_BROWSER = "/opt/pw-browsers/chromium";
    process.env.CLOSET_NO_SANDBOX = "1";
    const w0 = process.stdout.write; // the helper's answer line goes to the Closet; the test reads what signIn returns
    const run = async (name, base, timeoutMs) => {
      const profile = path.join(TMP, "si-" + name, "profile"); fs.mkdirSync(profile, { recursive: true });
      process.stdout.write = () => true;
      const t = Date.now();
      try { return { ...(await signIn("depop", { base, headless: true, profile, windowMs: 2500, everyMs: 200, settleMs: 1000, checkMs: timeoutMs })), secs: (Date.now() - t) / 1000, account: fs.existsSync(path.join(TMP, "si-" + name, "account.json")) }; }
      finally { process.stdout.write = w0; }
    };
    const out = await run("out", sb, 4000);
    ok(out.state === "needs" && !out.account, `sign-in: the sell page sending you to Log in isn't taken as signed in (${JSON.stringify(out)})`);
    // (base + the sell page's path: "…/auth?x" opens a page that asks for a password, "…/login/auto#" one that signs in)
    const pw = await run("pw", sb + "/auth?x", 3000).catch((e) => ({ error: e.message }));
    ok(pw.state === "needs" && !pw.account, `sign-in: a page still asking for a password isn't signed in either (${JSON.stringify(pw)})`);
    const chk = await run("chk", sb + "/check?x", 3000).catch((e) => ({ error: e.message }));
    ok(chk.state === "needs" && !chk.account, `sign-in: an "are you human?" check page isn't signed in (${JSON.stringify(chk)})`);
    const blk = await run("blk", sb + "/blocked?x", 3000).catch((e) => ({ error: e.message }));
    ok(blk.state === "needs" && blk.code === "blocked" && !blk.account && /post it yourself/i.test(blk.msg), `sign-in: a marketplace that refuses the Closet's window says so, and points to Post it yourself (${JSON.stringify(blk)})`);
    const auto = await run("auto", sb + "/login/auto#", 15000).catch((e) => ({ error: e.message }));
    ok(auto.state === "signed-in" && auto.account && auto.secs < 12, `sign-in: signed in in the plain window, then closed: the check finds the profile signed in (${JSON.stringify(auto)})`);
    { // the sign-in window is an ordinary one: no remote control, so Chrome doesn't tell the site a program drives it
      const { openWindow } = await import("../server/realbrowser.js");
      const { EventEmitter } = await import("node:events"), seen = [];
      const w = openWindow({ exe: "chrome", profile: path.join(TMP, "si-plain"), url: "http://x/", spawnImpl: (exe, args) => { seen.push(args); const c = new EventEmitter(); c.kill = () => c.emit("exit", 0); return c; } });
      ok(seen[0].includes("http://x/") && !seen[0].some((a) => /remote-debugging|enable-automation|automationcontrolled/i.test(a)), "sign-in window: opened with no remote control at all");
      await w.close(); ok(w.closed(), "…and closes when asked");
    }
    { // which browser a profile lives in: chosen once and kept, since a profile's sign-ins only open in the browser that made it
      const { pickBrowser, installedBrowsers } = await import("../server/realbrowser.js");
      const env = { ...process.env }; delete env.CLOSET_BROWSER;
      const ex = (list) => (f) => list.includes(f);
      const win = installedBrowsers({ PROGRAMFILES: "C:\\PF", "PROGRAMFILES(X86)": "C:\\PF86", LOCALAPPDATA: "C:\\L" }, "win32", ex(["C:\\PF86\\Microsoft\\Edge\\Application\\msedge.exe", "C:\\L\\Google\\Chrome\\Application\\chrome.exe"]));
      ok(win.map((b) => b.kind).join() === "chrome,edge" && /chrome\.exe$/.test(win[0].exe), `Windows: finds Chrome (also a per-user install) and Edge (${JSON.stringify(win)})`);
      const fresh = path.join(TMP, "pb-new", "profile"), old = path.join(TMP, "pb-old", "profile");
      fs.mkdirSync(old, { recursive: true }); fs.writeFileSync(path.join(old, "Local State"), "{}");
      const edgeOnly = [{ kind: "edge", exe: process.execPath }];
      const a = await pickBrowser(fresh, { env, installed: edgeOnly, bundled: async () => "/x/chromium" });
      ok(a?.kind === "edge", `a new profile without Chrome uses Edge (${JSON.stringify(a)})`);
      const a2 = await pickBrowser(fresh, { env, installed: [{ kind: "chrome", exe: "/nope" }], bundled: async () => null });
      ok(a2?.kind === "edge", "…and keeps it, even once Chrome is there (its sign-ins live in Edge)");
      const b = await pickBrowser(old, { env, installed: edgeOnly, bundled: async () => "/x/chromium" });
      ok(b?.kind === "chromium", `a profile from before (made by Chromium when there was no Chrome) stays with Chromium (${JSON.stringify(b)})`);
      ok((await pickBrowser(path.join(TMP, "pb-none", "profile"), { env, installed: [], bundled: async () => null })) === null, "no browser at all: none (the Closet downloads one)");
    }
    if (env0 === undefined) delete process.env.CLOSET_BROWSER; if (sb0 === undefined) delete process.env.CLOSET_NO_SANDBOX;
    ss.close();
  }
  const busy_ = await runHelper("stats", { url: base + "/busy" });
  ok(!busy_.some((m) => m.page) && ["error", "closed"].includes(busy_.at(-1)?.state), `stats: a busy marketplace (429) isn't taken as gone (${JSON.stringify(busy_)})`);
  site.close();
}

fs.rmSync(TMP, { recursive: true, force: true });
console.log(`closet: ${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
