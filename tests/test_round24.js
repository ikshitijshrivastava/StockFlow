const fs=require('fs'),assert=require('assert');
const html=fs.readFileSync('index.html','utf8');
let pass=0;const t=(n,f)=>{f();pass++;console.log('ok  '+n)};

t('outlined and danger buttons switch cleanly to high-contrast white text on hover/focus across all themes',()=>{
  assert.ok(html.includes('button.b.s:hover,button.b.s:focus-visible,button.s:hover,button.s:focus-visible{background:var(--pri);color:#fff;border-color:var(--pri)}'));
  assert.ok(html.includes('button.b.d:hover,button.b.d:focus-visible,button.d:hover,button.d:focus-visible{background:var(--bad-solid,var(--bad));color:#fff;border-color:var(--bad-solid,var(--bad))}'));
});
t('dark mode (Midnight) defines readable --pri-ink, --bad-solid, and themed modal surface',()=>{
  assert.ok(html.includes('"--pri-ink":isDark?"#7dd3fc":p.pri'));
  assert.ok(html.includes('"--bad-solid":isDark?"#dc2626":p.bad'));
  assert.ok(html.includes('.mbox{background:var(--card);color:var(--ink)'));
});
t('organisation settings lock each input with its Save button inside responsive .fg-grid / .fg-pair cells',()=>{
  assert.ok(html.includes('.fg-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(250px,1fr))'));
  assert.ok(html.includes('<div class="fg-grid">'));
  assert.ok(html.includes('<div class="fg-pair"><label>User limit (0 = unlimited)</label><div class="fg-in">'));
  assert.ok(html.includes('.g>div{min-width:0}'));
});
console.log(`\n${pass} round 24 theme contrast & settings alignment checks passed`);
