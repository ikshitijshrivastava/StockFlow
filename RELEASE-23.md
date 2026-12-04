# Release 23 (Build 50) — Complete UI/UX Modernisation, Responsive Design & Commercial SaaS Subscription System

## Highlights
1. **True Multi-Device Responsive UI/UX (320px–1440px+):**
   - **Mobile (`≤600px`):** 5-destination fixed Bottom Navigation (`Home`, `Inventory`, `Purchases`, `Sales`, `More` drawer), automatic Table-to-Record-Card conversion (`applyMobileTableLabels()` + `.tw.rcard`), 44px+ touch targets, single-column forms.
   - **Tablet (`601px–1024px`, Lenovo Tab P12 tuned):** Collapsible sidebar, 44px touch targets, 2-column forms, condensed scrollable tables.
   - **Desktop (`≥1025px`):** Persistent grouped sidebar, full data tables, multi-column forms.
2. **Role-Based Home Dashboards:**
   - Distinct dashboards for **Owner/Admin**, **Manager**, **Warehouse Keeper**, **Billing Desk**, and **CA (Read-Only)**—strictly hiding unauthorized financial metrics from non-financial roles.
3. **Universal Usability:**
   - Pin/Favourites + Recently Viewed quick strip, Guided Workflow Steppers (with Compact fast-entry toggle), Camera Barcode/QR Scanner (`BarcodeDetector` where supported), and 7-Step Customer Onboarding Wizard.
4. **Commercial SaaS Subscription Platform:**
   - Central editable Plan Catalogue (**Essentials**, **Professional**, **Enterprise**) and Add-On Catalogue (`meta/plans`, `meta/addons`).
   - 14-day configurable trial with duplicate-trial guard, 9-state lifecycle with grace period and guaranteed post-expiry data export.
   - **Customer Subscription Dashboard** (`Subscription & Billing`) and **Platform Owner SaaS Dashboard** (`SaaS & Plans` with MRR/ARR, plan assignment, trial extension, and manual UTR verification).
   - **Public Landing Page, Pricing Comparison & Isolated Demo Mode** (`DEMO MODE — Sample Solar Business Data`).
   - **Cloudflare Billing Worker (`workers/billing/`)** supporting Razorpay & Cashfree HMAC-SHA256 signed webhooks with idempotent deduplication.
