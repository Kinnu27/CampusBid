# CampusBid: live auctions for campus items

Students list books, cycles, gadgets and furniture; others bid in real time. Every bid appears instantly for everyone watching, and auctions close automatically.

**Stack:** React, Zustand, Recharts, Axios, Socket.IO, Node.js, Express, PostgreSQL, Redis, BullMQ, JWT, Cloudinary, Prometheus, Docker.

## What makes it interesting
- **Race-safe bidding.** Each bid runs in a PostgreSQL transaction with a row lock (`SELECT ... FOR UPDATE`), so concurrent bids on one item are serialised. The e2e test fires 8 identical bids at once and asserts exactly one wins.
- **Reliable auction close.** A BullMQ delayed job (Redis) closes each auction at its end time, picks the winner and notifies clients. Jobs are re-queued on boot.
- **Anti-sniping.** A bid in the last 30 seconds extends the auction by 30 seconds, and the close job is rescheduled.
- **Live UI.** Socket.IO rooms per auction push new bids, extensions and results; the page shows a live countdown and price-history chart.
- **Operational basics.** Redis-backed rate limiting, JWT auth with bcrypt, Zod validation, `/health`, and Prometheus `/metrics` (bids accepted/rejected, bid latency histogram, active auctions).

## Payments and trust
- **Direct UPI (real money, no middleman).** Sellers add a UPI ID. The winner gets a UPI QR code and a deep link, pays the seller directly, and submits the transaction reference. The seller checks their own UPI app and confirms. CampusBid never holds money, so no payment licence or KYC is needed.
- **Razorpay checkout (test mode demo).** Server creates a Razorpay order, the client opens checkout, and the server verifies the HMAC signature. A signed webhook (`payment.captured`) also marks the order paid if the buyer closes the tab. Use test keys only; real payouts to sellers would need Razorpay Route plus KYC.
- **Order lifecycle:** won, payment sent, payment confirmed, item received, then mutual ratings. Winners have 48 hours to pay (a reminder email goes out at the halfway point); after the deadline the seller can cancel.
- **Ratings:** buyer and seller rate each other once per completed order; the seller's average shows on listings.
- **Moderation:** users report listings; admins (set via `ADMIN_EMAILS`) remove listings or ban users, which also takes down their live auctions. Banned tokens are refused immediately.
- **Email:** outbid, won, sold, payment claimed or confirmed, and reminder emails are sent from a BullMQ queue with retry and backoff. Without `SMTP_URL` they are logged to the console.

## Run locally with Docker
```bash
docker compose up --build
# app: http://localhost:8080   api: http://localhost:4000   metrics: http://localhost:4000/metrics
```

## Run without Docker
```bash
# needs PostgreSQL and Redis running locally
cd server && cp .env.example .env && npm install && npm start
cd client && npm install && npm run dev      # http://localhost:5173 (proxies /api and /socket.io)
cd server && npm test                         # bidding tests (API must be running)
# payments/orders/moderation tests need the API started with:
#   ANTI_SNIPE_WINDOW_MS=0 ALLOW_SHORT_AUCTIONS=1 ADMIN_EMAILS=admin@test.dev RAZORPAY_KEY_ID=x RAZORPAY_KEY_SECRET=secret RAZORPAY_WEBHOOK_SECRET=whsec
# then: DATABASE_URL=... npm run test:payments
```

## Deploy (free tiers)
1. **API + DB + Redis on Render:** push this repo to GitHub, then Render, New, Blueprint, pick the repo (uses `render.yaml`). After it deploys, set `CLIENT_ORIGIN` to your frontend URL.
2. In Render set `APP_URL`, `ADMIN_EMAILS`, and (optional) `SMTP_URL`, `RAZORPAY_*`. For the Razorpay webhook, add `https://YOUR-API/api/webhooks/razorpay` (event `payment.captured`) in the Razorpay dashboard with the same secret as `RAZORPAY_WEBHOOK_SECRET`.
3. **Frontend on Netlify or Vercel:** base directory `client`, build `npm run build`, publish `dist`. Set env var `VITE_API_URL` to your Render API URL (for example `https://campusbid-api.onrender.com`).
4. Optional photo uploads: set `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` on the API. Without them, sellers paste an image URL.

Note: free Render services sleep when idle, so the first request can take about 30 seconds. Open the site before an interview.

## API
`POST /api/auth/register|login` · `GET|PUT /api/me` · `GET /api/me/orders` · `GET /api/orders/:id` · `POST /api/orders/:id/{claim-paid|confirm-payment|reject-payment|razorpay|razorpay/verify|received|cancel|rate}` · `POST /api/webhooks/razorpay` · `POST /api/items/:id/report` · `GET /api/admin/reports` · `GET /api/items?status=&category=&q=` · `GET /api/items/:id` · `POST /api/items` (auth) · `POST /api/items/:id/bids` (auth) · `GET /api/me/dashboard` (auth)
Socket events: `item:join`, `bid:new`, `auction:closed`, `auction:list-changed`.

## Resume bullets (fill in your own numbers after load-testing)
**CampusBid**: real-time campus auction platform | [Live demo] | [GitHub]
*React, Node.js, Express, PostgreSQL, Redis, BullMQ, Socket.IO, JWT, Cloudinary, Prometheus, Docker*
- Built race-safe bidding using PostgreSQL row locks; verified with a concurrency test where 8 simultaneous identical bids yield exactly one winner.
- Implemented automatic auction close with BullMQ delayed jobs on Redis, plus anti-sniping time extension and Redis-based rate limiting.
- Added UPI and Razorpay payments (HMAC signature and webhook verification), an order lifecycle with ratings, and email notifications through a retrying BullMQ queue; added report and admin moderation.
- Delivered live bid updates, countdowns and price-history charts with Socket.IO, React, Zustand and Recharts; instrumented the API with Prometheus metrics and containerised it with Docker.
