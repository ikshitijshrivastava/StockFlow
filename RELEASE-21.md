# Release 21 (Build 48) — Phase 4: Executive Dashboard, Segregated Business vs. Compliance Reports & Universal Tap Feedback

## Summary of Enhancements
1. **Universal Tap / Click Highlight & Action-Initiated Indicator:**
   - Every tap or click on any button, KPI box, interactive card, sidebar item, or clickable table row immediately highlights the box (`.tap-hi`) and displays a crisp animated top progress bar (`#act-bar`) plus a floating action-initiated pill (`#act-ind`), giving instant visual feedback on tablets and phones.
   - Focused form cards highlight subtly via `.card:focus-within`.
2. **Segregated Business Reports & Compliance Reports (`Reports & Audit` Sidebar):**
   - **Business Reports:** Executive Dashboard, Business Summary & Stock Valuation, Payments & Receivables Aging.
   - **Compliance Reports:** GST & Statutory Reports (GSTR-1 CSV, GSTR-3B Monthly Tax & ITC Summary + CSV, HSN-Wise Outward Summary / Table 12, TallyPrime XML), E-Way & Challan Compliance, and Audit Log.
3. **Executive Business Dashboard (`dashboard`):**
   - Tappable monthly Sales, Purchases, Net Receivables/Payables, and Inventory Asset Value KPI cards.
   - Live operational alerts strip (Low Stock, Overdue Customers, Expiring E-Way Bills, 30+ Day Open Challans).
   - 1-tap Quick Actions bar, pure-CSS 6-month Sales vs. Purchases trend chart, Top 5 Customers, and Top 5 Items.
4. **Bug Fixes:**
   - Escaped WhatsApp payment reminder buttons safely via `data-*` attributes (`sendPaymentReminderBtn`) so customer names with apostrophes never break click handlers.
   - **No Firestore Rules change required.**
