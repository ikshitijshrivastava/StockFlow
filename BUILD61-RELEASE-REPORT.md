# StockFlow-ERP Build 61 — Launch Candidate Verification & Hardening Report

## Completed Fixes in Build 61
1. **Billing Worker v3.0 Fail-Closed Security (`workers/billing/src/worker.mjs`):**
   - Removed fake 3-part JWT acceptance; implemented cryptographic Google JWKS RS256 Firebase ID token verification (`verifyFirebaseIdToken`) + Firestore organisation membership & `admin` role enforcement (`verifyOrgSubscriptionMember`).
   - Made `requireAdminAuth()` fail-closed (returns `503` when `BILLING_ADMIN_TOKEN` is unset, `401` when invalid) across `/v1/reconcile` and `/v1/refunds`.
   - Kept all automated Razorpay/Cashfree payment routes returning `503 ONLINE_PAYMENTS_DISABLED` by default until `ONLINE_PAYMENTS_ENABLED=true` is explicitly configured.
2. **All 3 Failing Automated Tests Fixed:**
   - `tests/test_logic.js`: Made `balances()` self-contained when run in isolated logic test context while retaining atomic `effectiveBalances()` at runtime.
   - `tests/test_round36.js`: Moved `disambiguateBankFingerprints()` into `/*PURE36-BEGIN*/../*PURE36-END*/` so both Round 36 and Round 39 resolve it cleanly.
   - `tests/test_round40.js`: Fixed `challanDetail()` slice end marker to `'window.recQty='`.
3. **Backup & Restore Integrity Fix + Automated Suite:**
   - Fixed `scripts/restore-from-drive.js` to import real `bkVerifyBackup`, `bkRestore`, and `bkRestoreDiff` from `scripts/backup-lib.js` with cryptographic SHA-256 verification.
   - Added `tests/test_backup_restore.js` (wired into `tests/run.sh`) testing SHA-256 tamper rejection, dry-run safety, live-org overwrite protection, separate-org restore, exact document counts, and interrupted-recovery idempotency.
4. **Real Firebase Emulator Security Rules Suite (`.github/workflows/firestore-rules.yml` + `tests/firestore_rules.test.mjs`):**
   - Automated 6-role (`admin`, `manager`, `keeper`, `billdesk`, `ca`, `platform owner`), unauthenticated, cross-organisation isolation, immutable `expenses`, locked `billdesk` notes, and `public_leads` validation tests on GitHub Actions.
5. **Playwright 13-Viewport Browser UI Tests (`.github/workflows/browser-tests.yml` + `tests/browser_ui.mjs`):**
   - Automated Chromium viewport verification from `320px` to `1440px` including Lenovo Tab P12 portrait (`800×1280`) and landscape (`1280×800`).

## Remaining Limitations & Owner Actions
- Automated Razorpay/Cashfree checkout remains disabled (`503`) by design; Manual UPI/NEFT UTR verification is the active payment flow.
- Node, Playwright, and Firebase Emulator suites run automatically in GitHub Actions upon upload; live Firebase rules publication and physical Lenovo Tab P12 verification must be performed by the owner after Actions turn green.
