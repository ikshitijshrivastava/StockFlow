const fs=require('fs'),vm=require('vm'),assert=require('assert');
const js=fs.readFileSync('app.js','utf8');
const grab=(a,b)=>{const i=js.indexOf(a),j=js.indexOf(b,i);if(i<0||j<0)throw new Error('marker '+a+' / '+b);return js.slice(i,j)};
const modsSrc=grab('const MODS={','const $=s=>');             // catalogue + helpers
const helpSrc=grab('const rnd=n=>','const canCreateCh=');        // rnd, comps, needOf, pend
const balSrc=grab('function balances(){','function stockView(){'); // balances + avail
const auditSrc=grab('const auditRec=','const auditTo=');
const ctx={me:{name:'Asha',uid:'u1'},stock:[],items:[],whs:[],orgId:'o1'};
vm.createContext(ctx);
vm.runInContext(modsSrc+helpSrc+balSrc+auditSrc+`
globalThis.T={MODS,fullMods,depsOf,reqAll,rnd,comps,needOf,pend,balances,avail,auditRec};`,ctx);
vm.runInContext("me={name:'Asha',uid:'u1'}",ctx);
const {MODS,fullMods,depsOf,reqAll,comps,needOf,pend,balances,avail,auditRec}=ctx.T;
let pass=0;const t=(n,f)=>{f();pass++;console.log('ok  '+n)};

t('enabling Sales also enables Inventory and Warehouse',()=>{
  const m=fullMods(['sales']);assert.deepEqual([m.sales,m.inventory,m.warehouse],[true,true,true]);assert.strictEqual(m.billing,false)});
t('enabling Billing needs Sales, Inventory and Warehouse',()=>{
  const m=fullMods(['billing']);assert.strictEqual(m.billing,true);assert.strictEqual(m.sales,true);assert.strictEqual(m.inventory,true);assert.strictEqual(m.warehouse,true);assert.strictEqual(m.purchase,false)});
t('disabling Sales also turns off Billing',()=>{assert.ok(depsOf('sales').has('billing'))});
t('disabling Inventory turns off everything that depends on it',()=>{
  const s=depsOf('inventory');['inventory','sales','billing','purchase'].forEach(k=>assert.ok(s.has(k),k));
  assert.ok(!s.has('warehouse'))});
t('disabling Warehouse turns off Inventory and its dependents',()=>{
  const s=depsOf('warehouse');['warehouse','inventory','sales'].forEach(k=>assert.ok(s.has(k),k))});
t('Reports has no dependencies either way',()=>{assert.deepEqual([...depsOf('reports')],['reports'])});
t('every catalogue dependency refers to a real module',()=>{
  Object.values(MODS).forEach(m=>m.requires.forEach(r=>assert.ok(MODS[r],r)))});

t('kit (product) explodes into components for stock',()=>{
  const lines=[{kind:'product',out:2,comp:[{item:'A',qty:2},{item:'B',qty:3}]}];
  assert.deepEqual(needOf(lines),{A:4,B:6})});
t('items on lines aggregate into one requirement',()=>{
  assert.deepEqual(needOf([{kind:'item',ref:'A',out:5},{kind:'item',ref:'A',out:2}]),{A:7})});
t('pending = out - billed - returned',()=>{
  assert.strictEqual(pend({out:10,billed:4,returned:3}),3);assert.strictEqual(pend({out:10}),10)});
t('availability = in + return - out - damage',()=>{
  vm.runInContext("stock=[{wh:'W',item:'A',type:'in',qty:10},{wh:'W',item:'A',type:'out',qty:4},{wh:'W',item:'A',type:'damage',qty:1},{wh:'W',item:'A',type:'return',qty:2}]",ctx);
  assert.strictEqual(avail(balances()['W|A']),7);assert.strictEqual(avail(undefined),0)});
t('audit record has exactly the keys the rules allow',()=>{
  const r=auditRec('Created','Challan','CH-0001','x');
  assert.deepEqual(Object.keys(r).sort(),['action','at','by','detail','entity','ref','uid']);
  assert.strictEqual(r.by,'Asha');assert.strictEqual(r.uid,'u1')});
t('audit detail is capped at 300 characters',()=>{assert.strictEqual(auditRec('a','b','c','x'.repeat(999)).detail.length,300)});
console.log(`\n${pass} logic tests passed`);
