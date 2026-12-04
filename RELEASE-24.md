# Release 24 (Build 52) — Complete Remaining Commercial SaaS & UX Phases (StockFlow-ERP)

## Summary of Completed Remaining Phases
1. **Guided Workflow Steppers on All Key Flows:** Added `workflowStepper("sales")` to Bills & Delivery Challans and `workflowStepper("transfer")` to Atomic Warehouse Transfers (with Compact fast-entry toggle).
2. **Public Commercial Experience:** Added **Feature Comparison Matrix** and **14-Day Free Trial Request Form** on the public Pricing page, plus **Customer Support & Priority Helpdesk** card in both **Help & Guide** and **Subscription & Billing**.
3. **Downloadable Subscription GST Invoices & Cancellation Flow:** Automatically issues numbered `SUB-INV/26-27/XXXX` GST invoices (SAC 998314, 18% GST split) upon payment verification, with printable **View / Print** detail screen and safe **Cancel / Downgrade Request** flow.
4. **Platform Owner SaaS Controls Completed:** Added **Configurable Add-On Catalogue Editor** (`meta/addons`), **Per-Organisation Add-On Assignment** (`assignOrgAddon`), **Refund & Failed Payment Recording** (`recordSubRefund`, `recordSubFailedPayment`), **Subscription & Payment Audit Trail Inspector**, and **Payment Gateway Worker URL** setting (`initiateGatewayCheckout`).
5. **Warehouse Usage Limit Enforcement:** Enforces base plan + add-on `maxWarehouses` allowance inside `addWh()`.
6. **Consistent `StockFlow-ERP` Branding:** Preserved unified `StockFlow-ERP` branding everywhere across tabs, headers, manifest, and plans.
