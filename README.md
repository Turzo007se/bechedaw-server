# Bechedaw.com

A community marketplace for pre-owned goods in Bangladesh. Verified sellers submit items for approval. Buyers search by price, category, location and condition, pay, confirm delivery and rate sellers.

[Client repository](https://github.com/Turzo007se/bechedaw-client) · [API repository](https://github.com/Turzo007se/bechedaw-server)

[Hosted site](https://web-production-0508aa33.up.railway.app) is deployed on Railway. After redeploying, verify the [API health check](https://web-production-0508aa33.up.railway.app/api/health) and confirm that Atlas allows the current outbound IP of the API service. Local site runs at http://localhost:3000.

## Hosted evaluation

On the hosted site, use admin@bechedaw.example for the administrator, buyer@example.com for purchases and seller@example.com for sales. The owner provides the hosted passwords privately. Local demo passwords apply only to the local database.

Production checks covered all three dashboards after refresh, buyer access restrictions, catalogue pagination, Gemini search, Stripe test checkout expiry with automatic inventory release, and a successful Stripe test payment followed by PDF download, shipment, delivery and refund. Payments are in Stripe test mode.

## Run locally

Use Node 24 or newer. Clone both repositories into sibling folders called client and server. Run each command group in its own terminal.

```sh
cd server
npm ci
npm start
```

```sh
cd client
npm ci
npm run build
npm start
```

Use `npm run dev` for development. Without a MongoDB URI, the development server downloads MongoDB on first use and persists a local replica set in server/.data on port 27177. If your network uses a trusted Windows CA, set `$env:NODE_USE_SYSTEM_CA='1'` in PowerShell. Open localhost rather than the numerical IP so the auth origin matches.

|Local demo role|Email|Password|
|---|---|---|
|Buyer|buyer@example.com|Market123|
|Seller|seller@example.com|Market123|
|Administrator|admin@example.com|Market123|

These accounts are only created automatically in the local database. Use fictional data and sample images for verification documents. Local checkout without Stripe simulates payment and refunds. No money moves. Without a Gemini key, the assistant labels its keyword and FAQ fallback.

## Features

- Next App Router with responsive search, server pagination, featured products, Motion and saved items with price drop notifications.
- Better Auth email sessions with per-request JWT and database authorization. Seller applications, item moderation, bans and category controls.
- Single-item reservation, Stripe Checkout in BDT, verified callbacks, shipping timeline, refund requests, downloadable PDF receipts and one review per delivered order.
- Role-specific dashboards with MongoDB aggregations and activity notifications. Gemini converts requests into filters. The API queries public inventory, computes price comparisons and falls back to catalogue search if Gemini is unavailable.
- Photos from Unsplash are stored under public. Upload JPEG, PNG or WebP images of up to 690 KB and 20 megapixels. The browser and server both decode uploads. The newsletter is a UI demonstration. Public technical feedback goes to GitHub Issues. Social links share the storefront. Keep private order details in the dashboard.

## Deployment

Run two Node services. Use `npm ci` on each and `npm run build` on the client. Both use `npm start`. On Railway, deploy each repository as its own service. Assign the frontend HTTPS domain and set API_ORIGIN to the Express service origin **before building**. Set APP_URL on the server to the frontend origin without a trailing slash. The frontend proxies /api so cookies stay first party.

Set server variables from .env.example using your host's secrets manager. Use NODE_ENV=production, an Atlas replica set URI, a dedicated DB_NAME and a persistent random BETTER_AUTH_SECRET of at least 32 characters. On an empty database set ADMIN_EMAIL and ADMIN_PASSWORD. Optionally set a different DEMO_PASSWORD for buyer and seller sample accounts on an isolated assessment deployment. Remove bootstrap passwords from the host after initial seeding. Never publish actual passwords or API keys.

Set STRIPE_SECRET_KEY for test mode and configure checkout.session.completed and checkout.session.expired to POST to the site's /api/webhook. Save the signing secret as STRIPE_WEBHOOK_SECRET. Verify that the Stripe account supports BDT. Set GEMINI_API_KEY and GEMINI_MODEL to a model enabled for your account. Verify /api/health, login and reload each role, complete a test payment and check the AI response before submission.

## Tests

Use a separate disposable development database by setting DB_NAME before starting the server. The tests write data. With the local API running in simulation mode, run `npm test` in server. With both services running and Chrome installed, run `node smoke.mjs` in client against a fresh demo catalogue. This buys the sample backpack and checks the receipt.

## Packages

Client uses Next.js, React, React DOM, Tailwind CSS with PostCSS, DaisyUI, Motion, Lucide React, Plus Jakarta Sans from Fontsource, jsPDF, Playwright and Prettier. Server uses Express, MongoDB, Better Auth, jose, Stripe, Zod, dotenv, express-rate-limit, Sharp and mongodb-memory-server-core. Gemini uses native fetch. See package-lock.json for pinned versions.
