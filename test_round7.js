const fs=require('fs'),vm=require('vm'),assert=require('assert');
const js=fs.readFileSync('app.js','utf8');
const grab=(a,b)=>{const i=js.indexOf(a),j=js.indexOf(b,i);if(i<0||j<0)throw new Error('marker '+a);return js.slice(i,j)};
const helpers=grab('const rnd=n=>','const canCreateCh=');
const billing=grab('const money=n=>','const itemsById=');
const eway=grab('/*PURE4-BEGIN*/','/*PURE4-END*/')+grab('/*PURE9-BEGIN*/','/*PURE9-END*/');
const ctx={};vm.createContext(ctx);
vm.runInContext(`me={name:'Asha',uid:'u1'};${helpers}\n${billing}\n${eway}\nglobalThis.T={money,lineDisc,offerDisc,offerActive,billLinesFor,directLinesFor,billTotals,splitByRatio,
 uqc,ddmmyyyy,ewayProblems,ewayBill,ewayFile,purchaseTotal,purchasePaid,payableOf,payables,PALETTES,EWB_THRESHOLD};`,ctx);
const T=ctx.T;
const near=(a,b,m)=>assert.ok(Math.abs(a-b)<0.0001,`${m}: expected ${b}, got ${a}`);
let pass=0;const t=(n,f)=>{f();pass++;console.log('ok  '+n)};
const ITEMS={RICE:{id:'RICE',code:'RICE',name:'Basmati Rice 25kg',rate:2400,gst:5,hsn:'1006',unit:'bag'},
  OIL:{id:'OIL',code:'OIL',name:'Sunflower Oil 1L',rate:150,gst:18,hsn:'1512',unit:'btl'},
  A:{id:'A',code:'A',name:'Item A',rate:100,gst:18,hsn:'1001',unit:'pcs'},
  B:{id:'B',code:'B',name:'Item B',rate:300,gst:5,hsn:'2002',unit:'pcs'}};
const KIT={code:'KIT',name:'Breakfast kit',lines:[{item:'A',qty:1},{item:'B',qty:1}]};
const D='2026-10-10';
const OF=(o)=>Object.assign({active:true,from:'',to:'',name:'Offer'},o);

// ---- manual and offer discounts
t('manual % on a line beats an offer on the same line',()=>{
  const offers=[OF({target:'item:RICE',type:'pct',value:20,name:'Festive 20%'})];
  const r=T.lineDisc(2400,1,'item:RICE',10,D,offers);near(r.disc,240,'manual 10%');assert.match(r.offer,/Manual 10/)});
t('offer applies only inside its date window',()=>{
  const offers=[OF({target:'item:RICE',type:'pct',value:5,from:'2026-10-01',to:'2026-10-31'})];
  near(T.lineDisc(2400,1,'item:RICE',0,'2026-10-15',offers).disc,120,'inside');
  near(T.lineDisc(2400,1,'item:RICE',0,'2026-11-01',offers).disc,0,'after');
  near(T.lineDisc(2400,1,'item:RICE',0,'2026-09-30',offers).disc,0,'before')});
t('inactive offers are ignored',()=>{
  const offers=[OF({target:'item:RICE',type:'pct',value:50,active:false})];
  near(T.lineDisc(2400,1,'item:RICE',0,D,offers).disc,0,'inactive')});
t('offer for a different item does not apply',()=>{
  const offers=[OF({target:'item:OIL',type:'pct',value:50})];
  near(T.lineDisc(2400,1,'item:RICE',0,D,offers).disc,0,'other item')});
t('best of several active offers wins',()=>{
  const offers=[OF({name:'small',target:'item:RICE',type:'pct',value:3}),OF({name:'big',target:'item:RICE',type:'flat',value:200})];
  const r=T.lineDisc(2400,10,'item:RICE',0,D,offers);near(r.disc,2000,'flat 200 x 10 units');assert.strictEqual(r.offer,'big')});
t('flat offer is per unit and never more than the line',()=>{
  near(T.offerDisc({type:'flat',value:30},200,2),60,'30 x 2');
  near(T.offerDisc({type:'flat',value:500},100,1),100,'capped at line value')});

// ---- billing with discounts
t('item line with an offer: taxable reduced, GST on the discounted amount',()=>{
  const lines=[{kind:'item',ref:'RICE',code:'RICE',name:'Basmati Rice 25kg',out:10,billed:0,returned:0}];
  const r=T.billLinesFor(lines,[{qty:10}],ITEMS,false,{date:D,offers:[OF({target:'item:RICE',type:'pct',value:10,name:'Diwali'})]});
  const l=r.lines[0];near(l.gross,24000,'gross');near(l.disc,2400,'disc');near(l.taxable,21600,'taxable');near(l.cgst,540,'cgst 2.5%');assert.strictEqual(l.offer,'Diwali')});
t('bill-level % discount is spread over lines and GST follows',()=>{
  const lines=[{kind:'item',ref:'A',code:'A',name:'A',out:1,billed:0,returned:0},{kind:'item',ref:'B',code:'B',name:'B',out:1,billed:0,returned:0}];
  const r=T.billLinesFor(lines,[{qty:1},{qty:1}],ITEMS,false,{billDisc:{type:'pct',value:10}});
  const tot=T.billTotals(r.lines);near(tot.gross,400,'gross');near(tot.disc,40,'bill disc');near(tot.taxable,360,'taxable');
  near(r.lines[0].taxable+r.lines[1].taxable,360,'lines add up')});
t('bill-level flat discount larger than the bill is capped at the bill',()=>{
  const lines=[{kind:'item',ref:'A',code:'A',name:'A',out:1,billed:0,returned:0}];
  const r=T.billLinesFor(lines,[{qty:1}],ITEMS,false,{billDisc:{type:'flat',value:5000}});
  near(T.billTotals(r.lines).taxable,0,'taxable after cap');near(r.lines[0].disc,100,'disc')});
t('product line: offer on the product splits across its items by value',()=>{
  const lines=[{kind:'product',code:'KIT',name:'Breakfast kit',comp:KIT.lines,out:1,billed:0,returned:0}];
  const r=T.billLinesFor(lines,[{qty:1,amt:'400'}],ITEMS,false,{date:D,offers:[OF({target:'prod:KIT',type:'pct',value:25,name:'Kit sale'})]});
  near(r.lines[0].gross,100,'A gross (split 400 by standard rate 100:300)');near(r.lines[1].gross,300,'B gross');
  near(T.billTotals(r.lines).disc,100,'25% off 400');near(T.billTotals(r.lines).taxable,300,'taxable')});
t('direct bill: a product is priced from its items (default) and can take a line discount',()=>{
  const rows=[{kind:'product',code:'KIT',qty:2,dpct:10}];
  const ls=T.directLinesFor(rows,ITEMS,false,{products:[KIT]});
  near(T.billTotals(ls).gross,800,'2 kits at standard 400 each (100 + 300)');near(T.billTotals(ls).disc,80,'10%');near(T.billTotals(ls).taxable,720,'taxable')});
t('direct bill: an unknown product is refused',()=>{
  assert.throws(()=>T.directLinesFor([{kind:'product',code:'NOPE',qty:1}],ITEMS,false,{products:[KIT]}),/Choose a product/)});
t('direct bill: items still work with no products list',()=>{
  const ls=T.directLinesFor([{code:'OIL',qty:3,rate:150}],ITEMS,false);near(T.billTotals(ls).taxable,450,'taxable')});

t('regression: a bill-level discount never pushes a line above its own value (exact case that failed)',()=>{
  const r=T.splitByRatio(486.47,[324.31,162.16]);
  assert.deepEqual(r,[324.31,162.16]);
  assert.ok(r[0]<=324.31+1e-9&&r[1]<=162.16+1e-9)});
t('property: discounts never exceed the line and taxable never goes negative (500 random bills)',()=>{
  const ids=Object.keys(ITEMS);
  for(let k=0;k<500;k++){
    const n=1+Math.floor(Math.random()*4),lines=[],sel=[];
    for(let i=0;i<n;i++){const id=ids[Math.floor(Math.random()*ids.length)];lines.push({kind:'item',ref:id,code:id,name:id,out:99,billed:0,returned:0});
      sel.push({qty:1+Math.floor(Math.random()*20),dpct:Math.random()<0.3?Math.floor(Math.random()*101):''})}
    const offers=[OF({target:'item:RICE',type:Math.random()<0.5?'pct':'flat',value:Math.random()*60}),OF({target:'item:OIL',type:'pct',value:Math.random()*100})];
    const bd=Math.random()<0.5?{type:'pct',value:Math.random()*100}:{type:'flat',value:Math.random()*5000};
    const r=T.billLinesFor(lines,sel,ITEMS,Math.random()<0.5,{date:D,offers,billDisc:bd});
    r.lines.forEach(l=>{assert.ok(l.disc<=l.gross+0.005,'disc within gross');assert.ok(l.taxable>=-0.005,'taxable not negative');
      assert.ok(Math.abs(l.gross-l.disc-l.taxable)<0.011,'gross - disc = taxable')});
    const tot=T.billTotals(r.lines);assert.ok(Math.abs(tot.gross-tot.disc-tot.taxable)<0.02,'bill identity');
  }});

// ---- e-way bill
const CO={name:'Sri Traders',gstin:'27AAACS1234F1Z5',addr:'12 Market Road',place:'Pune',pincode:'411001'};
const BILL=()=>({no:'INV-0007',date:'2026-10-12',party:'Acme Retail',gstin:'29AABCA1234F1Z9',addr:'9 MG Road',toPlace:'Bengaluru',toPincode:'560001',
  taxable:1000,cgst:0,sgst:0,igst:180,total:1180,inter:true,lines:[{name:'Oil',hsn:'1512',qty:10,unit:'btl',taxable:1000,gst:18}],eway:{}});
t('UQC: common units map to portal codes; unknown units become OTH',()=>{
  assert.strictEqual(T.uqc('bag'),'BAG');assert.strictEqual(T.uqc('Btl'),'BTL');assert.strictEqual(T.uqc('pcs'),'PCS');assert.strictEqual(T.uqc('carton'),'OTH')});
t('dates are written dd/mm/yyyy',()=>{
  assert.strictEqual(T.ddmmyyyy('2026-10-12'),'12/10/2026');assert.strictEqual(T.ddmmyyyy('bad'),'')});
t('a complete bill has no problems',()=>{assert.deepEqual(T.ewayProblems(BILL(),CO),[])});
t('missing HSN, bad party GSTIN, missing ship-to pincode are each reported',()=>{
  const b=BILL();b.lines[0].hsn='';b.gstin='NOTGSTIN';b.toPincode='';
  const p=T.ewayProblems(b,CO);assert.ok(p.some(x=>/HSN/.test(x)));assert.ok(p.some(x=>/Party GSTIN/.test(x)));assert.ok(p.some(x=>/pincode/.test(x)))});
t('company GSTIN and pincode are required',()=>{
  const p=T.ewayProblems(BILL(),{...CO,gstin:'',pincode:'12'});assert.ok(p.some(x=>/GSTIN is missing/.test(x)));assert.ok(p.some(x=>/pincode is missing/.test(x)))});
t('no transport detail needed at or below the threshold',()=>{
  const b=BILL();b.total=T.EWB_THRESHOLD;assert.deepEqual(T.ewayProblems(b,CO),[])});
t('above the threshold a vehicle or transporter and a distance are needed',()=>{
  const b=BILL();b.total=T.EWB_THRESHOLD+1;const p=T.ewayProblems(b,CO);
  assert.ok(p.some(x=>/vehicle number or transporter/.test(x)));assert.ok(p.some(x=>/distance/.test(x)));
  b.eway={vehicleNo:'MH12AB1234',distance:320};assert.deepEqual(T.ewayProblems(b,CO),[])});
t('inter-state: IGST carries the rate and CGST/SGST are zero; state codes come from the GSTINs',()=>{
  const j=T.ewayBill(BILL(),CO);assert.strictEqual(j.fromStateCode,27);assert.strictEqual(j.toStateCode,29);
  assert.strictEqual(j.itemList[0].igstRate,18);assert.strictEqual(j.itemList[0].cgstRate,0);assert.strictEqual(j.itemList[0].sgstRate,0)});
t('intra-state: CGST and SGST are half the rate each',()=>{
  const b=BILL();b.inter=false;b.gstin='27AAACS9999F1Z5';b.cgst=90;b.sgst=90;b.igst=0;const j=T.ewayBill(b,CO);
  assert.strictEqual(j.itemList[0].cgstRate,9);assert.strictEqual(j.itemList[0].sgstRate,9);assert.strictEqual(j.itemList[0].igstRate,0)});
t('unregistered party is sent as URP; vehicle number is cleaned',()=>{
  const b=BILL();b.gstin='';b.inter=false;b.eway={vehicleNo:' mh 12 ab 1234 ',distance:'40.6',transMode:'1'};
  const j=T.ewayBill(b,CO);assert.strictEqual(j.toGstin,'URP');assert.strictEqual(j.vehicleNo,'MH12AB1234');assert.strictEqual(j.transDistance,'41')});
t('file: ready bills are included; bills with problems are listed with reasons, not dropped silently',()=>{
  const good=BILL(),bad=BILL();bad.no='INV-0008';bad.lines[0].hsn='';
  const f=T.ewayFile([good,bad],CO);assert.strictEqual(f.included,1);assert.strictEqual(f.skipped.length,1);assert.strictEqual(f.skipped[0].no,'INV-0008');
  assert.strictEqual(f.json.billLists.length,1);assert.ok(f.json.version)});
t('every field the portal bulk file expects is present on each bill',()=>{
  const keys=['supplyType','subSupplyType','docType','docNo','docDate','fromGstin','fromTrdName','fromAddr1','fromPlace','fromPincode','actFromStateCode','fromStateCode','toGstin','toTrdName','toAddr1','toPlace','toPincode','actToStateCode','toStateCode','transactionType','totalValue','cgstValue','sgstValue','igstValue','cessValue','totInvValue','transporterId','transporterName','transDocNo','transDocDate','transMode','transDistance','vehicleNo','vehicleType','itemList'];
  const j=T.ewayBill(BILL(),CO);keys.forEach(k=>assert.ok(k in j,'missing '+k));
  ['productName','hsnCode','quantity','qtyUnit','taxableAmount','cgstRate','sgstRate','igstRate'].forEach(k=>assert.ok(k in j.itemList[0],'item missing '+k))});

// ---- payables (what we owe suppliers)
const PO=[{supplier:'Gopal',status:'received',lines:[{received:10,rate:100,gst:18}],payments:[{amount:500}]},
          {supplier:'Gopal',status:'partial',lines:[{received:5,rate:200,gst:5}],payments:[]},
          {supplier:'Zed',status:'cancelled',lines:[{received:9,rate:999,gst:0}],payments:[]},
          {supplier:'Beta',status:'received',lines:[{received:1,rate:50,gst:0}],payments:[{amount:50}]}];
t('payable includes GST and nothing is owed on cancelled orders',()=>{
  near(T.purchaseTotal(PO[0]),1180,'10 x 100 + 18%');near(T.purchaseTotal(PO[2]),0,'cancelled')});
t('payables by supplier: balance after payments, largest first, fully paid suppliers left out',()=>{
  const p=T.payables(PO);assert.deepEqual(p.map(x=>x.supplier),['Gopal']);
  near(p[0].balance,1180-500+1050,'Gopal owes 1730');near(p[0].paid,500,'paid')});

// ---- palettes
t('every colour palette defines every colour, as valid hex, and they differ',()=>{
  const keys=['pri','pri2','bg','head'];const hex=/^#[0-9a-f]{6}$/i;
  Object.values(T.PALETTES).forEach(p=>keys.forEach(k=>assert.ok(hex.test(p[k]),p.name+' '+k)));
  const primaries=Object.values(T.PALETTES).map(p=>p.pri);assert.strictEqual(new Set(primaries).size,primaries.length)});

console.log(`\n${pass} discount, offer, direct product, e-way, payables and palette tests passed`);
