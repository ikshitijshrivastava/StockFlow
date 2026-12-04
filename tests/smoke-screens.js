const fs=require('fs'),vm=require('vm'),assert=require('assert');
const js=fs.readFileSync('app.js','utf8');
const els={};
const el=(id)=>{if(!els[id])els[id]={id,value:'',checked:false,innerHTML:'',style:{},dataset:{},classList:{add(){},remove(){},toggle(){}},addEventListener(){},setAttribute(){},appendChild(c){return c},remove(){},querySelector(){return null},querySelectorAll(){return []},focus(){},scrollIntoView(){}};return els[id]};
const doc={getElementById:el,querySelector:(q)=>el(q),querySelectorAll:()=>[],createElement:()=>el('x'+Math.random()),body:{appendChild(){},style:{}},head:{appendChild(){},querySelector(){return null}},title:'',addEventListener(){},documentElement:{style:{setProperty(){}}}};
const store={};
const ctx={crypto:require('crypto').webcrypto,TextEncoder,TextDecoder,btoa,atob,console,setTimeout:()=>0,clearTimeout(){},Date,Math,JSON,Promise,Set,Map,Object,Array,Number,String,Error,Boolean,RegExp,parseInt,parseFloat,isNaN,isFinite,
  Blob:function(){},URL:{createObjectURL(){return 'x'},revokeObjectURL(){}},document:doc,navigator:{serviceWorker:{register(){return Promise.resolve()}}},
  localStorage:{getItem:k=>store[k]??null,setItem:(k,v)=>{store[k]=String(v)},removeItem:k=>{delete store[k]}},alert(){},confirm(){return true},addEventListener(){},
  firebase:{initializeApp(){return {auth:()=>({})}},auth:Object.assign(()=>({onAuthStateChanged(){},signInWithEmailAndPassword(){}}),{EmailAuthProvider:{credential(){}}}),firestore:Object.assign(()=>({}),{FieldValue:{serverTimestamp(){}}})},
  XLSX:{read(){return {SheetNames:['S'],Sheets:{S:{}}}},utils:{sheet_to_json(){return []},aoa_to_sheet(){return {}},book_new(){return {}},book_append_sheet(){}},writeFile(){}},Image:function(){},FileReader:function(){}};
ctx.window=ctx;vm.createContext(ctx);
vm.runInContext(js,ctx,{filename:'app.js'});
const run=(c)=>vm.runInContext(c,ctx);
// Sample data covering all screens including Challans, Bills, Credit Notes, Purchases, Parties, Quotes, Expenses
run(`
orgId='o1';org={id:'o1',name:'Sri Solar',appName:'StockFlow-ERP',slug:'sri-solar',active:true,allowUpdates:true,allowNewFeatures:true,modules:{warehouse:true,inventory:true,sales:true,billing:true,purchase:true,reports:true}};
orgsList=[org];
company={name:'Sri Solar Pvt Ltd',gstin:'29ABCDE1234F1Z5',upi:'srisolar@okicici',einvoiceMode:'gt10cr'};
items=[{id:'ITM001',code:'ITM001',name:'Sunrise panel',name1:'Sunrise',name2:'-',name3:'-',name4:'-',name5:'-',name6:'-',name7:'-',name8:'-',unit:'pcs',hsn:'8541',gst:12,rate:9500}];
whs=[{id:'w1',name:'Main godown',location:'Pune'}];
stock=[{wh:'w1',item:'ITM001',type:'in',qty:10,ref:'OPENING',by:'a',at:Date.now(),exception:null}];
stockBalances={w1__ITM001:{wh:'w1',item:'ITM001',avail:10}};
products=[{id:'KIT01',code:'KIT01',name:'Kit',lines:[{item:'ITM001',qty:1}]}];
parties=[{id:'pt1',name:'Acme Corp',kind:'customer',gstin:'29ZZZZZ9999Z1Z1',phone:'9876543210'}];
challans=[{id:'c1',no:'CH-0001',wh:'w1',party:'Acme Corp',date:'2026-11-02',status:'dispatched',lines:[{kind:'item',ref:'ITM001',code:'ITM001',name:'Sunrise panel',unit:'pcs',out:2,billed:0,returned:0}],log:[],createdBy:'a'}];
bills=[{id:'b1',no:'INV-0001',party:'Acme Corp',gstin:'29ZZZZZ9999Z1Z1',date:'2026-11-03',total:1180,taxable:1000,cgst:90,sgst:90,igst:0,lines:[{code:'ITM001',name:'Sunrise panel',hsn:'8541',qty:1,unit:'pcs',taxable:1000,gst:18,rate:1000}],payments:[],status:'unpaid',challanNos:['CH-0001'],log:[]}];
creditNotes=[{id:'n1',no:'CN-0001',kind:'credit',billNo:'INV-0001',party:'Acme Corp',gstin:'29ZZZZZ9999Z1Z1',date:'2026-11-04',reason:'Damage',taxable:100,gst:18,cgst:9,sgst:9,igst:0,total:118,createdBy:'a'}];
purchases=[{id:'p1',no:'PUR-0001',supplier:'Gopal',date:'2026-11-01',status:'received',whName:'Main godown',lines:[{code:'ITM001',name:'Sunrise panel',ordered:5,received:5,rate:100,gst:18}],payments:[],log:[]}];
expenses=[{id:'e1',date:'2026-11-05',category:'Rent',mode:'Bank/NEFT',amount:5000,taxable:5000,gstAmount:0,gstEligible:false,cancelled:false,by:'a',at:Date.now()}];
offers=[];itemLabels=null;backupStatus={lastAt:Date.now()-86400000*10,lastOk:false,lastError:'test'};
`);

const screens=[
  ['admin','admin',false],
  ['manager','manager',false],
  ['keeper','keeper',false],
  ['billdesk','billdesk',false],
  ['ca','ca',false],
  ['platform owner','admin',true]
];
const tabsToTry=['items','compliance','parties','whs','stock','products','quotes','challans','ewayHub','bills','offers','purchases','dashboard','reports','payRecv','bankRecon','expenses','gstReports','setup','subscription','backup','users','audit','company','access','help'];
const failures=[];
for(const [label,role,sup] of screens){
  run(`me={name:'Tester',uid:'u1',role:'${role}',super:${sup}};`);
  for(const t of tabsToTry){
    try{ run(`tab='${t}';viewing=null;viewingBill=null;viewingPO=null;viewingNote=null;viewingParty=null;draw()`); }
    catch(e){ failures.push(`${label} / ${t}: ${e.message}`); console.error(`  [FAIL] ${label} / ${t}: ${e.message}`); }
  }
  const detailCases=[
    ["challanDetail","viewing='c1';tab='challans';draw()"],
    ["billDetail","viewingBill='b1';viewingNote=null;tab='bills';draw()"],
    ["noteDetail","viewingNote='n1';viewingBill=null;tab='bills';draw()"],
    ["poDetail","viewingPO='p1';tab='purchases';draw()"],
    ["partyLedger","viewingParty='pt1';tab='parties';draw()"],
    ["editItem","editing='ITM001';tab='items';draw()"],
    ["billFromChallan","bd=bdNew();bd.mode='challan';viewingBill=null;tab='bills';draw()"],
    ["billDirect","bd=bdNew();bd.mode='direct';viewingBill=null;tab='bills';draw()"],
    ["poDraft","pu=puNew();viewingPO=null;tab='purchases';draw()"],
    ["directPurchase","dp=dpNew();viewingPO=null;tab='purchases';draw()"]
  ];
  for(const [name,code] of detailCases){
    try{ run(code); }
    catch(e){ failures.push(`${label} / ${name}: ${e.message}`); console.error(`  [FAIL] ${label} / ${name}: ${e.message}`); }
  }
}

// Explicit Build 59 regression checks: challanDetail must render cleanly without bill IRN fields; billDetail must have bill IRN fields
run(`me={name:'Admin',uid:'a1',role:'admin',super:false};viewing='c1';viewingBill=null;viewingNote=null;viewingPO=null;viewingParty=null;tab='challans';draw()`);
const chHtml=els['#app']?els['#app'].innerHTML:'';
assert.ok(chHtml.includes('CH-0001'),'challanDetail did not render CH-0001');
assert.ok(!chHtml.includes('e-Invoice IRP Details'),'challanDetail must not render bill e-Invoice IRP form');

run(`viewing=null;viewingNote=null;viewingPO=null;viewingParty=null;viewingBill='b1';tab='bills';draw()`);
const bHtml=els['#app']?els['#app'].innerHTML:'';
assert.ok(bHtml.includes('INV-0001'),'billDetail did not render INV-0001');
assert.ok(bHtml.includes('e-Invoice IRP Details (IRN &amp; Ack)'),'billDetail must render bill e-Invoice IRP form for admin');

// Update banner & backup due checks
run(`rulesMeta={version:3,build:'16.6',mandatory:true,allowUserUpdate:false,notes:'Test notice'}`);
run(`me={name:'Tester',uid:'u1',role:'keeper',super:false}`);
const kb=run(`updateBanner()`);
assert.ok(kb.includes('Update required')&&!kb.includes('Update now'),'keeper update banner check failed');
run(`me={name:'Owner',uid:'o1',role:'admin',super:true}`);
assert.ok(run(`updateBanner()`).includes('Update now'),'owner update banner check failed');
run(`rulesMeta={version:3,build:'16.5'}`);
assert.strictEqual(run(`updateBanner()`),'','matching build should have no update banner');

run(`me={name:'Admin',uid:'a1',role:'admin',super:false}; orgId='ORG1'; autoBackupBusy=false`);
run(`backupStatus={lastAt:Date.now()-2*86400000,lastOk:true}`);
assert.strictEqual(run(`autoBackupDue()`),true);
run(`backupStatus={lastAt:Date.now()-3600000,lastOk:true}`);
assert.strictEqual(run(`autoBackupDue()`),false);
run(`backupStatus=null`);
assert.strictEqual(run(`autoBackupDue()`),true);
run(`me={name:'Keeper',uid:'k1',role:'keeper',super:false}`);
assert.strictEqual(run(`autoBackupDue()`),false);

run(`me={name:'Owner',uid:'o1',role:'admin',super:true}; idpMeta={origins:['https://sri-solar.pages.dev']}`);
assert.ok(run(`idpOriginsCard()`).includes('sri-solar.pages.dev'));
run(`me={name:'Keeper',uid:'k1',role:'keeper',super:false}`);
assert.strictEqual(run(`idpOriginsCard()`),'');

if(failures.length){
  console.error(`\nSMOKE TEST FAILED: ${failures.length} screen rendering error(s):\n - ` + failures.join('\n - '));
  process.exit(1);
}
console.log('every main screen, detail view, and form drew without errors across all 6 roles (admin, manager, keeper, billdesk, ca, platform owner)');
