// Your sign-ins and keys: Sign in with ChatGPT (or an OpenAI or Claude API key), an optional Photoroom key and the
// sale-e-mail sign-in, added from the site's Settings.
// They go only into config.json in the Closet's own folder (server/paths.js; owner-only, written whole through a
// temporary file) and never come back out: not in an answer, the log or an error message.
//
//   GET  /api/settings                     what is set: { chatgpt: {connected, email, …}, openai, model, claude, photoroom, mail }
//   POST /api/settings/chatgpt {start: true}  starts Sign in with ChatGPT (server/openai.js): answers {url} for the sign-in
//                                          window. Only from this computer: OpenAI sends the browser back to 127.0.0.1.
//   POST /api/settings/chatgpt {remove: true} signs out (and tells OpenAI to end the sign-in)
//   POST /api/settings/openai {value}      an OpenAI API key, checked with OpenAI first (GET /v1/models), saved as "openaiKey"
//   POST /api/settings/model {value}       the OpenAI model to use, "" for automatic (the newest); saved as "openaiModel"
//   GET  /api/settings/models              the models the ChatGPT sign-in or the OpenAI key may use, for that choice
//   POST /api/settings/claude {value}      checked with Anthropic first (GET /v1/models), then saved as "anthropicKey"
//   POST /api/settings/photoroom {value}   saved as "photoroomKey" (Photoroom has no free check call)
//   POST /api/settings/mail {value: {user, pass, host?}}   signed in over IMAP first, then saved as "mail"
//   POST /api/settings/<id> {remove: true} takes it out
//   POST /api/settings/phone {reset: true}  a new phone link: every phone signed in with the old one is out (a lost phone)
// config.json also holds "phoneKey", the secret in the phone link (server/main.js); it is made on first start.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { hostFor } from "./mail.js";
import { fetchModels, pickModel } from "./openai.js";

export const SETTING_IDS = ["chatgpt", "openai", "model", "claude", "photoroom", "mail", "phone"];
const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const KEY_RE = /^[A-Za-z0-9_~.-]{20,200}$/;

// true: signed in; false: refused; throws: couldn't reach it
async function defaultImapCheck({ user, pass, host }) {
  const { ImapFlow } = await import("imapflow");
  const c = new ImapFlow({ host, port: 993, secure: true, auth: { user, pass }, logger: false, socketTimeout: 20000 });
  try { await c.connect(); await c.logout().catch(() => {}); return true; }
  catch (e) { try { c.close(); } catch {} if (e.authenticationFailed || /auth|credentials|login/i.test(String(e.responseText || e.message))) return false; throw new Error("unreachable"); }
}

export function createSettings({ cfgPath, fetchImpl = (...a) => globalThis.fetch(...a), imapCheck = defaultImapCheck, onSaved = () => {}, timeoutMs = 15000,
  chatgpt = null, api = process.env.CLOSET_OPENAI_API || "https://api.openai.com/v1" }) {
  const read = () => {
    if (!fs.existsSync(cfgPath)) return {};
    const c = JSON.parse(fs.readFileSync(cfgPath, "utf8").replace(/^﻿/, ""));
    if (!c || typeof c !== "object" || Array.isArray(c)) throw new SyntaxError("not a JSON object");
    return c;
  };
  const write = (c) => {
    fs.mkdirSync(path.dirname(cfgPath), { recursive: true });
    const tmp = cfgPath + ".tmp";
    try { fs.writeFileSync(tmp, JSON.stringify(c, null, 2), { mode: 0o600 }); fs.renameSync(tmp, cfgPath); }
    catch (e) { try { fs.rmSync(tmp, { force: true }); } catch {} throw e; } // never leave a copy of the keys behind
    try { fs.chmodSync(cfgPath, 0o600); } catch {}
  };
  // read, change, write in one go (no await in between), so nothing written meanwhile is lost
  const update = (fn) => { const c = read(); const out = fn(c); write(c); return out; };
  const say = (status, msg) => Object.assign(new Error(msg), { status });
  const safeRead = () => { try { return read(); } catch { return {}; } };

  // the phone link's secret: made once, kept in config.json
  function phoneKey() {
    const k = safeRead().phoneKey;
    if (typeof k === "string" && k.length >= 32) return k;
    return update((c) => { if (!(typeof c.phoneKey === "string" && c.phoneKey.length >= 32)) c.phoneKey = crypto.randomBytes(24).toString("base64url"); return c.phoneKey; });
  }

  function status() {
    const c = safeRead();
    const mu = c.mail && typeof c.mail === "object" && c.mail.user ? String(c.mail.user) : "";
    return { ok: true, chatgpt: chatgpt ? chatgpt.status() : null, openai: !!c.openaiKey, model: typeof c.openaiModel === "string" ? c.openaiModel : "",
      claude: !!c.anthropicKey, photoroom: !!c.photoroomKey, mail: mu ? mu.replace(/^(.).*(@.*)$/, "$1…$2") : false };
  }

  async function ask(url, headers) {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), timeoutMs);
    try { const r = await fetchImpl(url, { headers, signal: ctl.signal, redirect: "error" }); try { await r.body?.cancel?.(); } catch {} return r; }
    catch { return null; } // a network error message can hold the key: never pass it on
    finally { clearTimeout(t); }
  }
  const cleanKey = (v, what) => {
    const k = String(v || "").trim();
    if (!KEY_RE.test(k)) throw say(400, `That doesn't look like ${/^[aeiouAEIOU]/.test(what) ? "an" : "a"} ${what}: it's one long word with no spaces. Copy it again.`);
    return k;
  };

  async function save(id, b, req) {
    read(); // throws if config.json is broken, before anything is sent anywhere
    if (id === "chatgpt") {
      if (!chatgpt) throw say(404, "Sign in with ChatGPT isn't available here.");
      if (b.remove) { const r = await chatgpt.signOut(); onSaved(id); return { msg: r.revoked ? "Signed out of ChatGPT." : "Signed out here. To be sure, remove the Closet in ChatGPT › Settings › Connected apps." }; }
      if (!b.start) throw say(400, "Send {start: true} to sign in.");
      if (!LOOPBACK.has(req?.socket?.remoteAddress)) throw say(409, "Sign in with ChatGPT on the computer the Closet runs on (OpenAI sends you back to that computer). Your phone uses it after that.");
      return { url: (await chatgpt.start()).url, msg: "" };
    }
    if (id === "openai") {
      if (b.remove) { update((c) => { delete c.openaiKey; }); onSaved(id); return { msg: "Removed." }; }
      const key = cleanKey(b.value, "OpenAI API key");
      if (!/^sk-/.test(key)) throw say(400, "An OpenAI API key starts with sk-. Copy it again from platform.openai.com › API keys.");
      const r = await ask(api + "/models", { authorization: `Bearer ${key}`, accept: "application/json" });
      if (!r) throw say(502, "Couldn't reach OpenAI to check the key, so nothing was saved. Try again in a minute.");
      if (r.status === 401 || r.status === 403) throw say(400, "OpenAI didn't accept that key. Make a new one at platform.openai.com and copy all of it.");
      if (!r.ok) throw say(502, `OpenAI answered ${r.status}, so nothing was saved. Try again in a minute.`);
      update((c) => { c.openaiKey = key; }); onSaved(id);
      return { msg: "OpenAI key saved. New photos get filled in and priced." };
    }
    if (id === "model") {
      const v = String(b.value ?? "").trim();
      if (v && !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/.test(v)) throw say(400, "That isn't a model name.");
      update((c) => { if (v) c.openaiModel = v; else delete c.openaiModel; }); onSaved(id);
      return { msg: v ? `Using ${v}.` : "Using the newest model automatically." };
    }
    if (id === "phone") {
      if (!b.reset) throw say(400, "Send {reset: true} for a new phone link.");
      update((c) => { c.phoneKey = crypto.randomBytes(24).toString("base64url"); });
      return { msg: "New phone link made. Phones signed in before are signed out: scan the new code on yours." };
    }
    if (b.remove) {
      update((c) => { delete c[{ claude: "anthropicKey", photoroom: "photoroomKey", mail: "mail" }[id]]; });
      onSaved(id);
      return { msg: "Removed." };
    }
    if (id === "claude") {
      const key = cleanKey(b.value, "Claude API key");
      if (!/^sk-ant-/.test(key)) throw say(400, "A Claude API key starts with sk-ant-. Copy it again from the Claude Console.");
      const r = await ask("https://api.anthropic.com/v1/models?limit=1", { "x-api-key": key, "anthropic-version": "2023-06-01", accept: "application/json" });
      if (!r) throw say(502, "Couldn't reach Anthropic to check the key, so nothing was saved. Try again in a minute.");
      if (r.status === 401 || r.status === 403) throw say(400, "Anthropic didn't accept that key. Make a new one in the Claude Console and copy all of it.");
      if (!r.ok) throw say(502, `Anthropic answered ${r.status}, so nothing was saved. Try again in a minute.`);
      update((c) => { c.anthropicKey = key; }); onSaved(id);
      return { msg: "Claude connected. New photos get filled in and priced." };
    }
    if (id === "photoroom") {
      const key = cleanKey(b.value, "Photoroom API key");
      update((c) => { c.photoroomKey = key; }); onSaved(id);
      return { msg: "Photoroom key saved. The next photo's background is removed with it (about $0.02 a photo)." };
    }
    // mail
    const v = b.value && typeof b.value === "object" ? b.value : {};
    const user = String(v.user || "").trim(), pass = String(v.pass || "").replace(/\s+/g, "");
    const host = String(v.host || hostFor(user) || "").trim().toLowerCase();
    if (!/^[^@\s]{1,64}@[^@\s]{1,190}\.[a-z]{2,}$/i.test(user)) throw say(400, "Type the whole e-mail address.");
    if (pass.length < 8 || pass.length > 200) throw say(400, "Paste the app password (Gmail: 16 letters).");
    // an address the Closet doesn't know the mail server of: the site then shows a "Mail server" box (needHost)
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(host)) throw Object.assign(say(400, `The Closet doesn't know the mail server for ${user.split("@")[1] || "that address"}. Type it in the Mail server box (your e-mail provider's help page calls it the IMAP server, for example imap.${user.split("@")[1] || "example.com"}).`), { extra: { needHost: true } });
    const ok = await imapCheck({ user, pass, host }).catch(() => null);
    if (ok === null) throw say(502, `Couldn't reach ${host} to check, so nothing was saved. Try again in a minute.`);
    if (!ok) throw say(400, "The mail server didn't accept that address and app password. Gmail needs an app password, not your normal one.");
    update((c) => { c.mail = { user, pass, host }; }); onSaved(id);
    return { msg: "Sale e-mails connected. The Closet checks for sales every 5 minutes." };
  }

  async function handle(req, res, parts) {
    const send = (code, obj) => { res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify(obj)); };
    if (req.method === "GET" && !parts[2]) return send(200, status());
    if (req.method === "GET" && parts[2] === "models") {
      try {
        const c = safeRead();
        const list = c.chatgpt?.access && chatgpt ? await chatgpt.listModels() : c.openaiKey ? await fetchModels(api, c.openaiKey, fetchImpl) : [];
        return send(200, { ok: true, models: list.filter((m) => /^(gpt|o\d)/i.test(m)).slice(0, 60), automatic: pickModel(list) });
      } catch (e) { return send(e.status && e.status < 600 && e.status >= 400 ? e.status : 502, { ok: false, error: e.message || "Couldn't list the models." }); }
    }
    if (req.method !== "POST") return send(405, { ok: false, error: "POST only" });
    // a JSON content type forces a browser's CORS preflight, which this server never answers: other pages can't post here
    if (!/^application\/json/i.test(req.headers["content-type"] || "")) return send(415, { ok: false, error: "JSON only" });
    const id = parts[2];
    if (!SETTING_IDS.includes(id)) return send(404, { ok: false, error: "unknown setting" });
    let b;
    try {
      b = await new Promise((ok, bad) => {
        let x = "", n = 0;
        req.on("data", (d) => { n += d.length; if (n <= 8000) x += d; else if (n > 1e6) { bad(new Error("too long")); req.destroy(); } });
        req.on("end", () => { if (n > 8000) return bad(new Error("too long")); try { ok(x ? JSON.parse(x) : {}); } catch (e) { bad(e); } });
      });
    } catch { return send(400, { ok: false, error: "That wasn't valid." }); }
    try {
      const r = await save(id, b && typeof b === "object" ? b : {}, req);
      return send(200, { ...status(), ...r });
    } catch (e) {
      if (e.status) return send(e.status, { ok: false, error: e.message, ...(e.extra || {}) });
      if (e instanceof SyntaxError) return send(500, { ok: false, error: "config.json couldn't be read, so nothing was changed. Fix or delete that file first." });
      console.error("[settings] save failed:", String(e.code || e.name || "error")); // never e.message: it could hold the value
      return send(500, { ok: false, error: "Saving failed, so nothing was changed." });
    }
  }

  return { handle, status, read: safeRead, update, phoneKey };
}
