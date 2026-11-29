# Scheduled backup on your own computer

Use this when you want backups every night, on a local or external drive or in Google Drive, from a computer you control. It needs the owner-level Firebase service account, the same one the GitHub backup uses.

## Fallback while you don't have the service account
Use the app's own backup (Setup → Backup) once a week. Choose **Download full backup now**, and save it to your drive on a desktop Chrome or Edge browser. The app shows a warning when there has been no backup for 7 days. On an Android tablet, files go to Downloads, so copy them to your external drive by hand.

## One-time setup (Windows)
1. Install **Node.js 22** from nodejs.org.
2. Unzip `StockBill-repo.zip` to `C:\StockBill`.
3. Open Command Prompt in `C:\StockBill` and run: `npm install --no-save firebase-admin googleapis`
4. Copy `backup.env.example` to `C:\StockBill\backup.env` and fill it in:
   - `BACKUP_LOCAL_DIR` = the folder on your external drive, for example `E:\StockBill`
   - `ORG_IDS` = your organisation IDs, comma separated
   - `FIREBASE_SERVICE_ACCOUNT` = the service account JSON on one line
   - `KEEP_FULL` = how many weekly full backups to keep (4 is about a month)
5. Test it once: `node C:\StockBill\scripts\run-scheduled-backup.js`. Check that the log at `C:\StockBill\backup.log` says "finished OK".
6. Schedule it every night at 02:00:
   `schtasks /Create /TN "StockBill backup" /TR "\"C:\Program Files\nodejs\node.exe\" \"C:\StockBill\scripts\run-scheduled-backup.js\"" /SC DAILY /ST 02:00`

The external drive must be plugged in at 02:00. If it isn't, the run fails, the log says so, and the ntfy alert (if set) tells you.

## One-time setup (Mac or Linux)
Install Node.js 22, run the same `npm install` step, then add this line with `crontab -e`:
`0 2 * * * /usr/bin/node /path/to/StockBill/scripts/run-scheduled-backup.js`

## What it does each night
- Runs `scripts/backup.js`. Full backup on Sundays and the first run, incremental on other days.
- For local folders, keeps the newest `KEEP_FULL` full backups and their incrementals, and removes older files. Files it doesn't recognise are never removed.
- Writes a log to `backup.log`, and sends an alert if a backup fails.

## Google Drive
Set `BACKUP_TARGET=drive`, `BACKUP_FOLDERS` and `GDRIVE_SERVICE_ACCOUNT` in `backup.env`, and use the same schedule. Drive folders are **not** pruned automatically. Check the Drive storage occasionally, or delete old files by hand.

## Keep it safe
- `backup.env` holds secrets. Keep it outside the repository, and never upload it to GitHub.
- Test a restore from a backup at least once: `node scripts/restore.js`, which does a dry run by default.
