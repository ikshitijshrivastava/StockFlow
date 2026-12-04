> **Build 61:** See `BUILD61-RELEASE-REPORT.md` for verified hardening changes and launch operations. Automated online payments are disabled by default; use manual UTR verification.

# StockBill (StockFlow)

Stock, challans, billing, purchases, reports and backups for small businesses.

## What goes where
| Path | Purpose | Upload to GitHub? |
|---|---|---|
| `index.html`, `sw.js`, `manifest.webmanifest`, `icon-192.png`, `icon-512.png` | The app (the website) | Yes, at the root |
| `build.js` | Builds one customer's copy (name and title) | Yes, at the root |
| `items_template.csv` | Template for item uploads | Yes |
| `HANDOVER.md` | Setup, handover, recovery and test notes | Yes |
| `.github/workflows/backup.yml` | Scheduled backup job (GitHub Actions) | Yes, keep the folder structure |
| `scripts/` | Backup, restore and customer publishing tools | Yes |
| `tests/` | Checks: run `sh tests/run.sh` on a computer | Yes |
| `firebase/firestore.rules` | Firebase security rules: paste into Firebase, do not deploy from here | Yes |

Never upload service account keys, backup files, or any file containing passwords.

## Checks
Run on a computer with Node.js 22: `sh tests/run.sh`

## Documentation
See `HANDOVER.md`.

- **Backup & Disaster Recovery:** See `BACKUP-RECOVERY-GUIDE.md` and `RELEASE-18.md` (Build 42).
- **Phase 2 Stock Engine & ERP Polish:** See `RELEASE-19.md` (Build 43).
- **Phase 3 GST Intelligence, Stock Valuation & Aging:** See `RELEASE-20.md` (Build 47).
- **Phase 4 Executive Dashboard, Segregated Reports & Tap Feedback:** See `RELEASE-21.md` (Build 48).
- **Phase 5 (Final) Trading P&L, System Health & Offline Resilience:** See `RELEASE-22.md` (Build 49).
- **Build 50 UI/UX Modernisation & Commercial SaaS Platform:** See `RELEASE-23.md`, `SUBSCRIPTION-SETUP-GUIDE.md`, and `PAYMENT-INTEGRATION-GUIDE.md`.
- **Build 52 Remaining Commercial SaaS & UX Phases (`StockFlow-ERP`):** See `RELEASE-24.md`.
- **Non-Accountant User FAQ & Smart Help (Build 53):** See `USER-FAQ-GUIDE.md` and `RELEASE-25.md`.
- **Build 54 Final Completion of Build 50 Roadmap (`StockFlow-ERP`):** See `RELEASE-26.md`.
- **Build 55 Performance, UPI QR Invoices & Counter UX (`StockFlow-ERP`):** See `RELEASE-27.md`.
- **Bank Statement Upload & Reconciliation V1 (`StockFlow-ERP`):** See `RELEASE-28.md`.
- **Build 57 GSTR-2B ITC Reconciliation & 30-Day e-Invoice IRN Watchdog (`StockFlow-ERP`):** See `RELEASE-29.md`.
- **Build 58 Unified Complete Build — All 4 Prompts (`StockFlow-ERP`):** See `RELEASE-30.md`.
- **Build 59 QA Hardening (Speed, Accuracy, Security & Concurrency):** See `RELEASE-31.md`.
