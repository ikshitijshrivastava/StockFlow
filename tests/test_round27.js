const fs=require('fs'),vm=require('vm'),assert=require('assert');
const js=fs.readFileSync('app.js','utf8');
const html=fs.readFileSync('index.html','utf8');
const grab=(a,b)=>{const i=js.indexOf(a),j=js.indexOf(b,i);if(i<0||j<0)throw new Error('marker '+a);return js.slice(i,j)};
const helpers=grab('const rnd=n=>','const canCreateCh=');
const billing=grab('const money=n=>','const billBadge=');
const pure27=grab('/*PURE27-BEGIN*/','/*PURE27-END*/');
const availFn=js.slice(js.indexOf('const avail='),js.indexOf('\n',js.indexOf('const avail='))+1);
const ctx={};vm.createContext(ctx);
vm.runInContext(`me={name:'Asha',uid:'u1',role:'admin'};${availFn}${helpers}\n${billing}\n${pure27}\nglobalThis.T={gstr3bSummary,weightedAvgCostMap,stockValuationRows,receivablesAgingRows};`,ctx);
const T=ctx.T;
let pass=0;const t=(n,f)=>{f();pass++;console.log('ok  '+n)};

t('GSTR-3B summary computes net outward tax (after credit/debit notes), purchase ITC (CGST/SGST vs IGST), and net payable in paise',()=>{
  const bs=[{date:'2026-10-10',cancelled:false,taxable:10000,cgst:900,sgst:900,igst:0}];
  const ns=[{date:'2026-10-12',kind:'credit',cancelled:false,taxable:1000,cgst:90,sgst:90,igst:0}];
  const pos=[
    {date:'2026-10-05',status:'received',gstin:'22AEOPJ4470R3ZV',lines:[{code:'P1',received:5,rate:1000,gst:18}]},
    {date:'2026-10-08',status:'received',gstin:'24CFGPT9069D1Z3',lines:[{code:'P2',received:2,rate:1000,gst:5}]}
  ];
  const g=T.gstr3bSummary(bs,pos,ns,'2026-10-01','2026-10-31','22BSTPM3817R1ZY');
  assert.strictEqual(g.out.taxable,9000);assert.strictEqual(g.out.cgst,810);assert.strictEqual(g.out.sgst,810);
  assert.strictEqual(g.itc.taxable,7000);assert.strictEqual(g.itc.cgst,450);assert.strictEqual(g.itc.sgst,450);assert.strictEqual(g.itc.igst,100);
  assert.strictEqual(g.net.cgst,360);assert.strictEqual(g.net.sgst,360);assert.strictEqual(g.net.igst,-100);assert.strictEqual(g.net.totalTax,620);
});
t('weighted-average stock valuation computes exact moving average purchase cost and warehouse asset value',()=>{
  const pos=[
    {status:'received',lines:[{code:'P1',received:10,rate:100}]},
    {status:'received',lines:[{code:'P1',received:10,rate:200}]}
  ];
  const its=[{id:'P1',code:'P1',name:'Solar Panel',unit:'pcs'}];
  const ledger={'w1|P1':{in:20,out:6,return:0,damage:0}};
  const v=T.stockValuationRows(its,ledger,pos,w=>'Main');
  assert.strictEqual(v.rows.length,1);
  assert.strictEqual(v.rows[0].avgCost,150);
  assert.strictEqual(v.rows[0].qty,14);
  assert.strictEqual(v.totalValue,2100);
});
t('receivables aging buckets unpaid bills into 0-30, 31-60, 61-90, and 90+ days and flags overdue accounts',()=>{
  const now=new Date('2026-12-04T00:00:00Z').getTime();
  const bs=[
    {date:'2026-11-25',party:'Acme',total:1000,payments:[],cancelled:false},
    {date:'2026-08-01',party:'Acme',total:2500,payments:[{amount:500}],cancelled:false}
  ];
  const pts=[{name:'Acme',phone:'9876543210',creditDays:30}];
  const ag=T.receivablesAgingRows(bs,pts,now);
  assert.strictEqual(ag.rows.length,1);
  assert.strictEqual(ag.rows[0].b30,1000);assert.strictEqual(ag.rows[0].b90p,2000);
  assert.strictEqual(ag.rows[0].total,3000);assert.strictEqual(ag.rows[0].overdue,true);
  assert.strictEqual(ag.rows[0].phone,'9876543210');
});
t('UI wires GSTR-3B export, Stock Valuation export, WhatsApp payment reminders, and read-only Backup Verifier',()=>{
  assert.ok(js.includes('window.exportGstr3b='));
  assert.ok(js.includes('window.exportStockValuation='));
  assert.ok(js.includes('window.sendPaymentReminderWhatsApp='));
  assert.ok(js.includes('window.verifyBackupFileUpload='));
  assert.ok(html.includes('id="bkvfile"'));
});
console.log(`\n${pass} round 27 Phase-3 GSTR-3B, Stock Valuation, Aging & Backup Verifier checks passed`);
