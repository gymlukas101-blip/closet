// 👕 Closet: the clothing inventory's shared rules. Pure: no DOM, no I/O.
// Used by the site (web/app.js), the server (server/closet.js), the posting helper (server/post.mjs)
// and tests/closet.mjs. Research behind the fees, limits and platform notes: docs/RESEARCH.md (December 2026).
// Shapes: README.md.
//
// An item:
//   { id, serial ("CL-26-0007"), at (ISO), updated (ISO), status: draft|ready|listed|sold|archived,
//     title, description, brand, category, subcategory, gender, size, color, material, origin (country), condition,
//     era, tags: [], measurements: "", cost (what you paid, $ or null), price ($ or null), floor ($ or null),
//     estimate: { low, mid, high, confidence, why, comps: [{ title, price, where, sold, url }], at } | null,
//     photos: [{ id, w, h, cut (bool) }], cover (photo id),
//     edited: [field names the user changed by hand: a new AI fill never overwrites them],
//     ai: { state: idle|working|done|error, at, msg, notes },
//     platforms: { depop|grailed|vinted: { state, url, ref, at, msg } },
//     sold: { where, price, at, net } | null,
//     log: [{ at, what }] }

export const PLATFORMS = ["depop", "grailed", "vinted"];
export const PLATFORM = {
  depop: { name: "Depop", color: "#ff2300", photos: 4, title: 0, desc: 1000, tags: 5, sell: "https://www.depop.com/products/create/" },
  grailed: { name: "Grailed", color: "#111111", photos: 20, title: 60, desc: 5000, tags: 0, sell: "https://www.grailed.com/sell/new" },
  vinted: { name: "Vinted", color: "#007782", photos: 20, title: 100, desc: 2000, tags: 0, sell: "https://www.vinted.com/items/new" },
};

// a platform's listing state for one item
//   off: not posting there   queued: waiting its turn   posting: the helper is filling the form   review: the form is
//   filled and waits for you to press Post (assist mode)   live: listed   sold: sold there   delist: to take down
//   (sold elsewhere)   removed: taken down   error: the last try failed (msg says why)   needs: needs you (sign in, a check)
export const PSTATES = ["off", "queued", "posting", "review", "live", "sold", "delist", "removed", "error", "needs"];
export const PSTATE_LABEL = { off: "Not posted", queued: "Waiting its turn", posting: "Posting…", review: "Waiting for you to post", live: "Live", sold: "Sold",
  delist: "Still up: take it down", removed: "Taken down", error: "Didn't work: see why", needs: "Needs your attention" };
export const STATUSES = ["draft", "ready", "listed", "sold", "archived"];
export const STATUS_LABEL = { draft: "Draft", ready: "Ready", listed: "Listed", sold: "Sold", archived: "Archived" };

export const CATEGORIES = ["tops", "bottoms", "outerwear", "knitwear", "dresses", "footwear", "accessories", "bags", "activewear", "other"];
export const CATEGORY_LABEL = { tops: "Tops", bottoms: "Bottoms", outerwear: "Outerwear", knitwear: "Knitwear", dresses: "Dresses & skirts",
  footwear: "Footwear", accessories: "Accessories", bags: "Bags", activewear: "Activewear", other: "Other" };
export const CONDITIONS = ["new_with_tags", "new_without_tags", "like_new", "good", "fair"];
export const CONDITION_LABEL = { new_with_tags: "New with tags", new_without_tags: "New, no tags", like_new: "Like new", good: "Good", fair: "Fair" };
export const GENDERS = ["menswear", "womenswear", "unisex", "kids"];
export const GENDER_LABEL = { menswear: "Men", womenswear: "Women", unisex: "Unisex", kids: "Kids" };
// how sure the AI is of its price, in plain words
export const CONFIDENCE_LABEL = { high: "Very sure", medium: "Fairly sure", low: "Not sure" };

// each platform's own words for a condition (what its form offers)
export const CONDITION_MAP = {
  depop: { new_with_tags: "Brand new", new_without_tags: "Like new", like_new: "Like new", good: "Used - Excellent", fair: "Used - Good" },
  grailed: { new_with_tags: "New/Never Worn", new_without_tags: "New/Never Worn", like_new: "Gently Used", good: "Used", fair: "Very Worn" },
  vinted: { new_with_tags: "New with tags", new_without_tags: "New without tags", like_new: "Very good", good: "Good", fair: "Satisfactory" },
};

// US seller fees, checked December 2026 (docs/RESEARCH.md). pct is a share of the sale price; fixed is dollars.
// Depop: no selling fee in the US since 2024, payment processing 3.3% + $0.45. Grailed (US, since May 20, 2026): 6%
// commission (at least $1.99) under $120, 9% from $120, plus processing 3.49% + $0.49. Vinted: the buyer pays the
// fees; the seller gets the full price. Sources: docs/RESEARCH.md.
export const FEES = {
  depop: { pct: 0.033, fixed: 0.45, note: "3.3% + $0.45 processing; no selling fee in the US" },
  grailed: { pct: 0.0349, fixed: 0.49, commission: (p) => (p >= 120 ? p * 0.09 : Math.max(1.99, p * 0.06)),
    note: "6% commission under $120 (at least $1.99), 9% from $120, plus 3.49% + $0.49 processing" },
  vinted: { pct: 0, fixed: 0, note: "Buyer pays the fees; you get the full price" },
};
const money = (n) => Math.round(n * 100) / 100;
export function netOf(platform, price) {
  const f = FEES[platform], p = Number(price);
  if (!f || !Number.isFinite(p) || p <= 0) return null;
  return Math.max(0, money(p - (f.commission ? f.commission(p) : 0) - p * f.pct - f.fixed));
}

// ------------------------------------------------------------------ serial numbers
// <PREFIX>-<YY>-<NNNN>: the prefix (2-4 letters, default LB), the year it was added and a running number that never
// repeats (the counter only grows, deleted items keep theirs). Printed on the label as a QR code with the item's link.
export function serialOf(prefix, seq, date = new Date()) {
  const p = String(prefix || "CL").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 4) || "CL";
  const yy = String(date.getFullYear()).slice(-2);
  return `${p}-${yy}-${String(Math.max(1, Math.floor(seq))).padStart(4, "0")}`;
}
export const SERIAL_RE = /^[A-Z]{1,4}-\d{2}-\d{4,}$/;

// ------------------------------------------------------------------ items
export const TEXT_FIELDS = ["title", "description", "brand", "subcategory", "size", "color", "material", "origin", "era", "measurements"];
export const LIMITS = { title: 100, description: 4000, brand: 60, subcategory: 60, size: 40, color: 40, material: 120, origin: 60,
  era: 40, measurements: 400, tag: 30, tags: 12 };
export const AI_FIELDS = [...TEXT_FIELDS, "category", "gender", "condition", "tags", "price"];

export function blankItem({ id, serial, at = new Date().toISOString() }) {
  return {
    id, serial, at, updated: at, status: "draft",
    title: "", description: "", brand: "", category: "other", subcategory: "", gender: "unisex", size: "", color: "", material: "",
    origin: "", condition: "good", era: "", tags: [], measurements: "", cost: null, price: null, floor: null, estimate: null,
    photos: [], cover: null, edited: [], ai: { state: "idle", at: null, msg: "", notes: "" },
    platforms: Object.fromEntries(PLATFORMS.map((p) => [p, { state: "off", url: "", ref: "", at: null, msg: "" }])),
    sold: null, log: [{ at, what: "Added" }], prices: [], stats: {}, review: null,
  };
}

const str = (v, max) => String(v ?? "").replace(/\s+$/g, "").slice(0, max);
// one line: titles, brands and sizes never hold a line break (Enter in the title box saves instead)
const line = (v, max) => String(v ?? "").replace(/[\r\n\t]+/g, " ").replace(/ {2,}/g, " ").replace(/\s+$/g, "").slice(0, max);
const MULTILINE = new Set(["description", "measurements"]);
const text = (k, v) => (MULTILINE.has(k) ? str(v, LIMITS[k]) : line(v, LIMITS[k]));
// dollars as people type them: "45", "$45.50", "45,50" (a comma before 1-2 digits is a decimal point), "1,200" or
// "1 200". Returns the number, null for an empty box, or undefined when it isn't a price ("forty", "1.2.3").
export function parseMoney(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === "number") return Number.isFinite(v) && v >= 0 && v < 1e6 ? money(v) : undefined;
  let s = String(v).trim().replace(/^\$\s*|\s*(\$|usd|dollars?)$/gi, "").trim();
  if (!s) return null;
  if (/^\d{1,3}([ ,]\d{3})+(\.\d{1,2})?$/.test(s)) s = s.replace(/[ ,]/g, ""); // 1,200 or 1 200.50
  else if (/^\d+,\d{1,2}$/.test(s)) s = s.replace(",", "."); // 45,50
  if (!/^(\d+(\.\d*)?|\.\d+)$/.test(s)) return undefined;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 && n < 1e6 ? money(n) : undefined;
}
const num = (v) => (v === "" ? null : parseMoney(v));

// A change the user typed (PATCH). Returns { ok, item, error }. Only known fields; each checked; changed fields go into edited[].
export function applyEdit(item, patch, at = new Date().toISOString()) {
  if (!patch || typeof patch !== "object") return { ok: false, error: "Nothing to change." };
  const it = structuredClone(item), changed = [];
  for (const [k, v] of Object.entries(patch)) {
    if (TEXT_FIELDS.includes(k)) { const s = text(k, v); if (s !== it[k]) { it[k] = s; changed.push(k); } }
    else if (k === "category") { if (!CATEGORIES.includes(v)) return { ok: false, error: "Unknown category." }; if (v !== it.category) { it.category = v; changed.push(k); } }
    else if (k === "condition") { if (!CONDITIONS.includes(v)) return { ok: false, error: "Unknown condition." }; if (v !== it.condition) { it.condition = v; changed.push(k); } }
    else if (k === "gender") { if (!GENDERS.includes(v)) return { ok: false, error: "Pick who it's for: men, women, unisex or kids." }; if (v !== it.gender) { it.gender = v; changed.push(k); } }
    else if (k === "tags") {
      if (!Array.isArray(v)) return { ok: false, error: "Tags must be a list." };
      const t = [...new Set(v.map((x) => str(x, LIMITS.tag).replace(/^#/, "").trim().toLowerCase()).filter(Boolean))].slice(0, LIMITS.tags);
      if (JSON.stringify(t) !== JSON.stringify(it.tags)) { it.tags = t; changed.push(k); }
    } else if (k === "price" || k === "cost" || k === "floor") {
      const n = num(v); if (n === undefined) return { ok: false, error: `${{ price: "The price", cost: "What you paid", floor: "The lowest price" }[k]} must be a number, like 45 or 45.50.` };
      if (n !== it[k]) { it[k] = n; changed.push(k); if (k === "price") notePrice(it, n, at); }
    } else if (k === "status") {
      if (!["draft", "ready", "archived"].includes(v) || it.status === "sold") return { ok: false, error: "That status is set by posting or selling." };
      if (v !== it.status) { it.status = v; it.log.push({ at, what: STATUS_LABEL[v] }); }
    } else if (k === "cover") {
      if (!it.photos.some((p) => p.id === v)) return { ok: false, error: "No such photo." };
      it.cover = v;
    } else if (k === "photoOrder") {
      if (!Array.isArray(v) || v.length !== it.photos.length || new Set(v).size !== v.length || !v.every((id) => it.photos.some((p) => p.id === id))) return { ok: false, error: "Photo order must list every photo once." };
      it.photos = v.map((id) => it.photos.find((p) => p.id === id));
    } else return { ok: false, error: `Unknown field: ${k}` };
  }
  for (const k of changed) if (AI_FIELDS.includes(k) && !it.edited.includes(k)) it.edited.push(k);
  // ready ⇄ draft follows what the listing has: clearing the price or the size makes it a draft again
  if (it.status === "draft" && readyCheck(it).ok) it.status = "ready";
  else if (it.status === "ready" && !readyCheck(it).ok) it.status = "draft";
  it.updated = at;
  return { ok: true, item: it, changed };
}

// The AI's fill (server/closet.js asks ChatGPT, OpenAI or Claude; the shape is FILL_SCHEMA). Fields the user changed by hand stay as they are.
export function applyFill(item, fill, at = new Date().toISOString(), by = "AI") {
  const it = structuredClone(item), keep = new Set(it.edited);
  for (const k of TEXT_FIELDS) if (!keep.has(k) && typeof fill[k] === "string") it[k] = text(k, fill[k]).trim();
  if (!keep.has("category") && CATEGORIES.includes(fill.category)) it.category = fill.category;
  if (!keep.has("condition") && CONDITIONS.includes(fill.condition)) it.condition = fill.condition;
  if (!keep.has("gender") && GENDERS.includes(fill.gender)) it.gender = fill.gender;
  if (!keep.has("tags") && Array.isArray(fill.tags)) it.tags = [...new Set(fill.tags.map((x) => str(x, LIMITS.tag).replace(/^#/, "").trim().toLowerCase()).filter(Boolean))].slice(0, LIMITS.tags);
  const lo = num(fill.priceLow), mid = num(fill.priceMid), hi = num(fill.priceHigh);
  if (mid) {
    it.estimate = {
      low: lo ?? mid, mid, high: hi ?? mid, confidence: ["low", "medium", "high"].includes(fill.priceConfidence) ? fill.priceConfidence : "low",
      why: str(fill.priceReasoning, 1200),
      comps: (Array.isArray(fill.comps) ? fill.comps : []).slice(0, 8).map((c) => ({
        title: str(c?.title, 140), price: num(c?.price) ?? null, where: str(c?.platform, 30), sold: !!c?.sold,
        url: /^https:\/\//.test(String(c?.url || "")) ? str(c.url, 400) : "",
      })).filter((c) => c.title && c.price),
      at,
    };
    if (!keep.has("price")) { it.price = roundPrice(mid); notePrice(it, it.price, at); }
  }
  it.ai = { state: "done", at, msg: "", notes: str(fill.notes, 600), by: str(by, 20) };
  if (it.status === "draft" && readyCheck(it).ok) it.status = "ready";
  it.updated = at;
  it.log.push({ at, what: `Filled in by ${str(by, 20) || "AI"}` + (it.estimate ? ` · estimate $${it.estimate.low}–$${it.estimate.high}` : "") });
  return it;
}
// every price the item has had (for Insights: price drops and how long each price stood), the last 40
export function notePrice(it, price, at) {
  if (!Array.isArray(it.prices)) it.prices = [];
  const last = it.prices[it.prices.length - 1];
  if (last && last.price === price) return;
  // a few edits within ten minutes are one change (typing 4, then 45)
  if (last && Date.parse(at) - Date.parse(last.at) < 600e3) { it.prices.pop(); at = last.at; }
  const prev = it.prices[it.prices.length - 1];
  if (price != null && !(prev && prev.price === price)) it.prices.push({ at, price });
  if (it.prices.length > 40) it.prices.splice(0, it.prices.length - 40);
}
// a list price that reads like a person set it: under $20 whole dollars, else ending in 5 or 0
export function roundPrice(p) {
  const n = Number(p);
  if (!Number.isFinite(n) || n <= 0) return null;
  if (n < 20) return Math.max(1, Math.round(n));
  return Math.max(20, Math.round(n / 5) * 5);
}

// what a listing needs before it can go up anywhere
export function readyCheck(it) {
  const miss = [];
  if (!it.photos?.length) miss.push("a photo");
  if (!it.title?.trim()) miss.push("a title");
  if (!it.description?.trim()) miss.push("a description");
  if (!it.brand?.trim()) miss.push("a brand");
  if (!it.size?.trim()) miss.push("a size");
  if (!(Number(it.price) > 0)) miss.push("a price");
  return { ok: miss.length === 0, miss };
}

// ------------------------------------------------------------------ what each platform gets
// Depop has no title: its description's first line is what buyers see, and up to 5 hashtags go at the end.
// opts.ref (default true): end the description with "Ref <serial>" (buyers see it; it lets sale e-mails find the item)
export function listingFor(platform, it, opts = {}) {
  const P = PLATFORM[platform];
  if (!P) throw new Error("unknown platform " + platform);
  const facts = [
    it.brand && `Brand: ${it.brand}`, it.size && `Size: ${it.size}`, it.color && `Colour: ${it.color}`, it.material && `Material: ${it.material}`,
    it.origin && `Made in ${it.origin}`, it.era && `Era: ${it.era}`, `Condition: ${CONDITION_LABEL[it.condition] || "Good"}`,
    it.measurements && `Measurements: ${it.measurements}`,
  ].filter(Boolean);
  const body = [it.description.trim(), "", ...facts, ...(opts.ref === false ? [] : ["", `Ref ${it.serial}`])].join("\n").trim();
  let title = P.title ? cutWords(it.title || `${it.brand} ${it.subcategory}`.trim(), P.title) : "";
  let description;
  if (platform === "depop") {
    const tags = it.tags.slice(0, P.tags).map((t) => "#" + t.replace(/[^a-z0-9]/g, "")).filter((t) => t.length > 1).join(" ");
    const head = it.title ? it.title.trim() + "\n\n" : "";
    description = cutText(head + body, P.desc - (tags ? tags.length + 2 : 0)) + (tags ? "\n\n" + tags : "");
  } else description = cutText(body, P.desc);
  return {
    platform, title, description, price: Number(it.price), brand: it.brand, size: it.size, category: it.category, subcategory: it.subcategory,
    gender: it.gender, color: it.color, condition: CONDITION_MAP[platform][it.condition] || CONDITION_MAP[platform].good,
    photos: postingPhotos(it, P.photos).map((p) => p.id), serial: it.serial,
  };
}
const cutWords = (s, n) => { s = String(s).replace(/\s+/g, " ").trim(); if (s.length <= n) return s; const c = s.slice(0, n + 1); const i = c.lastIndexOf(" "); return (i > n * 0.6 ? c.slice(0, i) : s.slice(0, n)).trim(); };
const cutText = (s, n) => (s.length <= n ? s : s.slice(0, Math.max(0, n - 1)).replace(/\s+\S*$/, "") + "…");
export function orderedPhotos(it) {
  const ph = it.photos || [];
  const c = ph.find((p) => p.id === it.cover);
  return c ? [c, ...ph.filter((p) => p !== c)] : ph;
}

// ------------------------------------------------------------------ what each photo shows
// item: the piece itself (front, back, details; its background is removed)   flaw: wear, a stain, a hole, close up
// tag: a brand label, size tag or care tag. Flaw and tag photos stay as taken (a cut-out would lose the detail); the
// AI is told what each one shows, and buyers get them too, so nothing is a surprise.
export const PHOTO_ROLES = ["item", "flaw", "tag"];
export const PHOTO_ROLE_LABEL = { item: "The piece", flaw: "Wear or a flaw", tag: "Tag or label" };
export const roleOf = (p) => (PHOTO_ROLES.includes(p?.role) ? p.role : "item");
export const NOTE_MAX = 140;
export const photoNote = (v) => String(v ?? "").replace(/[\r\n\t]+/g, " ").replace(/ {2,}/g, " ").trim().slice(0, NOTE_MAX);
// the photos a marketplace gets when it takes fewer than you have (Depop takes 4): the cover, then always the first
// tag photo and flaw photos (a buyer who wasn't shown a flaw can ask for a refund; 1 of 4 slots, up to 3 of 20),
// then the rest in your order
export function postingPhotos(it, max) {
  const ph = orderedPhotos(it);
  if (ph.length <= max) return ph;
  const keep = new Set(ph.slice(0, 1));
  const tag = ph.find((p) => roleOf(p) === "tag"); if (tag) keep.add(tag);
  for (const p of ph.filter((x) => roleOf(x) === "flaw").slice(0, Math.min(3, Math.max(1, Math.floor((max - 1) / 3))))) keep.add(p);
  for (const p of ph) { if (keep.size >= max) break; keep.add(p); }
  return ph.filter((p) => keep.has(p)).slice(0, max);
}

// ------------------------------------------------------------------ selling and sync
// One platform sold it: the item is sold, that platform says sold, every other live or pending listing is to come down.
export function markSold(item, where, price, at = new Date().toISOString(), note = "") {
  const it = structuredClone(item);
  if (it.status === "sold") return { item: it, changed: false };
  const p = num(price) ?? it.price ?? null;
  // what it was before, so "Undo: not sold" can put it back
  const before = { status: it.status, platforms: Object.fromEntries(PLATFORMS.map((pl) => [pl, { state: it.platforms[pl].state, msg: it.platforms[pl].msg || "" }])) };
  it.status = "sold";
  it.sold = { where, price: p, at, net: where in FEES && p ? netOf(where, p) : p, before };
  for (const pl of PLATFORMS) {
    const s = it.platforms[pl];
    if (pl === where) { s.state = "sold"; s.at = at; s.msg = ""; continue; }
    if (["live", "review", "posting", "queued", "error", "needs"].includes(s.state)) {
      // "review": the copy & paste screen was opened, so it may have been posted there: ask, to never sell it twice
      const maybe = s.state === "review" && !s.url && !s.ref;
      s.state = s.url || s.ref || ["live", "review", "posting"].includes(s.state) ? "delist" : "off";
      s.at = at; s.msg = s.state === "delist" ? (maybe ? `Sold on ${PLATFORM[where]?.name || where}. If you posted it here, take it down; if you never did, just press It's down.` : `Sold on ${PLATFORM[where]?.name || where}`) : "";
    }
  }
  it.log.push({ at, what: `Sold on ${PLATFORM[where]?.name || where}${p ? ` for $${p % 1 ? p.toFixed(2) : p}` : ""}${note ? ` (${note})` : ""}` });
  it.updated = at;
  return { item: it, changed: true };
}
// "Undo: not sold": the item and its listings go back to how they were. A listing you changed since (taken down, a
// link pasted) keeps your change.
export function unmarkSold(item, at = new Date().toISOString()) {
  const it = structuredClone(item);
  if (it.status !== "sold" || !it.sold) return { item: it, changed: false };
  const before = it.sold.before || null, where = it.sold.where;
  for (const pl of PLATFORMS) {
    const s = it.platforms[pl], b = before?.platforms?.[pl];
    const setBySale = pl === where ? s.state === "sold" : ["delist", "off"].includes(s.state);
    if (!setBySale) continue;
    if (b) { s.state = ["queued", "posting"].includes(b.state) ? "off" : b.state; s.msg = ["queued", "posting"].includes(b.state) ? "" : b.msg || ""; } // a post that was waiting was dropped by the sale: Post again
    else { s.state = s.url ? "live" : "off"; s.msg = ""; } // sold before undo existed: a listing with a link is live again
    s.at = at;
  }
  it.sold = null;
  // then from its listings: listed, ready or draft
  it.status = PLATFORMS.some((p) => it.platforms[p].state === "live") ? "listed" : before?.status === "archived" ? "archived" : readyCheck(it).ok ? "ready" : "draft";
  it.log.push({ at, what: "Not sold after all (undone)" });
  it.updated = at;
  return { item: it, changed: true };
}

// a listing link you paste: https on that marketplace's own site only (exact hosts: "depop.evil.com" is not Depop),
// since "Take down" opens it in your signed-in browser
export const LISTING_HOSTS = {
  depop: ["depop.com", "www.depop.com"],
  grailed: ["grailed.com", "www.grailed.com"],
  vinted: ["vinted.com", "www.vinted.com", "vinted.co.uk", "www.vinted.co.uk", "vinted.fr", "www.vinted.fr", "vinted.de", "www.vinted.de"],
};
// what people paste: "vinted.com/items/123" or "www.depop.com/products/x" (no https://) get it added
export function normalizeListingUrl(url) {
  let s = String(url ?? "").trim();
  if (!s) return "";
  if (/^http:\/\//i.test(s)) s = "https://" + s.slice(7);
  else if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) s = "https://" + s.replace(/^\/+/, "");
  return s;
}
export function listingUrlOk(platform, url) {
  let u; try { u = new URL(String(url)); } catch { return false; }
  return u.protocol === "https:" && !u.username && !u.password && !u.port && (LISTING_HOSTS[platform] || []).includes(u.hostname.toLowerCase());
}

// the item's overall status from its platforms (after a post or a take-down)
export function statusFromPlatforms(it) {
  if (it.status === "sold" || it.status === "archived") return it.status;
  if (PLATFORMS.some((p) => it.platforms[p].state === "live")) return "listed";
  return readyCheck(it).ok ? "ready" : "draft";
}

// totals for the header: items, listed value, sold money, net, and profit over what you paid
export function totals(items, now = Date.now()) {
  const t = { all: 0, draft: 0, ready: 0, listed: 0, sold: 0, archived: 0, listedValue: 0, soldGross: 0, soldNet: 0, profit: 0, month: 0, needs: 0 };
  const monthStart = new Date(now); monthStart.setDate(1); monthStart.setHours(0, 0, 0, 0);
  for (const it of items) {
    t.all++; t[it.status] = (t[it.status] || 0) + 1;
    if (it.status === "listed") t.listedValue += Number(it.price) || 0;
    if (it.status === "sold" && it.sold) {
      t.soldGross += Number(it.sold.price) || 0; t.soldNet += Number(it.sold.net ?? it.sold.price) || 0;
      t.profit += (Number(it.sold.net ?? it.sold.price) || 0) - (Number(it.cost) || 0);
      if (Date.parse(it.sold.at) >= monthStart.getTime()) t.month += Number(it.sold.net ?? it.sold.price) || 0;
    }
    if (PLATFORMS.some((p) => ["review", "needs", "error", "delist"].includes(it.platforms[p].state))) t.needs++;
  }
  for (const k of ["listedValue", "soldGross", "soldNet", "profit", "month"]) t[k] = money(t[k]);
  return t;
}

// search box and filters on the site
// search text, folded: no accents ("Garçons" = "Garcons"), no apostrophes ("Levi's" = "levis"), other marks are spaces
export const fold = (s) => String(s ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ø/g, "o").replace(/æ/g, "ae").replace(/ß/g, "ss")
  .replace(/['’‘`´]/g, "").replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();
export function matches(it, q, filter = "all") {
  if (filter !== "all" && it.status !== filter && !(filter === "needs" && PLATFORMS.some((p) => ["review", "needs", "error", "delist"].includes(it.platforms[p].state) || it.platforms[p].priceDue != null))) return false;
  if (!q) return true;
  const rest = [it.title, it.brand, it.color, it.category, CATEGORY_LABEL[it.category], it.subcategory, it.material, it.origin, it.era, it.description, ...(it.tags || [])];
  const hay = " " + fold([it.serial, it.size, ...rest].join(" ")) + " ", size = " " + fold(it.size) + " ", words = " " + fold([it.size, ...rest].join(" ")) + " ";
  // every word must be found; a word joined in the item ("levis") also matches the same letters with a space ("levi s").
  // Short ones are told apart, or "L" would find every serial number ("CL-…"): a number is a size or a year, found
  // where no other digit touches it ("32" in "32x34", "W32 L34", not in "132"); one letter is a size ("L", "M"); two
  // letters are a size ("XL") or the start of a word ("le" on the way to "Levi's").
  const short = (w) => /^\d+$/.test(w) ? new RegExp(`(^|\\D)${w}(\\D|$)`).test(words)
    : w.length === 1 ? (alone ? size : words).includes(" " + w + " ") : size.includes(" " + w + " ") || hay.includes(" " + w);
  const fq = fold(q), alone = !fq.includes(" "); // a letter by itself is a size; inside a longer search ("t-shirt", "h&m", "j.crew") it is a word
  if (fq.length > 2 && (fold(it.serial).includes(fq) || words.includes(" " + fq + " "))) return true; // a serial number, whole or in part; or the exact words
  return fq.split(" ").filter(Boolean).every((w) => (w.length <= 2 ? short(w) : hay.includes(w)) || (w.length > 3 && hay.replace(/ /g, "").includes(w)));
}

// ------------------------------------------------------------------ sale e-mails
// Which platform a sale e-mail came from, and the words that identify the item. Matching against the closet happens in
// matchSale. Platforms reword their mail now and then, so this looks for the sender's domain and a sold-like subject.
const SALE_SUBJECT = /\b(sold|you made a sale|item has sold|order (confirmed|placed)|new order|someone bought|congrat)/i;
export function parseSaleMail({ from = "", subject = "", text = "" }) {
  const f = String(from).toLowerCase();
  // the address's domain must END in the platform's own domain: "x@depop.com.evil.io" is not Depop
  const dom = (/<([^<>\s]+)>\s*$/.exec(f) || [null, f.trim()])[1].split("@").pop();
  const own = (d) => dom === d || dom.endsWith("." + d);
  const where = own("depop.com") ? "depop" : own("grailed.com") ? "grailed" : ["vinted.com", "vinted.co.uk", "vinted.fr", "vinted.de"].some(own) ? "vinted" : null;
  if (!where || !SALE_SUBJECT.test(subject)) return null;
  const body = String(text).slice(0, 20000);
  const serial = (body.match(/\b[A-Z]{1,4}-\d{2}-\d{4,}\b/) || [])[0] || null;
  const urls = [...body.matchAll(/https:\/\/[^\s"'<>)]+/g)].map((m) => m[0]);
  const price = (() => { const m = body.match(/(?:total|price|sold for|amount)[^$£€\d]{0,20}[$£€]\s?(\d{1,5}(?:\.\d{2})?)/i) || body.match(/[$£€]\s?(\d{1,5}(?:\.\d{2})?)/); return m ? Number(m[1]) : null; })();
  return { where, serial, urls, price, subject: String(subject).slice(0, 200), text: body };
}
// Did the receiving mail server confirm the sender? Its Authentication-Results header (Gmail, Outlook and iCloud add
// one) must show DKIM passing for the marketplace's domain, or DMARC passing for it. A forged "sold" e-mail fails this
// and waits for you instead of marking anything sold.
export const SALE_DOMAINS = { depop: ["depop.com"], grailed: ["grailed.com"], vinted: ["vinted.com", "vinted.co.uk", "vinted.fr", "vinted.de", "vinted.net"] };
export function senderVerified(authResults, where) {
  const doms = SALE_DOMAINS[where] || [];
  const own = (d) => { d = String(d || "").toLowerCase().replace(/^@/, "").replace(/[;>\s].*$/, ""); return doms.some((x) => d === x || d.endsWith("." + x)); };
  const text = (Array.isArray(authResults) ? authResults : [authResults]).map((x) => String(x?.value ?? x ?? "")).join(";");
  for (const part of text.split(/;\s*/)) {
    const dkim = /\bdkim=pass\b/i.test(part) && /header\.(?:d|i)=@?([^\s;]+)/i.exec(part);
    if (dkim && own(dkim[1])) return true;
    const dmarc = /\bdmarc=pass\b/i.test(part) && /header\.from=([^\s;]+)/i.exec(part);
    if (dmarc && own(dmarc[1])) return true;
  }
  return false;
}

// the closet item a parsed sale e-mail is about: by serial, then by listing link or id, then by title words (only when
// exactly one listed item on that platform fits well). Returns { item, how } or { item: null, candidates }.
export function matchSale(items, sale) {
  const open = items.filter((it) => it.status !== "sold" && it.status !== "archived");
  if (sale.serial) { const it = open.find((x) => x.serial === sale.serial); if (it) return { item: it, how: "serial" }; }
  for (const it of open) {
    const p = it.platforms[sale.where];
    if (!p) continue;
    if ((p.url && sale.urls.some((u) => sameListing(u, p.url))) || (p.ref && sale.text.includes(p.ref))) return { item: it, how: "link" };
  }
  const words = (s) => new Set(String(s).toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((w) => w.length > 2));
  const mail = words(sale.subject + " " + sale.text.slice(0, 3000));
  const scored = open.filter((it) => ["live", "review"].includes(it.platforms[sale.where]?.state)).map((it) => {
    const w = words(`${it.title} ${it.brand}`); let hit = 0; for (const x of w) if (mail.has(x)) hit++;
    return { it, score: w.size ? hit / w.size : 0 };
  }).sort((a, b) => b.score - a.score);
  if (scored[0] && scored[0].score >= 0.6 && (!scored[1] || scored[1].score < scored[0].score - 0.2)) return { item: scored[0].it, how: "title" };
  return { item: null, candidates: scored.slice(0, 3).filter((s) => s.score > 0).map((s) => s.it.id) };
}
function sameListing(a, b) {
  try { const x = new URL(a), y = new URL(b); return x.hostname.replace(/^www\./, "") === y.hostname.replace(/^www\./, "") && x.pathname.replace(/\/$/, "") === y.pathname.replace(/\/$/, ""); }
  catch { return false; }
}

// ------------------------------------------------------------------ the AI fill's shape (OpenAI's JSON schema and Claude's fill_listing tool)
export const FILL_SCHEMA = {
  type: "object", additionalProperties: false,
  required: ["title", "description", "brand", "category", "subcategory", "gender", "size", "color", "material", "origin", "condition", "era",
    "tags", "measurements", "priceLow", "priceMid", "priceHigh", "priceConfidence", "priceReasoning", "comps", "notes"],
  properties: {
    title: { type: "string", description: "Listing title, max 60 characters: brand, item, key detail, size. No emojis, no all caps." },
    description: { type: "string", description: "2-5 short sentences a reseller would write: what it is, fit, notable details, flaws if visible. No hashtags, no measurements (they go in measurements)." },
    brand: { type: "string", description: "Brand exactly as on the label, or empty if unbranded or unreadable." },
    category: { type: "string", enum: CATEGORIES },
    subcategory: { type: "string", description: "e.g. T-shirt, Hoodie, Denim jacket, Cargo pants, Sneakers." },
    gender: { type: "string", enum: GENDERS },
    size: { type: "string", description: "Size as on the tag (e.g. M, 32x30, US 10). Empty if no tag is visible." },
    color: { type: "string" },
    material: { type: "string", description: "From the care tag if visible (e.g. 100% cotton), else a careful guess marked '(likely)', or empty." },
    origin: { type: "string", description: "Country of manufacture from the 'Made in' tag. Empty if no tag shows it; never guess from the brand." },
    condition: { type: "string", enum: CONDITIONS },
    era: { type: "string", description: "e.g. 'Y2K', '90s', 'Modern'. Empty if unclear." },
    tags: { type: "array", items: { type: "string" }, description: "Up to 5 lowercase search words buyers use (style, aesthetic, item type)." },
    measurements: { type: "string", description: "Only if a tape measure or size chart is visible; else empty." },
    priceLow: { type: "number" }, priceMid: { type: "number", description: "Suggested list price in USD." }, priceHigh: { type: "number" },
    priceConfidence: { type: "string", enum: ["low", "medium", "high"] },
    priceReasoning: { type: "string", description: "One or two sentences: what the comparable sales showed." },
    comps: {
      type: "array", description: "Up to 6 comparable listings you found, sold ones first.",
      items: { type: "object", additionalProperties: false, required: ["title", "price", "platform", "sold", "url"],
        properties: { title: { type: "string" }, price: { type: "number" }, platform: { type: "string" }, sold: { type: "boolean" }, url: { type: "string" } } },
    },
    notes: { type: "string", description: "What you were unsure of and what photo would settle it (e.g. 'size tag not visible')." },
  },
};

// ------------------------------------------------------------------ listings already up on your accounts (Import)
// A listing read from your own shop on Depop, Grailed or Vinted (server/shopread.js) becomes an item here, or is
// linked to the item it already is (the same piece posted on another marketplace). Pure: tests cover it.
const CAT_WORDS = [
  ["footwear", /\b(sneakers?|trainers?|shoes?|boots?|loafers?|sandals?|slides|heels|mules|clogs)\b/i],
  ["bags", /\b(bags?|backpacks?|tote|purse|handbag|duffle|crossbody|messenger|wallet)\b/i],
  ["outerwear", /\b(jackets?|coats?|parkas?|puffers?|anoraks?|windbreakers?|bombers?|blazers?|vests?|gilets?|fleece|trench|varsity)\b/i],
  ["knitwear", /\b(sweaters?|jumpers?|cardigans?|knit|knitted|pullovers?|turtlenecks?)\b/i],
  ["dresses", /\b(dress(?! (shirt|pants|trousers|shoes))|dresses|skirts?|gown)\b/i],
  ["activewear", /\b(leggings|sports bra|track ?suit|tracksuit|jersey|gym|running|athletic)\b/i],
  ["bottoms", /\b(jeans|denim pants|pants|trousers|shorts|joggers|sweatpants|cargos?|chinos|slacks)\b/i],
  ["accessories", /\b(hats?|caps?|beanies?|belts?|scarf|scarves|sunglasses|necklace|ring|bracelet|watch|gloves|socks|ties?|jewel(le)?ry)\b/i],
  ["tops", /\b(t-?shirts?|tees?|shirts?|tops?|hoodies?|hoody|sweatshirts?|crewnecks?|polos?|tanks?|blouses?|flannels?|long ?sleeves?|button[- ]?(up|down)s?)\b/i],
  // shoe model names last: a "Jordan 1 hoodie" is a hoodie
  ["footwear", /\b(jordan \d+|dunks?|yeezy|air max|air force)\b/i],
];
export function guessCategory(...texts) {
  const t = texts.filter(Boolean).join(" ");
  // the title decides first (a "jacket" listing that mentions shoes in its description is a jacket)
  for (const src of [texts[0] || "", t]) for (const [c, re] of CAT_WORDS) if (re.test(src)) return c;
  return "other";
}
export function guessCondition(s) {
  const t = String(s || "").toLowerCase().replace(/^https?:\/\/schema\.org\//, "");
  if (/new ?with ?tags|nwt|brand new with|newcondition.*tag/.test(t)) return "new_with_tags";
  if (/new ?without ?tags|nwot|^new$|newcondition|brand new|deadstock|\bds\b/.test(t)) return "new_without_tags";
  if (/like ?new|excellent|very good|gently used|mint/.test(t)) return "like_new";
  if (/fair|worn|used ?-? ?fair|damaged|flaws?|satisfactory/.test(t)) return "fair";
  return "good";
}
const words = (s) => new Set(String(s || "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter((w) => w.length > 1 && !/^(the|and|with|for|size|sz|mens?|womens?|vintage|new)$/.test(w)));
// how sure it is that a listing is this item (0 to 1). Its serial in the listing ("Ref CL-26-0007") is sure. Otherwise
// the title words must mostly be the same ones (shared words over all words, so a short title isn't "in" every longer
// one), and another brand or another size is never the same piece; a missing brand, size or price counts a little
// against it. A wrong link is worse than a second item: a price change or a take-down would go to the wrong listing.
export function listingMatch(item, L) {
  const ref = String(item.serial || "").trim();
  if (ref && new RegExp(`(^|[^A-Za-z0-9-])${ref.replace(/[-]/g, "\\-")}($|[^A-Za-z0-9-])`, "i").test(`${L.title || ""} ${L.description || ""}`)) return 1;
  const a = words(item.title), b = words(L.title);
  if (!a.size || !b.size) return 0;
  let common = 0; for (const w of a) if (b.has(w)) common++;
  let s = common / (a.size + b.size - common) * 0.7;
  const brand = (x) => String(x || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  if (item.brand && L.brand) { if (brand(item.brand) !== brand(L.brand)) return 0; s += 0.15; }
  else s -= 0.05;
  // another size is another piece ("L", "Large" and "Men's L" are the same size)
  const sz = (x) => String(x || "").toLowerCase().replace(/\b(mens?|womens?|men's|women's|us|uk|eu|size|sz)\b/g, "").replace(/x-?large/g, "xl").replace(/large/g, "l").replace(/medium/g, "m").replace(/x-?small/g, "xs").replace(/small/g, "s").replace(/[^a-z0-9.]/g, "");
  if (sz(item.size) && sz(L.size)) { if (sz(item.size) !== sz(L.size)) return 0; s += 0.1; }
  else s -= 0.05;
  const p1 = Number(item.price), p2 = Number(L.price);
  if (p1 > 0 && p2 > 0) s += Math.abs(p1 - p2) / Math.max(p1, p2) <= 0.25 ? 0.05 : -0.15;
  return Math.max(0, Math.min(1, s));
}
export const MATCH_SURE = 0.72;
// the item a found listing becomes: its words, its price, live on that marketplace (photos are added after)
export function fromListing(platform, L, { id, serial, at = new Date().toISOString() }) {
  const it = blankItem({ id, serial, at });
  for (const k of ["title", "description", "brand", "size", "color", "material"]) if (L[k]) it[k] = text(k, String(L[k])).trim();
  it.category = CATEGORIES.includes(L.category) ? L.category : guessCategory(L.title, L.description);
  it.condition = CONDITIONS.includes(L.condition) ? L.condition : guessCondition(L.condition);
  if (GENDERS.includes(L.gender)) it.gender = L.gender;
  const p = num(L.price);
  if (p) { it.price = p; it.prices = [{ at, price: p }]; }
  it.platforms[platform] = { ...it.platforms[platform], state: "live", url: String(L.url || ""), ref: String(L.ref || ""), at, liveAt: at, msg: "", price: p ?? null };
  it.status = "listed"; it.listedAt = at;
  it.source = { platform, url: String(L.url || ""), at };
  it.log = [{ at, what: `Brought in from your ${PLATFORM[platform].name} shop` }];
  // already written (it's a live listing): the AI isn't asked to fill it in again
  it.ai = { state: "done", at, msg: "", notes: "", by: PLATFORM[platform].name };
  return it;
}
