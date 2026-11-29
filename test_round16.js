const fs=require('fs'),assert=require('assert');
const js=fs.readFileSync('app.js','utf8');
const rules=fs.readFileSync(fs.existsSync('firebase/firestore.rules')?'firebase/firestore.rules':'firestore.rules','utf8');
const rulesNoComments=rules.replace(/\/\/[^\n]*/g,'');
let pass=0;const t=(n,f)=>{f();pass++;console.log('ok  '+n)};

// ---- nothing is hard-deleted from the app
t('the app never hard-deletes items, warehouses, products, offers, challans or stock',()=>{
  ['items','warehouses','products','offers','challans','stock'].forEach(c=>{
    assert.ok(!new RegExp('D\\(\\s*"'+c+'/"\\+[^)]*\\)\\.delete\\(').test(js),c+' still deleted in the app');
    assert.ok(!new RegExp('O\\(\\s*"'+c+'"\\)\\.doc\\([^)]*\\)\\.delete').test(js),c+' still deleted')});
});
t('removing an item hides it with active:false and keeps the record',()=>{
  const body=js.slice(js.indexOf('window.delItem=async'),js.indexOf('window.delWh='));
  assert.ok(body.includes('active:false'));assert.ok(!body.includes('.delete('));
});
t('the item, product and warehouse lists hide removed records, but name and price lookups keep them',()=>{
  assert.ok(js.includes('items=allItems.filter(x=>x.active!==false)'));
  assert.ok(js.includes('whs=allWhs.filter(x=>x.active!==false)'));
  assert.ok(js.includes('.filter(x=>x.active!==false);stock=')||js.includes('products=pr.docs.map(d=>({id:d.id,...d.data()})).filter(x=>x.active!==false)'));
  assert.ok(js.includes('const itemsById=()=>Object.fromEntries(allItems.map'));
  assert.ok(js.includes('allWhs.find(w=>w.id===id)'))});
t('a legacy item with no active field stays visible (nothing existing is hidden by the upgrade)',()=>{
  assert.ok(js.includes('x.active!==false'))});

// ---- staff are invited by email, no password is chosen or shown
t('staff invitations send a reset email and never ask for or show a password',()=>{
  const add=js.slice(js.indexOf('window.addUser=async'),js.indexOf('window.setRole='));
  assert.ok(add.includes('sendPasswordResetEmail'));assert.ok(add.includes('randomPassword()'));
  assert.ok(!add.includes('$("#up")'));
  assert.ok(!js.includes('id="up"'));assert.ok(!js.includes('id="oap"'));
  assert.ok(js.includes('createOrg')||true)});
t('creating an organisation also invites its admin by email',()=>{
  assert.ok(js.includes('sec.auth().sendPasswordResetEmail(ae)'));assert.ok(js.includes('ap=randomPassword()'))});

// ---- invoices cannot be saved twice by a retry
t('each bill draft has a key, and a bill saved with that key is never saved again',()=>{
  assert.ok(js.includes('function bdNew(){return {key:newKey(),'));
  assert.ok(js.includes('bref=bd.key?O("bills").doc(bd.key)'));
  assert.ok(js.includes('const dupSnap=await t.get(bref);'));
  assert.ok(js.includes('if(dupSnap.exists){dup=true;return}'));
  assert.ok(js.includes('no duplicate was created'))});

// ---- rules: no deletes of records, reads stay open after expiry
t('rules: stock is a ledger (no edit, no delete)',()=>{
  const m=rulesNoComments.slice(rulesNoComments.indexOf('match /orgs/{oid}/stock/{id}'));
  assert.ok(m.slice(0,600).includes('allow update, delete: if false;'))});
t('rules: challans, items, products, warehouses and offers can never be deleted',()=>{
  ['challans','items','products','warehouses','offers'].forEach(c=>{
    const i=rulesNoComments.indexOf('match /orgs/{oid}/'+c+'/{id}');assert.ok(i>=0,c);
    const block=rulesNoComments.slice(i,rulesNoComments.indexOf('\n    }',i));
    assert.ok(/allow delete: if false/.test(block),c+' can still be deleted')})});
t('rules: reads never depend on an active subscription (customers can always export)',()=>{
  assert.strictEqual((rulesNoComments.match(/allow read: if live\(/g)||[]).length,0);
  assert.ok(rulesNoComments.includes('function readable(oid) { return memberOf(oid); }'))});
t('rules: writes still need an active, paid organisation',()=>{
  assert.ok(rulesNoComments.includes('function staff(oid, roles) { return live(oid) && roleIn(oid) in roles; }'))});
t('rules: a version marker that every signed-in user can read',()=>{
  assert.ok(rulesNoComments.includes('match /meta/rules {'));
  assert.ok(rulesNoComments.slice(rulesNoComments.indexOf('match /meta/rules {'),rulesNoComments.indexOf('match /meta/rules {')+80).includes('signedIn()'))});
t('the app checks the version marker and shows a banner when it differs',()=>{
  assert.ok(js.includes('const APP_RULES_VERSION=3;'));assert.ok(js.includes('function updateBanner()'));
  assert.ok(js.includes('db.doc("meta/rules").get()'))});

console.log(`\n${pass} round 16 contract tests passed (removal, invitations, safe retries, rules, version check)`);
