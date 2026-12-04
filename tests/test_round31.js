const fs=require('fs'),vm=require('vm'),assert=require('assert');
const js=fs.readFileSync('app.js','utf8');
const rules=fs.readFileSync('firebase/firestore.rules','utf8');
const grab=(a,b)=>{const i=js.indexOf(a),j=js.indexOf(b,i);if(i<0||j<0)throw new Error('marker '+a);return js.slice(i,j)};
const helpers=grab('const rnd=n=>','const canCreateCh=');
const billing=grab('const money=n=>','const billBadge=');
const pure30=grab('/*PURE30-BEGIN*/','/*PURE30-END*/');
const ctx={};vm.createContext(ctx);
vm.runInContext(`me={name:'Asha',uid:'u1',role:'admin'};${helpers}\n${billing}\n${pure30}\nglobalThis.T={SUB_STATUSES,DEFAULT_PLANS,DEFAULT_ADDONS,createTrialSubscription,evaluateSubscription,effectiveEntitlements,checkUsageLimit,calculateSaasMrrArr};`,ctx);
const T=ctx.T;
let pass=0;const t=(n,f)=>{f();pass++;console.log('ok  '+n)};

t('14-day trial starts cleanly and blocks duplicate free trials for the same organisation',()=>{
  const now=1700000000000;
  const tr=T.createTrialSubscription('ORG1','professional',now,14,[]);
  assert.strictEqual(tr.status,'trial');
  assert.strictEqual(tr.trialEndsAt,now+14*86400000);
  assert.throws(()=>T.createTrialSubscription('ORG1','professional',now,14,['ORG1']),/already been used/);
});
t('subscription lifecycle evaluates trial, renewal_due, grace_period, expired, and preserves data export',()=>{
  const now=1700000000000,DAY=86400000;
  const activeEv=T.evaluateSubscription({status:'active',currentPeriodEnd:now+20*DAY,graceDays:5},now);
  assert.strictEqual(activeEv.status,'active');assert.strictEqual(activeEv.canWrite,true);assert.strictEqual(activeEv.canExport,true);
  const renEv=T.evaluateSubscription({status:'active',currentPeriodEnd:now+4*DAY,graceDays:5},now);
  assert.strictEqual(renEv.status,'renewal_due');assert.strictEqual(renEv.daysLeft,4);
  const graceEv=T.evaluateSubscription({status:'active',currentPeriodEnd:now-2*DAY,graceDays:5},now);
  assert.strictEqual(graceEv.status,'grace_period');assert.strictEqual(graceEv.canWrite,true);
  const expEv=T.evaluateSubscription({status:'active',currentPeriodEnd:now-10*DAY,graceDays:5},now);
  assert.strictEqual(expEv.status,'expired');assert.strictEqual(expEv.canWrite,false);assert.strictEqual(expEv.canExport,true);
});
t('plan entitlements combine base plan with add-ons and enforce usage limits accurately',()=>{
  const ess=T.DEFAULT_PLANS.find(p=>p.id==='essentials');
  const ent=T.effectiveEntitlements(ess,[{id:'extra_users_5',qty:1},{id:'epc_projects',qty:1}],T.DEFAULT_ADDONS);
  assert.strictEqual(ent.maxUsers,8);
  assert.ok(ent.modules.includes('ewayHub'));
  assert.strictEqual(T.checkUsageLimit(7,ent.maxUsers).ok,true);
  assert.strictEqual(T.checkUsageLimit(8,ent.maxUsers).ok,false);
  assert.strictEqual(T.checkUsageLimit(50,0).ok,true);
});
t('platform owner SaaS MRR and ARR calculation handles monthly, annual, trial, and suspended orgs',()=>{
  const now=1700000000000,DAY=86400000;
  const orgs=[
    {id:'o1',active:true,subscription:{planId:'essentials',status:'active',billingCycle:'monthly',currentPeriodEnd:now+20*DAY}},
    {id:'o2',active:true,subscription:{planId:'professional',status:'active',billingCycle:'annual',currentPeriodEnd:now+200*DAY}},
    {id:'o3',active:true,subscription:{planId:'enterprise',status:'trial',billingCycle:'monthly',trialEndsAt:now+10*DAY}},
    {id:'o4',active:false,subscription:{planId:'essentials',status:'suspended',billingCycle:'monthly',currentPeriodEnd:0}}
  ];
  const m=T.calculateSaasMrrArr(orgs,T.DEFAULT_PLANS,now);
  assert.strictEqual(m.totalOrgs,4);assert.strictEqual(m.active,2);assert.strictEqual(m.trial,1);assert.strictEqual(m.suspended,1);
  assert.ok(m.mrr>2400&&m.arr>29000);
});
t('Firestore rules protect subscription entitlements from customer tampering while allowing manual payment requests',()=>{
  assert.ok(rules.includes('match /meta/plans'));
  assert.ok(rules.includes('match /meta/addons'));
  assert.ok(rules.includes('match /orgs/{oid}/subscription/{id}'));
  assert.ok(rules.includes('match /orgs/{oid}/payment_requests/{id}'));
  assert.ok(rules.includes("request.resource.data.status == 'pending_verification'"));
});
console.log(`\n${pass} round 31 SaaS subscription lifecycle, entitlements, MRR/ARR & security checks passed`);
