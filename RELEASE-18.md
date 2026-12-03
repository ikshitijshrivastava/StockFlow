# Release 18 (Build 42) — Phase 1: Production Reliability, Security, Data Integrity & Recovery

## Summary of Critical Improvements
1. **Complete 22-Collection Backup & Verified Restore:**
   - Expanded both browser backups (`index.html`) and scheduled backups (`scripts/backup.js`) to cover all 22 org collections, all 5 settings docs, and root org metadata (`_meta/org`).
   - Added SHA-256 integrity hashing, readable backup manifests (`bkBuildManifest`), pre-upload/pre-restore self-verification (`bkVerifyBackup`), and dry-run restore diffs (`bkRestoreDiff`).
   - Hardened `scripts/restore.js` to check all collections for existing data, require `--confirm-org=<id>`, and support isolated test-organisation recovery via `--target-org`.
2. **Atomic Stock Transaction Integrity:**
   - Added per-warehouse, per-item `orgs/{oid}/stock_balances/{wh}__{item}` documents updated atomically inside Firestore transactions alongside the append-only `stock` ledger.
   - Prevents simultaneous over-dispatch (e.g., 70 + 60 against 100 available) via Firestore transactional serialization, with an owner-controlled **Allow negative stock (with exception)** toggle per organisation.
3. **Hardened Firebase Security & Worker Abuse Protection:**
   - Updated `memberOf(oid)` in `firebase/firestore.rules` to reject disabled/revoked users (`active == false`).
   - Added strict server-side rules for `stock_balances/{id}` and enriched append-only `audit/{id}` records.
   - Upgraded Cloudflare Worker (`workers/idp/src/worker.mjs` v14) with sliding-window rate limiting (`429 Too Many Requests`).
4. **Audit Log Reliability & Search:**
   - Enriched `auditRec()` with `role`, `orgId`, and optional `prev`, `next`, `reason`, `txRef`.
   - Added free-text search filtering to **Reports & Audit → Audit Log**.
5. **Financial Paise Validation & Disaster Recovery Guide:**
   - Added integer-paise invoice verification (`verifyInvoiceMathPaise`) and explicit `DOC_LIFECYCLE` status stages (`draft`, `validated`, `submitted`, `accepted`, `rejected`, `cancelled`).
   - Added `BACKUP-RECOVERY-GUIDE.md` and `tests/test_round25.js`.
