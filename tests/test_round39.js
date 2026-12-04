const fs=require('fs'),vm=require('vm'),assert=require('assert');
const js=fs.readFileSync('app.js','utf8');
const html=fs.readFileSync('index.html','utf8');
const rules=fs.readFileSync('firebase/firestore.rules','utf8');
const grab=(a,b)=>{const i=js.indexOf(a),j=js.indexOf(b,i);if(i<0||j<0)throw new Error('marker '+a);return js.slice(i,j)};
const helpers=grab('const rnd=n=>','const canCreateCh=');
const billing=grab('const money=n=>','const billBadge=');
const pure4=grab('/*PURE4-BEGIN*/','/*PURE4-END*/');
const pure13=grab('/*PURE13-BEGIN*/','/*PURE13-END*/');
const pure36=grab('/*PURE36-BEGIN*/','/*PURE36-END*/');
const pure39=grab('/*PURE39-BEGIN*/','/*PURE39-END*/');
const availFn=js.slice(js.indexOf('const avail='),js.indexOf('\n',js.indexOf('const avail='))+1);
const ctx={};vm.createContext(ctx);
vm.runInContext(`me={name:'Asha',uid:'u1',role:'admin'};${availFn}${helpers}\n${billing}\n${pure4}\n${pure13}\n${pure36}\n${pure39}\nglobalThis.T={avail,effectiveBalances,disambiguateBankFingerprints,pruneBankReconMap};`,ctx);
const T=ctx.T;
let pass=0;const t=(n,f)=>{f();pass++;console.log('ok  '+n)};

t('effectiveBalances uses authoritative atomic stockBalances when stock ledger is bounded (300 rows) and ledger when fully loaded',()=>{
  const partialLedger=[{wh:'w1',item:'i1',type:'out',qty:2}];
  const atomicMap={w1__i1:{wh:'w1',item:'i1',avail:48},w1__i2:{wh:'w1',item:'i2',avail:-3}};
  const bBounded=T.effectiveBalances(partialLedger,atomicMap,false);
  assert.strictEqual(T.avail(bBounded['w1|i1']),48);
  assert.strictEqual(T.avail(bBounded['w1|i2']),-3);
  const bFull=T.effectiveBalances([{wh:'w1',item:'i1',type:'in',qty:50},{wh:'w1',item:'i1',type:'out',qty:2}],atomicMap,true);
  assert.strictEqual(T.avail(bFull['w1|i1']),48);
});
t('disambiguateBankFingerprints assigns unique fingerprints to identical same-day bank rows without UTR',()=>{
  const list=[{fp:'bt_20261204_cr_500000_abcd'},{fp:'bt_20261204_cr_500000_abcd'},{fp:'bt_20261204_cr_500000_abcd'}];
  const out=T.disambiguateBankFingerprints(list);
  assert.strictEqual(out[0].fp,'bt_20261204_cr_500000_abcd');
  assert.strictEqual(out[1].fp,'bt_20261204_cr_500000_abcd_2');
  assert.strictEqual(out[2].fp,'bt_20261204_cr_500000_abcd_3');
});
t('pruneBankReconMap caps reconciled history safely while retaining newest entries',()=>{
  const now=1760000000000,map={};
  for(let i=0;i<140;i++)map['k'+i]={at:now-i*86400000};
  const pruned=T.pruneBankReconMap(map,now,100,400);
  assert.strictEqual(Object.keys(pruned).length,100);
  assert.ok('k0' in pruned && !('k139' in pruned));
});
t('Build 59 hardens concurrency locks, demo write guards, unified saveBillIrn, selective reloads & Firestore rules',()=>{
  assert.strictEqual((js.match(/window\.saveBillIrn=/g)||[]).length,1,'saveBillIrn must be defined exactly once');
  assert.ok(js.includes('withLock("addPay_"+id')&&js.includes('withLock("reversePay_"+id')&&js.includes('withLock("addSupplierPay_"+id'));
  assert.ok(js.includes('withLock("cancelBill_"+id')&&js.includes('withLock("cancelExpense_"+id'));
  assert.ok(js.includes('function guardDemoWrite(')&&js.includes('reloadCollections(["notes"])'));
  assert.ok(rules.includes("hasOnly(['cancelled', 'cancelReason', 'cancelledAt', 'cancelledBy'])"));
  assert.ok(rules.includes("hasOnly(['irn', 'ackNo', 'ackDate'])"));
  assert.ok(rules.includes('request.resource.data.at is number'));
});
console.log(`\n${pass} round 39 Build-59 Speed, Accuracy, Security & Concurrency Hardening checks passed`);
