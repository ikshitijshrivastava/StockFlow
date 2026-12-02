const fs=require('fs'),vm=require('vm'),assert=require('assert');
const js=fs.readFileSync('app.js','utf8');
const html=fs.readFileSync('index.html','utf8');
const rules=fs.readFileSync('firebase/firestore.rules','utf8');
const grab=(a,b)=>{const i=js.indexOf(a),j=js.indexOf(b,i);if(i<0||j<0)throw new Error('marker '+a);return js.slice(i,j)};
const helpers=grab('const rnd=n=>','const canCreateCh=');
const billing=grab('const money=n=>','const billBadge=');
const pure2=grab('/*PURE2-BEGIN*/','/*PURE2-END*/');
const pure4=grab('/*PURE4-BEGIN*/','/*PURE4-END*/');
const pure19=grab('/*PURE19-BEGIN*/','/*PURE19-END*/');
const ctx={};vm.createContext(ctx);
vm.runInContext(`me={name:'Asha',uid:'u1'};${helpers}\n${billing}\n${pure2}\n${pure4}\n${pure19}\nglobalThis.T={effectiveGstInfo,effectiveGstRate,hsnSummary,billLinesFor,partyLedgerRows,gstr1Rows,tallyXmlOf};`,ctx);
const T=ctx.T;
let pass=0;const t=(n,f)=>{f();pass++;console.log('ok  '+n)};

t('Compliance Master & Item Master dated GST rules apply from applicability date onwards',()=>{
  const it={id:'P1',code:'P1',name:'Solar Panel 540W',hsn:'85414300',gst:12,gstFrom:'2020-04-01',gstRates:[{gst:5,effectiveFrom:'2025-09-22'}]};
  const comp=[{hsn:'8541',gst:18,effectiveFrom:'2026-04-01'}];
  assert.strictEqual(T.effectiveGstRate(it,'2025-08-01',comp),12);
  assert.strictEqual(T.effectiveGstRate(it,'2025-09-22',comp),5);
  assert.strictEqual(T.effectiveGstRate(it,'2026-04-01',comp),18);
});
t('Product kit billing mandates HSN on every component and splits into separate GST-rate lines',()=>{
  const im={
    A:{id:'A',code:'A',name:'Solar Panel',hsn:'85414300',gst:5,rate:1000,unit:'pcs'},
    B:{id:'B',code:'B',name:'ACDB Box',hsn:'85369030',gst:18,rate:500,unit:'pcs'},
    NOHSN:{id:'NOHSN',code:'NOHSN',name:'No HSN Part',hsn:'',gst:18,rate:100,unit:'pcs'}
  };
  const kit={kind:'product',code:'KIT1',name:'3kW Kit',out:1,billed:0,returned:0,comp:[{item:'A',qty:1},{item:'B',qty:1}]};
  const r=T.billLinesFor([kit],[{qty:1,amt:'1500'}],im,false,{requireKitHsn:true,date:'2026-10-01'});
  assert.strictEqual(r.lines.length,2);
  assert.strictEqual(r.lines[0].gst,5);
  assert.strictEqual(r.lines[1].gst,18);
  const sum=T.hsnSummary(r.lines);
  assert.strictEqual(sum.length,2);
  assert.strictEqual(sum[0].hsn,'85369030');
  assert.strictEqual(sum[1].hsn,'85414300');
  const badKit={kind:'product',code:'KIT2',name:'Bad Kit',out:1,billed:0,returned:0,comp:[{item:'NOHSN',qty:1}]};
  assert.throws(()=>T.billLinesFor([badKit],[{qty:1,amt:'100'}],im,false,{requireKitHsn:true}),/HSN code is mandatory/);
});
t('Party ledger computes chronological running balance across bills, receipts, credit notes and purchases',()=>{
  const bs=[{no:'INV-1',date:'2026-10-01',party:'Acme',total:1180,payments:[{date:'2026-10-05',amount:500,mode:'UPI'}]}];
  const ns=[{no:'CN-1',kind:'credit',date:'2026-10-06',billNo:'INV-1',party:'Acme',total:180,reason:'Return'}];
  const rows=T.partyLedgerRows('acme',bs,[],ns);
  assert.strictEqual(rows.length,3);
  assert.strictEqual(rows[2].balance,500);
});
t('GSTR-1 CSV rows and TallyPrime XML generate cleanly from bills and purchases',()=>{
  const bs=[{no:'INV-1',date:'2026-10-01',party:'Acme',gstin:'22BSTPM3817R1ZY',toPlace:'Raipur',taxable:1000,cgst:90,sgst:90,igst:0,total:1180,inter:false,lines:[{hsn:'8541',qty:2,taxable:1000,gst:18,cgst:90,sgst:90,igst:0,amount:1180,inter:false}]}];
  const g1=T.gstr1Rows(bs,'2026-10-01','2026-10-31');
  assert.strictEqual(g1.length,1);assert.strictEqual(g1[0][0],'B2B');assert.strictEqual(g1[0][6],'8541');
  const xml=T.tallyXmlOf('Shree Solar',bs,[],'2026-10-01','2026-10-31');
  assert.ok(xml.includes('<VOUCHERTYPENAME>Sales</VOUCHERTYPENAME>'));
  assert.ok(xml.includes('<VOUCHERNUMBER>INV-1</VOUCHERNUMBER>'));
});
t('Item Master has no rate input, CA role exists, and Firestore rules cover compliance, parties and notes',()=>{
  assert.ok(!html.includes('id="ir"'));
  assert.ok(js.includes('ca:"CA (read-only)"'));
  assert.ok(js.includes('window.shareBillWhatsApp='));
  assert.ok(js.includes('window.setMaxOcr='));
  assert.ok(js.includes('"parties"'));
  assert.ok(js.includes('maxDevices,maxOcrPages,multiSession'));
  assert.ok(!fs.readFileSync('items_template.csv','utf8').includes('Rate excluding GST'));
  assert.ok(rules.includes('match /orgs/{oid}/settings/compliance'));
  assert.ok(rules.includes('match /orgs/{oid}/parties/{id}'));
  assert.ok(rules.includes('match /orgs/{oid}/notes/{id}'));
});
console.log(`\n${pass} round 19 checks passed (Item Master no-rate, Compliance dated GST, Kit HSN summary, Party Master/Ledger, Credit/Debit Notes, GSTR-1, Tally XML, CA role, OCR quota)`);
