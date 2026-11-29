# Release 16.1: readable item table and owner-controlled updates

No database change. Do **not** republish the Firestore rules for this release.

## Step 1: Back up every organisation
Setup → Backup → Download full backup now, for each organisation. Keep the files.

## Step 2: Publish the app
1. In GitHub (repository root), replace `index.html` and `sw.js` with the new files and commit to `main`.
2. Wait for Cloudflare Pages to show the build as successful.
3. Check the live site loads. Open developer tools (or view the page source): the service worker should be `stockbill-v14`.

Do step 3 only after step 2 is live. Publishing the notice first would send users to a version that is not yet there.

## Step 3: Publish the update notice (owner)
1. Sign in as the platform owner → **Organisations** tab.
2. Under **App updates**:
   - **Build now live:** `16.1`
   - **Message shown to users:** e.g. "Item list is easier to read on tablets"
   - **Mandatory:** tick only for a fix users must have (for example a billing fix)
   - **Users may tap Update themselves:** tick if you want staff to update when they choose. Leave it off to apply updates yourself.
3. Tap **Publish update notice**.

Users see the notice on their next load. Saved entries are kept. Anything typed but not saved may need typing again, so tell staff to save first.

## Step 4: Check it
- [ ] Sign in as a keeper (not owner). If the notice is mandatory and tapping is off: it shows "Update required" with no button, and says the vendor will apply it.
- [ ] Sign in as the owner. The notice has an **Update now** button. Tap it. The page reloads on 16.1.
- [ ] Items screen on the tablet, in portrait and landscape: headers read on one line, columns are readable, and the table scrolls sideways (use the bar above the table).
- [ ] Save a test item, then reload. The entry is still there.

## Step 5: Rollback (if needed)
1. Replace `index.html` and `sw.js` in GitHub with the previous release's files, commit.
2. In App updates, set **Build now live** back to the previous value (for example `16.0`) and untick Mandatory, then publish. Users stop seeing the notice.

## Notes
- If the live Items screen shows a "Category" column, it is not from this build. Open the live site, check the service worker name in developer tools, and confirm it is `stockbill-v14` after step 2.
- Updates are per platform, not per organisation: one build serves all customers. Per-organisation update timing would need a separate build per customer.
