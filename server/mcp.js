#!/usr/bin/env node
// 👕 Closet as an MCP server: Claude Desktop, Claude Code (or any app that speaks the Model Context Protocol) can see
// and run your Closet by chat. "What hasn't sold in a month?", "add these photos as a new item", "cut the hoodie to
// $45", "post it to Depop", "mark the Levi's sold on Grailed for $60".
//
// It talks to the Closet that's already running on this computer (npm start), over its own local API, so everything
// it does shows up in the site at once and follows the same rules. Nothing here needs a key: the Closet answers this
// computer only (server/main.js).
//
// Setup (Claude Desktop: Settings › Developer › Edit Config; Claude Code: `claude mcp add closet -- node <path>`):
//   { "mcpServers": { "closet": { "command": "node", "args": ["C:\\path\\to\\closet\\server\\mcp.js"] } } }
// CLOSET_URL changes where the Closet is (default http://127.0.0.1:5190).
//
// The protocol: JSON-RPC 2.0, one message per line on stdin/stdout (MCP's stdio transport). Written out here instead
// of pulling in the SDK and its web-server dependencies: this server needs only initialize, tools/list and tools/call.
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { matches, PLATFORMS, CATEGORIES, CONDITIONS, GENDERS, TEXT_FIELDS, roleOf } from "../web/logic.js";
import { insights } from "../web/insights.js";

const BASE = (process.env.CLOSET_URL || "http://127.0.0.1:5190").replace(/\/+$/, "");
const VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const MAX_PHOTO = 12 * 1024 * 1024;

async function api(method, url, body, type = "application/json") {
  let r;
  try {
    r = await fetch(BASE + url, { method, headers: body !== undefined ? { "content-type": type } : {}, body: body === undefined ? undefined : type === "application/json" ? JSON.stringify(body) : body });
  } catch { throw new Error(`The Closet isn't running at ${BASE}. Start it (npm start, or the Closet shortcut), then try again.`); }
  let j = null; try { j = await r.json(); } catch {}
  if (!r.ok || j?.ok === false) throw new Error(j?.error || `The Closet answered ${r.status}.`);
  return j;
}
const everything = () => api("GET", "/api/closet");
async function itemOf(ref) {
  const s = await everything(), k = String(ref || "").trim().toUpperCase();
  const it = s.items.find((i) => i.id === ref || i.serial === k);
  if (!it) throw new Error(`No item "${ref}". Use closet_list_items to find its id or serial number.`);
  return { s, it };
}
const now = () => Date.now();
const short = (it, s) => {
  const ins = insights(it, { now: now(), items: s.items });
  return { id: it.id, serial: it.serial, title: it.title || "(untitled)", brand: it.brand || null, size: it.size || null, status: it.status, price: it.price,
    listedOn: PLATFORMS.filter((p) => ["live", "delist"].includes(it.platforms[p].state)), daysListed: ins.days.listed, views: ins.engagement.views, likes: ins.engagement.likes,
    advice: ins.suggestion?.action && !["hold", "sold"].includes(ins.suggestion.action) ? ins.suggestion.title : null };
};
function sniff(buf) {
  if (buf[0] === 0xff && buf[1] === 0xd8) return "image/jpeg";
  if (buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (buf.slice(0, 4).toString() === "RIFF" && buf.slice(8, 12).toString() === "WEBP") return "image/webp";
  return null;
}
async function addPhoto(id, p) {
  const file = path.resolve(String(p.path || ""));
  let st; try { st = fs.statSync(file); } catch { throw new Error(`No file at ${file}.`); }
  if (!st.isFile() || st.size > MAX_PHOTO) throw new Error(`${file} isn't a photo of 12 MB or less.`);
  const buf = fs.readFileSync(file), type = sniff(buf);
  if (!type) throw new Error(`${file} isn't a JPEG, PNG or WebP photo.`);
  const role = ["item", "flaw", "tag"].includes(p.role) ? p.role : "item";
  const r = await api("POST", `/api/closet/items/${id}/photos?role=${role}`, buf, type);
  if (p.note) await api("PATCH", `/api/closet/items/${id}/photos/${r.photo}`, { note: String(p.note) });
  return r.photo;
}

const PHOTOS = { type: "array", minItems: 1, maxItems: 12, description: "Photos on this computer, the front of the piece first.",
  items: { type: "object", required: ["path"], properties: { path: { type: "string", description: "Full path of a JPEG, PNG or WebP file." },
    role: { type: "string", enum: ["item", "flaw", "tag"], description: "item: the piece (its background is removed); flaw: wear or a stain; tag: the label." },
    note: { type: "string", description: "What a buyer should know about this photo (140 characters)." } } } };
const ID = { type: "string", description: "The item's id (it_…) or serial number (CL-26-0007)." };
const P = { type: "string", enum: PLATFORMS };

const TOOLS = [
  { name: "closet_overview", description: "Everything at a glance: counts, money made, what needs the owner (posts to check, listings to take down, sale e-mails to match, pages that say sold), the AI's advice on slow listings, and Autopilot's settings. Start here.",
    inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true },
    run: async () => {
      const s = await everything();
      const needs = s.items.filter((i) => matches(i, "", "needs")).map((i) => ({ ...short(i, s), what: PLATFORMS.filter((p) => ["review", "needs", "error", "delist"].includes(i.platforms[p].state)).map((p) => `${p}: ${i.platforms[p].state === "delist" ? "take it down" : i.platforms[p].msg || i.platforms[p].state}`) }));
      const advice = s.items.filter((i) => i.status === "listed").map((i) => short(i, s)).filter((x) => x.advice);
      const count = Object.fromEntries(["draft", "ready", "listed", "sold", "archived"].map((k) => [k, s.items.filter((i) => i.status === k).length]));
      return { count, totals: s.totals, needsYou: needs, saleNotes: s.unmatched.map((u) => ({ noteId: u.id, platform: u.where, price: u.price, says: u.subject, likelyItem: u.candidates?.[0] || null })),
        advice, autopilot: { fillsNewItems: s.settings.autoFill !== false, ...s.settings.auto, notify: s.settings.auto?.notify ? "on" : "off" }, ai: s.info.ai.ready ? s.info.ai.provider : "not connected" };
    } },
  { name: "closet_list_items", description: "Find items by words (brand, title, size, colour, serial…) and/or status. Each comes with days listed, views, likes and the AI's advice.",
    inputSchema: { type: "object", properties: { query: { type: "string" }, status: { type: "string", enum: ["all", "draft", "ready", "listed", "sold", "archived", "needs"] }, limit: { type: "integer", minimum: 1, maximum: 200 } } },
    annotations: { readOnlyHint: true },
    run: async ({ query = "", status = "all", limit = 50 }) => {
      const s = await everything();
      const all = s.items.filter((i) => matches(i, query, status));
      return { found: all.length, items: all.slice(0, limit).map((i) => short(i, s)) };
    } },
  { name: "closet_get_item", description: "One item in full: its listing, photos, where it's posted, price history, Insights (days on the market, views and likes, what similar items sell for, the suggested price cut and why) and the AI's last review.",
    inputSchema: { type: "object", required: ["id"], properties: { id: ID } }, annotations: { readOnlyHint: true },
    run: async ({ id }) => {
      const { s, it } = await itemOf(id);
      const ins = insights(it, { now: now(), items: s.items });
      const pick = Object.fromEntries(["id", "serial", "status", "title", "description", "brand", "category", "subcategory", "gender", "size", "color", "material", "origin", "era", "condition", "measurements", "tags", "price", "floor", "cost"].map((k) => [k, it[k] ?? null]));
      return { ...pick,
        photos: (it.photos || []).map((p) => ({ id: p.id, shows: roleOf(p), note: p.note || "", url: `${BASE}/api/closet/photo/${p.id}.jpg` })),
        platforms: Object.fromEntries(PLATFORMS.map((p) => [p, { state: it.platforms[p].state, url: it.platforms[p].url || null, msg: it.platforms[p].msg || "" }])),
        insights: { stage: ins.stage, days: ins.days, engagement: ins.engagement, market: ins.market, suggestion: ins.suggestion, toFix: ins.checks.filter((c) => !c.ok).map((c) => c.title), score: ins.score },
        aiPrice: it.ai?.fill ? { low: it.ai.fill.priceLow, mid: it.ai.fill.priceMid, high: it.ai.fill.priceHigh, why: it.ai.fill.priceReasoning } : null,
        review: it.review?.summary ? { at: it.review.at, summary: it.review.summary, price: it.review.price, reasons: it.review.reasons } : null,
        history: (it.log || []).slice(-15) };
    } },
  { name: "closet_add_item", description: "A new item from photos on this computer. The AI then fills in the title, description, brand, size and a researched price by itself (about a minute; check with closet_get_item).",
    inputSchema: { type: "object", required: ["photos"], properties: { photos: PHOTOS,
      known: { type: "object", description: "Anything you already know, kept over the AI's guess.", properties: Object.fromEntries([...TEXT_FIELDS.map((k) => [k, { type: "string" }]), ["price", { type: "number" }], ["cost", { type: "number" }]]) } } },
    run: async ({ photos, known }) => {
      const { item } = await api("POST", "/api/closet/items", {});
      if (known && Object.keys(known).length) await api("PATCH", `/api/closet/items/${item.id}`, known);
      const added = []; for (const p of photos) added.push(await addPhoto(item.id, p));
      const s = await everything();
      if (s.info.ai.ready && s.settings.autoFill === false) await api("POST", `/api/closet/items/${item.id}/fill`, {}).catch(() => {});
      return { id: item.id, serial: item.serial, photos: added.length, next: s.info.ai.ready ? "The AI is filling it in: about a minute." : "No AI connected: connect ChatGPT in the Closet's Settings, or fill it in with closet_update_item." };
    } },
  { name: "closet_add_photos", description: "More photos for an item: wear and stains (flaw), the label (tag), or more of the piece. A new tag or flaw photo makes the AI fill it in again if it isn't listed yet.",
    inputSchema: { type: "object", required: ["id", "photos"], properties: { id: ID, photos: PHOTOS } },
    run: async ({ id, photos }) => { const { it } = await itemOf(id); const out = []; for (const p of photos) out.push(await addPhoto(it.id, p)); return { added: out }; } },
  { name: "closet_update_item", description: "Change an item's listing: words, price, lowest price you'd take (floor), what you paid (cost), or status draft/ready/archived. Live listings don't change by themselves: say so to the owner, or post again.",
    inputSchema: { type: "object", required: ["id", "changes"], properties: { id: ID, changes: { type: "object", properties: {
      ...Object.fromEntries(TEXT_FIELDS.map((k) => [k, { type: "string" }])), category: { type: "string", enum: CATEGORIES }, condition: { type: "string", enum: CONDITIONS },
      gender: { type: "string", enum: GENDERS }, tags: { type: "array", items: { type: "string" } }, price: { type: "number" }, floor: { type: "number" }, cost: { type: "number" },
      status: { type: "string", enum: ["draft", "ready", "archived"] } }, additionalProperties: false } } },
    run: async ({ id, changes }) => { const { it } = await itemOf(id); const r = await api("PATCH", `/api/closet/items/${it.id}`, changes); return { ok: true, status: r.item?.status, price: r.item?.price }; } },
  { name: "closet_ask_ai", description: "fill: the AI writes the listing and researches the price again. review: the AI looks at why a listing hasn't sold and what to change. Both take about a minute and run in the Closet; read the result with closet_get_item.",
    inputSchema: { type: "object", required: ["id", "task"], properties: { id: ID, task: { type: "string", enum: ["fill", "review"] } } },
    run: async ({ id, task }) => { const { it } = await itemOf(id); await api("POST", `/api/closet/items/${it.id}/${task}`, {}); return { started: task, item: it.serial }; } },
  { name: "closet_post", description: "Post an item to Depop and/or Grailed (opens each sell page in the owner's signed-in browser on this computer and fills it in) and get Vinted's copy-and-paste kit ready. The owner checks and presses Post unless they chose 'Posts for me'.",
    inputSchema: { type: "object", required: ["id"], properties: { id: ID, platforms: { type: "array", items: P } } },
    run: async ({ id, platforms }) => { const { it } = await itemOf(id); return await api("POST", `/api/closet/items/${it.id}/publish`, platforms ? { platforms } : {}); } },
  { name: "closet_mark_sold", description: "The owner sold an item (the Closet also finds sales in their e-mail by itself). Every other live listing of it turns 'take down'.",
    inputSchema: { type: "object", required: ["id", "where"], properties: { id: ID, where: { type: "string", enum: [...PLATFORMS, "elsewhere"] }, price: { type: "number" } } },
    run: async ({ id, where, price }) => { const { it } = await itemOf(id); const r = await api("POST", `/api/closet/items/${it.id}/sold`, { where, ...(price != null ? { price } : {}) }); return { ok: true, takeDown: PLATFORMS.filter((p) => r.item?.platforms?.[p]?.state === "delist") }; } },
  { name: "closet_set_listing", description: "What the owner did on a marketplace themselves: it's live there (with its link), they took it down, or it was never posted there.",
    inputSchema: { type: "object", required: ["id", "platform", "state"], properties: { id: ID, platform: P, state: { type: "string", enum: ["live", "removed", "off"] }, url: { type: "string" } } },
    run: async ({ id, platform, state, url }) => { const { it } = await itemOf(id); await api("POST", `/api/closet/items/${it.id}/platform/${platform}`, { state, ...(url ? { url } : {}) }); return { ok: true }; } },
  { name: "closet_numbers", description: "Views, likes and offers for a listing. With numbers: saves what the owner read. Without: the Closet reads them from the live listings itself (on this computer, takes a few seconds).",
    inputSchema: { type: "object", required: ["id"], properties: { id: ID, platform: P, views: { type: "integer", minimum: 0 }, likes: { type: "integer", minimum: 0 }, offers: { type: "integer", minimum: 0 } } },
    run: async ({ id, platform, views, likes, offers }) => {
      const { it } = await itemOf(id);
      if (views == null && likes == null && offers == null) { await api("POST", `/api/closet/items/${it.id}/stats/check`, {}); return { started: "Reading the live listings: check closet_get_item in a few seconds." }; }
      if (!platform) throw new Error("Say which marketplace the numbers are from.");
      await api("POST", `/api/closet/items/${it.id}/stats`, { platform, ...(views != null ? { views } : {}), ...(likes != null ? { likes } : {}), ...(offers != null ? { offers } : {}) });
      return { ok: true };
    } },
  { name: "closet_answer_sale_note", description: "Answer a sale note from closet_overview (a sale e-mail it couldn't match, or a listing page that says sold): the item that sold, or that it wasn't a sale.",
    inputSchema: { type: "object", required: ["noteId"], properties: { noteId: { type: "string" }, itemId: ID, notASale: { type: "boolean" } } },
    run: async ({ noteId, itemId, notASale }) => {
      if (!itemId && !notASale) throw new Error("Give the item that sold, or notASale: true.");
      const body = notASale ? { dismiss: true } : { itemId: (await itemOf(itemId)).it.id };
      await api("POST", `/api/closet/unmatched/${encodeURIComponent(noteId)}`, body); return { ok: true };
    } },
];

// ------------------------------------------------------------------ stdio JSON-RPC
const out = (m) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\n");
async function onMessage(m) {
  const { id, method, params } = m;
  const reply = (result) => id !== undefined && out({ id, result });
  const error = (code, message) => id !== undefined && out({ id, error: { code, message } });
  if (method === "initialize") return reply({ protocolVersion: VERSIONS.includes(params?.protocolVersion) ? params.protocolVersion : VERSIONS[0],
    capabilities: { tools: {} }, serverInfo: { name: "closet", version: "1.0.0" },
    instructions: "The owner's clothing inventory (Depop, Grailed, Vinted). Start with closet_overview. Prices are US dollars. Ask before posting, marking sold or changing a live listing's price." });
  if (method === "ping") return reply({});
  if (method === "tools/list") return reply({ tools: TOOLS.map(({ run, ...t }) => t) });
  if (method === "tools/call") {
    const t = TOOLS.find((x) => x.name === params?.name);
    if (!t) return error(-32602, `Unknown tool: ${params?.name}`);
    try {
      const r = await t.run(params.arguments || {});
      return reply({ content: [{ type: "text", text: JSON.stringify(r, null, 1) }], structuredContent: r });
    } catch (e) { return reply({ content: [{ type: "text", text: e.message }], isError: true }); }
  }
  if (method?.startsWith("notifications/")) return;
  return error(-32601, `Unknown method: ${method}`);
}
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  if (!line.trim()) return;
  let m; try { m = JSON.parse(line); } catch { return out({ id: null, error: { code: -32700, message: "Parse error" } }); }
  onMessage(m).catch((e) => m.id !== undefined && out({ id: m.id, error: { code: -32603, message: e.message } }));
});
