const fs=require('fs'),vm=require('vm'),assert=require('assert');
const js=fs.readFileSync('app.js','utf8');
const html=fs.readFileSync('index.html','utf8');
const grab=(a,b)=>{const i=js.indexOf(a),j=js.indexOf(b,i);if(i<0||j<0)throw new Error('marker '+a);return js.slice(i,j)};
const helpers=grab('const rnd=n=>','const canCreateCh=');
const billing=grab('const money=n=>','const billBadge=');
const pure2=grab('/*PURE2-BEGIN*/','/*PURE2-END*/');
const pure11=grab('/*PURE11-BEGIN*/','/*PURE11-END*/');
const pure13=grab('/*PURE13-BEGIN*/','/*PURE13-END*/');
const pure18=grab('/*PURE18-BEGIN*/','/*PURE18-END*/');
const ctx={};vm.createContext(ctx);
vm.runInContext(`me={name:'Asha',uid:'u1'};${helpers}\n${billing}\n${pure2}\n${pure11}\n${pure13}\n${pure18}\nglobalThis.T={findDupWarehouse,findDupItem,findDupStockMove,findDupChallan,findDupBill,findDupPO,findDupOffer,HELP_DOCS,searchHelpDocs,pruneActiveMap,checkLimitStatus};`,ctx);
const T=ctx.T;
let pass=0;const t=(n,f)=>{f();pass++;console.log('ok  '+n)};

t('duplicate warehouse is detected case-insensitively',()=>{
  const whs=[{id:'w1',name:'Main Godown',active:true},{id:'w2',name:'Old Shed',active:false}];
  assert.strictEqual(T.findDupWarehouse('main godown',whs).id,'w1');
  assert.strictEqual(T.findDupWarehouse('Old Shed',whs),null);
  assert.strictEqual(T.findDupWarehouse('New Yard',whs),null);
});
t('duplicate item is detected by code or exact display name, ignoring the item being edited',()=>{
  const its=[{id:'ITM001',code:'ITM001',name:'Zinc Spray 500ml',active:true}];
  assert.strictEqual(T.findDupItem('itm001','Other',its,null).id,'ITM001');
  assert.strictEqual(T.findDupItem('ITM999','zinc spray 500ml',its,null).id,'ITM001');
  assert.strictEqual(T.findDupItem('ITM001','Zinc Spray 500ml',its,'ITM001'),null);
});
t('duplicate stock movement is detected by matching ref or same qty within 24 hours',()=>{
  const now=1000000000;
  const st=[{wh:'w1',item:'ITM001',type:'in',qty:10,ref:'INV-55',at:now-3600000}];
  assert.ok(T.findDupStockMove({wh:'w1',item:'ITM001',type:'in',qty:5,ref:'inv 55'},st,now));
  assert.strictEqual(T.findDupStockMove({wh:'w1',item:'ITM001',type:'in',qty:5,ref:'INV-56'},st,now),null);
});
t('duplicate challan is detected for same party, date and lines',()=>{
  const cs=[{id:'c1',no:'CH-0001',party:'Acme',date:'2026-11-10',status:'dispatched',lines:[{kind:'item',ref:'ITM1',out:3}]}];
  assert.strictEqual(T.findDupChallan({party:'acme',date:'2026-11-10',lines:[{kind:'item',ref:'ITM1',out:3}]},cs).id,'c1');
  assert.strictEqual(T.findDupChallan({party:'acme',date:'2026-11-11',lines:[{kind:'item',ref:'ITM1',out:3}]},cs),null);
});
t('duplicate bill is detected for same party, date, line count and total',()=>{
  const bs=[{id:'b1',no:'INV-0001',party:'Acme',date:'2026-11-10',total:1180,cancelled:false,lines:[{}]}];
  assert.strictEqual(T.findDupBill({party:'acme',date:'2026-11-10'},[{}],1180,bs).id,'b1');
  assert.strictEqual(T.findDupBill({party:'acme',date:'2026-11-10'},[{}],1250,bs),null);
});
t('duplicate purchase order is detected for same supplier, date, warehouse and lines',()=>{
  const ps=[{id:'p1',no:'PO-0001',supplier:'CG Solar',date:'2026-11-10',wh:'w1',status:'open',lines:[{code:'ITM1',ordered:5,rate:100}]}];
  assert.strictEqual(T.findDupPO({supplier:'cg solar',date:'2026-11-10',wh:'w1'},[{code:'ITM1',ordered:5,rate:100}],ps).id,'p1');
  assert.strictEqual(T.findDupPO({supplier:'cg solar',date:'2026-11-10',wh:'w2'},[{code:'ITM1',ordered:5,rate:100}],ps),null);
});
t('duplicate offer is detected by same name or overlapping date window on same target',()=>{
  const ofs=[{id:'o1',name:'Diwali Sale',target:'item:ITM1',from:'2026-10-01',to:'2026-10-31',active:true}];
  assert.strictEqual(T.findDupOffer({name:'diwali sale',target:'item:ITM2',from:'',to:''},ofs).id,'o1');
  assert.strictEqual(T.findDupOffer({name:'Another',target:'item:ITM1',from:'2026-10-15',to:'2026-11-05'},ofs).id,'o1');
  assert.strictEqual(T.findDupOffer({name:'Winter',target:'item:ITM1',from:'2026-11-01',to:'2026-11-30'},ofs),null);
});
t('indexed help document has fuzzy search that tolerates typos and supports categories',()=>{
  assert.ok(T.HELP_DOCS.length>=12);
  const r=T.searchHelpDocs('warehous add','');
  assert.ok(r.length>0);
  assert.ok(r.some(h=>h.id==='warehouses'));
  const r2=T.searchHelpDocs('duplicat approv','Admin & Controls');
  assert.ok(r2.length>0&&r2[0].id==='duplicates');
});
t('user management, user limit, org cards, multi-session, permissions and frozen headers are wired',()=>{
  assert.ok(js.includes('users:{label:"User management"'));
  assert.ok(js.includes('const ORG_CARDS=['));
  assert.ok(js.includes('window.setMaxUsers='));
  assert.ok(js.includes('window.setMultiSession='));
  assert.ok(js.includes('window.savePerms='));
  assert.ok(js.includes('window.jumpGoTo='));
  assert.ok(html.includes('.tw table th{position:sticky;top:0;'));
  assert.ok(html.includes('.tw table th:first-child,.tw table td:first-child{position:sticky;left:0;'));
});
t('separate cards exist for Initial setup, Backup, Purchase orders and Intelligent upload',()=>{
  assert.ok(js.includes('["setup","Initial setup"]'));
  assert.ok(js.includes('["backup","Backup"]'));
  assert.ok(js.includes('["purchases","Purchase orders"]'));
  assert.ok(js.includes('["intelligentUpload","Intelligent upload"]'));
  assert.ok(js.includes('window.setMaxSessions='));
  assert.ok(js.includes('window.setMaxDevices='));
});
t('session and device limits prune stale entries and enforce active counts',()=>{
  const now=1000000;
  const active={d1:now-1000,d2:now-2000,stale:now-50000};
  const r1=T.checkLimitStatus(active,'d3',2,now,10000);
  assert.strictEqual(r1.ok,false);assert.strictEqual(r1.used,2);
  const r2=T.checkLimitStatus(active,'d1',2,now,10000);
  assert.strictEqual(r2.ok,true);
  const r3=T.checkLimitStatus(active,'d3',3,now,10000);
  assert.strictEqual(r3.ok,true);
  const r4=T.checkLimitStatus(active,'d3',0,now,10000);
  assert.strictEqual(r4.ok,true);
});
console.log(`\n${pass} round 18 checks passed (cards, intelligent upload, session & device limits, permissions, help, frozen headers, duplicates)`);
