const fs=require('fs'),vm=require('vm'),assert=require('assert');
const js=fs.readFileSync('app.js','utf8');
const html=fs.readFileSync('index.html','utf8');
const grab=(a,b)=>{const i=js.indexOf(a),j=js.indexOf(b,i);if(i<0||j<0)throw new Error('marker '+a);return js.slice(i,j)};
const pure23=grab('/*PURE23-BEGIN*/','/*PURE23-END*/');
const ctx={};vm.createContext(ctx);
vm.runInContext(`${pure23}\nglobalThis.T={NEW_RELEASE_CARDS,orgIsActiveNow,orgCanReceiveUpdate,orgFeatureAllowed};`,ctx);
const T=ctx.T;
let pass=0;const t=(n,f)=>{f();pass++;console.log('ok  '+n)};

const now=1700000000000;
const activeAllowed={id:'o1',active:true,validUntil:0,allowUpdates:true,allowNewFeatures:true,cards:{}};
const activeNotAllowed={id:'o2',active:true,validUntil:0,allowUpdates:false,allowNewFeatures:false,cards:{}};
const suspendedAllowed={id:'o3',active:false,validUntil:0,allowUpdates:true,allowNewFeatures:true,cards:{}};
const expiredAllowed={id:'o4',active:true,validUntil:now-1000,allowUpdates:true,allowNewFeatures:true,cards:{}};

t('only active non-expired organisations with owner permission receive pushed updates',()=>{
  const rmOn={build:'17.0',pushUpdates:true,allowUserUpdate:true};
  const rmOff={build:'17.0',pushUpdates:false,allowUserUpdate:true};
  assert.strictEqual(T.orgCanReceiveUpdate(activeAllowed,rmOn,false,now),true);
  assert.strictEqual(T.orgCanReceiveUpdate(activeNotAllowed,rmOn,false,now),false);
  assert.strictEqual(T.orgCanReceiveUpdate(suspendedAllowed,rmOn,false,now),false);
  assert.strictEqual(T.orgCanReceiveUpdate(expiredAllowed,rmOn,false,now),false);
  assert.strictEqual(T.orgCanReceiveUpdate(activeAllowed,rmOff,false,now),false);
  assert.strictEqual(T.orgCanReceiveUpdate(activeNotAllowed,rmOff,true,now),true);
});
t('newly added release features only go to active organisations when owner allowed and master push is ON',()=>{
  const rmOn={pushUpdates:true};
  const rmOff={pushUpdates:false};
  assert.strictEqual(T.orgFeatureAllowed(activeAllowed,'quotes',rmOn,false,now),true);
  assert.strictEqual(T.orgFeatureAllowed(activeAllowed,'ewayHub',rmOn,false,now),true);
  assert.strictEqual(T.orgFeatureAllowed(activeNotAllowed,'quotes',rmOn,false,now),false);
  assert.strictEqual(T.orgFeatureAllowed(suspendedAllowed,'quotes',rmOn,false,now),false);
  assert.strictEqual(T.orgFeatureAllowed(expiredAllowed,'compliance',rmOn,false,now),false);
  assert.strictEqual(T.orgFeatureAllowed(activeAllowed,'quotes',rmOff,false,now),false);
  // Core legacy screens remain accessible for active orgs unless explicitly switched off
  assert.strictEqual(T.orgFeatureAllowed(activeNotAllowed,'items',rmOn,false,now),true);
  assert.strictEqual(T.orgFeatureAllowed(activeNotAllowed,'bills',rmOff,false,now),true);
  // Platform owner can always preview/test new features
  assert.strictEqual(T.orgFeatureAllowed(activeNotAllowed,'quotes',rmOff,true,now),true);
});
t('owner release switches, bulk controls, and per-org toggles are wired in the UI',()=>{
  assert.ok(html.includes('id="rp"'));
  assert.ok(html.includes('window.setGlobalPush='));
  assert.ok(html.includes('window.pushToAllActiveOrgs='));
  assert.ok(html.includes('window.setOrgReleaseAccess='));
  assert.ok(html.includes('id="oau"')&&html.includes('id="oanf"'));
});
console.log(`\n${pass} round 23 owner release-authority checks passed`);
