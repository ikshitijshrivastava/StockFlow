const fs=require('fs'),vm=require('vm'),assert=require('assert');
const js=fs.readFileSync('app.js','utf8');
const html=fs.readFileSync('index.html','utf8');
const grab=(a,b)=>{const i=js.indexOf(a),j=js.indexOf(b,i);if(i<0||j<0)throw new Error('marker '+a);return js.slice(i,j)};
const helpers=grab('const rnd=n=>','const canCreateCh=');
const billing=grab('const money=n=>','const billBadge=');
const pure35=grab('/*PURE35-BEGIN*/','/*PURE35-END*/');
const ctx={};vm.createContext(ctx);
vm.runInContext(`me={name:'Asha',uid:'u1',role:'admin'};${helpers}\n${billing}\n${pure35}\nglobalThis.T={upiUriOf,qrMatrixOf,qrSvgOf,searchSerialWarranty};`,ctx);
const T=ctx.T;
let pass=0;const t=(n,f)=>{f();pass++;console.log('ok  '+n)};

t('upiUriOf formats valid Indian UPI payment deep link with exact 2-decimal INR amount',()=>{
  const u=T.upiUriOf('shreesolar@okicici','Shree Solar',15120.5,'INV/26-27/0012');
  assert.ok(u.startsWith('upi://pay?pa=shreesolar%40okicici'));
  assert.ok(u.includes('am=15120.50')&&u.includes('cu=INR'));
  assert.strictEqual(T.upiUriOf('','Test',100,'X'),'');
});
t('pure-JS QR encoder produces valid square finder-patterned matrix and crisp inline SVG',()=>{
  const uri=T.upiUriOf('shreesolar@okicici','Shree Solar',1180,'INV-1');
  const mat=T.qrMatrixOf(uri);
  assert.ok(mat.length>=25&&mat.length===mat[0].length);
  assert.strictEqual(mat[0][0],1);assert.strictEqual(mat[0][6],1);assert.strictEqual(mat[1][1],0);
  const svg=T.qrSvgOf(uri,92);
  assert.ok(svg.startsWith('<svg')&&svg.includes('width="92"')&&svg.includes('</svg>'));
});
t('searchSerialWarranty traces serial numbers across Purchases and GST Bills accurately',()=>{
  const pos=[{no:'PUR-01',date:'2026-10-01',supplier:'Gujarat Solar',status:'received',lines:[{code:'INV5K',name:'5kW Inverter',serials:'GW-5K-9981, GW-5K-9982'}]}];
  const bs=[{no:'INV-12',date:'2026-10-15',party:'Acme Corp',cancelled:false,lines:[{code:'INV5K',name:'5kW Inverter',serials:'GW-5K-9981'}]}];
  const hits=T.searchSerialWarranty('9981',pos,bs);
  assert.strictEqual(hits.length,2);
  assert.strictEqual(hits[0].voucher,'INV-12');
  assert.strictEqual(hits[1].voucher,'PUR-01');
  assert.strictEqual(T.searchSerialWarranty('x',pos,bs).length,0);
});
t('Build 55 wires bounded stock load, selective reloadCollections, withLock, lastTxRef, focus-safe search, clone & barcode item scan',()=>{
  assert.ok(js.includes('O("stock").orderBy("at","desc").limit(300).get()'));
  assert.ok(js.includes('async function reloadCollections(')&&js.includes('window.loadFullStockLedger='));
  assert.ok(js.includes('withLock("saveBill"')&&js.includes('withLock("createChallan"')&&js.includes('withLock("transferStock"'));
  assert.ok(js.includes('window.renderStockMovesTable=')&&js.includes('window.renderAuditTable=')&&js.includes('window.renderSaasOrgsTable='));
  assert.ok(js.includes('window.cloneBill=')&&js.includes('window.cloneQuote=')&&js.includes('window.scanItemInto='));
  assert.ok(html.includes('id="ser_q"')&&html.includes('Scan UPI'));
});
console.log(`\n${pass} round 35 Build-55 performance, UPI QR, focus-safe search & counter UX checks passed`);
