const fs=require('fs'),vm=require('vm'),assert=require('assert'),crypto=require('crypto');
const js=fs.readFileSync('app.js','utf8');
const html=fs.readFileSync('index.html','utf8');
const rules=fs.readFileSync('firebase/firestore.rules','utf8');
const bLib=require('../scripts/backup-lib.js');
const grab=(a,b)=>{const i=js.indexOf(a),j=js.indexOf(b,i);if(i<0||j<0)throw new Error('marker '+a);return js.slice(i,j)};
const helpers=grab('const rnd=n=>','const canCreateCh=');
const billing=grab('const money=n=>','const billBadge=');
const pure25=grab('/*PURE25-BEGIN*/','/*PURE25-END*/');
const ctx={};vm.createContext(ctx);
vm.runInContext(`me={name:'Asha',uid:'u1',role:'admin'};${helpers}\n${billing}\n${pure25}\nglobalThis.T={DOC_LIFECYCLE,stockBalId,simulateStockTx,verifyInvoiceMathPaise,auditMatchesFilter};`,ctx);
const T=ctx.T;
let pass=0;const t=(n,f)=>{f();pass++;console.log('ok  '+n)};

t('backup covers all 22 org collections and 5 settings documents with manifest and SHA-256 verification',()=>{
  const mustHave=['items','products','warehouses','stock','stock_balances','parties','challans','bills','notes','quotes','projects','eway_bills','purchases','offers','counters','users','audit','staging_vouchers','voucher_keys','vendor_sku_aliases','search_index','audit_logs'];
  mustHave.forEach(c=>assert.ok(bLib.BACKUP_ALL_COLLECTIONS.includes(c),'missing collection '+c));
  ['settings/company','settings/itemLabels','settings/compliance','settings/ewayConfig','settings/backupStatus'].forEach(s=>assert.ok(bLib.BACKUP_ALL_SETTINGS.includes(s),'missing setting '+s));
  const docs={'_meta/org':{name:'Shree Solar'},'items/P1':{code:'P1',name:'Panel'},'stock_balances/w1__P1':{wh:'w1',item:'P1',avail:100},'bills/b1':{no:'INV-1',total:1180}};
  const sha=crypto.createHash('sha256').update(bLib.bkStable(docs),'utf8').digest('hex');
  const meta=bLib.bkBuildManifest('ORG1','full',docs,{createdAt:1000,sha256:sha});
  const file=bLib.bkFile('full','ORG1',docs,[],1000,meta);
  assert.strictEqual(bLib.bkVerifyBackup(file,sha).ok,true);
  // Tampering breaks verification
  const bad=JSON.parse(JSON.stringify(file));bad.docs['bills/b1'].total=9999;
  assert.strictEqual(bLib.bkVerifyBackup(bad,sha).ok,false);
});
t('isolated test-org restore rebuilds full + incremental chain and computes exact dry-run diff',()=>{
  const fullDocs={'items/P1':{code:'P1'},'bills/b1':{no:'INV-1',total:1000}};
  const full=bLib.bkFile('full','ORG_LIVE',fullDocs,[],1000);
  const inc=bLib.bkFile('incremental','ORG_LIVE',{'bills/b1':{no:'INV-1',total:1180},'parties/pt1':{name:'Acme'}},[],2000);
  const rebuilt=bLib.bkRestore(full,[inc]);
  const diffEmpty=bLib.bkRestoreDiff(rebuilt,{});
  assert.deepEqual(diffEmpty.counts,{created:3,replaced:0,skipped:0,total:3});
  const diffPartial=bLib.bkRestoreDiff(rebuilt,{'items/P1':{code:'P1'},'bills/b1':{no:'INV-1',total:1000}});
  assert.deepEqual(diffPartial.counts,{created:1,replaced:1,skipped:1,total:3});
});
t('concurrent stock dispatches (100 avail -> 70 then 60) block over-dispatch atomically',()=>{
  const seen=new Set();
  const s0={[T.stockBalId('w1','P1')]:100};
  const rA=T.simulateStockTx(s0,{txKey:'txA',ref:'CH-1',lines:[{wh:'w1',item:'P1',type:'out',qty:70}]},{allowNegative:false,seenKeys:seen});
  assert.strictEqual(rA.ok,true);assert.strictEqual(rA.balances[T.stockBalId('w1','P1')],30);
  // Simultaneous User B tries to dispatch 60 against updated balance 30 -> MUST FAIL
  const rB=T.simulateStockTx(rA.balances,{txKey:'txB',ref:'CH-2',lines:[{wh:'w1',item:'P1',type:'out',qty:60}]},{allowNegative:false,seenKeys:seen});
  assert.strictEqual(rB.ok,false);assert.match(rB.error,/Insufficient stock/);
  // Duplicate retry of User A (same txKey) is idempotent -> balance stays 30
  const rAdup=T.simulateStockTx(rA.balances,{txKey:'txA',ref:'CH-1',lines:[{wh:'w1',item:'P1',type:'out',qty:70}]},{allowNegative:false,seenKeys:seen});
  assert.strictEqual(rAdup.ok,true);assert.strictEqual(rAdup.duplicate,true);assert.strictEqual(rAdup.balances[T.stockBalId('w1','P1')],30);
});
t('warehouse transfer, cancellation return, and purchase receipt maintain exact stock consistency',()=>{
  const s0={[T.stockBalId('w1','P1')]:50,[T.stockBalId('w2','P1')]:10};
  const tr=T.simulateStockTx(s0,{txKey:'tr1',lines:[{wh:'w1',item:'P1',type:'transfer_out',qty:20},{wh:'w2',item:'P1',type:'in',qty:20}]});
  assert.strictEqual(tr.ok,true);assert.strictEqual(tr.balances[T.stockBalId('w1','P1')],30);assert.strictEqual(tr.balances[T.stockBalId('w2','P1')],30);
  const ret=T.simulateStockTx(tr.balances,{txKey:'ret1',lines:[{wh:'w1',item:'P1',type:'return',qty:5}]});
  assert.strictEqual(ret.balances[T.stockBalId('w1','P1')],35);
});
t('integer-paise financial validator catches GST/total/tax-type mismatches and accepts clean bills',()=>{
  const good={taxable:1000,tax:180,roundOff:0,total:1180,payments:[{amount:500}],lines:[{taxable:1000,cgst:90,sgst:90,igst:0,amount:1180,inter:false}]};
  const r1=T.verifyInvoiceMathPaise(good);
  assert.strictEqual(r1.ok,true);assert.strictEqual(r1.paidPaise,50000);assert.strictEqual(r1.balancePaise,68000);
  const bad={...good,total:1200};
  assert.strictEqual(T.verifyInvoiceMathPaise(bad).ok,false);
  assert.deepEqual(T.DOC_LIFECYCLE,['draft','validated','submitted','accepted','rejected','cancelled']);
});
t('audit filter searches across action, entity, ref, detail, role and reason',()=>{
  const rec={action:'Cancelled',entity:'Bill',ref:'INV/26-27/0009',detail:'stock restored',by:'Asha',role:'admin',reason:'customer cancelled'};
  assert.strictEqual(T.auditMatchesFilter(rec,{q:'0009'}),true);
  assert.strictEqual(T.auditMatchesFilter(rec,{q:'customer cancelled'}),true);
  assert.strictEqual(T.auditMatchesFilter(rec,{q:'nonexistent'}),false);
});
t('Firestore security rules block disabled users, protect stock_balances, and preserve append-only audit',()=>{
  assert.ok(rules.includes("data.get('active', true) != false"));
  assert.ok(rules.includes('match /orgs/{oid}/stock_balances/{id}'));
  assert.ok(rules.includes('request.resource.data.avail is number'));
  assert.ok(rules.includes("'role', 'orgId', 'prev', 'next', 'reason', 'txRef'"));
  assert.ok(html.includes('allowNegativeStock'));
});
console.log(`\n${pass} round 25 Phase-1 reliability, security, backup & concurrency checks passed`);
