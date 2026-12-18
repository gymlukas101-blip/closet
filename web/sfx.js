// 🔊 Closet sounds: short, quiet interface sounds in the spirit of Apple's (made here with Web Audio, no sound files).
//   sfx(name)        plays one: tap tick on off open close done success error trash shutter pop send sold magic hello
//   sfx.enabled()    on unless switched off in Settings (kept on this device only: localStorage "closet-sounds")
//   sfx.set(on)      switches them on or off
//   installSfx()     taps, switches, pickers and tabs make their sound by themselves (one listener for the whole page)
// Rules (Apple's Human Interface Guidelines on sound): quiet, short, only to confirm what you did; never needed to
// understand the screen; on iPhone it follows the ring/silent switch (audio session "ambient"), and it can be turned off.
const KEY = "closet-sounds";
let ctx = null, out = null, bus = null, noiseBuf = null, jit = 1;
const last = new Map(); // name → when it last played (one sound can't stack up on itself)

export function sfxEnabled() { try { return localStorage.getItem(KEY) !== "off"; } catch { return true; } }
export function setSfx(on) { try { localStorage.setItem(KEY, on ? "on" : "off"); } catch {} if (on) { unlock(); setTimeout(() => sfx("on"), 30); } }

function audio() {
  if (ctx) return ctx;
  const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return null;
  // iPhone and iPad (Safari 16.4+): "ambient" sounds stay quiet when the ring switch is on silent, and don't stop music
  try { if (navigator.audioSession) navigator.audioSession.type = "ambient"; } catch {}
  ctx = new AC({ latencyHint: "interactive" });
  // everything goes through a gentle limiter and a low master level (peaks well under full scale)
  const lim = ctx.createDynamicsCompressor();
  lim.threshold.value = -20; lim.knee.value = 12; lim.ratio.value = 6; lim.attack.value = 0.002; lim.release.value = 0.1;
  out = ctx.createGain(); out.gain.value = 0.5;
  // nothing under ~110 Hz: phone and laptop speakers can't play it, they only buzz
  const hp = ctx.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = 110; hp.Q.value = 0.7;
  out.connect(hp).connect(lim).connect(ctx.destination);
  noiseBuf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 1.5), ctx.sampleRate);
  const d = noiseBuf.getChannelData(0); let seed = 7;
  for (let i = 0; i < d.length; i++) { seed = (seed * 16807) % 2147483647; d[i] = (seed / 2147483647) * 2 - 1; }
  return ctx;
}
// browsers start sound only after a tap or a key: the first one wakes it (and again after the page was in the background)
function unlock() { if (!sfxEnabled()) return; let c; try { c = audio(); } catch { return; } if (c && c.state !== "running") c.resume().catch(() => {}); }

// ---- building blocks
function env(g, t, peak, attack, decay) {
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
}
// a pure tone (optionally gliding), like a small glass or a soft key
function tone(t, { f, to = f, glide = 0.05, type = "sine", peak = 0.2, attack = 0.003, decay = 0.12, pan = 0 }) {
  const o = ctx.createOscillator(), g = ctx.createGain();
  f *= jit; to *= jit;
  o.type = type; o.frequency.setValueAtTime(f, t); if (to !== f) o.frequency.exponentialRampToValueAtTime(to, t + glide);
  env(g, t, peak, attack, decay);
  let node = o.connect(g);
  if (pan && ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = pan; node = node.connect(p); }
  node.connect(bus); o.start(t); o.stop(t + attack + decay + 0.05);
}
// a bell: a tone with soft inharmonic partials (bright, then rings out), for chimes
function bell(t, f, peak = 0.16, decay = 0.6) {
  tone(t, { f, peak, attack: 0.004, decay });
  tone(t, { f: f * 2.01, peak: peak * 0.28, attack: 0.003, decay: decay * 0.5 });
  tone(t, { f: f * 3.02, peak: peak * 0.1, attack: 0.002, decay: decay * 0.25 });
}
// filtered noise: clicks, air, paper
function noise(t, { dur = 0.03, peak = 0.2, attack = 0.001, type = "bandpass", f = 3000, to = f, q = 1.2, rate = 1 }) {
  const s = ctx.createBufferSource(), fl = ctx.createBiquadFilter(), g = ctx.createGain();
  s.buffer = noiseBuf; s.playbackRate.value = rate;
  f *= jit; to *= jit;
  fl.type = type; fl.Q.value = q; fl.frequency.setValueAtTime(f, t); if (to !== f) fl.frequency.exponentialRampToValueAtTime(to, t + dur);
  env(g, t, peak, attack, Math.max(0.005, dur - attack));
  s.connect(fl).connect(g).connect(bus);
  const span = (dur + 0.05) * rate, room = Math.max(0, noiseBuf.duration - span); // the whole sound fits in the noise
  s.start(t, Math.random() * Math.min(0.3, room)); s.stop(t + dur + 0.05);
}

// ---- the sounds (each a few tens of milliseconds; the chimes under a second)
const SOUNDS = {
  // a key press: a tiny dry click with a hint of pitch
  tap: (t) => { noise(t, { dur: 0.011, peak: 0.14, f: 3800, q: 3 }); noise(t + 0.004, { dur: 0.008, peak: 0.05, f: 1900, q: 2.5 }); },
  // a picker or tab: lighter and higher than a tap
  tick: (t) => { noise(t, { dur: 0.007, peak: 0.11, f: 5600, q: 4 }); },
  // a switch turning on: a soft low knock, then a brighter click as it lands
  on: (t) => { tone(t, { f: 420, to: 520, glide: 0.03, peak: 0.08, decay: 0.04 }); noise(t + 0.028, { dur: 0.012, peak: 0.12, f: 5200, q: 1.8 }); },
  // and off: the same, landing lower
  off: (t) => { noise(t, { dur: 0.012, peak: 0.1, f: 3600, q: 1.8 }); tone(t + 0.024, { f: 380, to: 300, glide: 0.03, peak: 0.07, decay: 0.04 }); },
  // a sheet sliding up / down: a breath of air
  open: (t) => { noise(t, { dur: 0.2, peak: 0.05, attack: 0.06, type: "bandpass", f: 500, to: 2200, q: 0.8 }); },
  close: (t) => { noise(t, { dur: 0.16, peak: 0.04, attack: 0.03, type: "bandpass", f: 1800, to: 450, q: 0.8 }); },
  // something saved: one small, warm tink
  done: (t) => { bell(t, 1318.5, 0.07, 0.22); },
  // a real success: two notes up (a major third), like a little glass chime
  success: (t) => { bell(t, 1046.5, 0.11, 0.35); bell(t + 0.09, 1318.5, 0.12, 0.5); },
  // something went wrong: two soft low notes, down
  error: (t) => { tone(t, { f: 330, peak: 0.12, type: "triangle", decay: 0.12 }); tone(t + 0.11, { f: 262, peak: 0.12, type: "triangle", decay: 0.18 }); },
  // deleted: paper crumpling away, then a soft drop
  trash: (t) => { noise(t, { dur: 0.22, peak: 0.07, attack: 0.02, f: 2600, to: 600, q: 0.7, rate: 0.8 }); tone(t + 0.18, { f: 190, to: 130, glide: 0.08, peak: 0.12, decay: 0.12 }); },
  // a photo taken: a shutter's two clicks
  shutter: (t) => { noise(t, { dur: 0.03, peak: 0.16, f: 2500, q: 0.9 }); noise(t + 0.075, { dur: 0.045, peak: 0.12, f: 1700, q: 0.9 }); },
  // a photo added: a soft pop
  pop: (t) => { tone(t, { f: 880, to: 330, glide: 0.06, peak: 0.12, decay: 0.07 }); },
  // sent off (posting): a quick rising swoosh
  send: (t) => { noise(t, { dur: 0.26, peak: 0.06, attack: 0.05, f: 700, to: 3800, q: 1.1 }); tone(t + 0.02, { f: 520, to: 1250, glide: 0.2, peak: 0.05, attack: 0.04, decay: 0.2 }); },
  // sold: three bright notes up (a major arpeggio) with a sparkle
  sold: (t) => { bell(t, 1046.5, 0.1, 0.35); bell(t + 0.08, 1318.5, 0.11, 0.4); bell(t + 0.16, 1568, 0.13, 0.7); noise(t + 0.16, { dur: 0.25, peak: 0.02, f: 9000, q: 0.6, attack: 0.01 }); },
  // the AI filled something in: a soft shimmer
  magic: (t) => { [1568, 1975.5, 2349.3, 2637].forEach((f, i) => tone(t + i * 0.045, { f, peak: 0.045, attack: 0.008, decay: 0.3, pan: (i - 1.5) * 0.3 })); },
  // the daily hello: a warm, open chord that blooms
  hello: (t) => { [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(t + i * 0.06, { f, peak: 0.06, attack: 0.05, decay: 0.9, pan: (i - 1.5) * 0.25 })); },
};
export const SFX_NAMES = Object.keys(SOUNDS);
// each sound's level, matched by measuring: presses about -28 dBFS at the peak, chimes about -20, a sale about -17
const LEVEL = { tap: 3.8, tick: 4.6, on: 1.4, off: 0.85, open: 2.2, close: 2.6, done: 1.6, success: 0.55, error: 0.6, trash: 0.6, shutter: 1.4, pop: 1.1, send: 0.8, sold: 0.65, magic: 0.8, hello: 0.8 };

// a sound for something the page did by itself (not a press): only once sound is on in this tab, and only in the
// tab you're looking at
export function sfxQuiet(name) {
  if (!ctx || ctx.state !== "running" || document.visibilityState !== "visible" || !document.hasFocus()) return false;
  return sfx(name);
}
export function sfx(name) {
  if (!SOUNDS[name] || !sfxEnabled()) return false;
  let c; try { c = audio(); } catch { return false; } if (!c) return false; // never in the way of what the page does
  if (c.state !== "running") { c.resume().catch(() => {}); if (c.state !== "running") return false; }
  const now = performance.now();
  if (now - (last.get(name) || 0) < 45) return false; // a double fire plays once
  last.set(name, now);
  // presses vary a little each time (a few percent in pitch, a decibel or so in level), so a run of them sounds
  // natural, not like one recording repeated; chimes stay in tune
  const press = ["tap", "tick", "on", "off"].includes(name);
  jit = press ? 1 + (Math.random() - 0.5) * 0.06 : 1;
  try { bus = c.createGain(); bus.gain.value = (LEVEL[name] || 1) * (press ? 0.88 + Math.random() * 0.24 : 1); bus.connect(out); SOUNDS[name](c.currentTime + 0.005); } catch { return false; }
  sfx.last = name;
  return true;
}
sfx.enabled = sfxEnabled; sfx.set = setSfx;

// what makes a sound by itself: a press on a button or link (on the press, like a key), a switch, a picker, a tab
export function installSfx() {
  const quietPress = "[data-sfx=none], label.switch, label.switch *, input, select, textarea";
  const tickPress = ".seg, .seg-mini button, [role=tab]";
  addEventListener("pointerdown", (e) => {
    unlock();
    if (e.button > 0) return;
    const el = e.target.closest?.("button, a[href], [role=button], [role=tab], .tile");
    if (!el || el.matches(quietPress) || el.disabled || el.getAttribute("aria-disabled") === "true") return;
    sfx(el.matches(tickPress) ? "tick" : "tap");
  }, { capture: true, passive: true });
  // the keyboard: Enter or Space on a button sounds the same as a press
  addEventListener("click", (e) => {
    if (e.detail !== 0 || !e.isTrusted) return; // a click the page made itself (el.click()) already sounded on the press
    const el = e.target.closest?.("button, a[href], [role=button], [role=tab]");
    if (el && !el.matches(quietPress)) sfx(el.matches(tickPress) ? "tick" : "tap");
  }, { capture: true });
  addEventListener("keydown", unlock, { capture: true, passive: true });
  addEventListener("change", (e) => {
    const el = e.target;
    if (el.matches?.("label.switch input[type=checkbox], input[type=checkbox][role=switch]")) sfx(el.checked ? "on" : "off");
    else if (el.matches?.("select")) sfx("tick");
  }, { capture: true });
  // back from the background (iPhone suspends sound there): ready again on the next tap
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && ctx && ctx.state !== "running") ctx.resume().catch(() => {}); });
}
