// 👕 Closet: AI fills in a listing from the photos and researches a price (used by server/closet.js).
//
// Whichever the owner set up in Settings, in this order:
//   1. Sign in with ChatGPT: their ChatGPT plan pays (server/openai.js). The model is the newest full-size GPT model
//      the sign-in may use, unless Settings names one ("openaiModel").
//   2. An OpenAI API key ("openaiKey"): same request, billed to that API account.
//   3. A Claude API key ("anthropicKey") or this computer's `ant auth login`: claude-opus-5-5 as below.
//
// OpenAI: one Responses API request with the photos, the web_search tool and a strict JSON schema (web/logic.js
// FILL_SCHEMA). If the account can't use web search, it asks again without it (the price is then the model's own
// estimate, and the notes say so); if it can't use the schema, it asks for plain JSON.
//
// Claude: one request with the photos, the web search tool and one tool of ours, fill_listing, whose input is the whole
// listing (FILL_SCHEMA, strict). Claude searches, then calls fill_listing; we read the tool's input and never run
// anything. A paused turn (long searches) is sent back as it is, up to 4 times. Server-side fallbacks are on: if Claude
// declines (a safety classifier), the API retries on a fallback model in the same call.
import fs from "node:fs";
import Anthropic from "@anthropic-ai/sdk";
import { respond, pickModel, fetchModels, OpenAIError } from "./openai.js";
import { FILL_SCHEMA, CATEGORIES } from "../web/logic.js";

export const MODEL = "claude-opus-5-5";
const SYSTEM = `You are an expert clothing reseller who lists items on Depop, Grailed and Vinted in the United States.
From the photos, identify the item and write its listing. Read every label you can see: brand label, size tag, care tag
(material, "Made in ..."), and any style or RN number. Never invent a brand, size or country of origin you can't read: leave
it empty and say in notes which close-up would settle it.

Then research the price. Use web search for comparable items (same brand and item type, similar condition), preferring
SOLD listings on eBay, Grailed, Depop, Vinted and Poshmark, then current asking prices. Keep it to the searches you need
(usually 3-5). Suggest priceMid as the price most likely to sell within about 30 days, with priceLow and priceHigh as a
realistic range, in US dollars.

Finish with the complete listing. Write like a friendly, honest seller:
plain words, no emojis, no hype, no all caps. Categories: ${CATEGORIES.join(", ")}.`;

export function createClosetAI({ readCfg = () => ({}), chatgpt = null, clientFactory = (opts) => new Anthropic(opts), fetchImpl = (...a) => globalThis.fetch(...a),
  api = process.env.CLOSET_OPENAI_API || "https://api.openai.com/v1" } = {}) {
  const cfg = () => { try { return readCfg() || {}; } catch { return {}; } };
  const claudeReady = () => !!(cfg().anthropicKey || process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN || process.env.ANTHROPIC_PROFILE || hasAntProfile());
  function provider() {
    const c = cfg();
    if (chatgpt && c.chatgpt?.access && !c.chatgpt.broken && (c.chatgpt.scopes || []).includes("chatgpt.tokens.use.direct")) return "chatgpt";
    if (c.openaiKey) return "openai";
    if (claudeReady()) return "claude";
    return null;
  }
  let lastModel = { chatgpt: null, openai: null };
  const info = () => {
    const p = provider(), c = cfg();
    return { provider: p, model: p === "claude" ? MODEL : p ? c.openaiModel || lastModel[p] || "automatic" : null };
  };

  // the model for OpenAI: Settings' choice, else the newest one this account lists (asked once every 6 hours)
  const picked = { chatgpt: null, openai: null };
  async function modelFor(p, token) {
    const c = cfg();
    if (typeof c.openaiModel === "string" && c.openaiModel) return c.openaiModel;
    const who = p === "chatgpt" ? c.chatgpt?.sub : String(c.openaiKey || "").slice(-6); // another account: pick again
    if (picked[p] && picked[p].until > Date.now() && picked[p].who === who) return picked[p].id;
    const list = p === "chatgpt" ? await chatgpt.listModels() : await fetchModels(api, token, fetchImpl);
    const id = pickModel(list);
    if (!id) throw new OpenAIError(404, "no_model", "This account doesn't list a GPT model the Closet can use. Pick one in Settings.");
    picked[p] = { id, who, until: Date.now() + 6 * 3600e3 };
    return id;
  }

  async function fillOpenAI(p, photos, hint) {
    const known = Object.entries(hint).filter(([, v]) => v !== "" && v != null && !(Array.isArray(v) && !v.length)).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(", ") : v}`);
    const text = `Here ${photos.length === 1 ? "is the photo" : `are ${photos.length} photos`} of one item I want to sell.` +
      (known.length ? `\nWhat I already know (trust these over the photos):\n${known.join("\n")}` : "") +
      "\nResearch comparable prices, then give the complete listing.";
    const images = photos.slice(0, 8).map((ph) => ({ type: "input_image", detail: "high", image_url: `data:${ph.mime || "image/jpeg"};base64,${fs.readFileSync(ph.path).toString("base64")}` }));
    let token = p === "chatgpt" ? await chatgpt.token() : String(cfg().openaiKey);
    const model = await modelFor(p, token);
    const ask = async (opt) => {
      const content = [...images, { type: "input_text", text: opt.schema ? text : text + "\n\nReply with only one JSON object with exactly these keys: " + Object.keys(FILL_SCHEMA.properties).join(", ") + ". Prices are numbers in US dollars; comps is a list of {title, price, platform, sold, url}." }];
      const call = () => respond({ api, token, model, instructions: SYSTEM, content, schema: opt.schema ? FILL_SCHEMA : null, search: opt.search, fetchImpl });
      try { return await call(); }
      catch (e) {
        if (p === "chatgpt" && e.status === 401 && !opt.refreshed) { opt.refreshed = true; token = await chatgpt.token(true); return call(); }
        throw e;
      }
    };
    // what an account may not support: web search, then the strict schema
    const unsupported = (e, what) => e.openai && (e.code === "subscription_sharing_unsupported_capability" || ((e.status === 400 || e.status === 422) && what.test(`${e.param} ${e.detail} ${e.code}`)));
    let opt = { search: true, schema: true }, r, note = "";
    for (let i = 0; i < 3; i++) {
      try { r = await ask(opt); break; }
      catch (e) {
        if (opt.search && unsupported(e, /tool|web_search|search/i)) { opt = { ...opt, search: false }; note = "Price from the model's own knowledge: web search isn't available on this account."; continue; }
        if (opt.schema && unsupported(e, /text\.format|json_schema|response_format|schema/i)) { opt = { ...opt, schema: false }; continue; }
        throw e;
      }
    }
    lastModel[p] = r.model || model;
    let fill;
    try {
      const raw = r.text.trim().replace(/^```(?:json)?\s*|\s*```$/g, "");
      fill = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1));
    } catch { throw new OpenAIError(502, "bad_json", "The model's answer wasn't a listing. Try again."); }
    if (!fill || typeof fill !== "object" || Array.isArray(fill)) throw new OpenAIError(502, "bad_json", "The model's answer wasn't a listing. Try again.");
    if (note) fill.notes = [String(fill.notes || ""), note].filter(Boolean).join(" ");
    return { fill, usage: { ...r.usage, searches: r.searches }, model: lastModel[p], provider: p };
  }

  async function fill(photos, hint = {}) {
    const p = provider();
    if (p === "chatgpt" || p === "openai") return fillOpenAI(p, photos, hint);
    return fillClaude(photos, hint);
  }

  function client() {
    const key = cfg().anthropicKey;
    return clientFactory(key ? { apiKey: String(key), maxRetries: 2, timeout: 240_000 } : { maxRetries: 2, timeout: 240_000 });
  }

  // photos: [{ path, mime }] (JPEG or PNG, already at most 2048 px); hint: what the user typed so far (brand, size...)
  async function fillClaude(photos, hint = {}) {
    const c = client();
    const content = [];
    for (const p of photos.slice(0, 8)) content.push({ type: "image", source: { type: "base64", media_type: p.mime || "image/jpeg", data: fs.readFileSync(p.path).toString("base64") } });
    const known = Object.entries(hint).filter(([, v]) => v !== "" && v != null && !(Array.isArray(v) && !v.length)).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(", ") : v}`);
    content.push({ type: "text", text: `Here ${photos.length === 1 ? "is the photo" : `are ${photos.length} photos`} of one item I want to sell.` +
      (known.length ? `\nWhat I already know (trust these over the photos):\n${known.join("\n")}` : "") +
      "\nResearch comparable prices, then call fill_listing with the complete listing." });
    const tools = [
      { type: "web_search_20260318", name: "web_search", max_uses: 6, user_location: { type: "approximate", country: "US" } },
      { name: "fill_listing", description: "Save the finished listing and price research. Call once, at the end.", input_schema: FILL_SCHEMA, strict: true },
    ];
    const messages = [{ role: "user", content }];
    let container, msg;
    for (let i = 0; i < 5; i++) {
      msg = await c.beta.messages.create({
        model: MODEL, max_tokens: 16000, system: SYSTEM, tools, messages,
        thinking: { type: "adaptive" }, output_config: { effort: "medium" },
        betas: ["server-side-fallback-2026-07-01"], fallbacks: "default",
        ...(container ? { container } : {}),
      });
      if (msg.container?.id) container = msg.container.id;
      if (msg.stop_reason === "pause_turn") { messages.push({ role: "assistant", content: msg.content }); continue; }
      break;
    }
    if (msg.stop_reason === "refusal") throw Object.assign(new Error("Claude declined to describe this photo."), { status: 422 });
    const call = msg.content.find((b) => b.type === "tool_use" && b.name === "fill_listing");
    if (!call) throw Object.assign(new Error(msg.stop_reason === "pause_turn" ? "The price research took too long. Try again." : "Claude didn't finish the listing. Try again."), { status: 502 });
    const usage = msg.usage || {};
    return { fill: call.input, usage: { input: usage.input_tokens || 0, output: usage.output_tokens || 0, searches: usage.server_tool_use?.web_search_requests || 0 }, model: msg.model || MODEL, provider: "claude" };
  }
  return { fill, ready: () => !!provider(), info, provider };
}

// `ant auth login` stores a profile under ~/.config/anthropic/ that the SDK reads by itself
function hasAntProfile() {
  try {
    const home = process.env.HOME || process.env.USERPROFILE || "";
    return fs.existsSync(`${home}/.config/anthropic`) && fs.readdirSync(`${home}/.config/anthropic`).length > 0;
  } catch { return false; }
}

// a readable error for the site from whatever the SDK threw
export function aiError(e) {
  if (e?.openai) return e.message;
  if (e?.status && e.message && !(e instanceof Anthropic.APIError)) return e.message;
  if (e instanceof Anthropic.AuthenticationError) return "Claude rejected the key. Add a working one in Settings › Claude.";
  if (e instanceof Anthropic.PermissionDeniedError) return "This Claude key can't use that model or web search (an admin can turn web search on in the Claude Console).";
  if (e instanceof Anthropic.RateLimitError) return "Claude is busy (rate limit). Try again in a minute.";
  if (e instanceof Anthropic.BadRequestError) return "Claude couldn't read the request: " + String(e.message).slice(0, 160);
  if (e instanceof Anthropic.APIConnectionError) return "Couldn't reach Claude. Check the internet connection.";
  if (e instanceof Anthropic.APIError) return `Claude had a problem (${e.status}). Try again.`;
  if (/Could not resolve authentication|apiKey|authToken/i.test(String(e?.message))) return "No AI connected yet. Sign in with ChatGPT in Settings.";
  return String(e?.message || e).slice(0, 200);
}
