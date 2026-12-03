# Release 19 (Build 43) — Phase 2: Unified Atomic Stock Engine, Warehouse Transfers, Performance & Commercial Polish

## Summary of Improvements
1. **100% Unified Atomic `stock_balances` Synchronization:**
   - Every single stock-affecting workflow (manual movements, challans, challan returns, challan cancellations, PO receipts, direct/intelligent purchases, Rule 55 project batches, bulk opening stock, bulk purchases, and warehouse transfers) now updates `orgs/{oid}/stock_balances` atomically alongside the append-only `stock` ledger.
2. **Atomic Warehouse-to-Warehouse Transfers & Balance Reconciliation:**
   - Added **Transfer stock between warehouses (atomic)** in **Purchase & Stock → Stock Ledger** with negative-stock enforcement and enriched audit trails.
   - Added **Atomic Stock Balance Health** banner and 1-tap **Rebuild & sync balances** tool for admins/managers to detect and repair any drift between `stock_balances` and the permanent `stock` ledger.
3. **Performance & Large-Dataset Navigation:**
   - Added live warehouse filter, free-text search, and 50-row incremental **Show more** pagination on the Stock Ledger movements table.
4. **Commercial ERP Enhancements:**
   - Added optional **Reorder level (min stock)** per item in Item Master + automatic **Low Stock Alerts** panel on Stock Ledger.
   - Added Quotation lifecycle actions (**Mark Accepted**, **Mark Rejected**, **Cancel**) with audit logging.
   - **No Firestore Rules change required** — uses the exact rules published in Release 18 (Build 42).
