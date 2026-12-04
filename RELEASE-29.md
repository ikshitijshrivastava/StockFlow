# Release 29 (Build 57) — 2026 GST Compliance Pro: GSTR-2B ITC Reconciliation & 30-Day e-Invoice IRN Watchdog

## Summary of Enhancements
1. **GSTR-2B Purchase & ITC Reconciliation (`Reports & Audit → Compliance Reports → GST & Statutory`):**
   - Upload official GST portal **GSTR-2B Excel (`.xlsx`/`.xls`), CSV, or JSON** right in the browser (100% free, zero paid storage).
   - Matches normalized Supplier GSTIN + Invoice Number + Taxable/Tax amounts (₹1 rounding tolerance) into **Matched (ITC Safe)**, **Amount Mismatch**, **Missing in 2B** (with 1-tap **WhatsApp Supplier** follow-up), and **Only in 2B** buckets, plus 1-tap CSV export.
2. **30-Day e-Invoice IRP Reporting Watchdog (2026 Indian GST Rule):**
   - Added **E-Invoicing Applicability** setting (`Exempt < ₹5 Cr`, `Mandatory ₹5–10 Cr`, `Mandatory ₹10 Cr+ — Strict 30-Day IRP Limit`) under **Company & Plan**.
   - Added IRN, Ack No., Ack Date, and Signed QR recording & print display on **GST Bills** and **Credit/Debit Notes**.
   - Live Executive Dashboard alert pill and **Unreported e-Invoices** table flagging Day 20+ warnings (amber) and Day 25–30 critical deadlines (red).
3. **Zero Firestore Rules Changes Needed:**
   - Built directly on `55-BankRecon-v3` using existing `settings/company`, `bills`, and `notes` permissions.
