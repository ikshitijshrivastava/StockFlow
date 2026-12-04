const fs=require('fs'),vm=require('vm');
const js=fs.readFileSync('app.js','utf8');
const els={};
const el=(id)=>{if(!els[id])els[id]={id,value:'',checked:false,innerHTML:'',style:{},dataset:{},classList:{add(){},remove(){},toggle(){}},addEventListener(){},setAttribute(){},appendChild(c){return c},remove(){},querySelector(){return null},querySelectorAll(){return []},focus(){},scrollIntoView(){}};return els[id]};
const doc={getElementById:el,querySelector:(q)=>el(q),querySelectorAll:()=>[],createElement:()=>el('x'+Math.random()),body:{appendChild(){},style:{}},head:{appendChild(){},querySelector(){return null}},title:'',addEventListener(){},documentElement:{style:{setProperty(){}}}};
const store={};
const ctx={crypto:require('crypto').webcrypto,console,setTimeout:()=>0,clearTimeout(){},Date,Math,JSON,Promise,Set,Map,Object,Array,Number,String,Error,Boolean,RegExp,parseInt,parseFloat,isNaN,isFinite,
  Blob:function(){},URL:{createObjectURL(){return 'x'},revokeObjectURL(){}},document:doc,navigator:{serviceWorker:{register(){return Promise.resolve()}}},
  localStorage:{getItem:k=>store[k]??null,setItem:(k,v)=>{store[k]=String(v)},removeItem:k=>{delete store[k]}},alert(){},confirm(){return true},addEventListener(){},
  firebase:{initializeApp(){return {auth:()=>({})}},auth:Object.assign(()=>({onAuthStateChanged(){},signInWithEmailAndPassword(){}}),{EmailAuthProvider:{credential(){}}}),firestore:Object.assign(()=>({}),{FieldValue:{serverTimestamp(){}}})},
  XLSX:{read(){return {SheetNames:['S'],Sheets:{S:{}}}},utils:{sheet_to_json(){return []},aoa_to_sheet(){return {}},book_new(){return {}},book_append_sheet(){}},writeFile(){}},Image:function(){},FileReader:function(){}};
ctx.window=ctx;vm.createContext(ctx);
vm.runInContext(js,ctx,{filename:'app.js'});
const run=(c)=>vm.runInContext(c,ctx);
// sample data so the screens have something to draw
run(`
orgId='o1';org={id:'o1',name:'Sri Solar',appName:'SriSolar',slug:'sri-solar',active:true,allowUpdates:true,allowNewFeatures:true,modules:{warehouse:true,inventory:true,sales:true,billing:true,purchase:true,reports:true}};
orgsList=[org];
items=[{id:'ITM001',code:'ITM001',name:'Sunrise panel',name1:'Sunrise',name2:'-',name3:'-',name4:'-',name5:'-',name6:'-',name7:'-',name8:'-',unit:'pcs',hsn:'8541',gst:12,rate:9500}];
whs=[{id:'w1',name:'Main godown',location:'Pune'}];
stock=[{wh:'w1',item:'ITM001',type:'in',qty:10,ref:'OPENING',by:'a',at:Date.now(),exception:null}];
products=[{code:'KIT01',name:'Kit',lines:[{item:'ITM001',qty:1}]}];
challans=[{id:'c1',no:'CH-0001',party:'Acme',date:'2026-11-02',status:'dispatched',lines:[{kind:'item',ref:'ITM001',code:'ITM001',name:'Sunrise panel',out:2,billed:0,returned:0}],log:[],createdBy:'a'}];
bills=[{id:'b1',no:'INV-0001',party:'Acme',date:'2026-11-03',total:1180,taxable:1000,cgst:90,sgst:90,igst:0,lines:[{name:'Sunrise panel',hsn:'8541',qty:1,unit:'pcs',taxable:1000,gst:18,rate:1000}],payments:[],status:'unpaid',challanNos:['CH-0001'],log:[]}];
purchases=[{id:'p1',no:'PUR-0001',supplier:'Gopal',date:'2026-11-01',status:'received',whName:'Main godown',lines:[{code:'ITM001',name:'Sunrise panel',ordered:5,received:5,rate:100,gst:18}],payments:[],log:[]}];
offers=[];itemLabels=null;backupStatus={lastAt:Date.now()-86400000*10,lastOk:false,lastError:'test'};
`);
const screens=[['admin','admin',false],['keeper','keeper',false],['ca','ca',false],['platform owner','admin',true]];
const tabsToTry=['items','compliance','parties','whs','stock','products','quotes','challans','ewayHub','bills','offers','purchases','dashboard','reports','payRecv','bankRecon','expenses','gstReports','setup','subscription','backup','users','audit','company','access'];
let errors=0;
for(const [label,role,sup] of screens){
  run(`me={name:'Tester',uid:'u1',role:'${role}',super:${sup}};`);
  for(const t of tabsToTry){
    try{ run(`tab='${t}';viewing=null;viewingBill=null;viewingPO=null;draw()`); }
    catch(e){ errors++; console.log(`  ${label} / ${t}: ERROR ${e.message}`); }
  }
  // open one of each voucher and a few forms
  for(const c of ["viewing='c1';tab='challans';draw()","viewingBill='b1';tab='bills';draw()","viewingPO='p1';tab='purchases';draw()","editing='ITM001';tab='items';draw()","bd=bdNew();bd.mode='challan';tab='bills';draw()","bd=bdNew();bd.mode='direct';tab='bills';draw()","pu=puNew();tab='purchases';draw()","dp=dpNew();tab='purchases';draw()"]){
    try{ run(c) }catch(e){ errors++; console.log(`  ${label} / ${c.slice(0,40)}: ERROR ${e.message}`); }
  }
}
// update notice: mandatory and not user-tappable for a normal user; tappable for the owner
run(`rulesMeta={version:3,build:'16.6',mandatory:true,allowUserUpdate:false,notes:'Test notice'}`);
run(`me={name:'Tester',uid:'u1',role:'keeper',super:false}`);
const kb=run(`updateBanner()`);
console.log('  keeper sees a required notice:',kb.includes('Update required'),'| cannot tap Update:',!kb.includes('Update now'));
run(`me={name:'Owner',uid:'o1',role:'admin',super:true}`);
const ob=run(`updateBanner()`);
console.log('  owner can tap Update:',ob.includes('Update now'));
run(`rulesMeta={version:3,build:'16.5'}`);
console.log('  no notice when the build matches:',run(`updateBanner()`)==='');
// automatic backup: due for an admin with an old or missing backup; not for others, nor when recent
run(`me={name:'Admin',uid:'a1',role:'admin',super:false}; orgId='ORG1'; autoBackupBusy=false`);
run(`backupStatus={lastAt:Date.now()-2*86400000,lastOk:true}`);
console.log('  admin, last backup 2 days ago => due:', run(`autoBackupDue()`)===true);
run(`backupStatus={lastAt:Date.now()-3600000,lastOk:true}`);
console.log('  admin, backup 1 hour ago => not due:', run(`autoBackupDue()`)===false);
run(`backupStatus=null`);
console.log('  admin, never backed up => due:', run(`autoBackupDue()`)===true);
run(`me={name:'Keeper',uid:'k1',role:'keeper',super:false}`);
console.log('  keeper => never due:', run(`autoBackupDue()`)===false);
// owner-only card for the document-reading service addresses
run(`me={name:'Owner',uid:'o1',role:'admin',super:true}; idpMeta={origins:['https://sri-solar.pages.dev']}`);
console.log('  owner sees the allowed-addresses card:', run(`idpOriginsCard()`).includes('sri-solar.pages.dev'));
run(`me={name:'Keeper',uid:'k1',role:'keeper',super:false}`);
console.log('  keeper does not see it:', run(`idpOriginsCard()`)==='');
console.log(errors?`screens with errors: ${errors}`:'every main screen drew without errors, for admin, keeper and platform owner');
