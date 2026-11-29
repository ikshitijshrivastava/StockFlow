const fs=require('fs'),vm=require('vm'),assert=require('assert');
const js=fs.readFileSync('app.js','utf8');
const grab=(a,b)=>{const i=js.indexOf(a),j=js.indexOf(b,i);if(i<0||j<0)throw new Error('marker '+a);return js.slice(i,j)};
const helpers=grab('const rnd=n=>','const canCreateCh=');
const csv=grab('const csvCell=','/*PURE-END*/');
const pure10=grab('/*PURE10-BEGIN*/','/*PURE10-END*/');
const ctx={};vm.createContext(ctx);
vm.runInContext(`me={name:'a',uid:'u'};${helpers}\n${csv}\n${pure10}\nglobalThis.T={slugify,SLUG_RE,webAddressOf,canSeeAccessReport,isAccessEvent,accessSummary,accessEventRows,toCSV};`,ctx);
const T=ctx.T;
let pass=0;const t=(n,f)=>{f();pass++;console.log('ok  '+n)};
const DAY=86400000,NOW=Date.UTC(2026,10,28);

t('web address: names become lowercase hyphenated slugs',()=>{
  assert.strictEqual(T.slugify('Sri Solar Traders!'),'sri-solar-traders');
  assert.strictEqual(T.slugify('  --A & B--  '),'a-b');
  assert.strictEqual(T.slugify(''),'')});
t('web address: slug rule accepts good slugs and rejects bad ones',()=>{
  ['sri-solar','abc','a1b2c3'].forEach(s=>assert.ok(T.SLUG_RE.test(s),s));
  ['ab','-abc','abc-','Abc','sri_solar','a b','x'.repeat(41)].forEach(s=>assert.ok(!T.SLUG_RE.test(s),s))});
t('web address: shown as slug.pages.dev, blank when none',()=>{
  assert.strictEqual(T.webAddressOf({slug:'sri-solar'}),'sri-solar.pages.dev');assert.strictEqual(T.webAddressOf({}),'')});
t('owner only: the access report is for the platform owner, never an organisation user',()=>{
  assert.strictEqual(T.canSeeAccessReport({super:true}),true);
  assert.strictEqual(T.canSeeAccessReport({super:false}),false);
  assert.strictEqual(T.canSeeAccessReport({role:'admin'}),false);
  assert.strictEqual(T.canSeeAccessReport(null),false);
  assert.strictEqual(T.canSeeAccessReport(undefined),false)});

t('access events: user access, role, removal and organisation changes count; billing and stock do not',()=>{
  assert.ok(T.isAccessEvent({entity:'User',action:'Created'}));
  assert.ok(T.isAccessEvent({entity:'User',action:'Role changed'}));
  assert.ok(T.isAccessEvent({entity:'User',action:'Access removed'}));
  assert.ok(T.isAccessEvent({entity:'Organisation',action:'Updated'}));
  assert.ok(!T.isAccessEvent({entity:'Bill',action:'Created'}));
  assert.ok(!T.isAccessEvent({entity:'Stock in',action:'Stock in'}));
  assert.ok(!T.isAccessEvent(null))});

const ORGS=[{id:'o1',name:'Sri Solar',slug:'sri-solar',active:true,modules:{a:true,b:true,c:false}},
  {id:'o2',name:'Acme',active:false,modules:{}}];
const AUD={o1:[{entity:'User',action:'Created',at:NOW-2*DAY,by:'Owner',ref:'x@y.com',detail:'role manager'},
    {entity:'Bill',action:'Created',at:NOW-DAY},
    {entity:'User',action:'Role changed',at:NOW-40*DAY},
    {entity:'Challan',action:'Exception dispatch',at:NOW-3*DAY}],
  o2:[{entity:'Organisation',action:'Updated',at:NOW-DAY,by:'Owner'}]};
const MEM={o1:[{role:'admin',lastSeen:NOW-DAY},{role:'keeper',lastSeen:NOW-5*DAY},{role:'billdesk'}],o2:[]};
t('summary: counts members, admins, modules and the newest sign-in',()=>{
  const s=T.accessSummary(ORGS,AUD,MEM,NOW,30).find(r=>r.id==='o1');
  assert.strictEqual(s.members,3);assert.strictEqual(s.admins,1);assert.strictEqual(s.modules,2);assert.strictEqual(s.lastSeen,NOW-DAY);
  assert.strictEqual(s.address,'sri-solar.pages.dev')});
t('summary: access changes and exceptions are counted only inside the window',()=>{
  const s=T.accessSummary(ORGS,AUD,MEM,NOW,30).find(r=>r.id==='o1');
  assert.strictEqual(s.accessChanges,1,'the 40-day-old role change is outside 30 days');
  assert.strictEqual(s.exceptions,1)});
t('summary: an organisation with no members shows zero and never a sign-in time',()=>{
  const s=T.accessSummary(ORGS,AUD,MEM,NOW,30).find(r=>r.id==='o2');
  assert.strictEqual(s.members,0);assert.strictEqual(s.lastSeen,0);assert.strictEqual(s.status,'Suspended');assert.strictEqual(s.address,'')});
t('summary: rows are sorted by organisation name',()=>{
  assert.deepEqual(T.accessSummary(ORGS,AUD,MEM,NOW,30).map(r=>r.name),['Acme','Sri Solar'])});
t('events: every access event across organisations, newest first, with the organisation name',()=>{
  const e=T.accessEventRows(ORGS,AUD);
  assert.deepEqual(e.map(x=>x.action),['Updated','Created','Role changed']);
  assert.strictEqual(e[0].org,'Acme');assert.strictEqual(e[1].org,'Sri Solar')});
t('events: one organisation can be picked',()=>{
  assert.strictEqual(T.accessEventRows(ORGS,AUD,'o1').length,2);assert.ok(T.accessEventRows(ORGS,AUD,'o1').every(x=>x.org==='Sri Solar'))});
t('events: CSV export is spreadsheet-safe',()=>{
  const out=T.toCSV(['Org','Action'],[['Sri Solar','=HYPERLINK("x")']]);
  assert.ok(out.includes("'=HYPERLINK"))});

console.log(`\n${pass} web address and access report tests passed`);
