# GatPay: a multi-merchant payment gateway platform

GatPay is a complete payment platform: merchant onboarding, a dashboard, a REST API with API keys, hosted checkout,
payment verification, refunds, outbound webhooks and an admin console.

**Money is processed by Razorpay**, an RBI-authorised payment aggregator. GatPay never collects or stores card, UPI or
bank details. Customers enter those in Razorpay Checkout, and Razorpay settles the funds. That is what makes
real payments legal and possible without your own payment-aggregator licence and PCI-DSS Level 1 certification.

```
Customer ──► GatPay hosted checkout (/pay/:order) ──► Razorpay Checkout (card/UPI/netbanking/wallet)
                    │                                         │
Merchant server ──► GatPay API (/v1) ──► Razorpay Orders API   │ payment
                    ▲                                         ▼
Merchant webhooks ◄─┴── GatPay ◄── Razorpay webhooks + signature-verified checkout callback
```

## What's included

| Area | Features |
|---|---|
| Merchants | Self sign-up (pending until approved), admin approval/suspension, per-merchant fee, Razorpay Route linked account for settlement |
| Dashboard | Overview (volume, success rate, refunds, fees, daily chart, method mix), payments with search/filters, payment details, refunds, payment links |
| Checkout | Hosted page per order, Razorpay Checkout, server-side signature check, automatic capture, redirect back to the merchant |
| API | `POST /v1/orders`, orders/payments/refunds lookups, `POST /v1/payments/:id/refund`; HTTP Basic auth with key ID + secret (secrets stored hashed) |
| Webhooks in | `/webhooks/razorpay`: HMAC-verified, idempotent (event ids stored), handles payment and refund events |
| Webhooks out | Signed (`X-GatPay-Signature`) events to merchants via a transactional outbox, retries with exponential backoff, delivery log and manual retry |
| Safety | Amount-mismatch guard (no capture), no status regressions, refund over-limit locks, merchant data isolation, rate limits, httpOnly session cookie, CSRF guard, Helmet CSP, audit log, SSRF guard for webhook URLs in live mode, reconciliation job for missed webhooks |
| Admin | All merchants and payments, activation, fees, linked accounts, audit log |

## Project layout

```
gatpay/
├── backend/                 Node.js + Express API (port 5000)
│   ├── db/schema.sql        MySQL schema (amounts in paise, times in UTC)
│   ├── public/              Hosted checkout page (pay.html, pay.js, pay.css)
│   ├── scripts/             migrate.js, create-admin.js
│   ├── src/
│   │   ├── app.js           Express app wiring, security headers
│   │   ├── server.js        Entry point + background workers
│   │   ├── config.js        Environment configuration and checks
│   │   ├── provider/        Razorpay SDK wrapper + signature checks
│   │   ├── services/        orders, payments (sync/capture/reconcile), refunds, events (webhook outbox)
│   │   ├── routes/          v1 (merchant API), checkout, auth, dashboard, admin, providerWebhook
│   │   ├── middleware/      session + API-key auth
│   │   └── lib/             validation, errors, crypto helpers
│   └── test/                End-to-end tests (MySQL + in-memory Razorpay stand-in)
└── frontend/                React + Vite dashboard (port 5173 in development)
    └── src/pages/           Overview, Payments, Payment links, Refunds, Developers, Account, Merchants, Audit log
```

## Run it locally

Requirements: **Node.js 20+** and **MySQL 8**.

1. **Install dependencies**
   ```bash
   cd backend && npm install
   cd ../frontend && npm install
   ```
2. **Configure the backend.** Copy `backend/.env.example` to `backend/.env` and fill in:
   - `DB_*`: your MySQL login. The database is created for you.
   - `JWT_SECRET`: 32+ random characters (the file shows a command to generate one).
   - `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET`: **test** keys from the Razorpay Dashboard → Account & Settings → API Keys
     (switch the dashboard to Test Mode first). Test keys cost nothing and move no real money.
   - `RAZORPAY_WEBHOOK_SECRET`: any strong string. Use the same one when you add the webhook in Razorpay (step 6).
3. **Create the database tables**
   ```bash
   cd backend
   npm run migrate
   ```
4. **Create your admin login**
   ```bash
   npm run create-admin -- you@example.com "a-strong-password" "Your Name"
   ```
5. **Start both servers** (two terminals)
   ```bash
   cd backend && npm run dev        # API on http://localhost:5000
   cd frontend && npm run dev       # Dashboard on http://localhost:5173
   ```
   Open http://localhost:5173 and log in as the admin. Sign up a merchant in a private window, activate it from
   **Merchants**, then as the merchant create a **payment link** and open it. Pay with Razorpay's test details,
   e.g. UPI `success@razorpay`, or the test cards in Razorpay's docs ("Test Card Details").
6. **Webhooks (recommended, required in production).** Razorpay must reach your server over the internet. Locally, expose
   port 5000 with a tunnel (for example `ngrok http 5000` or `cloudflared tunnel --url http://localhost:5000`), then in
   Razorpay Dashboard → Webhooks add `https://<your-tunnel>/webhooks/razorpay` with your `RAZORPAY_WEBHOOK_SECRET` and
   these events: `payment.authorized`, `payment.captured`, `payment.failed`, `order.paid`, `refund.created`,
   `refund.processed`, `refund.failed`.
   Without webhooks things still work: checkout confirms payments directly, a reconciliation job re-checks open orders
   every 5 minutes, and each payment has a **Sync with Razorpay** button.

### Tests

```bash
cd backend
npm test
```
The suite creates and wipes a separate `gatpay_test` database and replaces the Razorpay API with an in-memory stand-in.
It covers sign-up and activation, key auth, checkout signature verification and capture, webhook signatures and
duplicate events, amount-mismatch protection, partial and full refunds, merchant isolation and suspension.

## Merchant API

Authenticate with HTTP Basic auth: key ID as the username and key secret as the password. Generate keys in
**Developers**. Amounts are integers in paise (₹499 = `49900`).

```bash
curl http://localhost:5000/v1/orders \
  -u gp_test_XXXXXXXXXXXXXX:YOUR_SECRET \
  -H "Content-Type: application/json" \
  -d '{"amount": 49900, "receipt": "invoice_1042", "description": "Pro plan",
       "callback_url": "https://merchant.example/payment/done",
       "customer": {"email": "buyer@example.com", "contact": "+919876543210"}}'
```

The response includes `checkout_url`. Send the customer there. After paying they are redirected to `callback_url` with
`gatpay_order_id` and `gatpay_payment_id`. **Before fulfilling, confirm the order** with `GET /v1/orders/:id`
(`status: "paid"`) or the `order.paid` webhook. Never trust the redirect alone.

| Method | Path | Description |
|---|---|---|
| POST | `/v1/orders` | Create an order. Fields: `amount`, `currency` (INR), `receipt`, `description`, `notes`, `callback_url`, `customer{name,email,contact}` |
| GET | `/v1/orders?count=&skip=` | List orders |
| GET | `/v1/orders/:id` | Fetch an order (`created` → `attempted` → `paid`) |
| GET | `/v1/orders/:id/payments` | Payments made against an order |
| GET | `/v1/payments?count=&skip=` | List payments |
| GET | `/v1/payments/:id` | Fetch a payment (`created`, `authorized`, `captured`, `failed`, `refunded`) |
| POST | `/v1/payments/:id/refund` | Refund. Optional `amount` (defaults to the full refundable balance) and `notes` |
| GET | `/v1/payments/:id/refunds` | Refunds for a payment |
| GET | `/v1/refunds`, `/v1/refunds/:id` | List or fetch refunds |

Errors look like `{"error": {"code": "BAD_REQUEST_ERROR", "description": "...", "field": "amount"}}`.

### Merchant webhooks

Set a URL in **Developers → Webhooks**. Events: `payment.captured`, `payment.failed`, `order.paid`, `refund.created`,
`refund.processed`, `refund.failed`, `ping`. Each POST has:

- `X-GatPay-Signature`: hex HMAC-SHA256 of the raw request body using your signing secret
- `X-GatPay-Event-Id`: unique event id. Store it and ignore repeats, because deliveries are at-least-once.

Respond with any 2xx within 10 seconds. Failures retry with backoff (30 s, 1 min, 2 min, … up to 6 h, 10 attempts).
The Developers page has a verification snippet.

## Going live with real money

The code is ready for live payments. What still stands between it and real money is mostly business approval, not code:

1. **Activate your Razorpay account.** Complete KYC for your business in the Razorpay Dashboard and get live mode approved.
2. **Get Razorpay Route enabled** (ask Razorpay support). This lets each merchant's money settle **directly to that
   merchant's own bank account** through a *linked account*, with your platform fee kept by you. For every merchant,
   create a linked account in Razorpay (Route → Linked Accounts), which runs Razorpay's KYC on that merchant, then
   paste its `acc_…` id in **Merchants → Edit**.
   > Collecting payments for other businesses into your own account and paying them out yourself would make you a
   > payment aggregator, which in India needs RBI authorisation. That is why `REQUIRE_LINKED_ACCOUNT_IN_LIVE=true` blocks
   > live payments for merchants without a linked account. Only set it to `false` if every "merchant" is your own business,
   > and talk to Razorpay and a compliance advisor before running a marketplace.
   > With Route, refunds reverse the merchant transfer, so linked-account payments can only be refunded in full.
3. **Deploy over HTTPS.** For example: Node on a VM or container behind nginx/Caddy, plus a managed MySQL. Then:
   - `NODE_ENV=production`, `PUBLIC_URL=https://pay.yourdomain.com`, `TRUST_PROXY=1`
   - `cd frontend && npm run build`. The backend serves `frontend/dist`, so one domain serves the dashboard, API and checkout.
   - Run `npm run migrate` once, then `npm start` under a process manager (systemd, pm2, Docker).
4. **Switch keys.** Put your `rzp_live_…` key and secret in `.env`, create a **live-mode** webhook in Razorpay pointing to
   `https://pay.yourdomain.com/webhooks/razorpay`, and restart. The platform switches to live mode automatically.
   Test-mode merchant API keys stop working, so merchants generate new live keys.
5. **Operate it safely.** Keep `.env` out of version control and use a secrets manager. Back up MySQL. Monitor the logs
   and the `provider_events` table for webhook errors. Reconcile settlements against Razorpay reports. Keep the admin
   accounts few and their passwords strong. Have the system security-reviewed before handling meaningful volume.

## Configuration reference

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | 5000 | API port |
| `PUBLIC_URL` | http://localhost:5000 | Public base URL; checkout links use it. Must be https in live mode |
| `TRUST_PROXY` | 0 | Number of reverse proxies in front (for correct client IPs and rate limits) |
| `JWT_SECRET` | none | Signs dashboard sessions (32+ chars) |
| `DB_HOST/PORT/USER/PASSWORD/NAME` | 127.0.0.1/3306/root/–/gatpay | MySQL connection |
| `RAZORPAY_KEY_ID/KEY_SECRET` | none | `rzp_test_…` = test mode, `rzp_live_…` = live mode |
| `RAZORPAY_WEBHOOK_SECRET` | none | Secret set on the Razorpay webhook |
| `REQUIRE_LINKED_ACCOUNT_IN_LIVE` | true | Block live payments for merchants without a Route linked account |
| `REPORT_TZ_OFFSET` | +05:30 | Day boundaries for dashboard reports |
| `WORKERS_ENABLED` | true | Run the webhook delivery and reconciliation workers in this process |

## Known limits

- INR only (Razorpay international payments need separate activation; extend `SUPPORTED_CURRENCIES` once enabled).
- No two-factor login or password reset email yet; add both before production use with many users.
- Webhook URL checks block private addresses at save and delivery time, but not DNS rebinding in between. Put outbound
  webhook traffic behind an egress proxy if that matters in your environment.

