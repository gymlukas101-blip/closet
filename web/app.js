// 👕 Closet site. Talks to server/closet.js; shared rules in web/logic.js.
// Live: one EventSource (/api/closet/events) pushes the whole closet on every change; the page patches what changed.
import { postingPhotos, PLATFORMS, PLATFORM, PSTATE_LABEL, STATUS_LABEL, CATEGORIES, CATEGORY_LABEL, CONDITIONS, CONDITION_LABEL, GENDERS, GENDER_LABEL, CONFIDENCE_LABEL, FEES,
  LIMITS, netOf, readyCheck, listingFor, orderedPhotos, matches, parseMoney, roundPrice, roleOf, PHOTO_ROLE_LABEL, NOTE_MAX } from "./logic.js";
import { LOGOS, DOMAINS, AI_LOGOS, brandKey } from "./brands.js";
import { createAvatar, greet } from "./avatar.js";
import { sfx, sfxQuiet, installSfx } from "./sfx.js";
import { insights, RULES, STAT_KEYS, STAT_LABEL } from "./insights.js";

const $ = (s, r = document) => r.querySelector(s);
installSfx(); // taps, switches and pickers sound by themselves (web/sfx.js)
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

const usd = (n, d) => { if (n == null || !Number.isFinite(Number(n))) return "—"; d ??= Math.abs(Number(n) * 100 - Math.round(Number(n)) * 100) < 0.5 ? 0 : 2; return "$" + Number(n).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }); };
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
  es.addEventListener("state", (e) => { const next = JSON.parse(e.data); announce(S, next); S = next; render(); freshCode(); hello(); });
  es.onerror = () => { /* the browser reconnects by itself (retry: 2000) */ };
}
// ------------------------------------------------------------------ you: the avatar by the title, and the day's hello
// The owner's avatar (web/avatar.js) sits by the title: it blinks, follows the pointer, waves when pressed and
// cheers a sale. On the first open of each day it greets you full-screen with a line about the closet.
const ownerName = () => (localStorage.getItem("closet-owner") ?? "Abhi").trim();
let me = null;
function mountMe() {
  const slot = $("#me"); if (!slot || me) return;
  me = createAvatar({ size: 64 }); slot.append(me.el);
  slot.addEventListener("click", () => { me.play([["wow", 300], ["happy", 1300], ["wink", 800]]); me.wave(1700); });
  slot.addEventListener("dblclick", () => hello(true));
  slot.addEventListener("landed", () => { slot.classList.remove("away"); me.play([["happy", 900]]); });
  addEventListener("pointermove", (e) => { const r = slot.getBoundingClientRect(); me.look((e.clientX - (r.left + 32)) / (innerWidth / 2), (e.clientY - (r.top + 32)) / (innerHeight / 2)); }, { passive: true });
}
function helloLine() {
  const live = S.items.filter((i) => i.status === "listed").length, week = S.items.filter((i) => i.status === "sold" && i.sold?.at && Date.now() - Date.parse(i.sold.at) < 7 * 864e5);
  const made = week.reduce((a, i) => a + (Number(i.sold.price) || 0), 0), n = (x, w) => `${x} ${w}${x === 1 ? "" : "s"}`;
  if (!S.items.length) return "Your closet is ready. Add your first piece.";
  const mine = S.items.filter((i) => i.status !== "sold").length;
  const parts = [live ? `${n(live, "piece")} listed` : `${n(mine, "piece")} in your closet`];
  if (week.length) parts.push(`${week.length} sold this week${made ? " for " + usd(made, 0) : ""}`);
  return parts.join(" · ") + ".";
}
function hello(force = false) {
  mountMe();
  const day = new Date().toDateString();
  if (!force && (ui.helloDay === day || localStorage.getItem("closet-hello") === day)) return;
  ui.helloDay = day;
  if (!force && (location.hash || ui.sheet || document.querySelector("dialog[open]"))) return; // opened straight to an item (a scanned label): no hello over it
  try { localStorage.setItem("closet-hello", day); } catch {}
  $("#me").classList.add("away");
  if (greet({ name: ownerName(), line: helloLine(), dock: $("#me") })) sfx("hello"); else $("#me").classList.remove("away");
}

// The Closet updates itself (server/update.js). When the server comes back as a newer version, the page loads the
// new code by itself too: at once when nothing is open, else as soon as the open sheet is closed.
function freshCode() {
  const a = S.info?.app; if (!a?.boot) return;
  if (!ui.boot) { // this page's first look: remember which start of the server it belongs to
    ui.boot = a.boot; ui.ver = a.version || "";
    const was = sessionStorage.getItem("closet-was");
    if (was !== null) { sessionStorage.removeItem("closet-was"); if (was !== ui.ver) setTimeout(() => toast("The Closet updated itself", "ok", "✓"), 600); }
    return;
  }
  // the server started again (an update): load its code, unless something is open; then as soon as it's closed
  // …and not under someone's typing or in the middle of a search (the timer below tries again)
  if (a.boot !== ui.boot && !ui.sheet && !ui.q && !document.activeElement?.matches?.("input, textarea, select") && !document.querySelector("dialog[open]:not(.upd), .hello")) { sessionStorage.setItem("closet-was", ui.ver); location.reload(); }
}
setInterval(() => { freshCode(); updatePrompt(); }, 4000);

// A newer version is out (the Closet checks every 20 minutes): a pop-up says so, with Update now on the Closet's
// computer. "Later" hides it for that version until tomorrow. It goes away by itself once the update is in.
const upd = { dlg: null, asked: "", busy: false };
function updatePrompt() {
  const a = S.info?.app; if (!a) return;
  const busy = ["updating", "restarting"].includes(a.state) || upd.asked === a.latest;
  if (!a.newer && !busy) { if (upd.dlg?.open) upd.dlg.close(); return; }
  if (!upd.dlg?.open) {
    if (!a.newer || document.activeElement?.matches?.("input, textarea, select") || document.querySelector("dialog[open]:not(.upd), .hello")) return;
    let later = {}; try { later = JSON.parse(localStorage.getItem("closet-update-later") || "{}"); } catch {}
    if (later.v === a.latest && Date.now() - later.at < 20 * 3600_000) return;
    if (!upd.dlg) { upd.dlg = h("dialog", { class: "gate upd", "aria-labelledby": "upd-t" }); document.body.append(upd.dlg); }
    try { upd.dlg.showModal(); } catch { upd.dlg.setAttribute("open", ""); }
    sfxQuiet("open");
  }
  renderUpdate();
}
function renderUpdate() {
  const a = S.info?.app || {}, here = phone?.here === "computer";
  const going = upd.busy || ["updating", "restarting"].includes(a.state) || (upd.asked && upd.asked === a.latest && a.state !== "error");
  const later = () => { try { localStorage.setItem("closet-update-later", JSON.stringify({ v: a.latest, at: Date.now() })); } catch {} upd.dlg.close(); };
  const text = going ? (a.state === "restarting" ? "Updated. The Closet is starting again and this page reloads by itself." : a.state === "waiting" ? a.msg : "Getting the new version and checking it. This takes about a minute; the Closet starts again by itself.")
    : a.state === "waiting" ? a.msg
    : !here ? "It goes in by itself on the Closet's computer within about 20 minutes, while nothing is running."
    : a.auto ? "It takes about a minute. Your clothes, photos and sign-ins stay exactly as they are."
    : "Close the Closet's window, then open it again with start.cmd (Windows) or start.command (Mac): it updates as it starts.";
  const kids = [h("div", { class: "upd-icon", "aria-hidden": "true" }, "↻"),
    h("h2", { id: "upd-t" }, going ? "Updating the Closet…" : "An update is available"),
    h("p", { class: "gate-p" }, `${going ? "" : "A newer version of the Closet is out. "}${text}`),
    h("small", { class: "upd-ver" }, `Version ${a.version || "?"} → ${a.latest || "?"}`)];
  if (a.state === "error" && a.msg && !going) kids.push(h("small", { class: "siwc-err" }, a.msg));
  if (going) kids.push(h("div", { class: "siwc-wait" }, h("span", { class: "spin" }), h("span", { style: "flex:1" }, a.state === "restarting" ? "Starting again…" : "Updating…")));
  else if (here && a.auto && a.state !== "waiting") kids.push(h("button", { class: "siwc", onclick: () => run(async () => {
    upd.asked = a.latest; upd.busy = true; renderUpdate();
    try { await api("POST", "/api/update"); } catch (e) { upd.asked = ""; throw e; } finally { upd.busy = false; renderUpdate(); }
  }) }, "Update now"));
  kids.push(h("button", { class: "txt-btn gate-x", onclick: later }, going ? "Hide" : "Later"));
  upd.dlg.replaceChildren(h("div", { class: "gate-card" }, ...kids));
}
const sinceTxt = (iso) => { if (!iso) return "not yet"; const m = Math.round((Date.now() - new Date(iso)) / 60000); return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`; };
function updateRows() {
  const a = S.info?.app; if (!a) return [];
  const line = { checking: "Looking for a newer version…", updating: a.msg || "Updating…", restarting: "Updated. Starting again…", waiting: a.msg, error: a.msg, yours: a.msg, ready: a.msg, off: a.msg || "Updates are off on this computer." }[a.state]
    || (a.msg || `Up to date${a.version ? " · version " + a.version : ""}`);
  const btn = h("button", { class: "small-btn", disabled: ["checking", "updating", "restarting"].includes(a.state), onclick: () => run(async () => { btn.disabled = true; btn.textContent = "Looking…"; const r = await api("POST", "/api/update"); if (r.update?.state === "current") toast("You have the newest version", "ok", "✓"); }) }, "Check now");
  return [h("p", { class: "group-t" }, "Updates"),
    h("div", { class: "group" }, h("div", { class: "cell" }, h("span", { style: "flex:1;padding:10px 0" }, a.auto ? "The Closet updates itself" : "Updates",
      h("small", { style: "display:block;color:var(--label2);font-size:13px" }, `${line}.${a.state === "off" && !a.checkedAt ? "" : ` Checked ${sinceTxt(a.checkedAt)}.`}`.replace("..", ".").replace("….", "…"), a.last?.state === "updated" ? ` Last updated ${sinceTxt(a.last.at)}.` : "")), btn)),
    h("p", { class: "hint" }, (a.auto ? "New versions come in by themselves, within about 20 minutes, while nothing is running. " : "") + "Your clothes, photos, numbers and sign-ins stay exactly as they are through an update: they live in their own folder, and a copy of the inventory file is saved before each one.")];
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
    if (o.status !== "sold" && it.status === "sold") me?.play([["wow", 450], ["laugh", 1500], ["proud", 1100]]);
    if (o.status !== "sold" && it.status === "sold") toast(`Sold on ${PLATFORM[it.sold?.where]?.name || "elsewhere"} · ${it.title || it.serial}`, "ok", "💸");
    for (const p of PLATFORMS) if (o.platforms[p].state !== "live" && it.platforms[p].state === "live") toast(`Live on ${PLATFORM[p].name}`, "ok", "✓");
    if (o.ai?.state === "working" && it.ai?.state === "done") toast(`Filled in by ${it.ai.by || "AI"}`, "ok", "✦");
    // the AI sign-in ended while it worked: the pop-up says so (once), and fills it in after signing in
    if (o.ai?.state === "working" && it.ai?.state === "error" && it.ai.need === "ai") needSignIn("ai", "fill this in", () => fillNow(it.id));
    if (o.review?.state === "working" && it.review?.state === "error" && it.review.need === "ai") needSignIn("ai", "look at this listing", () => askAI(it));
  }
  // a shop read finished: what came in
  for (const p of PLATFORMS) {
    const a = prev.info?.imports?.[p], b = next.info?.imports?.[p];
    if (a && b && ["waiting", "working"].includes(a.state) && b.state === "done" && (b.added || b.linked)) toast(`Brought in ${b.added + b.linked} from ${PLATFORM[p].name}`, "ok", "↓");
    else if (a && b && ["waiting", "working"].includes(a.state) && ["needs", "error"].includes(b.state)) toast(b.msg, "bad");
  }
  // a marketplace sign-in window closed: say how it went (the server read the helper's answer)
  for (const p of PLATFORMS) {
    const a = prev.info?.platforms?.[p]?.signin, b = next.info?.platforms?.[p]?.signin;
    if (b && b.state !== "working" && (!a || a.at !== b.at || a.state === "working")) {
      toast(b.msg, b.state === "signed-in" ? "ok" : "bad");
      if (b.state === "signed-in") gateDone(p); else if (gate.kind === p) gate.waiting = false;
    }
    // a marketplace signed the Closet out (found while posting, reading or taking down): ask to sign in again, once
    if (next.info?.platforms?.[p]?.signedOut && !prev.info?.platforms?.[p]?.signedOut && !gate.dlg?.open) needSignIn(p, "keep your listings up to date");
  }
  if (gate.dlg?.open && gate.kind !== "ai") queueMicrotask(renderGateSoon);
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
  const cells = [["Items", t.all ?? 0, `${t.listed ?? 0} listed`], ["Listed value", usd(t.listedValue, 0), "at your prices"], ["Sold this month", usd(t.month, 0), `after fees · ${t.sold ?? 0} sold in all`], ["Profit", usd(t.profit, 0), "after fees and what you paid", t.profit > 0]];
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
  // Autopilot's price-cut questions (Settings › Autopilot › Price cuts: Ask me)
  for (const it of S.items.filter((i) => i.cutAsk && !i.cutAsk.dismissed && i.status === "listed" && Number(i.price) === Number(i.cutAsk.from)).slice(0, 3)) {
    const c = it.cutAsk;
    out.push(h("div", { class: "alert wide" }, h("span", { class: "dot" }), h("p", null, `Cut ${it.title || it.serial} to ${usd(c.price)}?`,
      h("small", null, `${String(c.why || "").replace(/\.$/, "")}. ${c.pct}% less than ${usd(c.from)}. ${S.settings.auto?.prices !== false ? "Your live listings change with it." : ""}`)),
      h("div", { class: "alert-act" },
        h("button", { class: "small-btn fill", onclick: () => run(async () => { await api("POST", `/api/closet/items/${it.id}/cut`, { price: c.price }); toast(`Price is now ${usd(c.price)}`, "ok", "✓"); }) }, `Cut to ${usd(c.price)}`),
        h("button", { class: "small-btn", onclick: () => run(() => api("POST", `/api/closet/items/${it.id}/cut`, { dismiss: true })) }, "Not now"),
        h("button", { class: "small-btn", onclick: () => openItem(it.id, "insights") }, "Why"))));
  }
  for (const u of S.unmatched || []) {
    const name = PLATFORM[u.where]?.name || "a marketplace";
    // the likely items first (the Closet's guesses, then items listed on that marketplace), then the rest
    const open = S.items.filter((i) => i.status !== "sold");
    const rank = (i) => (u.candidates?.includes(i.id) ? 0 : i.platforms[u.where]?.state === "live" ? 1 : i.status === "listed" ? 2 : 3);
    open.sort((a, b) => rank(a) - rank(b) || (u.candidates || []).indexOf(a.id) - (u.candidates || []).indexOf(b.id));
    const guess = u.candidates?.[0];
    const pick = h("select", { "aria-label": "Which item sold" }, h("option", { value: "" }, "Pick the item that sold…"),
      ...open.map((i) => h("option", { value: i.id, selected: guess === i.id }, `${guess === i.id ? "Best guess: " : ""}${i.title || "Untitled"} · ${i.serial}`)));
    if (u.page) { // the daily read found a listing page that says sold, or is gone: one tap to confirm
      const it = S.items.find((i) => i.id === u.candidates?.[0]);
      if (!it) continue;
      out.push(h("div", { class: "alert bad unmatched" }, h("span", { class: "dot" }), h("p", null, u.page === "sold" ? `Sold on ${name}? ${it.title || it.serial}` : `${name} listing gone: ${it.title || it.serial}`,
        h("small", null, u.page === "sold" ? `Its ${name} page says sold. Check your ${name} app, then confirm: the Closet then shows where to take it down.` : `Its ${name} page isn't there any more: it sold, or it was taken down. Check your ${name} app.`)),
        h("div", { class: "alert-act" },
          h("button", { class: "small-btn fill", onclick: () => run(() => api("POST", `/api/closet/unmatched/${encodeURIComponent(u.id)}`, { itemId: it.id })) }, "Yes, it sold"),
          h("button", { class: "small-btn", onclick: () => run(() => api("POST", `/api/closet/unmatched/${encodeURIComponent(u.id)}`, { dismiss: true })) }, "No"),
          h("button", { class: "small-btn", onclick: () => openItem(it.id) }, "Open"))));
      continue;
    }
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
    if (has) return h("div", { class: "alert" }, h("span", { class: "dot" }), h("p", null, "Sign in to ChatGPT or Claude", h("small", null, "Then new items get their title, brand, description and price by themselves.")), h("button", { class: "small-btn fill", onclick: () => needSignIn("ai") }, "Sign in"));
    return null; // ChatGPT is in: the empty closet below says "Add item"
  }
  return h("div", { class: "start" }, h("b", null, "Get started"),
    h("ol", null,
      h("li", null, h("span", null, h("b", null, "Sign in to ChatGPT or Claude"), h("small", null, "So it can read the tags and write each listing. Once: it stays signed in.")), h("button", { class: "small-btn fill", onclick: () => needSignIn("ai") }, "Sign in")),
      h("li", null, h("span", null, h("b", null, "Add your first item"), h("small", null, touch ? "Tap Add item at the bottom and take or choose a photo." : "Click Add item at the bottom and choose photos of a piece.")), h("button", { class: "small-btn", onclick: () => addBtn.click() }, "Add item")),
      h("li", null, h("span", null, h("b", null, "Already selling?"), h("small", null, "Sign in to Depop, Grailed or Vinted, and what you have up there comes in by itself, photos and all.")), h("button", { class: "small-btn", onclick: () => { openSettings(); setTimeout(() => $("#marketplaces")?.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" }), 450); } }, "Sign in"))));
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
      ...(ui.filter !== "all" ? [h("button", { class: "small-btn", onclick: () => setFilter("all") }, "Show all items")] : [])]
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
for (const inp of [$("#cam"), $("#lib")].filter(Boolean)) inp.addEventListener("change", () => { const f = [...inp.files]; if (f.length && inp.id === "cam") sfx("shutter"); inp.value = ""; closeMenu(); if (f.length) addItem(f); });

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
// role: what the photos show (item: the piece, its background comes off; flaw or tag: kept as taken)
async function upload(id, files, role = "item") {
  for (const f of files) {
    try { await api("POST", `/api/closet/items/${id}/photos${role !== "item" ? "?role=" + role : ""}`, await shrink(f), "image/jpeg"); sfx("pop"); }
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
    // no AI connected: the sign-in pop-up opens once, and the item says "Sign in to ChatGPT or Claude to fill this in"
    if (S.settings.autoFill !== false && S.info?.ai?.ready) await api("POST", `/api/closet/items/${item.id}/fill`, {}).catch((e) => e.data?.need === "ai" ? needSignIn("ai", "fill this in", () => fillNow(item.id)) : toast(e.message, "bad"));
    // no AI yet: say so once, with the way to sign in (the item also says it, calmly)
    else if (S.settings.autoFill !== false && !gate.askedAI) { gate.askedAI = true; needSignIn("ai", "fill this in", () => fillNow(item.id)); }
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
  if (sheet.hidden) { sfx("open"); opener = document.activeElement; sheet.hidden = false; scrim.hidden = false; sheet.classList.remove("out"); scrim.classList.remove("out"); document.body.style.overflow = "hidden"; ui.closing = false; }
  if (ui.sheet !== kind) { body.scrollTop = 0; sheet.scrollTop = 0; } // a new view starts at its top (the scroller is shared)
  ui.sheet = kind;
  // the sheet itself takes the focus (no ring on Done every time); Tab goes on from its top
  setTimeout(() => { if (!sheet.contains(document.activeElement)) sheet.focus({ preventScroll: true }); }, 50);
}
function closeSheet(fromHistory = false) {
  if (sheet.hidden || (ui.closing && !fromHistory)) return;
  // it added history steps: go back over them; the Back event (route) closes it
  if (!fromHistory && depth()) { ui.closing = true; history.go(-depth()); setTimeout(() => { if (ui.closing && !sheet.hidden) { ui.closing = false; closeSheet(true); } }, 600); return; }
  ui.closing = true; sfx("close");
  if (!fromHistory && location.hash) history.replaceState(null, "", location.pathname + location.search);
  ui.sheet = null; ui.open = null; flushPhotoRemovals(); setTimeout(freshCode, 500);
  const done = () => { sheet.hidden = true; scrim.hidden = true; body.replaceChildren(); document.body.style.overflow = ""; sheet.style.transform = ""; ui.closing = false; opener?.focus?.({ preventScroll: true }); };
  if (reduced) return done();
  sheet.classList.add("out"); scrim.classList.add("out");
  setTimeout(done, 340);
}
scrim.onclick = () => closeSheet();
addEventListener("keydown", (e) => {
  if (sheet.hidden) return;
  if (e.key === "Escape") { if (document.querySelector("dialog[open]")) return; /* the pop-up closes itself */ e.preventDefault(); if (body.querySelector(".ph-menu")) return closePhotoMenu(); closeSheet(); return; }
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
// tab: "details" (the item itself) or "insights" (how it's doing); a new item opens on Details, the same one keeps its tab
function openItem(id, tab = null) {
  if (ui.open !== id) { ui.slide = 0; ui.tab = "details"; }
  if (tab) ui.tab = tab;
  ui.open = id;
  go(`#item/${id}${ui.tab === "insights" ? "/insights" : ""}`);
  body.replaceChildren(); showSheet("item"); buildItem();
}
let built = null; // the item sheet's parts: { gallery, ai, fields, price, plats, log } and the Insights cards (ins)
function buildItem() {
  const it = item(); if (!it) return closeSheet();
  const parts = {
    gallery: h("div"), thumbs: h("div", { class: "thumbs" }), phint: h("div"), serial: h("div"), ai: h("div"), fields: h("div"), price: h("div"), plats: h("div"), actions: h("div"), log: h("div"),
    platsT: h("p", { class: "group-t anchor" }, "Marketplaces"), ins: h("div", { class: "insights" }),
  };
  const tabs = h("div", { class: "sh-tabs", role: "tablist", "aria-label": "Show" }, h("span", { class: "sh-pill", "aria-hidden": "true" }),
    [["details", "Details"], ["insights", "Insights"]].map(([t, label]) => h("button", { role: "tab", "data-t": t, onclick: () => setTab(t) }, label)));
  const detail = h("div", { class: "detail", role: "tabpanel" },
    h("div", { class: "detail-left" }, parts.gallery, parts.thumbs, parts.phint, parts.serial),
    h("div", null, parts.ai, parts.fields, parts.price, parts.platsT, parts.plats, parts.actions, h("p", { class: "group-t" }, "History"), parts.log));
  built = { id: it.id, parts, sig: {}, tabs, detail };
  body.replaceChildren(head(it.title || "Untitled", h("button", { class: "txt-btn danger", onclick: () => removeItem(it.id) }, "Delete"), null, it.serial), tabs, detail, parts.ins);
  buildFields(it, parts.fields);
  buildInsights(parts.ins);
  showTab();
  patchItem(true);
}
// Details | Insights: both are built once; the hidden one isn't redrawn until it shows (its signatures are cleared)
function setTab(t) {
  if (!built || ui.tab === t) return;
  ui.tab = t; go(`#item/${built.id}${t === "insights" ? "/insights" : ""}`);
  showTab(); body.scrollTo({ top: 0, behavior: "auto" }); patchItem();
}
function showTab() {
  const on = ui.tab === "insights" ? "insights" : "details";
  built.tabs.dataset.on = on;
  for (const b of built.tabs.querySelectorAll("button")) b.setAttribute("aria-selected", String(b.dataset.t === on));
  built.detail.hidden = on !== "details"; built.parts.ins.hidden = on !== "insights";
  if (on === "insights") { closePhotoMenu(); for (const k of Object.keys(built.sig)) if (k.startsWith("i-")) delete built.sig[k]; }
}
// from Insights to a place in Details: a field to fill in, Marketplaces, the AI card
function goDetails(target, focus = null) {
  setTab("details");
  requestAnimationFrame(() => { target?.scrollIntoView({ block: focus ? "center" : "start", behavior: reduced ? "auto" : "smooth" }); focus?.focus({ preventScroll: true }); });
}
function changedPart(name, v) { const s = JSON.stringify(v); if (built.sig[name] === s) return false; built.sig[name] = s; return true; }
function patchItem(first = false) {
  const it = item();
  if (!it) { closeSheet(); return; }
  if (ui.sheet !== "item") return;
  if (!built || built.id !== it.id) return buildItem();
  const P = built.parts;
  // typing a photo's note: the gallery (and the menu the box is in) waits until the box is left
  const noting = document.activeElement?.matches?.(".ph-menu input");
  if (!noting && changedPart("gallery", it.photos.map((p) => [p.id, p.cut, p.v, roleOf(p), p.note]).concat(it.cover, it.title, it.ai?.state, it.condition, it.status, S.info?.cutout?.local, S.info?.ai?.ready, removing.size))) renderGallery(it, P);
  if (changedPart("serial", [it.serial, it.title])) { renderSerial(it, P.serial); const t = body.querySelector("#sheet-title .t"); if (t) t.textContent = it.title || "Untitled"; }
  if (changedPart("ai", [it.ai, it.photos.length, S.info?.ai?.ready])) renderAI(it, P.ai);
  patchFields(it, first);
  if (changedPart("price", [it.price, it.estimate, it.cost, it.floor, it.status, it.sold])) renderPrice(it, P.price);
  if (changedPart("plats", [it.platforms, it.status, S.info.platforms, S.info.windows, readyCheck(it).ok])) renderPlats(it, P.plats, P.actions);
  if (changedPart("log", it.log.length)) P.log.replaceChildren(h("ul", { class: "group log" }, it.log.slice(-8).reverse().map((l) => h("li", null, h("span", null, l.what), h("time", { datetime: l.at }, ago(l.at))))));
  if (ui.tab === "insights") patchInsights(it);
}

// photos the user just removed: hidden at once, deleted for good after a few seconds unless Undo is pressed
const removing = new Map(); // photo id → { itemId, timer }
// leaving or reloading the page: removals still waiting for Undo go through now
addEventListener("pagehide", () => { for (const [pid, r] of removing) { clearTimeout(r.timer); fetch(`/api/closet/items/${r.itemId}/photos/${pid}`, { method: "DELETE", keepalive: true }).catch(() => {}); } removing.clear(); });
function flushPhotoRemovals() { for (const [pid, r] of removing) { clearTimeout(r.timer); api("DELETE", `/api/closet/items/${r.itemId}/photos/${pid}`, undefined).catch(() => {}); } removing.clear(); }
const shownPhotos = (it) => orderedPhotos(it).filter((p) => !removing.has(p.id));
// what a photo can show: the + menu, the photo menu and the hints use these words
const PHOTO_KINDS = [["item", "Photos of the piece", "Front, back, details"], ["flaw", "Wear or a flaw", "Stains, holes, pilling, close up"], ["tag", "Tags and labels", "Brand, size, care tag"]];
const ROLE_SHORT = { flaw: "Flaw", tag: "Tag" };
// a file picker for one kind of photo, opened inside the click (a picker opened later is blocked)
function pickPhotos(id, role = "item") {
  const inp = h("input", { type: "file", accept: "image/*", multiple: true, hidden: true });
  inp.addEventListener("change", () => { const f = [...inp.files]; inp.remove(); if (f.length) upload(id, f, role); });
  inp.addEventListener("cancel", () => inp.remove());
  document.body.append(inp); inp.click();
}
function renderGallery(it, P) {
  const reopen = ui.phMenu; // a menu that was open stays open over the new thumbnails
  closePhotoMenu();
  const ph = shownPhotos(it);
  if ((ui.slide || 0) >= ph.length) ui.slide = Math.max(0, ph.length - 1);
  const slides = h("div", { class: "slides" }, ph.length ? ph.map((p) => {
    const role = roleOf(p);
    const raw = h("img", { class: "rawimg" + (p.cut === true ? " hidden" : ""), src: photoUrl(p, "raw"), alt: p.cut === true ? "" : role === "item" ? it.title || "Item photo" : `${PHOTO_ROLE_LABEL[role]}${p.note ? ": " + p.note : ""}` });
    const s = h("div", { class: "slide" + (p.cut === "working" ? " cutting" : "") }, raw);
    if (p.cut === true) {
      const cut = h("img", { class: "cutimg hidden", src: photoUrl(p, "cut"), alt: it.title || "Item photo" });
      cut.onload = () => requestAnimationFrame(() => { if (!s.classList.contains("show-raw")) cut.classList.remove("hidden"); });
      s.append(cut);
    }
    // a flaw or tag photo says what it shows (kept as taken on purpose: never "Remove background again")
    if (role !== "item") s.append(h("span", { class: "role-chip " + role, title: p.note || "" }, h("b", null, ROLE_SHORT[role]), p.note ? h("span", null, p.note) : null));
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
      p && p.cut === false && roleOf(p) === "item" ? h("button", { class: "chip-btn", title: p.cutMsg || "", onclick: () => run(() => api("POST", `/api/closet/items/${it.id}/photos/${p.id}/cut`, {})) }, "Remove background again") : null].filter(Boolean));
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
  // a thumbnail: shows that photo and offers "Make cover / Move / Remove" (no hidden × that deletes at once); flaw and
  // tag photos wear their kind where the cover says "Cover"
  const addBtn_ = ph.length < 12 ? h("button", { class: "thumb add", title: "Add photos: the piece, a flaw, or the tags", "aria-label": "Add photos", "aria-haspopup": "menu", onclick: (e) => addMenu(it, e.currentTarget) }, "+") : null;
  P.thumbs.replaceChildren(...ph.map((p, i) => { const role = roleOf(p);
    return h("button", { class: "thumb" + (i === (ui.slide || 0) ? " on" : ""), "aria-label": `Photo ${i + 1}${role !== "item" ? ` (${PHOTO_ROLE_LABEL[role].toLowerCase()})` : i === 0 ? " (cover)" : ""}: options`, "aria-haspopup": "menu",
      onclick: (e) => { ui.slide = i; slides.scrollTo({ left: i * slides.clientWidth, behavior: reduced ? "auto" : "smooth" }); photoMenu(it, p, i, ph, e.currentTarget); } },
    h("img", { src: photoUrl(p), alt: "" }), role !== "item" ? h("span", { class: "cover-tag " + role }, ROLE_SHORT[role]) : i === 0 && ph.length > 1 ? h("span", { class: "cover-tag" }, "Cover") : null); }),
    addBtn_);
  // one gentle nudge under the thumbnails: the tags first (buyers and the AI both use them), then wear on a worn piece
  const has = (r) => it.photos.some((p) => roleOf(p) === r);
  const nudge = !ph.length || it.status === "sold" || ph.length >= 12 ? null
    : !has("tag") ? ["tag", "Add a photo of the tags: buyers trust it, and the AI reads the size from it.", "Add tags"]
    : ["good", "fair"].includes(it.condition) && !has("flaw") ? ["flaw", "Show any wear up close: buyers trust you more for it.", "Add a close-up"] : null;
  P.phint.replaceChildren(...(nudge ? [h("div", { class: "ph-hint" }, h("span", null, nudge[1]), h("button", { class: "small-btn", onclick: () => pickPhotos(it.id, nudge[0]) }, nudge[2]))] : []));
  if (reopen === "add" && addBtn_) addMenu(it, addBtn_, false);
  else if (reopen) { const i = ph.findIndex((p) => p.id === reopen); if (i >= 0) photoMenu(it, ph[i], i, ph, P.thumbs.children[i], false); }
}
function closePhotoMenu() { body.querySelector(".ph-menu")?.remove(); ui.phMenu = null; }
// the + thumbnail: which kind of photo to add (each opens the picker and adds them as that kind)
function addMenu(it, anchor, focus = true) {
  if (ui.phMenu === "add" && focus) return closePhotoMenu();
  closePhotoMenu(); ui.phMenu = "add";
  const m = h("div", { class: "ph-menu kinds", role: "menu", "aria-label": "Add photos" },
    PHOTO_KINDS.map(([role, t, sub]) => h("button", { role: "menuitem", class: "kind " + role, onclick: () => { closePhotoMenu(); pickPhotos(it.id, role); } }, h("b", null, t), h("small", null, sub))),
    h("button", { role: "menuitem", class: "kind-cancel", onclick: closePhotoMenu }, "Cancel"));
  anchor.closest(".thumbs").after(m);
  if (focus) m.querySelector("button")?.focus({ preventScroll: true });
}
function photoMenu(it, p, i, ph, anchor, focus = true) {
  closePhotoMenu(); ui.phMenu = p.id;
  const role = roleOf(p);
  const saveOrder = (order) => run(() => api("PATCH", `/api/closet/items/${it.id}`, { photoOrder: [...order, ...it.photos.map((x) => x.id).filter((x) => !order.includes(x))], cover: order[0] }));
  const patchPhoto = (b) => run(() => api("PATCH", `/api/closet/items/${it.id}/photos/${p.id}`, b));
  const ids = ph.map((x) => x.id);
  const move = (to) => { const o = ids.slice(); o.splice(i, 1); o.splice(to, 0, p.id); ui.slide = to; closePhotoMenu(); saveOrder(o); };
  const item_ = (label, fn, cls = "") => h("button", { role: "menuitem", class: cls, onclick: fn }, label);
  // what the photo shows: the server takes the background off a piece, and leaves a flaw or tag as taken
  const kind = h("div", { class: "ph-row" }, h("span", null, "This photo shows"),
    h("div", { class: "seg-mini", role: "group", "aria-label": "This photo shows" }, [["item", "The piece"], ["flaw", "A flaw"], ["tag", "A tag"]].map(([r, t]) =>
      h("button", { "aria-pressed": String(r === role), onclick: () => { if (r !== role) patchPhoto({ role: r }).then(() => toast(r === "item" ? "Now a photo of the piece: removing its background" : `Now a ${r} photo, kept as taken`, "ok", "✓")); } }, t))));
  // a one-line note for a flaw or tag photo: the AI reads it, and buyers see what it shows
  const note = role === "item" ? null : h("input", { class: "ph-note", type: "text", maxlength: NOTE_MAX, value: p.note || "", enterkeyhint: "done", autocomplete: "off",
    placeholder: role === "flaw" ? "What's the flaw? e.g. small stain on the left cuff" : "Anything to note? e.g. size L, 80% cotton", "aria-label": role === "flaw" ? "What's the flaw" : "A note about this tag",
    onkeydown: (e) => { if (e.key === "Enter") { e.preventDefault(); note.blur(); } },
    onchange: () => patchPhoto({ note: note.value }).then((r) => { if (r) toast("Note saved", "ok", "✓"); }),
    onblur: () => setTimeout(() => patchItem(), 0) }); // a live update held back while typing comes in now
  const m = h("div", { class: "ph-menu", role: "menu" },
    kind, note,
    role !== "item" ? null : i > 0 ? item_("Make cover photo", () => move(0)) : h("p", null, "This is the cover photo: buyers see it first."),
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
  if (focus) m.querySelector(".seg-mini button[aria-pressed='true']")?.focus({ preventScroll: true });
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
    box.replaceChildren(h("div", { class: "ai done calm" }, h("p", null, "Sign in to ChatGPT or Claude to fill this in", h("small", null, "It reads the tags and writes the title, brand, description and a price. Or type them in yourself below.")), h("button", { class: "small-btn fill", onclick: () => needSignIn("ai", "fill this in", () => fillNow(it.id)) }, "Sign in")));
  } else if (a.state === "error") box.replaceChildren(h("div", { class: "ai err" }, h("p", null, "Couldn't fill this in", h("small", null, a.msg)), h("button", { class: "small-btn", onclick: () => fillNow(it.id) }, "Fill in again")));
  else if (a.state === "done") box.replaceChildren(h("div", { class: "ai done" }, h("span", { class: "orb", style: "background:linear-gradient(135deg,var(--purple),var(--blue))" }, "✦"), h("p", null, `Filled in by ${a.by || "AI"} ${ago(a.at)}`, a.notes ? h("small", null, a.notes) : null), h("button", { class: "small-btn", title: "Fill in again (what you typed yourself stays)", onclick: () => fillNow(it.id) }, "Fill in again")));
  else box.replaceChildren(it.photos.length ? h("div", { class: "ai done" }, h("p", null, `Fill in with ${aiName(S.info.ai.provider)}`, h("small", null, "Title, brand, origin, description and a researched price.")), h("button", { class: "small-btn fill", onclick: () => fillNow(it.id) }, "Fill in")) : h("div"));
}
const fillNow = (id) => runSigned(() => api("POST", `/api/closet/items/${id}/fill`, {}), "fill this in", () => fillNow(id));

// fields: built once, values patched in place so typing is never interrupted
const F = [
  ["brand", "Brand", "text"], ["category", "Category", "select", CATEGORIES.map((c) => [c, CATEGORY_LABEL[c]])], ["subcategory", "Type", "text"], ["size", "Size", "text"],
  ["condition", "Condition", "select", CONDITIONS.map((c) => [c, CONDITION_LABEL[c]])], ["color", "Colour", "text"], ["material", "Material", "text"], ["origin", "Made in", "text"],
  ["gender", "For", "select", GENDERS.map((g) => [g, GENDER_LABEL[g]])], ["era", "Decade", "text", null, "e.g. 90s, Y2K"],
];
const savingFields = new Map();
function buildFields(it, box) {
  // while a save is on its way, a redraw from the server (which still has the old value) leaves that field alone
  const save = async (k, v, cell) => {
    const key = it.id + ":" + k, mark = {}; savingFields.set(key, mark);
    try { await api("PATCH", `/api/closet/items/${it.id}`, { [k]: v }); cell?.classList.add("saved"); setTimeout(() => cell?.classList.remove("saved"), 1400); }
    catch (e) { toast(e.message, "bad"); }
    finally { setTimeout(() => { if (savingFields.get(key) === mark) savingFields.delete(key); }, 400); }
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
    if (document.activeElement === el || el.value === String(v) || savingFields.has(it.id + ":" + k)) continue;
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
  // the lowest price you'd take: Insights never suggests a cut below it (nor below what you paid, after fees)
  const floor = moneyInput({ value: it.floor, label: "The lowest price you'd take, in dollars", placeholder: "optional", onSave: patch("floor") });
  kids.push(h("div", { class: "group", style: "margin-top:14px;box-shadow:none;background:var(--fill2)" }, h("div", { class: "cell edit" }, h("label", null, "You paid"), h("span", { class: "unit pre" }, "$"), cost),
    it.status !== "sold" ? h("div", { class: "cell edit wide-l" }, h("label", null, "Lowest you'd take"), h("span", { class: "unit pre" }, "$"), floor) : null));
  box.replaceChildren(h("div", { class: "price-card" }, kids));
}
const MODE_LABEL = { assist: "Fills it in, you press Post", auto: "Posts for me", kit: "Post it yourself (copy & paste)" };
function renderPlats(it, box, actions) {
  const info = S.info.platforms || {}, ready = readyCheck(it), sold = it.status === "sold";
  const postOne = (p) => run(async () => { const r = await api("POST", `/api/closet/items/${it.id}/publish`, { platforms: [p] }); showResults(it, r.results); askSignIns(it, r.results, postOne); });
  const signIn = (p) => needSignIn(p, `post it on ${PLATFORM[p].name}`, () => postOne(p));
  box.replaceChildren(h("div", { class: "group" }, PLATFORMS.map((p) => {
    const s = it.platforms[p], mode = info[p]?.mode || "assist", name = PLATFORM[p].name;
    const btns = [];
    // the button does what's needed next, in words (never a bare "Try again" when a sign-in is what's missing)
    if (!sold && ["off", "error", "removed", "needs"].includes(s.state)) {
      if (mode === "kit") btns.push(h("button", { class: "small-btn" + (s.state === "off" ? "" : " fill"), disabled: !ready.ok, onclick: () => openKit(it.id, p) }, "Post it yourself"));
      else if (s.state === "needs" && s.need === "signin" && S.info.windows) btns.push(h("button", { class: "small-btn fill", onclick: () => signIn(p) }, `Sign in to ${name}`));
      else if (s.state === "needs" && (s.need === "computer" || s.need === "blocked")) btns.push(h("button", { class: "small-btn fill", disabled: !ready.ok, onclick: () => openKit(it.id, p) }, "Post it yourself"));
      else btns.push(h("button", { class: "small-btn", disabled: !ready.ok, onclick: () => postOne(p) }, s.state === "off" ? "Post" : "Try again"));
    }
    if (!sold && ["error", "needs", "review"].includes(s.state) && !s.url) btns.push(h("button", { class: "txt-btn", title: `Stop asking about ${name} for this item`, onclick: () => run(() => api("POST", `/api/closet/items/${it.id}/platform/${p}`, { state: "off" })) }, "Skip"));
    if (!sold && s.state === "review" && mode === "kit") btns.push(h("button", { class: "small-btn fill", onclick: () => openKit(it.id, p) }, "Post it yourself"));
    if (s.state === "live" && s.url) btns.push(h("a", { class: "small-btn", href: s.url, target: "_blank", rel: "noreferrer" }, "View"));
    if (s.state === "live" && s.priceDue != null && !/^Changing the price/.test(s.msg || "")) btns.push(h("button", { class: "small-btn fill", onclick: () => run(() => api("POST", `/api/closet/items/${it.id}/platform/${p}`, { state: "live", price: s.priceDue })) }, "I changed it"));
    if (s.state === "delist") btns.push(s.url ? h("a", { class: "small-btn fill", href: s.url, target: "_blank", rel: "noreferrer", onclick: async (e) => {
        // on the Closet's computer: the helper deletes it (Depop, Grailed); else it opens in the signed-in window; if
        // that can't, the link opens here
        if (!S.info.windows || s.openFailed) return;
        e.preventDefault();
        if (mode !== "kit" && !/Press Take down to open/.test(s.msg || "")) {
          try { await api("POST", `/api/closet/items/${it.id}/takedown/${p}`, {}); return toast(`Taking it down on ${name}…`, "ok", "↓"); }
          catch (err) { if (err.data?.need === "signin") return needSignIn(p, `take it down on ${name}`, () => run(async () => { await api("POST", `/api/closet/items/${it.id}/takedown/${p}`, {}); toast(`Taking it down on ${name}…`, "ok", "↓"); })); }
        }
        api("POST", `/api/closet/items/${it.id}/open/${p}`, {}).then(() => toast(`Opening your ${name} listing on this computer…`, "ok", "↗"))
          .catch((err) => { toast(`${err.message} Opening the listing here instead.`, "bad"); window.open(s.url, "_blank", "noreferrer"); });
      } }, s.downAt ? "Take down now" : "Take down") : null,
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
    askSignIns(it, r.results, (p) => run(async () => { const r2 = await api("POST", `/api/closet/items/${it.id}/publish`, { platforms: [p] }); showResults(it, r2.results); }));
  });
}
function soldSheet(it) {
  let where = PLATFORMS.find((p) => it.platforms[p].state === "live") || "elsewhere"; // never posted: it sold somewhere else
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
      if (n == null) { price.focus(); return toast("Type what it sold for first", "bad"); }
      const ok = await run(async () => { await api("POST", `/api/closet/items/${it.id}/sold`, { where, price: n }); return true; });
      if (ok) backTo(it.id);
    } }, "Mark sold"));
}
async function removeItem(id) {
  const it = S.items.find((i) => i.id === id);
  if (!confirm(`Delete ${it?.serial} “${it?.title || "Untitled"}” and its photos? Listings already up stay up.`)) return;
  if ((await run(() => api("DELETE", `/api/closet/items/${id}`, undefined))) !== undefined) sfx("trash");
  closeSheet();
}

// ------------------------------------------------------------------ Insights: how the item is doing, and what to change
// The rules are in web/insights.js (pure, and the tests cover them); this only draws them. Each card redraws when its own
// numbers change (changedPart "i-…"); the boxes you type views and likes into are built once and patched in place.
// Charts are hand-drawn SVG: one colour per marketplace (--viz-1..3, checked for colour blindness in light and dark),
// thin marks, a hover read-out, and every number also in words or a "See the numbers" list.
const svgEl = (tag, attrs, ...kids) => { const n = document.createElementNS(SVGNS, tag); for (const [k, v] of Object.entries(attrs || {})) if (v != null && v !== false) n.setAttribute(k, v); for (const k of kids.flat(9)) if (k != null && k !== false) n.append(k instanceof Node ? k : document.createTextNode(String(k))); return n; };
const plural = (n, w) => `${n.toLocaleString("en-US")} ${w}${n === 1 ? "" : "s"}`;
const shortDate = (iso) => new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
const VIZ = { depop: 1, grailed: 2, vinted: 3 }; // a marketplace keeps its colour in every chart
// round axis steps: 1, 2 or 5 × 10ⁿ
const niceStep = (span, n = 4) => { const raw = Math.max(span / n, 1e-9), p = 10 ** Math.floor(Math.log10(raw)), f = raw / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p; };
// labels in one row: pushed apart so none overlap, kept inside a..b (→ each with its left edge)
function spread(labels, a, b) {
  const L = labels.map((l) => ({ ...l, w: l.text.length * 6.4 + 6 })).sort((p, q) => p.x - q.x);
  for (const l of L) l.left = Math.min(Math.max(a, l.x - l.w / 2), b - l.w);
  for (let i = 1; i < L.length; i++) L[i].left = Math.max(L[i].left, L[i - 1].left + L[i - 1].w);
  for (let i = L.length - 1; i >= 0; i--) L[i].left = Math.max(a, Math.min(L[i].left, (i === L.length - 1 ? b : L[i + 1].left) - L[i].w));
  return L;
}
// a ring meter: share 0-1 filled, on a faint track of the same colour; it fills in once when drawn
function ring(share, tone, label) {
  const r = 19, c = 2 * Math.PI * r, k = Math.max(0, Math.min(1, share || 0));
  const fill = svgEl("circle", { cx: 24, cy: 24, r, class: "ring-fill", transform: "rotate(-90 24 24)" });
  fill.style.strokeDasharray = `${reduced ? c * k : 0} ${c}`;
  if (!reduced) requestAnimationFrame(() => requestAnimationFrame(() => { fill.style.strokeDasharray = `${c * k} ${c}`; }));
  return svgEl("svg", { viewBox: "0 0 48 48", class: "ring " + tone, role: "img", "aria-label": label }, svgEl("circle", { cx: 24, cy: 24, r, class: "ring-track" }), fill);
}
const fill = (box, ...kids) => box.replaceChildren(...kids.flat(9).filter((k) => k != null && k !== false)); // replaceChildren would print "null"
const cardW = (card) => Math.max(240, Math.round(card.clientWidth - 32)); // a chart's width: its card's, less the padding
async function setPrice(it, price) {
  const old = it.price;
  const ok = await run(async () => { await api("PATCH", `/api/closet/items/${it.id}`, { price }); return true; });
  if (ok) toast(`Price is now ${usd(price)}`, "ok", "✓", { label: "Undo", fn: () => run(() => api("PATCH", `/api/closet/items/${it.id}`, { price: old })) });
}
async function setTitle(it, title) {
  const old = it.title;
  const ok = await run(async () => { await api("PATCH", `/api/closet/items/${it.id}`, { title }); return true; });
  if (ok) toast("New title saved", "ok", "✓", { label: "Undo", fn: () => run(() => api("PATCH", `/api/closet/items/${it.id}`, { title: old })) });
}
const askAI = (it) => runSigned(() => api("POST", `/api/closet/items/${it.id}/review`, {}), "look at this listing", () => askAI(it));

function buildInsights(box) {
  const sec = (title) => { const card = h("div", { class: "ins-card" }); return { el: h("section", { class: "ins-sec" }, h("p", { class: "group-t" }, title), card), card }; };
  const tiles = h("div", { class: "tiles" });
  const I = { glance: { el: h("section", { class: "ins-sec" }, h("p", { class: "group-t" }, "At a glance"), tiles), card: tiles },
    todo: sec("What to do now"), price: sec("Price against similar pieces"), views: sec("Views and likes"), checks: sec("Why it might not be selling"),
    ai: sec("Ask AI for a deeper look"), record: sec("Your track record"), history: sec("Price history") };
  I.views.chart = h("div"); I.views.form = h("div", { class: "stat-form" }); I.views.check = h("div");
  I.views.card.append(I.views.chart, I.views.form, I.views.check);
  box.setAttribute("role", "tabpanel");
  fill(box, I.glance.el, h("div", { class: "ins-cols" }, h("div", null, I.todo.el, I.price.el, I.views.el), h("div", null, I.checks.el, I.ai.el, I.record.el, I.history.el)));
  built.ins = I;
}
function patchInsights(it) {
  const I = built.ins; if (!I) return;
  const ins = insights(it, { now: Date.now(), items: S.items });
  if (changedPart("i-glance", [ins.stage, ins.days.listed, ins.engagement, ins.score, ins.stats, it.sold, ins.price])) insGlance(it, ins, I.glance.card);
  if (changedPart("i-todo", [ins.suggestion, ins.tips, ins.live, ins.price])) insTodo(it, ins, I.todo.card);
  if (changedPart("i-price", [ins.comps, ins.price, ins.suggestion, ins.floor, ins.breakEven, it.floor, ins.market, it.status, it.soldComps, cardW(I.price.card)])) insPrice(it, ins, I.price.card);
  insViews(it, ins, I.views);
  I.checks.el.hidden = it.status === "sold"; // sold: nothing is holding it back any more
  if (changedPart("i-checks", [ins.checks, ins.price, it.status])) insChecks(it, ins, I.checks.card);
  I.ai.el.hidden = it.status === "sold" && it.review?.state !== "done";
  if (changedPart("i-ai", [it.review, S.info?.ai?.ready, S.info?.ai?.provider, it.title, it.price, it.status])) insAI(it, I.ai.card);
  if (changedPart("i-record", [ins.record, ins.days.listed, ins.stage, it.brand, it.category])) insRecord(it, ins, I.record.card);
  if (changedPart("i-history", [ins.history, ins.season, it.status, cardW(I.history.card)])) insHistory(it, ins, I.history.card);
}

// 1 · at a glance: days on the market, views, likes, and the listing's health (or what it sold for)
function insGlance(it, ins, box) {
  const d = ins.days.listed, E = ins.engagement, sold = it.status === "sold";
  const asOf = Object.values(ins.stats).map((s) => s.at).sort().at(-1);
  const tile = (viz, label, value, sub, extra = null, cls = "") => h("div", { class: "tile " + cls }, viz, h("div", { class: "tile-t" }, h("small", null, label), h("b", null, value), sub ? h("i", null, sub) : null, extra));
  const out = [];
  if (d == null) out.push(tile(null, "On the market", sold ? "Sold" : "Not listed yet", sold ? "" : "Days, views and likes count from when it's live.",
    sold ? null : h("button", { class: "small-btn fill", onclick: () => goDetails(built.parts.platsT) }, "Post it"), "wide"));
  else {
    const tone = d < RULES.typical ? "blue" : d < RULES.stale ? "orange" : "red";
    out.push(tile(ring(d / RULES.typical, tone, `${plural(d, "day")}; most pieces sell within ${RULES.typical} days`), sold ? "Sold after" : "On the market", plural(d, "day"),
      d <= RULES.typical ? "Most sell within about 3 weeks" : "Longer than most: about 3 weeks is usual"));
  }
  if (d != null || Object.keys(ins.stats).length) {
    out.push(tile(null, "Views", E.views == null ? "—" : E.views.toLocaleString("en-US"), E.views == null ? (sold ? "None added" : "Add them under Views and likes") : asOf ? `As of ${shortDate(asOf)}` : ""));
    out.push(tile(null, "Likes", E.likes == null ? "—" : E.likes.toLocaleString("en-US"),
      E.offers ? plural(E.offers, "offer") : E.likeRate != null ? `${Math.round(E.likeRate * 100)}% of viewers` : E.likes == null ? (sold ? "None added" : "Add them under Views and likes") : asOf ? `As of ${shortDate(asOf)}` : ""));
  }
  if (sold) {
    const first = it.prices?.[0]?.price || ins.price, off = it.sold?.price && first ? Math.round((1 - it.sold.price / first) * 100) : null;
    out.push(tile(null, "Sold for", usd(it.sold?.price), off > 0 ? `${off}% under the first price` : off != null ? "At the first price or more" : "", null, d == null ? "wide" : ""));
  } else {
    const fails = ins.checks.filter((c) => !c.ok).length, tone = ins.score >= 80 ? "green" : ins.score >= 50 ? "orange" : "red";
    out.push(tile(ring(ins.score / 100, tone, `Listing health ${ins.score} out of 100`), "Listing health", [String(ins.score), h("span", { class: "of" }, "/100")],
      fails ? `${plural(fails, "thing")} to improve` : "Nothing to fix", null, d == null ? "wide" : ""));
  }
  fill(box, ...out);
}

// 2 · what to do now: the one suggestion, and the button that does it
const tipList = (tips) => h("ul", { class: "tips" }, tips.map((t) => h("li", null, platMark(t.platform, "plogo sm"), h("span", null, t.text.replace(/^\w+: (.)/, (_, c) => c.toUpperCase())))));
function insTodo(it, ins, box) {
  const s = ins.suggestion, kids = [h("b", { class: "todo-t" }, s.title), s.why ? h("p", { class: "todo-why" }, s.why) : null];
  if ((s.action === "drop" || s.action === "raise") && s.price) {
    const p0 = ins.live[0] || "depop";
    kids.push(h("button", { class: "big-btn", onclick: () => setPrice(it, s.price) }, `Change price to ${usd(s.price)}`),
      h("p", { class: "hint c" }, `${Math.abs(s.pct)}% ${s.action === "drop" ? "less" : "more"} than now · you'd get ${usd(netOf(p0, s.price), 2)} on ${PLATFORM[p0].name}`));
  } else if (s.action === "offer" && s.price) {
    kids.push(h("button", { class: "big-btn", onclick: () => copy(String(s.price), "Offer price") }, `Copy ${usd(s.price)}`),
      h("p", { class: "ins-sub" }, "Then send it where it's live"), tipList(ins.tips));
  } else if (s.action === "list" && !ins.price) { // (not listed yet: the Post it button is in At a glance)
    const priceIn = built.parts.price.querySelector(".price-big input");
    kids.push(h("button", { class: "big-btn plain", onclick: () => goDetails(priceIn, priceIn) }, "Add a price"));
  }
  if (["hold", "drop", "raise", "floor"].includes(s.action) && ins.live.length) kids.push(h("details", { class: "more" }, h("summary", null, "How to do this on each marketplace"), tipList(ins.tips)));
  fill(box, ...kids);
}

// 3 · the price against similar pieces: one dollar axis; sold ones filled, ones for sale hollow, yours and the suggestion as lines
function insPrice(it, ins, box) {
  const m = ins.market, sold = it.status === "sold";
  if (!ins.comps.length && !m.soldMedian) {
    fill(box, h("p", { class: "ins-empty" }, sold ? "No price research was done for this one." : "No price research yet. Fill in with AI to research what similar pieces sold for."),
      sold ? null : h("button", { class: "small-btn", onclick: () => goDetails(built.parts.ai) }, "Go to Fill in"), sold ? null : compsRow(it));
    return;
  }
  const kids = [stripChart(it, ins, cardW(box))];
  if (m.soldMedian) kids.push(h("p", { class: "ins-line" }, "Similar pieces sold for about ", h("b", null, usd(m.soldMedian)), m.from === "grailed" ? ` (${m.soldCount} real sales on Grailed)` : m.soldCount ? ` (${m.soldCount} found)` : " (the AI's estimate)"));
  if (!sold) kids.push(compsRow(it));
  if (m.askMedian) kids.push(h("p", { class: "ins-line" }, "Ones still for sale ask about ", h("b", null, usd(m.askMedian)), ` (${m.askCount} found)`));
  if (ins.price && !sold) kids.push(h("p", { class: "ins-sub" }, `At ${usd(ins.price)} you'd get`), h("div", { class: "nets" }, PLATFORMS.map((p) => h("div", { class: "net", title: FEES[p].note }, h("small", null, `on ${PLATFORM[p].name}`), h("b", null, usd(ins.nets[p], 2))))));
  fill(box, ...kids);
}
// real sales on Grailed (server/comps.js): when they were looked up, the list, and Look again
function compsRow(it) {
  const c = it.soldComps || {}, working = c.state === "working";
  const say = working ? "Looking up what sold on Grailed…" : c.state === "error" ? c.msg : c.at ? `Grailed sales for “${c.query}”, ${ago(c.at)}` : "See what similar pieces really sold for on Grailed.";
  const list = c.items?.length ? h("details", { class: "more" }, h("summary", null, `${c.items.length} sold on Grailed`),
    h("ul", { class: "comps" }, c.items.map((x) => h("li", null, h("span", { class: "s", style: "flex:none" }, "Sold"),
      x.url ? h("a", { href: x.url, target: "_blank", rel: "noreferrer", style: "flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:inherit" }, x.title) : h("span", { style: "flex:1;min-width:0" }, x.title),
      x.size ? h("em", null, x.size) : null, h("b", null, usd(x.price)))))) : null;
  return h("div", null, h("div", { class: "read-row" }, working ? h("span", { class: "spin" }) : null, h("span", { class: "read-msg" + (c.state === "error" ? " bad" : "") }, say),
    h("button", { class: "small-btn", disabled: working, onclick: () => run(() => api("POST", `/api/closet/items/${it.id}/comps`, {})) }, working ? "Looking…" : c.at ? "Look again" : "Look it up")), list);
}
function stripChart(it, ins, W) {
  const m = ins.market, s = ins.suggestion, sold = it.status === "sold";
  const dots = ins.comps.map((c) => ({ v: Number(c.price), sold: !!c.sold, c })).sort((a, b) => a.v - b.v);
  const sugg = ["drop", "raise", "offer"].includes(s.action) && s.price && s.price !== ins.price ? s.price : null;
  const band = m.low && m.high && m.high > m.low ? [m.low, m.high] : null;
  const lowest = ins.floor, lowWord = it.floor && Number(it.floor) >= (ins.breakEven || 0) ? "Your lowest" : "Covers your cost";
  const vals = [...dots.map((d) => d.v), ins.price, sugg, lowest, ...(band || [])].filter((v) => v > 0);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  if (hi - lo < 10) { lo -= 5; hi += 5; }
  const step = niceStep(hi - lo, W < 420 ? 3 : 5); lo = Math.max(0, Math.floor(lo / step) * step); hi = Math.ceil(hi / step) * step;
  const L = 14, R = W - 14, x = (v) => L + ((v - lo) / (hi - lo)) * (R - L);
  const Y = 60, AX = 92, H = lowest ? 134 : 116;
  const soldD = dots.filter((d) => d.sold), askD = dots.filter((d) => !d.sold), rng = (l) => (l.length > 1 ? `from ${usd(l[0].v)} to ${usd(l.at(-1).v)}` : `at ${usd(l[0].v)}`);
  const said = [soldD.length ? `${soldD.length} similar sold ${rng(soldD)}.` : "", askD.length ? `${askD.length} for sale ${rng(askD)}.` : "", band ? `Usual range ${usd(band[0])} to ${usd(band[1])}.` : "",
    ins.price ? `Yours: ${usd(ins.price)}.` : "", sugg ? `Suggested: ${usd(sugg)}.` : "", lowest ? `${lowWord}: ${usd(lowest)}.` : ""].filter(Boolean).join(" ");
  const svg = svgEl("svg", { class: "viz strip", viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: "img", "aria-label": "Prices of similar pieces. " + said });
  if (band) svg.append(svgEl("rect", { class: "band", x: x(band[0]), y: Y - 18, width: x(band[1]) - x(band[0]), height: 36, rx: 8 }, svgEl("title", null, `Usual range: ${usd(band[0])} to ${usd(band[1])}`)));
  svg.append(svgEl("line", { class: "axis", x1: L, x2: R, y1: AX, y2: AX }));
  for (let v = lo; v <= hi + 1e-9; v += step) svg.append(svgEl("line", { class: "tick", x1: x(v), x2: x(v), y1: AX, y2: AX + 4 }),
    svgEl("text", { class: "tick-l", x: x(v), y: AX + 17, "text-anchor": v === lo ? "start" : v >= hi - 1e-9 ? "end" : "middle" }, usd(v, 0)));
  if (lowest) svg.append(svgEl("line", { class: "floor", x1: x(lowest), x2: x(lowest), y1: AX - 8, y2: AX + 8 }),
    ...spread([{ x: x(lowest), text: `${lowWord} ${usd(lowest)}` }], 0, W).map((l) => svgEl("text", { class: "floor-l", x: l.left, y: H - 4 }, l.text)));
  const marks = [ins.price && { v: ins.price, cls: "yours", text: `${sold ? "Listed at" : "Yours"} ${usd(ins.price)}` }, sugg && { v: sugg, cls: "sugg", text: `${s.action === "offer" ? "Offer" : "Try"} ${usd(sugg)}` }].filter(Boolean);
  for (const mk of marks) svg.append(svgEl("line", { class: "mark " + mk.cls, x1: x(mk.v), x2: x(mk.v), y1: 21, y2: AX }));
  for (const l of spread(marks.map((mk) => ({ ...mk, x: x(mk.v) })), 0, W)) svg.append(svgEl("text", { class: "mark-l " + l.cls, x: l.left, y: 13 }, l.text));
  // pieces at nearly the same price stack up and down instead of hiding each other
  const placed = [];
  for (const d of dots) {
    const px = x(d.v), lane = [0, -1, 1, -2, 2].find((k) => !placed.some((o) => o.k === k && Math.abs(o.x - px) < 11)) ?? 0;
    placed.push({ k: lane, x: px });
    svg.append(svgEl("g", { class: "dot " + (d.sold ? "sold" : "ask") }, svgEl("circle", { class: "hit", cx: px, cy: Y + lane * 11, r: 11 }), svgEl("circle", { cx: px, cy: Y + lane * 11, r: d.sold ? 5 : 4.5 }),
      svgEl("title", null, `${d.c.title}: ${usd(d.v)}, ${d.sold ? "sold" : "for sale"}${d.c.where ? " on " + d.c.where : ""}`)));
  }
  const key = (cls, text) => h("span", { class: "key" }, h("i", { class: "k-" + cls }), text);
  return h("div", { class: "viz-box" }, svg,
    h("div", { class: "viz-legend" }, soldD.length ? key("sold", "Sold") : null, askD.length ? key("ask", "For sale") : null, band ? key("band", "Usual range") : null,
      ins.price ? key("yours", sold ? "Listed price" : "Your price") : null, sugg ? key("sugg", "Suggested") : null),
    dots.length ? h("details", { class: "more" }, h("summary", null, "See the list"), h("ul", { class: "comps" }, dots.map(({ c, v }) => h("li", null,
      h("span", { class: "cchip" + (c.sold ? " s" : "") }, c.sold ? "Sold" : "For sale"), c.url ? h("a", { class: "ctitle", href: c.url, target: "_blank", rel: "noopener noreferrer" }, c.title) : h("span", { class: "ctitle" }, c.title),
      c.where ? h("em", null, c.where) : null, h("b", null, usd(v)))))) : null);
}

// 4 · views and likes: a chart over time (once there are two days), and boxes to copy today's numbers into
function insViews(it, ins, V) {
  const sold = it.status === "sold", live = ins.live, series = ins.series;
  if (changedPart("i-vchart", [series, live, sold, cardW(V.card)])) {
    const pts = Object.values(series).flat(), days = new Set(pts.map((e) => e.at.slice(0, 10)));
    V.chart.replaceChildren(...(!pts.length ? [h("p", { class: "ins-empty" }, sold ? "No numbers were added while it was for sale." : live.length
        ? "No numbers yet. Copy them from your listing every few days, and a chart shows how it's going." : "Post it first. Then copy the views and likes your listing shows, and a chart shows how it's going.")]
      : days.size < 2 ? [h("div", { class: "stat-now" }, Object.entries(ins.stats).map(([p, v]) => h("div", null, platMark(p, "plogo sm"),
          h("span", { class: "sn-t" }, STAT_KEYS.filter((k) => Number.isFinite(v[k])).map((k) => plural(v[k], STAT_LABEL[k].toLowerCase().replace(/s$/, ""))).join(" · ")), h("time", null, shortDate(v.at))))),
        h("p", { class: "hint c" }, "Add the numbers again in a few days, and a chart shows the trend.")]
      : [lineCharts(series, cardW(V.card))]));
  }
  if (changedPart("i-vform", [live, sold])) {
    V.form.replaceChildren(...(sold || !live.length ? [] : [h("p", { class: "ins-sub" }, "What your listing shows today"),
      ...live.map((p) => {
        const inputs = STAT_KEYS.map((k) => h("input", { type: "text", inputmode: "numeric", autocomplete: "off", enterkeyhint: "done", placeholder: "0", "data-p": p, "data-k": k,
          "aria-label": `${PLATFORM[p].name} ${STAT_LABEL[k].toLowerCase()}`, onkeydown: (e) => { if (e.key === "Enter") { e.preventDefault(); saveStats(it.id, p, inputs); } } }));
        return h("div", { class: "stat-row" }, platMark(p, "plogo sm"), inputs.map((inp, i) => h("label", null, h("small", null, STAT_LABEL[STAT_KEYS[i]]), inp)),
          h("button", { class: "small-btn", onclick: () => saveStats(it.id, p, inputs) }, "Save"));
      }),
      h("p", { class: "hint c" }, "Depop shows likes; views only on boosted listings. Vinted shows favourites. Copy what your listing page shows.")]));
  }
  // the numbers saved last go back in the boxes, never under typing
  for (const inp of V.form.querySelectorAll("input[data-k]")) {
    const v = ins.stats[inp.dataset.p]?.[inp.dataset.k], s = v == null ? "" : String(v);
    if (document.activeElement !== inp && inp.dataset.v !== s) { inp.value = s; inp.dataset.v = s; }
  }
  // the helper can read them from the live listings, on the computer the Closet runs on
  const canRead = !!(S.info?.windows && !S.info?.cloud && !sold && live.some((p) => it.platforms[p].url));
  if (changedPart("i-vcheck", [canRead, it.statsCheck])) {
    const c = it.statsCheck, working = c?.state === "working";
    V.check.replaceChildren(...(!canRead ? [] : [h("div", { class: "read-row" }, working ? h("span", { class: "spin" }) : null,
      h("span", { class: "read-msg" + (c?.state === "error" ? " bad" : "") }, c?.msg ? `${c.msg}${!working && c.at ? " · " + ago(c.at) : ""}` : S.settings.auto?.stats !== false ? "The Closet reads them from your live listings by itself once a day (Autopilot), or now:" : "Or let the Closet open your live listings on this computer and copy the numbers."),
      h("button", { class: "small-btn", disabled: working, onclick: () => run(() => api("POST", `/api/closet/items/${it.id}/stats/check`, {})) }, working ? "Reading…" : "Read them for me"))]));
  }
}
async function saveStats(id, p, inputs) {
  const b = { platform: p };
  for (const inp of inputs) if (inp.value.trim() !== "") b[inp.dataset.k] = inp.value.trim();
  const ok = await run(async () => { await api("POST", `/api/closet/items/${id}/stats`, b); return true; });
  if (ok) { toast(`Saved the ${PLATFORM[p].name} numbers`, "ok", "✓"); inputs.forEach((i) => i.blur()); }
}
// views and likes are different sizes: two small charts on their own scales, never one chart with two axes
function lineCharts(series, W) {
  const plats = PLATFORMS.filter((p) => series[p]?.length), all = plats.flatMap((p) => series[p]);
  const t0 = Math.min(...all.map((e) => Date.parse(e.at))), t1 = Math.max(...all.map((e) => Date.parse(e.at)));
  const metrics = ["views", "likes"].filter((k) => all.some((e) => Number.isFinite(e[k])));
  const two = W >= 520 && metrics.length > 1, cw = two ? Math.floor((W - 20) / 2) : W;
  return h("div", { class: "viz-box" },
    plats.length > 1 ? h("div", { class: "viz-legend" }, plats.map((p) => h("span", { class: "key" }, h("i", { class: `k-line v${VIZ[p]}` }), PLATFORM[p].name))) : null,
    h("div", { class: "multi" + (two ? " two" : "") }, metrics.map((k) => oneChart(k, plats, series, cw, t0, t1))),
    h("details", { class: "more" }, h("summary", null, "See the numbers"), h("table", { class: "viz-table" },
      h("thead", null, h("tr", null, h("th", null, "Day"), h("th", null, "Where"), STAT_KEYS.map((k) => h("th", null, STAT_LABEL[k])))),
      h("tbody", null, plats.flatMap((p) => series[p].map((e) => h("tr", null, h("td", null, shortDate(e.at)), h("td", null, PLATFORM[p].name), STAT_KEYS.map((k) => h("td", null, e[k] ?? "—")))))))));
}
function oneChart(k, plats, series, W, t0, t1) {
  const H = 128, L = 34, R = W - 40, T = 12, B = H - 24;
  const lines = plats.map((p) => [p, series[p].filter((e) => Number.isFinite(e[k]))]).filter(([, l]) => l.length);
  const max = Math.max(1, ...lines.flatMap(([, l]) => l.map((e) => e[k]))), step = niceStep(max, 3), top = Math.ceil(max / step) * step;
  const x = (iso) => (t1 === t0 ? (L + R) / 2 : L + ((Date.parse(iso) - t0) / (t1 - t0)) * (R - L)), y = (v) => B - (v / top) * (B - T);
  const word = STAT_LABEL[k].toLowerCase();
  const svg = svgEl("svg", { class: "viz line", viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: "img",
    "aria-label": `${STAT_LABEL[k]} over time. ` + lines.map(([p, l]) => `${PLATFORM[p].name}: ${l[0][k]} on ${shortDate(l[0].at)}, ${l.at(-1)[k]} on ${shortDate(l.at(-1).at)}.`).join(" ") });
  for (let v = 0; v <= top + 1e-9; v += step) svg.append(svgEl("line", { class: v ? "grid" : "axis", x1: L, x2: R, y1: y(v), y2: y(v) }), svgEl("text", { class: "tick-l", x: L - 6, y: y(v) + 4, "text-anchor": "end" }, Math.round(v).toLocaleString("en-US")));
  svg.append(svgEl("text", { class: "tick-l", x: L, y: H - 6 }, shortDate(new Date(t0).toISOString())), svgEl("text", { class: "tick-l", x: R, y: H - 6, "text-anchor": "end" }, shortDate(new Date(t1).toISOString())));
  const cross = svgEl("line", { class: "cross", x1: L, x2: L, y1: T, y2: B, opacity: 0 });
  svg.append(cross);
  const ends = lines.map(([p, l]) => ({ p, x: x(l.at(-1).at), y: y(l.at(-1)[k]), v: l.at(-1)[k] }));
  const crowded = ends.some((a, i) => ends.some((b, j) => j > i && Math.abs(a.y - b.y) < 13)); // labels that would collide: the legend and read-out carry them
  for (const [p, l] of lines) {
    if (l.length > 1) svg.append(svgEl("path", { class: `ln v${VIZ[p]}`, d: l.map((e, i) => `${i ? "L" : "M"}${x(e.at).toFixed(1)},${y(e[k]).toFixed(1)}`).join("") }));
  }
  for (const e of ends) { svg.append(svgEl("circle", { class: `end v${VIZ[e.p]}`, cx: e.x, cy: e.y, r: 4 })); if (!crowded) svg.append(svgEl("text", { class: "end-l", x: e.x + 8, y: e.y + 4 }, e.v.toLocaleString("en-US"))); }
  // the read-out: the nearest day, every marketplace's number on it
  const days = new Map();
  for (const [p, l] of lines) for (const e of l) { const d = e.at.slice(0, 10); if (!days.has(d)) days.set(d, { x: x(e.at), at: e.at, rows: [] }); days.get(d).rows.push([p, e[k]]); }
  const marks = [...days.values()], tip = h("div", { class: "viz-tip", hidden: true });
  svg.addEventListener("pointermove", (ev) => {
    const r = svg.getBoundingClientRect(), px = ((ev.clientX - r.left) * W) / r.width, m = marks.reduce((a, b) => (Math.abs(b.x - px) < Math.abs(a.x - px) ? b : a));
    cross.setAttribute("x1", m.x); cross.setAttribute("x2", m.x); cross.setAttribute("opacity", 1);
    tip.replaceChildren(h("small", null, shortDate(m.at)), ...m.rows.map(([p, v]) => h("div", null, h("i", { class: `k-line v${VIZ[p]}` }), h("b", null, v.toLocaleString("en-US")), ` ${word} · ${PLATFORM[p].name}`)));
    tip.hidden = false; tip.style.left = Math.min(Math.max((m.x / W) * r.width, 70), r.width - 70) + "px";
  });
  svg.addEventListener("pointerleave", () => { tip.hidden = true; cross.setAttribute("opacity", 0); });
  return h("div", { class: "viz-wrap" }, h("p", { class: "viz-t" }, STAT_LABEL[k]), svg, tip);
}

// 5 · why it might not be selling: what to fix first, each with the button that fixes it; what's fine folds away
const SEV = { high: "Matters most", medium: "Worth fixing", low: "Small thing" };
function insChecks(it, ins, box) {
  const P = built.parts, bad = ins.checks.filter((c) => !c.ok), good = ins.checks.filter((c) => c.ok);
  const btn = (label, fn) => h("button", { class: "small-btn", onclick: fn }, label);
  const fix = (f) => {
    if (!f) return null;
    if (f.do === "photo") return btn({ tag: "Add a tag photo", flaw: "Add a close-up" }[f.role] || "Add photos", () => pickPhotos(it.id, f.role || "item"));
    if (f.do === "field") { const el = () => P.fields.querySelector(`[data-f="${f.field}"]`); return btn({ title: "Edit the title", description: "Edit it", measurements: "Add them" }[f.field] || "Edit", () => goDetails(el(), el())); }
    if (f.do === "publish") return it.status === "sold" ? null : btn("Post it", () => goDetails(P.platsT));
    if (f.do === "price") return f.price && f.price !== ins.price ? btn(`Change to ${usd(f.price)}`, () => setPrice(it, f.price)) : null;
    if (f.do === "review") return btn("Ask AI", () => { askAI(it); built.ins.ai.el.scrollIntoView({ block: "start", behavior: reduced ? "auto" : "smooth" }); });
    return null; // relist: done on the marketplace itself, and the why says how
  };
  fill(box, 
    bad.length ? h("ul", { class: "checks" }, bad.map((c) => h("li", { class: "chk" }, h("span", { class: "sev " + c.severity, title: SEV[c.severity] }, h("span", { class: "sr" }, SEV[c.severity] + ": ")),
      h("div", { class: "chk-t" }, h("b", null, c.title), h("small", null, c.why)), fix(c.fix)))) : h("p", { class: "ins-empty" }, "Nothing obvious is holding it back."),
    good.length ? h("details", { class: "more" }, h("summary", null, `${plural(good.length, "thing")} look${good.length === 1 ? "s" : ""} good`),
      h("ul", { class: "checks ok" }, good.map((c) => h("li", { class: "chk" }, h("span", { class: "okmark", "aria-hidden": "true" }, "✓"), h("div", { class: "chk-t" }, h("b", null, c.title)))))) : null);
}

// 6 · the AI's deeper look: why it hasn't sold, a better title and price, photos to add, and the sales it found
const IMPACT = { high: "Big difference", medium: "Some difference", low: "Small difference" };
function insAI(it, box) {
  const r = it.review || {}, ready = !!S.info?.ai?.ready, name = ready ? aiName(S.info?.ai?.provider) : "AI";
  const ask = (label) => h("button", { class: "small-btn fill", onclick: () => askAI(it) }, label);
  const signIn = ready ? null : h("div", { class: "row-btns" }, h("small", null, "Sign in to ChatGPT or Claude first."), h("button", { class: "small-btn", onclick: () => needSignIn("ai", "look at this listing", () => askAI(it)) }, "Sign in"));
  if (r.state === "working") return fill(box, h("div", { class: "ai ins-ai" }, h("span", { class: "orb" }), h("p", null, `${name} is looking at the listing and similar sales: about a minute.`, h("small", null, "You can close this. It carries on, and the answer shows up here."))));
  if (r.state === "error") return fill(box, h("p", { class: "ins-line bad" }, r.msg || "That didn't work."), h("div", { class: "row-btns" }, ask("Try again")), signIn);
  if (r.state !== "done") return fill(box, h("p", { class: "ins-line" }, `${name} looks at your photos, words, price and numbers, searches for similar sales, and says what to change. About a minute.`), h("div", { class: "row-btns" }, ask(`Ask ${name}`)), signIn);
  const kids = [h("div", { class: "rv-head" }, h("small", null, `${r.by || name} looked ${ago(r.at)}`), ready ? h("button", { class: "txt-btn", onclick: () => askAI(it) }, "Ask again") : null)];
  if (r.summary) kids.push(h("p", { class: "rv-sum" }, r.summary));
  if (r.reasons?.length) kids.push(h("ul", { class: "rv-reasons" }, r.reasons.map((x) => h("li", null, h("div", { class: "rv-rt" }, h("b", null, x.title), h("span", { class: "pill imp-" + x.impact }, IMPACT[x.impact] || IMPACT.medium)),
    x.detail ? h("small", null, x.detail) : null, x.fix ? h("p", { class: "rv-fix" }, h("b", null, "Try: "), x.fix) : null))));
  if (r.title && r.title !== it.title) kids.push(h("div", { class: "rv-box" }, h("small", null, "A title with the words buyers search for"), h("b", null, r.title), h("button", { class: "small-btn", onclick: () => setTitle(it, r.title) }, "Use this title")));
  if (r.price && r.price !== Number(it.price) && it.status !== "sold") kids.push(h("div", { class: "rv-box" }, h("small", null, "A price to sell in about 2 weeks"), h("b", null, usd(r.price)), r.priceWhy ? h("p", null, r.priceWhy) : null,
    h("button", { class: "small-btn", onclick: () => setPrice(it, r.price) }, `Use ${usd(r.price)}`)));
  if (r.photos?.length) kids.push(h("p", { class: "ins-sub" }, "Photos to add"), h("ul", { class: "rv-photos" }, r.photos.map((t) => h("li", null, t))),
    it.status !== "sold" ? h("button", { class: "small-btn", onclick: () => { goDetails(built.parts.thumbs); const a = built.parts.thumbs.querySelector(".thumb.add"); if (a) addMenu(it, a); } }, "Add photos") : null);
  if (r.comps?.length) kids.push(h("p", { class: "ins-sub" }, "Similar listings it found"), h("ul", { class: "comps" }, r.comps.map((c) => h("li", null, h("span", { class: "cchip" + (c.sold ? " s" : "") }, c.sold ? "Sold" : "For sale"),
    c.url ? h("a", { class: "ctitle", href: c.url, target: "_blank", rel: "noopener noreferrer" }, c.title) : h("span", { class: "ctitle" }, c.title), c.where ? h("em", null, c.where) : null, h("b", null, usd(c.price))))));
  fill(box, ...kids);
}

// 7 · your track record: how long your own sales took (bars, against the usual 3 weeks), and how much under the first price
function insRecord(it, ins, box) {
  const R = ins.record, took = (r) => (r.days < 1 ? "the same day" : `in ${plural(r.days, "day")}`), off = (r) => (r.off == null ? "" : r.off > 0 ? `, about ${r.off}% under the first price` : ", at the first price or more");
  const cat = (CATEGORY_LABEL[it.category] || "pieces").toLowerCase();
  const groups = [R.brand && it.brand ? [`Your ${it.brand}`, R.brand, `Your ${it.brand} pieces sold ${took(R.brand)} on average${off(R.brand)} (${R.brand.n} sold).`] : null,
    R.category ? [`Your ${cat}`, R.category, `Your ${cat} sold ${took(R.category)} on average${off(R.category)} (${R.category.n} sold).`] : null,
    R.all ? ["All your sales", R.all, `All your pieces sold ${took(R.all)} on average${off(R.all)} (${R.all.n} sold).`] : null].filter(Boolean);
  if (!groups.length && R.sellThrough == null) return fill(box, h("p", { class: "ins-empty" }, "Sell a few pieces and your own numbers show up here."));
  const mine = ins.days.listed != null ? [it.status === "sold" ? "This piece" : "This piece so far", ins.days.listed] : null;
  const bars = [...(mine ? [mine] : []), ...groups.map(([l, r]) => [l, r.days])], max = Math.max(RULES.typical, ...bars.map(([, d]) => d)) * 1.08;
  const kids = [];
  if (groups.length) kids.push(h("p", { class: "ins-sub" }, "Days to sell"), h("ul", { class: "bars", role: "img", "aria-label": bars.map(([l, d]) => `${l}: ${plural(d, "day")}`).join("; ") + `. Most pieces sell within ${RULES.typical} days.` },
    bars.map(([l, d], i) => h("li", { class: i === 0 && mine ? "me" : "" }, h("span", { class: "bl" }, l), h("span", { class: "bt" }, h("i", { style: `width:${Math.max(1.5, (d / max) * 100)}%` }), h("em", null, plural(d, "day")),
      h("s", { style: `left:${(RULES.typical / max) * 100}%`, "aria-hidden": "true" }))))),
    h("p", { class: "hint c" }, h("span", { class: "k-ref", "aria-hidden": "true" }), " Most pieces sell within about 3 weeks"));
  kids.push(...groups.map(([, , t]) => h("p", { class: "ins-line" }, t)));
  if (R.sellThrough != null) kids.push(h("p", { class: "ins-line" }, `Of what you had on sale in the last 30 days, ${R.sellThrough}% sold.`));
  fill(box, ...kids);
}

// 8 · price history: a small step chart (the price holds until it changes) and the list, and the season
function insHistory(it, ins, box) {
  const Hs = ins.history, kids = [];
  if (Hs.length >= 2) kids.push(stepChart(Hs, it.status === "sold" && it.sold?.at ? it.sold.at : new Date().toISOString(), cardW(box)));
  if (!Hs.length) kids.push(h("p", { class: "ins-empty" }, "No price yet. Your price changes show up here."));
  else kids.push(h("ul", { class: "hist" }, Hs.slice().reverse().slice(0, 8).map((p, i, a) => {
    const prev = a[i + 1], ch = prev ? Math.round((p.price / prev.price - 1) * 100) : null;
    return h("li", null, h("time", { datetime: p.at }, shortDate(p.at)), h("b", null, usd(p.price)), ch ? h("span", { class: "pill " + (ch < 0 ? "down" : "up") }, `${ch > 0 ? "+" : "−"}${Math.abs(ch)}%`) : h("small", null, prev ? "" : "First price"));
  })));
  if (Hs.length === 1 && it.status !== "sold") kids.push(h("p", { class: "hint c" }, `No changes since ${shortDate(Hs[0].at)}.`));
  const S_ = ins.season;
  if (S_) { const v = /s$/.test(S_.what) ? "sell" : "sells"; kids.push(h("p", { class: "ins-line season" }, S_.inSeason ? `In season: ${S_.what.toLowerCase()} ${v} best ${S_.best}.` : `Out of season: ${S_.what.toLowerCase()} ${v} best ${S_.best}, so expect it to take longer.`)); }
  fill(box, ...kids);
}
function stepChart(Hs, endIso, W) {
  const H = 76, L = 8, R = W - 8, T = 18, B = H - 20, t0 = Date.parse(Hs[0].at), t1 = Math.max(Date.parse(endIso), Date.parse(Hs.at(-1).at) + 1);
  const ps = Hs.map((p) => p.price), lo = Math.min(...ps), hi = Math.max(...ps), pad = Math.max(1, (hi - lo) * 0.15);
  const x = (t) => L + ((t - t0) / (t1 - t0)) * (R - L), y = (v) => B - ((v - (lo - pad)) / (hi - lo + 2 * pad)) * (B - T);
  let d = "";
  Hs.forEach((p, i) => { const px = x(Date.parse(p.at)), py = y(p.price); d += i ? `H${px.toFixed(1)}V${py.toFixed(1)}` : `M${px.toFixed(1)},${py.toFixed(1)}`; });
  d += `H${R}`;
  const svg = svgEl("svg", { class: "viz step", viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: "img", "aria-label": "Price over time: " + Hs.map((p) => `${usd(p.price)} from ${shortDate(p.at)}`).join(", ") },
    svgEl("line", { class: "axis", x1: L, x2: R, y1: B + 6, y2: B + 6 }), svgEl("path", { class: "ln v1", d }),
    Hs.map((p) => svgEl("circle", { class: "end v1", cx: x(Date.parse(p.at)), cy: y(p.price), r: 4 }, svgEl("title", null, `${usd(p.price)} from ${shortDate(p.at)}`))),
    ...spread([{ x: x(t0), y: y(Hs[0].price), text: usd(Hs[0].price) }, { x: R, y: y(Hs.at(-1).price), text: usd(Hs.at(-1).price) }], 0, W).map((l) => svgEl("text", { class: "end-l", x: l.left, y: l.y - 8 }, l.text)),
    svgEl("text", { class: "tick-l", x: L, y: H - 2 }, shortDate(Hs[0].at)), svgEl("text", { class: "tick-l", x: R, y: H - 2, "text-anchor": "end" }, "Now"));
  return h("div", { class: "viz-box" }, svg);
}

// ------------------------------------------------------------------ post it yourself, by copy & paste (Vinted, or any marketplace by hand)
function openKit(id, p) { ui.open = id; ui.kit = p; go(`#item/${id}/kit/${p}`, true); body.replaceChildren(); delete body.dataset.kit; showSheet("kit"); renderKit(); }
function renderKit() {
  const it = item(); if (!it) return closeSheet();
  if (body.querySelector(".kit") && body.dataset.kit === it.id + ui.kit) return; // built; nothing a live update changes
  body.dataset.kit = it.id + ui.kit;
  const p = ui.kit, L = listingFor(p, it, { ref: S.settings.showRef !== false }), photos = postingPhotos(it, PLATFORM[p].photos); // the same choice automatic posting makes: flaw and tag photos stay in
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
  renderSettingsSoon(); renderGateSoon();
  const tick = async () => {
    if (!signin) return;
    await loadConnect();
    const c = connect.chatgpt || {};
    if (c.connected && c.plan) { stopSignin(); toast(`Signed in to ChatGPT${c.email ? " as " + c.email : ""}`, "ok", "✓"); gateDone("ai"); return; }
    if ((!c.pending && c.error) || Date.now() > signin.until) { const msg = c.error || "The sign-in timed out. Try again."; stopSignin(); toast(msg, "bad"); return; }
    if (!c.pending && !c.error && !c.connected) { stopSignin(); return; } // cancelled from another tab
    signin.timer = setTimeout(tick, 1000);
  };
  signin.timer = setTimeout(tick, 1000);
}
function stopSignin() { if (!signin) return; clearTimeout(signin.timer); try { if (signin.win && !signin.win.closed) signin.win.close(); } catch {} signin = null; renderSettingsSoon(); renderGateSoon(); }
const renderSettingsSoon = () => { if (ui.sheet === "settings") renderSettings(); };

// ------------------------------------------------------------------ "you aren't signed in yet" pop-up
// Opens when something needs a sign-in that's missing or has ended: an AI (ChatGPT or Claude) or a marketplace. It
// says so plainly, signs in right there, and then does what was asked (retry). Sign-ins last: ChatGPT's is refreshed
// by the Closet itself, a Claude key stays until it's removed, and each marketplace window keeps its own cookies.
const gate = { dlg: null, kind: null, why: "", retry: null, claude: false, waiting: false, askedAI: false };
function aiMark(k, cls = "ai-mark") {
  const L = AI_LOGOS[k], svg = document.createElementNS(SVGNS, "svg"), path = document.createElementNS(SVGNS, "path");
  svg.setAttribute("viewBox", L.box); svg.setAttribute("class", cls); svg.setAttribute("aria-hidden", "true");
  path.setAttribute("d", L.path); path.setAttribute("fill", k === "openai" ? "currentColor" : "#" + L.hex);
  if (k === "openai") path.setAttribute("fill-rule", "evenodd");
  svg.append(path); return svg;
}
function needSignIn(kind, why = "", retry = null, opts = {}) {
  if (!gate.dlg) {
    gate.dlg = h("dialog", { class: "gate", "aria-labelledby": "gate-t", onclose: () => Object.assign(gate, { kind: null, retry: null, waiting: false, claude: false }),
      onclick: (e) => { if (e.target === gate.dlg) closeGate(); } }); // a tap outside the card closes it
    document.body.append(gate.dlg);
  }
  const same = gate.kind === kind && gate.dlg.open;
  Object.assign(gate, { kind, why: why || (same ? gate.why : ""), retry: retry || (same ? gate.retry : null), claude: !!opts.claude || (same && gate.claude), waiting: same && gate.waiting });
  renderGate();
  if (!gate.dlg.open) { try { gate.dlg.showModal(); } catch { gate.dlg.setAttribute("open", ""); } }
}
function closeGate() { if (gate.dlg?.open) gate.dlg.close(); }
// signed in: close, say so, and do what was asked
function gateDone(kind) {
  if (gate.kind !== kind || !gate.dlg?.open) return;
  const retry = gate.retry; gate.retry = null; closeGate();
  if (retry) setTimeout(retry, 400);
}
const renderGateSoon = () => { if (gate.dlg?.open) renderGate(); };
function renderGate() {
  if (!gate.dlg) return;
  gate.dlg.replaceChildren(h("div", { class: "gate-card" }, ...(gate.kind === "ai" ? gateAI() : gateMarket(gate.kind))));
}
const gateWhy = (fallback) => gate.why ? `To ${gate.why}, ` : fallback;
function gateAI() {
  const c = connect.chatgpt || {}, onComputer = phone?.here === "computer", ended = !!(c.broken || (c.connected && !c.plan));
  const out = [h("div", { class: "gate-logos" }, h("span", { class: "gl oa" }, aiMark("openai")), h("span", { class: "gl cl" }, aiMark("claude"))),
    h("h2", { id: "gate-t" }, ended ? "Your ChatGPT sign-in has ended" : "You aren't signed in to an AI yet"),
    h("p", { class: "gate-p" }, ended ? `${gateWhy("")}sign in to ChatGPT again, or connect Claude. You stay signed in after that.`
      : `${gateWhy("")}the Closet needs ChatGPT or Claude. Sign in once and it stays signed in.`.replace(/^t/, "T"))];
  out.push(signin ? h("div", { class: "siwc-wait" }, h("span", { class: "spin" }), h("span", { style: "flex:1" }, "Sign in to ChatGPT in the window that opened…"),
      h("button", { class: "txt-btn", onclick: () => signin.win?.focus?.() }, "Show"), h("button", { class: "txt-btn", onclick: stopSignin }, "Cancel"))
    : h("button", { class: "siwc", disabled: !onComputer, onclick: signInChatGPT }, aiMark("openai", "siwc-mark"), "Continue with ChatGPT"));
  out.push(h("small", { class: "siwc-foot" }, onComputer ? "Uses your ChatGPT Plus or Pro plan. No extra bill." : "ChatGPT signs in on the computer the Closet runs on. On this phone, connect Claude instead."));
  out.push(h("div", { class: "gate-or" }, h("span", null, "or")));
  out.push(h("button", { class: "siwc claude", "aria-expanded": String(gate.claude), onclick: () => { gate.claude = !gate.claude; renderGate(); if (gate.claude) gate.dlg.querySelector(".ck-in")?.focus(); } },
    aiMark("claude", "siwc-mark"), connect.claude ? "Claude is connected" : "Connect Claude"));
  if (gate.claude) out.push(claudeSteps());
  out.push(h("button", { class: "txt-btn gate-x", onclick: closeGate }, "Not now"));
  return out;
}
// Claude: Anthropic doesn't let other apps sign in with a Claude.ai plan, so the allowed way is a Claude Console key,
// made in a minute and kept until it's removed (checked with Anthropic before it's saved)
function claudeSteps() {
  const err = h("small", { class: "siwc-err", hidden: true });
  const input = h("input", { class: "ck-in", type: "password", placeholder: "Paste the key: sk-ant-…", autocomplete: "off", spellcheck: "false", "aria-label": "Claude API key",
    onkeydown: (e) => { if (e.key === "Enter") save(); },
    // a whole key pasted in: connect straight away, no button to find
    oninput: () => { if (/^sk-ant-[A-Za-z0-9_-]{30,}$/.test(input.value.trim()) && !btn.disabled) save(); } });
  const btn = h("button", { class: "small-btn fill", onclick: () => save() }, "Connect");
  async function save() {
    const v = input.value.trim(); if (!v) return input.focus();
    btn.disabled = true; btn.textContent = "Checking…"; err.hidden = true;
    try { const r = await api("POST", "/api/settings/claude", { value: v }); input.value = ""; toast(r.msg, "ok", "✓"); await loadConnect(); gateDone("ai"); }
    catch (e) { err.textContent = e.message; err.hidden = false; btn.disabled = false; btn.textContent = "Connect"; }
  }
  return h("div", { class: "ck-steps" },
    h("ol", null,
      h("li", null, h("a", { href: "https://platform.claude.com/keys/api-keys", target: "_blank", rel: "noopener noreferrer", onclick: () => setTimeout(() => input.focus(), 0) }, "Open the Claude Console ↗"), " and sign in (Google works)."),
      h("li", null, "Press ", h("b", null, "Create key"), ", name it Closet, and copy it."),
      h("li", null, "Paste it here. It connects by itself:")),
    h("div", { class: "ck-row" }, input, btn), err,
    h("small", { class: "ck-foot" }, "Anthropic bills the key a few cents an item. On Claude Max or Ultra? Your plan may include monthly API credits: claude.ai › Settings › Billing. Why not your Claude.ai sign-in? Anthropic allows that only in its own apps, so a key is the allowed way."));
}
function gateMarket(p) {
  const name = PLATFORM[p].name, pi = S.info?.platforms?.[p] || {}, si = pi.signin, working = si?.state === "working" || gate.waiting, out = pi.signedOut;
  const kids = [h("div", { class: "gate-logos" }, platMark(p, "plogo gate-pl")),
    h("h2", { id: "gate-t" }, out ? `${name} signed you out` : `You aren't signed in to ${name} yet`),
    h("p", { class: "gate-p" }, `${gateWhy("")}the Closet uses its own ${name} window, signed in to your account. Sign in once there: it stays signed in for as long as ${name} allows.`.replace(/^t/, "T")),
    p === "vinted" ? h("p", { class: "gate-p sm" }, "You still post on Vinted yourself (its rules ban listing apps). Signing in lets the Closet read your listings' views and likes.") : null,
    h("p", { class: "gate-p sm" }, `If ${name} asks, tick “Remember me”. Your password goes only to ${name}.`)];
  if (!S.info?.windows) kids.push(h("p", { class: "gate-p warn" }, "The window opens on the computer the Closet runs on, so sign in from there."));
  kids.push(working ? h("div", { class: "siwc-wait" }, h("span", { class: "spin" }), h("span", { style: "flex:1" }, `Sign in to ${name} in the window that opened on your computer, then close that window.`))
    : h("button", { class: "siwc plat", style: `--c:${PLATFORM[p].color}`, disabled: !S.info?.windows, onclick: () => run(async () => {
        gate.waiting = true; renderGate();
        try { const r = await api("POST", `/api/closet/signin/${p}`, {}); toast(r.msg, "ok", "↗"); }
        catch (e) { gate.waiting = false; renderGate(); throw e; }
      }) }, `Sign in to ${name}`));
  if (si && !working && si.state !== "signed-in" && si.msg) kids.push(h("small", { class: "siwc-err" }, si.msg));
  kids.push(h("button", { class: "txt-btn gate-x", onclick: closeGate }, "Not now"));
  return kids;
}
// after Post: the first marketplace that needs a sign-in opens the pop-up (then it posts there)
function askSignIns(it, results, postOne) {
  const p = (results || []).find((r) => r.need === "signin")?.platform;
  if (p) needSignIn(p, `post it on ${PLATFORM[p].name}`, () => postOne(p));
}
// run(fn), but a missing AI sign-in opens the pop-up instead of a red toast
async function runSigned(fn, why, retry) {
  try { return await fn(); }
  catch (e) { if (e.data?.need === "ai") return needSignIn("ai", why, retry); toast(e.message, "bad"); }
}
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
      signin ? h("div", { class: "siwc-wait" }, h("span", { class: "spin" }), h("span", { style: "flex:1" }, "Sign in to ChatGPT in the window that opened…"), h("button", { class: "txt-btn", onclick: () => { signin.win?.focus?.(); } }, "Show"), h("button", { class: "txt-btn", onclick: stopSignin }, "Cancel"))
        : h("button", { class: "siwc", disabled: !onComputer, onclick: signInChatGPT }, aiMark("openai", "siwc-mark"), "Continue with ChatGPT"),
      h("small", { class: "siwc-foot" }, onComputer ? "Next, OpenAI's window lets you continue with Google, Apple, Microsoft or your e-mail." : "Do this once on the computer the Closet runs on. Your phone uses it after that."),
      c.error || c.broken ? h("small", { class: "siwc-err" }, c.error || "The ChatGPT sign-in has ended. Sign in again.") : null,
      h("div", { class: "gate-or" }, h("span", null, "or")),
      h("button", { class: "siwc claude", onclick: () => needSignIn("ai", "", null, { claude: true }) }, aiMark("claude", "siwc-mark"), connect.claude ? "Claude is connected" : "Connect Claude")));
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
  return out;
}

// ------------------------------------------------------------------ settings
function openSettings() { go("#settings"); body.replaceChildren(); showSheet("settings"); renderSettings(); loadConnect(); }
$("#open-settings").onclick = () => openSettings();
const copy = async (text, what) => { try { await navigator.clipboard.writeText(text); toast(`${what} copied`, "ok", "✓"); } catch { const t = h("textarea", { style: "position:fixed;opacity:0" }, text); document.body.append(t); t.select(); document.execCommand("copy"); t.remove(); toast(`${what} copied`, "ok", "✓"); } };
// the phone link: only on the computer the Closet runs on (a phone just sees that it's in)
const CUT_MAX_UI = 20; // server/closet.js CUT_MAX
// Autopilot: what the Closet does by itself while it runs (server/closet.js tick()), and messages to your phone (ntfy)
function autopilotGroup() {
  const a = S.settings.auto || {}, I = S.info || {}, ai = aiName(I.ai?.provider), ran = I.auto?.statsAt;
  const sw = (label, sub, key, on, disabled = false) => h("div", { class: "cell" }, h("span", { style: "flex:1;padding:10px 0" }, label, h("small", { style: "display:block;color:var(--label2);font-size:13px" }, sub)),
    h("label", { class: "switch" }, h("input", { type: "checkbox", "aria-label": label, checked: !!on, disabled, onchange: (e) => run(() => api("POST", "/api/closet/settings", key === "autoFill" ? { autoFill: e.target.checked } : { auto: { [key]: e.target.checked } })) }), h("i")));
  const per = h("select", { "aria-label": "Looks a day", onchange: () => run(() => api("POST", "/api/closet/settings", { auto: { reviewsPerDay: Number(per.value) } })) },
    ...[1, 2, 3, 5, 10].map((n) => h("option", { value: n, selected: n === (a.reviewsPerDay ?? 2) }, `${n} a day`)));
  const topic = h("input", { type: "text", value: a.notify || "", placeholder: "closet-…", autocomplete: "off", autocapitalize: "off", spellcheck: "false", "aria-label": "ntfy topic" });
  const saveTopic = () => run(async () => { await api("POST", "/api/closet/settings", { auto: { notify: topic.value.trim() } }); toast(topic.value.trim() ? "Saved" : "Phone messages off", "ok", "✓"); });
  const make = () => { topic.value = "closet-" + Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => "abcdefghjkmnpqrstuvwxyz23456789"[b % 31]).join(""); topic.focus(); };
  return [
    h("p", { class: "group-t" }, "Autopilot · works while the Closet is on"),
    h("div", { class: "group" },
      sw("Fill in new items by themselves", `${ai} writes the title, description and price a few seconds after the photos, and again after a new tag or wear photo (until it's listed).`, "autoFill", S.settings.autoFill !== false),
      sw("Read views and likes every day", I.windows ? `Opens each live listing once a day, without a window, saves its numbers, and tells you if a listing page says sold.${ran ? " Last read " + new Date(ran).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" }) + "." : ""}` : "Needs the Closet running on a computer. Here, type the numbers in on each item's Insights.", "stats", a.stats !== false && I.windows, !I.windows),
      sw(`${ai} looks at slow listings`, `After two weeks without a sale, ${ai} looks at the photos, price and numbers and says what to change. Each item at most once a week.${I.auto?.reviewsToday ? ` ${I.auto.reviewsToday} today.` : ""}`, "review", a.review !== false),
      h("div", { class: "cell" }, h("span", { style: "flex:1" }, "Looks at most"), per),
      sw("Look up what really sold on Grailed", "After the AI fills an item in, and weekly while it's for sale: real Grailed sales of the same brand and kind, read without signing in. Insights uses them first.", "comps", a.comps !== false),
      h("div", { class: "cell" }, h("span", { style: "flex:1;padding:10px 0" }, "Price cuts", h("small", { style: "display:block;color:var(--label2);font-size:13px" },
        a.cuts === "auto" ? `Makes the cut Insights suggests by itself: after a week listed and a week since the last change, at most ${CUT_MAX_UI}% at once, never under your lowest price. You get a message each time.` : a.cuts === "off" ? "Insights still suggests cuts; nothing is asked or changed." : "When Insights suggests a cut, the home screen (and your phone) asks: one tap to cut.")),
        h("select", { "aria-label": "Price cuts", onchange: (e) => run(() => api("POST", "/api/closet/settings", { auto: { cuts: e.target.value } })) },
          ...[["ask", "Ask me"], ["auto", "By itself"], ["off", "Off"]].map(([v, l]) => h("option", { value: v, selected: (a.cuts || "ask") === v }, l)))),
      a.cuts === "auto" ? h("div", { class: "cell" }, h("span", { style: "flex:1" }, "Cuts at most"), h("select", { "aria-label": "Cuts a day", onchange: (e) => run(() => api("POST", "/api/closet/settings", { auto: { cutsPerDay: Number(e.target.value) } })) },
        ...[1, 2, 3, 5, 10].map((n) => h("option", { value: n, selected: n === (a.cutsPerDay ?? 3) }, `${n} a day`)))) : null,
      sw("Change prices on live listings too", I.windows ? "When the price changes here, the Closet changes it on Depop and Grailed in a small window. Vinted: it tells you the price to type there, unless Vinted prices too is on." : "Needs the Closet running on a computer. Here, it tells you the new price to type on each marketplace.", "prices", a.prices !== false && I.windows, !I.windows),
      sw("Bring in new listings", I.windows ? "Listings you post on Depop or Grailed themselves come in once a day, with their photos. Vinted: when you press Bring in my listings." : "Needs the Closet running on a computer.", "importDaily", a.importDaily !== false && I.windows, !I.windows),
      sw("Vinted prices too", I.windows ? "Changes the price on Vinted the same way. Vinted's rules ban outside tools and it can suspend accounts it catches, so this is your call." : "Needs the Closet running on a computer.", "vintedPrices", !!a.vintedPrices && a.prices !== false && I.windows, !I.windows || a.prices === false),
      sw("Take sold items down everywhere else", I.windows ? "When something sells, it comes down on Depop and Grailed by itself 10 minutes later (time to undo a mistaken sale). Vinted you take down yourself." : "Needs the Closet running on a computer.", "takeDown", a.takeDown !== false && I.windows, !I.windows)),
    h("p", { class: "group-t" }, "Messages on your phone"),
    h("div", { class: "group" },
      h("div", { class: "cell edit" }, h("label", null, "ntfy topic"), topic),
      h("div", { class: "cell", style: "gap:8px" }, h("button", { class: "small-btn", onclick: make }, "Make one"), h("span", { style: "flex:1" }),
        h("button", { class: "small-btn", disabled: !a.notify, onclick: () => run(async () => { await api("POST", "/api/closet/notify/test", {}); toast("Sent. Check your phone", "ok", "✓"); }) }, "Send a test"),
        h("button", { class: "small-btn fill", onclick: saveTopic }, "Save"))),
    h("p", { class: "hint" }, "Get the free ntfy app (App Store or Google Play), tap +, and subscribe to the same topic name. You'll hear when something sells and where to take it down, when a listing needs you, and when there's new advice. Anyone who knows the topic name can read it, so use a long, made-up one (Make one)."),
  ];
}
function phoneGroup() {
  if (!phone || phone.here !== "computer") return [];
  if (!phone.on) return [h("p", { class: "group-t" }, "Phone"), h("p", { class: "hint" }, "Phone access is off, or this computer isn't on Wi-Fi. Connect this computer to Wi-Fi, then close the Closet's window and start it again, to add clothes with your phone's camera.")];
  const cell = (url, title, text, what) => { const qr = h("div", { class: "qr big" }); qrSvg(url).then((svg) => { qr.innerHTML = svg; });
    return h("div", { class: "cell phone-cell" }, qr, h("div", null, h("b", null, title), h("small", null, text), h("button", { class: "txt-btn", onclick: () => copy(url, what) }, "Copy link"))); };
  return [h("p", { class: "group-t" }, "Phone · add clothes with its camera"),
    h("div", { class: "group" },
      phone.url ? cell(phone.url, "Scan with your phone's camera", "Same Wi-Fi as this computer. Then Share › Add to Home Screen, and the Closet opens like an app.", "Phone link") : null,
      phone.away ? cell(phone.away, "From anywhere", "Works away from home, through Tailscale. Keep Tailscale on on your phone, and this computer on and awake.", "From-anywhere link") : null),
    phone.away ? null : h("p", { class: "hint" }, "Want the Closet away from home? Install the free Tailscale app on this computer and on your phone, sign in to both with the same account, then open Settings again. A second code appears here that works from anywhere."),
    h("p", { class: "hint" }, "The link holds a private key: only share it with your own devices. Lost a phone? ",
      h("button", { class: "txt-btn", style: "font-size:inherit;padding:0", onclick: () => { if (!confirm("Make a new phone link? Every phone signed in now is signed out.")) return; run(async () => { const r = await api("POST", "/api/settings/phone", { reset: true }); toast(r.msg, "ok", "✓"); loadConnect(); }); } }, "Make a new link"))];
}
// Import: what each marketplace's read found (a line under it), a link box when the shop couldn't be found
function importLine(p) {
  const im = S.info.imports?.[p]; if (!im) return null;
  const kids = [h("small", { class: "wrap" + (["error", "needs"].includes(im.state) ? " bad" : "") }, ["waiting", "working"].includes(im.state) ? h("span", { class: "spin", style: "margin-right:6px" }) : null, im.msg)];
  if (im.state === "needs" && /link/i.test(im.msg || "")) {
    const box = h("input", { type: "url", placeholder: `Your ${PLATFORM[p].name} shop's link`, "aria-label": `${PLATFORM[p].name} shop link`, value: S.settings.shops?.[p] || "", style: "flex:1;min-width:0" });
    kids.push(h("div", { style: "display:flex;gap:8px;margin-top:6px" }, box, h("button", { class: "small-btn fill", onclick: () => run(async () => { await api("POST", "/api/closet/settings", { shops: { [p]: box.value.trim() } }); await api("POST", "/api/closet/import", { platforms: [p] }); }) }, "Try again")));
  }
  return h("div", null, ...kids);
}
function importGroup() {
  const I = S.info || {}, any = PLATFORMS.some((p) => I.platforms?.[p]?.signedIn), busyNow = PLATFORMS.some((p) => ["waiting", "working"].includes(I.imports?.[p]?.state));
  return [h("div", { class: "group", style: "margin-top:12px" }, h("div", { class: "cell", style: "padding-top:10px;padding-bottom:10px" },
    h("span", { style: "flex:1" }, "Already selling there?", h("small", { style: "display:block;color:var(--label2);font-size:13px" }, any ? "Brings in everything you have up on the marketplaces you're signed in to: words, price, photos and likes. New ones on Depop and Grailed come in by themselves once a day." : "Sign in to a marketplace above first.")),
    h("button", { class: "small-btn fill", disabled: !any || !I.windows || busyNow, onclick: () => run(async () => { await api("POST", "/api/closet/import", {}); toast("Reading your shops…", "ok", "↓"); }) }, busyNow ? "Reading…" : "Bring in my listings")))];
}
function renderSettings() {
  if (body.contains(document.activeElement) && document.activeElement.matches("input")) return; // don't redraw under typing
  // what's typed but not saved yet survives the redraw (boxes are matched by their label)
  const typed = new Map([...body.querySelectorAll("input[aria-label]:not([type=checkbox])")].filter((n) => n.value && n.value !== n.defaultValue).map((n) => [n.getAttribute("aria-label"), n.value]));
  if (typed.size) queueMicrotask(() => { for (const n of body.querySelectorAll("input[aria-label]:not([type=checkbox])")) if (typed.has(n.getAttribute("aria-label")) && !n.value) n.value = typed.get(n.getAttribute("aria-label")); });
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

    ...autopilotGroup(),

    h("p", { class: "group-t", id: "marketplaces" }, "Marketplaces"),
    h("div", { class: "group" }, PLATFORMS.map((p) => {
      const pi = I.platforms?.[p] || {};
      const modes = (pi.modes || []).length < 2 ? null : h("div", { class: "seg-mini" }, (pi.modes || []).map((md) => h("button", { "aria-pressed": String(md === pi.mode), onclick: () => { if (md === "auto" && !confirm(`With “Posts for me”, the Closet presses Post on ${PLATFORM[p].name} for you. Marketplaces' rules discourage automated posting, and a flagged account can be limited. Turn it on?`)) return; run(() => api("POST", "/api/closet/settings", { modes: { [p]: md } })); } }, MODE_LABEL[md])));
      const si = pi.signin, working = si?.state === "working";
      const status = working ? si.msg : pi.refused && !pi.signedIn ? `${PLATFORM[p].name} doesn't let the Closet's window in, so you post there yourself (Post it yourself copies everything). Sales still come in from your sale e-mails.` : si && si.state !== "signed-in" && !pi.signedIn ? si.msg : pi.signedIn ? "Signed in on this computer" : pi.signedOut ? `${PLATFORM[p].name} signed you out: sign in again` : "Not signed in yet";
      return h("div", { class: "plat set" }, platMark(p),
        h("div", { class: "pm" }, h("b", null, PLATFORM[p].name), h("small", { class: "wrap" + (si && si.state !== "signed-in" && si.state !== "working" && !pi.signedIn ? " bad" : "") }, status),
          p === "vinted" ? h("small", { class: "wrap" }, "You post on Vinted yourself (its rules ban listing apps). Signing in lets the Closet bring in your listings and read their likes.") : null,
          importLine(p),
          !I.windows ? h("small", { class: "wrap" }, "Sign in on the computer the Closet runs on (it opens a window there).") : null),
        h("button", { class: "small-btn" + (pi.signedOut ? " fill" : ""), disabled: !I.windows || working, onclick: () => run(async () => { const r = await api("POST", `/api/closet/signin/${p}`, {}); toast(r.msg, "ok", "↗"); }) }, working ? "Waiting…" : pi.signedIn ? "Sign in again" : "Sign in"), modes);
    })),
    ...importGroup(),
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

    h("p", { class: "group-t" }, "You"),
    h("div", { class: "group" }, h("div", { class: "cell edit col-m" }, h("label", null, "Your name, for the hello each morning"),
      h("input", { type: "text", style: "width:14ch;text-transform:none;font-family:inherit;letter-spacing:0", value: ownerName(), maxlength: 24, "aria-label": "Your name", autocomplete: "off", onchange: (e) => { localStorage.setItem("closet-owner", e.target.value.trim()); toast("Saved", "ok", "✓"); } })),
      h("button", { class: "cell", style: "color:var(--blue);width:100%;text-align:left", onclick: () => { closeSheet(); setTimeout(() => hello(true), 700); } }, "Play the hello"),
      h("div", { class: "cell" }, h("span", { style: "flex:1;padding:10px 0" }, "Sounds", h("small", { style: "display:block;color:var(--label2);font-size:13px" }, touch ? "Soft clicks and chimes as you use the Closet. Your phone's silent switch mutes them too. This phone only." : "Soft clicks and chimes as you use the Closet. This computer only.")),
        h("label", { class: "switch" }, h("input", { type: "checkbox", "aria-label": "Sounds", checked: sfx.enabled(), onchange: (e) => sfx.set(e.target.checked) }), h("i")))),
    h("p", { class: "group-t" }, "Your data"),
    h("div", { class: "group" }, h("a", { class: "cell", href: "/api/closet/export.csv", download: "closet.csv", style: "color:var(--blue)" }, "Export everything as a spreadsheet")),
    ...updateRows(),
    h("p", { class: "hint" }, "Why isn't everything automatic? Depop and Grailed don't let apps post for you, and Vinted's rules ban listing apps. So the Closet fills in the sell page, and you press Post."));
}

// ------------------------------------------------------------------ toasts, errors, routing
let toastT = null;
// action: { label, fn } adds a button (Undo); the toast then stays a little longer
function toast(text, tone = "ok", icon = tone === "bad" ? "!" : "✓", action = null) {
  const t = $("#toast"); clearTimeout(toastT);
  // an open pop-up sits in the browser's top layer: the toast goes inside it, or it would show behind the blur
  const top = [...document.querySelectorAll("dialog[open]")].pop() || document.body; if (t.parentNode !== top) top.append(t);
  const hide = () => { t.classList.add("out"); setTimeout(() => { t.hidden = true; }, 340); };
  t.className = "toast" + (tone === "bad" ? " bad" : ""); t.replaceChildren(h("span", { class: "ic" }, icon), h("span", null, text),
    ...(action ? [h("button", { class: "toast-act", onclick: () => { clearTimeout(toastT); hide(); action.fn(); } }, action.label)] : [])); t.hidden = false;
  toastT = setTimeout(hide, action ? 5000 : tone === "bad" ? Math.min(9000, 4200 + text.length * 25) : 2600);
  // its sound: a sale, a post going up, the AI's work, a problem, or a small "saved"
  // only the window you're looking at chimes (a change pushed to every open tab doesn't ring in all of them)
  if (document.visibilityState === "visible" && document.hasFocus()) sfx(tone === "bad" ? "error" : /^Sold on /.test(text) ? "sold" : /^(Live on|Posting to|Saved: live on)/.test(text) ? "send" : icon === "✦" ? "magic" : /^(Signed in|Price is now|Back on sale|Brought in)/.test(text) ? "success" : /^Photo removed/.test(text) ? "trash" : "done");
}
async function run(fn) { try { return await fn(); } catch (e) { toast(e.message, "bad"); } }
// the address shows what's open (#item/<id>, …/kit/<marketplace>, …/sold, #settings); Back, a typed address or a
// scanned label all come through here
function route() {
  const hs = location.hash, has = (id) => S.items.some((i) => i.id === id);
  let m;
  if ((m = hs.match(/^#item\/(it_[a-f0-9]+)\/kit\/(depop|grailed|vinted)$/)) && has(m[1])) { if (!(ui.sheet === "kit" && ui.open === m[1] && ui.kit === m[2])) openKit(m[1], m[2]); }
  else if ((m = hs.match(/^#item\/(it_[a-f0-9]+)\/sold$/)) && has(m[1])) { const it = S.items.find((i) => i.id === m[1]); if (it.status === "sold") openItem(it.id); else if (ui.sheet !== "sold") soldSheet(it); }
  else if ((m = hs.match(/^#item\/(it_[a-f0-9]+)\/insights$/)) && has(m[1])) { if (ui.open !== m[1] || ui.sheet !== "item") openItem(m[1], "insights"); else setTab("insights"); }
  else if ((m = hs.match(/^#item\/(it_[a-f0-9]+)$/)) && has(m[1])) { if (ui.open !== m[1] || ui.sheet !== "item") openItem(m[1], "details"); else setTab("details"); }
  else if (hs === "#settings") { if (ui.sheet !== "settings") openSettings(); }
  else if (!sheet.hidden) closeSheet(true); // Back past the sheet, or the address cleared
}
addEventListener("popstate", route);
addEventListener("hashchange", route);
$("#q").addEventListener("input", (e) => { ui.q = e.target.value.trim(); renderGrid(true); });
const bar = $("#bar"), controls = $(".controls");
addEventListener("scroll", () => { const y = scrollY; bar.classList.toggle("scrolled", y > 40); controls.classList.toggle("stuck", controls.getBoundingClientRect().top <= bar.offsetHeight + 1); }, { passive: true });
addEventListener("resize", movePill);
// the Insights charts are drawn to their card's width: redraw them when it changes
let rz = null; addEventListener("resize", () => { clearTimeout(rz); rz = setTimeout(() => { if (ui.sheet === "item" && ui.tab === "insights" && built) patchItem(); }, 150); });
$("#today").textContent = new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });

// first paint from a plain GET (fast), then live
(async () => {
  try { S = await (await fetch("/api/closet")).json(); } catch {}
  // opened straight on an item (a scanned label) or Settings: put the closet itself under it, so Back lands there
  if (location.hash && !history.state?.closet) { const hs = location.hash; history.replaceState(null, "", location.pathname + location.search); history.pushState({ closet: 1 }, "", hs); }
  render(); route(); connectLive(); loadConnect();
})();
window.__closet = { get state() { return S; } }; // tests
