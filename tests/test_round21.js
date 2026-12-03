const fs=require('fs'),vm=require('vm'),assert=require('assert');
const js=fs.readFileSync('app.js','utf8');
const html=fs.readFileSync('index.html','utf8');
const rules=fs.readFileSync('firebase/firestore.rules','utf8');
const grab=(a,b)=>{const i=js.indexOf(a),j=js.indexOf(b,i);if(i<0||j<0)throw new Error('marker '+a);return js.slice(i,j)};
const helpers=grab('const rnd=n=>','const canCreateCh=');
const billing=grab('const money=n=>','const billBadge=');
const pure21=grab('/*PURE21-BEGIN*/','/*PURE21-END*/');
const ctx={};vm.createContext(ctx);
vm.runInContext(`me={name:'Asha',uid:'u1'};${helpers}\n${billing}\n${pure21}\nglobalThis.T={MENU_GROUPS,groupForTab,parseWarehouseRows,parsePartyRows,parseComplianceRows,parseBulkPurchaseRows,buildQuoteLines};`,ctx);
const T=ctx.T;
let pass=0;const t=(n,f)=>{f();pass++;console.log('ok  '+n)};

t('5-group Top Menu + Left Sidebar covers all required submenus including Quotations, 3 Purchase modes, and Payments & Receivables',()=>{
  assert.strictEqual(T.MENU_GROUPS.length,5);
  assert.strictEqual(T.groupForTab('quotes',''),'sales');
  assert.strictEqual(T.groupForTab('purchases',''),'purchase');
  assert.strictEqual(T.groupForTab('payRecv',''),'reports');
  assert.strictEqual(T.groupForTab('ewayHub','dashboard'),'reports');
  assert.strictEqual(T.groupForTab('setup',''),'setup');
  const purItems=T.MENU_GROUPS.find(g=>g.k==='purchase').items.map(x=>x.l);
  assert.ok(purItems.includes('Purchase Order')&&purItems.includes('Purchase Manual')&&purItems.includes('Purchase (Intelligent Upload)'));
});
t('Bulk Initial Setup parsers handle Warehouses, Parties, Compliance GST rules, and grouped Purchases cleanly',()=>{
  const w=T.parseWarehouseRows([['warehouse name','location'],['Main','Raipur'],['Yard','Bhanpuri']],[{name:'Main'}]);
  assert.strictEqual(w.ok,true);assert.strictEqual(w.rows.length,1);assert.strictEqual(w.rows[0].name,'Yard');
  const p=T.parsePartyRows([['name','type','gstin','phone','place','pincode','credit days','address'],['CG Solar','supplier','22AEOPJ4470R3ZV','9039099021','Raipur','492001',15,'Bhanpuri']]);
  assert.strictEqual(p.ok,true);assert.strictEqual(p.rows[0].type,'supplier');assert.strictEqual(p.rows[0].gstin,'22AEOPJ4470R3ZV');
  const c=T.parseComplianceRows([['HSN','GST%','applicable from','note'],['85414300',5,'2025-09-22','Solar']]);
  assert.strictEqual(c.ok,true);assert.strictEqual(c.rows[0].gst,5);
  const bp=T.parseBulkPurchaseRows([
    ['invoice no','invoice date','supplier','supplier GSTIN','warehouse','item code','qty','rate','GST%'],
    ['INV-1','2026-10-19','CG Solar','22AEOPJ4470R3ZV','Main','ITM1',5,100,18],
    ['INV-1','2026-10-19','CG Solar','22AEOPJ4470R3ZV','Main','ITM2',2,500,5]
  ],[{id:'ITM1',code:'ITM1',name:'Bolt',hsn:'7318',unit:'pcs',gst:18},{id:'ITM2',code:'ITM2',name:'Panel',hsn:'8541',unit:'pcs',gst:5}],[{id:'w1',name:'Main'}]);
  assert.strictEqual(bp.ok,true);assert.strictEqual(bp.vouchers.length,1);assert.strictEqual(bp.vouchers[0].lines.length,2);
});
t('Quotation builder computes item and kit lines with GST splits cleanly',()=>{
  const im={A:{id:'A',code:'A',name:'Panel',hsn:'85414300',unit:'pcs',gst:5}};
  const lines=T.buildQuoteLines([{kind:'item',code:'A',qty:10,rate:10000,dpct:10}],im,[],false,'2026-10-20',[]);
  assert.strictEqual(lines.length,1);assert.strictEqual(lines[0].taxable,90000);assert.strictEqual(lines[0].cgst,2250);assert.strictEqual(lines[0].sgst,2250);
});
t('Returnable/Non-Returnable challan flag, Setup update box, and quotes Firestore rule are wired',()=>{
  assert.ok(html.includes('id="cret"'));
  assert.ok(js.includes('function setupUpdateBox()'));
  assert.ok(js.includes('window.checkAndRefreshApp='));
  assert.ok(js.includes('function payRecvView()'));
  assert.ok(js.includes('function quotesView()'));
  assert.ok(rules.includes('match /orgs/{oid}/quotes/{id}'));
});
console.log(`\n${pass} round 21 checks passed (5-group sidebar menu, Bulk Setup, Update box, Returnable Challans, Payments & Receivables, Quotations)`);
