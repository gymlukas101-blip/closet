// 👕 Closet: ChatGPT and OpenAI for filling in listings (used by server/ai.js and server/settings.js).
//
// Two ways in, both ending at OpenAI's Responses API (POST /v1/responses):
//
// 1. Sign in with ChatGPT: the owner's ChatGPT plan (Plus or Pro) pays for the work, no API key. This is OpenAI's
//    self-serve route for free, open apps that run on the user's own computer. The flow is OAuth 2.0 with PKCE (S256)
//    and OpenID Connect against https://auth.openai.com:
//      - the site asks for a sign-in (start()); we listen on http://127.0.0.1:<port>/auth/callback (loopback only:
//        OpenAI accepts 127.0.0.1, never "localhost") and send the browser to OpenAI's sign-in page, where the owner
//        picks Google, Apple, Microsoft or e-mail. That page and Google's are the real ones: the Closet never sees a
//        password.
//      - the first sign-in registers the Closet with client_id "dynamic_agent_client"; OpenAI hands back the app's own
//        client_id with the code, and every later sign-in and refresh reuses it (kept as "chatgptClientId").
//      - scopes: openid profile email offline_access resource.invoke chatgpt.tokens.use.direct, resource
//        https://api.openai.com/v1. The last scope is the "use your ChatGPT plan" permission: without it we only know
//        who signed in.
//      - the ID token is checked here (RS256 signature against OpenAI's published keys, issuer, audience, nonce, expiry).
//      - the access token is refreshed before it runs out; refresh tokens rotate, so the new one is saved at once.
//    The ChatGPT plan's allowance is shared with ChatGPT and Codex, and the owner can cap what each app may use in
//    ChatGPT's settings. When it is used up OpenAI answers 429 and the site says so.
// 2. An OpenAI API key (platform.openai.com), billed per use to that API account. For anyone without a ChatGPT plan.
//
// Tokens and keys live only in config.json (owner-only, server/settings.js) and never go back to the browser.
// Written for the Closet from OpenAI's published protocol; no code from OpenAI's DevKit is used.
import crypto from "node:crypto";
import http from "node:http";

const ISSUER = "https://auth.openai.com";
const API = "https://api.openai.com/v1";
const SCOPES = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
const PLAN_SCOPE = "chatgpt.tokens.use.direct";
const CALLBACK = "/auth/callback";
const SIGNIN_MINUTES = 10;
// refresh answers that mean the sign-in is over (anything else, like a busy or blocked server, is tried again later)
const ENDED = /^(invalid_grant|invalid_client|invalid_refresh_token|token_expired|account_mismatch|refresh_token_[a-z_]+|unauthorized_client)$/;

export class OpenAIError extends Error {
  constructor(status, code, message) { super(message || code || `OpenAI answered ${status}`); this.status = status; this.code = code || ""; this.openai = true; }
}
const say = (status, msg) => Object.assign(new Error(msg), { status });
const b64json = (s) => JSON.parse(Buffer.from(s, "base64url").toString("utf8"));
const randomValue = () => crypto.randomBytes(32).toString("base64url");

// ======================================================================== Sign in with ChatGPT
// read/update: config.json (server/settings.js). issuer/api/port: only tests change them.
export function createChatGPT({ read, update, fetchImpl = (...a) => globalThis.fetch(...a), issuer = process.env.CLOSET_OPENAI_ISSUER || ISSUER,
  api = process.env.CLOSET_OPENAI_API || API, port = Number(process.env.CLOSET_SIGNIN_PORT) || 5191, appName = "Closet", log = () => {}, timeoutMs = 20000 } = {}) {
  let pending = null;   // the sign-in in progress: { server, state, nonce, verifier, redirectUri, timer }
  let lastError = "";   // shown in Settings until the next try
  let refreshing = null;

  async function getJson(url, opts = {}) {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const r = await fetchImpl(url, { ...opts, redirect: "error", signal: ctl.signal });
      let body = null; try { body = await r.json(); } catch {}
      return { r, body };
    } catch { throw say(502, "Couldn't reach OpenAI. Check the internet connection and try again."); }
    finally { clearTimeout(t); }
  }

  let disco = null;
  async function discovery() {
    if (disco) return disco;
    const { r, body } = await getJson(`${issuer}/.well-known/openid-configuration`, { headers: { accept: "application/json" } });
    const origin = new URL(issuer).origin;
    if (!r.ok || !body || body.issuer !== issuer || ["authorization_endpoint", "token_endpoint", "jwks_uri"].some((k) => typeof body[k] !== "string" || new URL(body[k]).origin !== origin)
      || (body.revocation_endpoint !== undefined && new URL(body.revocation_endpoint).origin !== origin)) throw say(502, "OpenAI's sign-in settings couldn't be checked. Try again in a minute.");
    disco = body; return disco;
  }

  let keys = null;
  async function keyFor(kid, fresh) {
    if (!keys || fresh) {
      const d = await discovery();
      const { r, body } = await getJson(d.jwks_uri, { headers: { accept: "application/json" } });
      if (!r.ok || !Array.isArray(body?.keys)) throw say(502, "OpenAI's sign-in keys couldn't be loaded. Try again in a minute.");
      keys = body.keys;
    }
    return keys.find((k) => k.kid === kid && (k.kty === "RSA"));
  }
  // the ID token: who signed in. Checked fully before anything is saved.
  async function verifyIdToken(idToken, clientId, nonce) {
    const parts = String(idToken || "").split(".");
    if (parts.length !== 3) throw say(502, "OpenAI's answer didn't hold a valid sign-in. Try again.");
    let header, claims;
    try { header = b64json(parts[0]); claims = b64json(parts[1]); } catch { throw say(502, "OpenAI's answer didn't hold a valid sign-in. Try again."); }
    if (header.alg !== "RS256") throw say(502, "OpenAI's sign-in used an unexpected signature. Try again.");
    const jwk = (await keyFor(header.kid)) || (await keyFor(header.kid, true));
    if (!jwk) throw say(502, "OpenAI's sign-in key wasn't found. Try again in a minute.");
    const ok = crypto.verify("RSA-SHA256", Buffer.from(parts[0] + "." + parts[1]), crypto.createPublicKey({ key: jwk, format: "jwk" }), Buffer.from(parts[2], "base64url"));
    const d = await discovery(), now = Date.now() / 1000;
    const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!ok || claims.iss !== d.issuer || !aud.includes(clientId) || (aud.length > 1 && claims.azp !== clientId) || (claims.azp !== undefined && claims.azp !== clientId)
      || !(claims.exp > now - 5) || typeof claims.sub !== "string" || !claims.sub || (nonce !== undefined && claims.nonce !== nonce)) {
      throw say(502, "OpenAI's sign-in couldn't be verified, so nothing was saved. Try again.");
    }
    const auth = claims["https://api.openai.com/auth"] || {};
    return { sub: claims.sub, email: typeof claims.email === "string" ? claims.email.slice(0, 200) : "", name: typeof claims.name === "string" ? claims.name.slice(0, 120) : "",
      plan: typeof auth.chatgpt_plan_type === "string" ? auth.chatgpt_plan_type.slice(0, 40) : "" };
  }

  async function tokenRequest(fields) {
    const d = await discovery();
    const { r, body } = await getJson(d.token_endpoint, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" }, body: new URLSearchParams(fields) });
    if (!r.ok || !body || typeof body.access_token !== "string") {
      const code = typeof body?.error === "string" ? body.error : body?.error?.code || "";
      throw new OpenAIError(r.status, code, code ? ERRORS[code] || `OpenAI refused the sign-in (${code}). Try again.` : `OpenAI answered ${r.status}. Try again.`);
    }
    return body;
  }
  const scopesOf = (body, before = []) => (typeof body.scope === "string" ? body.scope.split(/\s+/).filter(Boolean) : before);

  // ------------------------------------------------------------------ start, callback, finish
  // answering: the callback being answered keeps its connection until its page is sent (idle ones are closed)
  function closePending(answering = false) {
    if (!pending) return;
    clearTimeout(pending.timer);
    try { pending.server.close(); answering ? pending.server.closeIdleConnections?.() : pending.server.closeAllConnections?.(); } catch {}
    pending = null;
  }

  let starting = null;
  function start() { starting ||= begin().finally(() => { starting = null; }); return starting; }
  async function begin() {
    lastError = "";
    const d = await discovery();
    closePending();
    const state = randomValue(), nonce = randomValue(), verifier = randomValue();
    const saved = read().chatgptClientId;
    const p = { state, nonce, verifier, savedClientId: typeof saved === "string" ? saved : undefined };
    p.server = http.createServer((req, res) => onCallback(p, req, res));
    p.server.requestTimeout = 15000; p.server.headersTimeout = 10000;
    p.port = await new Promise((ok, bad) => {
      const tryPort = (n, again) => {
        p.server.once("error", (e) => (e.code === "EADDRINUSE" && again ? tryPort(0, false) : bad(say(500, "The sign-in couldn't start on this computer: " + e.code))));
        p.server.listen({ port: n, host: "127.0.0.1" }, () => ok(p.server.address().port));
      };
      tryPort(port, true); // only the port may change between sign-ins; the host must stay 127.0.0.1
    });
    p.redirectUri = `http://127.0.0.1:${p.port}${CALLBACK}`;
    p.timer = setTimeout(() => { if (pending === p) { lastError = "The sign-in timed out. Try again."; closePending(); } }, SIGNIN_MINUTES * 60000);
    pending = p;
    const u = new URL(d.authorization_endpoint);
    u.search = new URLSearchParams({
      client_id: p.savedClientId || "dynamic_agent_client", response_type: "code", redirect_uri: p.redirectUri, scope: SCOPES,
      resource: "https://api.openai.com/v1", state, nonce, code_challenge_method: "S256",
      code_challenge: crypto.createHash("sha256").update(verifier).digest("base64url"),
    }).toString();
    if (!p.savedClientId) u.searchParams.set("agent_name_hint", appName);
    const email = read().chatgpt?.email;
    if (email) u.searchParams.set("login_hint", email);
    return { url: u.toString() };
  }

  function page(res, status, title, text, ok) {
    const script = "setTimeout(function(){try{window.close()}catch(e){}},1200);history.replaceState(null,'','/auth/done');";
    const hash = crypto.createHash("sha256").update(script).digest("base64");
    res.writeHead(status, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer",
      "content-security-policy": `default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-${hash}'; frame-ancestors 'none'; base-uri 'none'` });
    const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
    res.end(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f5f5f7;color:#1d1d1f;font:17px/1.4 -apple-system,BlinkMacSystemFont,system-ui,sans-serif}
@media(prefers-color-scheme:dark){body{background:#000;color:#f5f5f7}}main{max-width:360px;padding:32px;text-align:center}.i{font-size:44px}h1{font-size:24px;margin:12px 0 6px}p{color:#86868b;margin:0}</style>
<main><div class="i">${ok ? "✓" : "!"}</div><h1>${esc(title)}</h1><p>${esc(text)}</p></main>${ok ? `<script>${script}</script>` : ""}</html>`);
  }

  async function onCallback(p, req, res) {
    try { await answer(p, req, res); }
    catch {
      lastError = "The sign-in didn't finish. Try again.";
      try { if (!res.headersSent) page(res, 500, "Not signed in", lastError, false); else res.end(); } catch {}
    }
  }
  async function answer(p, req, res) {
    let url;
    try { url = new URL(req.url, `http://127.0.0.1:${p.port}`); } catch { res.writeHead(400); return res.end(); }
    if (req.method !== "GET" || req.headers.host !== `127.0.0.1:${p.port}` || url.pathname !== CALLBACK || pending !== p) { res.writeHead(404); return res.end("Not found"); }
    const st = url.searchParams.get("state") || "";
    const hash = (v) => crypto.createHash("sha256").update(v).digest();
    if (url.searchParams.getAll("state").length !== 1 || !crypto.timingSafeEqual(hash(st), hash(p.state))) {
      return page(res, 400, "Start again from the Closet", "This sign-in window is out of date. Close it and press Sign in with ChatGPT again.", false);
    }
    closePending(true); // one answer per sign-in
    const fail = (msg) => { lastError = msg; page(res, 400, "Not signed in", msg, false); };
    if (url.searchParams.has("error")) {
      const code = url.searchParams.get("error");
      return fail(code === "access_denied" ? "The sign-in was cancelled. You can try again any time." : ERRORS[code] || "OpenAI didn't finish the sign-in. Try again.");
    }
    const code = url.searchParams.get("code"), returned = url.searchParams.get("client_id");
    const clientId = returned || p.savedClientId;
    if (!code || url.searchParams.getAll("code").length !== 1 || url.searchParams.getAll("client_id").length > 1 || !clientId || !/^[A-Za-z0-9_-]{1,200}$/.test(clientId)
      || clientId === "dynamic_agent_client" || (p.savedClientId && returned && returned !== p.savedClientId)) {
      return fail("OpenAI didn't finish registering the Closet. Try again.");
    }
    try {
      let body;
      try { body = await tokenRequest({ grant_type: "authorization_code", client_id: clientId, code, code_verifier: p.verifier, redirect_uri: p.redirectUri, resource: "https://api.openai.com/v1" }); }
      catch (e) { if (e.code === "invalid_client") update((c) => { delete c.chatgptClientId; }); throw e; } // the next sign-in registers afresh
      // the registration is kept from here on, so signing in again reuses it
      if (clientId !== p.savedClientId) update((c) => { c.chatgptClientId = clientId; });
      const who = await verifyIdToken(body.id_token, clientId, p.nonce);
      const scopes = scopesOf(body);
      if (typeof body.refresh_token !== "string" || !body.refresh_token) throw say(502, "OpenAI didn't allow staying signed in. Try again and allow everything the Closet asks for.");
      update((c) => {
        c.chatgpt = { clientId, ...who, scopes, access: body.access_token, refresh: body.refresh_token,
          expiresAt: Date.now() + Math.max(60, Number(body.expires_in) || 3600) * 1000, at: new Date().toISOString() };
      });
      models = null;
      if (!scopes.includes(PLAN_SCOPE)) {
        lastError = "Signed in, but \"Use your ChatGPT plan\" wasn't allowed, so the Closet can't fill in listings with it. Sign in again and allow it.";
        return page(res, 200, "Almost there", lastError, false);
      }
      log("signed in with ChatGPT");
      return page(res, 200, "Signed in to ChatGPT", "You can close this window and go back to the Closet.", true);
    } catch (e) {
      return fail(e.status && e.message ? e.message : "The sign-in didn't finish. Try again.");
    }
  }

  // ------------------------------------------------------------------ tokens
  function connection() { const c = read().chatgpt; return c && typeof c === "object" && c.access ? c : null; }
  // a working access token, refreshed first when it has under 2 minutes left (or force)
  async function token(force = false) {
    const c = connection();
    if (!c) throw say(409, "Sign in with ChatGPT first (Settings).");
    if (c.broken) throw new OpenAIError(401, "reauth", "The ChatGPT sign-in has ended. Sign in again in Settings.");
    if (!force && c.expiresAt - Date.now() > 120000) return c.access;
    refreshing ||= (async () => {
      try {
        const body = await tokenRequest({ grant_type: "refresh_token", client_id: c.clientId, refresh_token: c.refresh, resource: "https://api.openai.com/v1" });
        let who = {};
        if (body.id_token !== undefined) {
          who = await verifyIdToken(body.id_token, c.clientId);
          if (who.sub !== c.sub) throw new OpenAIError(401, "account_mismatch", "A different ChatGPT account came back. Sign in again in Settings.");
        }
        update((x) => {
          if (!x.chatgpt || x.chatgpt.refresh !== c.refresh) return; // signed out or in again meanwhile
          Object.assign(x.chatgpt, who, { access: body.access_token, refresh: typeof body.refresh_token === "string" && body.refresh_token ? body.refresh_token : x.chatgpt.refresh,
            scopes: scopesOf(body, x.chatgpt.scopes), expiresAt: Date.now() + Math.max(60, Number(body.expires_in) || 3600) * 1000, refreshedAt: Date.now() });
          delete x.chatgpt.broken;
        });
        return body.access_token;
      } catch (e) {
        if (e.openai && ENDED.test(e.code)) {
          update((x) => { if (x.chatgpt && x.chatgpt.refresh === c.refresh) x.chatgpt.broken = true; if (e.code === "invalid_client") delete x.chatgptClientId; });
          throw new OpenAIError(401, e.code, (ERRORS[e.code] || "The ChatGPT sign-in has ended.") + " Sign in again in Settings."); }
        throw e;
      } finally { refreshing = null; }
    })();
    return refreshing;
  }

  // keeps the sign-in alive while the Closet sits unused: a refresh token that isn't used for weeks can lapse, so
  // the sign-in is refreshed once a week (as Codex does every 8 days). One at a time, like every refresh.
  async function keepAlive(everyMs = 7 * 864e5) {
    const c = connection();
    if (!c || c.broken || !c.refresh) return false;
    const last = c.refreshedAt || Date.parse(c.at) || 0;
    if (Date.now() - last < everyMs) return false;
    try { await token(true); log("kept the ChatGPT sign-in fresh"); return true; }
    catch (e) { log("ChatGPT keep-alive: " + (e.message || e)); return false; }
  }
  async function signOut() {
    closePending();
    const c = connection();
    update((x) => { delete x.chatgpt; }); // the Closet's registration (chatgptClientId) stays, so signing in again reuses it
    models = null; lastError = "";
    if (!c?.refresh) return { revoked: true };
    try {
      const d = await discovery();
      if (!d.revocation_endpoint) return { revoked: false };
      const { r } = await getJson(d.revocation_endpoint, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token: c.refresh, token_type_hint: "refresh_token", client_id: c.clientId }) });
      return { revoked: r.status === 200 };
    } catch { return { revoked: false }; }
  }

  function status() {
    const c = connection();
    return {
      connected: !!c && !c.broken, broken: !!c?.broken, pending: !!pending, error: lastError,
      plan: !!c && (c.scopes || []).includes(PLAN_SCOPE), email: c?.email || "", name: c?.name || "", planType: c?.plan || "",
    };
  }

  // models this sign-in may use (cached for 6 hours)
  let models = null;
  async function listModels() {
    if (models && models.until > Date.now()) return models.list;
    const list = await fetchModels(api, await token(), fetchImpl);
    models = { list, until: Date.now() + 6 * 3600e3 };
    return list;
  }

  return { start, token, keepAlive, signOut, status, listModels, api, _test: { verifyIdToken, closePending, pending: () => pending } };
}

// ======================================================================== models
// both answers: the ChatGPT catalog ({models: [{slug, display_name, visibility}]}) and the API's ({data: [{id}]})
export async function fetchModels(api, token, fetchImpl = globalThis.fetch) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 20000);
  try {
    const r = await fetchImpl(`${api}/models`, { headers: { authorization: `Bearer ${token}`, accept: "application/json" }, redirect: "error", signal: ctl.signal });
    let body = null; try { body = await r.json(); } catch {}
    if (!r.ok) throw errorFrom(r.status, body);
    if (Array.isArray(body?.models)) return body.models.filter((m) => m && m.visibility !== "hide" && m.visibility !== "hidden" && typeof m.slug === "string").map((m) => String(m.slug).slice(0, 100));
    if (Array.isArray(body?.data)) return body.data.filter((m) => typeof m?.id === "string").map((m) => m.id.slice(0, 100));
    return [];
  } catch (e) { if (e.openai) throw e; throw new OpenAIError(0, "network", "Couldn't reach OpenAI. Check the internet connection."); }
  finally { clearTimeout(t); }
}
// the newest full-size GPT model in the list (OpenAI renames models often, so nothing is hard-coded)
const NOT_FOR_US = /mini|nano|audio|realtime|image|tts|transcribe|search|codex|oss|embed|instruct|moderation|dall|whisper|davinci|babbage|computer|preview|deep-research/i;
export function pickModel(list) {
  const ok = list.map((id, i) => ({ id, i, m: /^gpt-(\d+)(?:\.(\d+))?/i.exec(id) })).filter((x) => x.m && !NOT_FOR_US.test(x.id));
  ok.sort((a, b) => (+b.m[1] - +a.m[1]) || ((+b.m[2] || 0) - (+a.m[2] || 0)) || (a.id.length - b.id.length) || (a.i - b.i));
  return ok[0]?.id || list.find((id) => /^gpt-/i.test(id) && !NOT_FOR_US.test(id)) || null;
}

// ======================================================================== the Responses API
// One request, streamed. content: [{type: "input_text"|"input_image", ...}]. Returns { text, usage, model, searches }.
export async function respond({ api = API, token, model, instructions, content, schema, search = true, fetchImpl = globalThis.fetch, timeoutMs = 300000 }) {
  const body = {
    model, instructions, store: false, stream: true,
    input: [{ role: "user", content }],
    ...(search ? { tools: [{ type: "web_search", user_location: { type: "approximate", country: "US" } }] } : {}),
    ...(schema ? { text: { format: { type: "json_schema", name: "listing", schema, strict: true } } } : {}),
  };
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), timeoutMs);
  let r;
  try {
    r = await fetchImpl(`${api}/responses`, { method: "POST", redirect: "error", signal: ctl.signal,
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "text/event-stream" }, body: JSON.stringify(body) });
  } catch { clearTimeout(t); throw new OpenAIError(0, "network", "Couldn't reach OpenAI. Check the internet connection."); }
  try {
    if (!r.ok) { let b = null; try { b = await r.json(); } catch {} throw errorFrom(r.status, b); }
    const type = (r.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    if (type === "application/json") return fromResponse(await r.json(), "");
    let text = "", buf = "", done = null;
    const dec = new TextDecoder();
    const handle = (raw) => {
      const data = raw.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).replace(/^ /, "")).join("\n");
      if (!data || data === "[DONE]") return;
      let ev; try { ev = JSON.parse(data); } catch { throw new OpenAIError(502, "bad_stream", "OpenAI's answer came back garbled. Try again."); }
      if (ev.type === "response.output_text.delta" && typeof ev.delta === "string") { text += ev.delta; if (text.length > 4e6) throw new OpenAIError(502, "too_long", "The answer was too long. Try again."); }
      else if (ev.type === "response.completed") done = ev.response || {};
      else if (ev.type === "response.incomplete") throw new OpenAIError(502, "incomplete", "The model stopped before finishing. Try again.");
      else if (ev.type === "response.failed") { const e = ev.response?.error || {}; throw errorFrom(500, { error: e }); }
      else if (ev.type === "error") throw errorFrom(500, { error: ev.error || ev });
    };
    for await (const chunk of r.body) {
      buf += dec.decode(chunk, { stream: true });
      let m;
      while ((m = /\r?\n\r?\n/.exec(buf))) { handle(buf.slice(0, m.index).replace(/\r/g, "")); buf = buf.slice(m.index + m[0].length); if (done) break; }
      if (done) break;
    }
    if (!done && buf.trim()) handle(buf.replace(/\r/g, ""));
    if (!done) throw new OpenAIError(502, "cut_off", "The connection to OpenAI dropped before the answer was finished. Try again.");
    return fromResponse(done, text);
  } catch (e) {
    if (e.openai) throw e;
    throw new OpenAIError(0, "network", "The connection to OpenAI dropped. Try again.");
  } finally { clearTimeout(t); try { await r?.body?.cancel?.(); } catch {} }
}
function fromResponse(resp, streamed) {
  const out = Array.isArray(resp.output) ? resp.output : [];
  let text = streamed;
  if (!text) for (const o of out) if (o.type === "message") for (const c of o.content || []) if (c.type === "output_text") text += c.text || "";
  const refusal = out.some((o) => o.type === "message" && (o.content || []).some((c) => c.type === "refusal"));
  if (!text && refusal) throw new OpenAIError(422, "refusal", "The model declined to describe this photo.");
  const u = resp.usage || {};
  return { text, model: resp.model || "", searches: out.filter((o) => o.type === "web_search_call").length, usage: { input: u.input_tokens || 0, output: u.output_tokens || 0 } };
}

// readable messages for OpenAI's error codes (Sign in with ChatGPT and the API)
const ERRORS = {
  subscription_sharing_user_not_eligible: "This ChatGPT account can't use its plan in other apps (it needs Plus or Pro).",
  subscription_sharing_usage_limit_exceeded: "Your ChatGPT plan's allowance for apps is used up for now. It frees up again later; you can check it, or this app's limit, in ChatGPT › Settings.",
  subscription_sharing_usage_unavailable: "ChatGPT couldn't check your plan's usage just now. Try again in a minute.",
  subscription_sharing_unsupported_capability: "ChatGPT plan usage doesn't support part of this request.",
  subscription_sharing_route_not_supported: "ChatGPT plan usage doesn't support this kind of request.",
  subscription_sharing_invalid_user: "ChatGPT couldn't confirm your plan for this sign-in. Sign in again in Settings.",
  subscription_sharing_user_unavailable: "Your ChatGPT account is unavailable just now. Try again shortly.",
  chatpass_v2_scope_not_authorized: "This sign-in didn't allow \"Use your ChatGPT plan\". Sign in again and allow it.",
  invalid_client: "OpenAI no longer recognises the Closet's registration. Sign out and sign in again.",
  invalid_grant: "The sign-in code had expired.",
  invalid_refresh_token: "The ChatGPT sign-in has ended.",
  refresh_token_expired: "The ChatGPT sign-in has ended.",
  refresh_token_invalidated: "The ChatGPT sign-in has ended.",
  refresh_token_reused: "The ChatGPT sign-in has ended.",
  token_expired: "The ChatGPT sign-in has ended.",
  invalid_api_key: "OpenAI didn't accept the API key. Make a new one at platform.openai.com.",
  insufficient_quota: "The OpenAI API account is out of credit. Add some at platform.openai.com › Billing.",
  model_not_found: "That model isn't available to this account. Pick another in Settings, or leave it on Automatic.",
  rate_limit_exceeded: "OpenAI is busy (rate limit). Try again in a minute.",
  server_error: "OpenAI had a problem. Try again.",
};
export function errorFrom(status, body) {
  const e = body?.error && typeof body.error === "object" ? body.error : body && typeof body.error === "string" ? { code: body.error } : {};
  const code = String(e.code || e.type || "").slice(0, 80);
  let msg = ERRORS[code];
  if (!msg) {
    if (status === 401) msg = "OpenAI didn't accept the sign-in or key. Sign in again in Settings.";
    else if (status === 429) msg = "OpenAI is busy (rate limit). Try again in a minute.";
    else if (status === 400 || status === 422) msg = "OpenAI couldn't use the request: " + String(e.message || code || "bad request").replace(/sk-[A-Za-z0-9_-]+/g, "sk-…").slice(0, 160);
    else msg = `OpenAI had a problem (${status}). Try again.`;
  }
  const err = new OpenAIError(status, code, msg);
  err.param = typeof e.param === "string" ? e.param.slice(0, 80) : "";
  err.detail = String(e.message || "").slice(0, 300);
  return err;
}
