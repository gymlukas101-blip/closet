// 👕 Closet: Claude fills in a listing from the photos and researches a price (used by server/closet.js).
//
// One request to Claude (claude-opus-5-5): the photos (the garment and any close-ups of the brand label and care tag),
// the web search tool to find comparable listings and sales on Depop, Grailed, Vinted, eBay and Poshmark, and one tool
// of ours, fill_listing, whose input is the whole listing (web/logic.js FILL_SCHEMA, strict). Claude searches,
// then calls fill_listing; we read the tool's input and never run anything. A paused turn (long searches) is sent back
// as it is, up to 4 times.
//
// Key: "anthropicKey" in config.json (Settings › Claude), else whatever the SDK finds itself (ANTHROPIC_API_KEY, or a
// sign-in made with `ant auth login`). Cost: roughly $0.10-$0.25 an item (photos, about 5 searches at $0.01 each and
// their results). Server-side fallbacks are on: if Claude declines (a safety classifier), the API retries on a fallback
// model in the same call.
import fs from "node:fs";
import Anthropic from "@anthropic-ai/sdk";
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

Finish by calling the fill_listing tool exactly once with the complete listing. Write like a friendly, honest seller:
plain words, no emojis, no hype, no all caps. Categories: ${CATEGORIES.join(", ")}.`;

export function createClosetAI({ readCfg = () => ({}), clientFactory = (opts) => new Anthropic(opts) } = {}) {
  function client() {
    const key = readCfg().anthropicKey;
    return clientFactory(key ? { apiKey: String(key), maxRetries: 2, timeout: 240_000 } : { maxRetries: 2, timeout: 240_000 });
  }
  const ready = () => !!(readCfg().anthropicKey || process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN || process.env.ANTHROPIC_PROFILE || hasAntProfile());

  // photos: [{ path, mime }] (JPEG or PNG, already at most 2048 px); hint: what the user typed so far (brand, size...)
  async function fill(photos, hint = {}) {
    const c = client();
    const content = [];
    for (const p of photos.slice(0, 8)) content.push({ type: "image", source: { type: "base64", media_type: p.mime || "image/jpeg", data: fs.readFileSync(p.path).toString("base64") } });
    const known = Object.entries(hint).filter(([, v]) => v !== "" && v != null && !(Array.isArray(v) && !v.length)).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(", ") : v}`);
    content.push({ type: "text", text: `Here ${photos.length === 1 ? "is the photo" : `are ${photos.length} photos`} of one item I want to sell.` +
      (known.length ? `\nWhat I already know (trust these over the photos):\n${known.join("\n")}` : "") +
      "\nResearch comparable prices, then call fill_listing." });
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
    return { fill: call.input, usage: { input: usage.input_tokens || 0, output: usage.output_tokens || 0, searches: usage.server_tool_use?.web_search_requests || 0 }, model: msg.model || MODEL };
  }
  return { fill, ready };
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
  if (e instanceof Anthropic.AuthenticationError) return "Claude rejected the key. Add a working one in Settings › Claude.";
  if (e instanceof Anthropic.PermissionDeniedError) return "This Claude key can't use that model or web search (an admin can turn web search on in the Claude Console).";
  if (e instanceof Anthropic.RateLimitError) return "Claude is busy (rate limit). Try again in a minute.";
  if (e instanceof Anthropic.BadRequestError) return "Claude couldn't read the request: " + String(e.message).slice(0, 160);
  if (e instanceof Anthropic.APIConnectionError) return "Couldn't reach Claude. Check the internet connection.";
  if (e instanceof Anthropic.APIError) return `Claude had a problem (${e.status}). Try again.`;
  if (/Could not resolve authentication|apiKey|authToken/i.test(String(e?.message))) return "No Claude key yet. Add one in Settings › Claude, or run `ant auth login` on this computer.";
  return String(e?.message || e).slice(0, 200);
}
