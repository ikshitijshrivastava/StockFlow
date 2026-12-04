# StockFlow-ERP — Payment Operations & Gateway Integration Guide (Build 60-Gold)

## 1. Active Commercial Payment Process: Manual UPI / NEFT UTR Verification (₹0 Fees)
Automated online gateway checkout is **intentionally disabled by default** in Build 60-Gold (`ONLINE_PAYMENTS_DISABLED`, HTTP `503` on all automated Billing Worker POST routes).

1. The customer admin opens **Setup & Admin → Subscription & Billing**, selects a plan or renewal, pays via UPI/NEFT, and submits their **UTR / Transaction Reference**.
2. **Mandatory Safety Check:** The Platform Owner independently verifies the actual credit amount, date, and beneficiary account inside their bank/UPI statement (**never** approve a UTR solely from a screenshot or typed number).
3. The Platform Owner approves the request in **SaaS & Plans** — StockFlow-ERP preserves any remaining paid days, extends `validUntil`, logs `subscription_payments`, and issues a numbered GST `subscription_invoices` record (CGST+SGST for intra-state, IGST for inter-state).

## 2. Optional Future Automated Gateway (Cloudflare Workers Free Tier — v2.3)
When you are ready to enable live Razorpay or Cashfree checkout:
1. Bind a free Cloudflare KV namespace as `BILLING_KV` in `workers/billing/wrangler.toml` (mandatory in live mode — worker returns `503` without it).
2. Add gateway secrets (`RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, or Cashfree equivalents), `BILLING_ADMIN_TOKEN`, `ALLOWED_ORIGINS`, and Firebase Service Account secrets (`FIREBASE_SA_EMAIL`, `FIREBASE_SA_PRIVATE_KEY`) as Cloudflare Worker Secrets.
3. Explicitly set `ONLINE_PAYMENTS_ENABLED = "true"` only after end-to-end sandbox verification.
