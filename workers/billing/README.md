# StockBill Billing & Subscription Payment Worker (Cloudflare Workers Free Tier)

Handles secure server-side payment order creation, signed webhook verification (Razorpay & Cashfree), idempotent event processing, and manual payment verification without exposing any gateway secret in browser code.

## Routes
- `GET /v1/health` — service status & gateway mode (`manual`, `razorpay`, `cashfree`)
- `POST /v1/orders` — creates a verified order amount from server-side plan & add-on catalogue
- `POST /v1/webhooks/razorpay` — verifies `x-razorpay-signature` (HMAC-SHA256) and deduplicates event IDs
- `POST /v1/webhooks/cashfree` — verifies `x-webhook-signature` (HMAC-SHA256 Base64) and deduplicates event IDs

## Secrets (set via Cloudflare Dashboard -> Worker -> Settings -> Variables & Secrets)
- `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` (if using Razorpay)
- `CASHFREE_APP_ID`, `CASHFREE_SECRET_KEY`, `CASHFREE_WEBHOOK_SECRET` (if using Cashfree)
