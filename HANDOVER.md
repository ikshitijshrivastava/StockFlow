> **Build 60-Gold Note:** See `BUILD60-RELEASE-REPORT.md` and `BACKUP-RECOVERY-GUIDE.md` for current architecture (29 collections + 6 settings, tablet-operable Drive restore, and manual UTR operations).

# StockBill – Handover (state: multi-organisation + module switches)

## Stack
Single `index.html` (vanilla JS, no build). Firebase Spark (Auth + Firestore, compat SDK 10.12.2), SheetJS 0.18.5 from cdnjs. Firebase project `stockflow-d27fe`. Host on GitHub Pages. All logic is client-side (no Cloud Functions). Rules file: `firestore.rules` (publish in Firebase console).

**Do not publish the old single-company rules file.** It has no `orgs/`, `platform/` or `userOrg/` rules, so the app would be locked out, and it does not enforce modules.

## Commercial model
StockBill is sold per organisation (a separate business customer). The vendor (platform owner) creates each organisation, chooses which modules it has bought (pay as you buy), and sets an optional expiry date. Turning a module off blocks it in the rules, not just in the UI. Module changes are made manually by the vendor. There is no payment integration yet.

## Two levels of user
1. **Platform owner (vendor).** Has a doc in `platform/{uid}`. Creates and suspends organisations, toggles modules, sets expiry, and can open any organisation ("Open" / "← Platform"). Can read and write everything.
2. **Organisation users.** Linked through `userOrg/{uid}` to one org. Roles: `admin`, `manager` (warehouse manager), `keeper` (warehouse keeper), `billdesk` (bill desk). Org admins manage their own users and roles.

## Data layout
Everything for one customer lives under `orgs/{oid}`.
- `orgs/{oid}` {name, active, modules:{warehouse,inventory,sales,billing,purchase,reports}, validUntil (ms, 0 = none), createdAt}
- `orgs/{oid}/users/{uid}` {name,email,role}
- `orgs/{oid}/items/{CODE}` {code,name,unit,hsn,gst,rate}
- `orgs/{oid}/warehouses/{auto}` {name,location,incharge}
- `orgs/{oid}/stock/{auto}` ledger {wh,item,type:in|out|return|damage,qty,ref,by,at,challan?}. Available = in + return - out - damage
- `orgs/{oid}/products/{CODE}` {code,name,unit,lines:[{item,qty}],by,at}
- `orgs/{oid}/challans/{auto}` {no,wh,whName,date,party,addr,gstin,phone,vehicle,note,status:dispatched|verified|cancelled,createdBy,createdUid,verifiedBy,verifiedAt,at, lines:[{kind,ref,code,name,unit,out,billed,returned,comp?}], log:[{t,by,at}]}
- `orgs/{oid}/counters/main` {challan:n}
- `orgs/{oid}/settings/company` {name,phone,gstin,addr}
- Top level: `platform/{uid}`, `meta/platform` (marker, claimed once), `userOrg/{uid}` {orgId}
- Legacy top-level collections (`items`, `challans`, `users`, etc.) are kept only as the source for the one-time migration. See TODO.

## Module catalogue (`MODS` in index.html)
| key | label | needs | status |
|---|---|---|---|
| warehouse | Warehouse | none | built |
| inventory | Inventory | warehouse | built |
| sales | Sales (challans) | inventory | built |
| billing | Billing | sales | built (GST bills, payments, cancel) |
| purchase | Purchase | inventory | built (orders, goods receipts into warehouses) |
| reports | Reports & dashboards | none | built (managers and admins; CSV download) |

Turning a module on also turns on what it needs (`fullMods`). Turning one off also turns off everything that depends on it (`depsOf`). The UI does this when the vendor clicks a switch. Rules check `modules.<key>` on every read and write, so the database enforces it too.

## Key behaviour
- Organisation suspended (`active:false`) or past `validUntil`: users are shown a message at login, and rules deny all data access.
- Product lines snapshot their composition (`comp`) at challan creation; stock moves explode into items with `comps(line,qty)`.
- Create challan: Firestore transaction = counter + challan doc + one `out` stock row per component. Number format `CH-0001`.
- Return: `return` stock rows into the challan's warehouse. Billed + returned <= out (`pend()`).
- Cancel (manager/admin): only if nothing billed or returned; posts `return` rows.
- Verify: manager/admin. A manager cannot verify a challan they created (client-side only; admin exempt).
- Remove access: admin deletes `orgs/{oid}/users/{uid}` and `userOrg/{uid}` together.
- Print: `window.print()`; `@media print` hides header, nav and `.noprint`.
- `billed` is entered manually for now. Billing (next phase) should set it automatically.

## Rules: what they enforce (`firestore.rules`)
- Platform owner: full access everywhere (catch-all).
- Inventory data (items, products, stock): needs `inventory` on, and an active member for reads. Writes by admin/manager (items, products), admin/manager/keeper (stock create), admin only (stock update/delete).
- Warehouses: needs `warehouse` on.
- Challans: needs `sales` on. Admin/manager can change anything. Keeper and billdesk can change only `lines` and `log`. Delete by admin only.
- Counters: needs `sales` or `billing` on.
- Users and company settings: admin writes.
- `userOrg`: an org admin can invite into their own org only (create), and can remove access (delete). An existing user cannot be moved to another org.

## Known limits / TODO
- **Rules are a draft.** Test in the Firebase Emulator (or the rules playground) before publishing. Check the boot flow, a suspended org, a disabled module, keeper/billdesk line-only edits and the manager self-verify case.
- Rules cannot enforce "no self-verify" or field-level line edits. Only the client does this.
- Stock availability is checked client-side (ledger docs, no server enforcement). Two simultaneous dispatches could oversell.
- Challans load the latest 300 only. `stock` loads the whole collection per org. Add per-warehouse summary docs if it grows.
- Billdesk writes to challan lines are gated on `sales`; bill writes require `billing`.
- Module changes take effect at the next page load for users already logged in (the UI reloads data on change; rules apply immediately).
- Audit log: the vendor (platform owner) can technically delete audit entries, because the platform owner's rule covers everything. Entries are tamper-evident only for org users. A server-side log needs Cloud Functions (not on the Spark plan).
- Legacy top-level collections still exist from the old version. After the migration is confirmed for all customers, delete them and remove the legacy rules block.
- Migration (`migrate()`) copies `counters/main` and `settings/company` into the org. Confirm the counter continues from the old number after import.
- Not yet done: supplier bills and payables, GST input credit, charts, payment gateway, server-side approval checks (needs Cloud Functions), payment/subscription automation.
- `enterOrg` (platform owner opening a customer) sets the local role to admin while the platform owner's rights come from `platform/{uid}`. Keep this in mind if rules change.

## NEXT (from owner)
- Build Billing: challan-to-bill, editable item-wise price-ratio split for products, GST/compliance fields, advances, UPI/NEFT details. Then flags/tracking (challan without bill, bill without challan, pending payment).
- Then reports/dashboards, purchases module.
- Test the rules end to end before the first paying customer goes live.

## Audit log (who changed what)
- Collection: `orgs/{oid}/audit/{auto}` {action, entity, ref, detail, by (name), uid, at (ms)}. Detail is capped at 300 characters.
- Written for: item save/delete/upload; warehouse create/delete; stock movements; product save/delete; challan create, return, billed, verify, cancel (written inside the same transaction as the change, so they cannot drift apart); company details; user create, role change, access removal; org create, module/expiry/suspend changes (written to that org's log by the vendor); legacy import.
- Viewer: "Audit log" tab for org admins (newest 300 entries, filter by entity and person). Vendors see it when they open an org.
- Rules: any active member can add an entry, only with their own uid. Admins read. Updates and deletes are denied for members.
- Timestamps come from the device clock (`Date.now()`), not the server. A device with a wrong clock records wrong times.

## Fixes in this round
1. Deleting an item or warehouse with stock or challan history left orphaned ledger rows. Both now refuse the delete with a clear message. An item used in a product also refuses.
2. Recording a return or billed quantity crashed if the challan was not loaded. It now shows "Open a challan first."
3. Audit writes were added to every change so that issues like the above are traceable.

## Test status (be specific about what was and was not tested)
- Passed: JavaScript syntax check of the whole app; 12 logic tests run against the real functions extracted from the file (module dependencies and cascades, kit explosion, pending quantities, stock availability, audit record shape and size limit).
- Not tested here: the browser UI, Firestore rules in the emulator, and live writes. Those need a manual pass before go-live. Suggested checklist: create org; toggle each module and confirm the tab appears or disappears; create challan, return, bill, verify, cancel as keeper, manager and admin; confirm keeper cannot verify; suspend an org and confirm login is blocked; confirm audit entries appear for each step.
- Rules: the `audit` block has not been run through the emulator.

## Known limits (still open)
- Creating a customer: if the sign-up succeeds but the Firestore batch fails, the email is taken and the admin cannot retry with it. Fix by deleting the orphaned account in the Firebase console, or by moving account creation to a Cloud Function.
- Migration (`migrate()`) can re-point `userOrg` for a legacy user who already belongs to another org. Re-run only with the right organisation selected, or add a check before writing.

## Billing (built this round)
- Catalogue: Billing now requires Sales (and so Inventory and Warehouse). Turning Sales off turns Billing off.
- Create a bill from a pending challan: quantities default to the pending amount. Items take the item rate, which can be overridden. Products take a product amount, split across components by their standard rates. A component can be typed to fix its amount, and the rest is re-split so the total holds.
- GST: per item rate. Intra-state (same GSTIN state code) shows CGST and SGST, with any odd paisa on SGST. Inter-state shows IGST. The checkbox can be changed by hand.
- Totals: taxable, tax, round off to a whole rupee, total. Numbers are paise-exact.
- Numbering: `INV-0001` from the `counters/bill` transactional counter.
- Billing a challan updates `billed` on its lines and writes a log entry on the challan, in the same transaction. The manual "Record billed" button is hidden when Billing is on.
- Payments: record UPI, NEFT/RTGS, cash, cheque or other with a reference (UPI txn id, UTR or cheque number). A payment can be entered at billing time (advance or first payment). Payments cannot exceed the balance. A payment can be reversed (admin/manager). Status: unpaid, part paid, paid, cancelled.
- Cancel: admin/manager only, and only when there are no payments on the bill. Billed quantities go back to the challan. Bills are never deleted.
- Company details now include UPI ID, bank name, account number and IFSC, shown on the invoice.
- Rules: `orgs/{oid}/bills`. Bill desk can create bills and record payments, but cannot cancel a bill or change its lines (enforced by a field-level rule). Admin and manager can change anything. The billing counter now allows the bill desk. Before this fix, bill desk could not create the first bill.

### Billing limits (not built)
- One challan per bill. Combining several challans into one invoice is the next step.
- No e-invoice (IRN) or e-way bill. Required above the turnover thresholds set by GST law.
- No amount-in-words, place of supply, reverse-charge or credit-note documents. Cancellation is the only way to correct a bill.
- Payments apply to one bill; there is no allocation of one payment across several bills, and no advance held against the party.
- GST rate comes from the item. Changing an item's GST rate does not change bills already issued (this is intentional).

## Testing
Run `sh tests/run.sh` from the folder containing `index.html`. It checks the script syntax and runs 38 tests: 13 for modules, audit and stock, and 25 for billing. The billing tests include 1000 random split cases and a check that deliberately planted bugs are caught.
What is not tested: the browser UI, the rules in the emulator, and live Firestore writes. Use the manual checklist in this handover before go-live.

## Exceptions (approval popup)
Some rules can be overridden with an exception. The user who makes the change approves it on the popup: they type a reason and tick "I approve this exception as <name>". No second person is needed. The record stores the reason, the approver (the same user), their role and the time, and it is written to the audit log. The Reports tab lists every exception, newest first, so an admin can review them.

Where exceptions apply:
- Warehousing: stock out or damage beyond what is available in the warehouse.
- Dispatch: a challan that takes more stock than is available (the approval covers the short items).
- Billing: billing more than is pending on a challan, billing a cancelled challan, or a direct bill with no challan.
- Purchase: receiving more goods than the order asked for.
- Deleting an item or warehouse that still has history. The records stay and show the code.

Rules: an exception is accepted only when the approver named on it is the user making the write, and that user is a live member of the organisation with permission for that action.

Control note: this removes the segregation check (a second person confirming). Anyone who can post the change can approve it. The protection that remains is the reason on every exception, the audit log, and the Reports list. Review the Exceptions list regularly.

## Purchase
- Order: supplier name, GSTIN, phone, address, receiving warehouse, date, and item lines with quantity and rate. Numbered PO-0001 onwards from a transactional counter.
- Receive: enter quantities per line. Each receipt writes stock "in" rows to the receiving warehouse, with the PO number as the reference. Quantity above what is still due needs an exception.
- Status: open, part received, received, cancelled. An order with any receipt cannot be cancelled.
- Rules: keeper, manager and admin can create and receive. Orders are never deleted.

## Reports (managers and admins only)
Period filter (defaults to the current month). Sections, shown only if the module is on:
- Sales in period: bill count, taxable, tax, total, paid, balance (cancelled bills excluded).
- Receivables: who still owes, largest first.
- Stock value by warehouse and item. Negative stock is shown as negative value.
- Challans with quantity still to bill.
- Purchases in period: ordered and received value.
- Exceptions: every approval, newest first.
Each section has a Download CSV button. Values are CSV-safe: quotes and commas are escaped, and text starting with = + - @ is neutralised so it cannot run as a spreadsheet formula.

## Installable app (PWA)
- manifest.webmanifest, sw.js, icon-192.png and icon-512.png are published alongside index.html. Serve the folder over https (GitHub Pages is fine).
- The service worker caches the app shell. Same-origin requests are network-first, with the cache as the offline fallback. Firebase and Google traffic is never cached.
- Writes still need a connection. Transactions (challans, bills, receipts) cannot be queued offline. Offline use is for opening the app and viewing the last loaded data.
- Icons are plain placeholders. Replace them with the brand artwork before publishing.
- Bump the CACHE name in sw.js (currently stockbill-v5) each time the app changes, so phones pick up the new version.
- CSV download on some iPhone standalone installs may open a preview instead of saving. Use the browser version for exports if that happens.

## Testing (what was actually run)
`sh tests/run.sh` from the folder with index.html runs:
- Script syntax check.
- Static checks on the page: every inline handler calls a function that exists, every form field the code reads exists in the page, no duplicate top-level declarations.
- 13 logic tests: modules and their dependencies, stock, audit records.
- 25 billing tests: GST, paise-exact splits (1000 random cases), totals, payments.
- 26 exception, purchase, report and CSV tests.
- 21 invoice-reading and draft tests: header and column detection, dates, number formats, item matching (including a case that must not match), the problem checks before approval, and the draft keys.
That is 85 checks in all, plus the static checks, and all pass.
Mutation check: deliberately planted bugs (self-approval, keeper approving, missed over-receipt, unquoted CSV commas, removed formula guard, plus three billing bugs) are each caught by at least one test.
Scan for undefined function calls across the whole script found none.

NOT tested in this environment: the browser UI itself (no browser or Firebase emulator was available), the rules in the emulator, live writes, the approval popup with a real second account, and the PWA install on a device. Work through the checklist below before go-live:
1. Create an org and a manager, a keeper and a bill-desk user.
2. Keeper: dispatch more than available. Popup appears; a keeper's password is refused; the manager's password works; the challan shows the exception; the Reports tab lists it.
3. Manager trying to approve their own exception: refused.
4. Bill desk: bill beyond a challan (exception popup) and a direct bill (exception popup). Confirm both are saved with the exception and the audit entry.
5. Purchase: order, receive in full, receive over the order (exception), cancel an order with no receipts.
6. Reports: each section totals against a hand count; CSV opens cleanly in a spreadsheet.
7. Install the app on a phone from the https address; load it once online, then turn off data and reopen.

## Changes in this round
1. **Exceptions are approved by the user on the popup.** No admin or second person is needed (see the control note above).
2. **Unsaved entries are kept.** Challans, bills, purchase orders, purchase entries, products, items, warehouses, stock movements, users and company details keep what was typed when you move to another screen. Each screen's draft clears after a successful save, or when you press Discard. Drafts are stored in the browser (localStorage), keyed by organisation and user. They stay on that device and in that browser: they do not sync to other devices, and clearing browser data removes them.
3. **Purchase entry without a purchase order.** "Enter purchase invoice (no PO)" reads an Excel or CSV invoice: supplier, GSTIN, invoice number and date, the lines, and the printed total. Items are matched by code, then by name, then by word overlap (60% needed). Anything unmatched is highlighted for the user to choose. The entry is shown for review: supplier and warehouse are required, every line needs an item and a quantity, and a mismatch between lines and the printed total is shown as a warning. "Approve and save entry" creates the purchase (numbered PUR-0001 onwards), receives the goods into the warehouse, and writes the audit entry.
4. **Company logo.** Under Company & plan, upload a PNG or JPG (resized to 256 px, stored with the company details). The logo and company name appear in the header and on printed challans, bills and purchase documents. The rules cap the logo at about 300 KB.

### Purchase invoice limits
- Reads Excel (.xlsx, .xls) and CSV only. PDFs and photos need text extraction or OCR, which this app does not include. Export the invoice to Excel, or type the lines in.
- Layout detection is heuristic. Always check the suggested lines before approving.
- A direct entry is written in one batch. Very long invoices (several hundred lines) should be split.

## Icons
The PWA icons are `icon-192.png` and `icon-512.png` (there is no `icon.png`). They must sit in the same folder as `index.html`. To brand the installed app, replace these two files with your artwork, keeping the same names and sizes. The company logo in the app is separate and is uploaded under Company & plan.

## Round 8: billing discounts, offers, e-way file, look, payables

### Direct bill now takes products
The direct bill picker lists items and products (kits). A product is priced from its items at standard rates; the amount can be typed to override, and any component can be fixed (the rest re-splits). This was the cause of "direct bill does not show option to bill product".

### Discounts and offers
- **Line discount:** Disc % on any line (challan or direct). A typed Disc % overrides any offer on that line.
- **Bill-level discount:** % of the bill or a rupee amount off the bill. It is spread over the lines in proportion to their value, and GST is charged on the discounted amounts.
- **Offers (Billing → Offers):** a discount on one item or product for a period. Type % of the line, or rupees off each unit (never more than the line). Leave the end date blank for no end. Offers can be switched off or deleted; bills already made keep their discount. The best active offer for a line applies automatically inside its dates.
- The printed bill shows Gross, Discount, Taxable, Tax and Total, and names the offer on each line.
- Rounding fix: a bill-level discount could previously push one line a paisa above its own value, producing a negative taxable amount. The split now works in whole paise. A deterministic regression test covers the exact case.

### E-way bill file
- Bill → "E-way bill" card: transport mode, vehicle number, distance, transporter name and ID, transport document number, and the ship-to state code if the party is unregistered. Save, then **Download e-way JSON** for one bill.
- Bills → **Download e-way file for this period** builds one file for every ready bill in the Reports period. Bills that are not ready are listed with their reasons, never dropped silently.
- Needed on each bill: ship-to pincode (bill draft), company GSTIN and pincode (Company & plan), HSN on every line. Above ₹50,000 a vehicle number or transporter ID and a distance are also required.
- The file follows the portal's bulk-upload layout (one object per bill). **Check it before going live:** download the bulk template from the GST e-way bill portal and compare field names. The version string in the file (`EWB_VERSION` in the code, currently `1.0.0419`) must match that template. The portal may reject a file whose version it does not expect.
- The file does not replace the portal: upload it on the portal (bulk generation), and check the e-way bill numbers it returns.
- The ₹50,000 rule is the national threshold. Some states apply different rules, so confirm yours.

### Colour palettes
Company & plan → Colour palette: forest green, ocean blue, plum, terracotta or slate. It recolours the header, buttons, tabs and tables for everyone in that organisation. Receivables are always green and payables always orange, so they stay easy to tell apart whatever palette is chosen.

### Page name
- A web page name is set when an organisation is created, and can be changed later on the vendor console (Organisations → Web page name). It sets the browser tab title and the name the app shows when saved to the home screen.
- **The repository name in the web address cannot be removed by the app.** GitHub Pages puts the repository name in the path (`username.github.io/repository-name/`). To remove it, use a custom domain (for example `app.yourcompany.com`), or name the repository `username.github.io`. Both are set up in the repository's Pages settings and the domain provider.
- An installed app keeps the name it was installed with. The manifest name is fixed in `manifest.webmanifest`; per-organisation installed names would need a separate build per organisation.

### Receivables and payables
- Reports shows a receivable tile (green), a payable tile (orange) and a net figure, then one table per side: customers who owe you, and suppliers you owe. Each has its own CSV download.
- Payables come from purchases: value received plus GST, less supplier payments. Cancelled orders owe nothing.
- Record payments to suppliers on each purchase (Payable card). A payment cannot exceed the balance.

### Exception popup (the "not working" report)
I could not reproduce this here, since no browser is available. The most likely cause is the popup's full-screen positioning: it used a CSS property that older browsers do not support, so the popup could render below the page. The popup now sets its position inline, closes with Escape, submits with Enter, and shows a message if the reason or the tick box is missing.
If it still does not appear, please send: the browser and device, what happens when you press the action (does anything appear, or does the screen stay the same?), and the message in the browser's developer console (on Android Chrome, connect the phone to a computer and open chrome://inspect; on iPhone Safari, use the Develop menu on a Mac).

## Test status (round 8)
`sh tests/run.sh` runs 115 checks across five logic suites, plus the static checks on the page:
- 13 logic (modules, audit, stock)
- 25 billing (GST, splits, totals, payments)
- 26 exception, purchase, report and CSV
- 21 invoice reading and drafts
- 30 discounts, offers, direct products, e-way file, payables and palettes (includes a 500-case randomized check and a deterministic regression test)

Planted bugs (threshold off by one, IGST charged as CGST+SGST, manual discount ignored, offer doubled, cancelled orders still payable, and the old float rounding) are each caught.

NOT tested in this environment: the screens in a browser, the rules in the Firebase emulator, the e-way file against the live portal, the offers and palettes on a device, and the popup. Work through the checklist before go-live:
1. Direct bill: add a product, a discount, an offer, a bill-level discount. Confirm the totals and the exception popup.
2. Offers: create one with dates, check it applies inside the dates and not outside.
3. E-way: fill in a bill above ₹50,000 with and without transport details. Download, then upload the file to the portal's bulk template and compare.
4. Palette: change it, reload, confirm it applies everywhere, and that receivables stay green and payables orange.
5. Web page name: set it for an organisation, open the app, check the browser tab title.
6. Supplier payment: record one, check the balance and the Reports payables.


## Round 9: tick-box exceptions, full palettes, exception colours, e-way pending

### Exceptions: tick box, no popup
The popup is gone. Every exception is now a tick box on the screen where the action is taken:
- Stock, challans, bills, items and warehouses show an **Exception** panel at the top with a reason box and a tick box ("I approve this exception as <name>"). Purchase receipts show the same panel on the receive card.
- The action goes ahead only if the panel is ticked and a reason is given. If it is needed but missing, the panel shows the reason and nothing is saved. Nothing is lost: the typed quantities stay on the screen.
- The panel is only used when the action actually goes beyond stock, pending quantity or the rules. Ticking it for an ordinary action records nothing extra.
- The approver is always the user who ticks the box (as before, no second person).

### Full colour palettes, chosen from previews
Company & plan shows eight complete themes as tiles (forest, ocean, plum, terracotta, slate, sand, mint and a dark midnight). Each tile shows the header, a card, receivable and payable colours, and OK/Error tags. Tapping one previews it on the whole app; Save makes it stick for the organisation.
Each palette sets every colour: header, background, cards, text, borders, buttons, messages and badges, plus receivable and payable. Light tints for messages and badges also come from the palette, so the dark palette does not get pale boxes.
Every palette is checked for readable text (WCAG 4.5:1 on its backgrounds) and for receivables and payables being clearly different colours. These checks are in the test suite.

### Exceptions highlighted in colour
Rows that carry an exception are coloured by kind, with a key shown on each working screen:
- Amber: short stock (stock out beyond availability, dispatch with short stock)
- Blue: received over the order
- Violet: bill beyond the challan
- Pink: direct bill (no challan)
- Red: deleted with history
- Grey: anything else
Highlighted places: stock ledger rows (the reason is shown on hover), item rows and product rows (take the colour of their latest exception), challan rows and bill rows.

### E-way bill: pending invoices shown separately
Bills tab: a card at the top, **E-way bills pending**, lists every bill above ₹50,000 with no e-way bill number yet, with what is still missing (for example vehicle details or HSN). Recording the portal's 12-digit e-way bill number (E-way card on the bill, with its date) moves the bill out of the pending list. Cancelled bills are never pending. The pending list is oldest first.
The main bills table below is unchanged, so every bill is still there.

## Test status (round 9)
`sh tests/run.sh` runs 131 logic checks across six suites, plus the page checks:
- 13 logic (modules, audit, stock)
- 25 billing (GST, splits, totals, payments)
- 26 exception, purchase, report and CSV
- 21 invoice reading and drafts
- 30 discounts, offers, direct products, e-way file, payables and palettes
- 16 exception colours, pending e-way bills and palette readability

Planted bugs (a stock shortage losing its colour, the pending threshold off by one, a palette with identical receivable and payable colours) are each caught.
NOT tested in this environment: the tick box and highlighting on a screen, the palette tiles on a device, and the pending list with real bills. Check these by hand before go-live.


## Round 10: review, organisation web addresses, owner-only access report

### Review of the complete build (what was checked, what was fixed)
- **Fixed:** the platform (organisations) screens relied on the user having no organisation. The owner-only rule is now explicit: only the platform owner gets the Organisations and Access report tabs.
- **Fixed:** organisations had no web address field, so nothing recorded which address belonged to which customer. Each organisation now has a web address (for example `sri-solar.pages.dev`), set when it is created and editable on its card. Changing it is recorded in the audit log.
- **Added:** each member's last sign-in is recorded on their own record. The rules allow a member to change only that one field.
- **Checked and passing:** the full test suite (now 143 checks), the handler and form-field checks on every screen, and a planted-bug check on the new owner-only and report logic.
- **Still open (known, not fixed):**
  - The owner can still delete audit entries, because the owner's rule covers everything. Real tamper-proofing needs Cloud Functions, which the free Spark plan doesn't include.
  - A failed audit write is logged to the browser console only, so an access event could be lost without anyone noticing.
  - If creating an organisation fails partway, the admin's sign-in account can be left behind. Delete it in Firebase Authentication, then create the organisation again.
  - Migrating old data can re-point a user who already belongs to another organisation.
  - The rules have not been run in the Firebase emulator in this environment.

### Creating a customer (organisation) and handing over
1. **Platform console → New organisation.** Enter the organisation name, web page name, web address (letters, digits and hyphens), admin name, email and a temporary password, and the modules purchased.
2. **Publish the customer's copy.** On a laptop, from the project folder, run:
   `sh scripts/new-customer.sh "Sri Solar Traders" sri-solar`
   The first time, run `npx wrangler login` once. The script builds the customer's copy with their name and publishes it to `sri-solar.pages.dev`. Run it again after each update to the code, once per customer.
3. **Firebase → Authentication → Settings → Authorized domains.** Add `sri-solar.pages.dev`. Without this, sign-in fails.
4. **Hand over.** Give the admin the web address and their temporary password, and ask them to change the password after first sign-in. On the tablet they open the address in Chrome and choose **⋮ → Install app**.

### Access report (platform owner only)
Platform console → **Access report**. Two tables:
- **Per organisation:** web address, active or suspended, modules on, members, admins, last sign-in, access changes and exceptions in the last 30 days.
- **Access events:** every user added, role change, access removed, and organisation change (modules, suspension, expiry, web address), across all organisations or one chosen organisation, newest first.

Two CSV downloads are available. The report is not visible to organisation users, and the rules allow the owner to read every organisation's audit log.
Note: a report loaded earlier stays on screen until you press Refresh. "Last sign-in" updates only when a member signs in, not on every action.

### Test status (round 10)
`sh tests/run.sh` runs 143 checks across seven suites, plus the page checks. The new suite (12 checks) covers the web-address rules, the owner-only check, which events count as access events, the per-organisation counts and sort order, and spreadsheet-safe CSV. Planted bugs in the owner check and the counts are each caught.
NOT tested here: the screens in a browser, the rules in the emulator, live deployment with `wrangler`, and the owner report with real data. Check these before handing over.


## Round 11: item upload format and item names

### The upload file
Row 1 (fixed headers, in any order): **code, name1, name2, name3, name4, unit, HSN, GST%, Rate excluding GST**.
Row 2: the organisation's own captions for name1 to name4 (for example Brand, Product, Variant, Size). These are accepted as final and become the captions used across the app. A blank caption keeps the current one.
Row 3 onward: items. Rows with an existing code update that item.

- A blank text cell (name parts, unit, HSN) is saved as "-".
- A blank rate or GST is saved as 0, with a note in the upload result.
- A rate or GST that is not a number skips that row, with a note.
- A row with no code is skipped, with a note.
- A missing fixed header stops the upload and names the header.

Use the template (`items_template.csv` or the **Download Excel template** button). The template has the captions from the app's current settings.

### Where the change applies
- **Item screen:** one input per caption, plus unit, HSN, GST% and Rate excluding GST. A blank name part is saved as "-". Editing an older item shows its existing name in the first caption.
- **Item name captions:** a new card on the Items screen. Admins and managers can change them. The rules allow managers to do this (`settings/itemLabels`), which the general settings rule does not.
- **Item name everywhere else:** the name shown on stock, challans, bills, purchases, e-way bills and reports is built from the non-blank name parts, joined with spaces. "-" parts are left out. Existing items keep their name.
- **E-way bills:** an item with HSN "-" is reported as missing its HSN code, and the bill is not ready for the e-way file until the HSN is entered.
- **Audit log:** uploads and caption changes are recorded.

### Not changed
- The purchase invoice reader (Purchase → Enter purchase invoice) still reads any invoice file layout. It matches invoice lines to items by code, then by the display name.
- The fixed column names of the upload file are not translated. They are the same in every language and every organisation.

### Test status (round 11)
`sh tests/run.sh` runs 158 checks across eight suites, plus the page checks. The new suite (15 checks) covers the header rules, the row-2 captions, blank cells becoming "-", the display name, numbers with commas and rupee signs, bad rows, and item codes.
NOT tested here: the upload from a real Excel file in a browser, the caption screen, and the rules in the emulator. Test with the template before going live.


## Round 13: fuzzy voucher search

### What it does
A **Find a voucher** box sits at the top of every screen. Type any part of a voucher and results appear as you type, best match first. Enter opens the top result. Clicking a result opens that voucher (challan, bill or purchase).

It finds vouchers by:
- **Voucher number** (challan, bill, purchase), including a number typed loosely: "inv 0012" finds INV-0012.
- **Party name** and **GSTIN**.
- **Supplier invoice number** and the uploaded invoice file name (purchases).
- **Challan references** on bills.
- **Item names** on the lines, so "sunrise panel" finds every voucher that has that item.

### How the matching works (plain terms)
- Upper and lower case, accents and punctuation are ignored.
- Typos are allowed in words of four letters or more: "shre solr" finds "Shree Solar". Words of three letters or fewer must be typed exactly, so short codes do not match by accident.
- Partial words count: "sol" finds "Solar".
- Word order does not matter: "panel solar" finds "Solar panel".
- Each voucher gets a match percentage. Only matches of 50% or more are shown, up to 12 at a time. Exact voucher numbers rank first.

### Limits to know
- The search runs on the vouchers already loaded on the screen (the latest 300 of each kind, as set in the app). Older vouchers are found by opening the list and using the browser's own search, until the list is paged.
- It is a search aid, not a filter: it finds the closest vouchers and does not replace the list screens.
- Match percentages are a guide. Check the voucher before acting on it.

### Test status (round 13)
`sh tests/run.sh` runs 181 checks across nine suites, plus the page checks. The new suite (23 checks) covers exact and typo matches, partial words, word order, short-word rules, ranking, the result limit, and a 5,000-voucher speed check. Planted bugs in the typo rule, the minimum score, the ranking, and the phrase match are each caught.
NOT tested here: the search box in a browser, and the results on real vouchers. Check these before go-live.

### Paused work
The item format extension to Name 8, the bulk opening-stock and product uploads, the wrapped and frozen item grid, and the scheduled backups are **not** in this release. They were started and are not applied. Ask to resume them as the next round.


## Round 14: items to Name 8, bulk setup, backups and recovery

### Items: up to eight names
- Upload columns (row 1, any order): **code, name1 … name8, unit, HSN, GST%, Rate excluding GST**. Name 2 to Name 8 are optional, so older files still work.
- Row 2: captions for each name, saved as final. Blank keeps the current caption.
- A blank text cell is saved as "-" and a blank rate or GST as 0.
- The display name joins the filled parts and leaves out "-".

### Items screen
- Text wraps inside cells, so long names are readable.
- A scroller sits above the table, so you can move sideways without scrolling the page.
- **Code** and **Name 1** stay on the left while you scroll.
- The item form has one input per name, plus unit, HSN, GST and rate.

### Setup tab (admins and managers)
- **Opening stock:** one line per warehouse and item (warehouse, item code, quantity). The warehouse can be typed by name or code. Unknown warehouses or items are skipped and listed, not guessed. Lines are added as opening stock.
- **Products (kits):** one row per item (product code, product name, item code, quantity per product). Rows with the same product code form one product.
- Templates download from the same tab. Every upload is recorded in the audit log.

### Backups (admin)
- **On demand, in the app:** Setup → Backup → "Download full backup now" or "Download changes since last backup". The file downloads to the device. Keep it in a Google Drive folder you control.
- **Incremental** holds only what changed since the last backup **taken on this device**. On a new device, the app makes a full backup instead.
- **Failure alerts:** if a backup fails, a red banner appears for the admin. If no backup has been taken for seven days, an amber banner appears.

### Scheduled backups (free, GitHub Actions)
`scripts/backup.js` runs every day at 02:00 India time (see `.github/workflows/backup.yml`).
- Full backup on Sundays and on the first run; incremental on other days. Run it by hand from the GitHub app with **Run workflow**, and choose auto, full or incremental.
- It writes to a **Google Drive folder you choose for each organisation** (the `BACKUP_FOLDERS` setting). Google Drive is the supported drive; other drives need their own upload code.
- If a backup fails, the status is shown in the app, the run is marked failed (GitHub emails you), and a push notification is sent through the free **ntfy** app if `NTFY_TOPIC` is set.

**One-time setup:**
1. In Firebase: Project settings → Service accounts → Generate new private key. Save the JSON. This becomes the `FIREBASE_SERVICE_ACCOUNT` secret.
2. In Google Cloud (free): create a service account, turn on the Google Drive API, and create the private key JSON. This becomes `GDRIVE_SERVICE_ACCOUNT`.
3. In Google Drive: create one folder per organisation, and share each folder with the Google service account's email address (Editor). Copy each folder's ID from its link.
4. In GitHub → Settings → Secrets and variables → Actions, add: `FIREBASE_SERVICE_ACCOUNT`, `GDRIVE_SERVICE_ACCOUNT`, `BACKUP_FOLDERS` (for example `{"ORGID":"folder-id"}`), `ORG_IDS` (comma-separated organisation IDs), and optionally `NTFY_TOPIC`.
5. Run the workflow once by hand and check the folder.

**Important:** the StockFlow repository is **public**. Never commit a service account file or a backup to it. Secrets stay hidden, but **make the repository private** (free on GitHub) before using scheduled backups.

### Recovery: restoring lost data (owner)
Recovery is by script, so nothing can be overwritten by accident.
1. Get the files: the **latest full backup** (`…-full-….json`) and **every incremental taken after it**, in order, from the Drive folder.
2. On a laptop with Node.js 22, install the tools: `npm install --no-save firebase-admin`.
3. Dry run first (writes nothing):
   `node scripts/restore.js --org ORGID --full full.json --inc inc1.json --inc inc2.json`
   Check the counts it prints.
4. Restore into an **empty** organisation (create it on the platform console first), with the Firebase service account in `FIREBASE_SERVICE_ACCOUNT`:
   `node scripts/restore.js --org ORGID --full full.json --inc inc1.json --apply`
   If the organisation already has items, the script stops. Add `--allow-existing` only if you intend to overwrite matching records.
5. Restored staff accounts must still exist in Firebase Authentication. Re-create any that were deleted, then ask staff to sign in again.
6. Check the organisation in the app: items, stock, bills and challans.

Backup files contain business data. Store them only in folders you control.

### What did not change
- No rules change in this round. Backup status and setup uploads use permissions that already exist.

### Test status (round 14)
`sh tests/run.sh` runs the full set of suites, plus the page checks. The new suite (22 checks) covers eight names, optional columns, the stock and product files, the backup core, incremental history, and restore. A random-history check rebuilds the data exactly from a full backup plus incrementals (300 histories). The page and the scheduled backup share one copy of the backup core, and a test fails if they drift apart.
NOT tested here: the browser screens, the Google Drive upload, the GitHub workflow, the ntfy notification, and a real restore. Test a restore into a throwaway organisation before you rely on it.


## Round 15: backups to any local or external drive

### From the app (admin, Setup → Backup)
- **Download full backup now** / **Download changes since last backup**: the file goes to the device's Downloads folder. This works on every device, including the Lenovo Tab.
- **Save full backup to a drive** / **Save changes to a drive**: lets you choose any folder on a USB, external or network drive. This works in **desktop Chrome or Edge only**. Android browsers cannot choose a drive, so on the tablet use Download, then move the file to your drive with the Files app.
- Cancelling the drive picker is not treated as a failure.
- An incremental backup saved to a drive only updates the change record after the file is written.

### Scheduled backup to a local or external drive
`scripts/backup.js` writes to any folder when `BACKUP_TARGET=local` is set. Use any computer that stays on at night, with the backup drive plugged in.

1. Install Node.js 22 on that computer. In the project folder run: `npm install --no-save firebase-admin`
2. Save the Firebase service account JSON file **outside the project folder**, for example `C:\StockBill-private\firebase.json`. Never store it in the repository or in a backup folder.
3. Set these environment variables (Windows: Settings → System → About → Advanced system settings → Environment variables; Linux/Mac: put them in a small script):
   - `FIREBASE_SERVICE_ACCOUNT` = the full contents of the service account JSON file
   - `BACKUP_TARGET` = `local`
   - `BACKUP_LOCAL_DIR` = the folder on the drive, for example `E:\StockBill` or `/media/usb/StockBill`
   - `ORG_IDS` = the organisation IDs, comma-separated
   - `NTFY_TOPIC` = optional, for a phone notification on failure
4. Run once by hand: `node scripts/backup.js`. Check the folder on the drive.
5. Schedule it daily: Windows **Task Scheduler** (Create Task → Triggers: daily at 02:00 → Actions: run `node scripts/backup.js` in the project folder), or Linux/Mac **cron** (`0 2 * * * cd /path/to/project && node scripts/backup.js`).

Each organisation gets its own folder on the drive (`StockBill\<orgId>\`). Files are named by type and time, for example `stockbill-<orgId>-full-2026-11-28T20-30-05-123Z.json`, which works on Windows, Mac and exFAT/FAT32 drives. A `manifest.json` in each folder records what changed, so incremental backups stay small.

**Safety built in:**
- The drive is checked before any data is read. If it is not plugged in, the run stops, the app shows "The last backup FAILED", and the run is marked failed.
- Each file is written under a temporary name and renamed only when complete, so a drive removed mid-write leaves no half-written backup that looks valid.
- Earlier backups are never overwritten; every run adds a new file.

**Keep at least two copies.** A backup on one drive is not a backup if that drive fails. Copy the folder to a second drive, or to Google Drive, at least once a month.

### Restoring from a local drive
Use the same restore steps as Round 14 (`scripts/restore.js`), pointing `--full` and `--inc` at the files in the organisation's folder on the drive. The script reads files from any location.

### Test status (round 15)
`sh tests/run.sh` runs the full set of suites, plus the page checks. The new suite (8 checks) covers colon-free file names, creating and checking the drive folder, refusing an unplugged drive without creating anything, atomic writes, the manifest, keeping earlier backups, and the save-to-a-drive option in the app. Planted bugs in the atomic write, the file names and the drive check are each caught.
NOT tested here: writing to a real USB or external drive, the save-to-a-drive picker in Chrome or Edge, and the scheduled runs on a computer. Test each once before relying on it.


## Round 16: review of the complete build

### Checks run
- Every name the page uses is declared somewhere (scope analysis of the whole script): clean.
- Every button and form handler points at a function that exists: 122 checked, clean.
- Every Firestore transaction reads before it writes (13 transactions): clean.
- The security rules: braces balanced, every helper defined, 21 match blocks.
- The whole page was drawn in a stubbed browser for admin, keeper and platform owner, on every main screen and every open form and voucher, plus voucher search and open-voucher: no errors.
- All 200+ tests pass from a clean copy, and the planted-bug checks in each round still catch their bugs.

### Fixed in this review
1. **Screen could crash after sign-out.** A late background update could redraw the page with no one signed in and throw an error. The screen now ignores redraws while signed out.
2. **Build script and customer names.** A "$" in a customer name was altered by the name replacement. The build now keeps the name exactly as typed, and refuses names containing characters that would break the page (< > " ' ` \ { }) or names longer than 60 characters.
3. **Product file header.** "quantity per product" was not recognised (fixed in Round 14, re-confirmed here).

### Known limits (not fixed; decisions for you)
- **Audit writes fail silently** if the connection drops at that moment: the change is saved, but its log entry may be missing. A reliable fix needs server-side logging (Cloud Functions, not in the free plan).
- **The owner can delete audit entries**, because the owner's rule covers everything. Same reason as above.
- **A failed organisation creation** can leave an orphaned sign-in account (see Round 10).
- **Incremental backups** are per device (for the in-app backup) and per drive folder (for scheduled backups). Switching devices starts a full backup.
- **Scheduled backups and the Google Drive upload** have not been run against live accounts in this environment.
- **Rules are not run in the Firebase emulator** here; test them before go-live.

### Repository zip
`StockBill-repo.zip` contains the whole repository with the website files at the root. It includes `MANIFEST.sha256`, which lists the checksum of every file. Check the zip with `verify-zip.py`.


## Round 16: fixes from the platform review (see MIGRATION.md)
Read MIGRATION.md first. It lists the steps, in order, for moving to this release without changing any existing data.

**What changed**
- **Removal instead of deletion:** items, warehouses, products and offers are hidden with `active: false` and keep their history. Stock entries, challans and bills were already never deleted; the rules now enforce that for every collection.
- **Reads after expiry:** members can still read and export their data after a subscription ends. Only writes stop.
- **Staff invitations:** staff and new organisation admins receive an email link to set their own password. Passwords are no longer chosen or shown by the admin.
- **Safe retries:** each bill draft has a key. Saving the same bill twice (for example after a lost connection) creates it once.
- **Version check:** the app reads `meta/rules` and shows a banner if the server rules and the app are out of step.
- **No-cache headers:** `_headers` stops Cloudflare caching the app shell, so fixes reach users on the next load.

**Still open (not in this release, in order of priority)**
1. Stock balances in the database and checks inside each transaction (stops overselling when two people dispatch at the same moment). This is the largest change and needs its own careful migration.
2. Stop reloading all stock on every save (keeps the Firebase free plan working as the number of stock lines grows). Depends on item 1.
3. Keep audit entries inside the same transaction as the change they record.
4. Hide purchase costs from keepers and bill-desk staff (needs a separate cost collection).
5. Subscription billing through a webhook, seat and invoice limits, GST invoice numbering by financial year.
6. Two-person approval for exceptions (needs a design decision; see the review).

### Test status (round 16)
`sh tests/run.sh` runs every suite, plus a smoke test that draws every main screen for an admin, a keeper and the platform owner. The new contract checks (13) confirm: no hard deletes anywhere, removed records are kept, staff are invited by email, bills cannot be saved twice, reads do not depend on expiry, and the version check is present.
NOT tested here: the rules in the Firebase emulator, the invitation emails, the removal flow in a browser, and the no-cache headers on Cloudflare. Check these using MIGRATION.md step 5.


## Release 16.1: readable item table and owner-controlled updates (see RELEASE-17.md)
- **Item table:** columns are sized to their content, headers never break letter by letter, long names wrap at spaces, and the table scrolls sideways (with the bar above it). Smaller text and tighter cards on phones and tablets.
- **Updates:** the owner publishes the live build and its options from the platform console (Organisations → App updates). The notice reaches every user. A mandatory notice cannot be dismissed. Users see an Update button only if the owner allows it; the owner always sees it. Saved entries are kept.
- The update settings are stored in the existing `meta/rules` document, so the security rules do not change in this release.
- The service worker is now `stockbill-v14`, and it takes over when the page asks, so the new version loads on reload.

**Test status:** `sh tests/run.sh` passes all suites, including 8 round-17 checks and a screen smoke test that covers the update notice for a keeper and for the owner.
NOT tested here: the table on a real tablet, the notice in a live browser, and the reload behaviour on Android.
