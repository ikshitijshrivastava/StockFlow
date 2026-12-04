const fs=require('fs'),vm=require('vm'),assert=require('assert');
const js=fs.readFileSync('app.js','utf8');
const html=fs.readFileSync('index.html','utf8');
const bLib=require('../scripts/backup-lib.js');
const grab=(a,b)=>{const i=js.indexOf(a),j=js.indexOf(b,i);if(i<0||j<0)throw new Error('marker '+a);return js.slice(i,j)};
const helpers=grab('const rnd=n=>','const canCreateCh=');
const billing=grab('const money=n=>','const billBadge=');
const pure4=grab('/*PURE4-BEGIN*/','/*PURE4-END*/');
const pure13=grab('/*PURE13-BEGIN*/','/*PURE13-END*/');
const pure36=grab('/*PURE36-BEGIN*/','/*PURE36-END*/');
const ctx={};vm.createContext(ctx);
vm.runInContext(`me={name:'Asha',uid:'u1',role:'admin'};${helpers}\n${billing}\n${pure4}\n${pure13}\n${pure36}\nglobalThis.T={parseIndianBankDate,parseIndianAmount,extractBankRefAndMode,bankTxFingerprint,parseBankGridRows,parseBankPlainTextLines,matchBankTransactions};`,ctx);
const T=ctx.T;
let pass=0;const t=(n,f)=>{f();pass++;console.log('ok  '+n)};

t('Indian bank date and lakh-comma amount parsers handle HDFC/SBI/ICICI/Axis formats cleanly',()=>{
  assert.strictEqual(T.parseIndianBankDate('04/12/2026'),'2026-12-04');
  assert.strictEqual(T.parseIndianBankDate('04-Dec-2026'),'2026-12-04');
  assert.strictEqual(T.parseIndianBankDate('2026-12-04'),'2026-12-04');
  assert.strictEqual(T.parseIndianAmount('1,25,000.50 Cr'),125000.5);
  assert.strictEqual(T.parseIndianAmount('₹ 25,000.00'),25000);
});
t('parseBankGridRows skips bank header banners and parses Excel/CSV debit & credit rows with UTR',()=>{
  const grid=[
    ['HDFC BANK STATEMENT','Account: 5020001234'],
    ['Date','Narration','Chq./Ref.No.','Withdrawal Amt.','Deposit Amt.','Closing Balance'],
    ['02/12/2026','UPI/433612998100/ABC TRADERS/OKICICI','433612998100','','25,000.00','1,45,000.00'],
    ['03/12/2026','NEFT/SBIN0001/GUJARAT SOLAR MFG','UTR99887766','18,400.00','','1,26,600.00']
  ];
  const rows=T.parseBankGridRows(grid);
  assert.strictEqual(rows.length,2);
  assert.strictEqual(rows[0].dir,'cr');assert.strictEqual(rows[0].amount,25000);assert.strictEqual(rows[0].mode,'UPI');assert.strictEqual(rows[0].utr,'433612998100');
  assert.strictEqual(rows[1].dir,'dr');assert.strictEqual(rows[1].amount,18400);assert.strictEqual(rows[1].mode,'NEFT/RTGS');
});
t('parseBankPlainTextLines extracts transactions from digital PDF text lines',()=>{
  const lines=[
    'Statement of Account',
    '02/12/2026 UPI/CR/433612998100/ABC TRADERS 25,000.00 CR 1,45,000.00',
    '03/12/2026 NEFT DR GUJARAT SOLAR 18,400.00 DR 1,26,600.00'
  ];
  const rows=T.parseBankPlainTextLines(lines);
  assert.strictEqual(rows.length,2);
  assert.strictEqual(rows[0].dir,'cr');assert.strictEqual(rows[0].amount,25000);
  assert.strictEqual(rows[1].dir,'dr');assert.strictEqual(rows[1].amount,18400);
});
t('matchBankTransactions prevents duplicates, spots exact & possible matches, and suggests unpaid Bills & Purchases',()=>{
  const bills=[
    {id:'b1',no:'INV-01',party:'Old Paid Corp',date:'2026-12-01',total:10000,payments:[{amount:10000,date:'2026-12-01',ref:'UTR111222333'}],cancelled:false},
    {id:'b2',no:'INV-02',party:'ABC Traders',date:'2026-12-01',total:25000,payments:[],cancelled:false}
  ];
  const purchases=[
    {id:'p1',no:'PUR-01',supplier:'Gujarat Solar Mfg',date:'2026-12-01',status:'received',lines:[{received:1,rate:18400,gst:0}],payments:[]}
  ];
  const txAlready={date:'2026-12-01',desc:'NEFT OLD PAID',dir:'cr',amount:10000,balance:50000,utr:'UTR111222333',mode:'NEFT/RTGS'};
  txAlready.fp=T.bankTxFingerprint(txAlready);
  const txUnpaid={date:'2026-12-02',desc:'UPI/433612998100/ABC TRADERS',dir:'cr',amount:25000,balance:75000,utr:'433612998100',mode:'UPI'};
  txUnpaid.fp=T.bankTxFingerprint(txUnpaid);
  const txSup={date:'2026-12-03',desc:'NEFT GUJARAT SOLAR MFG',dir:'dr',amount:18400,balance:56600,utr:'UTR88776655',mode:'NEFT/RTGS'};
  txSup.fp=T.bankTxFingerprint(txSup);
  const txPrevDone={date:'2026-11-30',desc:'PREV RECON',dir:'cr',amount:5000,balance:40000,utr:'UTR000111222',mode:'UPI'};
  txPrevDone.fp=T.bankTxFingerprint(txPrevDone);

  const res=T.matchBankTransactions([txAlready,txUnpaid,txSup,txPrevDone],bills,purchases,{[txPrevDone.fp]:{action:'matched'}});
  assert.strictEqual(res[0].status,'exact');assert.strictEqual(res[0].match.voucherNo,'INV-01');
  assert.strictEqual(res[1].status,'suggest');assert.strictEqual(res[1].suggestion.targetNo,'INV-02');
  assert.strictEqual(res[2].status,'suggest');assert.strictEqual(res[2].suggestion.targetNo,'PUR-01');
  assert.strictEqual(res[3].status,'done');
});
t('Bank Reconciliation UI, PDF reader hook, and settings/bankRecon backup parity are wired with zero rule changes',()=>{
  assert.ok(bLib.BACKUP_ALL_SETTINGS.includes('settings/bankRecon'));
  assert.ok(js.includes('function bankReconView()')&&js.includes('window.uploadBankStatement='));
  assert.ok(js.includes('window.saveApprovedBankRecon=')&&js.includes('withLock("saveBankRecon"'));
  assert.ok(html.includes('id="bank_file"'));
});
t('clickable top path bar, sidebar subgroup auto-scroll, sidebar version box, and 1-click permission recovery are wired',()=>{
  assert.ok(js.includes('function scrollActiveSidebarIntoView()'));
  assert.ok(js.includes('function pathBarHtml()')&&js.includes('class="crumb-btn"'));
  assert.ok(js.includes('window.goBack=')&&js.includes('window.clearDetailView='));
  assert.ok(js.includes('function sidebarVersionBox()')&&!js.includes('return `${setupUpdateBox()}'));
  assert.ok(js.includes('function permDeniedBanner()')&&js.includes('window.retryPermissionAccess='));
});
console.log(`\n${pass} round 36 Bank Statement Upload & Reconciliation V1 checks passed`);
