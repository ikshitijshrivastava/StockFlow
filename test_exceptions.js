const fs=require('fs'),vm=require('vm'),assert=require('assert');
const js=fs.readFileSync('app.js','utf8');
const grab=(a,b)=>{const i=js.indexOf(a),j=js.indexOf(b,i);if(i<0||j<0)throw new Error('marker '+a);return js.slice(i,j)};
const helpers=grab('const rnd=n=>','const canCreateCh=');
const billing=grab('const money=n=>','const billBadge=');
const pure=grab('/*PURE-BEGIN*/','/*PURE-END*/');
const ctx={};vm.createContext(ctx);
vm.runInContext(`me={name:'Asha',uid:'u1'};${helpers}\n${billing}\n${pure}\nglobalThis.T={approverProblem,exceptionRecord,directLinesFor,receiveCalc,billLinesFor,salesSummary,receivables,stockAvail,stockValueRows,pendingChallanRows,exceptionRows,purchaseSummary,csvCell,toCSV,inRange,billTotals,money};`,ctx);
const T=ctx.T;
const ITEMS={A:{id:'A',code:'A',name:'Item A',rate:100,gst:18,hsn:'1001',unit:'pcs'},B:{id:'B',code:'B',name:'Item B',rate:300,gst:5,hsn:'2002',unit:'pcs'}};
let pass=0;const t=(n,f)=>{f();pass++;console.log('ok  '+n)};
const near=(a,b,m)=>assert.ok(Math.abs(a-b)<0.0001,`${m}: expected ${b}, got ${a}`);

// ---- approvals: the user who raised the exception approves it on the popup
t('an exception is approved by the same user who raised it',()=>{
  assert.strictEqual(T.approverProblem('keeper','u1','u1'),null);
  assert.strictEqual(T.approverProblem('admin','u1','u1'),null)});
t('an exception naming someone else as approver is refused',()=>{
  assert.match(T.approverProblem('manager','u2','u1'),/raised it/)});
t('exception record keeps who asked, who approved, and when',()=>{
  const r=T.exceptionRecord('Stock out beyond availability','  short by 3  ',{name:'Asha',uid:'u1'},{approverUid:'u1',approver:'Asha',approverRole:'keeper'},1234);
  assert.deepEqual(r,{type:'Stock out beyond availability',reason:'short by 3',by:'Asha',byUid:'u1',approver:'Asha',approverUid:'u1',approverRole:'keeper',at:1234})});
t('exception reason is capped at 300 characters',()=>{
  assert.strictEqual(T.exceptionRecord('x','y'.repeat(999),{name:'a',uid:'u'},{approverUid:'b',approver:'c',approverRole:'manager'},1).reason.length,300)});

// ---- goods receipts: over-receipt is an exception, not silently accepted
const PO=[{code:'A',name:'Item A',ordered:10,received:0,rate:100},{code:'B',name:'Item B',ordered:4,received:3,rate:300}];
t('receiving within the order needs no exception',()=>{
  const r=T.receiveCalc(PO,[10,1]);assert.strictEqual(r.over.length,0);assert.strictEqual(r.status,'received');
  assert.deepEqual(r.rec.map(x=>[x.normal,x.over]),[[10,0],[1,0]])});
t('partial receipt is marked partial',()=>{
  const r=T.receiveCalc(PO,[4,0]);assert.strictEqual(r.status,'partial');assert.strictEqual(r.lines[0].received,4)});
t('over-receipt is split: normal part and exception part',()=>{
  const r=T.receiveCalc(PO,[12,3]);
  assert.strictEqual(r.over.length,2);
  assert.deepEqual(r.rec[0],{li:0,q:12,normal:10,over:2});
  assert.deepEqual(r.rec[1],{li:1,q:3,normal:1,over:2})});
t('receiving nothing is rejected',()=>{assert.throws(()=>T.receiveCalc(PO,[0,0]),/Enter a quantity/)});

// ---- direct bill (exception path with no challan)
t('direct bill: lines priced and taxed, empty rows skipped',()=>{
  const ls=T.directLinesFor([{code:'A',qty:2,rate:'90'},{code:'',qty:'',rate:''}],ITEMS,false);
  assert.strictEqual(ls.length,1);near(ls[0].taxable,180,'taxable');near(ls[0].cgst,16.2,'cgst');near(ls[0].amount,212.4,'amount')});
t('direct bill: inter-state uses IGST',()=>{
  const ls=T.directLinesFor([{code:'A',qty:1,rate:100}],ITEMS,true);near(ls[0].igst,18,'igst');near(ls[0].cgst,0,'cgst')});
t('direct bill: an item must be chosen for each line with quantity',()=>{
  assert.throws(()=>T.directLinesFor([{code:'',qty:1,rate:5}],ITEMS,false),/Choose an item/)});
t('direct bill: needs at least one line',()=>{
  assert.throws(()=>T.directLinesFor([{code:'A',qty:0,rate:5}],ITEMS,false),/Add at least one line/)});
t('direct bill: negative rate rejected',()=>{
  assert.throws(()=>T.directLinesFor([{code:'A',qty:1,rate:-5}],ITEMS,false),/cannot be negative/)});

// ---- billing beyond the challan needs over:true; without it the guard still holds
t('billing beyond pending is blocked without the exception flag',()=>{
  const l={kind:'item',ref:'A',code:'A',name:'Item A',out:5,billed:0,returned:0};
  assert.throws(()=>T.billLinesFor([l],[{qty:8}],ITEMS,false),/only 5 pending/)});
t('billing beyond pending goes through with the exception flag',()=>{
  const l={kind:'item',ref:'A',code:'A',name:'Item A',out:5,billed:0,returned:0};
  const r=T.billLinesFor([l],[{qty:8}],ITEMS,false,{over:true});assert.strictEqual(r.used[0].q,8);near(r.lines[0].taxable,800,'taxable')});

// ---- stock: negative after exceptions, valued honestly
t('stock availability can go negative after an approved short issue',()=>{
  const rows=[{wh:'W',item:'A',type:'in',qty:5},{wh:'W',item:'A',type:'out',qty:8,exception:{}}];
  assert.strictEqual(T.stockAvail(rows)[0].avail,-3)});
t('stock value shows negative value for negative stock and skips zero rows',()=>{
  const rows=[{wh:'W',item:'A',type:'in',qty:5},{wh:'W',item:'A',type:'out',qty:8},{wh:'W',item:'B',type:'in',qty:2},{wh:'W',item:'B',type:'out',qty:2}];
  const v=T.stockValueRows(rows,ITEMS,{W:{name:'Main'}});
  assert.strictEqual(v.length,1);assert.strictEqual(v[0].qty,-3);near(v[0].value,-300,'value');assert.strictEqual(v[0].wh,'Main')});

// ---- reports
const BILLS=[
  {date:'2026-10-02',cancelled:false,party:'Acme',taxable:100,tax:18,total:118,payments:[{amount:50}],paid:50,status:'partial'},
  {date:'2026-10-05',cancelled:false,party:'Acme',taxable:200,tax:36,total:236,payments:[{amount:236}],paid:236,status:'paid'},
  {date:'2026-10-07',cancelled:true,party:'Zed',taxable:999,tax:0,total:999,payments:[],paid:0,status:'cancelled'},
  {date:'2026-09-30',cancelled:false,party:'Beta',taxable:50,tax:9,total:59,payments:[],paid:0,status:'unpaid'}];
t('sales summary: excludes cancelled bills and bills outside the period',()=>{
  const s=T.salesSummary(BILLS,'2026-10-01','2026-10-31');
  assert.strictEqual(s.count,2);near(s.total,354,'total');near(s.paid,286,'paid');near(s.balance,68,'balance')});
t('receivables: only parties who still owe, largest first, cancelled ignored',()=>{
  const r=T.receivables(BILLS);
  assert.deepEqual(r.map(x=>x.party),['Acme','Beta']);near(r[0].balance,68,'Acme owes 68');near(r[1].balance,59,'Beta owes 59')});
t('pending challans: only challans with quantity left to bill',()=>{
  const cs=[{no:'CH-1',date:'2026-10-01',party:'P',status:'dispatched',lines:[{out:10,billed:10,returned:0},{out:5,billed:2,returned:0}]},
            {no:'CH-2',date:'2026-10-01',party:'Q',status:'cancelled',lines:[{out:5,billed:0,returned:0}]},
            {no:'CH-3',date:'2026-10-01',party:'R',status:'dispatched',lines:[{out:4,billed:0,returned:4}]}];
  const p=T.pendingChallanRows(cs);assert.deepEqual(p.map(x=>x.no),['CH-1']);assert.strictEqual(p[0].pending,3)});
t('exceptions report: every approval, newest first, with its kind',()=>{
  const ex=e=>({type:'T',reason:'r',by:'Asha',approver:'Ravi',at:e});
  const rows=T.exceptionRows(
    [{no:'INV-1',date:'2026-10-01',exception:ex(300)},{no:'INV-2',date:'2026-10-01',exception:null}],
    [{no:'CH-9',date:'2026-10-01',exception:ex(100)}],
    [{ref:'CH-9',at:Date.UTC(2026,9,3),exception:ex(200)},{ref:'x',at:1,exception:null}],
    [{no:'PO-1',date:'2026-10-02',exception:ex(50)}]);
  assert.deepEqual(rows.map(r=>r.kind),['Bill','Stock','Challan','Purchase']);
  assert.deepEqual(rows.map(r=>r.at),[300,200,100,50])});
t('purchase summary values orders at rate and receipts at received quantity',()=>{
  const ps=[{status:'partial',date:'2026-10-03',lines:[{ordered:10,received:4,rate:5},{ordered:2,received:2,rate:10}]},{status:'cancelled',date:'2026-10-03',lines:[{ordered:100,received:0,rate:1}]}];
  const s=T.purchaseSummary(ps,'2026-10-01','2026-10-31');assert.strictEqual(s.count,1);near(s.ordered,70,'ordered');near(s.received,40,'received')});

// ---- CSV: safe for spreadsheets
t('CSV quotes commas, quotes and line breaks',()=>{
  assert.strictEqual(T.csvCell('a,b'),'"a,b"');assert.strictEqual(T.csvCell('say "hi"'),'"say ""hi"""');assert.strictEqual(T.csvCell('x\ny'),'"x\ny"')});
t('CSV neutralises formula injection in text cells',()=>{
  assert.ok(T.csvCell('=HYPERLINK("x")').includes("'=HYPERLINK"),'quoted cell still carries the text guard');
  assert.strictEqual(T.csvCell('+1-800').startsWith("'+"),true);
  assert.strictEqual(T.csvCell('@SUM(A1)').startsWith("'@"),true)});
t('CSV leaves real numbers alone, including negatives',()=>{
  assert.strictEqual(T.csvCell(-3),'-3');assert.strictEqual(T.csvCell(118.5),'118.5');assert.strictEqual(T.csvCell(0),'0')});
t('CSV file has header then rows, CRLF line endings',()=>{
  assert.strictEqual(T.toCSV(['A','B'],[[1,'x,y']]),'A,B\r\n1,"x,y"')});

console.log(`\n${pass} exception, purchase, report and CSV tests passed`);
