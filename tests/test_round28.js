const fs=require('fs'),vm=require('vm'),assert=require('assert');
const js=fs.readFileSync('app.js','utf8');
const html=fs.readFileSync('index.html','utf8');
const grab=(a,b)=>{const i=js.indexOf(a),j=js.indexOf(b,i);if(i<0||j<0)throw new Error('marker '+a);return js.slice(i,j)};
const helpers=grab('const rnd=n=>','const canCreateCh=');
const billing=grab('const money=n=>','const billBadge=');
const pure19=grab('/*PURE19-BEGIN*/','/*PURE19-END*/');
const pure21=grab('/*PURE21-BEGIN*/','/*PURE21-END*/');
const pure28=grab('/*PURE28-BEGIN*/','/*PURE28-END*/');
const ctx={};vm.createContext(ctx);
vm.runInContext(`me={name:'Asha',uid:'u1',role:'admin'};${helpers}\n${billing}\n${pure19}\n${pure21}\n${pure28}\nglobalThis.T={MENU_GROUPS,groupForTab,monthlySalesPurchases,topCustomersAndItems,periodHsnOutwardSummary};`,ctx);
const T=ctx.T;
let pass=0;const t=(n,f)=>{f();pass++;console.log('ok  '+n)};

t('Reports & Audit sidebar segregates Business Reports and Compliance Reports under two distinct headers',()=>{
  const rep=T.MENU_GROUPS.find(g=>g.k==='reports');
  const secs=[...new Set(rep.items.map(x=>x.sec))];
  assert.deepEqual(secs,['Business Reports','Compliance Reports']);
  assert.strictEqual(T.groupForTab('dashboard',''),'reports');
  assert.strictEqual(T.groupForTab('gstReports',''),'reports');
});
t('monthlySalesPurchases computes 6-month Sales vs Purchases trend with normalized bar percentages',()=>{
  const now=Date.UTC(2026,11,4);
  const bs=[{date:'2026-12-01',cancelled:false,total:2000},{date:'2026-11-15',cancelled:false,total:1000}];
  const pos=[{date:'2026-12-02',status:'received',lines:[{received:5,rate:100,gst:0}]}];
  const rows=T.monthlySalesPurchases(bs,pos,6,now);
  assert.strictEqual(rows.length,6);
  assert.strictEqual(rows[5].ym,'2026-12');assert.strictEqual(rows[5].sales,2000);assert.strictEqual(rows[5].purchases,500);
  assert.strictEqual(rows[5].salesPct,100);assert.strictEqual(rows[5].purchPct,25);
});
t('topCustomersAndItems ranks customers and items by revenue accurately',()=>{
  const bs=[
    {party:'Acme',cancelled:false,total:5000,lines:[{code:'P1',name:'Panel',qty:2,amount:5000}]},
    {party:'Beta',cancelled:false,total:9000,lines:[{code:'P2',name:'Inverter',qty:1,amount:9000}]},
    {party:'Acme',cancelled:false,total:6000,lines:[{code:'P1',name:'Panel',qty:3,amount:6000}]}
  ];
  const top=T.topCustomersAndItems(bs,5);
  assert.strictEqual(top.topCustomers[0].party,'Acme');assert.strictEqual(top.topCustomers[0].total,11000);
  assert.strictEqual(top.topItems[0].code,'P1');assert.strictEqual(top.topItems[0].qty,5);
});
t('periodHsnOutwardSummary aggregates GSTR-1 Table 12 HSN totals cleanly',()=>{
  const bs=[{date:'2026-12-01',cancelled:false,inter:false,lines:[{hsn:'8541',gst:5,qty:10,taxable:10000,cgst:250,sgst:250,igst:0}]}];
  const h=T.periodHsnOutwardSummary(bs,'2026-12-01','2026-12-31');
  assert.strictEqual(h.length,1);assert.strictEqual(h[0].hsn,'8541');assert.strictEqual(h[0].taxable,10000);
});
t('universal tap highlight, action indicator, executive dashboard, and segregated GST reports are wired',()=>{
  assert.ok(html.includes('id="act-bar"')&&html.includes('id="act-ind"'));
  assert.ok(html.includes('.tap-hi{'));
  assert.ok(html.includes('.sidebar .sb-sec{'));
  assert.ok(js.includes('function dashboardView()')&&js.includes('function gstReportsView()'));
  assert.ok(js.includes('window.sendPaymentReminderBtn='));
});
console.log(`\n${pass} round 28 Phase-4 Executive Dashboard, Segregated Reports & Tap Feedback checks passed`);
