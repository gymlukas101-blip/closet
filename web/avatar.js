// 👕 Closet: the owner's avatar, and the greeting on the first open of the day.
//
// The avatar is one SVG drawn here (no image file), built in parts so it can move: head, hair, brows, eyelids,
// pupils, mouth, a waving hand. A small rig drives the parts with springs toward a pose, so every change of
// expression eases like Apple's Memoji: it blinks, looks toward the pointer, smiles, winks, is surprised, thinks,
// laughs and waves. Likeness: black tousled hair with a fringe, thick straight brows, dark brown eyes, a stud in
// each ear, light stubble, a black crew-neck tee.
//
//   const a = createAvatar();  a.el (the <svg>)  a.pose("happy")  a.wave()  a.look(x, y)  a.play([...])  a.stop()
//   greet({ name, line, dock })   the full-screen hello, once a day (hello.js keeps the date in localStorage)
const NS = "http://www.w3.org/2000/svg";
let uid = 0;
const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

// what each expression asks of the rig (anything left out goes back to REST)
const REST = { smile: 0.05, open: 0, round: 0, blinkL: 0, blinkR: 0, browL: 0, browR: 0, browTilt: 0, lookX: 0, lookY: 0, tilt: 0, lift: 0, squint: 0, wave: 0, mouthX: 0 };
export const POSES = {
  rest: {},
  happy: { smile: 1, open: 0.45, browL: 0.35, browR: 0.35, squint: 0.35, lift: 0.3 },
  laugh: { smile: 1, open: 0.9, browL: 0.5, browR: 0.5, squint: 0.8, lift: 0.6, tilt: -3 },
  wink: { smile: 0.9, open: 0, blinkL: 1, browR: 0.6, browL: -0.2, tilt: 4, squint: 0.2 },
  wow: { smile: 0, open: 0.85, round: 1, browL: 1, browR: 1, lift: 0.5 },
  think: { smile: 0.1, lookX: 0.7, lookY: -0.6, browL: 0.9, browR: -0.3, browTilt: 0.5, mouthX: 0.6, tilt: -4 },
  shy: { smile: 0.7, lookX: -0.4, lookY: 0.5, browL: 0.3, browR: 0.3, browTilt: -0.6, tilt: 5 },
  sleepy: { smile: 0.15, blinkL: 0.7, blinkR: 0.7, browL: -0.3, browR: -0.3, tilt: 3 },
  proud: { smile: 0.8, blinkL: 0.9, blinkR: 0.9, browL: 0.2, browR: 0.2, lift: 0.4, squint: 0.3 },
};

// tousled hair: swept, pointed locks around the crown, the same every time (a small seeded generator)
function crown() {
  let s = 23; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const cx = 120, cy = 98, n = 12, a0 = Math.PI * 1.12, a1 = -Math.PI * 0.12, pt = (a, r) => [cx + Math.cos(a) * r * 1.1, cy - Math.sin(a) * r * 0.9];
  const f = (q) => `${q[0].toFixed(1)},${q[1].toFixed(1)}`;
  let d = "";
  for (let i = 0; i < n; i++) { // each lock swells out, then ends in a point that leans with the sweep of the hair
    const a = a0 + ((a1 - a0) * i) / n, da = (a1 - a0) / n, b = pt(a, 65), top = Math.sin(((i + 2.5) / n) * Math.PI * 0.86);
    const r = 68 + top * 13 + rnd() * 13 - (i < 2 || i > n - 3 ? 12 : 0), lean = 0.15 + rnd() * 0.75;
    const t = pt(a + da * lean, r), c1 = pt(a + da * (lean - 0.4), r - 5), c2 = pt(a + da * (lean + 0.35), r - 8), nb = pt(a + da, 65 + rnd() * 3);
    d += (i ? "" : `M${f(b)}`) + `Q${f(c1)} ${f(t)}Q${f(c2)} ${f(nb)}`;
  }
  return d + "L178,122 L62,122 Z";
}

// the fringe: locks that fall over the forehead to the brows, longest between the eyes
function fringe() {
  const tips = [[173, 109], [162, 104], [151, 111], [139, 105], [123, 126], [112, 106], [101, 112], [90, 104], [79, 110], [68, 106]];
  let d = "M186,120Q183,108 179,100";
  for (const [x, y] of tips) d += `L${x + 5},${y - 9}Q${x + 2.5},${y - 3} ${x},${y}Q${x - 1.5},${y - 5} ${x - 4.5},${y - 9}`;
  return d + "Q58,106 54,120C48,74 70,27 120,26C170,27 192,74 186,120Z";
}

function markup(k) {
  return `
<defs>
  <radialGradient id="${k}skin" cx="46%" cy="38%" r="72%"><stop offset="0" stop-color="#ba7e54"/><stop offset=".55" stop-color="#9a6440"/><stop offset="1" stop-color="#7a4829"/></radialGradient>
  <linearGradient id="${k}neck" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7c4a2b"/><stop offset="1" stop-color="#9d6540"/></linearGradient>
  <linearGradient id="${k}hair" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3a2e2b"/><stop offset=".45" stop-color="#1c1514"/><stop offset="1" stop-color="#0d0a0a"/></linearGradient>
  <linearGradient id="${k}tee" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2a2a2d"/><stop offset="1" stop-color="#0c0c0e"/></linearGradient>
  <radialGradient id="${k}cheek" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#d9825f" stop-opacity=".26"/><stop offset="1" stop-color="#d9825f" stop-opacity="0"/></radialGradient>
  <radialGradient id="${k}iris" cx="42%" cy="38%" r="70%"><stop offset="0" stop-color="#5a3520"/><stop offset=".6" stop-color="#2e1a10"/><stop offset="1" stop-color="#170c07"/></radialGradient>
  <radialGradient id="${k}stud" cx="35%" cy="30%" r="80%"><stop offset="0" stop-color="#fff"/><stop offset=".6" stop-color="#dfe6f0"/><stop offset="1" stop-color="#9aa7b8"/></radialGradient>
  <filter id="${k}soft" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="5"/></filter>
  <filter id="${k}soft2" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="2.2"/></filter>
  <clipPath id="${k}eyeL"><ellipse cx="98" cy="123" rx="12" ry="6.8"/></clipPath>
  <clipPath id="${k}eyeR"><ellipse cx="142" cy="123" rx="12" ry="6.8"/></clipPath>
  <clipPath id="${k}head"><path d="M67,106C67,60 92,44 120,44C148,44 173,60 173,106C173,144 158,180 141,193C130,201 110,201 99,193C82,180 67,144 67,106Z"/></clipPath>
  <clipPath id="${k}mouthc"><path data-p="mouthClip" d=""/></clipPath>
</defs>
<g data-p="all">
  <g data-p="body">
    <path d="M48,262C50,228 72,211 94,203Q120,216 146,203C168,211 190,228 192,262Z" fill="url(#${k}tee)"/>
    <path d="M93,203Q120,222 147,203" fill="none" stroke="#3a3a3e" stroke-width="5" stroke-linecap="round"/>
    <path d="M93,170L93,205Q120,218 147,205L147,170Z" fill="url(#${k}neck)"/>
  </g>
  <g data-p="head">
    <g data-p="hairBack"><path d="${crown()}" fill="url(#${k}hair)"/></g>
    <g data-p="ears">
      <ellipse cx="66" cy="124" rx="9" ry="14" fill="#9c6340"/><ellipse cx="67.5" cy="124" rx="4.5" ry="8.5" fill="#7f4c2c" opacity=".55"/>
      <ellipse cx="174" cy="124" rx="9" ry="14" fill="#9c6340"/><ellipse cx="172.5" cy="124" rx="4.5" ry="8.5" fill="#7f4c2c" opacity=".55"/>
      <g data-p="studs"><circle cx="64.5" cy="136" r="3.1" fill="url(#${k}stud)" stroke="#8793a5" stroke-width=".5"/><circle cx="63.6" cy="135" r="1.1" fill="#fff"/><circle cx="175.5" cy="136" r="3.1" fill="url(#${k}stud)" stroke="#8793a5" stroke-width=".5"/><circle cx="174.6" cy="135" r="1.1" fill="#fff"/></g>
    </g>
    <path d="M67,106C67,60 92,44 120,44C148,44 173,60 173,106C173,144 158,180 141,193C130,201 110,201 99,193C82,180 67,144 67,106Z" fill="url(#${k}skin)"/>
    <g clip-path="url(#${k}head)">
      <ellipse cx="120" cy="200" rx="60" ry="30" fill="#6b3d22" opacity=".35" filter="url(#${k}soft)"/>
      <path d="M76,158Q82,186 103,196Q120,203 137,196Q158,186 164,158" fill="none" stroke="#3a2418" stroke-width="10" opacity=".17" filter="url(#${k}soft2)"/><ellipse cx="120" cy="190" rx="15" ry="7" fill="#2b1a11" opacity=".2" filter="url(#${k}soft2)"/>
      <ellipse cx="84" cy="146" rx="16" ry="12" fill="url(#${k}cheek)" data-p="cheekL"/><ellipse cx="156" cy="146" rx="16" ry="12" fill="url(#${k}cheek)" data-p="cheekR"/>
      <ellipse cx="104" cy="78" rx="26" ry="14" fill="#fff" opacity=".1" filter="url(#${k}soft)"/>
    </g>
    <g data-p="face">
      <g data-p="eyeL" transform="translate(98 124) scale(1.12) translate(-98 -123)"><g clip-path="url(#${k}eyeL)"><ellipse cx="98" cy="123" rx="12" ry="6.8" fill="#fbf7f2"/><g data-p="pupilL"><circle cx="98" cy="123" r="7.7" fill="url(#${k}iris)"/><circle cx="98" cy="123" r="3.5" fill="#0a0504"/><circle cx="95.8" cy="120.6" r="1.7" fill="#fff" opacity=".95"/></g>
        <path data-p="lidL" d="" fill="#9a6340"/></g><path data-p="lashL" d="" fill="none" stroke="#1a1210" stroke-width="1.7" stroke-linecap="round"/></g>
      <g data-p="eyeR" transform="translate(142 124) scale(1.12) translate(-142 -123)"><g clip-path="url(#${k}eyeR)"><ellipse cx="142" cy="123" rx="12" ry="6.8" fill="#fbf7f2"/><g data-p="pupilR"><circle cx="142" cy="123" r="7.7" fill="url(#${k}iris)"/><circle cx="142" cy="123" r="3.5" fill="#0a0504"/><circle cx="139.8" cy="120.6" r="1.7" fill="#fff" opacity=".95"/></g>
        <path data-p="lidR" d="" fill="#9a6340"/></g><path data-p="lashR" d="" fill="none" stroke="#1a1210" stroke-width="1.7" stroke-linecap="round"/></g>
      <path data-p="browL" d="M82.5,113.5Q83,109 88,108Q100,104.5 111.5,106.5Q114,107 113.8,110.5L113.5,113Q113,115.5 110,115Q98,113 87,116.5Q82.5,118 82.5,113.5Z" fill="#1a1210"/>
      <path data-p="browR" d="M157.5,113.5Q157,109 152,108Q140,104.5 128.5,106.5Q126,107 126.2,110.5L126.5,113Q127,115.5 130,115Q142,113 153,116.5Q157.5,118 157.5,113.5Z" fill="#1a1210"/>
      <ellipse cx="98" cy="135" rx="12" ry="3" fill="#6b3d22" opacity=".22" filter="url(#${k}soft2)"/><ellipse cx="142" cy="135" rx="12" ry="3" fill="#6b3d22" opacity=".22" filter="url(#${k}soft2)"/>
      <path data-p="crease" d="M86,117.5Q98,113 110,117.5M130,117.5Q142,113 154,117.5" fill="none" stroke="#7a4829" stroke-width="1.3" stroke-linecap="round" opacity=".45"/>
      <g data-p="nose">
        <ellipse cx="120" cy="159" rx="15" ry="3.8" fill="#5e3319" opacity=".34" filter="url(#${k}soft2)"/>
        <path d="M112,127Q110,140 106,147M128,127Q130,140 134,147" fill="none" stroke="#6f4126" stroke-width="4" stroke-linecap="round" opacity=".22" filter="url(#${k}soft2)"/>
        <path d="M119.5,126L119.5,143" stroke="#cf9668" stroke-width="5.5" stroke-linecap="round" opacity=".38" filter="url(#${k}soft2)"/>
        <ellipse cx="107.5" cy="151.5" rx="6.6" ry="5" fill="#96603c"/><ellipse cx="132.5" cy="151.5" rx="6.6" ry="5" fill="#96603c"/>
        <ellipse cx="120" cy="148.5" rx="11.4" ry="8.6" fill="#a86f48"/>
        <path d="M101.5,152Q101,157 107,157.5M138.5,152Q139,157 133,157.5" fill="none" stroke="#6a3c22" stroke-width="1.5" stroke-linecap="round" opacity=".5"/>
        <ellipse cx="113" cy="155" rx="3.4" ry="1.9" fill="#4f2a15" opacity=".7"/><ellipse cx="127" cy="155" rx="3.4" ry="1.9" fill="#4f2a15" opacity=".7"/>
        <ellipse cx="118.5" cy="145" rx="4.6" ry="4" fill="#fff" opacity=".26" filter="url(#${k}soft2)"/>
      </g>
      <path d="M102,163Q120,158.5 138,163" fill="none" stroke="#2b1a11" stroke-width="3.4" stroke-linecap="round" opacity=".3" filter="url(#${k}soft2)" data-p="tache"/>
      <g data-p="mouth">
        <path data-p="mouthIn" d="" fill="#4a1c1c"/>
        <g clip-path="url(#${k}mouthc)"><path data-p="teeth" d="" fill="#fbfbf8"/><ellipse data-p="tongue" cx="120" cy="186" rx="9" ry="4.2" fill="#d8686f"/></g>
        <path data-p="lipLow" d="" fill="none" stroke="#9b6152" stroke-width="7.4" stroke-linecap="round"/><path data-p="lipShine" d="" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" opacity=".2"/>
        <path data-p="lipUp" d="" fill="#844840"/>
        <path data-p="lipLine" d="" fill="none" stroke="#4a211d" stroke-width="1.8" stroke-linecap="round"/>
      </g>
    </g>
    <g data-p="hairFront">
      <path d="M78,101Q100,94 127,110Q150,96 170,103L170,112Q150,104 127,119Q100,102 78,110Z" fill="#4a2a18" opacity=".24" filter="url(#${k}soft2)" clip-path="url(#${k}head)"/>
      <path d="M57,96Q50,112 57,126Q60,118 64,113Q67,121 73,108ZM183,96Q190,112 183,126Q180,118 176,113Q173,121 167,108Z" fill="url(#${k}hair)"/>
      <path d="${fringe()}" fill="url(#${k}hair)"/>
      <path d="M125,112C128,97 123,80 111,68M151,104C152,90 146,77 137,68M101,104C101,91 96,80 88,72M79,102C78,91 74,82 69,76M173,102C175,90 171,79 165,71M96,46Q112,35 132,39" fill="none" stroke="#4a3c38" stroke-width="6.5" stroke-linecap="round" opacity=".36" filter="url(#${k}soft2)"/>
    </g>
  </g>
  <g data-p="hand" opacity="0">
    <g data-p="handIn">
      <rect x="185" y="176" width="22" height="64" rx="10" fill="#a86c45" transform="rotate(16 196 182)"/>
      <rect x="179" y="150" width="34" height="38" rx="13" fill="#b0744a"/>
      <rect x="180" y="121" width="33" height="46" rx="13" fill="#b0744a"/><path d="M188.5,126L188.5,150M196.5,124L196.5,150M204.5,126L204.5,150" fill="none" stroke="#8a5431" stroke-width="1.3" stroke-linecap="round" opacity=".35"/><rect x="172" y="150" width="10" height="27" rx="5" fill="#a86c45" transform="rotate(-24 180 174)"/>
      <path d="M186,170Q196,178 207,170" fill="none" stroke="#8a5431" stroke-width="1.6" stroke-linecap="round" opacity=".5"/>
      
    </g>
  </g>
</g>`;
}

export function createAvatar({ size = 120, idle = true } = {}) {
  const k = "av" + ++uid + "-";
  const el = document.createElementNS(NS, "svg");
  el.setAttribute("viewBox", "0 -24 240 286"); el.setAttribute("width", size); el.setAttribute("height", Math.round(size * 286 / 240));
  el.setAttribute("class", "memo"); el.setAttribute("role", "img"); el.setAttribute("aria-label", "Your avatar");
  el.innerHTML = markup(k);
  const P = {}; for (const n of el.querySelectorAll("[data-p]")) P[n.dataset.p] = n;
  const cur = { ...REST }, vel = Object.fromEntries(Object.keys(REST).map((x) => [x, 0])), goal = { ...REST };
  let look = { x: 0, y: 0 }, blink = 0, raf = 0, last = 0, t = 0, nextBlink = 1.5, alive = true, timers = [], waveOn = 0;

  function draw() {
    const c = cur, breathe = Math.sin(t * 1.7) * 0.6;
    const lx = Math.max(-1, Math.min(1, c.lookX + look.x)), ly = Math.max(-1, Math.min(1, c.lookY + look.y));
    P.head.setAttribute("transform", `translate(${(lx * 2.4).toFixed(2)},${(-c.lift * 5 + breathe + ly * 1.4).toFixed(2)}) rotate(${(c.tilt + lx * 2).toFixed(2)} 120 190) translate(120 196) scale(1.16) translate(-120 -196)`);
    P.body.setAttribute("transform", `translate(0,${(breathe * 0.35).toFixed(2)})`);
    P.face.setAttribute("transform", `translate(${(lx * 4.2).toFixed(2)},${(ly * 3).toFixed(2)})`);
    P.hairFront.setAttribute("transform", `translate(${(lx * 1.6).toFixed(2)},${(ly * 1).toFixed(2)})`);
    P.hairBack.setAttribute("transform", `translate(${(-lx * 1.8).toFixed(2)},${(-ly * 0.8).toFixed(2)})`);
    P.ears.setAttribute("transform", `translate(${(-lx * 1.2).toFixed(2)},0)`);
    for (const [s, ex, b] of [["L", 98, c.blinkL], ["R", 142, c.blinkR]]) {
      const shut = Math.min(1, Math.max(b, blink, 0.36 - c.round * 0.16 - Math.max(0, c['brow' + s]) * 0.1) + c.squint * 0.28), y = 114 + shut * 14.5, low = c.squint * 2.6 + (c.smile > 0.6 ? (c.smile - 0.6) * 3 : 0);
      // the upper lid comes down over the eye (and the lower one up a little in a smile)
      P["lid" + s].setAttribute("d", `M${ex - 14},108L${ex + 14},108L${ex + 14},${y.toFixed(2)}Q${ex},${(y + 3.2 * (1 - shut)).toFixed(2)} ${ex - 14},${y.toFixed(2)}Z M${ex - 14},${(133 - low).toFixed(2)}Q${ex},${(130.5 - low).toFixed(2)} ${ex + 14},${(133 - low).toFixed(2)}L${ex + 14},136L${ex - 14},136Z`);
      const ly2 = 115.6 + shut * 8.6, bow = 5.2 * (1 - shut) - shut * 1.8;
      P["lash" + s].setAttribute("d", `M${ex - 12},${(ly2 + 3.2 * (1 - shut)).toFixed(2)}Q${ex},${(ly2 - bow).toFixed(2)} ${ex + 12},${(ly2 + 3.2 * (1 - shut)).toFixed(2)}`);
      P["pupil" + s].setAttribute("transform", `translate(${(lx * 3.4).toFixed(2)},${(ly * 2.4 + 0.6).toFixed(2)})`);
    }
    P.crease.setAttribute("opacity", (0.45 * (1 - Math.min(1, Math.max(c.blinkL, c.blinkR, blink) * 1.4))).toFixed(2));
    P.browL.setAttribute("transform", `translate(0,${(-c.browL * 6).toFixed(2)}) rotate(${(-c.browTilt * 9 - c.browL * 2).toFixed(2)} 97 107)`);
    P.browR.setAttribute("transform", `translate(0,${(-c.browR * 6).toFixed(2)}) rotate(${(c.browTilt * 9 + c.browR * 2).toFixed(2)} 143 107)`);
    // the mouth: a line that curves into a smile, and opens (rounder for "oh!")
    const w = 17 - c.round * 6.5 + c.smile * 3, mx = 120 + c.mouthX * 4, my = 168.5 - c.smile * 1.6, up = c.smile * 6.2 - c.round * 1.5, o = Math.max(0, c.open) * 10;
    const x0 = (mx - w).toFixed(2), x1 = (mx + w).toFixed(2), yc = (my - up * 0.55).toFixed(2), top = `M${x0},${yc}Q${mx.toFixed(2)},${(my + up * 0.9 - c.round * o * 0.35).toFixed(2)} ${x1},${yc}`;
    const inner = `${top}Q${(mx + w * (0.9 + c.round * 0.3)).toFixed(2)},${(my + up + o * 1.25).toFixed(2)} ${mx.toFixed(2)},${(my + up + o * 1.3).toFixed(2)}Q${(mx - w * (0.9 + c.round * 0.3)).toFixed(2)},${(my + up + o * 1.25).toFixed(2)} ${x0},${yc}Z`;
    P.lipLine.setAttribute("d", top);
    P.mouthIn.setAttribute("d", o > 0.6 ? inner : ""); P.mouthClip.setAttribute("d", o > 0.6 ? inner : "M0,0Z");
    P.teeth.setAttribute("d", `M${x0},${yc}Q${mx.toFixed(2)},${(my + up * 0.9).toFixed(2)} ${x1},${yc}L${x1},${(Number(yc) + 5.5).toFixed(2)}Q${mx.toFixed(2)},${(my + up * 0.9 + 6.5).toFixed(2)} ${x0},${(Number(yc) + 5.5).toFixed(2)}Z`); P.teeth.setAttribute("opacity", c.round > 0.3 ? 0 : 1);
    P.tongue.setAttribute("cy", (my + up + o * 1.3 + 1.5).toFixed(2));
    const cy0 = my + up * 0.9 - c.round * o * 0.35, mid = (Number(yc) + cy0) / 2, lt = mid - 5.8 - c.round * 1.5, lw = w * 0.86, op = Math.min(1, o / 4), ly0 = 0.3 * Number(yc) + 0.7 * (my + up + o * 1.25) + 2.8 - op * 1.2;
    P.lipUp.setAttribute("d", `M${x0},${yc}Q${(mx - w * 0.5).toFixed(2)},${(lt - 0.6).toFixed(2)} ${(mx - 3.4).toFixed(2)},${lt.toFixed(2)}Q${mx.toFixed(2)},${(lt + 2).toFixed(2)} ${(mx + 3.4).toFixed(2)},${lt.toFixed(2)}Q${(mx + w * 0.5).toFixed(2)},${(lt - 0.6).toFixed(2)} ${x1},${yc}Q${mx.toFixed(2)},${cy0.toFixed(2)} ${x0},${yc}Z`);
    P.lipLow.setAttribute("d", `M${(mx - lw * 0.7).toFixed(2)},${ly0.toFixed(2)}Q${mx.toFixed(2)},${(my + up + o * 1.3 + 6.4 - op * 2.6 + up * 0.25).toFixed(2)} ${(mx + lw * 0.7).toFixed(2)},${ly0.toFixed(2)}`);
    P.lipLow.setAttribute("stroke-width", (8 - op * 3).toFixed(2)); P.lipShine.setAttribute("opacity", (0.2 * (1 - op) * Math.max(0, 1 - c.smile * 1.6)).toFixed(2)); P.tongue.setAttribute("opacity", c.open > 0.7 ? 1 : 0);
    P.lipShine.setAttribute("d", `M${(mx - 5).toFixed(2)},${(ly0 + 1.6).toFixed(2)}Q${mx.toFixed(2)},${(my + up + o * 1.3 + 4.6 + up * 0.25).toFixed(2)} ${(mx + 3).toFixed(2)},${(ly0 + 1.6).toFixed(2)}`);
    P.cheekL.setAttribute("opacity", (0.55 + c.smile * 0.45).toFixed(2)); P.cheekR.setAttribute("opacity", (0.55 + c.smile * 0.45).toFixed(2));
    // the hand: comes up from below, then waves from the wrist
    const hv = c.wave; P.hand.setAttribute("opacity", Math.min(1, hv * 1.6).toFixed(2));
    P.hand.setAttribute("transform", `translate(${(10 + 8 * (1 - hv)).toFixed(2)},${(70 * (1 - hv)).toFixed(2)})`);
    P.handIn.setAttribute("transform", `rotate(${(hv > 0.5 ? Math.sin(t * 9) * 16 * waveOn + 6 : 6).toFixed(2)} 196 200)`);
  }
  function step(now) {
    raf = 0; if (!alive) return;
    const dt = Math.min(0.05, (now - last) / 1000 || 0.016); last = now; t += dt;
    let moving = waveOn > 0;
    for (const key in cur) { // a spring per value: quick, with a little overshoot, like Apple's default spring
      const stiff = key === "blinkL" || key === "blinkR" ? 420 : key === "wave" ? 90 : 170, damp = key === "blinkL" || key === "blinkR" ? 34 : key === "wave" ? 14 : 17;
      const a = (goal[key] - cur[key]) * stiff - vel[key] * damp; vel[key] += a * dt; cur[key] += vel[key] * dt;
      if (Math.abs(vel[key]) > 0.002 || Math.abs(goal[key] - cur[key]) > 0.002) moving = true;
    }
    if (idle && !reduced()) { // blinks, a few seconds apart, sometimes two
      nextBlink -= dt;
      if (nextBlink < 0) { blink = 1; timers.push(setTimeout(() => { blink = 0; kick(); }, 110)); nextBlink = Math.random() < 0.18 ? 0.32 : 2.4 + Math.random() * 3.4; }
    }
    draw();
    if (moving || (idle && !reduced() && el.isConnected && !document.hidden)) raf = requestAnimationFrame(step);
  }
  const kick = () => { if (!raf && alive) { last = performance.now(); raf = requestAnimationFrame(step); } };
  const api = {
    el,
    pose(name = "rest", ms = 0) { Object.assign(goal, REST, POSES[name] || {}, { wave: goal.wave }); kick(); if (ms) timers.push(setTimeout(() => api.pose("rest"), ms)); return api; },
    wave(ms = 2200) { goal.wave = 1; waveOn = 1; kick(); timers.push(setTimeout(() => { goal.wave = 0; timers.push(setTimeout(() => { waveOn = 0; }, 500)); kick(); }, ms)); return api; },
    look(x, y) { look = { x: Math.max(-1, Math.min(1, x)) * 0.8, y: Math.max(-1, Math.min(1, y)) * 0.8 }; kick(); return api; },
    // a little scene: [["wow", 500], ["happy", 1400], ["wink", 700]] plays each pose for its time, then rests
    play(seq) { let at = 0; for (const [name, ms] of seq) { timers.push(setTimeout(() => api.pose(name), at)); at += ms; } timers.push(setTimeout(() => api.pose("rest"), at)); return api; },
    snap(name = "rest") { Object.assign(goal, REST, POSES[name] || {}); Object.assign(cur, goal); for (const x in vel) vel[x] = 0; draw(); return api; },
    stop() { alive = false; cancelAnimationFrame(raf); timers.forEach(clearTimeout); },
    _cur: cur,
  };
  draw(); kick();
  return api;
}

// ------------------------------------------------------------------ the hello, once a day
const partOfDay = (h) => (h < 5 ? "Good evening" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening");
// Full-screen, frosted: the avatar springs up, is surprised to see you, smiles and waves; the words come in one by one.
// It goes by itself after a few seconds (or on a tap, Return or Escape) and the avatar flies to its place by the title.
export function greet({ name = "", line = "", dock = null, now = new Date(), stay = 5200 } = {}) {
  if (document.querySelector(".hello")) return null;
  const still = reduced();
  const a = createAvatar({ size: 220 });
  const wrap = document.createElement("div");
  wrap.className = "hello"; wrap.setAttribute("role", "dialog"); wrap.setAttribute("aria-label", "Welcome back"); wrap.setAttribute("aria-modal", "true");
  const words = `${partOfDay(now.getHours())},`.split(" ");
  wrap.innerHTML = `<div class="hello-in"><div class="hello-av"><span class="hello-glow"></span></div>
    <h1 class="hello-t">${words.map((w, i) => `<span style="--i:${i}">${w}</span>`).join(" ")} <span class="hello-name" style="--i:${words.length}"></span></h1>
    <p class="hello-p" style="--i:${words.length + 2}"></p><button class="hello-go" style="--i:${words.length + 3}">Continue</button></div>`;
  wrap.querySelector(".hello-name").textContent = (name || "there") + ".";
  wrap.querySelector(".hello-p").textContent = line;
  wrap.querySelector(".hello-av").append(a.el);
  document.body.append(wrap);
  // a real dialog: the page behind can't be reached or scrolled, and the keyboard starts on Continue
  const before = document.activeElement, behind = [...document.body.children].filter((x) => x !== wrap && !x.inert), scroll0 = document.documentElement.style.overflow;
  for (const x of behind) x.inert = true;
  document.documentElement.style.overflow = "hidden";
  wrap.tabIndex = -1; wrap.focus({ preventScroll: true }); // focus is inside; the ring on Continue shows once Tab is pressed
  if (still) a.snap("happy");
  else { a.snap("wow"); a.play([["wow", 520], ["happy", 1500], ["laugh", 700], ["happy", 900], ["wink", 800], ["happy", 600]]); setTimeout(() => a.wave(2400), 500); }
  const move = (e) => { const r = a.el.getBoundingClientRect(); a.look((e.clientX - (r.left + r.width / 2)) / (innerWidth / 2), (e.clientY - (r.top + r.height / 2)) / (innerHeight / 2)); };
  addEventListener("pointermove", move, { passive: true });
  let gone = false;
  const close = () => {
    if (gone) return; gone = true; clearTimeout(timer); removeEventListener("pointermove", move); removeEventListener("keydown", key, true);
    let ended = false;
    const end = () => {
      if (ended) return; ended = true;
      a.stop(); wrap.remove(); for (const x of behind) x.inert = false; document.documentElement.style.overflow = scroll0;
      try { before?.focus?.({ preventScroll: true }); } catch {}
      dock?.dispatchEvent(new CustomEvent("landed"));
    };
    if (still || !a.el.animate) return end();
    wrap.classList.add("out");
    // the avatar flies to its place by the title (FLIP: measure both, animate the difference)
    const from = a.el.getBoundingClientRect(), to = dock?.getBoundingClientRect();
    if (to && to.width) {
      a.el.animate([{ transform: "none" }, { transform: `translate(${to.left + to.width / 2 - (from.left + from.width / 2)}px,${to.top + to.height / 2 - (from.top + from.height / 2)}px) scale(${to.width / from.width})` }],
        { duration: 620, easing: "cubic-bezier(.32,.72,0,1)", fill: "forwards" }).onfinish = end;
      setTimeout(end, 900); // if the animation never reports back
    } else setTimeout(end, 420);
  };
  const key = (e) => { if (e.key === "Tab") { e.preventDefault(); wrap.querySelector(".hello-go").focus(); return; } if (["Escape", "Enter", " "].includes(e.key)) { e.preventDefault(); e.stopPropagation(); close(); } };
  addEventListener("keydown", key, true);
  wrap.addEventListener("click", close);
  const timer = setTimeout(close, stay);
  return { close, avatar: a };
}
