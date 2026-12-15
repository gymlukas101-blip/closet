# 👕 Closet

Your clothes in one place. Take a photo, and the Closet removes the background, reads the labels, writes the title
and description, finds the brand, size and country of origin, and researches a price from sold listings. Every item
gets a serial number with a printable QR label. Post it to Depop, Grailed and Vinted from one screen; when it sells on
one, the Closet marks it sold everywhere and tells you which listings to take down.

It runs on your own computer: a small Node server and a web page, with your phone as the camera.

## Start

1. Install [Node.js](https://nodejs.org) (the LTS version).
2. Double-click **start.cmd** (Windows) or **start.command** (Mac). The first start installs what it needs (a few
   minutes), then opens http://localhost:5190.
   Or from a terminal: `npm install`, `npx playwright install chromium`, `npm start`.

## Set up (Settings, the gear at the top right)

| What | Why | How |
|---|---|---|
| **Claude** | Fills in listings and researches prices (about $0.10–$0.25 an item) | Run `ant auth login` on this computer, or paste an API key from platform.claude.com › API keys |
| **Phone** | Add clothes with your phone's camera | Scan the QR code with your phone (same Wi-Fi), then Share › Add to Home Screen. On Windows, the first start asks whether Node may use the network: allow it on private networks, or the phone can't connect |
| **Sale e-mails** | Marks items sold everywhere by itself | Your e-mail and an app password (Gmail: turn on 2-Step Verification, then myaccount.google.com/apppasswords). Only Depop, Grailed and Vinted mail is read, every 5 minutes; nothing is ever sent |
| **Marketplaces** | Posting to Depop and Grailed | Press **Sign in** and sign in yourself in the window that opens. Your password goes only to the marketplace |
| Photoroom (optional) | Cleaner cut-outs on fuzzy knits | A Photoroom API key (about $0.02 a photo). Without one, background removal runs free on this computer |

## How posting works, and why it isn't fully automatic

None of the three marketplaces lets a personal seller post through an official, open API:

- **Depop**'s Partner API is invitation-only (developers@depop.com), and its US terms from January 1, 2027 ban
  unapproved bots.
- **Grailed** has no API at all.
- **Vinted**'s terms (October 8, 2026) ban third-party listing apps, and it suspends accounts it catches.

So the Closet does the most it can without putting your accounts at risk:

| Marketplace | Mode | What happens |
|---|---|---|
| Depop, Grailed | **You press Post** (default) | The Closet opens the sell page in your own signed-in browser, uploads the photos and fills in every field it finds. You check it and press Post; the listing link comes back by itself |
| Depop, Grailed | **Auto** (opt-in) | The same, and it presses Post itself when every required field was found. Against the spirit of the marketplaces' rules: your account, your call |
| Vinted | **Copy kit** | Save the photos, copy the title and description, open Vinted, paste the listing link back |

A sale e-mail counts by itself only when your mail server confirms it came from the marketplace (DKIM or DMARC in
its Authentication-Results). Anything else shows at the top of the Closet for you to check.

**Sold anywhere** (from a sale e-mail or **Mark as sold**): the item is sold, and every other listing turns
**Take down**. Press it to open that listing, take it down, then press **It's down**.

The sell-form field finders in `server/selectors.json` are first guesses: they could not be checked against the live
sites. A field the Closet can't find is listed as "fill this yourself", never guessed. If a site changes, run
`node server/post.mjs --calibrate depop` (or grailed): it saves what the form looks like, so the finders can be fixed.

The full research, with sources: [docs/RESEARCH.md](docs/RESEARCH.md).

## Your data

Everything that is yours lives outside this folder, so updating the code never touches it:

- Windows: `%LOCALAPPDATA%\Closet`
- Mac: `~/Library/Application Support/Closet`
- Linux: `~/.local/share/Closet`

That folder holds `closet.json` (the inventory), `photos/`, `config.json` (your keys: owner-only, never shown back),
the background-removal engine (installed on first use, about 190 MB) and the marketplace browser profiles.
**Settings › Export everything as a spreadsheet** gives you a CSV of every item.

The phone link holds a private key: only your own devices should have it. A device without it gets nothing. Lost a
phone? Settings › Phone › **Make a new link** signs every phone out. To answer
this computer only, start with `CLOSET_PHONE=off`.

## Options

| Variable | Default | What it does |
|---|---|---|
| `PORT` | 5190 | The port |
| `CLOSET_HOME` | see "Your data" | Keep your data in another folder |
| `CLOSET_PHONE` | on | `off`: answer this computer only |
| `CLOSET_BROWSER` | Chrome, else Playwright's Chromium | A Chromium to post with |

## For developers

```
server/main.js       the server: the site, the API, the phone link, QR codes
server/closet.js     the inventory: items, photos, filling, posting queue, sales (routes listed at the top)
server/settings.js   your keys (Claude, Photoroom, sale e-mails), checked before they are saved
server/ai.js         Claude: reads the photos, searches sold listings, fills in the listing (claude-opus-5-5)
server/cutout.js     background removal: Photoroom, else @imgly/background-removal-node installed on first use
server/mail.js       sale e-mails over IMAP
server/post.mjs      the posting helper (Playwright, your signed-in browser profile)
server/paths.js      where your data lives
web/                 the site (no build step): index.html, app.js, app.css
web/logic.js         rules shared by the site and the server: items, fees, listings per marketplace, sale matching
tests/closet.mjs     npm test
```

The item shape is at the top of `web/logic.js`.

Claude calls use adaptive thinking, the web search tool and one strict tool (`fill_listing`). Server-side refusal
fallbacks are on (`fallbacks: "default"`): if a request is declined, it is retried on a fallback model.
