// 👕 Closet: Insights, the rules behind each item's Insights tab. The site draws them (web/app.js); server/closet.js
// stores the numbers (stats, prices, listedAt) and the AI's deeper look (review). Plain rules, so every line can say
// why; the sources are in docs/RESEARCH.md "Insights" (checked December 2026). Where the marketplaces publish nothing
// (days to sell, likes per view), the numbers are resellers' rules of thumb, and the tab says so.
import { PLATFORMS, PLATFORM, netOf, roleOf, roundPrice, fold } from "./logic.js";

const DAY = 86400e3;
const money = (n) => Math.round(n * 100) / 100;
const whole = (n) => (Number.isFinite(n) && n > 0 ? Math.round(n) : null);
const daysSince = (iso, now) => (iso && Number.isFinite(Date.parse(iso)) ? Math.max(0, Math.floor((now - Date.parse(iso)) / DAY)) : null);
export function median(list) {
  const b = list.map(Number).filter((x) => Number.isFinite(x) && x > 0).sort((x, y) => x - y);
  if (!b.length) return null;
  const m = b.length >> 1;
  return b.length % 2 ? b[m] : money((b[m - 1] + b[m]) / 2);
}

// rules of thumb (docs/RESEARCH.md "Insights"):
//   typical: clothing that sells at a fair price often goes in 1-3 weeks (reseller data only: Grailed ~12 days,
//            Depop 7-23, Vinted 3-14); hold: give a new listing two weeks before cutting; slow and stale: 30 and 60 days
//   drop: 10%, which is also Grailed's line for telling everyone who favorited it and moving it up the feed
//   cooldown: no second cut within a week of the last one
export const RULES = { typical: 21, hold: 14, slow: 30, stale: 60, old: 90, drop: 0.10, bigDrop: 0.15, offer: 0.10, cooldown: 7,
  photos: 4, likeRateLow: 0.03, viewsToJudge: 40, likesForOffer: 3, overComps: 1.2, underComps: 0.8 };

// ------------------------------------------------------------------ views, likes and offers
// What you read on a marketplace (or the helper read for you): one entry per marketplace per day (the day's last
// numbers win), the last 90 days kept. A number you leave out keeps its last value.
export const STAT_KEYS = ["views", "likes", "offers"];
export const STAT_LABEL = { views: "Views", likes: "Likes", offers: "Offers" };
export function statsEntry(it, platform, body, at = new Date().toISOString()) {
  if (!PLATFORMS.includes(platform)) return { ok: false, error: "Which marketplace are these numbers from?" };
  const e = { at, by: body?.by === "helper" ? "helper" : "you" };
  for (const k of STAT_KEYS) {
    const v = body?.[k];
    if (v === undefined || v === null || v === "") continue;
    const n = Number(String(v).replace(/[,\s]/g, ""));
    if (!Number.isInteger(n) || n < 0 || n > 1e7) return { ok: false, error: `${STAT_LABEL[k]} must be a whole number, like 12.` };
    e[k] = n;
  }
  if (!STAT_KEYS.some((k) => k in e)) return { ok: false, error: "Type at least one number: views, likes or offers." };
  if (!it.stats || typeof it.stats !== "object") it.stats = {};
  const list = (it.stats[platform] ||= []);
  const last = list[list.length - 1];
  if (last && last.at.slice(0, 10) === at.slice(0, 10)) list[list.length - 1] = { ...last, ...e };
  else list.push(e);
  if (list.length > 90) list.splice(0, list.length - 90);
  return { ok: true };
}
// the newest value of each number on one marketplace (a number missing from the last entry comes from an earlier one)
export function latestStats(it, platform) {
  const list = it.stats?.[platform] || [];
  if (!list.length) return null;
  const out = { at: list[list.length - 1].at, by: list[list.length - 1].by };
  for (const k of STAT_KEYS) for (let i = list.length - 1; i >= 0; i--) if (Number.isFinite(list[i][k])) { out[k] = list[i][k]; break; }
  return out;
}

// what a price must be for the sale to pay back what you paid, on the dearest marketplace it's (or would be) on
export function breakEven(it, platforms) {
  const cost = Number(it.cost);
  if (!(cost > 0)) return null;
  let worst = null;
  for (const p of platforms.length ? platforms : PLATFORMS) {
    let price = Math.ceil(cost);
    while (price < cost * 3 + 10 && (netOf(p, price) ?? 0) < cost) price++;
    worst = Math.max(worst ?? 0, price);
  }
  return worst;
}

// ------------------------------------------------------------------ the whole tab
// insights(it, { now, items }) → everything the Insights tab shows. items: the whole closet (your own track record).
export function insights(it, { now = Date.now(), items = [] } = {}) {
  const live = PLATFORMS.filter((p) => it.platforms?.[p]?.state === "live");
  const sold = it.status === "sold";
  const listedAt = it.listedAt || PLATFORMS.map((p) => it.platforms?.[p]?.liveAt).filter(Boolean).sort()[0] || null;
  const end = sold && it.sold?.at ? Date.parse(it.sold.at) : now;
  const days = {
    added: daysSince(it.at, now),
    listed: listedAt ? daysSince(listedAt, end) : null,
    perPlatform: Object.fromEntries(live.map((p) => [p, daysSince(it.platforms[p].liveAt || it.platforms[p].at, now)])),
    sincePrice: daysSince((it.prices || []).at(-1)?.at || listedAt, now),
  };
  const stage = days.listed == null ? (sold ? "sold" : "unlisted") : sold ? "sold"
    : days.listed < 7 ? "fresh" : days.listed < RULES.hold ? "normal" : days.listed < RULES.slow ? "watch" : days.listed < RULES.stale ? "slow" : "stale";

  // views, likes and offers: each marketplace's newest numbers and the total over the live ones
  const stats = Object.fromEntries(PLATFORMS.map((p) => [p, latestStats(it, p)]).filter(([, v]) => v));
  const sum = (k) => { let n = null; for (const p of Object.keys(stats)) if (Number.isFinite(stats[p][k])) n = (n || 0) + stats[p][k]; return n; };
  const engagement = { views: sum("views"), likes: sum("likes"), offers: sum("offers") };
  engagement.likeRate = engagement.views > 0 && engagement.likes != null ? engagement.likes / engagement.views : null;
  // a line per marketplace for the chart: [{ at, views, likes, offers }] oldest first
  const series = Object.fromEntries(Object.entries(it.stats || {}).filter(([p, l]) => PLATFORMS.includes(p) && l?.length).map(([p, l]) => [p, l.map((e) => ({ at: e.at, views: e.views ?? null, likes: e.likes ?? null, offers: e.offers ?? null }))]));

  // the price against what similar pieces did
  // real sold prices from Grailed's own search (server/comps.js) come first; the AI's comps fill in
  const grailed = (it.soldComps?.items || []).map((c) => ({ title: c.title, price: c.price, platform: "Grailed", where: "Grailed", sold: true, url: c.url, at: c.soldAt, size: c.size, real: true }));
  const aiComps = (it.review?.comps?.length ? it.review.comps : it.estimate?.comps || []);
  const comps = [...grailed, ...aiComps].filter((c) => Number(c.price) > 0);
  const useReal = grailed.length >= 3;
  const soldPrices = comps.filter((c) => c.sold && (!useReal || c.real)).map((c) => Number(c.price)), askPrices = comps.filter((c) => !c.sold).map((c) => Number(c.price));
  const price = Number(it.price) > 0 ? Number(it.price) : null;
  const market = {
    // whole dollars: the tab says "sold for about $55", never "$54.5"
    soldMedian: whole(median(soldPrices) ?? (it.estimate?.mid || null)), askMedian: whole(median(askPrices)),
    low: !useReal && it.estimate?.low != null ? it.estimate.low : soldPrices.length ? Math.min(...soldPrices) : null, high: !useReal && it.estimate?.high != null ? it.estimate.high : soldPrices.length ? Math.max(...soldPrices) : null,
    soldCount: soldPrices.length, askCount: askPrices.length, from: useReal ? "grailed" : it.review?.comps?.length ? "review" : it.estimate ? "estimate" : null,
  };
  const be = breakEven(it, live);
  const floor = Math.max(Number(it.floor) || 0, be || 0) || null;
  const nets = Object.fromEntries(PLATFORMS.map((p) => [p, price ? netOf(p, price) : null]));

  const suggestion = suggest({ it, price, days, stage, engagement, market, floor, live, sold });
  const checks = checkList({ it, price, days, stage, engagement, market, live, sold, now });
  const weight = { high: 22, medium: 10, low: 4 };
  const score = Math.max(0, 100 - checks.filter((c) => !c.ok).reduce((n, c) => n + weight[c.severity], 0));

  return {
    stage, days, live, listedAt, stats, series, engagement, market, comps, price, floor, breakEven: be, nets, suggestion, checks, score,
    tips: platformTips(live.length ? live : PLATFORMS, days), history: priceHistory(it), record: trackRecord(it, items, now),
    season: season(it, now),
  };
}

// a cut of at least pct, rounded down so it never falls short of it (Grailed alerts favoriters only from 10%):
// whole dollars under $100, else to $5
export function cutPrice(price, pct) {
  const t = price * (1 - pct);
  const p = t < 100 ? Math.floor(t) : Math.floor(t / 5) * 5;
  return p >= 1 && p < price ? p : null;
}
// ------------------------------------------------------------------ the price suggestion
// → { action: hold|drop|offer|raise|list|sold|floor, price?, pct?, title, why }
function suggest({ it, price, days, stage, engagement, market, floor, live, sold }) {
  if (sold) {
    const d = days.listed;
    return { action: "sold", title: d == null ? "Sold" : `Sold after ${d} day${d === 1 ? "" : "s"} on the market`,
      why: it.sold?.price && price ? `For ${"$" + it.sold.price}, ${it.sold.price >= price ? "at" : Math.round((1 - it.sold.price / price) * 100) + "% under"} the listed price.` : "" };
  }
  const mkt = market.soldMedian;
  const clamp = (p) => (floor && p < floor ? floor : p);
  const drop = (pct, title, why) => {
    const np = clamp(cutPrice(price, pct) || 0);
    if (!np || np >= price) return { action: "floor", title: "Already at your lowest price", why: `${why} Your lowest price${floor ? ` ($${floor})` : ""} stops a cut, so make the listing itself better (below), or lower your lowest price in Details.` };
    return { action: "drop", price: np, pct: Math.round((1 - np / price) * 100), title, why };
  };
  if (!price) return { action: "list", title: "Set a price first", why: "The price box is empty." };
  if (!live.length) {
    if (mkt && price > mkt * RULES.overComps) return { action: "drop", price: clamp(roundPrice(mkt * 1.05)), pct: Math.round((1 - clamp(roundPrice(mkt * 1.05)) / price) * 100), title: "Start a little lower", why: `Similar pieces sold for about $${mkt}. Starting near that sells faster than cutting later.` };
    return { action: "list", title: "Not listed yet", why: "Post it to start counting days, views and likes." };
  }
  // priced well over what similar pieces sold for: say so at once, whatever the day
  if (mkt && price > mkt * RULES.overComps && days.listed >= 3)
    return drop(Math.min(0.3, 1 - (mkt * 1.05) / price), "Priced above similar sold pieces", `Similar pieces sold for about $${mkt}; yours is $${price}.`);
  if (stage === "fresh") return { action: "hold", title: "Give it time", why: `${days.listed ? `It's been listed ${days.listed} day${days.listed === 1 ? "" : "s"}` : "It went up today"}. Most attention comes in the first two weeks; resellers wait about ${RULES.hold} days before a first cut.` };
  // liked but not bought: an offer to the people who liked it, before a public cut
  if (engagement.likes >= RULES.likesForOffer && !(engagement.offers > 0) && days.listed >= 7 && days.listed < RULES.slow) {
    const op = clamp(cutPrice(price, RULES.offer) || 0);
    if (op && op < price) return { action: "offer", price: op, pct: Math.round((1 - op / price) * 100), title: `Send an offer to the ${engagement.likes} people who liked it`,
      why: `${engagement.likes} likes and no sale yet: they want it, but not at $${price}. A private offer of $${op} reaches them first, and your public price stays.` };
  }
  if (days.sincePrice != null && days.sincePrice < RULES.cooldown && (it.prices || []).length > 1)
    return { action: "hold", title: "Wait after your last price change", why: `You changed the price ${days.sincePrice} day${days.sincePrice === 1 ? "" : "s"} ago. Give buyers a week to react before the next cut.` };
  if (engagement.views >= RULES.viewsToJudge && engagement.likeRate != null && engagement.likeRate < RULES.likeRateLow && days.listed >= 7)
    return drop(RULES.drop, "People look, but few like it", `${engagement.views} views and ${engagement.likes} like${engagement.likes === 1 ? "" : "s"}: usually the cover photo or the price. Fix the photo first (checks below); cut the price if that doesn't help.`);
  if (stage === "stale") return drop(days.listed >= RULES.old ? 0.2 : RULES.bigDrop, `On the market ${days.listed} days`, `After ${RULES.stale} days the price is usually the reason. A bigger cut gets it moving${days.listed >= RULES.old ? "; after 90 days, think about your lowest price or a bundle" : ""}.`);
  if (stage === "slow" || stage === "watch") return drop(RULES.drop, `${days.listed} days without a sale`, `Resellers cut about 10% after two weeks without a sale. On Grailed, a 10% cut also tells everyone who favorited it and moves it up the feed.`);
  if (mkt && price < mkt * RULES.underComps && days.listed < RULES.hold)
    return { action: "raise", price: roundPrice(mkt * 0.95), pct: Math.round((roundPrice(mkt * 0.95) / price - 1) * 100), title: "You might be asking too little", why: `Similar pieces sold for about $${mkt}. A higher price may still sell.` };
  return { action: "hold", title: "Keep the price", why: "Nothing says the price is the problem yet." };
}

// ------------------------------------------------------------------ why it might not be selling
// [{ id, ok, severity: high|medium|low, title, why, fix: { do: photo|field|publish|price|review|relist, role?, field?, price? } }]
function checkList({ it, price, days, stage, engagement, market, live, sold, now }) {
  const ph = it.photos || [];
  const items = ph.filter((p) => roleOf(p) === "item").length, tags = ph.filter((p) => roleOf(p) === "tag").length, flaws = ph.filter((p) => roleOf(p) === "flaw").length;
  const worn = ["good", "fair"].includes(it.condition);
  const words = (s) => String(s || "").trim().split(/\s+/).filter(Boolean).length;
  const out = [];
  const add = (id, ok, severity, title, why, fix = null) => out.push({ id, ok: !!ok, severity, title, why, fix });
  add("photos", items >= RULES.photos, items < 2 ? "high" : "medium", items >= RULES.photos ? `${items} photos of the piece` : `Only ${items} photo${items === 1 ? "" : "s"} of the piece`,
    "Buyers want the front, the back, the fit and close-ups. Four or more photos of the piece is a good start.", { do: "photo", role: "item" });
  add("tag", tags > 0, "medium", tags ? "Tag photo added" : "No photo of the tags",
    "A clear photo of the brand label and size tag lets buyers check it's real and the right size. It also helps the AI read the brand, size and material.", { do: "photo", role: "tag" });
  add("flaws", !worn || flaws > 0, "low", flaws ? `${flaws} close-up${flaws === 1 ? "" : "s"} of wear` : worn ? "No close-up of wear" : "Like new: no wear to show",
    "For a worn piece, a close-up of any wear builds trust and prevents returns. Skip it if there's truly none.", { do: "photo", role: "flaw" });
  const measured = !!String(it.measurements || "").trim();
  add("measurements", measured || ["accessories", "bags"].includes(it.category), "medium", measured ? "Measurements given" : "No measurements",
    "Sizes differ between brands and decades. Pit to pit and length (or waist and inseam) answer the first question every buyer asks.", { do: "field", field: "measurements" });
  const t = String(it.title || "");
  const word = (w) => { const f = fold(w).trim(); return !f || new RegExp(`(^|[^a-z0-9])${f.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^a-z0-9])`).test(fold(t)); };
  const titleOk = t.length >= 25 && (!it.brand || word(it.brand.split(" ")[0])) && (!it.size || word(it.size));
  add("title", titleOk, "medium", titleOk ? "Title has brand, item and size" : "Title could find more buyers",
    "Buyers search by brand, item type, colour and size. Put them in the title.", { do: "field", field: "title" });
  add("description", words(it.description) >= 20, "low", words(it.description) >= 20 ? "Description has detail" : "Short description",
    "A few sentences on fit, feel and condition answer questions before buyers ask.", { do: "field", field: "description" });
  if (!sold) {
    const mkt = market.soldMedian;
    add("price", !(mkt && price && price > mkt * RULES.overComps), "high", mkt && price && price > mkt * RULES.overComps ? `$${price} is over the $${mkt} similar pieces sold for` : mkt ? "Price is in line with similar sales" : "No price research yet",
      mkt ? "Buyers compare. Over the going rate, most of them keep scrolling." : "Fill in with AI (Details) to research what similar pieces sold for.", mkt ? { do: "price", price: roundPrice(mkt * 1.05) } : { do: "review" });
    add("spread", live.length >= 2 || !live.length, "medium", live.length >= 2 ? `Live on ${live.length} marketplaces` : `Only on ${PLATFORM[live[0]]?.name}`,
      "Each marketplace has its own buyers. Listing on more of them is the cheapest way to get more eyes.", { do: "publish" });
    if (engagement.views != null && days.listed != null && days.listed >= 7) {
      const perDay = engagement.views / Math.max(1, days.listed);
      add("seen", perDay >= 2, "medium", perDay >= 2 ? `${Math.round(perDay * 10) / 10} views a day` : "Few people are seeing it",
        "Low views mean search isn't finding it: better title words and tags, a fresh cover photo, or relisting it moves it back up.", { do: "relist" });
    }
    if (engagement.likeRate != null && engagement.views >= RULES.viewsToJudge)
      add("liked", engagement.likeRate >= RULES.likeRateLow, "medium", engagement.likeRate >= RULES.likeRateLow ? `${Math.round(engagement.likeRate * 100)}% of viewers like it` : "Viewers don't like it much",
        "Lots of views but few likes usually means the cover photo doesn't sell it, or the price puts people off.", { do: "photo", role: "item" });
    if (stage === "slow" || stage === "stale")
      add("fresh", false, stage === "stale" ? "high" : "medium", `Listed ${days.listed} days ago`,
        "New listings get shown more. Refresh it: new cover photo, edited description, or take it down and list it again (on Grailed, bump it or cut 10%).", { do: "relist" });
    const s = season(it, now);
    if (s && !s.inSeason) add("season", false, "low", `${s.what} sells best ${s.best}`, "Out of season, fewer people are shopping for it. Expect it to take longer, or keep it for the season.", null);
  }
  const order = { high: 0, medium: 1, low: 2 };
  return out.sort((a, b) => Number(a.ok) - Number(b.ok) || order[a.severity] - order[b.severity]);
}

// coats and knits sell from September to February (Depop's own trend posts call fall coat season)
function season(it, now) {
  const m = new Date(now).getMonth(); // 0 = January
  if (["outerwear", "knitwear"].includes(it.category)) return { what: it.category === "outerwear" ? "Outerwear" : "Knitwear", best: "September to February", inSeason: m >= 8 || m <= 1 };
  if (/\b(shorts?|swim|tank|sandals?)\b/i.test(`${it.subcategory} ${it.title}`)) return { what: "Summer pieces", best: "April to August", inSeason: m >= 3 && m <= 7 };
  return null;
}

// what each marketplace offers for a slow listing (docs/RESEARCH.md "Insights")
function platformTips(platforms, days) {
  const T = {
    depop: "Depop: Send offer reaches everyone who liked it or put it in their bag; they get 24 hours. A refresh (new photos, edited description) brings it back to buyers.",
    grailed: `Grailed: a price cut of 10% or more tells everyone who favorited it and moves it to the top. ${days.listed != null && days.listed < 30 ? "In the first 30 days you can bump it once a week for free." : "After 30 days only a 10% cut brings it back up."} Send offer reaches the last 100 people who favorited it.`,
    vinted: "Vinted: a price cut tells everyone who favourited it. Offers go one buyer at a time in messages. Bump (paid, 3 or 7 days) only helps once photos and price are right.",
  };
  return platforms.map((p) => ({ platform: p, text: T[p] }));
}

function priceHistory(it) {
  return (it.prices || []).filter((p) => Number(p.price) > 0).map((p) => ({ at: p.at, price: p.price }));
}

// your own sales: how long pieces like this took to sell in your closet
function trackRecord(it, items, now) {
  const done = items.filter((x) => x.id !== it.id && x.status === "sold" && x.sold?.at);
  const took = (x) => { const from = x.listedAt || x.at; const d = (Date.parse(x.sold.at) - Date.parse(from)) / DAY; return Number.isFinite(d) && d >= 0 ? d : null; };
  const group = (list) => { const d = list.map(took).filter((v) => v != null); return d.length ? { n: d.length, days: Math.round(d.reduce((a, b) => a + b, 0) / d.length), off: avgOff(list) } : null; };
  const avgOff = (list) => { const r = list.filter((x) => x.sold.price && (x.prices?.[0]?.price || x.price)).map((x) => 1 - x.sold.price / (x.prices?.[0]?.price || x.price)); return r.length ? Math.round((r.reduce((a, b) => a + b, 0) / r.length) * 100) : null; };
  const brand = it.brand ? done.filter((x) => fold(x.brand) === fold(it.brand)) : [];
  const cat = done.filter((x) => x.category === it.category);
  const listedNow = items.filter((x) => x.status === "listed").length;
  const month = items.filter((x) => x.status === "sold" && x.sold?.at && now - Date.parse(x.sold.at) < 30 * DAY).length;
  // sell-through only once there's something to measure (a sale, or three pieces up): "0% sold" of one piece says nothing
  return { all: group(done), brand: group(brand), category: group(cat), sellThrough: month || listedNow >= 3 ? Math.round((month / (listedNow + month)) * 100) : null };
}

// ------------------------------------------------------------------ the AI's deeper look
export const REVIEW_SCHEMA = {
  type: "object", additionalProperties: false,
  required: ["summary", "reasons", "title", "price", "priceWhy", "photos", "comps"],
  properties: {
    summary: { type: "string", description: "Two or three plain sentences: the main reason it hasn't sold and the one change most likely to sell it." },
    reasons: {
      type: "array", description: "Up to 6 likely reasons it hasn't sold, most likely first, each with evidence from the listing, the numbers or the comparables, and one concrete fix.",
      items: { type: "object", additionalProperties: false, required: ["title", "detail", "fix", "impact"],
        properties: { title: { type: "string" }, detail: { type: "string" }, fix: { type: "string" }, impact: { type: "string", enum: ["high", "medium", "low"] } } },
    },
    title: { type: "string", description: "A better title (max 60 characters) with the words buyers search for, or empty if the current one is good." },
    price: { type: "number", description: "The price in USD you'd list it at today to sell within about 2 weeks." },
    priceWhy: { type: "string", description: "One or two sentences on that price, citing the comparables." },
    photos: { type: "array", items: { type: "string" }, description: "Up to 4 photos to add or retake (e.g. 'a close-up of the size tag', 'the back, laid flat')." },
    comps: {
      type: "array", description: "Up to 8 similar listings you found now, sold ones first.",
      items: { type: "object", additionalProperties: false, required: ["title", "price", "platform", "sold", "url"],
        properties: { title: { type: "string" }, price: { type: "number" }, platform: { type: "string" }, sold: { type: "boolean" }, url: { type: "string" } } },
    },
  },
};
const s = (v, n) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
export function applyReview(it, r, at = new Date().toISOString(), by = "AI") {
  const price = Number(r?.price);
  it.review = {
    state: "done", at, by: s(by, 20), msg: "",
    summary: s(r?.summary, 800),
    reasons: (Array.isArray(r?.reasons) ? r.reasons : []).slice(0, 6).map((x) => ({ title: s(x?.title, 120), detail: s(x?.detail, 500), fix: s(x?.fix, 300),
      impact: ["high", "medium", "low"].includes(x?.impact) ? x.impact : "medium" })).filter((x) => x.title),
    title: s(r?.title, 100), price: Number.isFinite(price) && price > 0 && price < 1e6 ? roundPrice(price) : null, priceWhy: s(r?.priceWhy, 500),
    photos: (Array.isArray(r?.photos) ? r.photos : []).slice(0, 4).map((x) => s(x, 160)).filter(Boolean),
    comps: (Array.isArray(r?.comps) ? r.comps : []).slice(0, 8).map((c) => ({ title: s(c?.title, 140), price: Number(c?.price) > 0 ? money(Number(c.price)) : null, where: s(c?.platform, 30), sold: !!c?.sold,
      url: /^https:\/\//.test(String(c?.url || "")) ? s(c.url, 400) : "" })).filter((c) => c.title && c.price),
  };
  return it;
}
// what the AI is told about the item for its deeper look (the photos go with it)
export function reviewBrief(it, ins) {
  const lines = [
    `Title: ${it.title}`, `Brand: ${it.brand}`, `Item: ${it.subcategory || it.category}`, `Size: ${it.size}`, `Condition: ${it.condition}`,
    `Description: ${it.description}`, `Measurements: ${it.measurements || "(none)"}`, `Tags: ${(it.tags || []).join(", ") || "(none)"}`,
    `Price now: ${ins.price ? "$" + ins.price : "(none)"}${it.floor ? `; lowest the owner accepts: $${it.floor}` : ""}`,
    `Price history: ${ins.history.map((p) => `$${p.price} from ${p.at.slice(0, 10)}`).join(", ") || "(no changes)"}`,
    `Live on: ${ins.live.map((p) => PLATFORM[p].name).join(", ") || "(not listed)"}; on the market ${ins.days.listed ?? 0} days`,
    `Numbers: ${Object.entries(ins.stats).map(([p, v]) => `${PLATFORM[p].name} ${STAT_KEYS.filter((k) => Number.isFinite(v[k])).map((k) => `${v[k]} ${k}`).join(", ")}`).join("; ") || "(none recorded)"}`,
    `Photos: ${(it.photos || []).length} (${(it.photos || []).filter((p) => roleOf(p) === "tag").length} of tags, ${(it.photos || []).filter((p) => roleOf(p) === "flaw").length} of wear)`,
    `Earlier price research: ${it.estimate ? `$${it.estimate.low}-$${it.estimate.high}, suggested $${it.estimate.mid}` : "(none)"}`,
    `Comparables found earlier: ${(it.estimate?.comps || []).map((c) => `${c.title} $${c.price} ${c.sold ? "sold" : "asking"} on ${c.where}`).join("; ") || "(none)"}`,
    ...(it.soldComps?.items?.length ? [`Real Grailed sales for "${it.soldComps.query}" (median $${it.soldComps.median}): ${it.soldComps.items.slice(0, 10).map((c) => `${c.title}${c.size ? ` size ${c.size}` : ""} $${c.price}`).join("; ")}`] : []),
    `Automatic checks that failed: ${ins.checks.filter((c) => !c.ok).map((c) => c.title).join("; ") || "(none)"}`,
  ];
  return lines.join("\n");
}
