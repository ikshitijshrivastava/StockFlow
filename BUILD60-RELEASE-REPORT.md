# StockFlow-ERP Build 60-Gold — Commercial Launch & Verification Report

## Release Status
**Commercial Launch Candidate (Manual UPI/NEFT UTR Verification Active).**
This unified Gold build combines every production hardening fix from Build 59-Final with the default `503 ONLINE_PAYMENTS_DISABLED` Billing Worker kill-switch, updated backup manifest versioning, and explicit manual UTR verification controls.

## Verified Capabilities & Hardening Summary
1. **Challan & Bill Views Fixed:** Removed the misplaced bill IRN block from `challanDetail()` and restored it cleanly inside `billDetail(b)` (plus `noteDetail(n)`).
2. **Fatal 6-Role Screen Smoke Harness (`tests/smoke-screens.js`):** Tests `admin`, `manager`, `keeper`, `billdesk`, `ca`, and `platform owner` across all 26 screens and 10 detail/form views, returning a non-zero exit code on any exception.
3. **Authoritative Stock Balances (`effectiveBalances()`):** Reads directly from atomic `stock_balances` whenever the initial 300-row stock ledger is bounded, preventing under-reported inventory or false drift alarms.
4. **Concurrency & Speed Hardening:** `withLock()` double-submit protection across all financial mutations, `guardDemoWrite()` in Demo Mode, transactional `settings/bankRecon` merge + pruning + same-day fingerprint disambiguation, and selective `reloadCollections()`.
5. **Payment & Subscription Security (`workers/billing` v2.3):**
   - All automated payment POST routes return `503 ONLINE_PAYMENTS_DISABLED` by default unless `ONLINE_PAYMENTS_ENABLED=true` is explicitly configured.
   - Server-side trusted pricing catalogue, Bearer auth on `/v1/orders` and admin routes, mandatory `BILLING_KV` in live mode, renewal remaining-time preservation, intra-state (CGST/SGST) vs. inter-state (IGST) subscription invoices, and anti-spam trial protection.
6. **Hardened Firestore Rules:** Immutable expenses (soft-cancel only), `billdesk` credit/debit note updates restricted to IRN fields, and strict `public_leads` field-length/type limits.
7. **Lenovo Tab P12 & Tablet-Operable Recovery:** Slide-over tablet portrait drawer (`601–960px`), Android safe-area insets, Playwright multi-viewport browser tests (`.github/workflows/browser-tests.yml`), and tablet-operable Google Drive restore (`.github/workflows/restore.yml`).

## Important Operational Limits
- **Manual UTR Verification Rule:** Never approve a subscription UTR solely from a user-supplied reference or screenshot. Always verify the actual credit amount, date, and beneficiary account in your bank/UPI statement first.
- **Online Gateway Checkout:** Intentionally disabled until live Razorpay/Cashfree credentials, persistent `BILLING_KV`, and Firebase Service Account secrets are bound and independently tested.
- **Physical Tablet & Live Firebase Verification:** After uploading to GitHub and publishing Firestore Rules, verify on your Lenovo Tab P12 once GitHub Actions and Cloudflare Pages turn green.
