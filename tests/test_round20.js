const fs=require('fs'),vm=require('vm'),assert=require('assert');
const js=fs.readFileSync('app.js','utf8');
const html=fs.readFileSync('index.html','utf8');
const rules=fs.readFileSync('firebase/firestore.rules','utf8');
const grab=(a,b)=>{const i=js.indexOf(a),j=js.indexOf(b,i);if(i<0||j<0)throw new Error('marker '+a);return js.slice(i,j)};
const helpers=grab('const rnd=n=>','const canCreateCh=');
const billing=grab('const money=n=>','const billBadge=');
const pure4=grab('/*PURE4-BEGIN*/','/*PURE4-END*/');
const pure9=grab('/*PURE9-BEGIN*/','/*PURE9-END*/');
const pure20=grab('/*PURE20-BEGIN*/','/*PURE20-END*/');
const fyFn=js.slice(js.indexOf('function fyOf('),js.indexOf('\n',js.indexOf('function fyOf('))+1);
const ctx={};vm.createContext(ctx);
vm.runInContext(`me={name:'Asha',uid:'u1'};${helpers}\n${billing}\n${pure4}\n${pure9}\n${fyFn}\n${pure20}\nglobalThis.T={validateGstinChecksum,validateVehicleNo,validateHsn,ewayThresholdFor,fyDocNo,EWAY_TX_MATRIX,isEwbNumberReused,validateEwayPayload,nicEwayGenerateJson,canCancelEway,canExtendEway,nicPartBUpdateJson,nicExtendValidityJson,nicCancelEwayJson,nicMultiVehicleJson,pendingChallanAging,expiringEwayAlerts,openReturnableTools,ewayPending};`,ctx);
const T=ctx.T;
let pass=0;const t=(n,f)=>{f();pass++;console.log('ok  '+n)};

t('GSTIN checksum, vehicle format, and HSN 4/6/8-digit validators work strictly',()=>{
  assert.strictEqual(T.validateGstinChecksum('22AEOPJ4470R3ZV'),true);
  assert.strictEqual(T.validateGstinChecksum('22BSTPM3817R1ZY'),true);
  assert.strictEqual(T.validateGstinChecksum('22AEOPJ4470R3ZZ'),false);
  assert.strictEqual(T.validateVehicleNo('CG04LX0862'),true);
  assert.strictEqual(T.validateVehicleNo('MH12AB1234'),true);
  assert.strictEqual(T.validateVehicleNo('INVALID123'),false);
  assert.strictEqual(T.validateHsn('8541'),true);
  assert.strictEqual(T.validateHsn('85414300'),true);
  assert.strictEqual(T.validateHsn('85'),false);
});
t('State-wise intra-state threshold applies per state, while inter-state always enforces Rs 50,000',()=>{
  assert.strictEqual(T.ewayThresholdFor('27','27',{}),100000);
  assert.strictEqual(T.ewayThresholdFor('22','22',{}),50000);
  assert.strictEqual(T.ewayThresholdFor('27','22',{}),50000);
  assert.strictEqual(T.ewayThresholdFor('22','22',{'22':75000}),75000);
});
t('Financial-year-wise distinct serial numbering works for INV, DC, and RDC',()=>{
  assert.strictEqual(T.fyDocNo('INV','2026-10-15',1),'INV/26-27/0001');
  assert.strictEqual(T.fyDocNo('DC','2026-10-15',12),'DC/26-27/0012');
  assert.strictEqual(T.fyDocNo('RDC','2027-02-10',3),'RDC/26-27/0003');
});
t('NIC v1.03 payload & anti-reuse guardrail enforce 1:1 challan-to-EWB link and Rule 55 suppression',()=>{
  const co={gstin:'22BSTPM3817R1ZY',name:'Shree Solar Synergy',addr:'Byron Bazar',place:'Raipur',pincode:'492001'};
  const dc={id:'dc1',no:'DC/26-27/0001',date:'2026-10-15',party:'Client A',gstin:'22AEOPJ4470R3ZV',addr:'Bhanpuri',toPlace:'Raipur',toPincode:'492001',approxTotal:120000,lines:[{code:'P1',name:'Solar Panel',hsn:'85414300',unit:'pcs',out:10,rate:10000,gst:5}]};
  const meta={txKey:'project_batch',vehicleNo:'CG04LX0862',distance:25,toPincode:'492001',ewbNo:'123456789012'};
  const v1=T.validateEwayPayload(dc,co,meta,[],{});
  assert.strictEqual(v1.ok,true,JSON.stringify(v1.errors));
  const vReuse=T.validateEwayPayload({...dc,id:'dc2'},co,meta,[{docId:'dc1',ewbNo:'123456789012',status:'active'}],{});
  assert.strictEqual(vReuse.ok,false);
  assert.ok(vReuse.errors.some(e=>/Anti-reuse/.test(e)));
  const payload=T.nicEwayGenerateJson(dc,co,meta);
  assert.strictEqual(payload.schema,'v1.03');
  assert.strictEqual(payload.billLists[0].docType,'CHL');
  assert.strictEqual(payload.billLists[0].subSupplyType,8);
  assert.strictEqual(payload.billLists[0].subSupplyDesc,'Movement for installation / works contract');
  const suppressedBill={id:'b1',no:'INV/26-27/0001',total:150000,cancelled:false,goodsAlreadyMovedViaRule55:true,ewbSuppressed:true};
  assert.strictEqual(T.ewayPending([suppressedBill],co).length,0);
});
t('Lifecycle windows (24h cancel, +-8h extend), 30/90/180+ aging, 6h expiring alerts, and returnable tools work',()=>{
  const now=1700000000000;
  assert.strictEqual(T.canCancelEway({status:'active',generatedAt:now-2*3600*1000},now),true);
  assert.strictEqual(T.canCancelEway({status:'active',generatedAt:now-26*3600*1000},now),false);
  assert.strictEqual(T.canExtendEway({status:'active',validUpto:now+4*3600*1000},now),true);
  assert.strictEqual(T.canExtendEway({status:'active',validUpto:now+12*3600*1000},now),false);
  const alerts=T.expiringEwayAlerts([{id:'e1',ewbNo:'111122223333',docNo:'DC/26-27/0001',status:'active',validUpto:now+2*3600*1000},{id:'e2',ewbNo:'444455556666',docNo:'DC/26-27/0002',status:'active',validUpto:now+10*3600*1000}],now,6);
  assert.strictEqual(alerts.length,1);assert.strictEqual(alerts[0].id,'e1');
  const aging=T.pendingChallanAging([
    {id:'c1',no:'DC-1',date:'2023-01-01',party:'A',status:'dispatched',lines:[{out:5,billed:0,returned:0}]},
    {id:'c2',no:'RDC-1',date:'2023-10-01',party:'B',challanKind:'returnable_tools',status:'dispatched',lines:[{out:2,billed:0,returned:0}]}
  ],now);
  assert.strictEqual(aging.length,2);assert.strictEqual(aging[0].bucket,'180+ days');
  assert.strictEqual(T.openReturnableTools([{id:'c2',challanKind:'returnable_tools',status:'dispatched',lines:[{out:2,billed:0,returned:0}]}]).length,1);
});
t('Multi-industry Transaction Matrix, 3-copy Rule 55 print, and Firestore rules are complete',()=>{
  assert.ok(Object.keys(T.EWAY_TX_MATRIX).length>=10);
  assert.ok(html.includes('Copy 1: Original for Consignee'));
  assert.ok(html.includes('Copy 2: Duplicate for Transporter'));
  assert.ok(html.includes('Copy 3: Triplicate for Consignor'));
  assert.ok(html.includes('Goods Already Moved via Rule 55 Challans'));
  assert.ok(rules.includes('match /orgs/{oid}/projects/{id}'));
  assert.ok(rules.includes('match /orgs/{oid}/eway_bills/{id}'));
  assert.ok(rules.includes('match /orgs/{oid}/settings/ewayConfig'));
});
console.log(`\n${pass} round 20 checks passed (Rule 55 Projects, Returnable Tools, NIC v1.03 E-Way Bill, Lifecycle, Compliance Dashboard)`);
