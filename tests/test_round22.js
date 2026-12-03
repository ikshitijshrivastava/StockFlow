const fs=require('fs'),assert=require('assert');
const html=fs.readFileSync('index.html','utf8');
let pass=0;const t=(n,f)=>{f();pass++;console.log('ok  '+n)};

t('viewport supports safe areas and prevents horizontal overflow without breaking sticky',()=>{
  assert.ok(html.includes('viewport-fit=cover'));
  assert.ok(html.includes('html,body{overflow-x:clip}'));
});
t('responsive header uses flex brand/actions groups so buttons never wrap into tall columns on phones',()=>{
  assert.ok(html.includes('class="hd-brand"'));
  assert.ok(html.includes('class="hd-acts"'));
  assert.ok(html.includes('.hd-acts button.b{padding:7px 11px;font-size:13px;white-space:nowrap}'));
});
t('table cells align top and wrapped text columns enforce readable min-width to prevent vertical clipping',()=>{
  assert.ok(html.includes('th,td{vertical-align:top}'));
  assert.ok(html.includes('.tw td[style*="white-space:normal"]{min-width:210px}'));
});
t('breakpoints cover desktop (1181px+), tablet landscape (1024px), tablet portrait (760px), and phones (540px)',()=>{
  assert.ok(html.includes('@media (min-width:1181px)'));
  assert.ok(html.includes('@media (max-width:1024px)'));
  assert.ok(html.includes('@media (max-width:760px)'));
  assert.ok(html.includes('@media (max-width:540px)'));
  assert.ok(html.includes('.subtabs{flex-wrap:nowrap;overflow-x:auto'));
  assert.ok(html.includes('class="row exleg"'));
});
console.log(`\n${pass} round 22 responsive layout checks passed (mobile, tablet, laptop, desktop)`);
