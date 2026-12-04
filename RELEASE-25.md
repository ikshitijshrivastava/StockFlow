# Release 25 (Build 53) — Robust Sentence-Aware Fuzzy Help Assistant & Non-Accountant FAQ Guide

## Summary of Enhancements
1. **Sentence-Aware Natural-Language & Fuzzy Help Engine (`index.html`):**
   - Upgraded `searchHelpDocs()` and added `answerHelpQuestion()` with stop-word stripping (`HELP_STOP_WORDS`) and everyday Indian business synonym expansion (`HELP_SYNONYMS`: e.g., `godown`↔`warehouse`, `udhaar`/`owes`↔`receivable`/`aging`, `shift`/`move`↔`transfer`, `scan`/`photo`↔`ocr`, `profit`↔`pnl`).
   - Expanded `HELP_DOCS` from 16 to **26 complete topics** covering every StockFlow-ERP capability (including Warehouse Transfers, Quotations, Credit/Debit Notes, EPC Rule 55, Plain-English GST & ITC, Trading P&L, Receivables Aging & WhatsApp Reminders, Role Dashboards, Mobile Navigation, Offline Mode, Subscriptions, and Backup Integrity Verification).
2. **Instant "Best Answer" Box, Quick Sample Questions & Plain-English Dictionary (`Help & Guide`):**
   - Typing any sentence or question immediately displays a highlighted **Best Answer** card with a jargon-free **In simple words** explanation, numbered steps, and a 1-tap **Open [Screen] →** button.
   - Added 1-tap sample question pills, an inline **Plain-English Business & GST Dictionary (For Non-Accountants)**, and a **Print / Save FAQ PDF** button.
3. **Standalone Non-Accountant FAQ Document (`USER-FAQ-GUIDE.md`):**
   - Added a complete, jargon-free 18-question FAQ and plain-English accounting dictionary in `USER-FAQ-GUIDE.md`.
