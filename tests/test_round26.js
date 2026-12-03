const fs=require('fs'),vm=require('vm'),assert=require('assert');
const js=fs.readFileSync('app.js','utf8');
const html=fs.readFileSync('index.html','utf8');
const grab=(a,b)=>{const i=js.indexOf(a),j=js.indexOf(b,i);if(i<0||j<0)throw new Error('marker '+a);return js.slice(i,j)};
const helpers=grab('const rnd=n=>','const canCreateCh=');
const pure25=grab('/*PURE25-BEGIN*/','/*PURE25-END*/');
const pure26=grab('/*PURE26-BEGIN*/','/*PURE26-END*/');
const ctx={};vm.createContext(ctx);
const availFn=js.slice(js.indexOf('const avail='),js.indexOf('\n',js.indexOf('const avail='))+1);
vm.runInContext(`me={name:'Asha',uid:'u1',role:'admin'};const toPaise=n=>Math.round((Number(n)||0)*100);${availFn}${helpers}\n${pure25}\n${pure26}\nglobalThis.T={stockBalId,mergeStockDeltas,detectStockDrift,lowStockAlerts,filterStockMoves,nextQuoteStatus};`,ctx);
const T=ctx.T;
let pass=0;const t=(n,f)=>{f();pass++;console.log('ok  '+n)};

t('mergeStockDeltas consolidates multiple lines for the same warehouse and item cleanly',()=>{
  const m=T.mergeStockDeltas([{wh:'w1',item:'P1',delta:10},{wh:'w1',item:'P1',delta:5},{wh:'w2',item:'P1',delta:-3},{wh:'w1',item:'P2',delta:4},{wh:'w1',item:'P2',delta:-4}]);
  assert.strictEqual(m.length,2);
  assert.strictEqual(m.find(x=>x.wh==='w1'&&x.item==='P1').delta,15);
  assert.strictEqual(m.find(x=>x.wh==='w2'&&x.item==='P1').delta,-3);
});
t('detectStockDrift spots missing or mismatched cloud balances against the permanent ledger',()=>{
  const ledger={'w1|P1':{in:100,out:30,return:5,damage:0},'w2|P1':{in:20,out:0,return:0,damage:0}};
  const cloud={[T.stockBalId('w1','P1')]:{wh:'w1',item:'P1',avail:75},[T.stockBalId('w2','P1')]:{wh:'w2',item:'P1',avail:10}};
  const d=T.detectStockDrift(ledger,cloud);
  assert.strictEqual(d.length,1);assert.strictEqual(d[0].wh,'w2');assert.strictEqual(d[0].ledgerAvail,20);assert.strictEqual(d[0].cloudAvail,10);
});
t('lowStockAlerts flags items at or below reorder level sorted by shortfall',()=>{
  const its=[{id:'P1',code:'P1',name:'Panel',unit:'pcs',minStock:20},{id:'P2',code:'P2',name:'Inverter',unit:'pcs',minStock:5},{id:'P3',code:'P3',name:'Cable',unit:'mtr',minStock:0}];
  const ledger={'w1|P1':{in:12,out:0,return:0,damage:0},'w1|P2':{in:10,out:0,return:0,damage:0}};
  const lows=T.lowStockAlerts(its,ledger);
  assert.strictEqual(lows.length,1);assert.strictEqual(lows[0].id,'P1');assert.strictEqual(lows[0].shortfall,8);
});
t('filterStockMoves filters by warehouse and free-text query across item, ref and user',()=>{
  const mv=[{wh:'w1',item:'P1',type:'in',ref:'PUR-01',by:'Asha'},{wh:'w2',item:'P2',type:'out',ref:'CH-09',by:'Ravi'}];
  assert.strictEqual(T.filterStockMoves(mv,{wh:'w1',q:''}).length,1);
  assert.strictEqual(T.filterStockMoves(mv,{wh:'',q:'ch-09'}).length,1);
  assert.strictEqual(T.filterStockMoves(mv,{wh:'',q:'ravi'}).length,1);
});
t('nextQuoteStatus enforces valid lifecycle transitions and blocks reopening cancelled quotes',()=>{
  assert.strictEqual(T.nextQuoteStatus('sent','accepted'),'accepted');
  assert.strictEqual(T.nextQuoteStatus('sent','cancelled'),'cancelled');
  assert.throws(()=>T.nextQuoteStatus('cancelled','accepted'),/cannot be reopened/);
  assert.throws(()=>T.nextQuoteStatus('sent','bogus'),/Invalid quotation status/);
});
t('UI wires atomic warehouse transfer, reconcile balances, reorder level input, and quotation status actions',()=>{
  assert.ok(js.includes('window.transferStock='));
  assert.ok(js.includes('window.reconcileStockBalances='));
  assert.ok(js.includes('window.setQuoteStatus='));
  assert.ok(html.includes('id="tf_from"')&&html.includes('id="imn"'));
});
console.log(`\n${pass} round 26 Phase-2 unified stock engine, transfers & ERP polish checks passed`);
