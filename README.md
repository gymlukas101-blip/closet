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

## Updates happen by themselves

There is nothing to press. Every 20 minutes the Closet asks GitHub whether there is a newer version. When there is,
a pop-up says **An update is available** with **Update now** (on the Closet's computer; **Later** hides it until
tomorrow). Either way, it:

1. downloads it next to the code and checks it (every file reads correctly, and the new version starts on a spare
   port with an empty data folder);
2. saves a copy of your inventory file and your keys in `backups/` in your data folder;
3. waits until nothing is running (no post, no background removal, no sign-in window);
4. swaps the code and starts again. The page reloads itself and says "The Closet updated itself".

If a new version stops within its first half minute, the old one is put back and that version is not tried again.
Your clothes, photos, analytics, settings and sign-ins live in their own folder (see "Your data"); an update never
writes there. **Settings › Updates** shows the version, when it last checked, and a **Check now** button.

This needs the Closet to be started with **start.cmd** / **start.command** (or `npm start`), which is the normal way.

**While the repository is private** GitHub only answers someone who is allowed to read it. Either make the
repository public, or put a read-only GitHub token in the data folder's `config.json` as `"updateToken": "..."`.
`CLOSET_NO_UPDATE=1` turns updates off.

## Working on the code together

A change either of you pushes to the `main` branch on GitHub reaches the other's Closet within the hour, by itself.

To change the code yourself: make a free account at github.com, accept the invitation to the `closet` repository,
install [GitHub Desktop](https://desktop.github.com) (it includes git), then **File › Clone repository** and pick
`closet`. Start the Closet from that folder. Edit, write a short summary in GitHub Desktop, press **Commit**, then
**Push origin**. For bigger changes, make a branch first (**Branch › New branch**) and merge it once it works.
A cloned copy updates itself too (a plain `git pull`), but only while it has no unsaved changes of its own, so
your work in progress is never overwritten.

## Set up (Settings, the gear at the top right)

| What | Why | How |
|---|---|---|
| **ChatGPT or Claude** | Fills in listings and researches prices | Press **Continue with ChatGPT** on the computer the Closet runs on, or **Connect Claude** (see below) |
| **Phone** | Add clothes with your phone's camera | Scan the QR code with your phone (same Wi-Fi), then Share › Add to Home Screen. On Windows, the first start asks whether Node may use the network: allow it on private networks, or the phone can't connect |
| **Sale e-mails** | Marks items sold everywhere by itself | Your e-mail and an app password (Gmail: turn on 2-Step Verification, then myaccount.google.com/apppasswords). Only Depop, Grailed and Vinted mail is read, every 5 minutes; nothing is ever sent. For an e-mail provider the Closet doesn't know, a **Mail server** box appears: ask your provider for its IMAP server name |
| **Marketplaces** | Posting to Depop and Grailed; reading views and likes (Vinted too) | Press **Sign in**, sign in yourself in the Chrome or Edge window that opens, then close it. Your password goes only to the marketplace |
| Photoroom (optional) | Cleaner cut-outs on fuzzy knits | A Photoroom API key (about $0.02 a photo). Without one, background removal runs free on this computer |

## Signing in, once

When something needs a sign-in that's missing or has ended, a pop-up says so and signs you in right there. Then it
does what you asked. This happens for:

- the AI (Fill in, Ask AI, or adding photos with no AI connected yet);
- a marketplace (Post, Take down, or when Autopilot finds a marketplace signed the Closet out).

Sign-ins are kept as long as each service allows:

- **ChatGPT:** the Closet refreshes the sign-in by itself before it runs out, and at least once a week while it sits
  unused, so it doesn't lapse.
- **Claude:** the key stays until you remove it.
- **Depop, Grailed and Vinted:** each has its own browser profile that keeps its cookies. Never clear them, and tick
  "Remember me" if the site asks.

**How a marketplace sign-in works.** **Sign in** opens your computer's own Chrome (or Edge, if there's no Chrome) as
an ordinary window, with that marketplace's own profile. Nothing drives or watches that window, so the marketplace
sees a normal visit. Sign in, then close the window. The Closet then opens the sell page once in its own window to
check that you're signed in.

The Closet's own window (the one that fills in listings) is driven by a program, and Chrome tells every site so. Depop
and Grailed can refuse such a window: Depop shows "Sorry, not authorized (403 Forbidden)" and Grailed shows "You have
been blocked". The Closet doesn't hide what its window is. When a marketplace refuses it, the Closet says so and that
marketplace switches to **Post it yourself**: the Closet copies the title, description, price and photos for you, and
sales still come in from your sale e-mails (Settings › Sale e-mails). If the sign-in window itself is blocked too, the cause is the network: turn off
any VPN or try another Wi-Fi, then press **Sign in** again.

## Continue with ChatGPT

The Closet uses your ChatGPT Plus or Pro plan to read the photos and price each item: no API key and no separate bill.

1. On the computer the Closet runs on, open Settings and press **Continue with ChatGPT**.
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
- **No ChatGPT plan?** Use **Connect Claude** (below), or Settings › Other ways to connect takes an OpenAI API key
  (platform.openai.com, billed per use). The Closet uses ChatGPT first, then the OpenAI key, then Claude.

## Connect Claude

Anthropic doesn't let other apps sign in with a Claude.ai plan (Pro, Max), so Claude connects with a key from the
Claude Console. It works from the phone too.

1. Press **Connect Claude**, then **Open the Claude Console**, and sign in there (Google works).
2. Press **Create key**, name it Closet, and copy it.
3. Paste it into the pop-up and press **Connect**. The Closet checks the key with Anthropic before saving it.

The key is billed by Anthropic, a few cents an item. Claude Max or Ultra plans may include monthly API credits
(claude.ai › Settings › Billing). On the Closet's computer, `ant auth login` (Anthropic's command-line sign-in) also
works instead of a key.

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

## Already selling? Your listings come in by themselves

Sign in to Depop, Grailed or Vinted (Settings › Marketplaces) and the Closet reads your own shop there, in the
background, with no window: everything you have up comes in as an item with its title, description, price, brand,
size, condition, photos and likes, already marked live on that marketplace. A piece you have on two marketplaces
becomes one item, and a piece you'd already added here by hand joins its listing instead of doubling. It joins only
when it's sure: the item's serial is in the listing ("Ref CL-26-0007"), or the titles are mostly the same words with
the same brand and size and a close price. When it isn't sure, you get a second item (delete it), never a wrong link.
Sold listings are left out.

- On Depop and Grailed it runs after your first sign-in, then once a day (Autopilot › **Bring in new listings**), so
  a listing you post on the marketplace's own app shows up here too. Vinted only when you press **Settings ›
  Marketplaces › Bring in my listings** (its rules are the strictest). That button runs it now for all of them.
- It reads 30 listings at a time, a few minutes apart, so a take-down or a price change never waits long for it.
- Only your own shop: your seller page, or, if it had to find your shop another way, only listings with an Edit
  button for you. A link it found is kept only once that's confirmed.
- A live listing that's no longer in your shop gets its page read, so a sale there is noticed.
- Photos are kept exactly as they are on the marketplace (no background removal).
- An item you delete here isn't brought back, even if its listing is still up.
- A restart or an update in the middle goes on with the photos where it stopped.
- If it can't find your shop, it asks for the link (paste it under that marketplace).

Not checked against the live sites from here: it reads the same page data search engines get (schema.org, Open
Graph) and each site's own page data, found by open-source tools that read these sites. A field it can't find stays
empty. Depop's and Grailed's terms ban automated access, and Depop's US terms from January 2027 reportedly add AI
agents; the Closet reads only your own shop, slowly, but that's your call (switch Bring in new listings off).

## Sounds

Soft clicks and chimes, in the spirit of Apple's: a click on a press, a tick on tabs and pickers, a two-part click on
switches, a breath of air when a sheet opens, a small chime when something's saved, a brighter one on a sale. They're
made by the browser itself (no sound files), quiet, under a second, and never the only sign of anything. On iPhone
the ring/silent switch mutes them. **Settings › You › Sounds** turns them off (each phone or computer on its own).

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

## Autopilot: what it does by itself

While the Closet is on, it works by itself. Every switch is under **Settings › Autopilot**.

- **Fills in new items.** A few seconds after the photos, the AI writes the title, description and price. It does this
  again after a new tag or wear photo, until the item is listed. Your own edits are kept.
- **Reads views and likes every day.** On the Closet computer, it opens each live listing once a day without a window
  and saves its numbers, so Insights fills itself in. If a listing page says **Sold**, it asks you once to confirm
  ("Sold on Depop? Yes, it sold"). If a page you were going to take down is gone, it marks it taken down.
- **Looks at slow listings.** After two weeks without a sale, the AI looks at a listing and says what to change: a
  better title, a price, photos to add. Each item is looked at once a week at most, and only a few items a day
  (1 to 10, your pick; each look uses your ChatGPT plan).
- **Finds sales in your e-mail** (every 5 minutes) and marks the item sold everywhere.
- **Takes a sold item down on the other marketplaces** (Depop and Grailed), 10 minutes after the sale, so a sale
  marked by mistake can still be undone. Vinted: it tells you to take it down yourself. If a marketplace signed the
  Closet out, the sign-in pop-up asks you to sign in, and it carries on.
- **Keeps live prices in step.** Change the price in the Closet and it changes on Depop and Grailed in a small window.
  Vinted: it says the price to type, and you press **Done**. Or switch on **Settings › Autopilot › Vinted prices
  too** and Vinted changes by itself as well. Vinted's rules ban outside tools and it can suspend accounts it catches,
  so that switch starts off and is your call.
- **Price cuts.** When an item has been listed 7 days or more and Insights says to drop the price, the home screen
  (and your phone) asks: **Cut to $X?** One tap cuts it. Set **Price cuts** to *By itself* and it cuts on its own:
  at most 20% at a time, a few items a day, never below "Lowest you'd take". *Off* stops both.
- **Looks up what really sold on Grailed.** After the AI fills an item in, and weekly while it's for sale, it reads
  Grailed's public sold listings for the same brand and kind (signed out, so your account isn't involved). Insights
  uses these real sales first.
- **Messages on your phone** through ntfy (free): when something sells and where to take it down, when a sale e-mail
  or a listing page needs you, when a post needs you (to sign in, or to solve a security check), and when there's new
  advice. To set it up:
  1. Get the ntfy app (App Store or Google Play).
  2. In the Closet, tap **Make one** and **Save**.
  3. In the app, tap **+** and subscribe to the same topic name.
  4. Tap **Send a test**.

  Anyone who knows the topic name can read the messages, so keep the long made-up one. If you run your own ntfy
  server, type its address and topic instead (`https://ntfy.example.com/mytopic`).

What still needs you, and why, is in docs/AUTONOMY.md. In short:

- Pressing Post: the marketplaces don't let apps post for you, and Vinted bans listing apps.
- Signing in and solving security checks.
- Taking a sold item down on Vinted.
- Shipping.

## Run it from Claude (MCP)

`server/mcp.js` lets Claude Desktop or Claude Code see and run your Closet by chat. For example: "what hasn't sold in
a month?", "add the photos in Downloads as a new item", "cut the Champion hoodie to $45", "post it to Depop", "the
Levi's sold on Grailed for $60". It works with the Closet that's already running on this computer, so you see
every change in the site at once.

- **Claude Desktop**: Settings › Developer › Edit Config, and add:
  ```json
  { "mcpServers": { "closet": { "command": "node", "args": ["C:\\Users\\you\\Closet\\server\\mcp.js"] } } }
  ```
  (Use the folder the Closet is in, and keep the double backslashes.) Then restart Claude Desktop.
- **Claude Code**: `claude mcp add closet -- node /path/to/closet/server/mcp.js`

Its tools:

| Tool | What it does |
|---|---|
| `closet_overview` | An overview of the Closet: what needs you, any advice, and the Autopilot switches |
| `closet_list_items` | Finds items |
| `closet_get_item` | One item, with its Insights |
| `closet_add_item` | Adds a new item from photos |
| `closet_add_photos` | Adds photos to an item |
| `closet_update_item` | Changes an item's details |
| `closet_ask_ai` | Asks the AI to fill in or review an item |
| `closet_post` | Posts an item |
| `closet_mark_sold` | Marks an item sold |
| `closet_set_listing` | Records a listing you made, or took down, yourself |
| `closet_numbers` | Records or reads an item's views and likes |
| `closet_answer_sale_note` | Answers a sale note |

It asks before posting, marking an item sold or changing a live price. ChatGPT can't use it yet: ChatGPT needs a
connector that's on the internet, and the Closet stays on your computer.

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

The sign-in buttons show the OpenAI and Claude marks unaltered (from [LobeHub Icons](https://github.com/lobehub/lobe-icons),
MIT; `AI_LOGOS` in `web/brands.js`). They are OpenAI's and Anthropic's trademarks and don't mean either endorses the
Closet.

Background removal uses [IMG.LY's background-removal-node](https://github.com/imgly/background-removal-js)
(AGPL-3.0: this source code goes with the app) and, as a second opinion, the BiRefNet-lite model
([BiRefNet](https://github.com/ZhengPeng7/BiRefNet), MIT, as packaged by [rembg](https://github.com/danielgatis/rembg)).
Both are downloaded on first use, not shipped in this repository.

## Your data

Everything that is yours lives outside this folder, so updating the code never touches it:

- Windows: `%LOCALAPPDATA%\Closet`
- Mac: `~/Library/Application Support/Closet`
- Linux: `~/.local/share/Closet`

That folder holds `closet.json` (the inventory), `photos/`, `config.json` (your keys: owner-only, never shown back),
the background-removal engine (installed on first use, about 190 MB, plus a 224 MB second engine on computers with
12 GB of memory or more) and the marketplace browser profiles.
The inventory file is copied to `backups/` there once a day (the newest 14 are kept) and before every update. If the
file is ever unreadable, the Closet sets it aside and opens the newest backup instead of starting empty.
**Settings › Export everything as a spreadsheet** gives you a CSV of every item.

The phone link holds a private key: only your own devices should have it. A device without it gets nothing. Lost a
phone? Settings › Phone › **Make a new link** signs every phone out. To answer
this computer only, start with `CLOSET_PHONE=off`.

**Away from home.** The phone link works on the same Wi-Fi as the computer. To use the Closet from anywhere, install
the free [Tailscale](https://tailscale.com/download) app on the computer and on your phone and sign in to both with
the same account. Settings › Phone then shows a second code, **From anywhere**: scan it once and it works at home and
away. The computer still has to be on and awake (set it never to sleep), and it uses the same private key.

## Options

| Variable | Default | What it does |
|---|---|---|
| `PORT` | 5190 | The port |
| `CLOSET_HOME` | see "Your data" | Keep your data in another folder |
| `CLOSET_PHONE` | on | `off`: answer this computer only |
| `CLOSET_BROWSER` | Chrome, else Playwright's Chromium | A Chromium to post with |
| `CLOSET_NO_UPDATE` | off | `1`: never update by itself |
| `CLOSET_REPO` | `gymlukas101-blip/closet` | The GitHub repository updates come from |
| `CLOSET_SIGNIN_PORT` | 5191 | The port OpenAI's sign-in comes back to (on 127.0.0.1) |

## For developers

```
server/main.js       the server: the site, the API, the phone link, QR codes
server/closet.js     the inventory: items, photos, filling, posting queue, sales, Autopilot (routes listed at the top)
server/browser.js    sets up the posting browser (Playwright's Chromium) the first time it's needed
server/settings.js   your sign-ins and keys (ChatGPT, OpenAI, Claude, Photoroom, sale e-mails), checked before saving
server/openai.js     Sign in with ChatGPT (OAuth with PKCE, ID token checks, refresh) and OpenAI's Responses API
server/logos.js      brand and marketplace logos (web/brands.js lists them)
server/ai.js         fills in the listing from the photos with a web price search: ChatGPT, else OpenAI, else Claude
server/cutout.js     background removal: Photoroom, else @imgly/background-removal-node installed on first use; a
                     doubtful cut-out gets a second opinion from BiRefNet-lite (server/cutout2.mjs, 12 GB+ computers)
server/mail.js       sale e-mails over IMAP
server/post.mjs      the posting helper (Playwright, your signed-in browser profile); also reads a listing's numbers
server/mcp.js        the Closet as an MCP server for Claude (stdio, no dependencies)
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
