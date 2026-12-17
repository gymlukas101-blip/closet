// 👕 Closet site. Talks to server/closet.js; shared rules in web/logic.js.
// Live: one EventSource (/api/closet/events) pushes the whole closet on every change; the page patches what changed.
import { PLATFORMS, PLATFORM, PSTATE_LABEL, STATUS_LABEL, CATEGORIES, CATEGORY_LABEL, CONDITIONS, CONDITION_LABEL, GENDERS, GENDER_LABEL, CONFIDENCE_LABEL, FEES,
  LIMITS, netOf, readyCheck, listingFor, orderedPhotos, matches, parseMoney, roundPrice } from "./logic.js";
import { LOGOS, DOMAINS, brandKey } from "./brands.js";

const $ = (s, r = document) => r.querySelector(s);
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
// a phone or tablet (a finger): "Tap" and the camera; else a computer: "Click" and the file picker only
const touch = matchMedia("(pointer: coarse)").matches;
const tapWord = touch ? "Tap" : "Click";
function h(tag, attrs, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else if (k === "class") n.className = v;
    else if (k === "style" && typeof v === "object") Object.assign(n.style, v);
    else if (k === "html") n.innerHTML = v;
    else n.setAttribute(k, v === true ? "" : v);
  }
  for (const k of kids.flat(9)) if (k != null && k !== false) n.append(k instanceof Node ? k : document.createTextNode(String(k)));
  return n;
}
// ------------------------------------------------------------------ logos (web/brands.js, server/logos.js)
const SVGNS = "http://www.w3.org/2000/svg";
const darkHex = (hex) => { const n = parseInt(hex, 16); return ((n >> 16) * 299 + ((n >> 8) & 255) * 587 + (n & 255) * 114) / 1000 < 60; };
// a brand's real logo, or null (then the name alone is shown). Near-black logos follow the text colour (dark mode).
function brandMark(name, cls = "bmark", color = null) {
  const k = brandKey(name), L = LOGOS[k] || (k === "hm" ? LOGOS.handm : null);
  if (L) {
    const svg = document.createElementNS(SVGNS, "svg"), path = document.createElementNS(SVGNS, "path");
    const [, , w, hh] = L.box.split(" ").map(Number);
    svg.setAttribute("viewBox", L.box); svg.setAttribute("class", cls + (L.word ? " word" : "")); svg.style.aspectRatio = `${w} / ${hh}`;
    if (L.word) { svg.setAttribute("role", "img"); svg.setAttribute("aria-label", L.title); } else svg.setAttribute("aria-hidden", "true");
    path.setAttribute("d", L.path); path.setAttribute("fill", color || (darkHex(L.hex) ? "currentColor" : "#" + L.hex));
    svg.append(path); return svg;
  }
  if (!DOMAINS[k]) return null;
  return h("img", { class: cls + " img", src: `/api/logo/${k}`, alt: "", loading: "lazy", decoding: "async", onerror: (e) => e.target.remove() });
}
// the brand on a card: its logo and name, or its wordmark alone (the name in the brand's own lettering)
function brandRow(it) {
  const m = it.brand ? brandMark(it.brand) : null;
  return h("small", { class: "brandrow", title: it.brand || "" }, m, m?.classList?.contains("word") ? null : it.brand || it.serial);
}
// a marketplace's logo tile; its first letter stays underneath until the logo loads (or if it can't)
function platMark(p, cls = "plogo") {
  const tile = h("span", { class: cls, style: `--c:${PLATFORM[p].color}`, title: PLATFORM[p].name }, h("span", { class: "pl-letter" }, PLATFORM[p].name[0]));
  const m = LOGOS[p] ? brandMark(p, "pl-mark", "#fff") : brandMark(p, "pl-img");
  if (m) { tile.append(m); if (m.tagName === "IMG") m.addEventListener("load", () => tile.classList.add("has-img")); else tile.classList.add("has-svg"); }
  return tile;
}

const usd = (n, d = 0) => n == null || !Number.isFinite(Number(n)) ? "—" : "$" + Number(n).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
const ago = (iso) => { if (!iso) return ""; const s = (Date.now() - Date.parse(iso)) / 1000; if (s < 60) return "just now"; if (s < 3600) return Math.round(s / 60) + " min ago"; if (s < 86400) return Math.round(s / 3600) + " h ago"; const d = new Date(iso); return d.toLocaleDateString(undefined, { month: "short", day: "numeric" }); };
const photoUrl = (p, kind = "auto") => { if (!p) return ""; const v = p.v ? `?v=${p.v}` : ""; if (kind === "raw" || (kind === "auto" && p.cut !== true)) return `/api/closet/photo/${p.id}.jpg`; return `/api/closet/photo/${p.id}-cut.png${v}`; };

async function api(method, url, body, type = "application/json") {
  const r = await fetch(url, { method, headers: body !== undefined ? { "content-type": type } : {}, body: body === undefined ? undefined : type === "application/json" ? JSON.stringify(body) : body });
  let j = {}; try { j = await r.json(); } catch {}
  if (!r.ok || j.ok === false) throw Object.assign(new Error(j.error || j.msg || `Something went wrong (${r.status}). Try again.`), { data: j, status: r.status });
  return j;
}

// ------------------------------------------------------------------ state
let S = { items: [], settings: {}, totals: {}, info: { platforms: {} }, unmatched: [] };
let connect = {}; // GET /api/settings: which keys are set
let phone = null; // GET /api/phone: the phone link (on this computer only)
const ui = { filter: "all", q: "", open: null, sheet: null, prevPlat: new Map(), firstPaint: true };
const live = { es: null };
function connectLive() {
  live.es?.close();
  const es = new EventSource("/api/closet/events");
  live.es = es;
  es.addEventListener("state", (e) => { const next = JSON.parse(e.data); announce(S, next); S = next; render(); });
  es.onerror = () => { /* the browser reconnects by itself (retry: 2000) */ };
}
async function loadConnect() {
  try { connect = await (await fetch("/api/settings")).json(); } catch { connect = {}; }
  try { phone = await (await fetch("/api/phone")).json(); } catch { phone = null; }
  if (ui.sheet === "settings") renderSettings();
}
const qrSvg = async (link) => { try { const r = await fetch("/api/qr?u=" + encodeURIComponent(link)); return r.ok ? await r.text() : ""; } catch { return ""; } };

// toasts for things that happened on their own (a listing went live, a sale e-mail came in)
function announce(prev, next) {
  if (!prev.items.length && ui.firstPaint) return;
  const old = new Map(prev.items.map((i) => [i.id, i]));
  for (const it of next.items) {
    const o = old.get(it.id); if (!o) continue;
    if (o.status !== "sold" && it.status === "sold") toast(`Sold on ${PLATFORM[it.sold?.where]?.name || "elsewhere"} · ${it.title || it.serial}`, "ok", "💸");
    for (const p of PLATFORMS) if (o.platforms[p].state !== "live" && it.platforms[p].state === "live") toast(`Live on ${PLATFORM[p].name}`, "ok", "✓");
    if (o.ai?.state === "working" && it.ai?.state === "done") toast(`Filled in by ${it.ai.by || "AI"}`, "ok", "✦");
  }
  // a marketplace sign-in window closed: say how it went (the server read the helper's answer)
  for (const p of PLATFORMS) {
    const a = prev.info?.platforms?.[p]?.signin, b = next.info?.platforms?.[p]?.signin;
    if (b && b.state !== "working" && (!a || a.at !== b.at || a.state === "working")) toast(b.msg, b.state === "signed-in" ? "ok" : "bad");
  }
  if (prev.info?.browser?.state === "installing" && next.info?.browser?.state === "ready") toast("The posting browser is ready", "ok", "✓");
  if (prev.info?.browser?.state === "installing" && next.info?.browser?.state === "failed") toast(next.info.browser.msg, "bad");
}

// ------------------------------------------------------------------ page
const FILTERS = [["all", "All"], ["draft", "Drafts"], ["ready", "Ready"], ["listed", "Listed"], ["sold", "Sold"], ["needs", "Needs attention"]];
function render() {
  renderStats(); renderFilters(); renderAlerts(); renderGrid();
  if (ui.sheet === "item") patchItem(); else if (ui.sheet === "settings") renderSettings(); else if (ui.sheet === "kit") renderKit();
  ui.firstPaint = false;
}
function renderStats() {
  const t = S.totals || {};
  const cells = [["Items", t.all ?? 0, `${t.listed ?? 0} listed`], ["Listed value", usd(t.listedValue), "at your prices"], ["Sold this month", usd(t.month), `after fees · ${t.sold ?? 0} sold in all`], ["Profit", usd(t.profit), "after fees and what you paid", t.profit > 0]];
  const box = $("#stats");
  box.hidden = !S.items.length; // an empty closet: four zeros say nothing, and the first-run card goes first
  if (box.children.length !== cells.length) box.replaceChildren(...cells.map(([k], i) => h("div", { class: "stat", style: `--i:${i}` }, h("small", null, k), h("b", null, ""), h("i", null, ""))));
  cells.forEach(([, v, sub, good], i) => {
    const c = box.children[i]; c.classList.toggle("good", !!good);
    countTo(c.querySelector("b"), v); c.querySelector("i").textContent = sub;
  });
}
function countTo(el, v) {
  const s = String(v), m = s.match(/^(\$?)([\d,]+)(.*)$/);
  if (!m || reduced || el.textContent === s) { el.textContent = s; return; }
  const from = Number(String(el.dataset.n || 0)), to = Number(m[2].replace(/,/g, "")), t0 = performance.now();
  el.dataset.n = to;
  const step = (t) => { const k = Math.min(1, (t - t0) / 900), e = 1 - Math.pow(1 - k, 4); el.textContent = m[1] + Math.round(from + (to - from) * e).toLocaleString("en-US") + m[3]; if (k < 1) requestAnimationFrame(step); };
  requestAnimationFrame(step);
}
function counts() {
  const c = { all: S.items.length }; for (const [f] of FILTERS.slice(1)) c[f] = S.items.filter((it) => matches(it, "", f)).length; return c;
}
function renderFilters() {
  const box = $("#filters"), c = counts();
  if (!box.querySelector(".seg-pill")) {
    box.replaceChildren(h("span", { class: "seg-pill", "aria-hidden": "true" }), ...FILTERS.map(([f, label]) => h("button", { class: "seg", role: "tab", "data-f": f, onclick: () => setFilter(f) }, label, h("span", { class: "n" }, ""))));
  }
  for (const b of box.querySelectorAll(".seg")) {
    const f = b.dataset.f; b.setAttribute("aria-selected", String(f === ui.filter));
    b.querySelector(".n").textContent = c[f] ? c[f] : "";
    b.hidden = f === "needs" && !c.needs && ui.filter !== "needs";
  }
  requestAnimationFrame(movePill);
}
function movePill() {
  const box = $("#filters"), on = box.querySelector('.seg[aria-selected="true"]'), pill = box.querySelector(".seg-pill");
  if (!on || !pill) return;
  pill.style.width = on.offsetWidth + "px"; pill.style.transform = `translateX(${on.offsetLeft - 2}px)`;
  // on a phone the tabs scroll sideways: keep the chosen one in view, and fade the edge that has more
  const l = on.offsetLeft, r = l + on.offsetWidth;
  if (l < box.scrollLeft + 8 || r > box.scrollLeft + box.clientWidth - 8) box.scrollTo({ left: Math.max(0, l - box.clientWidth / 2 + on.offsetWidth / 2), behavior: reduced || ui.firstPaint ? "auto" : "smooth" });
  fadeFilters();
}
function fadeFilters() {
  const box = $("#filters"), more = box.scrollWidth - box.clientWidth;
  box.classList.toggle("fade-r", more > 2 && box.scrollLeft < more - 2);
  box.classList.toggle("fade-l", more > 2 && box.scrollLeft > 2);
}
$("#filters").addEventListener("scroll", fadeFilters, { passive: true });
function setFilter(f) {
  if (f === ui.filter) return;
  ui.filter = f;
  const go = () => { renderFilters(); renderGrid(true); };
  document.startViewTransition && !reduced ? document.startViewTransition(go) : go();
}
function renderAlerts() {
  const box = $("#alerts"), out = [];
  const first = firstRun(); if (first) out.push(first);
  const needs = S.items.filter((it) => matches(it, "", "needs"));
  if (needs.length) out.push(h("div", { class: "alert" }, h("span", { class: "dot" }), h("p", null, `${needs.length} item${needs.length === 1 ? " needs" : "s need"} your attention`, h("small", null, "A listing to post, check or take down.")), h("button", { class: "small-btn", onclick: () => setFilter("needs") }, "Show")));
  for (const u of S.unmatched || []) {
    const name = PLATFORM[u.where]?.name || "a marketplace";
    // the likely items first (the Closet's guesses, then items listed on that marketplace), then the rest
    const open = S.items.filter((i) => i.status !== "sold");
    const rank = (i) => (u.candidates?.includes(i.id) ? 0 : i.platforms[u.where]?.state === "live" ? 1 : i.status === "listed" ? 2 : 3);
    open.sort((a, b) => rank(a) - rank(b) || (u.candidates || []).indexOf(a.id) - (u.candidates || []).indexOf(b.id));
    const guess = u.candidates?.[0];
    const pick = h("select", { "aria-label": "Which item sold" }, h("option", { value: "" }, "Pick the item that sold…"),
      ...open.map((i) => h("option", { value: i.id, selected: guess === i.id }, `${guess === i.id ? "Best guess: " : ""}${i.title || "Untitled"} · ${i.serial}`)));
    out.push(h("div", { class: "alert bad unmatched" }, h("span", { class: "dot" }), h("p", null, `${name} sale e-mail${u.price ? ` (${usd(u.price, 2)})` : ""}: ${u.unverified ? "check it first" : "which item sold?"}`,
      h("small", null, u.unverified ? `This might not really be from ${name}: check your ${name} app first, then pick the item. “${u.subject}”` : `The Closet couldn't tell which item sold. “${u.subject}”`)),
      h("div", { class: "alert-act" }, pick,
        h("button", { class: "small-btn fill", onclick: async () => { if (!pick.value) return toast("Pick the item that sold first", "bad"); await run(() => api("POST", `/api/closet/unmatched/${encodeURIComponent(u.id)}`, { itemId: pick.value })); } }, "Mark sold"),
        h("button", { class: "small-btn", onclick: () => run(() => api("POST", `/api/closet/unmatched/${encodeURIComponent(u.id)}`, { dismiss: true })) }, "Not a sale"))));
  }
  box.replaceChildren(...out);
}
// first open: what to do, in order. Shown until ChatGPT (or a key) is connected and the first item is in.
function firstRun() {
  const aiOk = !!S.info?.ai?.ready, has = S.items.length > 0;
  if (aiOk && has) return null;
  if (aiOk || has) { // one step left: a slim reminder
    if (has) return h("div", { class: "alert" }, h("span", { class: "dot" }), h("p", null, "Connect ChatGPT", h("small", null, "Then new items get their title, brand, description and price by themselves.")), h("button", { class: "small-btn fill", onclick: openSettings }, "Open Settings"));
    return null; // ChatGPT is in: the empty closet below says "Add item"
  }
  return h("div", { class: "start" }, h("b", null, "Get started"),
    h("ol", null,
      h("li", null, h("span", null, h("b", null, "Sign in with ChatGPT"), h("small", null, "So it can read the tags and write each listing. Once, in Settings.")), h("button", { class: "small-btn fill", onclick: openSettings }, "Open Settings")),
      h("li", null, h("span", null, h("b", null, "Add your first item"), h("small", null, touch ? "Tap Add item at the bottom and take or choose a photo." : "Click Add item at the bottom and choose photos of a piece.")), h("button", { class: "small-btn", onclick: () => addBtn.click() }, "Add item"))));
}

const cards = new Map(); // id → li
function renderGrid(reflow = false) {
  const grid = $("#grid"), list = S.items.filter((it) => matches(it, ui.q, ui.filter));
  const keep = new Set(list.map((i) => i.id));
  for (const [id, li] of cards) if (!keep.has(id)) { li.remove(); cards.delete(id); }
  list.forEach((it, i) => {
    let li = cards.get(it.id);
    const sig = JSON.stringify([it.title, it.brand, it.price, it.status, it.cover, it.photos.map((p) => [p.id, p.cut, p.v]), it.ai?.state, PLATFORMS.map((p) => it.platforms[p].state), it.sold?.price]);
    if (!li) { li = h("li", { class: "card", style: `--i:${reflow || ui.firstPaint ? i : 0}` }); cards.set(it.id, li); li._sig = ""; }
    if (li._sig !== sig) { li.replaceChildren(card(it)); li._sig = sig; }
    li.style.viewTransitionName = "c-" + it.id;
    if (grid.children[i] !== li) grid.insertBefore(li, grid.children[i] || null);
  });
  const empty = $("#empty");
  empty.hidden = list.length > 0;
  controls.hidden = !S.items.length; // nothing to filter or search yet
  if (!list.length) empty.replaceChildren(...(S.items.length ? [h("h2", null, "Nothing here"), h("p", null, ui.q ? `No match for “${ui.q}”${ui.filter !== "all" ? ` in ${FILTERS.find(([f]) => f === ui.filter)[1]}` : ""}.` : "No items in this view."),
      ui.filter !== "all" ? h("button", { class: "small-btn", onclick: () => setFilter("all") }, "Show all items") : null]
    : [h("span", { class: "big" }, "👕"), h("h2", null, "Your closet is empty"), h("p", null, `${tapWord} Add item and ${touch ? "take a photo" : "choose photos"} of a piece. The background, title, brand, origin and a price come in by themselves.`)]));
}
function card(it) {
  const cover = orderedPhotos(it)[0];
  const working = it.ai?.state === "working" || it.photos.some((p) => p.cut === "working");
  const badge = it.status === "sold" ? h("span", { class: "badge sold" }, "Sold") : working ? h("span", { class: "badge work" }, it.ai?.state === "working" ? "Filling in" : "Removing background")
    : it.status === "draft" ? h("span", { class: "badge" }, "Draft") : null;
  const btn = h("button", { "aria-label": `${it.title || "Untitled"}, ${it.serial}`, onclick: () => openItem(it.id) },
    h("div", { class: "ph" }, cover ? h("img", { src: photoUrl(cover), class: cover.cut === true ? "" : "raw", alt: "", loading: "lazy", decoding: "async" }) : h("span", { class: "ghost" }, "👕"), badge),
    h("div", { class: "meta" }, brandRow(it), h("b", null, it.title || "Untitled"),
      h("div", { class: "row" }, h("span", { class: "price" }, it.status === "sold" ? usd(it.sold?.price) : usd(it.price)),
        h("span", { class: "pdots" }, PLATFORMS.map((p) => { const s = it.platforms[p].state; const d = platMark(p, "pdot " + (s === "live" ? "on" : s === "sold" ? "sold" : ["review", "needs", "error", "delist"].includes(s) ? "warn" : "")); d.title = `${PLATFORM[p].name}: ${PSTATE_LABEL[s]}`; return d; })))));
  if (!reduced && matchMedia("(hover: hover)").matches) {
    btn.addEventListener("pointermove", (e) => { const r = btn.getBoundingClientRect(), ph = btn.querySelector(".ph"); ph.style.setProperty("--ry", ((e.clientX - r.left) / r.width - .5) * 7 + "deg"); ph.style.setProperty("--rx", (.5 - (e.clientY - r.top) / r.height) * 7 + "deg"); });
    btn.addEventListener("pointerleave", () => { const ph = btn.querySelector(".ph"); ph.style.setProperty("--rx", "0deg"); ph.style.setProperty("--ry", "0deg"); });
  }
  return btn;
}

// ------------------------------------------------------------------ adding
const addBtn = $("#add"), menu = $("#add-menu");
// a computer has no camera to take a photo with here: Add item opens the file picker straight away
if (!touch) { menu.querySelector("#cam")?.closest(".add-opt")?.remove(); addBtn.removeAttribute("aria-haspopup"); }
const closeMenu = () => { menu.hidden = true; addBtn.setAttribute("aria-expanded", "false"); };
addBtn.onclick = () => {
  if (!touch) { $("#lib").click(); return; }
  const open = menu.hidden; menu.hidden = !open; addBtn.setAttribute("aria-expanded", String(open));
  if (open) requestAnimationFrame(() => menu.querySelector(".add-opt")?.focus({ preventScroll: true }));
};
document.addEventListener("pointerdown", (e) => { if (!menu.hidden && !e.target.closest(".fab-wrap")) closeMenu(); });
menu.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeMenu(); addBtn.focus(); } });
for (const opt of menu.querySelectorAll(".add-opt")) opt.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); opt.querySelector("input").click(); } });
for (const inp of [$("#cam"), $("#lib")].filter(Boolean)) inp.addEventListener("change", () => { const f = [...inp.files]; inp.value = ""; closeMenu(); if (f.length) addItem(f); });

// a phone photo: drawn onto a canvas (the browser applies the EXIF rotation; HEIC becomes JPEG) at most 2048 px
async function shrink(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => bad(new Error("That file isn't a photo this browser can open.")); i.src = url; });
    const k = Math.min(1, 2048 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas"); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    return await new Promise((ok) => c.toBlob(ok, "image/jpeg", .88));
  } finally { URL.revokeObjectURL(url); }
}
async function upload(id, files) {
  for (const f of files) {
    try { await api("POST", `/api/closet/items/${id}/photos`, await shrink(f), "image/jpeg"); }
    catch (e) { toast(e.message, "bad"); }
  }
}
async function addItem(files) {
  try {
    const { item } = await api("POST", "/api/closet/items", {});
    // the live update can come after this answer: add the item now so its sheet has something to show
    if (!S.items.some((x) => x.id === item.id)) S = { ...S, items: [item, ...S.items] };
    openItem(item.id);
    await upload(item.id, files.slice(0, 12));
    // no AI connected: no fill and no error; the item says "Connect ChatGPT to fill this in" instead
    if (S.settings.autoFill !== false && S.info?.ai?.ready) await api("POST", `/api/closet/items/${item.id}/fill`, {}).catch((e) => toast(e.message, "bad"));
  } catch (e) { toast(e.message, "bad"); }
}
// drag photos onto the page (computer)
let dragN = 0;
addEventListener("dragenter", (e) => { if (e.dataTransfer?.types?.includes("Files")) { dragN++; $("#drop").firstElementChild.textContent = ui.sheet === "item" && ui.open ? "Drop photos to add them to this item" : "Drop photos to add a new item"; $("#drop").hidden = false; } });
addEventListener("dragleave", () => { if (--dragN <= 0) { dragN = 0; $("#drop").hidden = true; } });
addEventListener("dragover", (e) => e.preventDefault());
addEventListener("drop", (e) => { e.preventDefault(); dragN = 0; $("#drop").hidden = true; const f = [...(e.dataTransfer?.files || [])].filter((x) => x.type.startsWith("image/")); if (!f.length) return; if (ui.sheet === "item" && ui.open) upload(ui.open, f); else addItem(f); });

// ------------------------------------------------------------------ sheet
const sheet = $("#sheet"), scrim = $("#scrim"), body = $("#sheet-body");
let opener = null;
// Back (the phone's, or the browser's) closes a sheet instead of leaving the Closet: opening one adds a step to the
// history (history.state.closet: how many), a view inside it (the copy-and-paste screen, Mark as sold) adds one more
const depth = () => Number(history.state?.closet) || 0;
function go(hash, deeper = false) {
  if (location.hash === hash) return;
  if (!depth()) history.pushState({ closet: 1 }, "", hash);
  else if (deeper) history.pushState({ closet: depth() + 1 }, "", hash);
  else history.replaceState({ closet: depth() }, "", hash);
}
// a "Back" button inside the sheet: one history step back if it added one, else straight to the item
const backTo = (id) => (depth() > 1 ? history.back() : openItem(id));
function showSheet(kind) {
  if (sheet.hidden) { opener = document.activeElement; sheet.hidden = false; scrim.hidden = false; sheet.classList.remove("out"); scrim.classList.remove("out"); document.body.style.overflow = "hidden"; ui.closing = false; }
  if (ui.sheet !== kind) { body.scrollTop = 0; sheet.scrollTop = 0; } // a new view starts at its top (the scroller is shared)
  ui.sheet = kind;
  // the sheet itself takes the focus (no ring on Done every time); Tab goes on from its top
  setTimeout(() => { if (!sheet.contains(document.activeElement)) sheet.focus({ preventScroll: true }); }, 50);
}
function closeSheet(fromHistory = false) {
  if (sheet.hidden || (ui.closing && !fromHistory)) return;
  // it added history steps: go back over them; the Back event (route) closes it
  if (!fromHistory && depth()) { ui.closing = true; history.go(-depth()); setTimeout(() => { if (ui.closing && !sheet.hidden) { ui.closing = false; closeSheet(true); } }, 600); return; }
  ui.closing = true;
  if (!fromHistory && location.hash) history.replaceState(null, "", location.pathname + location.search);
  ui.sheet = null; ui.open = null; flushPhotoRemovals();
  const done = () => { sheet.hidden = true; scrim.hidden = true; body.replaceChildren(); document.body.style.overflow = ""; sheet.style.transform = ""; ui.closing = false; opener?.focus?.({ preventScroll: true }); };
  if (reduced) return done();
  sheet.classList.add("out"); scrim.classList.add("out");
  setTimeout(done, 340);
}
scrim.onclick = () => closeSheet();
addEventListener("keydown", (e) => {
  if (sheet.hidden) return;
  if (e.key === "Escape") { e.preventDefault(); if (body.querySelector(".ph-menu")) return closePhotoMenu(); closeSheet(); return; }
  // Tab stays inside the open sheet
  if (e.key === "Tab") {
    const f = [...sheet.querySelectorAll('button, [href], input, select, textarea, summary, [tabindex]:not([tabindex="-1"])')].filter((x) => !x.disabled && !x.hidden && x.offsetParent !== null);
    if (!f.length) return;
    const first = f[0], last = f.at(-1), a = document.activeElement;
    if (!sheet.contains(a) || a === sheet) { e.preventDefault(); (e.shiftKey ? last : first).focus(); }
    else if (e.shiftKey && a === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && a === last) { e.preventDefault(); first.focus(); }
  }
});
// pull the sheet down to close it (phones)
(() => {
  let y0 = null, dy = 0;
  sheet.addEventListener("pointerdown", (e) => { if (innerWidth >= 820 || !e.target.closest(".grabber, .sh-head") || e.target.closest("button")) return; y0 = e.clientY; dy = 0; sheet.classList.add("dragging"); sheet.setPointerCapture(e.pointerId); });
  sheet.addEventListener("pointermove", (e) => { if (y0 == null) return; dy = Math.max(0, e.clientY - y0); sheet.style.transform = `translateY(${dy}px)`; scrim.style.opacity = String(1 - Math.min(1, dy / 400)); });
  const end = () => { if (y0 == null) return; y0 = null; sheet.classList.remove("dragging"); scrim.style.opacity = ""; if (dy > 120) closeSheet(); else { sheet.style.transition = "transform .45s var(--spring)"; sheet.style.transform = ""; setTimeout(() => (sheet.style.transition = ""), 460); } };
  sheet.addEventListener("pointerup", end); sheet.addEventListener("pointercancel", end);
})();
const head = (title, left, right, sub = null) => h("div", { class: "sh-head" }, left || h("span", { style: "min-width:64px" }),
  h("h2", { id: "sheet-title" }, h("span", { class: "t" }, title), sub ? h("small", null, sub) : null), right || h("button", { class: "txt-btn b r", onclick: () => closeSheet() }, "Done"));

// ------------------------------------------------------------------ the item
const item = () => S.items.find((i) => i.id === ui.open);
function openItem(id) {
  if (ui.open !== id) ui.slide = 0;
  ui.open = id;
  go(`#item/${id}`);
  body.replaceChildren(); showSheet("item"); buildItem();
}
let built = null; // the item sheet's parts: { gallery, ai, fields, price, plats, log }
function buildItem() {
  const it = item(); if (!it) return closeSheet();
  const parts = {
    gallery: h("div"), thumbs: h("div", { class: "thumbs" }), serial: h("div"), ai: h("div"), fields: h("div"), price: h("div"), plats: h("div"), actions: h("div"), log: h("div"),
  };
  built = { id: it.id, parts, sig: {} };
  body.replaceChildren(
    head(it.title || "Untitled", h("button", { class: "txt-btn danger", onclick: () => removeItem(it.id) }, "Delete"), null, it.serial),
    h("div", { class: "detail" },
      h("div", { class: "detail-left" }, parts.gallery, parts.thumbs, parts.serial),
      h("div", null, parts.ai, parts.fields, parts.price, h("p", { class: "group-t" }, "Marketplaces"), parts.plats, parts.actions, h("p", { class: "group-t" }, "History"), parts.log)));
  buildFields(it, parts.fields);
  patchItem(true);
}
function changedPart(name, v) { const s = JSON.stringify(v); if (built.sig[name] === s) return false; built.sig[name] = s; return true; }
function patchItem(first = false) {
  const it = item();
  if (!it) { closeSheet(); return; }
  if (ui.sheet !== "item") return;
  if (!built || built.id !== it.id) return buildItem();
  const P = built.parts;
  if (changedPart("gallery", it.photos.map((p) => [p.id, p.cut, p.v]).concat(it.cover, it.title, it.ai?.state, S.info?.cutout?.local, S.info?.ai?.ready, removing.size))) renderGallery(it, P);
  if (changedPart("serial", [it.serial, it.title])) { renderSerial(it, P.serial); const t = body.querySelector("#sheet-title .t"); if (t) t.textContent = it.title || "Untitled"; }
  if (changedPart("ai", [it.ai, it.photos.length, S.info?.ai?.ready])) renderAI(it, P.ai);
  patchFields(it, first);
  if (changedPart("price", [it.price, it.estimate, it.cost, it.status, it.sold])) renderPrice(it, P.price);
  if (changedPart("plats", [it.platforms, it.status, S.info.platforms, S.info.windows, readyCheck(it).ok])) renderPlats(it, P.plats, P.actions);
  if (changedPart("log", it.log.length)) P.log.replaceChildren(h("ul", { class: "group log" }, it.log.slice(-8).reverse().map((l) => h("li", null, h("span", null, l.what), h("time", { datetime: l.at }, ago(l.at))))));
}

// photos the user just removed: hidden at once, deleted for good after a few seconds unless Undo is pressed
const removing = new Map(); // photo id → { itemId, timer }
function flushPhotoRemovals() { for (const [pid, r] of removing) { clearTimeout(r.timer); api("DELETE", `/api/closet/items/${r.itemId}/photos/${pid}`, undefined).catch(() => {}); } removing.clear(); }
const shownPhotos = (it) => orderedPhotos(it).filter((p) => !removing.has(p.id));
function renderGallery(it, P) {
  closePhotoMenu();
  const ph = shownPhotos(it);
  if ((ui.slide || 0) >= ph.length) ui.slide = Math.max(0, ph.length - 1);
  const slides = h("div", { class: "slides" }, ph.length ? ph.map((p) => {
    const raw = h("img", { class: "rawimg" + (p.cut === true ? " hidden" : ""), src: photoUrl(p, "raw"), alt: p.cut === true ? "" : it.title || "Item photo" });
    const s = h("div", { class: "slide" + (p.cut === "working" ? " cutting" : "") }, raw);
    if (p.cut === true) {
      const cut = h("img", { class: "cutimg hidden", src: photoUrl(p, "cut"), alt: it.title || "Item photo" });
      cut.onload = () => requestAnimationFrame(() => { if (!s.classList.contains("show-raw")) cut.classList.remove("hidden"); });
      s.append(cut);
    }
    return s;
  }) : h("div", { class: "slide" }, h("span", { class: "ghost", style: "position:absolute;inset:0;display:grid;place-items:center;font-size:60px;color:var(--label3)" }, "👕")));
  const dots = h("div", { class: "gal-dots" }, ph.length > 1 ? ph.map((_, i) => h("i", { class: i === (ui.slide || 0) ? "on" : "" })) : null);
  const tools = h("div", { class: "gal-tools" });
  const status = h("div", { class: "gal-status", "aria-live": "polite" });
  // the buttons over the photo belong to the photo on show: "Show original" / "Show without background", "Remove background again"
  const drawTools = () => {
    const p = ph[ui.slide || 0], s = slides.children[ui.slide || 0];
    const raw = s?.classList.contains("show-raw");
    tools.replaceChildren(...[
      p && p.cut === true ? h("button", { class: "chip-btn", "aria-pressed": String(!!raw), onclick: () => {
        const r = s.querySelector(".rawimg"), c = s.querySelector(".cutimg"); if (!c) return;
        s.classList.add("swap"); const on = s.classList.toggle("show-raw"); c.classList.toggle("hidden", on); r.classList.toggle("hidden", !on); drawTools();
      } }, raw ? "Show without background" : "Show original") : null,
      p && p.cut === false ? h("button", { class: "chip-btn", title: p.cutMsg || "", onclick: () => run(() => api("POST", `/api/closet/items/${it.id}/photos/${p.id}/cut`, {})) }, "Remove background again") : null].filter(Boolean));
  };
  drawTools();
  // what's happening, in words, over the photo (a phone shows only the photo at first)
  const cutting = ph.some((p) => p.cut === "working"), aiName_ = aiName(S.info?.ai?.provider), c = S.info?.cutout || {};
  const lines = [];
  if (cutting) lines.push(c.local === "installing" || (c.engine === "none" && c.local !== "failed") ? "Setting up background removal: one time only, 1–3 minutes…" : "Removing the background…");
  if (it.ai?.state === "working") lines.push(`${aiName_} is filling in the details: about a minute.`);
  else if (cutting && S.info?.ai?.ready && S.settings.autoFill !== false && it.ai?.state !== "done") lines.push(`Then ${aiName_} fills in the details: about a minute.`);
  if (lines.length) status.replaceChildren(h("span", { class: "spin" }), h("span", null, lines.join(" ")));
  else status.hidden = true;
  slides.addEventListener("scroll", () => { const i = Math.round(slides.scrollLeft / slides.clientWidth); if (i !== ui.slide) { ui.slide = i; [...dots.children].forEach((d, k) => d.classList.toggle("on", k === i)); [...P.thumbs.querySelectorAll(".thumb:not(.add)")].forEach((t, k) => t.classList.toggle("on", k === i)); drawTools(); } }, { passive: true });
  P.gallery.replaceChildren(h("div", { class: "gallery" }, slides, dots, tools, status));
  requestAnimationFrame(() => { slides.scrollLeft = (ui.slide || 0) * slides.clientWidth; });
  const addIn = h("input", { type: "file", accept: "image/*", multiple: true, hidden: true, onchange: (e) => { const f = [...e.target.files]; e.target.value = ""; upload(it.id, f); } });
  // a thumbnail: shows that photo and offers "Make cover / Move / Remove" (no hidden × that deletes at once)
  P.thumbs.replaceChildren(...ph.map((p, i) => h("button", { class: "thumb" + (i === (ui.slide || 0) ? " on" : ""), "aria-label": `Photo ${i + 1}${i === 0 ? " (cover)" : ""}: options`, "aria-haspopup": "menu",
      onclick: (e) => { ui.slide = i; slides.scrollTo({ left: i * slides.clientWidth, behavior: reduced ? "auto" : "smooth" }); photoMenu(it, p, i, ph, e.currentTarget); } },
    h("img", { src: photoUrl(p), alt: "" }), i === 0 && ph.length > 1 ? h("span", { class: "cover-tag" }, "Cover") : null)),
    ph.length < 12 ? h("button", { class: "thumb add", title: "Add photos (labels and tags help)", "aria-label": "Add photos", onclick: () => addIn.click() }, "+", addIn) : null);
}
function closePhotoMenu() { body.querySelector(".ph-menu")?.remove(); }
function photoMenu(it, p, i, ph, anchor) {
  closePhotoMenu();
  const saveOrder = (order) => run(() => api("PATCH", `/api/closet/items/${it.id}`, { photoOrder: [...order, ...it.photos.map((x) => x.id).filter((x) => !order.includes(x))], cover: order[0] }));
  const ids = ph.map((x) => x.id);
  const move = (to) => { const o = ids.slice(); o.splice(i, 1); o.splice(to, 0, p.id); ui.slide = to; closePhotoMenu(); saveOrder(o); };
  const item_ = (label, fn, cls = "") => h("button", { role: "menuitem", class: cls, onclick: fn }, label);
  const m = h("div", { class: "ph-menu", role: "menu" },
    i > 0 ? item_("Make cover photo", () => move(0)) : h("p", null, "This is the cover photo: buyers see it first."),
    i > 0 ? item_("Move left", () => move(i - 1)) : null,
    i < ph.length - 1 ? item_("Move right", () => move(i + 1)) : null,
    item_("Remove photo", () => {
      closePhotoMenu();
      const r = { itemId: it.id, timer: setTimeout(() => { removing.delete(p.id); api("DELETE", `/api/closet/items/${it.id}/photos/${p.id}`, undefined).catch((e) => toast(e.message, "bad")); }, 5000) };
      removing.set(p.id, r); built.sig.gallery = null; patchItem();
      toast("Photo removed", "ok", "✓", { label: "Undo", fn: () => { clearTimeout(r.timer); removing.delete(p.id); if (built) built.sig.gallery = null; patchItem(); } });
    }, "danger"),
    item_("Cancel", closePhotoMenu));
  anchor.closest(".thumbs").after(m);
  m.querySelector("button")?.focus({ preventScroll: true });
}
async function renderSerial(it, box) {
  // on the computer, localhost would mean "this phone" once printed: labels point at the computer's Wi-Fi address
  if (!phone && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) await loadConnect();
  const link = `${(phone?.base && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname) ? phone.base : location.origin)}/#item/${it.id}`;
  const svg = await qrSvg(link);
  box.replaceChildren(h("div", { class: "serial" }, h("div", { class: "qr", html: svg }), h("div", null, h("b", null, it.serial), h("small", null, "Serial number · scan to open")),
    h("button", { class: "txt-btn", onclick: () => printLabel(it, svg) }, "Print label")),
    h("p", { class: "hint" }, "Labels are 62 × 29 mm, for label printers (Brother QL, DYMO). The code opens this item on a phone linked to the Closet, as long as this computer keeps its Wi-Fi address."));
}
function printLabel(it, svg) {
  $("#print").replaceChildren(h("div", { class: "label" }, h("div", { class: "label-qr", html: svg }), h("div", { class: "label-t" }, h("b", null, it.serial), h("small", null, [it.brand, it.size].filter(Boolean).join(" · ")), h("small", { class: "label-title" }, it.title))));
  window.print();
}
const AI_STEPS = ["Reading the labels…", "Finding the brand and size…", "Looking up sold listings…", "Comparing prices…", "Writing the description…"];
let aiTimer = null;
function renderAI(it, box) {
  clearInterval(aiTimer);
  const a = it.ai || {};
  if (a.state === "working") {
    const small = h("small", null, AI_STEPS[0]); let k = 0;
    aiTimer = setInterval(() => { k = (k + 1) % AI_STEPS.length; small.style.opacity = "0"; setTimeout(() => { small.textContent = AI_STEPS[k]; small.style.opacity = "1"; }, 250); }, 2600);
    box.replaceChildren(h("div", { class: "ai" }, h("span", { class: "orb" }), h("p", null, `${aiName(S.info?.ai?.provider)} is filling this in (about a minute)`, small)));
  } else if (!S.info?.ai?.ready && it.photos.length) {
    // no AI connected: a calm note with the way to fix it, never a red error
    box.replaceChildren(h("div", { class: "ai done calm" }, h("p", null, "Connect ChatGPT to fill this in", h("small", null, "It reads the tags and writes the title, brand, description and a price. Or type them in yourself below.")), h("button", { class: "small-btn fill", onclick: openSettings }, "Open Settings")));
  } else if (a.state === "error") box.replaceChildren(h("div", { class: "ai err" }, h("p", null, "Couldn't fill this in", h("small", null, a.msg)), h("button", { class: "small-btn", onclick: () => fillNow(it.id) }, "Fill in again")));
  else if (a.state === "done") box.replaceChildren(h("div", { class: "ai done" }, h("span", { class: "orb", style: "background:linear-gradient(135deg,var(--purple),var(--blue))" }, "✦"), h("p", null, `Filled in by ${a.by || "AI"} ${ago(a.at)}`, a.notes ? h("small", null, a.notes) : null), h("button", { class: "small-btn", title: "Fill in again (what you typed yourself stays)", onclick: () => fillNow(it.id) }, "Fill in again")));
  else box.replaceChildren(it.photos.length ? h("div", { class: "ai done" }, h("p", null, `Fill in with ${aiName(S.info.ai.provider)}`, h("small", null, "Title, brand, origin, description and a researched price.")), h("button", { class: "small-btn fill", onclick: () => fillNow(it.id) }, "Fill in")) : h("div"));
}
const fillNow = (id) => run(() => api("POST", `/api/closet/items/${id}/fill`, {}));

// fields: built once, values patched in place so typing is never interrupted
const F = [
  ["brand", "Brand", "text"], ["category", "Category", "select", CATEGORIES.map((c) => [c, CATEGORY_LABEL[c]])], ["subcategory", "Type", "text"], ["size", "Size", "text"],
  ["condition", "Condition", "select", CONDITIONS.map((c) => [c, CONDITION_LABEL[c]])], ["color", "Colour", "text"], ["material", "Material", "text"], ["origin", "Made in", "text"],
  ["gender", "For", "select", GENDERS.map((g) => [g, GENDER_LABEL[g]])], ["era", "Decade", "text", null, "e.g. 90s, Y2K"],
];
function buildFields(it, box) {
  const save = async (k, v, cell) => {
    try { await api("PATCH", `/api/closet/items/${it.id}`, { [k]: v }); cell?.classList.add("saved"); setTimeout(() => cell?.classList.remove("saved"), 1400); }
    catch (e) { toast(e.message, "bad"); }
  };
  const bind = (el, k, cell, conv = (x) => x) => { el.dataset.f = k; el.addEventListener("change", () => save(k, conv(el.value), cell)); };
  // the title is one line (it wraps on screen): Enter saves it, a pasted line break becomes a space
  const title = h("textarea", { class: "title-in", rows: 1, placeholder: "Add a title", "aria-label": "Title", maxlength: LIMITS.title,
    onkeydown: (e) => { if (e.key === "Enter") { e.preventDefault(); title.blur(); } },
    oninput: () => { if (/[\r\n]/.test(title.value)) title.value = title.value.replace(/[\r\n]+/g, " "); countTitle(); },
    onfocus: () => countTitle(), onblur: () => setTimeout(countTitle, 0) });
  bind(title, "title");
  // how long the title is, and where each marketplace cuts it (Grailed shows 60 letters; Depop has no title)
  const count = h("p", { class: "title-count", "aria-live": "polite" });
  const countTitle = () => {
    const n = title.value.length, focus = document.activeElement === title;
    count.hidden = !focus && n <= PLATFORM.grailed.title;
    count.textContent = `${n}/${LIMITS.title}` + (n > PLATFORM.grailed.title ? ` · Grailed shows the first ${PLATFORM.grailed.title}, Vinted ${PLATFORM.vinted.title}` : n ? ` · Grailed shows up to ${PLATFORM.grailed.title}` : "");
    count.classList.toggle("over", n > PLATFORM.grailed.title);
  };
  title._count = countTitle;
  const brandLine = h("div", { class: "brand-line", "data-show": "brandline" });
  const desc = h("textarea", { placeholder: "Description", rows: 4, maxlength: 4000 }); const descCell = h("div", { class: "cell col" }, h("label", null, "Description"), desc); bind(desc, "description", descCell);
  const rows = F.map(([k, label, type, opts, ph]) => {
    const el = type === "select" ? h("select", { "aria-label": label }, opts.map(([v, t]) => h("option", { value: v }, t))) : h("input", { type: "text", placeholder: ph || "Add", "aria-label": label, autocomplete: "off", enterkeyhint: "done", onkeydown: (e) => { if (e.key === "Enter") e.target.blur(); } });
    const cell = h("div", { class: "cell edit" + (type === "select" ? " sel" : "") }, h("label", null, label), el, h("span", { class: "tick" }, "✓")); bind(el, k, cell); return cell;
  });
  const meas = h("input", { type: "text", placeholder: "e.g. pit to pit 21in, length 28in" }); const measCell = h("div", { class: "cell col" }, h("label", null, "Measurements"), meas); bind(meas, "measurements", measCell);
  // a tag is kept on Enter, a comma, or leaving the box (typed and never confirmed is never thrown away)
  const addTags = () => { const v = tagIn.value.split(",").map((x) => x.trim()).filter(Boolean); tagIn.value = ""; if (v.length) save("tags", [...(item()?.tags || []), ...v]); };
  const tagIn = h("input", { placeholder: "Add a tag", "aria-label": "Add a tag", enterkeyhint: "done", onkeydown: (e) => { if (e.key === "Enter" || e.key === ",") { e.preventDefault(); addTags(); } }, onblur: addTags,
    oninput: () => { if (tagIn.value.includes(",")) addTags(); } });
  const tags = h("div", { class: "tags", "data-show": "tags" });
  tags._input = tagIn;
  box.replaceChildren(brandLine, title, count, h("p", { class: "group-t" }, "Details"), h("div", { class: "group" }, descCell), h("div", { class: "group", style: "margin-top:14px" }, rows, measCell),
    h("p", { class: "group-t" }, "Tags"), h("div", { class: "group" }, tags));
}
function patchFields(it, first) {
  const box = built.parts.fields, fromAI = built.lastAI !== it.ai?.at && it.ai?.state === "done" && !first;
  built.lastAI = it.ai?.at;
  let d = 0;
  for (const el of box.querySelectorAll("[data-f]")) {
    const k = el.dataset.f, v = it[k] ?? "";
    if (document.activeElement === el || el.value === String(v)) continue;
    el.value = v;
    el._count?.();
    if (fromAI && v) { const c = el.closest(".cell") || el; c.classList.remove("fill-in"); void c.offsetWidth; c.style.setProperty("--d", d++); c.classList.add("fill-in"); }
  }
  const bl = box.querySelector('[data-show="brandline"]'); { const m = it.brand ? brandMark(it.brand) : null, word = m?.classList?.contains("word");
    bl.replaceChildren(...[m, [word ? "" : it.brand, it.size && `Size ${it.size}`].filter(Boolean).join(" · ")].filter(Boolean)); }
  const tags = box.querySelector('[data-show="tags"]');
  tags.replaceChildren(...it.tags.map((t) => h("span", { class: "tag" }, "#" + t, h("button", { "aria-label": `Remove ${t}`, onclick: () => api("PATCH", `/api/closet/items/${it.id}`, { tags: it.tags.filter((x) => x !== t) }).catch((e) => toast(e.message, "bad")) }, "×"))), tags._input);
}
// a money box: checked as you type; a value that isn't a price is never sent, the box goes back to the last good one
function moneyInput({ value, label, placeholder = "", onSave, cls = "" }) {
  let good = value ?? "";
  const input = h("input", { type: "text", inputmode: "decimal", value: good, "aria-label": label, placeholder, class: cls, enterkeyhint: "done", autocomplete: "off",
    oninput: () => input.classList.toggle("bad", parseMoney(input.value) === undefined),
    onkeydown: (e) => { if (e.key === "Enter") input.blur(); },
    onchange: async () => {
      const n = parseMoney(input.value);
      if (n === undefined) { toast(`“${input.value}” isn't a price. Type a number, like 45 or 45.50.`, "bad"); input.value = good; input.classList.remove("bad"); return; }
      input.value = n ?? ""; input.classList.remove("bad");
      if (String(n ?? "") === String(good)) return;
      const ok = await onSave(n);
      if (ok === false) input.value = good; else good = n ?? "";
    } });
  return input;
}
function renderPrice(it, box) {
  const e = it.estimate;
  const patch = (k) => async (n) => { try { await api("PATCH", `/api/closet/items/${it.id}`, { [k]: n }); return true; } catch (err) { toast(err.message, "bad"); return false; } };
  const input = moneyInput({ value: it.price, label: "Your price in dollars", placeholder: "0", onSave: patch("price") });
  const kids = [h("div", { class: "price-top" }, h("div", null, h("small", { style: "color:var(--label2);font-size:13px" }, it.status === "sold" ? `Sold on ${PLATFORM[it.sold?.where]?.name || "elsewhere"}` : `Your price (${touch ? "tap" : "click"} to change)`),
    it.status === "sold" ? h("div", { class: "price-big" }, h("span", null, "$"), String(it.sold?.price ?? "—")) : h("label", { class: "price-big edit" }, h("span", null, "$"), input)),
    e ? h("span", { class: "conf " + e.confidence, title: "How sure the AI is of this price" }, `${CONFIDENCE_LABEL[e.confidence] || "Not sure"} of this price`) : null)];
  if (e) {
    const span = Math.max(1, e.high - e.low), pos = Math.max(0, Math.min(100, ((Number(it.price ?? e.mid) - e.low) / span) * 100));
    kids.push(h("p", { class: "range-t" }, "Where your price sits in the range similar pieces sold for"),
      h("div", { class: "range", role: "img", "aria-label": `Similar pieces sold for ${usd(e.low)} to ${usd(e.high)}; yours is ${usd(it.price)}` }, h("i", { style: `left:${pos}%` })),
      h("div", { class: "range-l" }, h("span", null, usd(e.low)), h("span", null, `Suggested ${usd(e.mid)}`), h("span", null, usd(e.high))));
    // the price the AI set is rounded so it reads like a person's ($52 → $50): say so, or the two numbers confuse
    if (it.price != null && Number(it.price) !== Number(e.mid) && Number(it.price) === roundPrice(e.mid) && !it.edited.includes("price"))
      kids.push(h("p", { class: "why" }, `Your price is ${usd(e.mid)} rounded to ${usd(it.price)}, so it reads like a price a person set. Change it any time.`));
    if (e.why) kids.push(h("p", { class: "why" }, e.why));
    if (e.comps?.length) kids.push(h("ul", { class: "comps" }, e.comps.map((c) => h("li", null, c.sold ? h("span", { class: "s", style: "flex:none" }, "Sold") : null,
      c.url ? h("a", { href: c.url, target: "_blank", rel: "noreferrer", style: "flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:inherit" }, c.title) : h("span", null, c.title), h("em", null, c.where), h("b", null, usd(c.price))))));
  }
  if (it.price && it.status !== "sold") kids.push(h("div", { class: "nets" }, PLATFORMS.map((p) => h("div", { class: "net", title: FEES[p].note }, h("small", null, `You get on ${PLATFORM[p].name}`), h("b", null, usd(netOf(p, it.price), 2))))));
  const cost = moneyInput({ value: it.cost, label: "What you paid, in dollars", placeholder: "optional", onSave: patch("cost") });
  kids.push(h("div", { class: "group", style: "margin-top:14px;box-shadow:none;background:var(--fill2)" }, h("div", { class: "cell edit" }, h("label", null, "You paid"), h("span", { class: "unit pre" }, "$"), cost)));
  box.replaceChildren(h("div", { class: "price-card" }, kids));
}
const MODE_LABEL = { assist: "Fills it in, you press Post", auto: "Posts for me", kit: "Post it yourself (copy & paste)" };
function renderPlats(it, box, actions) {
  const info = S.info.platforms || {}, ready = readyCheck(it), sold = it.status === "sold";
  const postOne = (p) => run(async () => { const r = await api("POST", `/api/closet/items/${it.id}/publish`, { platforms: [p] }); showResults(it, r.results); });
  const signIn = (p) => run(async () => { const r = await api("POST", `/api/closet/signin/${p}`, {}); toast(r.msg, "ok", "↗"); });
  box.replaceChildren(h("div", { class: "group" }, PLATFORMS.map((p) => {
    const s = it.platforms[p], mode = info[p]?.mode || "assist", name = PLATFORM[p].name;
    const btns = [];
    // the button does what's needed next, in words (never a bare "Try again" when a sign-in is what's missing)
    if (!sold && ["off", "error", "removed", "needs"].includes(s.state)) {
      if (mode === "kit") btns.push(h("button", { class: "small-btn" + (s.state === "off" ? "" : " fill"), disabled: !ready.ok, onclick: () => openKit(it.id, p) }, "Post it yourself"));
      else if (s.state === "needs" && s.need === "signin" && S.info.windows) btns.push(h("button", { class: "small-btn fill", onclick: () => signIn(p) }, `Sign in to ${name}`));
      else if (s.state === "needs" && s.need === "computer") btns.push(h("button", { class: "small-btn fill", disabled: !ready.ok, onclick: () => openKit(it.id, p) }, "Post it yourself"));
      else btns.push(h("button", { class: "small-btn", disabled: !ready.ok, onclick: () => postOne(p) }, s.state === "off" ? "Post" : "Try again"));
    }
    if (!sold && s.state === "review" && mode === "kit") btns.push(h("button", { class: "small-btn fill", onclick: () => openKit(it.id, p) }, "Post it yourself"));
    if (s.state === "live" && s.url) btns.push(h("a", { class: "small-btn", href: s.url, target: "_blank", rel: "noreferrer" }, "View"));
    if (s.state === "delist") btns.push(s.url ? h("a", { class: "small-btn fill", href: s.url, target: "_blank", rel: "noreferrer", onclick: (e) => {
        // on the Closet's computer: open it in the signed-in marketplace window; if that can't, the link opens here
        if (!S.info.windows || s.openFailed) return;
        e.preventDefault();
        api("POST", `/api/closet/items/${it.id}/open/${p}`, {}).then(() => toast(`Opening your ${name} listing on this computer…`, "ok", "↗"))
          .catch((err) => { toast(`${err.message} Opening the listing here instead.`, "bad"); window.open(s.url, "_blank", "noreferrer"); });
      } }, "Take down") : null,
      h("button", { class: "small-btn", onclick: () => run(() => api("POST", `/api/closet/items/${it.id}/platform/${p}`, { state: "removed" })) }, "It's down"));
    const msg = s.msg || (s.state === "live" ? `Listed ${ago(s.at)}` : s.state === "off" ? (sold ? "Not posted here" : MODE_LABEL[mode]) : s.state === "delist" ? "Take it down there, then press It's down" : "");
    // Depop and Grailed can always be done by hand too (copy & paste), e.g. when posting from the computer can't
    const manual = !sold && mode !== "kit" && ["off", "error", "needs", "removed", "review"].includes(s.state) && s.need !== "computer"
      ? h("button", { class: "link-btn", disabled: !ready.ok, onclick: () => openKit(it.id, p) }, "or post it yourself (copy & paste)") : null;
    return h("div", { class: "plat" }, platMark(p),
      h("div", { class: "pm" }, h("b", null, name, s.state !== "off" ? h("span", { class: "pill " + s.state }, PSTATE_LABEL[s.state]) : null), msg ? h("small", null, msg) : null, manual), ...btns);
  })));
  const canAll = ready.ok && !sold && PLATFORMS.some((p) => ["off", "error", "removed", "needs"].includes(it.platforms[p].state));
  // what Publish did: until it's dismissed, the item sells, or a few minutes pass
  const res = ui.results?.id === it.id && it.status !== "sold" && Date.now() - ui.results.at < 5 * 60e3 ? ui.results : null;
  actions.replaceChildren(...[
    res ? resultsCard(res) : null,
    !sold ? h("button", { class: "big-btn", disabled: !canAll, onclick: () => publishAll(it) }, it.status === "listed" ? "Post to the rest" : "Publish everywhere") : null,
    !ready.ok && !sold ? h("p", { class: "hint" }, "Before posting, add " + ready.miss.join(", ") + ".") : null,
    !sold ? h("button", { class: "big-btn plain", onclick: () => soldSheet(it) }, "Mark as sold") : null,
    sold ? h("button", { class: "big-btn plain", onclick: () => { if (confirm(`Undo the sale of “${it.title || it.serial}”? It goes back to how it was before it sold.`)) run(() => api("POST", `/api/closet/items/${it.id}/unsold`, {}).then(() => toast("Back on sale", "ok", "↺"))); } }, "Undo: not sold") : null].filter(Boolean));
}
// what "Publish everywhere" (or Post) did, per marketplace, in words: started, waiting for you, or what's needed
const resultWord = (s) => s.state === "live" ? "Live" : ["queued", "posting"].includes(s.state) ? "Opening on this computer: check it, then press Post there"
  : s.state === "review" ? "Ready: post it yourself (copy & paste)" : s.need === "signin" ? "Sign in first (button above)" : s.need === "computer" ? "Post it yourself, or post from the Closet's computer"
  : s.state === "needs" ? "Needs your attention: see above" : s.state === "error" ? "Didn't work: see why above" : PSTATE_LABEL[s.state];
function showResults(it, results) {
  if (!results?.length) return;
  ui.results = { id: it.id, list: results, at: Date.now() };
  const started = results.filter((r) => ["queued", "posting"].includes(r.state)).length, kit = results.filter((r) => r.state === "review").length;
  if (started) toast(`Posting to ${results.filter((r) => ["queued", "posting"].includes(r.state)).map((r) => PLATFORM[r.platform].name).join(" and ")}: check the window on this computer`, "ok", "↑");
  else if (kit && kit === results.length) toast("Ready: post it yourself with copy & paste", "ok", "✓");
  else toast(started || kit ? "Some marketplaces need you first: see below" : "Nothing could be posted yet: see below", "bad");
  if (built) built.sig.plats = null; patchItem();
  requestAnimationFrame(() => body.querySelector(".results")?.scrollIntoView({ block: "nearest", behavior: reduced ? "auto" : "smooth" }));
}
function resultsCard(res) {
  return h("div", { class: "results", role: "status" }, h("div", { class: "results-h" }, h("b", null, "What happened"), h("button", { class: "txt-btn", style: "min-width:0;font-size:15px", onclick: () => { ui.results = null; if (built) built.sig.plats = null; patchItem(); } }, "OK")),
    res.list.map((r) => { const cur = item()?.platforms[r.platform] || r;
      return h("div", { class: "res" }, platMark(r.platform, "plogo sm"), h("span", { class: "res-t" }, h("b", null, PLATFORM[r.platform].name + ": "), resultWord(cur))); }));
}
async function publishAll(it) {
  await run(async () => {
    const r = await api("POST", `/api/closet/items/${it.id}/publish`, {});
    showResults(it, r.results);
  });
}
function soldSheet(it) {
  let where = PLATFORMS.find((p) => it.platforms[p].state === "live") || "depop";
  const price = moneyInput({ value: it.price, label: "Sold for, in dollars", onSave: async () => true });
  const seg = h("div", { class: "seg-mini" }, [...PLATFORMS, "elsewhere"].map((p) => h("button", { "aria-pressed": String(p === where), onclick: (e) => { where = p; for (const b of seg.children) b.setAttribute("aria-pressed", String(b === e.currentTarget)); } }, PLATFORM[p]?.name || "Elsewhere")));
  ui.open = it.id;
  go(`#item/${it.id}/sold`, true);
  body.replaceChildren(); showSheet("sold");
  body.replaceChildren(head("Mark as sold", h("button", { class: "txt-btn", onclick: () => backTo(it.id) }, "Back"), h("span", { style: "min-width:64px" }), it.title || it.serial),
    h("p", { class: "group-t" }, "Where it sold"), h("div", { class: "group" }, h("div", { class: "cell", style: "padding:10px 12px" }, seg)),
    h("p", { class: "group-t" }, "Price"), h("div", { class: "group" }, h("div", { class: "cell edit" }, h("label", null, "Sold for"), h("span", { class: "unit pre" }, "$"), price)),
    h("p", { class: "hint" }, "Every other listing that's up turns into “Take down”, so it can't sell twice. Pressed it by mistake? The item has “Undo: not sold”."),
    h("button", { class: "big-btn", onclick: async () => {
      const n = parseMoney(price.value);
      if (n === undefined) return toast(`“${price.value}” isn't a price. Type a number, like 45 or 45.50.`, "bad");
      const ok = await run(async () => { await api("POST", `/api/closet/items/${it.id}/sold`, { where, price: n }); return true; });
      if (ok) backTo(it.id);
    } }, "Mark sold"));
}
async function removeItem(id) {
  const it = S.items.find((i) => i.id === id);
  if (!confirm(`Delete ${it?.serial} “${it?.title || "Untitled"}” and its photos? Listings already up stay up.`)) return;
  await run(() => api("DELETE", `/api/closet/items/${id}`, undefined));
  closeSheet();
}

// ------------------------------------------------------------------ post it yourself, by copy & paste (Vinted, or any marketplace by hand)
function openKit(id, p) { ui.open = id; ui.kit = p; go(`#item/${id}/kit/${p}`, true); body.replaceChildren(); delete body.dataset.kit; showSheet("kit"); renderKit(); }
function renderKit() {
  const it = item(); if (!it) return closeSheet();
  if (body.querySelector(".kit") && body.dataset.kit === it.id + ui.kit) return; // built; nothing a live update changes
  body.dataset.kit = it.id + ui.kit;
  const p = ui.kit, L = listingFor(p, it, { ref: S.settings.showRef !== false }), photos = orderedPhotos(it).slice(0, PLATFORM[p].photos);
  const copy = async (text, what) => { try { await navigator.clipboard.writeText(text); toast(`${what} copied`, "ok", "✓"); } catch { const t = h("textarea", { style: "position:fixed;opacity:0" }, text); document.body.append(t); t.select(); document.execCommand("copy"); t.remove(); toast(`${what} copied`, "ok", "✓"); } };
  const studio = (ph) => `/api/closet/photo/${ph.id}${ph.cut === true && ph.studio !== false ? "-studio.jpg" : ".jpg"}`;
  const savePhotos = async () => {
    const files = await Promise.all(photos.map(async (ph, i) => new File([await (await fetch(studio(ph))).blob()], `${it.serial}-${i + 1}.jpg`, { type: "image/jpeg" })));
    if (navigator.canShare?.({ files })) { try { await navigator.share({ files }); return; } catch (e) { if (e.name === "AbortError") return; } }
    for (const f of files) { const a = h("a", { href: URL.createObjectURL(f), download: f.name }); document.body.append(a); a.click(); a.remove(); }
  };
  const link = h("input", { type: "text", inputmode: "url", autocapitalize: "off", spellcheck: "false", placeholder: `${p}.com/…`, "aria-label": "Your listing's link", enterkeyhint: "done" });
  const name = PLATFORM[p].name;
  const saveLink = () => run(async () => { if (!link.value.trim()) return toast(`Paste your ${name} listing's link first`, "bad"); await api("POST", `/api/closet/items/${it.id}/platform/${p}`, { state: "live", url: link.value.trim() }); toast(`Saved: live on ${name}`, "ok", "✓"); backTo(it.id); });
  link.addEventListener("keydown", (e) => { if (e.key === "Enter") saveLink(); });
  body.replaceChildren(h("div", { class: "kit" }, head(`Post it yourself on ${name}`, h("button", { class: "txt-btn", onclick: () => backTo(it.id) }, "Back"), null, "Copy & paste"),
    h("p", { class: "hint", style: "margin-top:0" }, p === "vinted" ? "Vinted doesn't allow listing apps, so you post this one yourself: save the photos, copy each part, and paste it into Vinted's sell page." : `Save the photos, copy each part, and paste it into ${name}'s sell page.`),
    h("p", { class: "group-t" }, "1 · Photos"), h("div", { class: "group" }, h("div", { class: "kit-photos" }, photos.map((ph) => h("img", { src: studio(ph), alt: "" }))),
      h("div", { class: "cell" }, h("span", { class: "k" }, `${photos.length} photo${photos.length === 1 ? "" : "s"}`), h("span", { style: "flex:1" }), h("button", { class: "small-btn", onclick: savePhotos }, "Save photos"))),
    L.title ? [h("p", { class: "group-t" }, "2 · Title"), h("div", { class: "group" }, h("div", { class: "kit-text" }, L.title), h("div", { class: "cell" }, h("span", { style: "flex:1" }), h("button", { class: "small-btn", onclick: () => copy(L.title, "Title") }, "Copy title")))] : null,
    h("p", { class: "group-t" }, (L.title ? "3" : "2") + " · Description"), h("div", { class: "group" }, h("div", { class: "kit-text" }, L.description), h("div", { class: "cell" }, h("span", { style: "flex:1" }), h("button", { class: "small-btn", onclick: () => copy(L.description, "Description") }, "Copy description"))),
    h("p", { class: "group-t" }, "Details to pick"), h("div", { class: "group" }, [["Price", usd(L.price)], ["Brand", L.brand], ["Size", L.size], ["Condition", L.condition], ["Category", CATEGORY_LABEL[L.category] + (L.subcategory ? ` › ${L.subcategory}` : "")], ["Colour", L.color]].filter(([, v]) => v).map(([k, v]) => h("div", { class: "cell" }, h("span", { class: "k" }, k), h("span", { style: "flex:1;text-align:right;color:var(--label2)" }, v)))),
    h("a", { class: "big-btn", href: PLATFORM[p].sell, target: "_blank", rel: "noreferrer" }, `Open ${name}'s sell page ↗`),
    h("p", { class: "group-t" }, "Posted it? Paste its link here"), h("div", { class: "group" }, h("div", { class: "cell" }, link, h("button", { class: "small-btn fill", onclick: saveLink }, "Save"))),
    h("p", { class: "hint" }, `On ${name}, open your new listing, copy its address (Share › Copy link), and paste it here. The Closet then knows it's live.`)));
}

// ------------------------------------------------------------------ the AI: Sign in with ChatGPT (or a key)
// The sign-in itself happens on OpenAI's own page, in a small window: that page offers Continue with Google, Apple,
// Microsoft or e-mail, and Google's page is Google's. The Closet never sees a password; the server gets the sign-in back
// on 127.0.0.1 (server/openai.js), so it starts only on the computer the Closet runs on.
let signin = null; // { win, until, timer } while waiting for OpenAI
const aiName = (p) => ({ chatgpt: "ChatGPT", openai: "OpenAI", claude: "Claude" }[p] || "AI");
function centeredPopup(w, hgt) {
  const left = Math.max(0, (screenX || 0) + ((outerWidth || w) - w) / 2), top = Math.max(0, (screenY || 0) + ((outerHeight || hgt) - hgt) / 2);
  return `popup,width=${w},height=${hgt},left=${Math.round(left)},top=${Math.round(top)}`;
}
async function signInChatGPT() {
  if (signin) { signin.win?.focus?.(); return; }
  // open the window inside the click (a window opened after an await is blocked), then send it to OpenAI
  const win = window.open("", "chatgpt-signin", centeredPopup(480, 720));
  if (win) { try { win.document.title = "Sign in with ChatGPT"; const p = win.document.createElement("p"); p.textContent = "Opening ChatGPT…"; p.style.cssText = "font:16px -apple-system,system-ui,sans-serif;padding:28px;color:#86868b"; win.document.body.append(p); } catch {} }
  let r;
  try { r = await api("POST", "/api/settings/chatgpt", { start: true }); }
  catch (e) { try { win?.close(); } catch {} toast(e.message, "bad"); return; }
  if (win && !win.closed) win.location.href = r.url; else window.open(r.url, "_blank", "noopener");
  signin = { win, until: Date.now() + 10 * 60000 };
  renderSettingsSoon();
  const tick = async () => {
    if (!signin) return;
    await loadConnect();
    const c = connect.chatgpt || {};
    if (c.connected && c.plan) { stopSignin(); toast(`Signed in to ChatGPT${c.email ? " as " + c.email : ""}`, "ok", "✓"); return; }
    if ((!c.pending && c.error) || Date.now() > signin.until) { const msg = c.error || "The sign-in timed out. Try again."; stopSignin(); toast(msg, "bad"); return; }
    if (!c.pending && !c.error && !c.connected) { stopSignin(); return; } // cancelled from another tab
    signin.timer = setTimeout(tick, 1500);
  };
  signin.timer = setTimeout(tick, 1500);
}
function stopSignin() { if (!signin) return; clearTimeout(signin.timer); try { if (signin.win && !signin.win.closed) signin.win.close(); } catch {} signin = null; renderSettingsSoon(); }
const renderSettingsSoon = () => { if (ui.sheet === "settings") renderSettings(); };
let modelList = null;
function aiGroup() {
  const I = S.info || {}, c = connect.chatgpt || {}, onComputer = phone?.here === "computer";
  const dot = (tone) => h("span", { class: "okdot " + tone });
  const out = [h("p", { class: "group-t" }, "AI · fills in listings and prices")];
  if (c.connected) {
    const sel = h("select", { "aria-label": "Model", onchange: () => run(async () => { const r = await api("POST", "/api/settings/model", { value: sel.value }); toast(r.msg, "ok", "✓"); loadConnect(); }) },
      h("option", { value: "" }, `Automatic${modelList?.automatic ? ` (${modelList.automatic})` : " (newest)"}`),
      ...(modelList?.models || (connect.model ? [connect.model] : [])).map((m) => h("option", { value: m, selected: m === connect.model }, m)));
    if (!modelList) { modelList = { models: null }; fetch("/api/settings/models").then((r) => r.json()).then((j) => { if (j.ok) { modelList = j; renderSettingsSoon(); } }).catch(() => {}); }
    out.push(h("div", { class: "group" },
      h("div", { class: "cell account" }, h("span", { class: "avatar" }, (c.name || c.email || "C").trim()[0].toUpperCase()),
        h("span", { style: "flex:1;min-width:0" }, h("b", null, c.name || c.email || "ChatGPT"), h("small", null, c.plan ? `${c.email && c.name ? c.email + " · " : ""}Using your ChatGPT plan` : "“Use your ChatGPT plan” isn't allowed yet: sign in again")),
        h("button", { class: "small-btn", onclick: () => run(async () => { const r = await api("POST", "/api/settings/chatgpt", { remove: true }); modelList = null; toast(r.msg, "ok", "✓"); loadConnect(); }) }, "Sign out")),
      h("div", { class: "cell" }, h("label", null, "Model"), sel)),
      h("p", { class: "hint" }, "Each item uses a little of your ChatGPT plan's allowance, which it shares with ChatGPT and Codex. To cap what the Closet may use, open ChatGPT › Settings › Connected apps."));
  } else {
    out.push(h("div", { class: "group siwc-card" },
      h("div", { class: "siwc-top" }, h("b", null, "Let ChatGPT fill in your listings"), h("small", null, "It reads the tags, writes the title and description, and looks up what similar pieces sold for. It uses your ChatGPT Plus or Pro plan, with no API key and no extra bill.")),
      signin ? h("div", { class: "siwc-wait" }, h("span", { class: "spin" }), h("span", { style: "flex:1" }, "Finish signing in in the ChatGPT window…"), h("button", { class: "txt-btn", onclick: () => { signin.win?.focus?.(); } }, "Show"), h("button", { class: "txt-btn", onclick: stopSignin }, "Cancel"))
        : h("button", { class: "siwc", disabled: !onComputer, onclick: signInChatGPT }, "Sign in with ChatGPT"),
      h("small", { class: "siwc-foot" }, onComputer ? "Next, OpenAI's window lets you continue with Google, Apple, Microsoft or your e-mail." : "Do this once on the computer the Closet runs on. Your phone uses it after that."),
      c.error || c.broken ? h("small", { class: "siwc-err" }, c.error || "The ChatGPT sign-in has ended. Sign in again.") : null));
  }
  // other ways in
  const ok = h("input", { type: "password", placeholder: connect.openai ? "OpenAI key saved" : "sk-…", autocomplete: "off", "aria-label": "OpenAI API key" });
  const ck = h("input", { type: "password", placeholder: connect.claude ? "Claude key saved" : "sk-ant-…", autocomplete: "off", "aria-label": "Claude API key" });
  const keyRow = (input, id, saved) => h("div", { class: "cell" }, input,
    saved ? h("button", { class: "small-btn", onclick: () => run(async () => { const r = await api("POST", `/api/settings/${id}`, input.value.trim() ? { value: input.value.trim() } : { remove: true }); input.value = ""; toast(r.msg, "ok", "✓"); loadConnect(); }) }, "Replace / remove")
      : h("button", { class: "small-btn fill", onclick: () => run(async () => { const r = await api("POST", `/api/settings/${id}`, { value: input.value.trim() }); input.value = ""; toast(r.msg, "ok", "✓"); loadConnect(); }) }, "Save"));
  out.push(h("details", { class: "more", open: !c.connected && (connect.openai || connect.claude) ? true : null },
    h("summary", null, "Other ways to connect", h("small", null, I.ai?.provider && I.ai.provider !== "chatgpt" ? `Using ${aiName(I.ai.provider)}` : "")),
    h("div", { class: "group" },
      h("div", { class: "cell" }, dot(connect.openai ? "ok" : "warn"), h("span", { style: "flex:1" }, "OpenAI API key", h("small", { style: "display:block;color:var(--label2);font-size:13px" }, "No ChatGPT plan? A key from platform.openai.com, billed per item."))), keyRow(ok, "openai", connect.openai),
      h("div", { class: "cell" }, dot(connect.claude ? "ok" : "warn"), h("span", { style: "flex:1" }, "Claude API key", h("small", { style: "display:block;color:var(--label2);font-size:13px" }, "From platform.claude.com. Used only when ChatGPT and OpenAI aren't set up."))), keyRow(ck, "claude", connect.claude))));
  out.push(h("div", { class: "group", style: "margin-top:12px" }, h("div", { class: "cell" }, h("span", { style: "flex:1" }, "Fill in new items by themselves"), h("label", { class: "switch" }, h("input", { type: "checkbox", checked: S.settings.autoFill !== false, onchange: (e) => run(() => api("POST", "/api/closet/settings", { autoFill: e.target.checked })) }), h("i")))));
  return out;
}

// ------------------------------------------------------------------ settings
function openSettings() { go("#settings"); body.replaceChildren(); showSheet("settings"); renderSettings(); loadConnect(); }
$("#open-settings").onclick = () => openSettings();
const copy = async (text, what) => { try { await navigator.clipboard.writeText(text); toast(`${what} copied`, "ok", "✓"); } catch { const t = h("textarea", { style: "position:fixed;opacity:0" }, text); document.body.append(t); t.select(); document.execCommand("copy"); t.remove(); toast(`${what} copied`, "ok", "✓"); } };
// the phone link: only on the computer the Closet runs on (a phone just sees that it's in)
function phoneGroup() {
  if (!phone || phone.here !== "computer") return [];
  if (!phone.on) return [h("p", { class: "group-t" }, "Phone"), h("p", { class: "hint" }, "Phone access is off, or this computer isn't on Wi-Fi. Connect this computer to Wi-Fi, then close the Closet's window and start it again, to add clothes with your phone's camera.")];
  const qr = h("div", { class: "qr big" });
  qrSvg(phone.url).then((svg) => { qr.innerHTML = svg; });
  return [h("p", { class: "group-t" }, "Phone · add clothes with its camera"),
    h("div", { class: "group" }, h("div", { class: "cell phone-cell" }, qr, h("div", null, h("b", null, "Scan with your phone's camera"), h("small", null, "Same Wi-Fi as this computer. Then Share › Add to Home Screen, and the Closet opens like an app."),
      h("button", { class: "txt-btn", onclick: () => copy(phone.url, "Phone link") }, "Copy link")))),
    h("p", { class: "hint" }, "The link holds a private key: only share it with your own devices. Lost a phone? ",
      h("button", { class: "txt-btn", style: "font-size:inherit;padding:0", onclick: () => { if (!confirm("Make a new phone link? Every phone signed in now is signed out.")) return; run(async () => { const r = await api("POST", "/api/settings/phone", { reset: true }); toast(r.msg, "ok", "✓"); loadConnect(); }); } }, "Make a new link"))];
}
function renderSettings() {
  if (body.contains(document.activeElement) && document.activeElement.matches("input")) return; // don't redraw under typing
  const I = S.info || {}, c = I.cutout || {}, m = I.mail || {};
  const mu = h("input", { type: "email", placeholder: "you@gmail.com", autocomplete: "username", "aria-label": "E-mail address" });
  const mp = h("input", { type: "password", placeholder: "App password", autocomplete: "off", "aria-label": "App password" });
  const mh = h("input", { type: "text", placeholder: "imap.example.com", autocomplete: "off", autocapitalize: "off", spellcheck: "false", "aria-label": "Mail server" });
  const hostCell = h("div", { class: "cell edit", hidden: !ui.mailHost }, h("label", null, "Mail server"), mh);
  const connectMail = () => run(async () => {
    try {
      const r = await api("POST", "/api/settings/mail", { value: { user: mu.value.trim(), pass: mp.value, ...(mh.value.trim() ? { host: mh.value.trim() } : {}) } });
      mp.value = ""; ui.mailHost = false; toast(r.msg, "ok", "✓"); loadConnect();
    } catch (e) {
      // an address whose mail server the Closet doesn't know: show the Mail server box and say what to put in it
      if (e.data?.needHost) { ui.mailHost = true; hostCell.hidden = false; mh.focus(); }
      throw e;
    }
  });
  const prefix = h("input", { type: "text", value: S.settings.prefix || "CL", maxlength: 4, autocapitalize: "characters", "aria-label": "Letters at the start of each serial number", onchange: () => run(() => api("POST", "/api/closet/settings", { prefix: prefix.value })) });
  const dot = (tone) => h("span", { class: "okdot " + tone });
  const prk = h("input", { type: "password", placeholder: connect.photoroom ? "Photoroom key saved" : "Photoroom API key (optional)", autocomplete: "off", "aria-label": "Photoroom API key", oninput: () => { const b = prk.nextSibling; if (b && connect.photoroom) b.textContent = prk.value ? "Replace" : "Remove"; } });
  body.replaceChildren(head("Settings"),
    ...aiGroup(),

    ...phoneGroup(),

    h("p", { class: "group-t" }, "Sale e-mails · marks items sold everywhere"),
    h("div", { class: "group" },
      h("div", { class: "cell" }, dot(m.state === "on" ? "ok" : m.state === "error" ? "bad" : "warn"), h("span", { style: "flex:1" }, connect.mail ? `Reading ${connect.mail}` : "Not connected", m.msg ? h("small", { style: "display:block;color:var(--label2);font-size:13px" }, m.msg) : null),
        connect.mail ? h("button", { class: "small-btn", onclick: () => run(async () => { await api("POST", "/api/closet/mail/check", {}); toast("Checked", "ok", "✓"); }) }, "Check now") : null),
      h("div", { class: "cell edit" }, h("label", null, "E-mail"), mu), h("div", { class: "cell edit" }, h("label", null, "App password"), mp), hostCell,
      h("div", { class: "cell" }, h("span", { style: "flex:1" }), h("button", { class: "small-btn fill", onclick: connectMail }, connect.mail ? "Replace" : "Connect"))),
    h("p", { class: "hint" }, "Depop, Grailed and Vinted e-mail you when something sells. The Closet reads only their mail, every 5 minutes, and never sends any. Gmail: turn on 2-Step Verification, then make an app password at myaccount.google.com/apppasswords."),

    h("p", { class: "group-t" }, "Marketplaces"),
    h("div", { class: "group" }, PLATFORMS.map((p) => {
      const pi = I.platforms?.[p] || {};
      const modes = (pi.modes || []).length < 2 ? null : h("div", { class: "seg-mini" }, (pi.modes || []).map((md) => h("button", { "aria-pressed": String(md === pi.mode), onclick: () => { if (md === "auto" && !confirm(`With “Posts for me”, the Closet presses Post on ${PLATFORM[p].name} for you. Marketplaces' rules discourage automated posting, and a flagged account can be limited. Turn it on?`)) return; run(() => api("POST", "/api/closet/settings", { modes: { [p]: md } })); } }, MODE_LABEL[md])));
      const si = pi.signin, working = si?.state === "working";
      const status = p === "vinted" ? "Vinted's rules ban listing apps: you post it yourself (copy & paste)"
        : working ? si.msg : si && si.state !== "signed-in" && !pi.signedIn ? si.msg : pi.signedIn ? "Signed in on this computer" : "Not signed in yet";
      return h("div", { class: "plat set" }, platMark(p),
        h("div", { class: "pm" }, h("b", null, PLATFORM[p].name), h("small", { class: "wrap" + (si && si.state !== "signed-in" && si.state !== "working" && !pi.signedIn ? " bad" : "") }, status),
          p !== "vinted" && !I.windows ? h("small", { class: "wrap" }, "Sign in on the computer the Closet runs on (it opens a window there).") : null),
        p !== "vinted" ? h("button", { class: "small-btn", disabled: !I.windows || working, onclick: () => run(async () => { const r = await api("POST", `/api/closet/signin/${p}`, {}); toast(r.msg, "ok", "↗"); }) }, working ? "Waiting…" : pi.signedIn ? "Sign in again" : "Sign in") : null, modes);
    })),
    ...(I.browser?.state === "installing" || I.browser?.state === "failed" ? [h("div", { class: "group", style: "margin-top:12px" }, h("div", { class: "cell", style: "padding-top:10px;padding-bottom:10px" },
      I.browser.state === "installing" ? h("span", { class: "spin" }) : dot("bad"), h("span", { style: "flex:1" }, I.browser.msg),
      I.browser.state === "failed" && I.windows ? h("button", { class: "small-btn fill", onclick: () => run(async () => { const r = await api("POST", "/api/closet/browser/setup", {}); toast(r.msg, "ok", "↓"); }) }, "Set up the posting browser") : null))] : []),
    h("p", { class: "hint" }, I.windows ? "Posting opens each sell page in your own signed-in browser on this computer, adds the photos and fills it in. You check it and press Post; the link comes back by itself. Any item can also be posted by hand: Post it yourself (copy & paste)." : "Posting to Depop and Grailed opens a browser window, so it works on the computer the Closet runs on. Here, use Post it yourself (copy & paste) on each item."),

    h("p", { class: "group-t" }, "Photos"),
    h("div", { class: "group" }, h("div", { class: "cell" }, dot(c.engine !== "none" ? "ok" : c.local === "failed" ? "bad" : "warn"),
      h("span", { style: "flex:1" }, c.engine === "photoroom" ? "Background removal: Photoroom" : c.local === "ready" ? "Background removal: on this computer (free)" : c.local === "installing" ? "Setting up background removal… (one-time, 1–3 min)" : c.local === "failed" ? "Background removal couldn't be set up" : "Background removal sets itself up with the first photo",
        c.msg ? h("small", { style: "display:block;color:var(--label2);font-size:13px" }, c.msg) : null)),
      h("div", { class: "cell" }, prk, h("button", { class: "small-btn" + (connect.photoroom ? "" : " fill"), onclick: () => run(async () => { const r = await api("POST", "/api/settings/photoroom", connect.photoroom && !prk.value.trim() ? { remove: true } : { value: prk.value.trim() }); prk.value = ""; toast(r.msg, "ok", "✓"); loadConnect(); }) }, connect.photoroom ? (prk.value ? "Replace" : "Remove") : "Save"))),
    h("p", { class: "hint" }, "Free on this computer. Optional: a Photoroom API key (about $0.02 a photo) gives cleaner edges on fuzzy knits and hair."),

    h("p", { class: "group-t" }, "Serial numbers"),
    h("div", { class: "group" }, h("div", { class: "cell edit col-m" }, h("label", null, "Letters at the start of each serial number"), prefix),
      h("div", { class: "cell" }, h("span", { class: "k" }, "Next one"), h("span", { style: "flex:1;text-align:right;color:var(--label2);font-family:ui-monospace,Menlo,monospace" }, I.nextSerial || `${(S.settings.prefix || "CL")}-${String(new Date().getFullYear()).slice(-2)}-0001`)),
      h("div", { class: "cell" }, h("span", { style: "flex:1;padding:10px 0" }, "Put the serial number in listings", h("small", { style: "display:block;color:var(--label2);font-size:13px" }, `Buyers see “Ref ${I.nextSerial || "CL-26-0001"}” at the end of the description. It helps the Closet find the item from a sale e-mail.`)),
        h("label", { class: "switch" }, h("input", { type: "checkbox", "aria-label": "Put the serial number in listings", checked: S.settings.showRef !== false, onchange: (e) => run(() => api("POST", "/api/closet/settings", { showRef: e.target.checked })) }), h("i")))),

    h("p", { class: "group-t" }, "Your data"),
    h("div", { class: "group" }, h("a", { class: "cell", href: "/api/closet/export.csv", download: "closet.csv", style: "color:var(--blue)" }, "Export everything as a spreadsheet")),
    h("p", { class: "hint" }, "Why isn't everything automatic? Depop and Grailed don't let apps post for you, and Vinted's rules ban listing apps. So the Closet fills in the sell page, and you press Post."));
}

// ------------------------------------------------------------------ toasts, errors, routing
let toastT = null;
// action: { label, fn } adds a button (Undo); the toast then stays a little longer
function toast(text, tone = "ok", icon = tone === "bad" ? "!" : "✓", action = null) {
  const t = $("#toast"); clearTimeout(toastT);
  const hide = () => { t.classList.add("out"); setTimeout(() => { t.hidden = true; }, 340); };
  t.className = "toast" + (tone === "bad" ? " bad" : ""); t.replaceChildren(h("span", { class: "ic" }, icon), h("span", null, text),
    ...(action ? [h("button", { class: "toast-act", onclick: () => { clearTimeout(toastT); hide(); action.fn(); } }, action.label)] : [])); t.hidden = false;
  toastT = setTimeout(hide, action ? 5000 : tone === "bad" ? Math.min(9000, 4200 + text.length * 25) : 2600);
}
async function run(fn) { try { return await fn(); } catch (e) { toast(e.message, "bad"); } }
// the address shows what's open (#item/<id>, …/kit/<marketplace>, …/sold, #settings); Back, a typed address or a
// scanned label all come through here
function route() {
  const hs = location.hash, has = (id) => S.items.some((i) => i.id === id);
  let m;
  if ((m = hs.match(/^#item\/(it_[a-f0-9]+)\/kit\/(depop|grailed|vinted)$/)) && has(m[1])) { if (!(ui.sheet === "kit" && ui.open === m[1] && ui.kit === m[2])) openKit(m[1], m[2]); }
  else if ((m = hs.match(/^#item\/(it_[a-f0-9]+)\/sold$/)) && has(m[1])) { const it = S.items.find((i) => i.id === m[1]); if (it.status === "sold") openItem(it.id); else if (ui.sheet !== "sold") soldSheet(it); }
  else if ((m = hs.match(/^#item\/(it_[a-f0-9]+)$/)) && has(m[1])) { if (ui.open !== m[1] || ui.sheet !== "item") openItem(m[1]); }
  else if (hs === "#settings") { if (ui.sheet !== "settings") openSettings(); }
  else if (!sheet.hidden) closeSheet(true); // Back past the sheet, or the address cleared
}
addEventListener("popstate", route);
addEventListener("hashchange", route);
$("#q").addEventListener("input", (e) => { ui.q = e.target.value.trim(); renderGrid(true); });
const bar = $("#bar"), controls = $(".controls");
addEventListener("scroll", () => { const y = scrollY; bar.classList.toggle("scrolled", y > 40); controls.classList.toggle("stuck", controls.getBoundingClientRect().top <= bar.offsetHeight + 1); }, { passive: true });
addEventListener("resize", movePill);
$("#today").textContent = new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });

// first paint from a plain GET (fast), then live
(async () => {
  try { S = await (await fetch("/api/closet")).json(); } catch {}
  // opened straight on an item (a scanned label) or Settings: put the closet itself under it, so Back lands there
  if (location.hash && !history.state?.closet) { const hs = location.hash; history.replaceState(null, "", location.pathname + location.search); history.pushState({ closet: 1 }, "", hs); }
  render(); route(); connectLive(); loadConnect();
})();
window.__closet = { get state() { return S; } }; // tests
