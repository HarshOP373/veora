# VEORA — GitHub Pages edition

A static fashion discovery website with a separate Cloudflare Worker for Scrape.do. No Python server is needed. VEORA redirects purchases to retailers; it does not sell items or process payments.

## 1. Publish the frontend
1. Extract this ZIP. Upload `index.html`, `style.css`, `app.js`, `config.js` and `.nojekyll` to the root of a GitHub repository (e.g. `veora`). You can upload the README too. Keep `backend/` on your computer; it is not required on Pages.
2. Go to repository Settings → Pages → Build and deployment → Deploy from a branch → `main` → `/ (root)` → Save.
3. Open the Pages URL shown by GitHub, normally `https://YOUR-USERNAME.github.io/veora/`.

The frontend, saved wardrobe and style collections work immediately. Without the backend, search provides an external Google Shopping link instead of internal results. No fake products are included.

## 2. Enable live search (one-time setup)
GitHub Pages hosts static files, not server-side APIs. Never put your Scrape.do token in GitHub, config.js, or client-side JavaScript. Rotate the token previously shared in chat before deploying. Use Cloudflare Workers and D1 on their free plans, subject to provider availability and limits. You need Node.js/npm and a Cloudflare account. In Terminal, navigate to the extracted `backend` folder:

```sh
npx wrangler login
npx wrangler d1 create veora-cache
```

Copy the returned database ID into `wrangler.toml`, replacing `REPLACE-WITH-D1-DATABASE-ID`. Replace `https://YOUR-USERNAME.github.io` with your actual Pages origin (no repository path or trailing slash; use your custom domain if applicable).

```sh
npx wrangler d1 execute veora-cache --remote --file=schema.sql
npx wrangler deploy
npx wrangler secret put SCRAPEDO_TOKEN
```

When prompted, enter your rotated token privately. Copy the deployed Worker HTTPS URL into `config.js`, e.g.:

```js
window.VEORA_API_BASE = "https://veora-api.YOUR-SUBDOMAIN.workers.dev";
```

Commit the changed **config.js** to your GitHub repository. Reload the published site. Search for clothing; the footer should indicate the API is configured. Never upload a `.env` or `.dev.vars` file.

## Features and limits
- Search real Indian Google Shopping results using Scrape.do. Images, price and retailer links are shown when returned by the provider. No guarantee that every retailer or every size is indexed.
- Dedicated baggy, bootcut, pants, kurtas, footwear, knitwear and other fashion categories; curated style edits (not measured live trends).
- Wishlist, outfit studio, budget suggestions from already loaded products, wardrobe and saved outfits in browser local storage.
- D1 persistent cache (24-hour freshness, older cached results on failures/quota exhaustion). Images may be omitted if the response exceeds D1 storage limits. Confirm provider data storage terms before public use.
- Shared cap: 90 upstream attempts per UTC calendar month. Each standard successful Shopping request typically costs 10 credits. Confirm your actual plan and disable paid overages in the provider dashboard if available. The cap applies only to this deployment and doesn't account for other apps using the same token. CORS restricts browser origins but is not authentication; anyone with the endpoint can spoof Origin and consume the shared cap. For public traffic, add stronger access/rate controls before scaling.
- If product offer links are unavailable, a Google Shopping search link is supplied. Prices are estimates and may change at retailers. No checkout.

## Verification
JavaScript syntax and ZIP integrity checked. Worker logic tested using mocked provider and database responses. Actual Cloudflare deployment, live Scrape.do authentication, image delivery and browser end-to-end behavior have not been verified in this environment. The backend must be configured by you; no credentials are included.

Docs: https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site ; https://developers.cloudflare.com/d1/get-started/ ; https://developers.cloudflare.com/workers/configuration/secrets/ ; https://scrape.do/documentation/google-scraper-api/shopping/search/
