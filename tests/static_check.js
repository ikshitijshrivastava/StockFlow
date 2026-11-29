// Static checks on index.html: broken inline handlers, form reads of missing elements,
// duplicate top-level declarations (which stop the whole app loading), and script syntax.
const fs=require('fs');
const html=fs.readFileSync(process.argv[2]||'index.html','utf8');
const js=html.match(/<script>([\s\S]*)<\/script>/)[1];
const problems=[];
const names=(re)=>[...js.matchAll(re)].map(m=>m[1]);
const defined=new Set([
  ...names(/(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=/g),
  ...names(/window\.([A-Za-z_$][\w$]*)\s*=/g),
  ...names(/function\s+([A-Za-z_$][\w$]*)\s*\(/g)]);
const builtins=new Set(['window','document','auth','confirm','alert','event','this','console','location','return','if','else','new']);
const handlers=[...html.matchAll(/on(?:click|change|input|submit)="([^"]*)"/g)].map(m=>m[1].replace(/&quot;/g,'"'));
for(const h of handlers){
  for(const m of h.matchAll(/(^|[^.\w$])([A-Za-z_$][\w$]*)\s*\(/g)){
    const n=m[2];
    if(builtins.has(n)||defined.has(n))continue;
    problems.push(`inline handler calls undefined "${n}": ${h.slice(0,70)}`);
  }
}
const idsInPage=new Set([...html.matchAll(/id="([\w-]+)"/g)].map(m=>m[1]));
// templated ids like id="bq${i}" are generated at runtime: accept any id that starts with the fixed prefix followed by digits/underscores
const templated=[...html.matchAll(/id="([\w-]*)\$\{[^"]*"/g)].map(m=>m[1]);
const knownId=id=>idsInPage.has(id)||templated.some(p=>id.startsWith(p)&&/^[\d_]*$/.test(id.slice(p.length)));
for(const m of js.matchAll(/gv\("([\w-]+)"\)/g))
  if(!knownId(m[1]))problems.push(`gv("${m[1]}") reads an element id that is never rendered`);
for(const m of js.matchAll(/\$\("#([\w-]+)"\)/g))
  if(!knownId(m[1]))problems.push(`$("#${m[1]}") reads an element id that is never rendered`);
const count={};
for(const m of js.matchAll(/^(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=/gm))count[m[1]]=(count[m[1]]||0)+1;
for(const [k,v] of Object.entries(count))if(v>1)problems.push(`duplicate top-level declaration: ${k}`);
try{new Function(js)}catch(e){problems.push('script syntax error: '+e.message)}
console.log(problems.length?problems.map(p=>'PROBLEM: '+p).join('\n'):'static checks: no problems found');
console.log(`(checked ${handlers.length} inline handlers and ${js.length} bytes of script)`);
process.exitCode=problems.length?1:0;
