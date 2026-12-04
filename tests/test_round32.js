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
vm.runInContext(`me={name:'Asha',uid:'u1',role:'admin'};${fyFn}${helpers}\n${billing}\n${pure4}\n${pure20}\n${pure32}\nglobalThis.T={buildSubscriptionInvoice,buildRefundRecord,buildFailedPaymentRecord};`,ctx);
const T=ctx.T;
let pass=0;const t=(n,f)=>{f();pass++;console.log('ok  '+n)};

t('buildSubscriptionInvoice splits 18% GST cleanly into taxable, CGST 9%, SGST 9% and FY invoice number',()=>{
  const inv=T.buildSubscriptionInvoice('ORG1','Shree Solar','StockFlow-ERP Professional','monthly',2358.82,'UTR999','2026-12-04',12);
  assert.strictEqual(inv.no,'SUB-INV/26-27/0012');
  assert.strictEqual(inv.total,2358.82);
  assert.strictEqual(inv.subtotal,1999);
  assert.strictEqual(inv.tax,359.82);
  assert.strictEqual(inv.cgst,179.91);
  assert.strictEqual(inv.sgst,179.91);
  assert.strictEqual(inv.sac,'998314');
});
t('buildRefundRecord and buildFailedPaymentRecord validate amounts and produce audit-ready records',()=>{
  const rf=T.buildRefundRecord('ORG1',999,'Duplicate charge','RFND-1','Owner',1000);
  assert.strictEqual(rf.status,'refunded');assert.strictEqual(rf.amount,999);
  assert.throws(()=>T.buildRefundRecord('ORG1',0,'bad','','Owner',1000),/above zero/);
  const fp=T.buildFailedPaymentRecord('ORG1',1999,'Card declined','PAY-0','Owner',1000);
  assert.strictEqual(fp.status,'failed');assert.strictEqual(fp.amount,1999);
});
t('all remaining Build 50 SaaS & UX phases are wired across UI (steppers, comparison, invoices, add-ons, refunds, support, warehouse limit)',()=>{
  assert.ok(js.includes('workflowStepper("sales")')&&js.includes('workflowStepper("transfer")'));
  assert.ok(html.includes('Feature Comparison')&&html.includes('Start Your 14-Day Free Trial'));
  assert.ok(js.includes('function supportAccessCard()'));
  assert.ok(js.includes('function subInvoiceDetailView('));
  assert.ok(js.includes('window.saveAddonRow=')&&js.includes('window.assignOrgAddon='));
  assert.ok(js.includes('window.recordSubRefund=')&&js.includes('window.recordSubFailedPayment='));
  assert.ok(js.includes('window.requestSubCancel=')&&js.includes('window.initiateGatewayCheckout='));
  assert.ok(js.includes('ent.maxWarehouses'));
});
console.log(`\n${pass} round 32 remaining SaaS & UX phases checks passed`);
