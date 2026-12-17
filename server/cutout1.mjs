// 👕 Closet: the first background remover (IMG.LY), run as its own short process by server/cutout.js, so the server
// keeps answering the page while a photo is being cut out (in the server's own process it held everything up for
// seconds at a time).
//   node server/cutout1.mjs <engine dir> <photo> <out.png>
// Prints one line of JSON: { ok: true } or { error }.
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import path from "node:path";
import fs from "node:fs";

const [engineDir, src, outPng] = process.argv.slice(2).map((a) => path.resolve(a));
try {
  const req = createRequire(path.join(engineDir, "package.json"));
  const entry = req.resolve("@imgly/background-removal-node");
  const { removeBackground } = await import(pathToFileURL(entry).href);
  const blob = await removeBackground(pathToFileURL(src).href, { publicPath: pathToFileURL(path.dirname(entry)).href + "/", model: "medium", output: { format: "image/png", quality: 1 } });
  fs.writeFileSync(outPng, Buffer.from(await blob.arrayBuffer()));
  process.stdout.write('{"ok":true}\n');
  process.exit(0);
} catch (e) {
  process.stdout.write(JSON.stringify({ error: String(e?.message || e).slice(0, 300) }) + "\n");
  process.exit(1);
}
