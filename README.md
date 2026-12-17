# 👕 Closet

Your clothes in one place. Take a photo, and the Closet removes the background, has ChatGPT read the labels, write the title
and description, find the brand, size and country of origin, and research a price from sold listings. Every item
gets a serial number with a printable QR label. Post it to Depop, Grailed and Vinted from one screen; when it sells on
one, the Closet marks it sold everywhere and tells you which listings to take down.

It runs on your own computer: a small Node server and a web page, with your phone as the camera.

## Start

1. Install [Node.js](https://nodejs.org) (the LTS version).
2. Double-click **start.cmd** (Windows) or **start.command** (Mac). The first start installs what it needs (a few
   minutes), then opens http://localhost:5190.
   Or from a terminal: `npm install`, then `npm start`. The browser the Closet posts with is set up by itself the
   first time it's needed (Settings shows its progress).

## Updates and working together

The Closet's code lives in a private GitHub repository, so improvements from either of you reach the other.

**Once:**
1. Make a free account at github.com and accept the invitation to the `closet` repository (it comes by e-mail).
2. Install [GitHub Desktop](https://desktop.github.com) (it includes git), sign in, then **File › Clone repository**
   and pick `closet`.
3. Start the Closet from that folder (start.cmd or start.command). If you used a zip copy before, nothing is lost:
   your clothes, photos and sign-ins live outside the code folder (see "Your data").

**To get updates:** in GitHub Desktop press **Fetch origin**, then **Pull origin**. Close the Closet's window and
start it again.

**To share your own changes:** edit, then in GitHub Desktop write a short summary, press **Commit**, then **Push
origin**. For bigger changes, make a branch first (**Branch › New branch**) and merge it once it works.

## Set up (Settings, the gear at the top right)

| What | Why | How |
|---|---|---|
| **ChatGPT** | Fills in listings and researches prices, on your ChatGPT plan | Press **Sign in with ChatGPT** on the computer the Closet runs on (see below) |
| **Phone** | Add clothes with your phone's camera | Scan the QR code with your phone (same Wi-Fi), then Share › Add to Home Screen. On Windows, the first start asks whether Node may use the network: allow it on private networks, or the phone can't connect |
| **Sale e-mails** | Marks items sold everywhere by itself | Your e-mail and an app password (Gmail: turn on 2-Step Verification, then myaccount.google.com/apppasswords). Only Depop, Grailed and Vinted mail is read, every 5 minutes; nothing is ever sent. For an e-mail provider the Closet doesn't know, a **Mail server** box appears: ask your provider for its IMAP server name |
| **Marketplaces** | Posting to Depop and Grailed | Press **Sign in** and sign in yourself in the window that opens. Your password goes only to the marketplace |
| Photoroom (optional) | Cleaner cut-outs on fuzzy knits | A Photoroom API key (about $0.02 a photo). Without one, background removal runs free on this computer |

## Sign in with ChatGPT

The Closet uses your ChatGPT Plus or Pro plan to read the photos and price each item: no API key and no separate bill.

1. On the computer the Closet runs on, open Settings and press **Sign in with ChatGPT**.
2. A small window opens on OpenAI's own sign-in page. Choose **Continue with Google** (or Apple, Microsoft or your
   e-mail) and sign in there, then allow the Closet to use your ChatGPT plan.
3. The window closes by itself and Settings shows your name. Your phone uses the same sign-in from then on.

Your password only ever goes to OpenAI or Google; the Closet never sees it. It keeps a sign-in token in
`config.json` (owner-only) and refreshes it by itself.

- **What it costs:** each item uses a little of your plan's allowance, which is shared with ChatGPT and Codex. When
  it's used up, the Closet says so and it frees up again later. To see or cap what the Closet may use, or to remove
  it, open ChatGPT › Settings › Connected apps.
- **Model:** Settings › Model. *Automatic* uses the newest full-size GPT model your plan offers.
- **Why on the computer:** OpenAI sends the sign-in back to `http://127.0.0.1:5191` on that computer (port 5191
  must be free; another free port is used if it isn't).
- **No ChatGPT plan?** Settings › Other ways to connect takes an OpenAI API key (platform.openai.com, billed per use)
  or a Claude API key. The Closet uses ChatGPT first, then the OpenAI key, then Claude.

This uses OpenAI's self-serve "Sign in with ChatGPT" for free apps that run on your own computer. If the Closet is
ever sold or hosted on a server for others, OpenAI asks for its partner program instead.

## How posting works, and why it isn't fully automatic

None of the three marketplaces lets a personal seller post through an official, open API:

- **Depop**'s Partner API is invitation-only (developers@depop.com), and its US terms from January 1, 2027 ban
  unapproved bots.
- **Grailed** has no API at all.
- **Vinted**'s terms (October 8, 2026) ban third-party listing apps, and it suspends accounts it catches.

So the Closet does the most it can without putting your accounts at risk:

| Marketplace | Mode | What happens |
|---|---|---|
| Depop, Grailed | **Fills it in, you press Post** (default) | The Closet opens the sell page in your own signed-in browser, uploads the photos and fills in every field it finds. You check it and press Post; the listing link comes back by itself |
| Depop, Grailed | **Posts for me** (opt-in) | The same, and it presses Post itself when every required field was found. Against the spirit of the marketplaces' rules: your account, your call |
| Vinted | **Post it yourself (copy & paste)** | Save the photos, copy the title and description, open Vinted, paste the listing link back. Depop and Grailed offer this too, under each item |

A sale e-mail counts by itself only when your mail server confirms it came from the marketplace (DKIM or DMARC in
its Authentication-Results). Anything else shows at the top of the Closet for you to check.

**Sold anywhere** (from a sale e-mail or **Mark as sold**): the item is sold, and every other listing turns
**Take down**. Press it to open that listing, take it down, then press **It's down**. Marked sold by mistake? Open the
item and press **Undo: not sold**: its listings go back to how they were.

The sell-form field finders in `server/selectors.json` are first guesses: they could not be checked against the live
sites. A field the Closet can't find is listed as "fill this yourself", never guessed. If a site changes, run
`node server/post.mjs --calibrate depop` (or grailed): it saves what the form looks like, so the finders can be fixed.

The full research, with sources: [docs/RESEARCH.md](docs/RESEARCH.md).

## Photos: the piece, wear and tags

Add as many photos as you like (up to 12). Under each item, **+** asks what the photos show:

- **Photos of the piece**: the front, the back, details. Their background comes off.
- **Wear or a flaw**: stains, holes, pilling, close up. Kept as taken, with a note if you like ("small stain on the left cuff").
- **Tags and labels**: the brand label, size tag and care tag. Kept as taken.

The AI is told what each photo shows, so it reads the size, material and "Made in" from the tags and names every flaw
in the description. Buyers get them too, so nothing is a surprise. Depop takes only 4 photos a listing: it still gets
your tag photo and a flaw photo. Tap a photo to change what it shows or to add a note.

## Insights

Every item has an **Insights** tab next to **Details**:

- **At a glance**: days on the market, views, likes and offers, and a score for how complete the listing is.
- **What to do now**: keep the price, send an offer to the people who liked it, or cut the price (never below your
  lowest price or what you paid), with how to do it on each marketplace.
- **Price against similar pieces**: what similar pieces sold for and are listed at, next to your price.
- **Views and likes** over time. The marketplaces don't share these with apps, so you copy them from your listing
  (Depop shows likes, and views only on boosted listings; Vinted shows favourites; Grailed shows little).
  On the Closet computer, **Read them for me** opens each live listing out of sight and reads what the page shows.
- **Why it might not be selling**: a checklist (photos, tags, wear, measurements, title words, price, how many
  marketplaces, how long it's been up, the season), each with a button that fixes it.
- **Ask AI for a deeper look**: ChatGPT looks at the photos, the listing, your numbers and today's sold prices, and
  says why it hasn't sold, what to change, a better title and a price.
- **Your track record**: how long your pieces of the same brand and kind took to sell, and how much under the first price.

The rules and where they come from are in `web/insights.js` and docs/RESEARCH.md ("Insights"). Days to sell and likes
per view are resellers' rules of thumb, not marketplace data.

## Labels and serial numbers

Every item gets a serial number (like CL-26-0001; change the letters in Settings › Serial numbers). **Print label**
on an item prints its QR code, serial number, brand, size and title, sized for 62 × 29 mm labels on a label printer
(Brother QL, DYMO). Scanning the code with a phone opens the item, so the labels keep working only while the Closet
computer keeps the same address on your Wi-Fi: in your router's settings, give that computer a fixed address
(often called a "DHCP reservation").

The serial number is also added to the end of each listing's description ("Ref CL-26-0001"), so a sale e-mail can be
matched to the right item. Turn this off in Settings › Serial numbers if you'd rather not show it.

## Brand and marketplace logos

Items and marketplaces show their real logos. Nike, adidas, Puma, Reebok, New Balance, Fila, Jordan, Under Armour,
The North Face, Uniqlo, Zara, H&M, Dior and Vinted are built in (from [Simple Icons](https://simpleicons.org), CC0).
For about 200 other brands, Depop and Grailed included, the Closet fetches the brand's own website icon once (through
Google's public site-icon service, else the brand's site) and keeps a copy in your data folder. Only the brand's web
address is sent. A brand it doesn't know shows its name in text. The list is `DOMAINS` in `web/brands.js`.

Brands' own typefaces are licensed and can't be shipped with the app; wordmark logos (Zara, Dior, H&M…) show the
name in the brand's real lettering instead. Logos are the brands' trademarks, shown only to name an item's brand.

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
| `CLOSET_SIGNIN_PORT` | 5191 | The port OpenAI's sign-in comes back to (on 127.0.0.1) |

## For developers

```
server/main.js       the server: the site, the API, the phone link, QR codes
server/closet.js     the inventory: items, photos, filling, posting queue, sales (routes listed at the top)
server/browser.js    sets up the posting browser (Playwright's Chromium) the first time it's needed
server/settings.js   your sign-ins and keys (ChatGPT, OpenAI, Claude, Photoroom, sale e-mails), checked before saving
server/openai.js     Sign in with ChatGPT (OAuth with PKCE, ID token checks, refresh) and OpenAI's Responses API
server/logos.js      brand and marketplace logos (web/brands.js lists them)
server/ai.js         fills in the listing from the photos with a web price search: ChatGPT, else OpenAI, else Claude
server/cutout.js     background removal: Photoroom, else @imgly/background-removal-node installed on first use
server/mail.js       sale e-mails over IMAP
server/post.mjs      the posting helper (Playwright, your signed-in browser profile)
server/paths.js      where your data lives
web/                 the site (no build step): index.html, app.js, app.css
web/logic.js         rules shared by the site and the server: items, fees, listings per marketplace, sale matching
web/insights.js      the Insights tab's rules: days listed, numbers, price suggestion, checks, the AI's review
tests/closet.mjs     npm test: the inventory, settings, server and posting helper
tests/openai.mjs     npm test: Sign in with ChatGPT and OpenAI against a stand-in OpenAI on this computer
tests/logos.mjs      npm test: brand logos against a stand-in icon service
```

The item shape is at the top of `web/logic.js`.

OpenAI requests go to the Responses API with the photos, the `web_search` tool and a strict JSON schema
(`FILL_SCHEMA` in `web/logic.js`), with `store: false`. If an account can't use web search or the schema, the request
is sent again without it. Claude (the fallback) uses adaptive thinking, its web search tool and one strict tool
(`fill_listing`), with server-side refusal fallbacks on.
