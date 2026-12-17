// 👕 Closet: Sign in with ChatGPT, the OpenAI API key and filling in a listing with OpenAI (server/openai.js,
// server/ai.js, server/settings.js), against a stand-in for OpenAI's sign-in server and API on this computer.
// Never talks to OpenAI and never touches your real Closet folder.
//   node tests/openai.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import crypto from "node:crypto";

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "closet-openai-"));
process.env.CLOSET_HOME = path.join(TMP, "home");
const { createChatGPT, respond, pickModel, fetchModels, errorFrom } = await import("../server/openai.js");
const { createClosetAI, aiError, aiNeedsSignIn } = await import("../server/ai.js");
const { createSettings } = await import("../server/settings.js");

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log("FAIL:", m); } };

// ------------------------------------------------------------------ the stand-in OpenAI
const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const KID = "k1";
const jwk = { ...publicKey.export({ format: "jwk" }), kid: KID, alg: "RS256", use: "sig" };
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
let ISS = "";
function idToken(claims, { kid = KID, key = privateKey, alg = "RS256" } = {}) {
  const head = b64({ alg, kid, typ: "JWT" }), body = b64({ iss: ISS, exp: Math.floor(Date.now() / 1000) + 3600, iat: Math.floor(Date.now() / 1000), ...claims });
  return `${head}.${body}.${crypto.sign("RSA-SHA256", Buffer.from(`${head}.${body}`), key).toString("base64url")}`;
}

const fake = {
  issued: "app_closet_123",      // the client_id the first sign-in registers
  codes: new Map(),               // code -> { challenge, nonce, client_id, redirect_uri }
  refreshes: new Map(),           // refresh token -> client_id
  scope: "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct",
  tokenCalls: [], revoked: [], responses: [], models: { models: [{ slug: "gpt-6.2-sol", visibility: "list" }, { slug: "gpt-6.2-mini", visibility: "list" }, { slug: "gpt-5.5", visibility: "list" }, { slug: "gpt-6.3-secret", visibility: "hide" }] },
  respondWith: null,              // (body) => { status, json } | { sse: [...] }
  tokenFail: null,                // { status, error } for the next refresh
  sub: "user-abc", access: 0,
};
const readBody = (req) => new Promise((r) => { let b = ""; req.on("data", (d) => (b += d)); req.on("end", () => r(b)); });
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, ISS);
  const json = (status, o) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
  if (u.pathname === "/.well-known/openid-configuration") return json(200, {
    issuer: ISS, authorization_endpoint: `${ISS}/api/accounts/authorize`, token_endpoint: `${ISS}/oauth/token`, jwks_uri: `${ISS}/.well-known/jwks.json`, revocation_endpoint: `${ISS}/oauth/revoke`,
  });
  if (u.pathname === "/.well-known/jwks.json") return json(200, { keys: [jwk] });
  if (u.pathname === "/api/accounts/authorize") {
    // what OpenAI's page does once the person has signed in (with Google or anything else) and allowed the Closet
    const q = u.searchParams, code = "code_" + crypto.randomBytes(6).toString("hex");
    const issued = q.get("client_id") === "dynamic_agent_client" ? fake.issued : q.get("client_id");
    fake.codes.set(code, { challenge: q.get("code_challenge"), nonce: q.get("nonce"), client_id: issued, redirect_uri: q.get("redirect_uri") });
    fake.lastAuthorize = Object.fromEntries(q);
    const back = new URL(q.get("redirect_uri"));
    back.search = new URLSearchParams({ code, state: q.get("state"), ...(q.get("client_id") === "dynamic_agent_client" ? { client_id: issued } : {}) }).toString();
    res.writeHead(302, { location: back.toString() }); return res.end();
  }
  if (u.pathname === "/oauth/token" && req.method === "POST") {
    const f = Object.fromEntries(new URLSearchParams(await readBody(req)));
    fake.tokenCalls.push(f);
    const tokens = (client_id, nonce, withId = true) => {
      const refresh = "rt_" + crypto.randomBytes(8).toString("hex"); fake.refreshes.set(refresh, client_id);
      return { access_token: "at_" + (++fake.access), refresh_token: refresh, expires_in: 3600, token_type: "Bearer", scope: fake.scope,
        ...(withId ? { id_token: idToken({ aud: client_id, sub: fake.sub, nonce, email: "owner@example.com", name: "Sam Owner", "https://api.openai.com/auth": { chatgpt_plan_type: "plus" } }) } : {}) };
    };
    if (f.grant_type === "authorization_code") {
      const c = fake.codes.get(f.code); fake.codes.delete(f.code);
      const challenge = crypto.createHash("sha256").update(f.code_verifier || "").digest("base64url");
      if (!c || c.challenge !== challenge || c.client_id !== f.client_id || c.redirect_uri !== f.redirect_uri || f.resource !== "https://api.openai.com/v1") return json(400, { error: "invalid_grant" });
      return json(200, tokens(f.client_id, c.nonce));
    }
    if (f.grant_type === "refresh_token") {
      if (fake.tokenFail) { const x = fake.tokenFail; fake.tokenFail = null; return json(x.status, { error: x.error }); }
      const cid = fake.refreshes.get(f.refresh_token);
      if (!cid || cid !== f.client_id) return json(400, { error: "refresh_token_reused" });
      fake.refreshes.delete(f.refresh_token); // rotating
      return json(200, tokens(cid, undefined, false));
    }
    return json(400, { error: "unsupported_grant_type" });
  }
  if (u.pathname === "/oauth/revoke" && req.method === "POST") { fake.revoked.push(Object.fromEntries(new URLSearchParams(await readBody(req)))); res.writeHead(200); return res.end(); }
  if (u.pathname === "/v1/models") {
    const auth = req.headers.authorization || "";
    if (auth === "Bearer sk-good-openai-key-1234567890") return json(200, { data: [{ id: "gpt-6.2" }, { id: "gpt-6.2-nano" }, { id: "text-embedding-3" }] });
    if (!/^Bearer at_\d+$/.test(auth)) return json(401, { error: { code: "invalid_api_key", message: "bad key sk-secret123" } });
    return json(200, fake.models);
  }
  if (u.pathname === "/v1/responses" && req.method === "POST") {
    const body = JSON.parse(await readBody(req));
    fake.responses.push({ body, auth: req.headers.authorization });
    const out = fake.respondWith ? fake.respondWith(body, req.headers.authorization) : { sse: sseListing(body.model) };
    if (out.sse) { res.writeHead(200, { "content-type": "text/event-stream" }); for (const ev of out.sse) res.write(`event: ${ev.type}\ndata: ${JSON.stringify(ev)}\n\n`); return res.end(); }
    return json(out.status, out.json);
  }
  res.writeHead(404); res.end();
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
ISS = `http://127.0.0.1:${server.address().port}`;
const API = `${ISS}/v1`;

const LISTING = { title: "Carhartt Detroit Jacket Brown M", description: "Classic brown duck canvas jacket.", brand: "Carhartt", category: "outerwear", subcategory: "Jacket", gender: "men",
  size: "M", color: "Brown", material: "Cotton duck", origin: "Mexico", condition: "good", era: "2000s", tags: ["carhartt"], measurements: "", priceLow: 90, priceMid: 120, priceHigh: 150,
  priceConfidence: "medium", priceReasoning: "Sold ones $100-150.", comps: [], notes: "" };
function sseListing(model, text = JSON.stringify(LISTING)) {
  const half = Math.floor(text.length / 2);
  return [
    { type: "response.created", response: { id: "r1" } },
    { type: "response.output_text.delta", delta: text.slice(0, half) },
    { type: "response.output_text.delta", delta: text.slice(half) },
    { type: "response.completed", response: { model, output: [{ type: "web_search_call" }, { type: "web_search_call" }, { type: "message", content: [{ type: "output_text", text }] }], usage: { input_tokens: 1200, output_tokens: 300 } } },
  ];
}

// a config.json in memory, as server/settings.js keeps it
const cfgPath = path.join(TMP, "config.json");
fs.writeFileSync(cfgPath, JSON.stringify({ other: "keep-me" }));
const settingsFor = (chatgpt) => createSettings({ cfgPath, chatgpt, api: API, fetchImpl: (...a) => globalThis.fetch(...a) });
const st = settingsFor(null);
const cfg = () => JSON.parse(fs.readFileSync(cfgPath, "utf8"));

// follow the sign-in as a browser would: open OpenAI's page, get sent back to the Closet's 127.0.0.1 callback
async function browse(url) {
  const r1 = await fetch(url, { redirect: "manual" });
  const back = r1.headers.get("location");
  const r2 = await fetch(back, { redirect: "manual" });
  return { back, status: r2.status, html: await r2.text(), csp: r2.headers.get("content-security-policy") };
}

// ------------------------------------------------------------------ signing in
const gpt = createChatGPT({ read: st.read, update: st.update, issuer: ISS, api: API, port: 0 });
{
  ok(gpt.status().connected === false && gpt.status().pending === false, "not signed in at first");
  const { url } = await gpt.start();
  const q = new URL(url).searchParams;
  ok(url.startsWith(`${ISS}/api/accounts/authorize?`), "the sign-in opens OpenAI's own page");
  ok(q.get("client_id") === "dynamic_agent_client" && q.get("agent_name_hint") === "Closet", "the first sign-in registers the Closet");
  ok(/^http:\/\/127\.0\.0\.1:\d+\/auth\/callback$/.test(q.get("redirect_uri")), "it comes back to 127.0.0.1, never localhost");
  ok(q.get("code_challenge_method") === "S256" && q.get("code_challenge").length === 43 && q.get("state").length >= 40 && q.get("nonce").length >= 40, "PKCE, state and nonce");
  ok(q.get("scope").split(" ").includes("chatgpt.tokens.use.direct") && q.get("scope").includes("offline_access") && q.get("resource") === "https://api.openai.com/v1", "asks to use the ChatGPT plan and to stay signed in");
  ok(gpt.status().pending === true, "the sign-in waits for OpenAI");

  // a wrong state is refused and the real sign-in keeps waiting
  const redirect = q.get("redirect_uri");
  const bad = await fetch(`${redirect}?code=x&state=wrong`);
  ok(bad.status === 400 && gpt.status().pending === true, "a callback with the wrong state is refused");
  const odd = await fetch(`${redirect}?code=x&state=${encodeURIComponent("é".repeat(q.get("state").length))}`);
  ok(odd.status === 400 && gpt.status().pending === true, "a state with odd characters is refused without crashing the Closet");
  const otherHost = await new Promise((done) => { const u = new URL(redirect); const rq = http.request({ host: "127.0.0.1", port: u.port, path: u.pathname + "?state=" + q.get("state"), headers: { host: `localhost:${u.port}` } }, (r) => { r.resume(); done(r.statusCode); }); rq.end(); });
  ok(otherHost === 404 && gpt.status().pending === true, "a callback under another host name is ignored");

  const done = await browse(url);
  ok(done.status === 200 && /Signed in to ChatGPT/.test(done.html) && /window\.close/.test(done.html), `the window says it's done and closes itself (${done.html.slice(0, 200)})`);
  ok(/script-src 'sha256-/.test(done.csp) && /default-src 'none'/.test(done.csp), "the done page runs only its own script");
  const c = cfg();
  ok(c.other === "keep-me" && c.chatgptClientId === fake.issued && c.chatgpt.clientId === fake.issued, "the Closet's registration is saved");
  ok(c.chatgpt.sub === "user-abc" && c.chatgpt.email === "owner@example.com" && c.chatgpt.plan === "plus" && c.chatgpt.access === "at_1" && c.chatgpt.refresh.startsWith("rt_"), "who signed in and the tokens are saved");
  const s = gpt.status();
  ok(s.connected && s.plan && s.email === "owner@example.com" && s.name === "Sam Owner" && !s.pending && !s.error, "status: signed in, plan allowed");
  ok(!JSON.stringify(s).includes("at_") && !JSON.stringify(s).includes("rt_"), "status never shows a token");
  const again = await fetch(redirect + "?code=x&state=" + q.get("state")).catch(() => null);
  ok(!again || again.status !== 200, "the callback closes after one answer");
}

// ------------------------------------------------------------------ two sign-ins started at once share one window
{
  const fixed = createChatGPT({ read: st.read, update: () => {}, issuer: ISS, api: API, port: 0 });
  const [a, b] = await Promise.all([fixed.start(), fixed.start()]);
  ok(a.url === b.url && fixed.status().pending, "a double-click starts one sign-in, not two");
  fixed._test.closePending();
}

// ------------------------------------------------------------------ the second sign-in reuses the registration
{
  const { url } = await gpt.start();
  const q = new URL(url).searchParams;
  ok(q.get("client_id") === fake.issued && !q.has("agent_name_hint") && q.get("login_hint") === "owner@example.com", "signing in again reuses the Closet's client_id");
  const done = await browse(url);
  ok(done.status === 200 && cfg().chatgpt.access === "at_2", "…and works");
  // a callback naming a different client_id than the saved one is refused
  const { url: u3 } = await gpt.start();
  const q3 = new URL(u3).searchParams;
  const evil = await fetch(`${q3.get("redirect_uri")}?code=whatever&state=${q3.get("state")}&client_id=app_evil`);
  ok(evil.status === 400 && cfg().chatgpt.access === "at_2" && /registering/.test(gpt.status().error), "a different client_id coming back is refused");
}

// ------------------------------------------------------------------ cancelled, no plan permission, bad ID token
{
  const { url } = await gpt.start();
  const q = new URL(url).searchParams;
  const r = await fetch(`${q.get("redirect_uri")}?error=access_denied&state=${q.get("state")}`);
  ok(r.status === 400 && /cancelled/.test(gpt.status().error) && cfg().chatgpt.access === "at_2", "cancelling on OpenAI's page keeps the old sign-in");

  fake.scope = "openid profile email offline_access";
  const d = await browse((await gpt.start()).url);
  ok(/Almost there/.test(d.html) && gpt.status().plan === false && /wasn't allowed/.test(gpt.status().error), "signing in without \"use your ChatGPT plan\" is explained");
  fake.scope = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
  await browse((await gpt.start()).url);
  ok(gpt.status().plan === true, "signing in again with it fixes it");

  const v = gpt._test.verifyIdToken;
  const good = idToken({ aud: fake.issued, sub: "s", nonce: "n" });
  ok((await v(good, fake.issued, "n")).sub === "s", "a good ID token passes");
  const other = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
  const fails = async (t, cid = fake.issued, n = "n") => { try { await v(t, cid, n); return false; } catch { return true; } };
  ok(await fails(idToken({ aud: fake.issued, sub: "s", nonce: "n" }, { key: other })), "an ID token signed by someone else fails");
  ok(await fails(good, fake.issued, "other-nonce"), "a replayed ID token (other nonce) fails");
  ok(await fails(good, "app_other"), "an ID token for another app fails");
  ok(await fails(idToken({ aud: fake.issued, sub: "s", nonce: "n", exp: 1000 })), "an expired ID token fails");
  ok(await fails(idToken({ aud: fake.issued, sub: "s", nonce: "n", iss: "https://evil.example" })), "an ID token from another issuer fails");
  ok(await fails(good.split(".").slice(0, 2).join(".") + "."), "an unsigned ID token fails");
}

// ------------------------------------------------------------------ tokens: refresh, rotation, ended sign-ins
{
  ok((await gpt.token()) === cfg().chatgpt.access, "a fresh access token is used as it is");
  st.update((c) => { c.chatgpt.expiresAt = Date.now() + 30000; });
  const before = cfg().chatgpt.refresh;
  const [t1, t2] = await Promise.all([gpt.token(), gpt.token()]);
  const after = cfg().chatgpt;
  ok(t1 === t2 && t1 === after.access && after.refresh !== before && after.expiresAt > Date.now() + 3000e3, "an expiring token is refreshed once, and the new refresh token saved");
  ok(fake.tokenCalls.filter((f) => f.grant_type === "refresh_token").length === 1, "two requests at once share one refresh");
  const rf = fake.tokenCalls.at(-1);
  ok(rf.client_id === fake.issued && rf.resource === "https://api.openai.com/v1" && !rf.client_secret, "the refresh names the Closet and the API");

  // the weekly keep-alive: nothing while the last refresh is recent; a refresh once it's a week old
  const calls0 = fake.tokenCalls.length;
  ok((await gpt.keepAlive()) === false && fake.tokenCalls.length === calls0, "a sign-in refreshed lately is left alone");
  ok(cfg().chatgpt.refreshedAt > Date.now() - 60e3, "a refresh notes when it happened");
  st.update((c) => { c.chatgpt.refreshedAt = Date.now() - 8 * 864e5; });
  const old = cfg().chatgpt.refresh;
  ok((await gpt.keepAlive()) === true && cfg().chatgpt.refresh !== old && cfg().chatgpt.refreshedAt > Date.now() - 60e3, "a sign-in unused for a week is refreshed, so it doesn't lapse");

  fake.tokenFail = { status: 429, error: "rate_limit_exceeded" };
  try { await gpt.token(true); ok(false, "429 refresh throws"); } catch { ok(!cfg().chatgpt.broken, "a busy sign-in server doesn't end the sign-in"); }
  fake.tokenFail = { status: 403, error: "" };
  try { await gpt.token(true); ok(false, "403 refresh throws"); } catch { ok(!cfg().chatgpt.broken, "a blocked or odd answer from the sign-in server doesn't end the sign-in"); }
  fake.tokenFail = { status: 400, error: "refresh_token_expired" };
  try { await gpt.token(true); ok(false, "expired refresh throws"); } catch (e) { ok(e.status === 401 && /Sign in again/.test(e.message), "an ended sign-in says to sign in again"); ok(aiNeedsSignIn(e), "…and opens the sign-in pop-up on the site"); }
  ok(cfg().chatgpt.broken === true && gpt.status().connected === false && gpt.status().broken === true, "…and Settings shows it");
  await browse((await gpt.start()).url);
  ok(gpt.status().connected && !cfg().chatgpt.broken, "signing in again clears it");
}

// ------------------------------------------------------------------ a registration OpenAI no longer knows
{
  fake.tokenFail = { status: 401, error: "invalid_client" };
  try { await gpt.token(true); } catch {}
  ok(cfg().chatgptClientId === undefined && cfg().chatgpt.broken === true, "invalid_client: the registration is forgotten, so the next sign-in registers afresh");
  const { url } = await gpt.start();
  ok(new URL(url).searchParams.get("client_id") === "dynamic_agent_client", "…and it does");
  await browse(url);
  ok(gpt.status().connected && cfg().chatgptClientId === fake.issued, "…and works");
}

// ------------------------------------------------------------------ models
{
  ok(pickModel(["gpt-6.2-mini", "gpt-6.2-sol", "gpt-5.5", "gpt-6.2-astra-preview", "o4"]) === "gpt-6.2-sol", "picks the newest full-size GPT model");
  ok(pickModel(["gpt-6", "gpt-6.1", "gpt-6.1-codex"]) === "gpt-6.1", "x.1 beats x");
  ok(pickModel(["o4", "dall-e-3"]) === null, "no GPT model: none");
  const list = await gpt.listModels();
  ok(list.includes("gpt-6.2-sol") && !list.includes("gpt-6.3-secret"), "the ChatGPT catalog, hidden ones left out");
  const keyList = await fetchModels(API, "sk-good-openai-key-1234567890");
  ok(keyList.includes("gpt-6.2") && pickModel(keyList) === "gpt-6.2", "the API's model list works too");
}

// ------------------------------------------------------------------ the Responses API
{
  const r = await respond({ api: API, token: "at_x", model: "gpt-6.2-sol", instructions: "i", content: [{ type: "input_text", text: "hi" }], schema: { type: "object" } });
  ok(JSON.parse(r.text).brand === "Carhartt" && r.searches === 2 && r.usage.input === 1200 && r.model === "gpt-6.2-sol", "a streamed answer is put back together");
  const sent = fake.responses.at(-1).body;
  ok(sent.store === false && sent.stream === true && sent.tools[0].type === "web_search" && sent.text.format.type === "json_schema" && sent.text.format.strict === true, "the request: not stored, streamed, web search, strict schema");

  fake.respondWith = () => ({ status: 429, json: { error: { code: "subscription_sharing_usage_limit_exceeded", message: "limit" } } });
  try { await respond({ api: API, token: "t", model: "m", content: [] }); ok(false, "429 throws"); }
  catch (e) { ok(e.status === 429 && /allowance/.test(e.message) && aiError(e) === e.message, "a used-up plan says so plainly"); }
  fake.respondWith = () => ({ sse: [{ type: "response.output_text.delta", delta: "{" }, { type: "response.failed", response: { error: { code: "server_error", message: "x" } } }] });
  try { await respond({ api: API, token: "t", model: "m", content: [] }); ok(false, "failed throws"); } catch (e) { ok(/OpenAI had a problem/.test(e.message), "a failed answer is an error"); }
  fake.respondWith = () => ({ sse: [{ type: "response.output_text.delta", delta: "{\"a\":" }] });
  try { await respond({ api: API, token: "t", model: "m", content: [] }); ok(false, "cut throws"); } catch (e) { ok(/dropped/.test(e.message), "a stream cut short is an error, not half a listing"); }
  fake.respondWith = null;
  { // CRLF line ends, with a \r\n pair split across two network chunks
    const evs = sseListing("m").map((ev) => `event: ${ev.type}\r\ndata: ${JSON.stringify(ev)}\r\n\r\n`).join("");
    const cut = evs.indexOf("\r\n\r\n") + 1, enc = new TextEncoder();
    const fakeFetch = async () => new Response(new ReadableStream({ start(c) { c.enqueue(enc.encode(evs.slice(0, cut))); c.enqueue(enc.encode(evs.slice(cut))); c.close(); } }), { headers: { "content-type": "text/event-stream" } });
    const r2 = await respond({ api: API, token: "t", model: "m", content: [], fetchImpl: fakeFetch });
    ok(JSON.parse(r2.text).brand === "Carhartt", "a CRLF stream split mid-line is read correctly");
  }
  const e400 = errorFrom(400, { error: { message: "Invalid key sk-proj-abcdef123 used", param: "tools" } });
  ok(!e400.message.includes("sk-proj-abcdef123") && e400.param === "tools", "error text never repeats a key");
}

// ------------------------------------------------------------------ filling in a listing
const photo = path.join(TMP, "p.jpg"); fs.writeFileSync(photo, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
{
  const brain = createClosetAI({ readCfg: st.read, chatgpt: gpt, api: API, clientFactory: () => { throw new Error("Claude must not be used"); } });
  ok(brain.provider() === "chatgpt" && brain.ready(), "signed in with ChatGPT: ChatGPT fills in listings");
  fake.responses.length = 0;
  const r = await brain.fill([{ path: photo, mime: "image/jpeg" }], { brand: "Carhartt" });
  const req = fake.responses.at(-1);
  ok(r.provider === "chatgpt" && r.fill.title.startsWith("Carhartt") && r.usage.searches === 2, "the listing comes back from ChatGPT");
  ok(req.body.model === "gpt-6.2-sol" && req.auth === `Bearer ${cfg().chatgpt.access}`, "with the newest model and the plan's token");
  const img = req.body.input[0].content[0];
  ok(img.type === "input_image" && img.image_url.startsWith("data:image/jpeg;base64,") && /brand: Carhartt/.test(req.body.input[0].content.at(-1).text), "the photo and what you typed are sent");
  ok(brain.info().provider === "chatgpt" && brain.info().model === "gpt-6.2-sol", "Settings can show the model used");

  // the plan's route can't use web search: asked again without it, and the notes say so
  fake.responses.length = 0;
  fake.respondWith = (b) => b.tools ? { status: 400, json: { error: { code: "subscription_sharing_unsupported_capability", message: "web_search not supported" } } } : { sse: sseListing(b.model) };
  const r2 = await brain.fill([{ path: photo }], {});
  ok(fake.responses.length === 2 && !fake.responses[1].body.tools && /web search isn't available/.test(r2.fill.notes), "no web search on this account: filled without it, and the notes say so");
  // …nor the strict schema: plain JSON, even inside a code fence
  fake.responses.length = 0;
  fake.respondWith = (b) => b.tools ? { status: 400, json: { error: { code: "unsupported", message: "tools not supported", param: "tools" } } }
    : b.text ? { status: 400, json: { error: { message: "text.format json_schema not supported", param: "text.format" } } }
    : { sse: sseListing(b.model, "```json\n" + JSON.stringify(LISTING) + "\n```") };
  const r3 = await brain.fill([{ path: photo }], {});
  ok(fake.responses.length === 3 && r3.fill.brand === "Carhartt" && /Reply with only one JSON object/.test(fake.responses[2].body.input[0].content.at(-1).text), "no schema either: asks for plain JSON and reads it");
  // an expired token mid-way: refreshed once and asked again
  fake.responses.length = 0;
  let first = true;
  fake.respondWith = (b) => { if (first) { first = false; return { status: 401, json: { error: { code: "token_expired" } } }; } return { sse: sseListing(b.model) }; };
  const r4 = await brain.fill([{ path: photo }], {});
  ok(r4.fill.brand === "Carhartt" && fake.responses.length === 2 && fake.responses[0].auth !== fake.responses[1].auth, "a token that ran out is refreshed and the request sent again");
  fake.respondWith = () => ({ sse: sseListing("m", "Sorry, I can't tell.") });
  try { await brain.fill([{ path: photo }], {}); ok(false, "non-JSON throws"); } catch (e) { ok(/wasn't a listing/.test(aiError(e)), "an answer that isn't a listing is an error"); }
  fake.respondWith = null;

  // a sign-in without "use your ChatGPT plan" doesn't block a saved key
  const scopesBefore = cfg().chatgpt.scopes;
  st.update((c) => { c.chatgpt.scopes = ["openid", "email"]; c.openaiKey = "sk-good-openai-key-1234567890"; });
  ok(brain.provider() === "openai", "signed in without the plan permission: the OpenAI key is used");
  st.update((c) => { c.chatgpt.scopes = scopesBefore; delete c.openaiKey; });
  // the model chosen in Settings wins
  st.update((c) => { c.openaiModel = "gpt-5.5"; });
  await brain.fill([{ path: photo }], {});
  ok(fake.responses.at(-1).body.model === "gpt-5.5", "a model picked in Settings is used");
  st.update((c) => { delete c.openaiModel; });
}

// ------------------------------------------------------------------ Settings routes
{
  const conn = settingsFor(gpt);
  const srv = http.createServer((req, res) => conn.handle(req, res, req.url.split("/").filter(Boolean)));
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${srv.address().port}/api/settings`;
  const post = async (id, b) => { const r = await fetch(`${base}/${id}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }); return { status: r.status, ...(await r.json()) }; };
  const s = await (await fetch(base)).json();
  ok(s.chatgpt.connected === true && s.chatgpt.email === "owner@example.com" && !JSON.stringify(s).includes("rt_") && !JSON.stringify(s).includes("at_"), "Settings shows who is signed in, never the tokens");
  const m = await (await fetch(base + "/models")).json();
  ok(m.ok && m.automatic === "gpt-6.2-sol" && m.models.includes("gpt-5.5"), "Settings lists the models to pick from");
  ok((await post("model", { value: "gpt 5; rm" })).status === 400, "a model name with spaces is refused");
  ok((await post("model", { value: "gpt-5.5" })).status === 200 && cfg().openaiModel === "gpt-5.5", "a model can be picked");
  ok((await post("model", { value: "" })).status === 200 && cfg().openaiModel === undefined, "…and set back to automatic");
  const startR = await post("chatgpt", { start: true });
  ok(startR.status === 200 && startR.url.startsWith(ISS + "/api/accounts/authorize?"), "the site gets OpenAI's sign-in page to open");
  ok(!JSON.stringify(startR).includes("verifier"), "…and nothing secret with it");
  gpt._test.closePending();
  // from a phone (not this computer) the sign-in can't start
  const fakeReq = { socket: { remoteAddress: "192.168.1.20" }, method: "POST", headers: { "content-type": "application/json" }, on(ev, fn) { if (ev === "data") fn(Buffer.from('{"start":true}')); if (ev === "end") fn(); } };
  const phoneRes = await new Promise((done) => conn.handle(fakeReq, { writeHead(code) { this.code = code; }, end(b) { done({ code: this.code, body: JSON.parse(b) }); } }, ["api", "settings", "chatgpt"]));
  ok(phoneRes.code === 409 && /computer the Closet runs on/.test(phoneRes.body.error), "a phone is told to sign in on the computer");

  ok((await post("openai", { value: "not-a-key-at-all-1234567890" })).status === 400, "an OpenAI key must start with sk-");
  ok((await post("openai", { value: "sk-wrong-openai-key-1234567890" })).status === 400 && !cfg().openaiKey, "a key OpenAI refuses isn't saved");
  const k = await post("openai", { value: "sk-good-openai-key-1234567890" });
  ok(k.status === 200 && k.openai === true && cfg().openaiKey === "sk-good-openai-key-1234567890" && !JSON.stringify(k).includes("sk-good"), "a good OpenAI key is checked and saved, never shown");

  const out = await post("chatgpt", { remove: true });
  ok(out.status === 200 && out.chatgpt.connected === false && !cfg().chatgpt && cfg().chatgptClientId === fake.issued, "signing out forgets the tokens but keeps the registration");
  ok(fake.revoked.at(-1)?.token_type_hint === "refresh_token" && fake.revoked.at(-1).client_id === fake.issued, "…and tells OpenAI to end it");

  // after signing out, the OpenAI key is next in line
  const brain = createClosetAI({ readCfg: conn.read, chatgpt: gpt, api: API });
  ok(brain.provider() === "openai", "signed out with an OpenAI key: the key is used");
  fake.responses.length = 0;
  const r = await brain.fill([{ path: photo }], {});
  ok(r.provider === "openai" && fake.responses.at(-1).auth === "Bearer sk-good-openai-key-1234567890" && fake.responses.at(-1).body.model === "gpt-6.2", "…with the key's newest model");
  await post("openai", { remove: true });
  const none = createClosetAI({ readCfg: conn.read, chatgpt: gpt, api: API });
  const savedEnv = { k: process.env.ANTHROPIC_API_KEY, t: process.env.ANTHROPIC_AUTH_TOKEN, p: process.env.ANTHROPIC_PROFILE, h: process.env.HOME };
  delete process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_AUTH_TOKEN; delete process.env.ANTHROPIC_PROFILE; process.env.HOME = TMP;
  ok(none.provider() === null && none.ready() === false, "nothing connected: not ready");
  for (const [k2, v] of Object.entries({ ANTHROPIC_API_KEY: savedEnv.k, ANTHROPIC_AUTH_TOKEN: savedEnv.t, ANTHROPIC_PROFILE: savedEnv.p, HOME: savedEnv.h })) if (v !== undefined) process.env[k2] = v;
  ok(aiError(new Error("Could not resolve authentication method")) === "No AI connected yet. Sign in to ChatGPT or Claude.", "the no-AI message points at signing in");
  ok(aiNeedsSignIn(new Error("Could not resolve authentication method")) && !aiNeedsSignIn(new Error("socket hang up")), "only a missing or ended sign-in asks to sign in");
  ok((fs.statSync(cfgPath).mode & 0o077) === 0 || process.platform === "win32", "config.json stays owner-only");
  srv.close();
}

server.close(); server.closeAllConnections?.();
fs.rmSync(TMP, { recursive: true, force: true });
console.log(`openai: ${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
