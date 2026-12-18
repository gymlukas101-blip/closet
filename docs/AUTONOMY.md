# How automatic is each part? (checked 2026-12-17)

This file lists, for each part of the Closet:

- what it does by itself;
- what still needs you, and why;
- what could be automated next.

The research behind it is in docs/RESEARCH.md ("Automation: tools, repos and connectors").

| Part | By itself | Still needs you | Why |
|---|---|---|---|
| Adding an item | The serial number. Background removal. The AI fills in the title, description, brand, size, origin, tags and a researched price a few seconds after the photos, and again after a new tag or wear photo. | Taking the photos. Choosing "tag" or "wear" when you add a photo. | A camera can't be automated. |
| Price | The AI's price, real Grailed sold prices, comps and price history. A price cut is asked on the home screen (one tap), or made by itself with Price cuts on *By itself* (at most 20%, never below your floor). A new price is changed on live Depop and Grailed listings by itself, and on Vinted too with "Vinted prices too" on (off at first). | Tapping a price cut (unless it's on *By itself*). Vinted, with that switch off: typing the new price. | Vinted bans listing tools. |
| Posting | It opens the sell page in your signed-in browser and fills in every field and the photos. The link comes back by itself. With "Posts for me" on, it also presses Post. | Pressing Post, unless "Posts for me" is on. Vinted: copy and paste. Signing in once on each marketplace. | No marketplace lets apps post for personal sellers. Vinted's terms ban listing apps. |
| Bringing in what you already sell | Depop and Grailed after your first sign-in, then daily (Vinted when you press Bring in my listings): every listing in your own shop comes in with its words, price, photos and likes, joined to the item it already is. | Signing in once on each marketplace. | Read from your shop pages; no marketplace offers this to personal sellers. |
| Views and likes | Read from each live listing once a day. | Nothing on the Closet computer. On a phone-only setup, typing them in. | Marketplaces have no stats API for personal sellers. |
| Why it isn't selling | A checklist on every item. An AI review of slow listings: at most once a week per item, and a few items a day. | Making the changes it suggests. | The suggestions are advice. Some need new photos. |
| Sales | Sale e-mails are read every 5 minutes. The item is marked sold everywhere, and you get a phone message. A listing page that says Sold is caught each day. | Confirming a "page says sold" note (one tap). | A page can say "sold" about something else, so you confirm. |
| Taking down | Depop and Grailed listings come down by themselves 10 minutes after a sale (time to undo a mistake). A page that's already gone is noticed. | Vinted: taking it down yourself. | Vinted bans listing tools. |
| Signing in | A pop-up opens when anything needs a sign-in, then carries on. ChatGPT's sign-in is refreshed by itself (weekly at least); a Claude key stays; marketplace windows keep their cookies. | Signing in (passwords, security checks). | These must be you. |
| Telling you | Phone messages through ntfy: a sale, a post that needs you, a sale note, new advice. | Setting up the ntfy topic once. | |
| Running Claude on it | Claude Desktop and Claude Code can run the whole Closet by chat (server/mcp.js). | Adding it to Claude's settings once. | |

## Things that should stay manual

- **Signing in, security checks and CAPTCHAs.** The helper stops, says what's needed, and messages your phone.
- **Shipping.**
- **Accepting terms, and paying for boosts or bumps.**
- **Vinted posting.** Its terms from October 2026 ban third-party listing tools. Vendors report 24-hour suspensions.
- **Bots that refresh, like or follow, and faking the mobile app's API.** The research found these are the most likely to
  get an account suspended.

## Let the marketplaces automate it

These built-in features do work the Closet would otherwise need a bot for. Insights links to them.

- **Grailed Smart Pricing** cuts the price 10% a week down to a floor you choose. Each cut bumps the listing and alerts
  the people who favorited it. Use the item's "Lowest you'd take" as the floor.
- **Grailed offers to favoriters**: one offer reaches the last 100 people who favorited the listing.
- **Depop "Send offer"** goes to everyone who liked the item or put it in their bag.
- **Depop's auto-reply to offers** answers incoming offers at your lowest price.
- **Vinted**: a price drop notifies the people who favourited the item.

## Next steps, by value and risk

1. **Price cuts by themselves.** Done (2026-12-17): asks by default, or cuts by itself; the helper's `reprice` mode
   changes live Depop and Grailed prices. Its page buttons (Edit, Save) are guesses until tried on the real pages,
   which the cloud machine this was built on can't reach.
2. **Sold prices from Grailed.** Done (2026-12-17): read signed out from Grailed's sold index
   (`Listing_sold_production`), weekly per item. On by default; it's a grey area under Grailed's terms, so it can be
   turned off in Settings › Autopilot. Field names and key capture are untested on the live site.
3. **eBay Browse API**: free and official, but it shows active listings only, not sold ones. That gives a second set
   of comps. eBay's sold data (Marketplace Insights) is limited release and usually refused to individuals.
4. **Taking listings down by itself.** Done (2026-12-17): the helper's `delist` mode, 10 minutes after a sale, one
   at a time. Its Delete and confirm buttons are guesses until tried on the real pages.
5. **A second background remover.** Done (2026-12-17): BiRefNet-lite (MIT, 224 MB, from rembg's GitHub release,
   checked against its SHA-256) downloads by itself after the first engine, on computers with 12 GB of memory or
   more. It runs only when the first cut-out looks wrong, in its own short process (about 6 GB for 20-25 s), and its
   result is kept only when it's cleaner. The first remover is still IMG.LY's (AGPL-3.0), so the Closet's source must
   still go with it, which it does.
6. **Fashion tagging and duplicate photos.** Marqo-FashionSigLIP (Apache-2.0) could pre-fill category, colour and
   pattern for free and find duplicates. sharp-phash could find repeat photos.
7. **E-mail**: switching mailparser (maintenance mode) for postal-mime would make little difference to you.
