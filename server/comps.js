// 👕 Closet: what similar pieces really sold for, from Grailed's own search (its "Sold" listings), read signed out.
//
// Grailed's search runs on Algolia, with a public search-only key in grailed.com's own pages (it changes now and
// then). The Closet opens Grailed's sold page once in a hidden browser with no account (never your signed-in
// profile), notes the key the page uses, keeps it for 12 hours, and asks the sold index directly. Read-only, slow,
// cached: one search per item a week at most (server/closet.js). docs/RESEARCH.md ("Automation") has the sources.
// Not checked against the live site from where this was written (grailed.com wasn't reachable): the field names in
// toComp are read defensively, and anything missing just gives fewer comps.
import fs from "node:fs";
import path from "node:path";

const HOME = "https://www.grailed.com/sold";
const SOLD_INDEX = "Listing_sold_production";
const KEY_TTL = 12 * 3600e3;

export function median(a) { const s = a.filter((x) => Number.isFinite(x)).sort((x, y) => x - y); if (!s.length) return null; const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }

// one Algolia hit → { title, brand, size, price, soldAt, url, photo }
export function toComp(h) {
  const price = Number(h.sold_price ?? h.price_i ?? h.price);
  if (!(price > 0)) return null;
  const brand = Array.isArray(h.designers) ? h.designers.map((d) => d?.name).filter(Boolean).join(" × ") : h.designer_names || h.designer?.name || "";
  const at = h.sold_at || h.updated_at || h.bumped_at || h.created_at || null;
  return { title: String(h.title || h.name || "").slice(0, 120), brand: String(brand).slice(0, 80), size: h.size ? String(h.size).slice(0, 20) : "",
    price: Math.round(price), soldAt: typeof at === "number" ? new Date(at * (at < 1e12 ? 1000 : 1)).toISOString() : at,
    url: h.id ? `https://www.grailed.com/listings/${h.id}` : null, photo: h.cover_photo?.url || h.cover_photo?.image_url || null };
}
// the words to search with: the brand and the kind of piece, else the title's first words
export function queryFor(it) {
  const kind = it.subcategory || { tops: "shirt", bottoms: "pants", outerwear: "jacket", knitwear: "sweater", footwear: "shoes", accessories: "", bags: "bag", activewear: "", dresses: "dress", other: "" }[it.category] || "";
  const q = [it.brand, kind].filter(Boolean).join(" ").trim();
  return (q.split(" ").length >= 2 || (q && it.brand) ? q : String(it.title || "").split(/\s+/).slice(0, 5).join(" ")).replace(/\s+/g, " ").trim().slice(0, 80);
}

export function createComps({ dir, fetchImpl = (...a) => globalThis.fetch(...a), home = HOME, index = SOLD_INDEX, algoliaBase = null, now = () => Date.now(), log = () => {} } = {}) {
  const file = path.join(dir, "grailed-search.json");
  let key = null; try { key = JSON.parse(fs.readFileSync(file, "utf8")); } catch {}
  let finding = null;

  // the key Grailed's own page uses: watch its requests to Algolia
  async function findKey() {
    const { chromium } = await import("playwright");
    const o = { headless: true, chromiumSandbox: process.env.CLOSET_NO_SANDBOX !== "1", ...(process.env.CLOSET_BROWSER ? { executablePath: process.env.CLOSET_BROWSER } : {}) };
    const b = await chromium.launch(o);
    try {
      const ctx = await b.newContext({ locale: "en-US" }); // a fresh, signed-out browser: never your profile
      const page = await ctx.newPage();
      let got = null;
      page.on("request", (r) => {
        const u = r.url();
        if (got || !/algolia|\/1\/indexes\//i.test(u)) return;
        const q = new URL(u).searchParams, hd = r.headers();
        const app = q.get("x-algolia-application-id") || hd["x-algolia-application-id"], k = q.get("x-algolia-api-key") || hd["x-algolia-api-key"];
        if (app && k) got = { app, key: k };
      });
      await page.goto(home, { waitUntil: "domcontentloaded", timeout: 45000 }).catch(() => {});
      const until = Date.now() + 20_000;
      while (!got && Date.now() < until) await new Promise((r) => setTimeout(r, 300));
      return got;
    } finally { await b.close().catch(() => {}); }
  }
  async function getKey(fresh = false) {
    if (!fresh && key && now() - key.at < KEY_TTL) return key;
    finding ||= findKey().then((k) => { if (k) { key = { ...k, at: now() }; try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file, JSON.stringify(key)); } catch {} } return key; }).finally(() => { finding = null; });
    const k = await finding;
    if (!k) throw new Error("Couldn't open Grailed's search just now.");
    return k;
  }
  async function ask(k, query, n) {
    const base = algoliaBase || `https://${k.app.toLowerCase()}-dsn.algolia.net`;
    return fetchImpl(`${base}/1/indexes/${encodeURIComponent(index)}/query`, { method: "POST",
      headers: { "content-type": "application/json", "x-algolia-application-id": k.app, "x-algolia-api-key": k.key },
      body: JSON.stringify({ params: new URLSearchParams({ query, hitsPerPage: String(n) }).toString() }) });
  }
  // → { query, items: [comp], median, n }
  async function sold(query, { n = 40, size = "" } = {}) {
    if (!query) throw new Error("Add the brand or a title first.");
    let k = await getKey(), r = await ask(k, query, n);
    if (r.status === 401 || r.status === 403) { k = await getKey(true); r = await ask(k, query, n); } // the key changed
    if (!r.ok) throw new Error(`Grailed's search answered ${r.status}.`);
    const j = await r.json();
    const all = (j.hits || []).map(toComp).filter(Boolean);
    // the same size first, then the rest; the median is of the 20 most relevant
    const same = (c) => size && c.size && c.size.toLowerCase() === String(size).toLowerCase();
    const items = [...all.filter(same), ...all.filter((c) => !same(c))].slice(0, 20);
    const m = median(items.map((c) => c.price));
    log(`grailed sold: "${query}" → ${all.length}`);
    return { query, items, n: items.length, median: m == null ? null : Math.round(m) };
  }
  return { sold, info: () => ({ key: !!key && now() - key.at < KEY_TTL }) };
}
