# Migration to version 16 (step by step)

This release changes **no existing data**. It adds one small document (`meta/rules`) and a
`key` field on new bills. Nothing is renamed, nothing is deleted, and existing bills, challans,
stock lines and items keep their IDs. Removed items, warehouses, products and offers are only
hidden with `active: false`, and can be restored by setting that field back.

Do the steps in this order, in one sitting (about 30 minutes). Keep the old files until step 6 is done.

## Step 1: Take a full backup of every organisation
1. Sign in as the organisation admin (or as the owner, using Open).
2. Go to **Setup → Backup → Download full backup now**.
3. Save the file to a folder you control (and a second drive). Check that it opens and that
   `"docCount"` is a sensible number.
4. Repeat for every organisation.
5. Do not continue until every organisation has a full backup file.

## Step 2: Publish the new Firestore rules
1. Open **console.firebase.google.com**, select the project, then **Firestore Database → Rules**.
2. Select all the text in the editor and delete it.
3. Open `firebase/firestore.rules` from this release, copy all of it, and paste it in.
4. Tap **Publish**.
5. Confirm the publish time changed.

Old app versions keep working for reading. Removing an item in an old app version will show an
error instead of deleting it, which is the intended behaviour.

## Step 3: Add the version marker
1. In **Firestore Database → Data**, open the collection `meta` (it already exists).
2. Tap **Add document**.
3. Document ID: `rules`
4. Field: `version` (type **number**), value `3`.
5. Tap **Save**.

## Step 4: Publish the new app
1. Replace these files in the GitHub repository, at the root (the same as before):
   `index.html`, `sw.js`, and add `_headers` (no extension).
   Keep `build.js`, the icons and `manifest.webmanifest` as they are.
2. Put the new `tests/` and `scripts/` folders in place as well (they are not used by the site).
3. Commit to `main`. Cloudflare Pages builds and publishes automatically.
4. Wait for the build to show success, then open the site in Chrome.

## Step 5: Check it works (use a test organisation or a test user first)
- [ ] Sign in as an admin. No banner about "newer version" or "server rules" appears.
- [ ] Items: remove a test item. It disappears from the list. Open **Audit log** and confirm it is recorded as "Removed".
- [ ] Setup → Backup: download a full backup. It still contains the removed item.
- [ ] Billing: create a bill and tap **Save bill** twice quickly. Only one bill appears in the list.
- [ ] Users: invite a test email. An email arrives with a link to set a password. No password is shown on screen.
- [ ] Reports and the Access report still open.

## Step 6: Set the security steps you can do now (no code)
- **Owner account:** turn on 2-step verification for the Google account used as the owner.
  Google Account → Security → 2-Step Verification.
- **Repository:** on GitHub, open StockFlow → Settings → General → Danger Zone → **Change visibility → Make private**.
  Scheduled backups and their secrets stay the same.

## If something goes wrong
- **Rules publish failed:** the old rules are still active. Nothing is lost. Fix the error shown and publish again.
- **Banner says "server rules are version …":** step 3 was not done, or the value is not the number 3.
- **A screen shows "Missing or insufficient permissions":** the rules and the app are out of step.
  Publish the rules from `firebase/firestore.rules` again (step 2), then reload.
- **Anything at all looks wrong with data:** do not edit anything. Restore the full backup from step 1
  into an empty test organisation (see HANDOVER.md, Recovery) and report what you see.


## Release 18 (Build 42) — Backward-Compatible `stock_balances` & Security Rules Upgrade
- **No destructive migration required:** Existing organisations continue working immediately. When a stock movement or challan runs for an item/warehouse without an existing `stock_balances/{wh}__{item}` document, the transaction initializes it seamlessly from the current ledger balance and keeps it atomically synchronized going forward.
- **Required Firebase step (Owner Action):** Publish the updated `firebase/firestore.rules` in **Firebase Console → Firestore Database → Rules** so `stock_balances/{id}`, enriched `audit/{id}` fields, and disabled-user blocking in `memberOf(oid)` take effect.
- **Rollback:** Because the append-only `orgs/{oid}/stock` ledger is never modified or deleted, reverting to an earlier build requires no data rollback.


## Release 23 (Build 50) — Commercial SaaS Subscription & UI Modernisation
- **100% Backward Compatible:** Existing organisations continue operating seamlessly with zero data migration required. Until a plan is explicitly assigned in **SaaS & Plans**, existing organisations retain their current modules and `validUntil` dates.
- **Required Firebase Step:** Publish the updated `firebase/firestore.rules` (shared in 4 copy-paste parts) in **Firebase Console → Firestore Database → Rules** to activate `meta/plans`, `meta/addons`, `orgs/{oid}/subscription/*`, and `orgs/{oid}/payment_requests/*`.
