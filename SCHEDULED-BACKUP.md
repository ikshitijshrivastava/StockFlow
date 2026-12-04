# StockFlow-ERP — Scheduled Automatic Backups (Build 59)

Daily automated backups run free via GitHub Actions (`.github/workflows/backup.yml`) at **02:00 IST** (full backup every 7 days, incremental backups in between) and save SHA-256 verified snapshots of all **29 collections + 6 settings documents** to your configured Google Drive folder.

You can also trigger a manual backup or tablet-friendly restore directly from the GitHub **Actions** tab on your Lenovo Tab P12 — no PC or command line required.
