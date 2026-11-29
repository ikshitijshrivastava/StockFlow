const fs=require('fs'),vm=require('vm'),assert=require('assert');
const js=fs.readFileSync('app.js','utf8');
const grab=(a,b)=>{const i=js.indexOf(a),j=js.indexOf(b,i);if(i<0||j<0)throw new Error('marker '+a);return js.slice(i,j)};
const pure13=grab('/*PURE13-BEGIN*/','/*PURE13-END*/');
const ctx={};vm.createContext(ctx);
vm.runInContext(pure13+'\nglobalThis.T={fzNorm,fzLev,fuzzyScore,voucherScore,buildVouchers,searchVouchers};',ctx);
const T=ctx.T;
let pass=0;const t=(n,f)=>{f();pass++;console.log('ok  '+n)};
const near=(a,b,m)=>assert.ok(a>=b,`${m}: ${a} < ${b}`);

t('normalise: case, accents and punctuation do not matter',()=>{
  assert.strictEqual(T.fzNorm('  Shrée-Solar, INV/0012 '),'shree solar inv 0012')});
t('exact text scores 1',()=>{assert.strictEqual(T.fuzzyScore('Shree Solar','Shree Solar Synergy'),1)});
t('a typo still matches a word (shre -> shree)',()=>{near(T.fuzzyScore('shre solar','Shree Solar'),0.8,'typo')});
t('a missing letter still matches (solr -> solar)',()=>{near(T.fuzzyScore('solr','Solar panel'),0.7,'missing letter')});
t('a partial word matches (sol -> solar) strongly',()=>{near(T.fuzzyScore('sol','Solar panel'),0.9,'partial')});
t('word order does not matter',()=>{near(T.fuzzyScore('panel solar','Solar panel 540W'),0.95,'order')});
t('a phrase that appears as one run of text scores full marks (panel 540 in Sunrise Panel 540W)',()=>{near(T.fuzzyScore('panel 540','Sunrise Panel 540W'),0.99,'phrase')});
t('unrelated text scores low',()=>{assert.ok(T.fuzzyScore('invoice','Sunrise Panel')<0.5)});
t('short words must match exactly (ab does not match abc by typo)',()=>{assert.strictEqual(T.fzLev('ab','ac',0),1);assert.ok(T.fuzzyScore('ab','abc')>=0.9);assert.strictEqual(T.fuzzyScore('ac','abc'),0)});
t('edit distance stops early and reports a number above the limit',()=>{assert.strictEqual(T.fzLev('abcdef','uvwxyz',1),2)});

const V=()=>T.buildVouchers(
  [{id:'c1',no:'CH-0001',party:'Sri Solar Traders',date:'2026-11-02',status:'dispatched',lines:[{code:'ITM001',name:'Sunrise Panel 540W'}]},
   {id:'c2',no:'CH-0002',party:'Acme Retail',date:'2026-11-05',status:'verified',lines:[{code:'ITM004',name:'ACDB Single Phase'}]}],
  [{id:'b1',no:'INV-0007',party:'Sri Solar Traders',gstin:'27AAACS1234F1Z5',date:'2026-11-12',total:1180,challanNos:['CH-0001'],lines:[{code:'ITM001',name:'Sunrise Panel 540W'}]}],
  [{id:'p1',no:'PUR-0004',supplier:'Gopal Traders',date:'2026-11-01',value:5000,invoiceNo:'GT/2026/0412',lines:[{code:'ITM004',name:'ACDB Single Phase'}]}]);

t('a voucher number finds that voucher first',()=>{
  const r=T.searchVouchers('INV-0007',V());assert.strictEqual(r[0].id,'b1');assert.strictEqual(r[0].score,100)});
t('a voucher number typed loosely still finds it',()=>{
  const r=T.searchVouchers('inv 0007',V());assert.strictEqual(r[0].id,'b1')});
t('a voucher number with one wrong digit still finds it',()=>{
  const r=T.searchVouchers('CH-0002',V());assert.strictEqual(r[0].id,'c2');
  const typo=T.searchVouchers('CH-0022',V());assert.strictEqual(typo[0].id,'c2','CH-0022 is one digit from CH-0002 and should rank first');assert.ok(typo[0].score>typo[1].score)});
t('a misspelt party name finds the vouchers for that party',()=>{
  const r=T.searchVouchers('sri solr tradrs',V());assert.ok(r.length>=1);assert.strictEqual(r[0].party,'Sri Solar Traders')});
t('a supplier invoice number finds the purchase',()=>{
  const r=T.searchVouchers('GT/2026/0412',V());assert.strictEqual(r[0].id,'p1')});
t('an item name finds every voucher that has it',()=>{
  const ids=T.searchVouchers('sunrise panel',V()).map(x=>x.id);assert.ok(ids.includes('c1')&&ids.includes('b1'));assert.ok(!ids.includes('p1'))});
t('a GSTIN fragment finds the bill',()=>{
  assert.strictEqual(T.searchVouchers('27AAACS1234',V())[0].id,'b1')});
t('an empty or blank query returns nothing',()=>{
  assert.deepEqual(T.searchVouchers('',V()),[]);assert.deepEqual(T.searchVouchers('   ',V()),[])});
t('nonsense returns nothing',()=>{assert.deepEqual(T.searchVouchers('zzqxw',V()),[])});
t('results carry the kind, number, party, date, status and amount',()=>{
  const r=T.searchVouchers('INV-0007',V())[0];
  assert.strictEqual(r.kind,'bill');assert.strictEqual(r.amount,1180);assert.strictEqual(r.date,'2026-11-12');assert.strictEqual(r.status,'');});
t('exact matches rank above loose matches',()=>{
  const vs=[{kind:'bill',id:'x',no:'B1',party:'Solar',fields:{no:'B1',party:'Solar',all:'Solar'}},
            {kind:'bill',id:'y',no:'B2',party:'Solaris Hub',fields:{no:'B2',party:'Solaris Hub',all:'Solaris Hub'}}];
  const r=T.searchVouchers('solar',vs);assert.strictEqual(r[0].id,'x')});
t('the limit is respected',()=>{
  const many=Array.from({length:50},(_,i)=>({kind:'bill',id:'b'+i,no:'INV-'+i,party:'Same party',date:'2026-11-01',fields:{no:'INV-'+i,party:'Same party',all:'Same party'}}));
  assert.strictEqual(T.searchVouchers('same party',many,10).length,10)});
t('fast on a large book: 5,000 vouchers in well under a second',()=>{
  const big=Array.from({length:5000},(_,i)=>({kind:'bill',id:'b'+i,no:'INV-'+String(i).padStart(5,'0'),party:'Party '+(i%300),date:'2026-11-01',
    fields:{no:'INV-'+String(i).padStart(5,'0'),party:'Party '+(i%300),lines:'Item '+(i%50),all:'Party '+(i%300)+' Item '+(i%50)}}));
  const t0=Date.now();T.searchVouchers('party 17 itm',big);assert.ok(Date.now()-t0<1000,'took '+(Date.now()-t0)+'ms')});

console.log(`\n${pass} fuzzy voucher search tests passed`);
