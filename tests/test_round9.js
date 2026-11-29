const fs=require('fs'),vm=require('vm'),assert=require('assert');
const js=fs.readFileSync('app.js','utf8');
const grab=(a,b)=>{const i=js.indexOf(a),j=js.indexOf(b,i);if(i<0||j<0)throw new Error('marker '+a);return js.slice(i,j)};
const helpers=grab('const rnd=n=>','const canCreateCh=');
const billing=grab('const money=n=>','const itemsById=');
const pure4=grab('/*PURE4-BEGIN*/','/*PURE4-END*/');
const pure9=grab('/*PURE9-BEGIN*/','/*PURE9-END*/');
const ctx={};vm.createContext(ctx);
vm.runInContext(`me={name:'Asha',uid:'u1'};${helpers}\n${billing}\n${pure4}\n${pure9}\nglobalThis.T={exClass,EX_KINDS,ewayPending,PALETTES,EWB_THRESHOLD,ewayProblems};`,ctx);
const T=ctx.T;
let pass=0;const t=(n,f)=>{f();pass++;console.log('ok  '+n)};

// ---- exception colours: each kind gets its own colour; nothing is left uncoloured
const EXA=t=>({type:t,reason:'r',by:'a',approver:'a',at:1});
t('stock shortages (out beyond availability and dispatch short) are amber',()=>{
  assert.strictEqual(T.exClass(EXA('Stock out beyond availability')),'ex-short');
  assert.strictEqual(T.exClass(EXA('Dispatch with short stock')),'ex-short')});
t('receiving over the order is blue',()=>{assert.strictEqual(T.exClass(EXA('Receive more than ordered')),'ex-over')});
t('bill beyond the challan is violet, direct bill is pink, deletions are red',()=>{
  assert.strictEqual(T.exClass(EXA('Bill beyond challan')),'ex-bill');
  assert.strictEqual(T.exClass(EXA('Direct bill (no challan)')),'ex-direct');
  assert.strictEqual(T.exClass(EXA('Delete item that has history')),'ex-del');
  assert.strictEqual(T.exClass(EXA('Delete warehouse that has history')),'ex-del')});
t('an unknown exception kind still gets a colour; no exception gets none',()=>{
  assert.strictEqual(T.exClass(EXA('Something new')),'ex-other');assert.strictEqual(T.exClass(null),'')});
t('every exception kind has its own distinct class',()=>{
  const cls=T.EX_KINDS.map(k=>k.cls);assert.strictEqual(new Set(cls).size,cls.length)});

// ---- e-way: bills waiting for an e-way bill number
const CO={name:'Sri',gstin:'27AAACS1234F1Z5',addr:'x',place:'Pune',pincode:'411001'};
const B=(o)=>Object.assign({no:'INV-1',date:'2026-10-12',party:'P',gstin:'',addr:'a',toPlace:'Blr',toPincode:'560001',taxable:1,cgst:0,sgst:0,igst:0,total:60000,inter:false,
  lines:[{name:'x',hsn:'1512',qty:1,unit:'pcs',taxable:1,gst:5}],eway:{vehicleNo:'MH12AB1234',distance:10},cancelled:false},o);
t('above the threshold with no e-way number: pending',()=>{
  const p=T.ewayPending([B({})],CO);assert.strictEqual(p.length,1);assert.strictEqual(p[0].bill.no,'INV-1')});
t('a recorded e-way number takes the bill out of pending',()=>{
  assert.strictEqual(T.ewayPending([B({eway:{vehicleNo:'MH12AB1234',distance:10,ewbNo:'123456789012'}})],CO).length,0)});
t('at or below the threshold nothing is pending',()=>{
  assert.strictEqual(T.ewayPending([B({total:T.EWB_THRESHOLD})],CO).length,0)});
t('cancelled bills are never pending',()=>{assert.strictEqual(T.ewayPending([B({cancelled:true})],CO).length,0)});
t('pending bills list what is still missing',()=>{
  const p=T.ewayPending([B({eway:{}})],CO);assert.ok(p[0].problems.some(x=>/vehicle number or transporter/.test(x)))});
t('pending bills are listed oldest first',()=>{
  const p=T.ewayPending([B({no:'B',date:'2026-10-20'}),B({no:'A',date:'2026-10-01'})],CO);assert.deepEqual(p.map(x=>x.bill.no),['A','B'])});

// ---- palettes: complete, distinct, and readable
const lum=h=>{const c=[1,3,5].map(i=>parseInt(h.substr(i,2),16)/255).map(v=>v<=0.03928?v/12.92:Math.pow((v+0.055)/1.055,2.4));return 0.2126*c[0]+0.7152*c[1]+0.0722*c[2]};
const cr=(a,b)=>{const x=lum(a),y=lum(b);return (Math.max(x,y)+0.05)/(Math.min(x,y)+0.05)};
const KEYS=['pri','pri2','bg','head','card','ink','mut','line','bad','ok','recv','pay','okbg','badbg','warnbg','warnink','chip'];
t('every palette defines every colour, as valid hex',()=>{
  const hex=/^#[0-9a-f]{6}$/i;
  Object.entries(T.PALETTES).forEach(([k,p])=>KEYS.forEach(key=>assert.ok(hex.test(p[key]),k+' '+key)))});
t('there are at least five full palettes, including a dark one',()=>{
  const ps=Object.values(T.PALETTES);assert.ok(ps.length>=5);assert.ok(ps.some(p=>lum(p.bg)<0.05))});
t('every palette: text is readable (4.5:1 or better) on its backgrounds',()=>{
  Object.entries(T.PALETTES).forEach(([k,p])=>{
    const pairs=[['ink/bg',p.ink,p.bg],['ink/card',p.ink,p.card],['mut/card',p.mut,p.card],['white/pri',"#ffffff",p.pri],
      ['recv/card',p.recv,p.card],['pay/card',p.pay,p.card],['ok/okbg',p.ok,p.okbg],['bad/badbg',p.bad,p.badbg],['warnink/warnbg',p.warnink,p.warnbg]];
    pairs.forEach(([n,a,b])=>assert.ok(cr(a,b)>=4.5,`${k} ${n} is ${cr(a,b).toFixed(2)}`));
  })});
const dist=(a,b)=>Math.hypot(...[1,3,5].map(i=>parseInt(a.substr(i,2),16)-parseInt(b.substr(i,2),16)));
t('receivables and payables are clearly different colours in every palette (RGB distance 120+)',()=>{
  Object.entries(T.PALETTES).forEach(([k,p])=>assert.ok(dist(p.recv,p.pay)>=120,k+' '+dist(p.recv,p.pay).toFixed(0)))});
t('primary colours differ between palettes (so each one is visibly different)',()=>{
  const ps=Object.values(T.PALETTES).map(p=>p.pri);assert.strictEqual(new Set(ps).size,ps.length)});

console.log(`\n${pass} exception colour, e-way pending and palette tests passed`);
