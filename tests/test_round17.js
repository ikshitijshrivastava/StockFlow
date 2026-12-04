const fs=require('fs');
const js=fs.readFileSync('app.js','utf8');
const page=fs.readFileSync('index.html','utf8');
const sw=fs.readFileSync('sw.js','utf8');
let pass=0;const t=(n,f)=>{f();pass++;console.log('ok  '+n)};

t('the item table sizes its columns to their content and scrolls sideways',()=>{
  assert(page.includes('#itgrid table{width:max-content;min-width:100%}'));
  assert(page.includes('#itgrid th{white-space:nowrap'));
  assert(page.includes('overflow-wrap:anywhere'))});
t('on small screens the table and cards tighten, so nothing is squeezed to one letter per line',()=>{
  assert(page.includes('@media (max-width:700px)'));assert(page.includes('#itgrid{font-size:13px}'))});
t('the update notice is controlled by the owner: a build number, a mandatory flag and a user-tap flag',()=>{
  assert(js.includes('const APP_BUILD="16.5"'));
  assert(js.includes('rm.build&&rm.build!=='+'APP_BUILD'));
  assert(js.includes('const canTap=owner||!!rm.allowUserUpdate'));
  assert(js.includes('rm.mandatory?"e":""'))});
t('users can tap Update only when the owner allows it; the owner always can',()=>{
  const apply=js.slice(js.indexOf('window.applyUpdate=async'),js.indexOf('// Platform owner: publish'));
  assert(apply.includes('!owner&&!rm.allowUserUpdate'));
  assert(apply.includes('confirm('));assert(apply.includes('location.reload()'))});
t('only the platform owner sees the App updates card and can publish a build',()=>{
  assert(js.includes('function releaseCard(){\n  if(!me||!me.super)return "";'));
  assert(js.includes('orgs:()=>releaseCard()+idpOriginsCard()+orgsView()'));
  assert(js.includes('db.doc("meta/rules").set({build,notes,mandatory,allowUserUpdate},{merge:true})'))});
t('the publish check only accepts a safe build label',()=>{
  assert(js.includes('/^[0-9A-Za-z.\\-]{1,20}$/.test(build)'))});
t('the update notice keeps the rules version check and never removes saved data',()=>{
  assert(js.includes('const APP_RULES_VERSION=3;'));
  assert(!/delete\(\)/.test(js.slice(js.indexOf('window.applyUpdate=async'),js.indexOf('// Platform owner: publish'))))});
t('the service worker takes over when asked, so the new version loads on reload',()=>{
  assert(sw.includes('"SKIP_WAITING"'));assert(sw.includes('stockbill-v57'))});
console.log(`\n${pass} round 17 checks passed (table readability, owner-controlled updates)`);
function assert(c){if(!c)throw new Error('assertion failed')}
