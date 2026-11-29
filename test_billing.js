const fs=require('fs'),vm=require('vm'),assert=require('assert');
const js=fs.readFileSync('app.js','utf8');
const grab=(a,b)=>{const i=js.indexOf(a),j=js.indexOf(b,i);if(i<0||j<0)throw new Error('marker '+a);return js.slice(i,j)};
const helpers=grab('const rnd=n=>','const canCreateCh=');     // rnd, comps, needOf, pend
const billing=grab('const money=n=>','const billBadge=');      // money, splits, tax, lines, totals, payments
const ctx={me:{name:'Asha',uid:'u1'},items:[],company:{}};
vm.createContext(ctx);
vm.runInContext(`me={name:'Asha',uid:'u1'};${helpers}\n${billing}\nglobalThis.T={money,splitByRatio,taxOf,isInterState,stateCode,billLinesFor,billTotals,paidOf,balanceOf,payStatusOf};`,ctx);
const {money,splitByRatio,taxOf,isInterState,stateCode,billLinesFor,billTotals,paidOf,balanceOf,payStatusOf}=ctx.T;
const near=(a,b,msg)=>assert.ok(Math.abs(a-b)<0.0001,`${msg}: expected ${b}, got ${a}`);
let pass=0;const t=(n,f)=>{f();pass++;console.log('ok  '+n)};
const ITEMS={A:{id:'A',name:'Item A',rate:100,gst:18,hsn:'1001',unit:'pcs'},B:{id:'B',name:'Item B',rate:300,gst:5,hsn:'2002',unit:'pcs'}};

t('split is paise-exact: 100 over three equal weights',()=>{
  assert.deepEqual(splitByRatio(100,[1,1,1]),[33.34,33.33,33.33])});
t('split by ratio gives proportional shares',()=>{
  assert.deepEqual(splitByRatio(800,[200,600]),[200,600])});
t('split with all-zero weights divides equally',()=>{
  assert.deepEqual(splitByRatio(10,[0,0]),[5,5])});
t('split always adds up to the total (1000 random cases)',()=>{
  for(let k=0;k<1000;k++){
    const n=1+Math.floor(Math.random()*6),w=Array.from({length:n},()=>Math.random()*500),tot=money(Math.random()*100000);
    const parts=splitByRatio(tot,w);
    assert.strictEqual(Math.round(parts.reduce((a,b)=>a+b,0)*100),Math.round(tot*100),`case ${k}`);
    parts.forEach(p=>assert.ok(p>=0,'non-negative'));
  }});

t('state code comes from the first two GSTIN digits',()=>{
  assert.strictEqual(stateCode('29ABCDE1234F1Z5'),'29');assert.strictEqual(stateCode(''),'')});
t('inter-state only when both GSTINs are present and differ',()=>{
  assert.strictEqual(isInterState('29AAAAA0000A1Z5','27BBBBB0000B1Z5'),true);
  assert.strictEqual(isInterState('29AAAAA0000A1Z5','29BBBBB0000B1Z5'),false);
  assert.strictEqual(isInterState('29AAAAA0000A1Z5',''),false);
  assert.strictEqual(isInterState('',''),false)});
t('intra-state tax is split into CGST and SGST',()=>{
  const x=taxOf(100,18,false);near(x.cgst,9,'cgst');near(x.sgst,9,'sgst');near(x.igst,0,'igst')});
t('odd paisa in intra-state tax goes to SGST, so the halves add up',()=>{
  const x=taxOf(100.10,5,false);near(x.cgst,2.50,'cgst');near(x.sgst,2.51,'sgst');near(x.cgst+x.sgst,5.01,'sum')});
t('inter-state tax is all IGST',()=>{
  const x=taxOf(100,18,true);near(x.igst,18,'igst');near(x.cgst+x.sgst,0,'no cgst/sgst')});

t('item line: qty x rate, GST and amount',()=>{
  const r=billLinesFor([{kind:'item',ref:'A',code:'A',name:'Item A',out:5,billed:0,returned:0}],[{qty:2,rate:''}],ITEMS,false);
  const l=r.lines[0];near(l.taxable,200,'taxable');near(l.cgst,18,'cgst');near(l.sgst,18,'sgst');near(l.amount,236,'amount');
  assert.deepEqual(r.used,[{li:0,q:2}])});
t('item line: a typed rate overrides the item rate',()=>{
  const r=billLinesFor([{kind:'item',ref:'A',code:'A',name:'Item A',out:5,billed:0,returned:0}],[{qty:1,rate:'90'}],ITEMS,false);
  near(r.lines[0].taxable,90,'taxable')});
t('product: amount splits by standard rate of each component',()=>{
  const l={kind:'product',code:'P',name:'Kit',out:2,billed:0,returned:0,comp:[{item:'A',qty:1},{item:'B',qty:1}]};
  const r=billLinesFor([l],[{qty:2,amt:''}],ITEMS,false);
  near(r.lines[0].taxable,200,'A taxable (2 x 100 standard)');near(r.lines[1].taxable,600,'B taxable (2 x 300 standard)');
  assert.strictEqual(r.lines[0].qty,2);assert.strictEqual(r.lines[1].qty,2)});
t('product: typed product amount is split by the same ratio',()=>{
  const l={kind:'product',code:'P',name:'Kit',out:1,billed:0,returned:0,comp:[{item:'A',qty:1},{item:'B',qty:1}]};
  const r=billLinesFor([l],[{qty:1,amt:'500'}],ITEMS,false);
  near(r.lines[0].taxable+r.lines[1].taxable,500,'total');near(r.lines[0].taxable,125,'A share');near(r.lines[1].taxable,375,'B share')});
t('product: fixing one component re-splits the rest so the total holds',()=>{
  const l={kind:'product',code:'P',name:'Kit',out:1,billed:0,returned:0,comp:[{item:'A',qty:1},{item:'B',qty:1}]};
  const r=billLinesFor([l],[{qty:1,amt:'800',comp:['500','']}],ITEMS,false);
  near(r.lines[0].taxable,500,'fixed A');near(r.lines[1].taxable,300,'B takes the rest');near(r.lines[0].taxable+r.lines[1].taxable,800,'total')});
t('product: fixed components larger than the product amount are rejected',()=>{
  const l={kind:'product',code:'P',name:'Kit',out:1,billed:0,returned:0,comp:[{item:'A',qty:1},{item:'B',qty:1}]};
  assert.throws(()=>billLinesFor([l],[{qty:1,amt:'100',comp:['150','']}],ITEMS,false),/more than the product amount/)});
t('product: all components fixed but not adding up is rejected',()=>{
  const l={kind:'product',code:'P',name:'Kit',out:1,billed:0,returned:0,comp:[{item:'A',qty:1},{item:'B',qty:1}]};
  assert.throws(()=>billLinesFor([l],[{qty:1,amt:'800',comp:['100','100']}],ITEMS,false),/add to 200/)});
t('cannot bill more than the pending quantity',()=>{
  const l={kind:'item',ref:'A',code:'A',name:'Item A',out:10,billed:4,returned:0};
  assert.throws(()=>billLinesFor([l],[{qty:7}],ITEMS,false),/only 6 pending/);
  const ok=billLinesFor([l],[{qty:6}],ITEMS,false);assert.strictEqual(ok.used[0].q,6)});
t('pending quantity counts returns as well as billed',()=>{
  const l={kind:'item',ref:'A',code:'A',name:'Item A',out:10,billed:3,returned:2};
  assert.throws(()=>billLinesFor([l],[{qty:6}],ITEMS,false),/only 5 pending/)});
t('lines with no quantity are skipped',()=>{
  const l={kind:'item',ref:'A',code:'A',name:'Item A',out:10,billed:0,returned:0};
  const r=billLinesFor([l],[{qty:''}],ITEMS,false);assert.strictEqual(r.lines.length,0);assert.strictEqual(r.used.length,0)});

t('totals: whole-rupee bill has no round-off',()=>{
  const tot=billTotals([{taxable:100,cgst:9,sgst:9,igst:0}]);near(tot.total,118,'total');near(tot.roundOff,0,'round off')});
t('totals: round-off brings the bill to a whole rupee',()=>{
  const tot=billTotals([{taxable:100.4,cgst:9.03,sgst:9.04,igst:0}]);near(tot.grand,118.47,'grand');near(tot.total,118,'total');near(tot.roundOff,-0.47,'round off')});

t('payments: unpaid, part paid, paid',()=>{
  const b={total:118,payments:[],cancelled:false};
  assert.strictEqual(payStatusOf(b),'unpaid');
  b.payments=[{amount:50}];assert.strictEqual(payStatusOf(b),'partial');near(balanceOf(b),68,'balance');
  b.payments=[{amount:50},{amount:68}];assert.strictEqual(payStatusOf(b),'paid');near(balanceOf(b),0,'balance')});
t('payments: reversing one puts the bill back to part paid',()=>{
  const b={total:118,payments:[{amount:50},{amount:68}],cancelled:false};
  b.payments=b.payments.filter((_,i)=>i!==1);assert.strictEqual(payStatusOf(b),'partial')});
t('payments: cancelled bills report cancelled',()=>{
  assert.strictEqual(payStatusOf({total:10,payments:[],cancelled:true}),'cancelled')});
t('payments: decimal amounts do not drift',()=>{
  const b={total:0.3,payments:[{amount:0.1},{amount:0.2}]};near(paidOf(b),0.3,'paid');assert.strictEqual(payStatusOf(b),'paid')});
console.log(`\n${pass} billing tests passed`);
