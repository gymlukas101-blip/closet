// 👕 Closet: the browser each marketplace's profile lives in, and a sign-in window that is just that browser.
//
// Why: Depop and Grailed (both behind Cloudflare) refuse a browser that a program drives, and Chrome tells every site
// when one does (navigator.webdriver). Signing in in the posting helper's window showed Depop's "Sorry, not authorized
// (403)" and Grailed's "You have been blocked". So the sign-in window is now the computer's own Chrome or Edge, opened
// like any other window, which nothing drives or watches. You sign in and close it; then the Closet checks once, in its
// own window, that the profile is signed in, and whether the marketplace lets that window in at all. The Closet never
// hides that its own window is driven by a program: a marketplace that refuses it gets "Post it yourself" instead.
//
// One browser per profile, for good: a profile (its saved sign-ins) is tied to the browser that made it, so the choice
// is written next to it (browser.json) and the posting helper uses that same browser.
//   pickBrowser(profile) → { exe, kind: chrome|edge|chromium|custom } or null (none on this computer: Playwright's
//   Chromium has to be downloaded first, server/browser.js)
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawn } from "node:child_process";

export function installedBrowsers(env = process.env, platform = process.platform, exists = fs.existsSync) {
  const out = [];
  const add = (kind, list) => { for (const f of list) if (f && exists(f)) { out.push({ kind, exe: f }); return; } };
  if (platform === "win32") {
    const pf = [env.PROGRAMFILES || "C:\\Program Files", env["PROGRAMFILES(X86)"] || env["ProgramFiles(x86)"] || "C:\\Program Files (x86)", env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local")];
    add("chrome", pf.map((d) => path.win32.join(d, "Google", "Chrome", "Application", "chrome.exe")));
    add("edge", pf.map((d) => path.win32.join(d, "Microsoft", "Edge", "Application", "msedge.exe")));
  } else if (platform === "darwin") {
    add("chrome", ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", path.join(os.homedir(), "Applications/Google Chrome.app/Contents/MacOS/Google Chrome")]);
    add("edge", ["/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"]);
  } else {
    add("chrome", ["/opt/google/chrome/chrome", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable"]);
    add("edge", ["/opt/microsoft/msedge/msedge", "/usr/bin/microsoft-edge"]);
  }
  return out;
}

async function bundledChromium() {
  try { const { chromium } = await import("playwright"); const f = chromium.executablePath(); return f && fs.existsSync(f) ? f : null; } catch { return null; }
}

// the browser this profile uses: the one written next to it; else (a new profile) Chrome, then Edge, then Playwright's
// Chromium. A profile from before browser.json existed was made by Chrome when the computer had it, else by Chromium.
export async function pickBrowser(profile, { env = process.env, installed = installedBrowsers(env), bundled = bundledChromium } = {}) {
  const rec = path.join(path.dirname(profile), "browser.json");
  if (env.CLOSET_BROWSER) return { exe: env.CLOSET_BROWSER, kind: "custom" };
  try { const r = JSON.parse(fs.readFileSync(rec, "utf8")); if (r.exe && fs.existsSync(r.exe)) return r; } catch {}
  const old = fs.existsSync(profile) && fs.readdirSync(profile).length > 0;
  let pick = installed.find((b) => b.kind === "chrome") || (!old && installed.find((b) => b.kind === "edge")) || null;
  if (!pick) { const exe = await bundled(); if (exe) pick = { kind: "chromium", exe }; }
  if (!pick) return null;
  try { fs.mkdirSync(path.dirname(rec), { recursive: true }); fs.writeFileSync(rec, JSON.stringify(pick)); } catch {}
  return pick;
}

// opens the browser on `url` with this profile, as an ordinary window: no remote control of any kind, so the
// marketplace sees exactly what it sees when you open it yourself. → { closed(), done (a promise), close() }
// close(): asks it to close (on Windows only you can close it cleanly, so it waits for that first; see signIn)
export function openWindow({ exe, profile, url, headless = false, noSandbox = false, spawnImpl = spawn }) {
  fs.mkdirSync(profile, { recursive: true });
  const args = [`--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "--disable-background-mode",
    ...(headless ? ["--headless=new"] : ["--start-maximized"]), ...(noSandbox ? ["--no-sandbox"] : []), url];
  const child = spawnImpl(exe, args, { stdio: "ignore", windowsHide: false });
  let exited = false;
  const done = new Promise((ok) => { child.on("exit", () => { exited = true; ok(); }); child.on("error", () => { exited = true; ok(); }); });
  async function close() {
    if (exited) return;
    try { child.kill("SIGTERM"); } catch {} // Chrome saves its cookies and closes on SIGTERM (Mac, Linux)
    await Promise.race([done, new Promise((r) => setTimeout(r, 10000))]);
    if (!exited) try { child.kill("SIGKILL"); } catch {}
  }
  return { closed: () => exited, done, close };
}
