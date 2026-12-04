const fs=require('fs'),vm=require('vm'),assert=require('assert');
const js=fs.readFileSync('app.js','utf8');
const html=fs.readFileSync('index.html','utf8');
const grab=(a,b)=>{const i=js.indexOf(a),j=js.indexOf(b,i);if(i<0||j<0)throw new Error('marker '+a);return js.slice(i,j)};
const helpers=grab('const rnd=n=>','const canCreateCh=');
const billing=grab('const money=n=>','const billBadge=');
const pure4=grab('/*PURE4-BEGIN*/','/*PURE4-END*/');
const pure13=grab('/*PURE13-BEGIN*/','/*PURE13-END*/');
const pure36=grab('/*PURE36-BEGIN*/','/*PURE36-END*/');
const pure37=grab('/*PURE37-BEGIN*/','/*PURE37-END*/');
const ctx={};vm.createContext(ctx);
vm.runInContext(`me={name:'Asha',uid:'u1',role:'admin'};${helpers}\n${billing}\n${pure4}\n${pure13}\n${pure36}\n${pure37}\nglobalThis.T={normGstInvNo,parseGstr2bJson,parseGstr2bGrid,reconcileGstr2b,einvoiceIrnWatchdog};`,ctx);
const T=ctx.T;
let pass=0;const t=(n,f)=>{f();pass++;console.log('ok  '+n)};

t('parseGstr2bJson & parseGstr2bGrid parse official GSTN JSON and B2B Excel/CSV tables accurately',()=>{
  const j=T.parseGstr2bJson({data:{docdata:{b2b:[{ctin:'24CFGPT9069D1Z3',trdnm:'Gujarat Solar',inv:[{inum:'GS/001',dt:'02-12-2026',items:[{txval:10000,igst:1800,cgst:0,sgst:0}]}]}]}}});
  assert.strictEqual(j.length,1);assert.strictEqual(j[0].totalTax,1800);assert.strictEqual(j[0].date,'2026-12-02');
  const g=T.parseGstr2bGrid([
    ['GSTIN of supplier','Trade/Legal name','Invoice number','Invoice Date','Taxable Value','Integrated Tax','Central Tax','State/UT Tax'],
    ['24CFGPT9069D1Z3','Gujarat Solar','GS-001','02/12/2026','10,000.00','1,800.00','0','0']
  ]);
  assert.strictEqual(g.length,1);assert.strictEqual(g[0].taxable,10000);assert.strictEqual(g[0].totalTax,1800);
});
t('reconcileGstr2b classifies matched, mismatch, missing-in-2B, and only-in-2B with Rs 1 rounding tolerance',()=>{
  const g2b=[
    {gstin:'24CFGPT9069D1Z3',supplier:'Gujarat Solar',invNo:'GS-001',date:'2026-12-02',taxable:10000,totalTax:1800.4},
    {gstin:'24CFGPT9069D1Z3',supplier:'Gujarat Solar',invNo:'GS-002',date:'2026-12-03',taxable:5000,totalTax:900},
    {gstin:'22AEOPJ4470R3ZV',supplier:'Unrecorded Vendor',invNo:'UV-99',date:'2026-12-04',taxable:2000,totalTax:360}
  ];
  const pos=[
    {id:'p1',no:'PUR-1',invoiceNo:'GS/001',invoiceDate:'2026-12-02',supplier:'Gujarat Solar',gstin:'24CFGPT9069D1Z3',status:'received',lines:[{received:1,rate:10000,gst:18}]},
    {id:'p2',no:'PUR-2',invoiceNo:'GS-002',invoiceDate:'2026-12-03',supplier:'Gujarat Solar',gstin:'24CFGPT9069D1Z3',status:'received',lines:[{received:1,rate:6000,gst:18}]},
    {id:'p3',no:'PUR-3',invoiceNo:'NF-77',invoiceDate:'2026-12-04',supplier:'Lazy Supplier',gstin:'22BSTPM3817R1ZY',status:'received',lines:[{received:1,rate:10000,gst:18}]}
  ];
  const r=T.reconcileGstr2b(g2b,pos,'2026-12-01','2026-12-31');
  assert.strictEqual(r.matched.length,1);
  assert.strictEqual(r.mismatch.length,1);
  assert.strictEqual(r.onlyInApp.length,1);
  assert.strictEqual(r.onlyIn2b.length,1);
  assert.strictEqual(r.safeItc,1800.4);
});
t('einvoiceIrnWatchdog flags Day 20+ warnings and Day 25+ critical alerts for 10Cr+ businesses and ignores exempt or IRN-registered docs',()=>{
  const now=new Date('2026-12-30T00:00:00Z').getTime();
  const bs=[
    {id:'b1',no:'INV-1',date:'2026-12-02',party:'B2B Old',gstin:'22AEOPJ4470R3ZV',total:50000,cancelled:false,irn:''},
    {id:'b2',no:'INV-2',date:'2026-12-08',party:'B2B Warn',gstin:'22AEOPJ4470R3ZV',total:25000,cancelled:false,irn:''},
    {id:'b3',no:'INV-3',date:'2026-12-01',party:'B2B Done',gstin:'22AEOPJ4470R3ZV',total:90000,cancelled:false,irn:'abc123irn'},
    {id:'b4',no:'INV-4',date:'2026-12-01',party:'Walk-in B2C',gstin:'',total:12000,cancelled:false,irn:''}
  ];
  assert.strictEqual(T.einvoiceIrnWatchdog(bs,[],'exempt',now).alerts.length,0);
  const w=T.einvoiceIrnWatchdog(bs,[],'gt10cr',now);
  assert.strictEqual(w.alerts.length,2);
  assert.strictEqual(w.criticalCount,1);
  assert.strictEqual(w.warningCount,1);
});
t('Build 57 wires GSTR-2B uploader, supplier WhatsApp follow-up, company e-Invoice mode, and IRN save handlers',()=>{
  assert.ok(html.includes('id="g2b_file"')&&html.includes('id="keinv"'));
  assert.ok(js.includes('window.uploadGstr2bFile=')&&js.includes('window.followUpSupplierGstr2b='));
  assert.ok(js.includes('window.saveBillIrn=')&&js.includes('window.saveNoteIrn='));
});
console.log(`\n${pass} round 37 Build-57 GSTR-2B ITC Reconciliation & 30-Day e-Invoice IRN Watchdog checks passed`);
