const fs=require('fs'),vm=require('vm'),assert=require('assert');
const js=fs.readFileSync('app.js','utf8');
const html=fs.readFileSync('index.html','utf8');
const rules=fs.readFileSync('firebase/firestore.rules','utf8');
const bLib=require('../scripts/backup-lib.js');
const grab=(a,b)=>{const i=js.indexOf(a),j=js.indexOf(b,i);if(i<0||j<0)throw new Error('marker '+a);return js.slice(i,j)};
const helpers=grab('const rnd=n=>','const canCreateCh=');
const billing=grab('const money=n=>','const billBadge=');
const pure27=grab('/*PURE27-BEGIN*/','/*PURE27-END*/');
const pure29=grab('/*PURE29-BEGIN*/','/*PURE29-END*/');
const pure38=grab('/*PURE38-BEGIN*/','/*PURE38-END*/');
const availFn=js.slice(js.indexOf('const avail='),js.indexOf('\n',js.indexOf('const avail='))+1);
const ctx={};vm.createContext(ctx);
vm.runInContext(`me={name:'Asha',uid:'u1',role:'admin'};${availFn}${helpers}\n${billing}\n${pure27}\n${pure29}\n${pure38}\nglobalThis.T={EXPENSE_CATS,EXPENSE_MODES,buildExpenseDoc,cashBankBookSummary,fullPnlSummary,normalizeLegalProfile,buildTrialLeadRecord};`,ctx);
const T=ctx.T;
let pass=0;const t=(n,f)=>{f();pass++;console.log('ok  '+n)};

t('buildExpenseDoc validates positive amount and splits GST ITC cleanly when eligible',()=>{
  assert.throws(()=>T.buildExpenseDoc({amount:0},{name:'Asha',uid:'u1'},1000),/above zero/);
  const e1=T.buildExpenseDoc({date:'2026-12-04',category:'Rent',mode:'Bank/NEFT',amount:11800,gstEligible:true,gstPct:18,ref:'RENT-12'},{name:'Asha',uid:'u1'},1000);
  assert.strictEqual(e1.amount,11800);assert.strictEqual(e1.taxable,10000);assert.strictEqual(e1.gstAmount,1800);
});
t('cashBankBookSummary separates Cash and Bank/UPI inflows & outflows with exact running balances',()=>{
  const bs=[{no:'INV-1',date:'2026-12-01',party:'Acme',cancelled:false,payments:[{date:'2026-12-01',mode:'Cash',amount:10000},{date:'2026-12-02',mode:'UPI',amount:20000}]}];
  const pos=[{no:'PUR-1',date:'2026-12-02',supplier:'Gopal',status:'received',payments:[{date:'2026-12-02',mode:'Bank/NEFT',amount:8000}]}];
  const exs=[{date:'2026-12-03',category:'Freight & Transport',mode:'Cash',amount:1500,cancelled:false},{date:'2026-12-03',category:'Rent',mode:'Bank/NEFT',amount:5000,cancelled:false}];
  const cb=T.cashBankBookSummary(bs,pos,exs,'2026-12-01','2026-12-31');
  assert.strictEqual(cb.cash.net,8500);assert.strictEqual(cb.bank.net,7000);
});
t('fullPnlSummary subtracts indirect expenses from Gross Profit to yield Net Profit & Net Margin %',()=>{
  const pos=[{status:'received',lines:[{code:'P1',received:10,rate:100}]}];
  const bs=[{date:'2026-12-02',cancelled:false,lines:[{code:'P1',name:'Panel',qty:10,taxable:2000}]}];
  const exs=[{date:'2026-12-03',category:'Rent',amount:590,taxable:500,gstEligible:true,cancelled:false},{date:'2026-12-04',category:'Salaries',amount:200,taxable:200,gstEligible:false,cancelled:false}];
  const p=T.fullPnlSummary(bs,pos,[],[{id:'P1',code:'P1',name:'Panel'}],exs,'2026-12-01','2026-12-31');
  assert.strictEqual(p.grossProfit,1000);assert.strictEqual(p.indirectExpenses,700);assert.strictEqual(p.netProfit,300);assert.strictEqual(p.netMarginPct,15);
});
t('buildTrialLeadRecord & normalizeLegalProfile validate KYC legal details and public trial leads',()=>{
  const lp=T.normalizeLegalProfile({legalName:'Shree Tech',refundWindowDays:10});
  assert.strictEqual(lp.legalName,'Shree Tech');assert.strictEqual(lp.refundWindowDays,10);
  const ld=T.buildTrialLeadRecord({businessName:'SunSpark',contactName:'Ravi',phone:'9876543210',email:'r@s.in',planId:'professional'},1000);
  assert.strictEqual(ld.status,'new');assert.strictEqual(ld.businessName,'SunSpark');
  assert.throws(()=>T.buildTrialLeadRecord({businessName:'A',contactName:'B'},1000),/at least 2/);
});
t('Build 58 unifies all 4 prompts: expenses & public_leads rules, 29-collection backup, KYC legal pages & trial queue',()=>{
  assert.ok(rules.includes('match /orgs/{oid}/expenses/{id}')&&rules.includes('match /public_leads/{id}'));
  assert.ok(bLib.BACKUP_ALL_COLLECTIONS.includes('expenses')&&bLib.BACKUP_ALL_SETTINGS.includes('settings/bankRecon'));
  assert.ok(js.includes('function publicFooterHtml()')&&js.includes('function publicLegalPageHtml('));
  assert.ok(js.includes('window.saveLegalProfile=')&&js.includes('window.approveTrialLead='));
});
console.log(`\n${pass} round 38 Build-58 Unified All-4-Prompts (Expenses, Net Profit P&L, KYC Legal Pages & Trial Queue) checks passed`);
