# Closet research (December 15, 2026)

The two research reports behind the Closet's design, kept as written. They decided how posting works (assist, auto,
copy kit), how sales are found (sale e-mails), the fee numbers in `web/logic.js`, and the background-removal and
Claude setup.

**Read with care:** the research was done from a cloud session whose network blocked many of these sites, so most
facts come from search-engine extracts of the pages named, not the pages themselves. Each report says which. Fees,
terms and APIs change: check the source before relying on a number.

Since these reports:
- Grailed's fee in `web/logic.js` follows the May 20, 2026 change found in the research (6% under $120, at least $1.99;
  9% from $120; plus 3.49% + $0.49 processing).
- The Depop Partner API is **not** built in (it is invitation-only). If Depop grants you access, it is the one way to
  post to Depop fully automatically within its rules; ask for it at developers@depop.com.

---

## Research report: posting automatically to Depop, Grailed and Vinted (checked 2026-12-15)

**How this was checked:** I could not open any page directly. Page fetching was blocked in this session because partnerapi.depop.com and www.vinted.com are not on its allowed network list. Every fact below comes from search-engine extracts of the pages named. Many of those pages are vendor marketing, and I marked them that way. Where no date is given, the page had none, so treat it as current on 2026-12-15.

### 1. Depop
- **There is an official seller API**, the Depop Partner API, at https://partnerapi.depop.com/api-docs/.
- **Who can use it:** Depop's docs say it is for "high-volume sellers and partners". It also describes a "direct partner" who manages their own shop with one API key per shop. Access is by invitation, through developers@depop.com. There is no public form or published criteria. A third-party catalogue (https://apis.io/providers/depop/) calls it an "enterprise partner API" for "approved partners". **Not verified:** whether a personal, non-business US seller would be approved, and whether a business account is required. Nothing I found says either way. Expect a small personal shop to be declined or ignored.
- **Sign-in:** OAuth 2.0 or an API key. Access tokens last 1 hour and refresh tokens 1 year. Permissions are scoped, for example `products_read`.
- **Main endpoint:** `PUT /api/v1/products/by-sku/{sku}/` creates a listing, or updates it if the SKU already exists. There are also product get, patch and delete calls. The changelog (October 2026) says SKUs are not stable identifiers and recommends keying on `product_id` or the slug.
- **Photos** are sent as a `pictures` array of `{url}` objects, so they must be hosted at a public URL. I found no separate upload endpoint.
- **Required fields:** `department`, `product_type`, `condition`, `brand_name` and `attributes`. Size, colour and similar values are IDs taken from the taxonomy endpoint. You also need price (`price_amount`, `price_currency`), `quantity`, and either `national_shipping_cost` or `depop_shipping`, not both.
- **Learning about sales:** webhooks `v1:order.new`, `v1:order.update` and `v1:order.refund`, plus product events (`v1:product.create` was added in September 2026). Depop warns that webhooks are occasionally missed and recommends polling as a backup.
- **Rate limits:** 6,000 requests a minute for most endpoints, 600 per 5 minutes for insights endpoints, and 30,000 a minute for the whole application.
- **Who uses it:** Vendoo says it moved to an official Depop API integration on 2026-07-21 (https://blog.vendoo.co/new-depop-api-integration, vendor claim).
- **Terms:** Depop's Terms (effective 2026-03-29, UK/rest-of-world version) restrict scraping and third-party software, but I could not read the exact clause. A secondary summary (https://listperfectly.com/?p=11465) quotes that sellers "may simultaneously list your items… via third party cross-listing platforms" and must remove sold items promptly. New US Terms take effect **2027-01-01** and add a ban on "buy for me" AI agents and LLM-driven bots that access the US marketplace without permission (https://www.valueaddedresource.net/depop-us-terms-january-2027/).

### 2. Grailed
- **There is no official or partner API.** I found no developer programme, and third-party scraper vendors state there is none (https://apify.com/nifty.codes/grailed-listings-scraper).
- **How cross-listing tools post:** through a browser extension or desktop app working inside the user's logged-in session. Crosslist says its extension must keep running (https://crosslist.com/marketplaces/grailed). Voolist uses a Chrome extension (https://www.voolist.com/marketplaces/grailed).
- **Terms:** Grailed's Terms (https://www.grailed.com/about/terms) let it suspend accounts and freeze cash-outs at its discretion. **Not verified:** the exact clause on automation or scraping, because the search extracts were cut short. The clearly reported enforcement is its strict ban on "offsite activity", meaning moving deals off Grailed (https://melmagazine.com/en-us/story/banned-on-grailed).
- **Listing fields (from secondary guides; no official list found):** designer (or "Other"/"Vintage"), department, category and size from Grailed's own lists, condition on a fixed scale from "Deadstock" to "Heavily worn", optional measurements, price, shipping and photos. The commission is about 9% (https://oneshop.com/blog/grailed-seller-guide). **Not verified:** the photo limit.

### 3. Vinted
- **Vinted is open in the US.** It relaunched in the US in January 2026, starting with New York (https://company.vinted.com/newsroom/vinted-launches-us-nyc; FashionUnited, 2026-01-22). US downloads were about 1.2 million in April 2026 (Appfigures). Retail Gazette (November 2026) reports a US advertising push. **Not verified:** whether selling is open nationwide or still limited to some areas. Downloads suggest nationwide, but I found no explicit statement.
- **Vinted Pro API:** only "selected Pro sellers" may apply. Setup takes 4–6 weeks, and businesses not on the allowlist cannot reach the portal (https://vinted.co.uk/pro/integrations, https://pro-docs.svc.vinted.com). The help page (https://www.vinted.com/help/918-vinted-pro-service) lists Pro only for France, Italy, the Netherlands, Luxembourg, Belgium, Portugal, Spain, the UK, Germany and Austria. **The US is not included.** A personal US seller has no API route.
- **Terms:** standard accounts may not be used to resell for profit. The older terms (February 2024) ban "bots, scraping programs, crawling programs, spiders". Vinted's robots.txt says automated agents and AI systems are not permitted. Crosslist reports that new terms from **2026-10-08** ban unauthorised third-party apps, including cross-listers, and that Vinted uses AI detection that has issued 24-hour suspensions (https://crosslist.com/blog/does-vinted-allow-resellers). **Not verified:** the exact text of the October 2026 terms.
- **Listing fields (official help, https://www.vinted.com/help/375):** photos (up to 20), title, description, category, brand (or "No brand"), size, condition, up to 3 materials, and price.

### 4. Cross-listing services (prices from blogs dated April–November 2026; confirm on vendor pages)
None of these offers a documented public API or webhooks that another app could drive.

| Service | Depop / Grailed / Vinted | Auto-delist when sold | How it posts | Price per month |
|---|---|---|---|---|
| **Vendoo** | Yes / Yes / Yes (Vinted US page) | Claims detection on Vinted and Depop. Third parties say Grailed sales are **not** detected and that detection is beta, every ~10 minutes, needing an open browser. | Official API for Depop, extension for the rest | Starter $14.99, Pro $59.99 |
| **List Perfectly** | Yes / Yes / Yes (beta) | Auto-delist only on Pro Plus ($99+), single-quantity items only. Vinted appears not covered. | Extension; you click publish on Vinted | $29–$99+ |
| **Crosslist** | Yes / Yes / **closed to new users since 2026-09-23** | Yes. Detection usually within 15 minutes (30 for Vinted). You must stay logged in. | Extension or desktop app (https://docs.crosslist.com/knowledge-base/sales/autodelist) | From $29.99 |
| **SellerAider** | Yes / Yes / Yes | Yes on higher tiers | Chrome extension only; stops when the laptop sleeps | About $12–$30 |
| **Nifty** | Yes / sharing only / not confirmed | Yes | Cloud plus extension | $39.99–$69.99 |
| **Closo** | Yes / **No** / Yes | Yes | Logged-in browser session | Crosslisting free; membership about $21 |
| **Flyp** | Yes / No / sources disagree | Hourly order sync while open | Extension | (not checked) |
| **OneShop** | Grailed and Depop not confirmed; no Vinted | (not checked) | (not checked) | $45 (competitor claim) |

**Not verified:** Crosslist Magic's support for these three.

**Best fit for a small personal closet: Vendoo Starter, about $15 a month.** It is the cheapest plan with auto-delist, has official API status on Depop and supports Vinted US. Its gap is that it reportedly does not detect Grailed sales.

### 5. Practical risk
- **Vinted carries the highest risk.** Its terms have moved against cross-listing apps. Suspensions of 24 hours to 30 days are reported, and Crosslist withdrew Vinted for new users (https://crosslist.com/blog/vinted-cross-listing). Duplicate or automated relisting is the main trigger (https://www.zipsale.co.uk/blog/how-to-avoid-getting-banned-on-vinted-in-2026).
- **Depop:** cross-listing tools are allowed. Bots that follow, message or relist in bulk risk suspension. The new US terms from 2027-01-01 target unpermitted AI or LLM bots.
- **Grailed:** I found no documented bans for cross-listing extensions. Sending buyers off Grailed is the documented ban trigger.
- **The approach that follows the rules:**
  - Use the official API wherever one exists (Depop, if granted, or through Vendoo's approved integration).
  - Use an established cross-lister for Grailed.
  - On Vinted, have the user press publish and delist by hand, or with a human click in an assisted flow.
  - Never use a homemade headless bot that logs in as the user.

### Recommendation
Make the user's own app the master inventory: photos, a serial number or SKU, AI-written title, description, brand, origin and price estimate, and a status for each platform.

**Posting:**
- **Depop:** email developers@depop.com asking for Partner API access. If it is granted, post through `PUT products/by-sku` and mark items sold from the `order.new` webhook, with polling as a backup. If it is not granted, which is likely, cross-list through Vendoo.
- **Grailed:** there is no API, so use Vendoo or Crosslist, which drive the logged-in browser, or a "copy listing" helper that fills Grailed's form for the user to submit.
- **Vinted:** no API is open to US users, and automation risks a ban. Use one-tap "copy to Vinted" or prefilled forms, and have the user press publish and delist.

**Marking items sold everywhere:**
- Depop: from webhooks, if API access is granted.
- Everything else: since no cross-lister exposes webhooks, use sale emails. Each platform emails the seller on a sale, so parse those emails (for example through Gmail) to mark the item sold in the app.
- Then delist: automatically on Depop through the API, through Vendoo's auto-delist where it works, and with a one-tap prompt to the user for Grailed and Vinted.

"Fully autonomous on all three" cannot be done within the platforms' rules for a personal US seller today. The design above comes closest without risking the account.

---

## Research report: background removal, item recognition, pricing data, SKUs and phone camera capture (checked 2026-12-15)

The session's network blocked these sites: huggingface.co, cdn.jsdelivr.net, remove.bg, photoroom.com, support.grailed.com, depophelp.zendesk.com, vinted.com and developer.mozilla.org. Facts from those sites came through web search snippets, not the pages themselves, and are marked "(via search)". Facts from platform.claude.com and registry.npmjs.org were read directly from those sites.

## 1. Background removal

| Option | Runs | Model / size | License | Cost |
|---|---|---|---|---|
| **@imgly/background-removal** 1.7.0 | Browser, WASM or WebGPU (`device:'gpu'` uses WebGPU) | ISNet: `isnet`, `isnet_fp16` (default, about 80 MB), `isnet_quint8` (about 40 MB, "sometimes shows some artifacts"). Outputs PNG, WebP or JPEG, or a mask. Assets come from the staticimgly.com CDN by default; they advise self-hosting via `publicPath`. Speed needs the COOP/COEP headers (SharedArrayBuffer). | **AGPL**, with a paid license from IMG.LY for other uses | Free |
| **@imgly/background-removal-node** 1.4.5 | Node, using sharp and onnxruntime | Same model, `small` or `medium`. The npm package unpacks to about 133 MB. | AGPL | Free |
| **transformers.js** (`@huggingface/transformers` 4.3.2, Apache-2.0) with RMBG-1.4 | Browser on WebGPU or WASM, or Node | About 176 MB first download (via search) | **Weights: BRIA non-commercial license**; commercial use needs a BRIA agreement | Free |
| **RMBG-2.0** | Same as above; built on BiRefNet | — | **CC BY-NC 4.0**, non-commercial; commercial use needs a BRIA agreement or BRIA's paid API (via search) | Free for non-commercial use |
| **BiRefNet** / BiRefNet_lite (onnx-community ONNX builds) | Browser or Node via transformers.js; Python | High-resolution segmentation. Community reports say the stock ONNX export does not run well on WebGPU (falls back to CPU, runs out of memory). Unverified. | **MIT** code and weights (via search) | Free |
| **MODNet** (Xenova/modnet) | Browser | Small and fast, but trained on **portraits** (people), so a poor fit for flat-lay clothes | The repo shows both CC BY-NC-SA and later Apache-2.0 wording; **unverified** which is current | Free |
| **rembg** 2.0.93 (Python) | Python, with a local HTTP server: `rembg s --port 7000` | u2net, u2net_cloth_seg, isnet-general-use, the birefnet-* family and others. **The default model is now `bria-rmbg`, which is non-commercial.** | rembg's own code is MIT; each model has its own license | Free |
| **remove.bg API** | Hosted | — | Commercial | About $0.90 per image for small packs down to about $0.21 at the largest pack; subscriptions from about $9 for 40 images (via search) |
| **Photoroom API** | Hosted | — | Commercial | Basic plan $0.02 per image, from $20/month for 1,000 images; failed calls are free; sandbox output is watermarked (via search). Depop partners with Photoroom. |
| **Clipdrop API** | Hosted (now owned by Jasper) | — | — | Public prices were removed in June 2026; access is now through a sales form (via search) |

**How licenses apply here.** AGPL only creates obligations if you distribute the app or serve it to other users over a network. For one person's own app it is fine. Reselling your clothes is arguably commercial activity, so the non-commercial BRIA weights (RMBG-1.4 and 2.0, and rembg's default model) are a grey area. Prefer BiRefNet (MIT) or the IMG.LY library. Quality on clothing was **not benchmarked** in this research.

Sources: https://registry.npmjs.org/@imgly/background-removal (README), https://img.ly/blog/browser-background-removal-using-onnx-runtime-webgpu/, https://github.com/Bria-AI/RMBG-2.0, https://huggingface.co/briaai/RMBG-1.4, https://huggingface.co/ZhengPeng7/BiRefNet, https://huggingface.co/onnx-community/BiRefNet_lite-ONNX, https://pypi.org/project/rembg/, https://github.com/ZHKKKe/MODNet, https://remove.bg/pricing, https://photoroom.com/api/remove-background, https://usagepricing.com/blueprint/activity/clipdrop-2026-06-04-api-pricing-delisted

## 2. Item recognition with Claude

- **Models and prices per million tokens (input / output):**
  - Claude Opus 5.5 (`claude-opus-5-5`): $4 / $20. Default effort is `medium`, and thinking cannot be turned off.
  - Claude Sonnet 5.5 (`claude-sonnet-5-5`): $2 / $10.
  - Claude Haiku 5.5 (`claude-haiku-5-5`): $0.10 / $0.50, for prompts up to 100k tokens.
  - The Batch API halves these prices.
  - Source: https://platform.claude.com/docs/en/about-claude/pricing
- **Image cost and limits:**
  - An image costs `⌈w/28⌉ × ⌈h/28⌉` tokens.
  - Claude 4.7 and later models accept up to 2,576 px on the long edge, or 4,784 tokens per image.
  - A 1000×1000 image is 1,296 tokens, about $0.005 on Opus 5.5.
  - Accepted formats: JPEG, PNG, GIF and WebP only (**no HEIC**).
  - Limits: 10 MB per image, 8000×8000 px maximum, up to 600 images per request.
  - Source: https://platform.claude.com/docs/en/build-with-claude/vision
- **Web search tool:**
  - Declare `{"type":"web_search_20260318","name":"web_search","max_uses":5}`. The basic version is `web_search_20250305`.
  - Optional settings: `allowed_domains` or `blocked_domains` (not both), and `user_location`.
  - Cost: **$10 per 1,000 searches**, plus tokens for the results. Failed searches are not billed.
  - It is on by default unless an organization admin turns it off in the Console.
  - Source: https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-search-tool
- **Structured output:**
  - Use `output_config: {format: {type: "json_schema", schema}}`, or `strict: true` on a tool. Both are stable.
  - Schema limits: no min/max number constraints, no minLength/maxLength, `additionalProperties` must be false, at most 24 optional fields.
  - It is **incompatible with citations**, and prefill is not allowed.
  - Source: https://platform.claude.com/docs/en/build-with-claude/structured-outputs
- **Opus 5.5 restriction:** it rejects a forced `tool_choice` with a 400 error, so use `auto`.
- **Unverified:** whether web search, which always returns citations, can be combined with `output_config.format` in one request. Safer design: call 1 = photos + web search returning free text with comps; call 2 = structured JSON extraction.
- **My cost estimate, not measured:** about $0.10–0.20 per item on Opus 5.5. That assumes 3 photos at about 1568 px, about 5 searches and about 20k tokens of search results.

## 3. Sold-price data and platform fees

**Is there an official sold-price API?**
- **eBay:**
  - The Browse API returns active listings only.
  - The Marketplace Insights API (90 days of sold items) is a "Limited Release" for select approved developers only: https://developer.ebay.com/api-docs/buy/marketplace-insights/overview.html
  - Product Research (formerly Terapeak) has 3 years of sold data, free in Seller Hub, but there is no API (via search).
- **Grailed:** no official API. Third-party tools scrape Grailed's Algolia search backend, which may break Grailed's terms (via search).
- **Depop:** the Partner API (listings, orders, offers; OAuth) is for approved partners only. The sold-price "insights" part is still in progress: https://partnerapi.depop.com/api-docs/ . This matters for the auto-posting part of the app.
- **Vinted:** no public API found.
- **What this means:** pricing tools rely on scraping or eBay data. Having Claude search the web for comparable listings is a reasonable approach for one person's app. Show the cited comps and treat the result as an estimate the user edits.

**US seller fees, so the app can show net payout (all via search; the official pages were blocked):**
- **Depop:**
  - 0% selling fee in the US since July 15, 2024: https://news.depop.com/depop-removes-selling-fees-in-the-united-states-evolves-fee-structure/
  - Payment processing 3.3% + $0.45, charged on item price plus shipping plus tax.
  - Boosted listings cost extra: 12% per one source, 8% per another (unverified).
- **Grailed:**
  - From May 20, 2026, commission is **9% on sales of $120 and up, and 6% (minimum $1.99) under $120**.
  - Plus processing of 3.49% + $0.49 for US domestic sales; higher for international.
  - https://support.grailed.com/hc/en-us/articles/30282580172045-What-are-the-fees
- **Vinted US:**
  - Sellers pay nothing.
  - The buyer pays the "Vinted fee", renamed from Buyer Protection fee in Oct 2026; usually about 5% + $0.70 (rate unverified).
  - https://www.vinted.com/help/1653

## 4. SKUs and QR labels

**Format.** Common practice is attribute codes plus a sequence number, broadest attribute first. Shopify's example is `TSH-M-BLK-COT-001`: https://www.shopify.com/blog/what-is-a-sku-number . There is no reseller standard, and bin location usually lives in its own field rather than in the SKU.
- **Suggested format:** an immutable serial such as `LB-2612-0042` (prefix, year-month, sequence), plus a readable SKU such as `TOP-NIKE-L-0042`.

**QR libraries (all MIT, from the npm registry):**
- `uqr` 0.1.3: no dependencies, outputs SVG, 79 KB unpacked.
- `lean-qr` 2.7.4: no dependencies, 69 KB.
- `qrcode-generator` 2.0.4: no dependencies.
- `qrcode` 1.5.4: depends on pngjs, yargs and dijkstrajs; works in Node and the browser.
- `qr-code-styling` 1.9.2: adds logos and styling, 516 KB.
- Gzipped sizes were not verified.
- Encode the item-page URL in the QR code, and print with CSS `@page` sized to the label.

## 5. Phone camera capture

- **Use two buttons:**
  - Camera: `<input type="file" accept="image/*" capture="environment">`.
  - Library: the same input without `capture`.
- **Not verified:** that `capture` opens the camera directly on iOS, because MDN was blocked. An older Opera article says iOS keys off `accept`, not `capture`.
- **getUserMedia:** it gives an in-page viewfinder, but iOS has had `facingMode:'environment'` bugs: the wrong camera, or the ultra-wide lens by default (https://bugs.webkit.org/show_bug.cgi?id=252560, https://bugs.webkit.org/show_bug.cgi?id=253186). The file input is the more reliable choice.
- **HEIC:**
  - With `accept="image/*"`, iOS usually transcodes photos to JPEG.
  - Listing `image/heic` in `accept` can make Safari upload HEIC instead.
  - Files may be named `.heic` but contain JPEG data, so check the real file type, not the name.
  - EXIF can be stripped on iOS.
  - Sources: https://bugs.webkit.org/show_bug.cgi?id=303803, https://developer.apple.com/forums/thread/743049
- **HEIC fallback:** `heic2any` (MIT) or sharp on the server.
- **Orientation:** browsers apply EXIF orientation by default since 2020 (CSS `image-orientation: from-image`; https://developer.mozilla.org/docs/Web/CSS/image-orientation). Safari's `createImageBitmap` path has had gaps.
  - Simplest fix: draw onto a canvas from an `<img>`, then re-encode.
- **Resizing:** resize on the client to about 1568–2048 px on the long edge as JPEG or WebP at about 0.85 quality before upload. `browser-image-compression` (MIT) does this. Keep label close-ups sharp; do not compress them heavily.

## Recommended stack

- **Background removal (free, local, no key):** `@imgly/background-removal` in the browser on WebGPU with a WASM fallback, using the default fp16 model, self-hosted assets and COOP/COEP headers. AGPL is fine for a personal app. If you want MIT and possibly sharper edges, try BiRefNet_lite through transformers.js, but test WebGPU first.
- **Avoid:** BRIA RMBG models and rembg's default model, because of the non-commercial license.
- **Optional paid upgrade:** Photoroom API at $0.02 per image (cheapest, and Depop's own partner). Use remove.bg if you prefer its quality, but it costs about 10× more.
- **Recognition:** a Node server using `@anthropic-ai/sdk` with `claude-opus-5-5` (Sonnet 5.5 to halve the cost).
  - Send the garment photo plus label and care-tag close-ups as JPEG.
  - Call 1: photos with `web_search_20260318` (`max_uses` about 5) to find comps.
  - Call 2: `output_config.format` JSON schema for title, description, brand, origin, category, size, color, material, condition, a low/mid/high price and comp URLs.
- **Pricing display:** show the estimate as editable, and show net payout using the fee rules above.
- **Labels:** `uqr` for SVG QR labels.
- **Capture:** two file inputs, camera and library.

Nothing here came from the user's memory, and I found nothing new worth saving to memory.

## Sign in with ChatGPT (added December 2026)

- **What it is:** OpenAI's "Sign in with ChatGPT" (announced at DevDay, September 29, 2026) lets an app use the
  signed-in person's ChatGPT plan to call OpenAI models, instead of an API key. Usage counts against the plan's
  allowance, shared with ChatGPT and Codex; the person can cap or remove each app in ChatGPT's settings.
- **Self-serve vs partner:** free, open apps that run on the user's own computer may use it self-serve. Paid or
  remotely hosted apps go through OpenAI's partner path (an interest form). The Closet is given away free and runs on
  the owner's computer, so it uses self-serve.
- **Protocol:** OAuth 2.0 authorization code with PKCE (S256) and OpenID Connect at `https://auth.openai.com`
  (discovery at `/.well-known/openid-configuration`). The first sign-in uses client_id `dynamic_agent_client` with an
  `agent_name_hint`; the callback returns the app's own client_id, which is reused from then on. The redirect must be
  `http://127.0.0.1:<port>/...` (not `localhost`). Scopes: `openid profile email offline_access resource.invoke
  chatgpt.tokens.use.direct`, resource `https://api.openai.com/v1`. Refresh tokens rotate. Calls go to
  `POST https://api.openai.com/v1/responses` with the access token as a Bearer token.
- **Errors:** `subscription_sharing_usage_limit_exceeded` (429, allowance used up), `subscription_sharing_user_not_eligible`,
  `subscription_sharing_unsupported_capability`, and others; the Closet maps each to a plain message (`server/openai.js`).
- **Licence note:** OpenAI's DevKit for this (github.com/openai/sign-in-with-chatgpt-devkit) is under a noncommercial
  licence. It was read for the protocol only; no code from it is in the Closet. OpenAI's logo isn't used (brand rules),
  so the button is plain text.
- **Not checked from here:** this research session couldn't reach developers.openai.com, auth.openai.com or
  api.openai.com. The protocol came from the DevKit's source and articles about the launch, and the Closet's sign-in
  is tested against a stand-in server (`tests/openai.mjs`), not OpenAI itself. Model names change often, so the
  Closet asks the account which models it may use and picks the newest full-size GPT model.
- Sources: https://github.com/openai/sign-in-with-chatgpt-devkit (via GitHub),
  https://thenewstack.io/sign-in-with-chatgpt/ (via search), https://flaviocopes.com/sign-in-with-chatgpt/ (via search),
  https://developers.openai.com/ (via search).

## Insights: listing numbers, price cuts and why listings don't sell (checked 2026-12-17)

The marketplace pages could not be opened from the research session (depop.com, depophelp.zendesk.com and others were
blocked); facts come from search-result text of the pages named. "Official" means the platform's own help center.
Nothing here was checked on a live, signed-in account.

### Numbers a seller can see
- **Depop:** likes are public. Seller **Shop stats** (Selling Hub, desktop) shows sales and listings, not per-listing
  views; per-listing views and clicks show only for **boosted** listings (Depop product release, June 2025). An official
  Selling API exists for approved partners only (partnerapi.depop.com); it has no likes or views endpoint.
- **Grailed:** buyers favorite listings and are told of price drops and relists. No public API; whether a listing page
  shows its favorites or views wasn't confirmed.
- **Vinted:** the favourites count is public ("N members interested"); a public view count seems to be gone for buyers.
  Vinted Pro's API is allowlist-only, EU/UK.
- So the Closet takes the numbers you type, and its helper reads what your listing page shows (server/post.mjs
  `stats`, best effort, never checked against the live sites).

### Price cuts and offers
- **Grailed (official):** a price drop of **10% or more** moves the listing to the top and notifies everyone who
  favorited it. **Bump** once every 7 days in the first 30 days; after that only a 10% cut resurfaces it. **Smart
  Pricing** (opt-in) cuts 10% a week down to your floor. **Send offer** goes to the last 100 who favorited it; binding
  offers have 24 hours.
- **Depop:** **Send offer** reaches likers and people who put it in their bag; they have 24 hours (Depop news, 2024).
  No confirmed minimum discount. Depop suggests refreshing stale listings (new photos, description, price check).
- **Vinted (official):** favouriters are told when the price drops; offers are one buyer at a time; Bump is paid
  (3 or 7 days); discount out-of-season items.

### Rules of thumb used (web/insights.js RULES)
- Hold about 14 days, then cut about 10%; 20-25% by day 30 (voolist 2026); 10-15% a month (flipsail 2026); at 60+ days
  the price is probably wrong; at 90+ days, go to your floor or bundle. The Closet cuts 10% from day 14, 15% from day 60,
  20% from day 90, never twice in a week, never below your lowest price or the break-even after fees.
- Days to sell (low-quality data): Grailed ~12, Depop 7-23, Vinted 3-14. The Closet uses "about 3 weeks".
- Many views and few likes: the cover photo or the price (Which?). Many likes and no sale: the price (common advice,
  no authoritative source). Boosts help only once photos and price are right (Which?).
- Photos: Vinted (official) asks for the whole item first, daylight, close-ups of logos and labels, and any defects.
  Photo limits: **Depop 4** (official; 8 in a limited test), Vinted 20, Grailed 25 (unconfirmed).
- Measurements: Grailed reportedly says they make an item "40% more likely to sell" (not opened).
- Season: coats and knits from September to February (Depop trend posts; Plott Data).
- Fees unchanged since docs above; Depop's boost fee is 12% from 23 March 2026; Vinted's buyer fee is now called the
  "Vinted fee" (October 2026).

## Automation: tools, repos and connectors (checked 2026-12-17)

Two research passes: one on marketplace automation, one on the image, AI and automation tools. Star counts and dates
are what GitHub showed that day. Claims marked "unconfirmed" couldn't be checked against the source: depop.com,
grailed.com and some vendor sites weren't reachable from the research machine. What was built from it, and what's
next, is in docs/AUTONOMY.md.

### Marketplaces
- **Depop**
  - Has an official Selling API (partnerapi.depop.com). It covers listings, orders, offers, and webhooks for orders
    and likes, with OAuth2. It has an `auto_negotiate_offer_price` setting.
  - Access is partner-only. Reports say it's invite-only or for high-volume sellers (unconfirmed).
  - The unofficial endpoints are undocumented and change. The mobile-API ones need a faked TLS fingerprint, which is
    easy to detect.
  - Repos that claim to post through `api.depop.com` look like guesses.
  - New US terms take effect on 2027-01-01 and restrict AI agents acting without permission.
- **Grailed**
  - No API.
  - Search runs on Algolia, with an active index and a sold index (`Listing_sold_production`). The search-only key
    is in grailed.com's page and rotates.
  - Repos that read it: wavehs/grailed-scraper (2026-11) and kevinguii/crawli (MIT, `soldComps/grailed.ts`).
  - Bump and price-drop bots are dead (2018–2021).
  - Smart Pricing, offers to favoriters and the bump rules do most of what bots did.
- **Vinted**
  - The Pro Integrations API is for allowlisted business sellers only.
  - The unofficial web API is behind DataDome, reCAPTCHA and TLS fingerprinting.
  - figurophobia/vinted-mcp (MIT, 2026-12) is the most complete reference: your items, item_stats, create, edit, relist
    and offers. It uses cookie import and its examples are EU sites; US support is unconfirmed.
  - Terms from 2026-10-08 reportedly ban all unauthorised tools, cross-listers included. Crosslist stopped connecting
    Vinted for new users.
  - This is why the Closet keeps Vinted as copy and paste.
- **Cross-listers**
  - There's no mature open-source Vendoo or List Perfectly.
  - Reference only:
    - jlsookiki/secondhand-mcp (MIT): search on eBay, Depop and Poshmark.
    - evanslyhan/resale-agent-skill-hub (MIT): pricing from the median of sold items, daily repricing with a floor,
      and delisting when sold. Runs in mock mode by default.
- **Sold prices**
  - eBay Browse API: free, 5,000 calls a day, active listings only.
  - eBay Marketplace Insights: sold items for 90 days. Limited release, usually refused.
  - Terapeak: manual only.
  - Grailed's sold index is the best free source for clothing.
  - Depop has no sold search. Vinted shows asking prices only.
  - No open-source clothing price model is maintained. The median of sold comps by brand, category, size and condition
    is the usual method.

### Tools
- **Background removal**
  - **@imgly/background-removal-node** is AGPL-3.0, so giving the app away means giving its source too. The Closet
    already does that.
  - **BiRefNet** (MIT, weights usable commercially) is the best open replacement. It runs in Node through
    transformers.js (`onnx-community/BiRefNet_lite-ONNX`).
  - **rembg** (MIT, Python) has a clothing model (`u2net_cloth_seg`).
  - BRIA RMBG-2.0 is for non-commercial use only.
  - **Photoroom** costs $0.02 an image; ghost mannequin and relighting are $0.10. It's the only ready-made ghost
    mannequin.
- **Understanding clothing**
  - **Marqo-FashionSigLIP** (Apache-2.0, ONNX, about 60 MB quantised) does zero-shot type, colour and pattern, plus
    similar items and duplicates.
  - **sharp-phash** (MIT) finds duplicate photos.
  - Tag OCR (PP-OCRv5 in Node) has unconfirmed licences, and the vision AI already reads tags better.
  - The FTC's RN number lookup has no API.
- **Scheduling**
  - **croner** (MIT, no dependencies) if schedules grow. The Closet's 15-minute round needs nothing more.
  - Light SQLite job queues exist, but all are young.
- **Browser**
  - **Patchright** is a drop-in Playwright with fewer bot signals, and the only one still maintained.
  - playwright-extra stealth was last released in 2023.
  - What works best in 2026: a headed window, the real installed Chrome, one stable profile per site, a person's pace,
    and pausing to tell the owner when a challenge page appears. The Closet's helper already does all of this.
- **Phone messages**
  - **ntfy**: one HTTP POST, free, apps for iPhone and Android. The Closet uses this.
  - Pushover costs $4.99 once per platform.
- **E-mail**
  - mailparser is in maintenance mode; its authors point to postal-mime.
  - Gmail drops IMAP sessions after about 24 hours. The Closet polls every 5 minutes, so that doesn't affect it.
  - Gmail push (Pub/Sub) needs a Google Cloud project, which is more setup than it saves for one person.
- **Connectors**
  - An MCP server for the app itself was the strongest pick. It lets Claude run the Closet by chat. Built as
    server/mcp.js.
  - ChatGPT connectors need a public HTTPS address, so not for now.
  - Third-party "reseller" skills exist only on directory sites and are low-trust: ideas only.

### What was built from this
- Autopilot (server/closet.js `tick()`):
  - fills new items by itself;
  - reads views and likes once a day;
  - catches listing pages that say sold, or that are gone (server/post.mjs `readPage`);
  - runs a capped weekly AI review of slow listings;
  - sends ntfy phone messages.
- server/mcp.js: the Closet as an MCP server, with 12 tools.
- docs/AUTONOMY.md: what's automatic, what's left and why, and the ranked next steps.

## Signing in to Claude and ChatGPT, and staying signed in (checked 2026-12-17)

- **No Claude.ai plan sign-in for other apps.** Anthropic's terms don't let third-party apps offer sign-in with a
  Claude.ai plan (Free, Pro, Max), or use Claude Code's sign-in.
  - Source: https://code.claude.com/docs/en/legal-and-compliance
- **"Sign in with Claude"** (beta, December 2026) is identity only (OpenID Connect at auth.claude.com). It tells an app
  who the person is; it can't bill their plan for model use. Its button guide gives the Claude mark (#D97757) and says
  not to alter it. The Closet's button says "Connect Claude" because it takes a key, not that sign-in.
  - Source: https://platform.claude.com/docs/en/manage-claude/oauth-apps/buttons
- **So the Closet takes a Claude Console key.** The pop-up opens https://platform.claude.com/keys/api-keys (checked:
  it answers; the old address /settings/keys redirects there), checks the key with GET /v1/models (free), and keeps
  it until it's removed. `ant auth login` on the Closet's computer also works, because the Anthropic SDK reads its
  profile. Claude Max and Ultra plans reportedly include monthly API credits that can be claimed in claude.ai ›
  Settings › Billing (via search; not confirmed on a real account).
- **ChatGPT sign-ins:** access tokens last about an hour; refresh tokens are single-use (each refresh gives a new one).
  Codex refreshes about every 8 days even when idle. The Closet refreshes before a token runs out, one refresh at a
  time, and at least once a week while unused. Unconfirmed: OpenAI's newer sign-in for open-source local apps
  (client `dynamic_agent_client`) says refresh tokens last 30 days.
- **Marketplace sessions:** Depop's sign-in cookie reportedly lasts about a year; Vinted's sessions are short and are
  kept alive by a refresh cookie. What helps: one browser profile per marketplace, never clearing its cookies,
  ticking "Remember me", and never opening two windows on the same profile (the Closet runs one at a time).
- **Logos:** Simple Icons has a Claude mark but no OpenAI mark. Both marks on the buttons come from LobeHub Icons
  (`@lobehub/icons-static-svg`, MIT), unaltered. OpenAI's guidance: label the button "Continue with ChatGPT", don't
  alter the logo, and don't imply endorsement.

## Testing with real photos, and the sign-in round trips (checked 2026-12-17)

- **Photos.** 29 photos of clothes taken by people: 18 from Open Images V7 (CC BY, Flickr, 1024 px: coats, jackets,
  jeans, hats, shoes, shorts, dresses), 6 from the CC0 clothing-dataset-small (400 px phone shots), 4 deliberately
  bad copies of one tee (blurry, dark, heavy JPEG, tiny) and a 4032x3024 phone photo stored sideways with EXIF
  rotation. Each was uploaded through the site's own photo input.
- **IMG.LY alone:** 20 clean in 3-6 s each, including all the bad copies. It failed on a blue track jacket on a
  patterned rug (kept only the zip), on its phone copy and on a jeans close-up, and left see-through patches on a
  cap, a black coat, a hoodie and yellow shorts, a halo on a fedora, and a hanging string on shoes. IMG.LY's "large"
  model isn't shipped in 1.4.5; "small" gave no transparency.
- **BiRefNet-lite** (rembg's ONNX file, MIT) fixed every one of those except the extreme jeans close-up. In Node it
  needs about 6 GB for a moment (Python's rembg took 12 GB) and 20-25 s on 4 cores, so it runs only when the first
  cut-out's mask looks wrong: within the piece's box, under 30% solid or over 6% half see-through.
- A bug found on the way: sharp returns 3 channels after resizing a 1-channel mask, which striped the cut-outs. The
  worker now takes the first channel and checks the mask's size.
- **ChatGPT:** "Continue with ChatGPT" opens OpenAI's real "Sign in to ChatGPT" page (email, Google, Apple, Microsoft,
  phone) in 1.4 s, with PKCE (S256) and the return address http://127.0.0.1:5191/auth/callback. With a stand-in
  OpenAI that signs in at once, the window closed and the site said "Signed in to ChatGPT as ..." 1.8 s after the
  click. A real account's sign-in wasn't tried.
- **Claude:** the Console link opens https://platform.claude.com/keys/api-keys. A pasted key connects by itself;
  a made-up key got Anthropic's real refusal, shown as "Anthropic didn't accept that key".
- **Depop, Grailed, Vinted:** each window opens at the sell page and is sent to the marketplace's own sign-in
  (Depop: /login after a Cloudflare check of about 13 s; Grailed: /users/sign_up; Vinted:
  /member/register/select_type, with Continue with Google). The helper had taken Depop's Cloudflare check page as
  signed in; it now waits for the sell form itself (a description box), seen twice in a row, then shows "Signed in"
  and closes the window by itself. Real accounts weren't signed in to.
