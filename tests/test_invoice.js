const fs=require('fs'),vm=require('vm'),assert=require('assert');
const js=fs.readFileSync('app.js','utf8');
const grab=(a,b)=>{const i=js.indexOf(a),j=js.indexOf(b,i);if(i<0||j<0)throw new Error('marker '+a);return js.slice(i,j)};
const helpers=grab('const rnd=n=>','const canCreateCh=');
const billing=grab('const money=n=>','const billBadge=');
const pure2=grab('/*PURE2-BEGIN*/','/*PURE2-END*/');
const ctx={};vm.createContext(ctx);
vm.runInContext(`me={name:'Asha',uid:'u1'};${helpers}\n${billing}\n${pure2}\nglobalThis.T={parseInvoiceRows,matchItem,checkDirectPurchase,normDate,num,normKey,fmKey,STATE_TABS,detectHeader,columnMap};`,ctx);
const T=ctx.T;
let pass=0;const t=(n,f)=>{f();pass++;console.log('ok  '+n)};
const near=(a,b,m)=>assert.ok(Math.abs(a-b)<0.0001,`${m}: expected ${b}, got ${a}`);
const ITEMS=[
  {id:'RICE25',code:'RICE25',name:'Basmati Rice 25kg',rate:2400,gst:5,hsn:'1006',unit:'bag'},
  {id:'OIL1',code:'OIL1',name:'Sunflower Oil 1L',rate:150,gst:5,hsn:'1512',unit:'btl'},
  {id:'SUG',code:'SUG',name:'Sugar Crystal 50kg',rate:3800,gst:5,hsn:'1701',unit:'bag'}];
const IMAP=Object.fromEntries(ITEMS.map(i=>[i.id,i]));

// A typical supplier invoice as Excel rows: supplier and invoice details above the table, a total below it.
const INVOICE=[
  ['Tax Invoice'],
  ['Supplier: Gopal Traders Pvt Ltd','','','Invoice No: GT/2026/0412'],
  ['GSTIN: 27AAACG1234F1Z5','','','Date: 12/10/2026'],
  [],
  ['Sl','Item description','HSN','Qty','Rate','GST %','Amount'],
  [1,'Basmati Rice 25kg','1006',10,2350,5,23500],
  [2,'Sunflower Oil 1L','1512',24,148,5,3552],
  [3,'Sugar  Crystal 50 kg','1701',2,3800,5,7600],
  ['','','','','Total',"",34652]];

t('finds the header row and reads supplier, invoice number, date and GSTIN',()=>{
  const r=T.parseInvoiceRows(INVOICE);
  assert.strictEqual(r.ok,true);
  assert.strictEqual(r.supplier,'Gopal Traders Pvt Ltd');
  assert.strictEqual(r.invoiceNo,'GT/2026/0412');
  assert.strictEqual(r.invoiceDate,'2026-10-12');
  assert.strictEqual(r.gstin,'27AAACG1234F1Z5')});
t('reads every line with quantity, rate, amount and GST',()=>{
  const r=T.parseInvoiceRows(INVOICE);
  assert.strictEqual(r.lines.length,3);
  assert.deepEqual([r.lines[0].qty,r.lines[0].rate,r.lines[0].amount,r.lines[0].gst],[10,2350,23500,5]);
  assert.strictEqual(r.lines[1].hsn,'1512')});
t('reads the printed invoice total from the total row',()=>{
  assert.strictEqual(T.parseInvoiceRows(INVOICE).invoiceTotal,34652)});
t('rate is worked out from amount when there is no rate column',()=>{
  const rows=[['Item','Qty','Amount'],['Sugar 50kg',4,15200]];
  const r=T.parseInvoiceRows(rows);near(r.lines[0].rate,3800,'rate');near(r.lines[0].amount,15200,'amount')});
t('amount is worked out from quantity x rate when there is no amount column',()=>{
  const r=T.parseInvoiceRows([['Item','Qty','Rate'],['Oil 1L',6,150]]);near(r.lines[0].amount,900,'amount')});
t('rows with no quantity are skipped with a warning',()=>{
  const r=T.parseInvoiceRows([['Item','Qty','Rate'],['Oil 1L',0,150],['Rice',2,2400]]);
  assert.strictEqual(r.lines.length,1);assert.ok(r.warnings.some(w=>/no quantity/.test(w)))});
t('reports a clear error when there is no line-item header',()=>{
  const r=T.parseInvoiceRows([['Hello'],['World']]);assert.strictEqual(r.ok,false);assert.match(r.warnings[0],/line-item header/)});
t('an item code column is used when present',()=>{
  const r=T.parseInvoiceRows([['Code','Description','Qty','Rate'],['OIL1','Oil bottle',5,150]]);assert.strictEqual(r.lines[0].code,'OIL1');assert.strictEqual(r.lines[0].name,'Oil bottle')});
t('Excel date serials and dd/mm/yyyy dates are both read',()=>{
  assert.strictEqual(T.normDate(46000),'2025-12-09');
  assert.strictEqual(T.normDate('05/03/2026'),'2026-03-05');
  assert.strictEqual(T.normDate('2026-03-05'),'2026-03-05');
  assert.strictEqual(T.normDate('someday'),'')});
t('numbers with commas and currency signs are read',()=>{
  near(T.num('₹1,23,456.50'),123456.5,'num');near(T.num(''),0,'empty');near(T.num('abc'),0,'text')});

t('item matched by exact code',()=>{
  const m=T.matchItem({code:'SUG',name:'whatever'},ITEMS);assert.strictEqual(m.item.id,'SUG');assert.strictEqual(m.score,1)});
t('item matched by exact name, ignoring case and spacing',()=>{
  const m=T.matchItem({code:'',name:'  sugar   crystal 50KG '},ITEMS);assert.strictEqual(m.item.id,'SUG');assert.strictEqual(m.score,1)});
t('item matched by word overlap when names differ a little',()=>{
  const m=T.matchItem({code:'',name:'Basmati rice'},ITEMS);assert.strictEqual(m.item.id,'RICE25');assert.ok(m.score>=0.6)});
t('a name that shares only one word with an item is not matched (the user chooses)',()=>{
  const m=T.matchItem({code:'',name:'Rice flour'},ITEMS);assert.strictEqual(m.item,null);assert.ok(m.score<0.6)});
t('no item when the match is weak; the user must choose',()=>{
  const m=T.matchItem({code:'',name:'Cement OPC 53'},ITEMS);assert.strictEqual(m.item,null)});

t('a clean entry has no blocking problems and no warnings',()=>{
  const dp={supplier:'Gopal',wh:'W',invoiceTotal:0,lines:[{code:'RICE25',qty:10,rate:2350,amount:23500}]};
  const c=T.checkDirectPurchase(dp,IMAP);assert.deepEqual(c.blocking,[]);assert.deepEqual(c.soft,[])});
t('missing supplier, warehouse, item or quantity blocks approval',()=>{
  const dp={supplier:'',wh:'',invoiceTotal:0,lines:[{code:'',qty:0,rate:10}]};
  const c=T.checkDirectPurchase(dp,IMAP);
  assert.ok(c.blocking.some(x=>/supplier/.test(x)));assert.ok(c.blocking.some(x=>/warehouse/.test(x)));
  assert.ok(c.blocking.some(x=>/choose the item/.test(x)));assert.ok(c.blocking.some(x=>/quantity above zero/.test(x)))});
t('lines that do not add up to the printed invoice total are flagged but can still be approved',()=>{
  const dp={supplier:'G',wh:'W',invoiceTotal:1000,lines:[{code:'OIL1',qty:2,rate:150}]};
  const c=T.checkDirectPurchase(dp,IMAP);assert.deepEqual(c.blocking,[]);assert.ok(c.soft.some(x=>/invoice total/.test(x)))});
t('quantity x rate that disagrees with the invoice amount is flagged',()=>{
  const dp={supplier:'G',wh:'W',invoiceTotal:0,lines:[{code:'OIL1',qty:2,rate:150,amount:400}]};
  const c=T.checkDirectPurchase(dp,IMAP);assert.ok(c.soft.some(x=>/does not match the amount/.test(x)))});

t('the invoice in the sample reads back consistently with its own total',()=>{
  const r=T.parseInvoiceRows(INVOICE);const sum=r.lines.reduce((a,l)=>a+l.amount,0);near(sum,34652,'lines sum to the invoice total')});

t('screens that keep a whole draft object are the ones listed; the rest keep field values',()=>{
  assert.deepEqual(T.STATE_TABS,['challans','bills','purchases','products']);
  assert.strictEqual(T.fmKey('items',null),'items|new');
  assert.strictEqual(T.fmKey('items','ITEM7'),'items|ITEM7')});

t('savedSuppliers deduplicates by supplier name and keeps the latest GSTIN, phone and address',()=>{
  const grabFn=(a,b)=>{const i=js.indexOf(a),j=js.indexOf(b,i);return js.slice(i,j)};
  const supSrc=grabFn('const SUPKEY=','window.pickSupplier=');
  const c2={orgId:'O1',purchases:[
    {supplier:'C G SOLAR',gstin:'22AEOPJ4470R3ZV',phone:'',addr:'Raipur',at:100},
    {supplier:'c g solar',gstin:'22AEOPJ4470R3ZV',phone:'9876543210',addr:'Bhanpuri, Raipur',at:200}
  ],normKey:T.normKey,localStorage:{getItem:()=>'[]',setItem(){}}};
  assert.strictEqual(typeof T.normKey,'function');
  vm.createContext(c2);
  vm.runInContext(supSrc+'\nglobalThis.OUT=savedSuppliers();',c2);
  assert.strictEqual(c2.OUT.length,1);
  assert.strictEqual(c2.OUT[0].phone,'9876543210');
  assert.strictEqual(c2.OUT[0].addr,'Bhanpuri, Raipur');
});

t('GST-inclusive invoice line amount matches qty x rate x (1 + gst%) without false mismatch',()=>{
  const dp={supplier:'C G SOLAR 26X27',wh:'W',invoiceTotal:7930,lines:[{code:'OIL1',qty:560,rate:12,gst:18,amount:7929.60}]};
  const c=T.checkDirectPurchase(dp,IMAP);
  assert.deepEqual(c.blocking,[]);
  assert.deepEqual(c.soft,[]);
});

console.log(`\n${pass} invoice reading and draft tests passed`);
