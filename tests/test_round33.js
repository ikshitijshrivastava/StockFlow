const fs=require('fs'),vm=require('vm'),assert=require('assert');
const js=fs.readFileSync('app.js','utf8');
const html=fs.readFileSync('index.html','utf8');
const faq=fs.readFileSync('USER-FAQ-GUIDE.md','utf8');
const grab=(a,b)=>{const i=js.indexOf(a),j=js.indexOf(b,i);if(i<0||j<0)throw new Error('marker '+a);return js.slice(i,j)};
const helpers=grab('const rnd=n=>','const canCreateCh=');
const billing=grab('const money=n=>','const billBadge=');
const pure2=grab('/*PURE2-BEGIN*/','/*PURE2-END*/');
const pure11=grab('/*PURE11-BEGIN*/','/*PURE11-END*/');
const pure13=grab('/*PURE13-BEGIN*/','/*PURE13-END*/');
const pure18=grab('/*PURE18-BEGIN*/','/*PURE18-END*/');
const ctx={};vm.createContext(ctx);
vm.runInContext(`me={name:'Asha',uid:'u1'};${helpers}\n${billing}\n${pure2}\n${pure11}\n${pure13}\n${pure18}\nglobalThis.T={HELP_DOCS,searchHelpDocs,answerHelpQuestion,helpQueryTokens};`,ctx);
const T=ctx.T;
let pass=0;const t=(n,f)=>{f();pass++;console.log('ok  '+n)};

t('HELP_DOCS covers all 26 StockFlow-ERP topics with plain-English answers and sample questions',()=>{
  assert.ok(T.HELP_DOCS.length>=26,'expected >=26 help topics, got '+T.HELP_DOCS.length);
  T.HELP_DOCS.forEach(h=>{
    assert.ok(h.plainAnswer&&h.plainAnswer.length>20,'missing plainAnswer on '+h.id);
    assert.ok(Array.isArray(h.questions)&&h.questions.length>=1,'missing questions on '+h.id);
  });
});
t('sentence-based natural questions match the exact right help topic despite stop words and everyday synonyms',()=>{
  const a1=T.answerHelpQuestion('How do I shift stock from one godown to another?');
  assert.ok(a1&&a1.topic.id==='warehouse_transfer','expected warehouse_transfer, got '+(a1&&a1.topic.id));
  const a2=T.answerHelpQuestion('What is ITC and GSTR-3B in simple words?');
  assert.ok(a2&&a2.topic.id==='gst_plain_english','expected gst_plain_english, got '+(a2&&a2.topic.id));
  const a3=T.answerHelpQuestion('My customer has not paid — how do I send a WhatsApp reminder?');
  assert.ok(a3&&a3.topic.id==='receivables_aging','expected receivables_aging, got '+(a3&&a3.topic.id));
  const a4=T.answerHelpQuestion('What is the difference between Credit Note and Debit Note?');
  assert.ok(a4&&a4.topic.id==='credit_debit_notes','expected credit_debit_notes, got '+(a4&&a4.topic.id));
  const a5=T.answerHelpQuestion('How do I scan a supplier PDF or photo bill?');
  assert.ok(a5&&a5.topic.id==='purchase_ocr','expected purchase_ocr, got '+(a5&&a5.topic.id));
});
t('fuzzy search tolerates typos in sentences and single keywords',()=>{
  const r1=T.searchHelpDocs('tranfer stok betwen godown','');
  assert.ok(r1.length>0&&r1[0].id==='warehouse_transfer');
  const r2=T.searchHelpDocs('verfy bakup file sha256','');
  assert.ok(r2.length>0&&r2[0].id==='backups');
});
t('Help UI wires Best Answer box, quick sample questions, plain-English dictionary, and USER-FAQ-GUIDE.md',()=>{
  assert.ok(js.includes('const HELP_SAMPLE_QUESTIONS='));
  assert.ok(js.includes('const PLAIN_ACCOUNTING_GLOSSARY='));
  assert.ok(js.includes('window.askHelpSample='));
  assert.ok(html.includes('Plain-English Business &amp; GST Dictionary'));
  assert.ok(faq.includes('Plain-English Dictionary')&&faq.includes('Input Tax Credit')&&faq.includes('Credit Note'));
});
console.log(`\n${pass} round 33 robust sentence-aware fuzzy Help & non-accountant FAQ checks passed`);
