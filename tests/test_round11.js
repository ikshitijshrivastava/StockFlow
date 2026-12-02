const fs=require('fs'),vm=require('vm'),assert=require('assert');
const js=fs.readFileSync('app.js','utf8');
const grab=(a,b)=>{const i=js.indexOf(a),j=js.indexOf(b,i);if(i<0||j<0)throw new Error('marker '+a);return js.slice(i,j)};
const pure11=grab('/*PURE11-BEGIN*/','/*PURE11-END*/');
const ctx={};vm.createContext(ctx);
vm.runInContext(pure11+'\nglobalThis.T={parseItemRows,itemDisplay,mapItemHeaders,itemLabelsOrDefault,mergeLabels,blankText,numOf,itemIdOf,ITEM_HEADERS};',ctx);
const T=ctx.T;
let pass=0;const t=(n,f)=>{f();pass++;console.log('ok  '+n)};
const HDR=["code","name1","name2","name3","name4","unit","HSN","GST%","GST effective from"];
const LAB=["","Brand","Product","Variant","Size","","","",""];
t('fixed headers are accepted in the required order (without item rate)',()=>{
  const r=T.parseItemRows([HDR,LAB,["ITM1","Sunrise","Solar panel","540W","-","pcs","8541",5,"2025-09-22"]]);
  assert.strictEqual(r.ok,true);assert.deepEqual(r.errors,[]);
  assert.strictEqual(r.items[0].name1,'Sunrise');assert.strictEqual(r.items[0].hsn,'8541');assert.strictEqual(r.items[0].gst,5);assert.strictEqual(r.items[0].gstFrom,'2025-09-22')});
t('headers are matched by name, so columns can be in any order',()=>{
  const h=["GST effective from","HSN","code","unit","GST%","name1","name2","name3","name4"];
  const r=T.parseItemRows([h,[],["2025-09-22","8541","ITM1","pcs",12,"A","B","C","D"]]);
  assert.strictEqual(r.items[0].code,'ITM1');assert.strictEqual(r.items[0].gst,12);assert.strictEqual(r.items[0].name4,'D')});
t('a missing fixed header is reported by name, and no items are read',()=>{
  const r=T.parseItemRows([["code","name1","name2","name3","name4","unit","HSN"],LAB,["ITM1","a","b","c","d","pcs","1"]]);
  assert.strictEqual(r.ok,false);assert.match(r.errors[0],/GST%/)});
t('the upload needs both header rows',()=>{
  const r=T.parseItemRows([HDR]);assert.strictEqual(r.ok,false);assert.match(r.errors[0],/caption row/)});
t('row 2 labels are accepted as final; blank label cells keep the default',()=>{
  const r=T.parseItemRows([HDR,["","Brand","","Variant","Size","","","",""],["ITM1","a","b","c","d","pcs","1",5,""]]);
  assert.deepEqual(r.labels,['Brand',null,'Variant','Size',null,null,null,null]);
  assert.deepEqual(T.itemLabelsOrDefault(r.labels),['Brand','Name 2','Variant','Size','Name 5','Name 6','Name 7','Name 8'])});
t('no labels in row 2: nothing is changed',()=>{
  const r=T.parseItemRows([HDR,["","","","","","","","",""],["ITM1","a","b","c","d","pcs","1",5,""]]);assert.strictEqual(r.labels,null)});
t('a labels row merges with current labels: blanks keep what is there',()=>{
  assert.deepEqual(T.mergeLabels(['Brand','Product','Variant','Size'],['Make',null,null,'Capacity']),['Make','Product','Variant','Capacity','Name 5','Name 6','Name 7','Name 8'])});
t('blank text cells are saved as "-" (name parts, unit, HSN)',()=>{
  const r=T.parseItemRows([HDR,LAB,["ITM1","",  "Solar","","","","",12,""]]);
  const i=r.items[0];assert.strictEqual(i.name1,'-');assert.strictEqual(i.name3,'-');assert.strictEqual(i.unit,'-');assert.strictEqual(i.hsn,'-');
  assert.strictEqual(i.name,'Solar')});
t('the display name joins the real name parts and leaves out "-"',()=>{
  assert.strictEqual(T.itemDisplay({name1:'Sunrise',name2:'Solar panel',name3:'-',name4:'540W'}),'Sunrise Solar panel 540W');
  assert.strictEqual(T.itemDisplay({name1:'-',name2:'-',name3:'-',name4:'-',code:'ITM9'}),'ITM9');
  assert.strictEqual(T.itemDisplay({name:'Old item'}),'Old item')});
t('a blank GST is saved as 0, with a note',()=>{
  const r=T.parseItemRows([HDR,LAB,["ITM1","a","b","c","d","pcs","1","","" ]]);
  assert.strictEqual(r.items[0].gst,0);assert.ok(r.warnings.some(w=>/GST% blank/.test(w)))});
t('a GST value that is not a number skips that row with a note',()=>{
  const r=T.parseItemRows([HDR,LAB,["ITM1","a","b","c","d","pcs","1","abc",""],["ITM2","a","b","c","d","pcs","1",18,""]]);
  assert.strictEqual(r.items.length,1);assert.strictEqual(r.items[0].code,'ITM2');assert.ok(r.warnings.some(w=>/ITM1/.test(w)))});
t('rows without a code are skipped with a note; fully empty rows are ignored silently',()=>{
  const r=T.parseItemRows([HDR,LAB,["","a","b","c","d","pcs","1",18,""],[],["ITM2","a","b","c","d","pcs","1",18,""]]);
  assert.strictEqual(r.items.length,1);assert.strictEqual(r.warnings.length,1)});
t('item codes are matched the same way the app saves them (upper case, no spaces)',()=>{
  assert.strictEqual(T.itemIdOf(' itm 01/a '),'ITM-01-A');
  const r=T.parseItemRows([HDR,LAB,["itm 01","a","b","c","d","pcs","1",18,""]]);assert.strictEqual(r.items[0].id,'ITM-01')});
t('an empty file gives a clear message',()=>{
  assert.strictEqual(T.parseItemRows([HDR,LAB]).ok,false)});
console.log(`\n${pass} item upload format tests passed`);
