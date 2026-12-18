// Reading your own listings off a marketplace page (Import). Two halves:
//   pageData()          runs inside the listing page (page.evaluate): gathers what the page says about itself, the
//                       structured data marketplaces publish for search engines (schema.org Product in JSON-LD),
//                       its Open Graph tags, and the app's own data blob (Next.js __NEXT_DATA__ and the like)
//   pickListing(data)   pure: turns that into one listing { title, description, price, currency, brand, size,
//                       condition, color, photos[], sold, likes, views }, best source first
// Not checked against the live sites from here (they need a signed-in account): a field it can't find stays empty and
// the item says so; nothing is guessed.

// ---- inside the page
export function pageData() {
  const jsonld = [];
  for (const s of document.querySelectorAll('script[type="application/ld+json"]')) {
    try { const j = JSON.parse(s.textContent); (Array.isArray(j) ? j : j["@graph"] || [j]).forEach((x) => jsonld.push(x)); } catch {}
  }
  const meta = {};
  for (const m of document.querySelectorAll("meta[property],meta[name],meta[itemprop]")) {
    const k = (m.getAttribute("property") || m.getAttribute("name") || m.getAttribute("itemprop") || "").toLowerCase();
    const v = m.getAttribute("content"); if (k && v) (meta[k] ||= []).push(v);
  }
  let next = null;
  for (const id of ["__NEXT_DATA__", "__NUXT_DATA__", "__APOLLO_STATE__"]) {
    const s = document.getElementById(id); if (s) { try { next = JSON.parse(s.textContent); break; } catch {} }
  }
  // big pictures on the page itself (the gallery), in order, for a page without structured photos
  const imgs = [...document.querySelectorAll("main img, [data-testid*=photo i] img, [class*=gallery i] img, [class*=carousel i] img")]
    .map((i) => i.currentSrc || i.src).filter((u) => /^https:/.test(u) && !/avatar|profile|logo|icon|badge|sprite/i.test(u));
  // Next.js "flight" data (Vinted's pages keep the item's size, photos and favourites there)
  let flight = ""; try { flight = (self.__next_f || []).map((x) => (typeof x?.[1] === "string" ? x[1] : "")).join("").slice(0, 400000); } catch {}
  const text = (document.querySelector("main")?.innerText || document.body?.innerText || "").slice(0, 20000);
  return { url: location.href, title: document.title, jsonld, meta, next, flight, imgs: [...new Set(imgs)].slice(0, 24), text };
}

// ---- pure
const first = (...v) => v.find((x) => x != null && String(x).trim() !== "");
const asArr = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);
const imgUrl = (v) => (typeof v === "string" ? v : v?.url || v?.contentUrl || v?.src || v?.full_size_url || v?.url_full || null);
// "$1,250.00", "45", "45,00 €", "1.250,50 €", "1.250 €" → 1250, 45, 45, 1250.5, 1250 (a comma before the last two digits is a decimal comma)
const money = (v) => {
  let t = String(v ?? "").replace(/[^0-9.,]/g, "");
  if (/,\d{1,2}$/.test(t)) t = t.replace(/\./g, "").replace(",", ".");
  else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, ""); // "1.250 €": a dot between thousands
  else t = t.replace(/,/g, "");
  const n = Number(t); return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
};
const isType = (o, t) => asArr(o?.["@type"]).some((x) => String(x).toLowerCase() === t);

// walk a data blob for the object that is the listing: it has a price and a title (or description), and pictures
function findInBlob(root, url) {
  if (!root || typeof root !== "object") return null;
  const want = String(url || "").match(/\/(?:products|listings|items)\/(\d+|[^/?#]+)/)?.[1];
  let best = null, bestScore = 0, seen = 0;
  const walk = (o, depth) => {
    if (!o || typeof o !== "object" || depth > 12 || ++seen > 40000) return;
    if (Array.isArray(o)) { for (const x of o) walk(x, depth + 1); return; }
    const keys = Object.keys(o);
    const has = (re) => keys.some((k) => re.test(k));
    let s = 0;
    if (has(/^(price|price_amount|priceAmount|price_numeric|priceNumeric|pricing)$/i)) s += 2;
    if (has(/^(title|name)$/i)) s += 1;
    if (has(/^description$/i)) s += 2;
    if (has(/^(photos|pictures|images|photo_urls|pictureUrls)$/i)) s += 2;
    if (has(/^(size|size_title|sizes|sizeTitle)$/i)) s += 1;
    if (want && (String(o.id) === want || String(o.slug) === want)) s += 3;
    if (s > bestScore) { best = o; bestScore = s; }
    for (const k of keys) walk(o[k], depth + 1);
  };
  walk(root, 0);
  return bestScore >= 5 ? best : null;
}
function blobListing(o) {
  if (!o) return {};
  const price = o.price && typeof o.price === "object" ? first(o.price.amount, o.price.price_amount, o.price.value, o.price.priceAmount) : first(o.price, o.price_amount, o.priceAmount, o.price_numeric, o.priceNumeric, o.pricing?.price);
  const photos = asArr(first(o.photos, o.pictures, o.images, o.photo_urls, o.pictureUrls)).map((p) => imgUrl(p) || imgUrl(p?.thumbnails?.find?.((t) => /full|big|large|original/i.test(t.type || "")))).filter(Boolean);
  const name = (v) => (typeof v === "string" ? v : v?.name || v?.title || null);
  return {
    title: first(o.title, o.name), description: first(o.description),
    price: money(price), currency: first(o.currency, o.price?.currency_code, o.price?.currency, o.currency_code),
    brand: name(first(o.brand, o.brand_title, o.designer, asArr(o.designers)[0], o.brandName)),
    size: name(first(o.size_title, o.size, o.sizeTitle, asArr(o.sizes)[0])),
    condition: name(first(o.status, o.condition, o.item_condition, o.conditionTitle)),
    color: name(first(o.color, o.colour, o.color1, asArr(o.colors)[0], asArr(o.colours)[0])),
    sold: o.sold === true || o.is_sold === true || o.status === "sold" || o.isSold === true || null,
    likes: Number.isInteger(o.favourite_count) ? o.favourite_count : Number.isInteger(o.likes_count) ? o.likes_count : Number.isInteger(o.likeCount) ? o.likeCount : null,
    views: Number.isInteger(o.view_count) ? o.view_count : Number.isInteger(o.views) ? o.views : null,
    photos,
  };
}

// the listing's part of Next.js flight data: its first "photos" list, its size and favourites (the page's own item
// comes first; similar items follow later in the same data)
function flightListing(f) {
  if (!f) return {};
  const unq = (v) => { try { return JSON.parse('"' + v + '"'); } catch { return v; } };
  const out = {};
  const size = f.match(/"code":"size"[^{}]{0,200}?"value":"((?:[^"\\]|\\.){1,60})"/); if (size) out.size = unq(size[1]);
  const cond = f.match(/"code":"status"[^{}]{0,200}?"value":"((?:[^"\\]|\\.){1,60})"/); if (cond) out.condition = unq(cond[1]);
  const fav = f.match(/"favourite_count":(\d+)/); if (fav) out.likes = Number(fav[1]);
  const views = f.match(/"view_count":(\d+)/); if (views) out.views = Number(views[1]);
  if (/"is_closed":true/.test(f.slice(0, 20000))) out.sold = true;
  const at = f.indexOf('"photos":[');
  if (at >= 0) {
    let depth = 0, end = at + 9;
    for (; end < f.length && end < at + 60000; end++) { if (f[end] === "[") depth++; else if (f[end] === "]" && --depth === 0) break; }
    const seg = f.slice(at, end);
    out.photos = [...new Set([...seg.matchAll(/"full_size_url":"(https:[^"]+)"/g)].map((m) => unq(m[1])))];
    if (!out.photos.length) out.photos = [...new Set([...seg.matchAll(/"url":"(https:[^"]+)"/g)].map((m) => unq(m[1])))];
  }
  return out;
}
export function pickListing(d, { readCounts, readPage } = {}) {
  const prod = (d.jsonld || []).find((x) => isType(x, "product")) || null;
  const offer = asArr(prod?.offers)[0] || null;
  const m = (k) => d.meta?.[k]?.[0];
  const blob = blobListing(findInBlob(d.next, d.url)), fl = flightListing(d.flight);
  const ld = prod ? {
    title: prod.name, description: prod.description,
    price: money(first(offer?.price, offer?.lowPrice, offer?.priceSpecification?.price)), currency: first(offer?.priceCurrency),
    brand: typeof prod.brand === "string" ? prod.brand : prod.brand?.name,
    size: typeof prod.size === "string" ? prod.size : prod.size?.name,
    condition: first(offer?.itemCondition, prod.itemCondition), color: prod.color,
    sold: /soldout|outofstock|discontinued/i.test(String(offer?.availability || "")) || null,
    photos: asArr(prod.image).map(imgUrl).filter(Boolean),
  } : {};
  const og = {
    title: first(m("og:title"), m("twitter:title")), description: first(m("og:description"), m("description")),
    price: money(first(m("product:price:amount"), m("og:price:amount"))), currency: first(m("product:price:currency"), m("og:price:currency")),
    brand: m("product:brand"), condition: m("product:condition"), color: m("product:color"),
    sold: /out ?of ?stock|sold/i.test(String(m("product:availability") || m("og:availability") || "")) || null,
    photos: d.meta?.["og:image"] || [],
  };
  const counts = readCounts ? readCounts(d.text) : {};
  const says = readPage ? readPage(d.text) : null;
  const pick = (k) => first(ld[k], blob[k], fl[k], og[k]);
  // the fullest photo list wins (Vinted's structured data has one picture, its page data all of them); the page's
  // own pictures only when nothing else lists any
  const lists = [ld.photos, blob.photos, fl.photos, og.photos].filter((a) => a?.length).sort((a, b) => b.length - a.length);
  const photos = [...new Set(lists[0] || d.imgs || [])].filter((u) => /^https:\/\//.test(u)).slice(0, 12);
  // a title ending in " | Depop" or "- Grailed" is the page's, not the listing's
  const clean = (t) => String(t || "").replace(/\s*[|·–-]\s*(depop|grailed|vinted)[^|]*$/i, "").trim();
  return {
    url: d.url, title: clean(pick("title")) || null, description: pick("description") || null,
    price: pick("price"), currency: pick("currency") || null, brand: pick("brand") || null, size: pick("size") || null,
    condition: pick("condition") || null, color: pick("color") || null,
    // the page's words count only when it has no structured data (other pieces on the page say "Sold" too)
    sold: !!(ld.sold || blob.sold || fl.sold || og.sold || (!prod && !blob.title && says === "sold")), gone: says === "gone",
    likes: blob.likes ?? fl.likes ?? counts.likes ?? null, views: blob.views ?? fl.views ?? counts.views ?? null, photos,
  };
}
