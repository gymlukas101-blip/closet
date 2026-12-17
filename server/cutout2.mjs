// 👕 Closet: the second background remover (BiRefNet-lite), run as its own short process by server/cutout.js so the
// server stays quick while it works and gets all of its memory back after.
//   node server/cutout2.mjs <engine dir> <model.onnx> <photo> <out.png>
// Prints one line of JSON: { solid, semi, ok, failed } (see maskScore in server/cutout.js), or { error }.
import { createRequire } from "node:module";
import path from "node:path";
import fs from "node:fs";
import { maskScore } from "./cutout.js";

const [engineDir, modelPath, src, outPng] = process.argv.slice(2).map((a) => path.resolve(a));
try {
  const req = createRequire(path.join(engineDir, "package.json"));
  const ort = req("onnxruntime-node"), sharpMod = req("sharp"), sharp = sharpMod.default || sharpMod, N = 1024;
  const session = await ort.InferenceSession.create(modelPath, { graphOptimizationLevel: "all", enableCpuMemArena: false, enableMemPattern: false, executionMode: "sequential" });
  // sRGB with exactly 3 channels, even for a black-and-white photo
  const { data, info: im } = await sharp(src).rotate().removeAlpha().toColourspace("srgb").raw().toBuffer({ resolveWithObject: true });
  if (im.channels !== 3) throw new Error("photo has " + im.channels + " channels");
  const small = await sharp(data, { raw: { width: im.width, height: im.height, channels: 3 } }).resize(N, N, { fit: "fill", kernel: "lanczos3" }).raw().toBuffer();
  // as the model was trained: scaled by the brightest value, then ImageNet's mean and spread
  let mx = 1; for (const v of small) if (v > mx) mx = v;
  const MEAN = [0.485, 0.456, 0.406], STD = [0.229, 0.224, 0.225], t = new Float32Array(3 * N * N);
  for (let i = 0; i < N * N; i++) for (let c = 0; c < 3; c++) t[c * N * N + i] = (small[i * 3 + c] / mx - MEAN[c]) / STD[c];
  const out = await session.run({ [session.inputNames[0]]: new ort.Tensor("float32", t, [1, 3, N, N]) });
  const o = out[session.outputNames[0]].data;
  let lo = Infinity, hi = -Infinity; const pr = new Float32Array(N * N);
  for (let i = 0; i < N * N; i++) { const v = 1 / (1 + Math.exp(-o[i])); pr[i] = v; if (v < lo) lo = v; if (v > hi) hi = v; }
  const m = Buffer.alloc(N * N); for (let i = 0; i < N * N; i++) m[i] = Math.round(((pr[i] - lo) / (hi - lo || 1)) * 255);
  // sharp hands back 3 channels after resizing a 1-channel image, so take the first one
  const { data: alpha, info: ai } = await sharp(m, { raw: { width: N, height: N, channels: 1 } }).resize(im.width, im.height, { fit: "fill", kernel: "lanczos3" })
    .extractChannel(0).raw().toBuffer({ resolveWithObject: true });
  if (ai.channels !== 1 || alpha.length !== im.width * im.height) throw new Error("mask came out the wrong shape");
  const rgba = Buffer.alloc(im.width * im.height * 4);
  for (let i = 0, j = 0; i < im.width * im.height; i++, j += 4) { rgba[j] = data[i * 3]; rgba[j + 1] = data[i * 3 + 1]; rgba[j + 2] = data[i * 3 + 2]; rgba[j + 3] = alpha[i]; }
  fs.writeFileSync(outPng, await sharp(rgba, { raw: { width: im.width, height: im.height, channels: 4 } }).png().toBuffer());
  process.stdout.write(JSON.stringify(maskScore(alpha, im.width, im.height)) + "\n");
  process.exit(0);
} catch (e) {
  process.stdout.write(JSON.stringify({ error: String(e?.message || e).slice(0, 300) }) + "\n");
  process.exit(1);
}
