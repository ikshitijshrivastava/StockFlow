# StockFlow-ERP — Backup & Disaster Recovery Guide (Build 59)

## 1. What Is Backed Up (29 Collections + 6 Settings Documents)
Every full backup saves a SHA-256 verified JSON snapshot of all **29 organisation collections** (`items`, `products`, `warehouses`, `stock`, `stock_balances`, `parties`, `challans`, `bills`, `notes`, `offers`, `purchases`, `projects`, `eway_bills`, `quotes`, `expenses`, `audit`, `users`, `counters`, `staging_vouchers`, `voucher_keys`, `vendor_sku_aliases`, `search_index`, `audit_logs`, `subscription`, `subscription_history`, `subscription_payments`, `subscription_invoices`, `payment_requests`, `usage`) and **6 settings documents** (`settings/company`, `settings/itemLabels`, `settings/compliance`, `settings/ewayConfig`, `settings/backupStatus`, `settings/bankRecon`).

## 2. What Is Intentionally Excluded (For Security)
- **Firebase Auth passwords & tokens:** Managed exclusively by Firebase Authentication and never exported.
- **Top-level `userOrg/{uid}` membership links:** Kept separate so restoring a backup into a test/recovery organisation can never accidentally move a live employee out of their active organisation. After restoring to a new recovery organisation, relink users safely from **Platform Owner → Organisations**.
- **Cloudflare Worker secrets & gateway keys:** Stored only in Cloudflare Worker Secrets.

## 3. Tablet-Operable Restore Procedure (No PC or Command Line Needed!)
1. Open your GitHub repository (`ikshitijshrivastava/StockFlow`) in Chrome on your **Lenovo Tab P12**.
2. Tap **Actions → StockFlow-ERP Restore (Safe Dry-Run / Recovery) → Run workflow**.
3. Enter `source_org_id`, enter a separate `target_org_id` (recommended), leave `mode` as **`dry-run`**, and tap **Run workflow** to verify SHA-256 integrity and preview exact document counts.
4. Once satisfied, run the workflow again with `mode = execute` and `confirm_phrase = RESTORE` (or `OVERWRITE_LIVE_ORG` only if explicitly restoring over the live org).
