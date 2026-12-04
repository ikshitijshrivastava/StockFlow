# Release 28 (Build 55 + Bank Reconciliation V1) — Free Bank Statement Upload & Payment/Collection Reconciliation

## Summary of Enhancements
1. **100% Free Multi-Format Indian Bank Statement Upload (`Reports & Audit → Business Reports → Bank Reconciliation`):**
   - Reads **Excel (`.xlsx`, `.xls`)**, **CSV**, **TXT/TSV**, and **Digital PDF** (including password-protected Indian bank statements, using Mozilla's free `PDF.js` loaded on demand) completely inside the browser—zero paid AI, zero paid storage, zero credit card.
   - Automatically parses Indian dates (`DD/MM/YYYY`, `DD-MMM-YYYY`), lakh commas (`1,25,000.00`), Debit/Credit columns, payment modes (`UPI`, `NEFT/RTGS`, `IMPS`, `Cheque`, `Cash`), and UTR/RRN references.
2. **4-Layer Duplicate Prevention & Smart Matching:**
   - **Already Done (Grey):** Remembers reconciled bank transaction fingerprints (`settings/bankRecon`) so overlapping statements never double-post.
   - **Matched (Green) & Possible Match (Amber):** Matches existing `bills` receipts and `purchases` payments by UTR, exact amount, ±3/±7 day window, and party name.
   - **Smart Plain-English Suggestions (Blue):** Suggests unpaid Customer Bills (for Money In) or unpaid Supplier Purchases (for Money Out) with 1-tap **✓ Accept**, **✎ Choose Bill/Purchase**, or **✕ Ignore**.
3. **Zero Firestore Rules Changes Needed:**
   - Built directly on Build 55 and stores reconciled fingerprints in `orgs/{oid}/settings/bankRecon` (already covered by your existing `settings/{id}` Firestore rule).
