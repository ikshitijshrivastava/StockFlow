# Release 31 (Build 59) — QA Hardening Audit: Speed, Accuracy, Security & Concurrency

## Issues Found & Resolved
1. **Accuracy — Bounded Stock Balance Bug Fixed (`effectiveBalances()`):**
   - Fixed a critical accuracy bug where bounding initial stock ledger reads to 300 rows caused `balances()` to under-report inventory on organisations with >300 stock movements. `balances()` now reads directly from the authoritative atomic `stock_balances` map whenever `!stockFullLoaded`, and `detectStockDrift()` no longer raises false drift alarms on partial slices.
2. **Accuracy — Unified Duplicate `window.saveBillIrn` & Complete Demo Mode Guards:**
   - Removed a duplicate `window.saveBillIrn` assignment so both Bill Detail (`birn_*`) and legacy E-Way Hub (`bi_irn`) IRN forms work identically.
   - Added `guardDemoWrite()` across all core write handlers so Demo Mode never triggers raw Firestore `permission-denied` errors.
3. **Concurrency — Full Write Locking & Transactional Bank Recon Merge:**
   - Wrapped `addPay`, `reversePay`, `addSupplierPay`, `cancelBill`, `cancelExpense`, `saveBillIrn`, and `saveNoteIrn` in `withLock(...)` to prevent double-tap duplicate payments, reversals, or cancellations on slow networks.
   - Upgraded `saveApprovedBankRecon()` to merge `settings/bankRecon` inside `db.runTransaction(...)` with automatic size pruning (`pruneBankReconMap`) and same-file duplicate fingerprint disambiguation (`disambiguateBankFingerprints`).
4. **Speed — 90% Fewer Firestore Reads on Payments & Notes:**
   - Added `"notes"` to `reloadCollections()` and replaced full 26-query `loadAll()` calls in `addPay`, `reversePay`, `addSupplierPay`, `cancelBill`, and `saveNoteIrn` with targeted 1–2 collection reloads.
5. **Security — Hardened Firestore Rules & Billing Worker v2.1:**
   - Locked `orgs/{oid}/expenses` updates to soft-cancellation fields only (immutable expense amounts/dates), restricted `billdesk` updates on `orgs/{oid}/notes` to IRN fields only, and added strict field-size/type checks on `public_leads`.
   - Added Bearer token authentication (`requireAdminAuth`) on Billing Worker `/v1/refunds` and `/v1/reconcile` plus configurable `ALLOWED_ORIGINS` CORS enforcement.
