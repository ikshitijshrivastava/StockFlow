const fs=require('fs'),vm=require('vm'),assert=require('assert');
const js=fs.readFileSync('app.js','utf8');
const grab=(a,b)=>{const i=js.indexOf(a),j=js.indexOf(b,i);if(i<0||j<0)throw new Error('marker '+a);return js.slice(i,j)};
const helpers=grab('const rnd=n=>','const canCreateCh=');
const pure11=grab('/*PURE11-BEGIN*/','/*PURE11-END*/');
const pure12=grab('/*PURE12-BEGIN*/','/*PURE12-END*/');
const backup=grab('/*BACKUP-BEGIN*/','/*BACKUP-END*/');
const ctx={};vm.createContext(ctx);
vm.runInContext(`me={name:'a',uid:'u'};${helpers}\n${pure11}\n${pure12}\n${backup}\nglobalThis.T={parseItemRows,itemDisplay,itemLabelsOrDefault,mergeLabels,ITEM_HEADERS,parseStockRows,parseProductRows,bkStable,bkHashes,bkDiff,bkFile,bkRestore};`,ctx);
const T=ctx.T;
let pass=0;const t=(n,f)=>{f();pass++;console.log('ok  '+n)};
const H8=["code","name1","name2","name3","name4","name5","name6","name7","name8","unit","HSN","GST%","Rate excluding GST"];
const CAP=["","Brand","Product","Variant","Size","Colour","Material","Pack","Warranty",""];

t('the item format has eight name columns, all accepted',()=>{
  assert.deepEqual(H8.filter(h=>/^name/.test(h)).length,8);
  const r=T.parseItemRows([H8,CAP,["ITM1","a","b","c","d","e","f","g","h","pcs","8541",12,9500]]);
  assert.strictEqual(r.ok,true);assert.strictEqual(r.items[0].name8,'h');assert.strictEqual(r.items[0].name5,'e')});
t('captions for all eight names are read, blank ones kept',()=>{
  const r=T.parseItemRows([H8,CAP,["ITM1","a","b","c","d","e","f","g","h","pcs","1",5,1]]);
  assert.deepEqual(r.labels,[ 'Brand','Product','Variant','Size','Colour','Material','Pack','Warranty']);
  assert.strictEqual(T.itemLabelsOrDefault(r.labels)[7],'Warranty')});
t('name 2 to 8 are optional: a file with only name1 works and the rest become "-"',()=>{
  const r=T.parseItemRows([["code","name1","unit","HSN","GST%","Rate excluding GST"],["","Brand","","","","",""],["ITM1","Sunrise","pcs","8541",12,9500]]);
  assert.strictEqual(r.ok,true);assert.strictEqual(r.items[0].name2,'-');assert.strictEqual(r.items[0].name8,'-');assert.strictEqual(r.items[0].name,'Sunrise')});
t('the display name joins all filled parts and leaves out "-"',()=>{
  assert.strictEqual(T.itemDisplay({name1:'Sunrise',name2:'Panel',name3:'-',name8:'25yr'}),'Sunrise Panel 25yr');
  assert.strictEqual(T.itemDisplay({name1:'-',name2:'-',code:'ITM9'}),'ITM9')});
t('a missing required header is named, and no items are read',()=>{
  const r=T.parseItemRows([["code","name1","unit","HSN","GST%"],CAP,["ITM1","a","pcs","1",5]]);
  assert.strictEqual(r.ok,false);assert.match(r.errors[0],/Rate excluding GST/)});

const WHS=[{id:'w1',name:'Main godown'},{id:'w2',name:'Solar shed'}];
const ITEMS=[{id:'ITM001',code:'ITM001',name:'Sunrise panel'},{id:'ITM002',code:'ITM002',name:'Inverter 5kW'}];
t('opening stock: lines are matched by warehouse name or code and item code',()=>{
  const r=T.parseStockRows([["warehouse","item code","quantity"],["Main godown","itm001",25],["w2","ITM002",4]],ITEMS,WHS);
  assert.strictEqual(r.ok,true);assert.deepEqual(r.rows.map(x=>[x.wh,x.item,x.qty]),[['w1','ITM001',25],['w2','ITM002',4]])});
t('opening stock: an unknown warehouse or item is skipped with a note, not guessed',()=>{
  const r=T.parseStockRows([["warehouse","item code","quantity"],["Nowhere","ITM001",5],["Main godown","ITM999",5]],ITEMS,WHS);
  assert.strictEqual(r.ok,false);assert.strictEqual(r.warnings.length,2);assert.match(r.warnings[0],/Nowhere/)});
t('opening stock: quantity must be a number above zero',()=>{
  const r=T.parseStockRows([["warehouse","item code","quantity"],["Main godown","ITM001",0],["Main godown","ITM002","abc"],["Main godown","ITM002",3]],ITEMS,WHS);
  assert.strictEqual(r.rows.length,1);assert.strictEqual(r.warnings.length,2)});
t('opening stock: the same item in the same warehouse is added up',()=>{
  const r=T.parseStockRows([["warehouse","item code","quantity"],["Main godown","ITM001",10],["Main godown","ITM001",5]],ITEMS,WHS);
  assert.strictEqual(r.rows[0].qty,15)});
t('opening stock: missing column is named',()=>{
  assert.strictEqual(T.parseStockRows([["warehouse","quantity"],["x",1]],ITEMS,WHS).ok,false)});
t('products: rows with the same product code form one product',()=>{
  const r=T.parseProductRows([["product code","product name","item code","quantity per product"],
    ["KIT01","Breakfast kit","ITM001",1],["KIT01","","ITM002",2],["KIT02","Solo","ITM002",1]],ITEMS);
  assert.strictEqual(r.products.length,2);assert.strictEqual(r.products[0].name,'Breakfast kit');
  assert.deepEqual(r.products[0].lines,[{item:'ITM001',qty:1},{item:'ITM002',qty:2}])});
t('products: an unknown component is skipped; a product left with no lines is not created',()=>{
  const r=T.parseProductRows([["product code","product name","item code","quantity per product"],["KIT03","Ghost","ITM999",1],["KIT04","Real","ITM001",1]],ITEMS);
  assert.strictEqual(r.products.length,1);assert.strictEqual(r.products[0].code,'KIT04');assert.ok(r.warnings.some(w=>/KIT03/.test(w)))});
t('products: a product with no name uses its code',()=>{
  const r=T.parseProductRows([["product code","product name","item code","quantity per product"],["KIT05","","ITM001",1]],ITEMS);
  assert.strictEqual(r.products[0].name,'KIT05')});

t('backup: the same data gives the same text, whatever the key order',()=>{
  assert.strictEqual(T.bkStable({b:1,a:{d:2,c:[1,{y:1,x:2}]}}),T.bkStable({a:{c:[1,{x:2,y:1}],d:2},b:1}))});
t('backup: a changed document gets a different fingerprint',()=>{
  const a=T.bkHashes({'items/A':{rate:1}}),b=T.bkHashes({'items/A':{rate:2}});assert.notStrictEqual(a['items/A'],b['items/A'])});
t('backup: the incremental picks up changed and removed documents only',()=>{
  const prev=T.bkHashes({'items/A':{rate:1},'items/B':{rate:2},'items/C':{rate:3}});
  const d=T.bkDiff(prev,{'items/A':{rate:1},'items/B':{rate:9},'items/D':{rate:4}});
  assert.deepEqual(Object.keys(d.changed).sort(),['items/B','items/D']);assert.deepEqual(d.deleted.sort(),['items/C']);
  assert.ok(!('items/A' in d.changed))});
t('backup: restore needs a full backup to start from',()=>{
  const inc=T.bkFile('incremental','o1',{},[],5);assert.throws(()=>T.bkRestore(inc,[]),/FULL/)});
t('backup: restore applies incrementals in order, including removals',()=>{
  const full=T.bkFile('full','o1',{'items/A':{rate:1},'items/B':{rate:2}},[],100);
  const i1=T.bkFile('incremental','o1',{'items/A':{rate:5}},['items/B'],200);
  const i2=T.bkFile('incremental','o1',{'items/C':{rate:7}},[],300);
  assert.deepEqual(T.bkRestore(full,[i1,i2]),{'items/A':{rate:5},'items/C':{rate:7}})});
t('backup: an incremental from another organisation is refused',()=>{
  const full=T.bkFile('full','o1',{},[],100),inc=T.bkFile('incremental','o2',{},[],200);
  assert.throws(()=>T.bkRestore(full,[inc]),/another organisation/)});
t('backup: incrementals out of order are refused',()=>{
  const full=T.bkFile('full','o1',{},[],100),i1=T.bkFile('incremental','o1',{},[],300),i2=T.bkFile('incremental','o1',{},[],200);
  assert.throws(()=>T.bkRestore(full,[i1,i2]),/order/)});
t('backup: a chain of full plus incrementals rebuilds exactly the data (300 random histories)',()=>{
  for(let k=0;k<300;k++){
    let state={};const ids=['a','b','c','d','e'];let prev=null,now=1000,chain=[];
    const snap=()=>JSON.parse(JSON.stringify(state));
    for(let step=0;step<6;step++){
      ids.forEach(id=>{if(Math.random()<0.4)state['items/'+id]={rate:Math.floor(Math.random()*100)}});
      ids.forEach(id=>{if(Math.random()<0.1)delete state['items/'+id]});
      now+=10;
      if(step===0){prev=T.bkHashes(state);chain.push(T.bkFile('full','o1',snap(),[],now))}
      else{const d=T.bkDiff(prev,state);prev=d.manifest;chain.push(T.bkFile('incremental','o1',d.changed,d.deleted,now))}
    }
    const rebuilt=T.bkRestore(chain[0],chain.slice(1));
    assert.deepEqual(rebuilt,state,'history '+k)
  }});

console.log(`\n${pass} round 14 tests passed (eight names, bulk setup, backup and restore)`);
// the backup core inside the page must be identical to scripts/backup-lib.js (one source, two users)
{
  const shared=fs.readFileSync('scripts/backup-lib.js','utf8');
  const blockShared=shared.slice(shared.indexOf('/*BACKUP-BEGIN*/'),shared.indexOf('/*BACKUP-END*/')+'/*BACKUP-END*/'.length);
  assert.ok(js.includes(blockShared),'the page copy of the backup core differs from scripts/backup-lib.js');
  console.log('ok  the page and the scheduled backup use the same backup core');
}
