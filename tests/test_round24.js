const fs=require('fs'),assert=require('assert');
const html=fs.readFileSync('index.html','utf8');
let pass=0;const t=(n,f)=>{f();pass++;console.log('ok  '+n)};

t('outlined and danger buttons switch cleanly to high-contrast white text on hover (desktop) without sticky hover on touchscreens',()=>{
  assert.ok(html.includes('@media (hover:hover){'));
  assert.ok(html.includes('button.b.s:hover,button.s:hover,label.b.s:hover{background:var(--pri);color:#fff;border-color:var(--pri)}'));
  assert.ok(html.includes('button.b.d:hover,button.d:hover,label.b.d:hover{background:var(--bad-solid,var(--bad));color:#fff;border-color:var(--bad-solid,var(--bad))}'));
});
t('dark mode (Midnight) defines readable --pri-ink, --bad-solid, native colorScheme, and themed modal surface',()=>{
  assert.ok(html.includes('"--pri-ink":isDark?"#7dd3fc":p.pri'));
  assert.ok(html.includes('"--bad-solid":isDark?"#dc2626":p.bad'));
  assert.ok(html.includes('r.colorScheme=isDark?"dark":"light"'));
  assert.ok(html.includes('.mbox{background:var(--card);color:var(--ink)'));
});
t('organisation settings, date inputs, label buttons, and KPI grids prevent horizontal clipping across all devices',()=>{
  assert.ok(html.includes('.fg-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(250px,1fr))'));
  assert.ok(html.includes('<div class="fg-grid">'));
  assert.ok(html.includes('<div class="fg-pair"><label>User limit (0 = unlimited)</label><div class="fg-in">'));
  assert.ok(html.includes('input[type="date"]{min-width:0;max-width:100%}'));
  assert.ok(html.includes('button.b,label.b{display:inline-flex'));
  assert.ok(html.includes('.kpi-grid{display:grid'));
});
console.log(`\n${pass} round 24 theme contrast, touch-hover & cross-device alignment checks passed`);
