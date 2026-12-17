// 👕 Closet: brand logos (web/brands.js, server/logos.js) against a stand-in icon service. Never goes online.
//   node tests/logos.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createLogos, sniff } from "../server/logos.js";
import { brandKey, LOGOS, DOMAINS } from "../web/brands.js";

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log("FAIL:", m); } };
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "closet-logos-"));

const png = (w) => { const b = Buffer.alloc(64); b.writeUInt32BE(0x89504e47, 0); b.writeUInt32BE(w, 16); b.writeUInt32BE(w, 20); return b; };
ok(brandKey("Levi’s") === "levis" && brandKey("H&M") === "handm" && brandKey("Hermès") === "hermes" && brandKey("The North Face") === "thenorthface", "brand names are matched however they're typed");
ok(LOGOS.nike && LOGOS.vinted && /^[0-9A-F]{6}$/i.test(LOGOS.nike.hex) && LOGOS.nike.path.startsWith("M"), "vector logos are built in");
ok(DOMAINS.depop === "depop.com" && DOMAINS.grailed === "grailed.com" && Object.keys(DOMAINS).length > 150, "official sites for the marketplaces and 150+ brands");
ok(Object.values(DOMAINS).every((d) => /^[a-z0-9.-]+\.[a-z]{2,}$/.test(d)), "every site is a plain domain");
ok(sniff(png(128)).width === 128 && sniff(Buffer.from("<svg onload=alert(1)>")) === null, "PNG read; SVG from other sites refused");

let calls = [];
const answers = { "a/carhartt.com": png(16), "b/carhartt.com": png(180), "a/gucci.com": png(128), "a/depop.com": Buffer.from("<html>blocked</html>") };
const fetchImpl = async (url) => { calls.push(url); const b = answers[url]; return b ? { ok: true, arrayBuffer: async () => b } : { ok: false }; };
const logos = createLogos({ dir: TMP, fetchImpl, sources: (d) => [`a/${d}`, `b/${d}`] });

const g = await logos.get("gucci");
ok(g && g.type === "image/png" && fs.existsSync(path.join(TMP, "gucci.png")), "a brand's icon is fetched and kept");
calls = [];
await logos.get("gucci");
ok(calls.length === 0, "…and never fetched again");
const c = await logos.get("carhartt");
ok(c && fs.readFileSync(c.file).readUInt32BE(16) === 180 && calls.includes("b/carhartt.com"), "a tiny 16 px icon is skipped for the brand site's own one");
ok((await logos.get("depop")) === null && fs.existsSync(path.join(TMP, "depop.none")), "a page instead of an image: no logo, the name is shown");
calls = [];
ok((await logos.get("depop")) === null && calls.length === 0, "…and it isn't asked again for 3 days");
ok((await logos.get("someunknownbrand")) === null && calls.length === 0, "an unknown brand never leaves this computer");
const [x, y] = await Promise.all([logos.get("nike"), logos.get("nike")]);
ok(calls.filter((u) => u === "a/nike.com").length === 1, "two pages asking at once share one fetch");

const res = () => { const r = { headers: null, body: null }; return Object.assign(r, { writeHead(code, h) { r.code = code; r.headers = h; }, end() { r.done = true; } }); };
const bad = res(); await logos.handle({ method: "GET" }, bad, "../config"); ok(bad.code === 404, "only plain brand keys are served");
fs.rmSync(TMP, { recursive: true, force: true });
console.log(`logos: ${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
