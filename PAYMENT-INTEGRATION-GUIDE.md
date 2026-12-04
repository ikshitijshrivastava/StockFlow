# StockBill Payment Gateway Integration Guide (India: Razorpay & Cashfree)

## Stage 1 (Live Now — Zero Gateway Fees)
StockBill Build 50 runs in **Manual Payment Verification (`GATEWAY_MODE = "manual"`)** out of the box:
- Customers select their plan/add-on in **Setup & Admin → Subscription & Billing** and submit their UPI / NEFT / IMPS UTR reference.
- The Platform Owner verifies the UTR and activates the subscription in 1 tap from **SaaS & Plans**.
- Cost: **₹0 transaction fees**.

## Stage 2 (Optional Automated Online Payments via Cloudflare Workers Free Tier)
When you are ready for automated card/UPI/netbanking checkout, deploy `workers/billing` to Cloudflare Workers (free tier: 100,000 requests/day):

| Gateway | Typical Indian Transaction Charges* | Webhook Verification Implemented |
| :--- | :--- | :--- |
| **Razorpay** | ~2.0% + GST on domestic cards/wallets/netbanking; UPI often 0%–2% depending on merchant plan | `POST /v1/webhooks/razorpay` (`x-razorpay-signature`, HMAC-SHA256 hex, idempotent event deduplication) |
| **Cashfree Payments** | ~1.9%–2.0% + GST standard; lower negotiated rates for high volume | `POST /v1/webhooks/cashfree` (`x-webhook-signature` + `x-webhook-timestamp`, HMAC-SHA256 Base64, idempotent deduplication) |

*\*Always confirm exact TDR/MDR charges with Razorpay or Cashfree during merchant KYC onboarding before going live.*

## Security Architecture
- Gateway API secrets (`RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `CASHFREE_SECRET_KEY`, `CASHFREE_WEBHOOK_SECRET`) are stored **only** in Cloudflare Worker Secrets—never in `index.html` or GitHub.
- Subscriptions are **never** activated solely from a browser success callback; activation requires a cryptographically verified webhook or explicit Platform Owner verification.

## Billing Worker v2.0 (Persistent KV + Automatic Firestore Activation)
- Bind a free Cloudflare KV namespace as `BILLING_KV` in `workers/billing/wrangler.toml` so webhook event IDs persist across Worker cold starts (30-day TTL).
- To enable automatic subscription activation on verified Razorpay/Cashfree webhooks (zero paid Firebase Blaze functions needed), add `FIREBASE_SA_EMAIL` and `FIREBASE_SA_PRIVATE_KEY` as Cloudflare Worker Secrets—`persistVerifiedPaymentToFirestore()` updates `subscription/current`, logs `subscription_payments`, and issues a GST `subscription_invoices` record automatically.
