const fs=require('fs'),vm=require('vm'),assert=require('assert');
const js=fs.readFileSync('app.js','utf8');
const html=fs.readFileSync('index.html','utf8');
const grab=(a,b)=>{const i=js.indexOf(a),j=js.indexOf(b,i);if(i<0||j<0)throw new Error('marker '+a);return js.slice(i,j)};
const helpers=grab('const rnd=n=>','const canCreateCh=');
const billing=grab('const money=n=>','const billBadge=');
const pure30=grab('/*PURE30-BEGIN*/','/*PURE30-END*/');
const pure34=grab('/*PURE34-BEGIN*/','/*PURE34-END*/');
const ctx={};vm.createContext(ctx);
vm.runInContext(`me={name:'Asha',uid:'u1',role:'admin'};${helpers}\n${billing}\n${pure30}\n${pure34}\nglobalThis.T={estimateSaasUsageCosts,buildNewPlanRecord,withLock,DEFAULT_PLANS};`,ctx);
const T=ctx.T;
let pass=0;const t=async(n,f)=>{await f();pass++;console.log('ok  '+n)};

(async()=>{
  await t('estimateSaasUsageCosts aggregates OCR quota cost, storage allocation, and failed payments accurately',async()=>{
    const orgs=[{id:'o1',active:true,planId:'essentials'},{id:'o2',active:true,planId:'professional',maxOcrPages:300},{id:'o3',active:false,planId:'enterprise'}];
    const pays=[{status:'paid'},{status:'failed'},{status:'failed'}];
    const r=T.estimateSaasUsageCosts(orgs,pays,T.DEFAULT_PLANS);
    assert.strictEqual(r.failedPayments,2);
    assert.strictEqual(r.totalOcrPages,330);
    assert.strictEqual(r.estOcrCostInr,165);
    assert.strictEqual(r.totalStorageMb,2548);
  });
  await t('buildNewPlanRecord validates name uniqueness and builds a clean configurable plan',async()=>{
    const p=T.buildNewPlanRecord('StockFlow-ERP Starter',499,4990,['essentials','professional']);
    assert.strictEqual(p.id,'stockflow_erp_starter');assert.strictEqual(p.monthlyPrice,499);
    assert.throws(()=>T.buildNewPlanRecord('Essentials',100,1000,['essentials']),/already exists/);
  });
  await t('withLock prevents concurrent duplicate form submissions and releases on completion',async()=>{
    let release;
    const p1=T.withLock('save_bill',()=>new Promise(r=>{release=r}));
    const p2=await T.withLock('save_bill',async()=>'second');
    assert.strictEqual(p2.locked,true);
    release('first');
    const r1=await p1;
    assert.strictEqual(r1.locked,false);assert.strictEqual(r1.value,'first');
    const p3=await T.withLock('save_bill',async()=>'third');
    assert.strictEqual(p3.locked,false);assert.strictEqual(p3.value,'third');
  });
  await t('Build 54 remaining phases are wired (expandable sidebar, #itgrid mobile cards, sticky actions, demo role switcher, auto-trial, full plan editor)',async()=>{
    assert.ok(html.includes('.sb-grp-btn{')&&js.includes('window.toggleSidebarGroup='));
    assert.ok(!js.includes('tw.id==="itgrid"||tw.closest(".sheet")'));
    assert.ok(html.includes('.sticky-acts{')&&html.includes('row sticky-acts'));
    assert.ok(js.includes('window.switchDemoRole='));
    assert.ok(html.includes('id="otrial"')&&html.includes('id="oplan"'));
    assert.ok(js.includes('window.addNewPlan=')&&html.includes('All-Organisation Subscription Payment History'));
  });
  console.log(`\n${pass} round 34 final Build 50 remaining phases checks passed`);
})().catch(e=>{console.error(e);process.exit(1)});
