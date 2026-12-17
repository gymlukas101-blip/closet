# How automatic is each part? (checked 2026-12-17)

This file lists, for each part of the Closet:

- what it does by itself;
- what still needs you, and why;
- what could be automated next.

The research behind it is in docs/RESEARCH.md ("Automation: tools, repos and connectors").

| Part | By itself | Still needs you | Why |
|---|---|---|---|
| Adding an item | The serial number. Background removal. The AI fills in the title, description, brand, size, origin, tags and a researched price a few seconds after the photos, and again after a new tag or wear photo. | Taking the photos. Choosing "tag" or "wear" when you add a photo. | A camera can't be automated. |
| Price | The AI's price, comps and price history. Insights suggests a price cut after 14 days, and a bigger one after 30 and 60. | Accepting a price cut. | A live listing's price changes only when you change it on the marketplace. Changing it by itself is the next step (below). |
| Posting | It opens the sell page in your signed-in browser and fills in every field and the photos. The link comes back by itself. With "Posts for me" on, it also presses Post. | Pressing Post, unless "Posts for me" is on. Vinted: copy and paste. Signing in once on each marketplace. | No marketplace lets apps post for personal sellers. Vinted's terms ban listing apps. |
| Views and likes | Read from each live listing once a day. | Nothing on the Closet computer. On a phone-only setup, typing them in. | Marketplaces have no stats API for personal sellers. |
| Why it isn't selling | A checklist on every item. An AI review of slow listings: at most once a week per item, and a few items a day. | Making the changes it suggests. | The suggestions are advice. Some need new photos. |
| Sales | Sale e-mails are read every 5 minutes. The item is marked sold everywhere, and you get a phone message. A listing page that says Sold is caught each day. | Confirming a "page says sold" note (one tap). Taking the listing down on the other marketplaces (one tap opens it). | Marketplaces have no delist API for personal sellers. A page can say "sold" about something else, so you confirm. |
| Taking down | Gets noticed by itself when the page is gone. | The tap that deletes the listing. | See Sales. |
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

1. **Price cuts by themselves.** A helper mode would open the listing's edit page and type the new price. It would be
   off by default and never go below "Lowest you'd take". It needs testing on the real pages: those pages can't be
   reached from the cloud machine this was built on.
2. **Sold prices from Grailed.** Grailed's own search has a sold index (Algolia, `Listing_sold_production`). It can be
   read signed out, so your account isn't at risk. It would give real sold comps without the AI's web search.
   It is a grey area under Grailed's terms, so it would be opt-in.
3. **eBay Browse API**: free and official, but it shows active listings only, not sold ones. That gives a second set
   of comps. eBay's sold data (Marketplace Insights) is limited release and usually refused to individuals.
4. **Taking listings down by itself** on Depop and Grailed after a sale, at a person's pace. This is the same kind of
   helper as posting. The risk is the same as "Posts for me".
5. **Background removal under an MIT licence.** The current remover is AGPL-3.0, so the Closet's source must go with
   it, which it already does. BiRefNet-lite (MIT) running through transformers.js would remove that duty, and it
   handles clothing well. It could not be tested here: the model's host isn't reachable from this machine.
6. **Fashion tagging and duplicate photos.** Marqo-FashionSigLIP (Apache-2.0) could pre-fill category, colour and
   pattern for free and find duplicates. sharp-phash could find repeat photos.
7. **E-mail**: switching mailparser (maintenance mode) for postal-mime would make little difference to you.
