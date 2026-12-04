# Release 20 (Build 47) — Phase 3: GST Intelligence (GSTR-3B & ITC), Weighted-Avg Stock Valuation, Receivables Aging & Tablet Backup Verifier

## Summary of Enhancements
1. **GSTR-3B Monthly Tax & Input Tax Credit (ITC) Reconciliation (`Reports & Audit → Business & GST Reports`):**
   - Computes Outward Tax (Section 3.1, net of Credit/Debit Notes), Eligible Input Tax Credit (Section 4.A from received purchases, auto-splitting CGST/SGST vs IGST), and Net GST Payable / Excess ITC using integer-paise precision, with 1-tap **Download GSTR-3B CSV**.
2. **Weighted-Average Purchase Cost Stock Valuation (`Reports & Audit → Business & GST Reports`):**
   - Computes weighted-average purchase cost per item across received purchases, values every warehouse's closing stock accurately even with a rate-free Item Master, displays total Inventory Asset Value KPI, and exports CSV.
3. **Receivables Aging (0–30 / 31–60 / 61–90 / 90+ Days) & 1-Tap WhatsApp Reminders (`Reports & Audit → Payments & Receivables`):**
   - Buckets unpaid customer bills by age, flags overdue accounts against Party Master `creditDays`, exports Aging CSV, and adds a 1-tap **WhatsApp** payment reminder button per customer.
4. **In-App Backup Integrity Verifier (`Setup & Admin → Backup`):**
   - Tablet-friendly read-only verifier for admins to pick any downloaded backup JSON file and verify its SHA-256 checksum, manifest counts, and `orgId` directly in Chrome without a terminal.
   - **No Firestore Rules change required.**
