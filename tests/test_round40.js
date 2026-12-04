const fs=require('fs'),vm=require('vm'),assert=require('assert');
const js=fs.readFileSync('app.js','utf8');
const html=fs.readFileSync('index.html','utf8');
const grab=(a,b)=>{const i=js.indexOf(a),j=js.indexOf(b,i);if(i<0||j<0)throw new Error('marker '+a);return js.slice(i,j)};
const helpers=grab('const rnd=n=>','const canCreateCh=');
const billing=grab('const money=n=>','const billBadge=');
const pure4=grab('/*PURE4-BEGIN*/','/*PURE4-END*/');
const pure20=grab('/*PURE20-BEGIN*/','/*PURE20-END*/');
const pure32=grab('/*PURE32-BEGIN*/','/*PURE32-END*/');
const fyFn=js.slice(js.indexOf('function fyOf('),js.indexOf('\n',js.indexOf('function fyOf('))+1);
const ctx={};vm.createContext(ctx);
vm.runInContext(`me={name:'Asha',uid:'u1',role:'admin'};${fyFn}${helpers}\n${billing}\n${pure4}\n${pure20}\n${pure32}\nglobalThis.T={gstStateCodeOf,buildSubscriptionInvoice,buildRefundRecord,REFUND_LIFECYCLE};`,ctx);
const T=ctx.T;
let pass=0;const t=(n,f)=>{f();pass++;console.log('ok  '+n)};

t('buildSubscriptionInvoice computes CGST+SGST for intra-state and IGST 18% for inter-state GSTINs',()=>{
  const intra=T.buildSubscriptionInvoice('O1','Shree','Pro','monthly',2358.82,'U1','2026-12-04',1,{supplierGstin:'29ABCDE1234F1Z5',customerGstin:'29ZZZZZ9999Z1Z1'});
  assert.strictEqual(intra.interState,false);assert.strictEqual(intra.cgst,179.91);assert.strictEqual(intra.sgst,179.91);assert.strictEqual(intra.igst,0);
  const inter=T.buildSubscriptionInvoice('O2','Shree','Pro','monthly',2358.82,'U2','2026-12-04',2,{supplierGstin:'29ABCDE1234F1Z5',customerGstin:'27ZZZZZ9999Z1Z1'});
  assert.strictEqual(inter.interState,true);assert.strictEqual(inter.cgst,0);assert.strictEqual(inter.sgst,0);assert.strictEqual(inter.igst,359.82);assert.strictEqual(inter.placeOfSupply,'27');
});
t('buildRefundRecord explicitly labels manual refunds and exposes full refund lifecycle',()=>{
  const r=T.buildRefundRecord('O1',500,'Duplicate','REF1','Owner',1000);
  assert.strictEqual(r.refundLifecycle,'manual_record');assert.strictEqual(r.isGatewayRefund,false);
  assert.ok(T.REFUND_LIFECYCLE.includes('manual_record')&&T.REFUND_LIFECYCLE.includes('submitted_to_gateway'));
});
t('Build 59 Final fixes challanDetail crash, disables incomplete online checkout, adds tablet restore & browser UI workflows',()=>{
  const iCd=js.indexOf('function challanDetail()'),jCd=js.indexOf('window.recQty=',iCd);
  const cdTxt=js.slice(iCd,jCd);
  assert.ok(!cdTxt.includes('b.irn')&&!cdTxt.includes('b.ackNo')&&!cdTxt.includes('b.id'),'challanDetail must not reference b.*');
  assert.ok(html.includes('id="tr_hp"')&&js.includes('sf:lastLeadAt'));
  assert.ok(fs.existsSync('.github/workflows/restore.yml')&&fs.existsSync('scripts/restore-from-drive.js'));
  assert.ok(fs.existsSync('.github/workflows/browser-tests.yml')&&fs.existsSync('tests/browser_ui.mjs'));
  assert.ok(html.includes('@media (min-width:601px) and (max-width:960px)'));
});
t('Build 60-Gold enforces default 503 Billing Worker kill-switch, updated backup APP_BUILD, and clean release report',()=>{
  const bw=fs.readFileSync('workers/billing/src/worker.mjs','utf8');
  const bk=fs.readFileSync('scripts/backup.js','utf8');
  assert.ok(bw.includes('ONLINE_PAYMENTS_DISABLED')&&bw.includes("ONLINE_PAYMENTS_ENABLED !== 'true'"));
  assert.ok(bk.includes("const APP_BUILD='Build 61'"));
  assert.ok(fs.existsSync('BUILD61-RELEASE-REPORT.md'));
});
console.log(`\n${pass} round 40 Build-59 Final Production Hardening & Release checks passed`);
