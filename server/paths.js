// Where the Closet keeps everything that is yours and not code: the inventory (closet.json), the photos, your keys
// (config.json), the background-removal engine, the marketplace browser profiles and posting jobs. Outside the code
// folder, so updating or replacing the code never touches them, and nothing private can be committed.
//
//   Windows: %LOCALAPPDATA%\Closet
//   macOS:   ~/Library/Application Support/Closet
//   Linux:   $XDG_DATA_HOME/Closet, else ~/.local/share/Closet
//   CLOSET_HOME=<folder> uses another folder (tests use a temporary one).
import os from "node:os";
import path from "node:path";

function base() {
  if (process.env.CLOSET_HOME) return path.resolve(process.env.CLOSET_HOME);
  const home = os.homedir();
  if (process.platform === "win32") return path.join(process.env.LOCALAPPDATA || path.join(home, "AppData", "Local"), "Closet");
  if (process.platform === "darwin") return path.join(home, "Library", "Application Support", "Closet");
  return path.join(process.env.XDG_DATA_HOME || path.join(home, ".local", "share"), "Closet");
}
if (!process.env.CLOSET_HOME) process.env.CLOSET_HOME = base(); // the posting helper (a child process) finds the same folder

export const STATE = base();
export const CONFIG = path.join(STATE, "config.json");
export const browserDir = (platform) => path.join(STATE, "browser", platform);
