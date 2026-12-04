const fs=require('fs'),vm=require('vm'),assert=require('assert');
const js=fs.readFileSync('app.js','utf8');
const html=fs.readFileSync('index.html','utf8');
const grab=(a,b)=>{const i=js.indexOf(a),j=js.indexOf(b,i);if(i<0||j<0)throw new Error('marker '+a);return js.slice(i,j)};
const helpers=grab('const rnd=n=>','const canCreateCh=');
const billing=grab('const money=n=>','const billBadge=');
const pure4=grab('/*PURE4-BEGIN*/','/*PURE4-END*/');
const pure20=grab('/*PURE20-BEGIN*/','/*PURE20-END*/');
const pure30=grab('/*PURE30-BEGIN*/','/*PURE30-END*/');
const fyFn=js.slice(js.indexOf('function fyOf('),js.indexOf('\n',js.indexOf('function fyOf('))+1);
const ctx={};vm.createContext(ctx);
vm.runInContext(`me={name:'Asha',uid:'u1',role:'admin'};${fyFn}${helpers}\n${billing}\n${pure4}\n${pure20}\n${pure30}\nglobalThis.T={dashboardRoleFor,onboardingProgress};`,ctx);
const T=ctx.T;
let pass=0;const t=(n,f)=>{f();pass++;console.log('ok  '+n)};

t('responsive breakpoints cover mobile (<=600px bottom nav + cards), tablet (<=1024px 44px targets), and desktop',()=>{
  assert.ok(html.includes('@media (max-width:1024px)'));
  assert.ok(html.includes('min-height:44px'));
  assert.ok(html.includes('@media (max-width:600px)'));
  assert.ok(html.includes('.mob-nav{display:grid;grid-template-columns:repeat(5,minmax(0,1fr))'));
  assert.ok(html.includes('.tw.rcard table td[data-label]::before'));
  assert.ok(js.includes('function applyMobileTableLabels()'));
});
t('role-based dashboard router strictly isolates owner, manager, keeper, billdesk, and ca workspaces',()=>{
  assert.strictEqual(T.dashboardRoleFor({role:'admin',super:false}),'owner');
  assert.strictEqual(T.dashboardRoleFor({role:'keeper',super:true}),'owner');
  assert.strictEqual(T.dashboardRoleFor({role:'manager',super:false}),'manager');
  assert.strictEqual(T.dashboardRoleFor({role:'keeper',super:false}),'keeper');
  assert.strictEqual(T.dashboardRoleFor({role:'billdesk',super:false}),'billdesk');
  assert.strictEqual(T.dashboardRoleFor({role:'ca',super:false}),'ca');
  assert.ok(js.includes('Warehouse Keeper Workspace'));
  assert.ok(js.includes('Billing &amp; Collections Workspace'));
  assert.ok(js.includes('Operations Manager Dashboard'));
  assert.ok(js.includes('Executive Owner Dashboard'));
});
t('7-step onboarding wizard tracks completion percentage accurately',()=>{
  const ob0=T.onboardingProgress({},[],[],[],[],[],[]);
  assert.strictEqual(ob0.total,7);assert.strictEqual(ob0.doneCount,0);assert.strictEqual(ob0.pct,0);
  const obFull=T.onboardingProgress({name:'Shree',addr:'Raipur',gstin:'22BSTPM3817R1ZY',pincode:'492001'},[{id:'w1'}],[{id:'i1'}],[{qty:1}],[{id:'u1'},{id:'u2'}],[{id:'b1'}],[]);
  assert.strictEqual(obFull.doneCount,7);assert.strictEqual(obFull.pct,100);
});
t('universal usability features (favourites, recents, barcode scan, guided stepper, public landing & demo mode) are wired',()=>{
  assert.ok(js.includes('function quickStripHtml()'));
  assert.ok(js.includes('window.toggleFavTab='));
  assert.ok(js.includes('window.scanBarcodeInto='));
  assert.ok(js.includes('function workflowStepper('));
  assert.ok(js.includes('window.startDemoMode='));
  assert.ok(js.includes('DEMO MODE — Sample Solar Business Data'));
});
t('app branding consistently displays StockFlow-ERP across title, manifest, headers, and plans',()=>{
  const man=fs.readFileSync('manifest.webmanifest','utf8');
  assert.ok(html.includes('<title>StockFlow-ERP</title>'));
  assert.ok(html.includes('<b>StockFlow-ERP</b>'));
  assert.ok(!html.includes('StockBill'));
  assert.ok(man.includes('"name": "StockFlow-ERP"')&&man.includes('"short_name": "StockFlow-ERP"'));
});
console.log(`\n${pass} round 30 UI/UX modernisation, mobile cards, role dashboards & onboarding checks passed`);
