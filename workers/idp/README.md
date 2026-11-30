# IDP (OCR) and global search: Phase 2 core

## Status
Built and tested (45 checks, `node workers/idp/test/idp.test.mjs`):
- **Upload route** (`POST /v1/upload`): checks the sign-in, membership and role, recomputes the file hash, stores the file in R2 under `orgs/{oid}/docs/{sha256}`, and refuses duplicates.
- **OCR route** (`POST /v1/extract`): checks the sign-in, membership, role and file location, runs the vision model (Workers AI), validates the strict JSON output, runs the math checks, and returns a proposal with party and SKU matches. It writes nothing.
- **Fuzzy matching**: party match by GSTIN (exact) then name; SKU top 3 with percentages; confirmed vendor aliases match at 100%.
- **Search engine**: typo tolerance, prefix matching, `inv:`, `gst:`, `amt:`, `from:`, `to:`, `cat:` filters, category tabs and highlighting. Plain ES modules, so the same file runs in the Worker and the browser.
- **Approval planner**: recomputes the math from the final draft, requires an admin override with a reason for any math failure, blocks duplicates, and returns the full set of writes. It writes nothing itself.
- **Security rules** (`firebase/idp-search.rules`): see the notes in the file.

Not built yet (next steps, in order):
1. **Cmd/Ctrl+K palette and split-screen review screen** in `index.html`. The search engine and approval planner are ready for them.
2. **Wiring**: the browser runs the approval as one Firestore transaction using the planner's operations.
3. **24-month history index in D1**, with an archive step for older files.
4. **PDF pages**: the Worker takes JPG, PNG and WebP. The browser turns PDF pages into PNG before upload.

## Not verified here
- The rules are not compiled in the Firebase emulator.
- The Workers AI model's input format must be checked against the current catalogue before deploying (see `VISION_MODEL` and `runVision` in `src/extract.mjs`).
- The approval writes use the existing `stock` and `purchases` collections. Check their rules (see the notes in `firebase/idp-search.rules`).

## Deploy (Cloudflare, no storage bucket needed)
1. Enable Workers AI on the account (free daily allowance).
2. In `workers/idp`, deploy with `npx wrangler deploy` (or import the repository in the dashboard, root directory `workers/idp`).
3. Set `ALLOWED_ORIGINS` in `wrangler.toml` to each customer's Pages address, separated by commas.
4. Merge `firebase/idp-search.rules` into `firebase/firestore.rules` and test with `firebase emulators:start` before publishing.

Photos are sent directly to the Worker and are not stored in Cloudflare. R2 storage is optional and not configured; add it later if you want central copies.

No secret is stored: the Worker checks sign-ins with Google's public keys, and checks membership by asking Firestore with the user's own token, so the security rules decide.

## Adding a new organisation's address (owner, from the app)
1. Sign in to StockBill as the platform owner, and open the **Organisations** tab.
2. Find **Document reading: allowed app addresses**.
3. Add the new address on its own line, for example `https://new-shop.pages.dev`. Use https:// and no slash at the end.
4. Tap **Save addresses**. The reading service accepts the new address within five minutes. No redeploy is needed.

The list in `wrangler.toml` is only a backup for when the database can't be reached.


## Checking the reader after each deployment (one step)
Run from the repository folder, replacing the two addresses:
`sh scripts/check-reader.sh https://stockflow.<your-name>.workers.dev https://shreesolar.pages.dev`
It reports three things: whether the reader is running, whether it reads the allowed-address list from the database, and whether the shop's address is allowed. Each line says PASS or FAIL, with the fix.
