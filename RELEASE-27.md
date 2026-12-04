# Release 27 (Build 55) — Performance Scaling, Safety Wiring, Focus-Safe Search, UPI QR Invoices & Rapid Counter UX

## Summary of Enhancements
1. **Firestore Read Optimization (`loadAll()` & `reloadCollections()`):**
   - Bounded initial stock ledger reads to the latest 300 entries (`orderBy("at","desc").limit(300)`) alongside atomic `stock_balances`, with a 1-tap **Load full historical ledger** button on Stock Ledger (and automatic full load during `reconcileStockBalances`).
   - Added selective `reloadCollections([...])` so saving a bill, challan, purchase, or stock transfer reloads only the 1–2 affected collections instead of all 26+ Firestore queries.
2. **Safety Helpers Fully Wired:**
   - Wrapped `saveBill`, `createChallan`, `saveDirectPurchase`, `addMove`, `transferStock`, and `receivePO` in `withLock()` to prevent double-submissions on slow networks.
   - Toggled `isLoadingData` around `loadAll()` and `reloadCollections()`, and populated `lastTxRef` after every saved voucher so the confirmation banner shows the exact saved reference.
3. **Focus-Safe Live Search (Zero Keyboard Drop on Android Chrome):**
   - Refactored live search boxes in **Stock Ledger** (`renderStockMovesTable`), **Audit Log** (`renderAuditTable`), and **SaaS Owner Dashboard** (`renderSaasOrgsTable`) to update only their table container instead of rebuilding the full page.
4. **Scannable Pure-JS UPI QR Code on Printed GST Invoices:**
   - Built an offline-ready, standards-compliant QR encoder (`qrMatrixOf`, `qrSvgOf`, `upiUriOf`) rendering an inline SVG UPI payment QR code for the exact pending balance on every printed GST invoice when `company.upi` is configured.
5. **Rapid Counter UX:**
   - Added 1-tap **Clone bill** and **Clone quotation** buttons.
   - Added **📷 Scan item** barcode buttons inside **New Challan** and **Direct Bill** drafts (`scanItemInto`).
   - Added **Serial Number & Warranty Lookup** card (`searchSerialWarranty`) on Stock Ledger tracing supplier purchase + customer invoice history.
