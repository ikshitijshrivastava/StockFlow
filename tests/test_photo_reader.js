// Photo/PDF invoices: duplicate check and mapping of the reader's answer, run from index.html.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const html = fs.readFileSync(path.resolve(__dirname, '..', 'index.html'), 'utf8');

function block(startMarker) {
  const i = html.indexOf(startMarker);
  if (i === -1) throw new Error('missing ' + startMarker);
  if (html.slice(i).startsWith('const')) return html.slice(i, html.indexOf('\n', i));
  let depth = 0, started = false, j = html.indexOf('{', i);
  for (;; j++) {
    const c = html[j];
    if (c === '{') { depth++; started = true; }
    else if (c === '}') { depth--; if (started && depth === 0) return html.slice(i, j + 1); }
  }
}
const src = [
  block('\nconst normKey=').replace(/^\n/, ''),
  block('function fyOf('),
  block('function invKey('),
  block('function findDuplicateInvoice('),
  block('function applyReaderProposal('),
].join('\n');

let purchases = [];
let dp = null, drawn = 0, said = [];
const dpNew = () => ({ source: 'manual', supplier: '', invoiceNo: '', invoiceDate: '', lines: [], warnings: [] });
const draw = () => { drawn++; };
const say = (msg) => { said.push(msg); };
const company = { name: 'Shree Solar Synergy', gstin: '22BSTPM3817R1ZY' };
const api = new Function('purchases', 'dp', 'dpNew', 'draw', 'say', 'company', src + '\nreturn { normKey, fyOf, findDuplicateInvoice, applyReaderProposal, get dp(){ return dp; }, set dp(v){ dp = v; } };')(purchases, dp, dpNew, draw, say, company);

let pass = 0;
const t = (n, f) => { f(); pass++; console.log('ok  ' + n); };

purchases.length = 0;
purchases.push({ id: 'p1', no: 'PUR-0001', supplier: 'Sunrise Solar Traders', invoiceNo: 'INV/2026-001', invoiceDate: '2026-05-10', date: '2026-05-10' });

t('the same supplier and invoice number in the same financial year is a duplicate', () => {
  const d = api.findDuplicateInvoice('sunrise solar traders', 'inv 2026 001', '2026-11-30');
  assert.ok(d, 'expected a duplicate');
  assert.equal(d.no, 'PUR-0001');
});
t('a different financial year is not a duplicate', () => {
  assert.equal(api.findDuplicateInvoice('Sunrise Solar Traders', 'INV/2026-001', '2027-05-01'), null);
});
t('a different supplier is not a duplicate', () => {
  assert.equal(api.findDuplicateInvoice('Other Traders', 'INV/2026-001', '2026-05-10'), null);
});
t('an empty invoice number never counts as a duplicate', () => {
  assert.equal(api.findDuplicateInvoice('Sunrise Solar Traders', '', '2026-05-10'), null);
});
t('financial year: April 2026 and March 2027 both give the right year', () => {
  assert.equal(api.fyOf('2026-04-01'), '2026-27');
  assert.equal(api.fyOf('2027-03-31'), '2026-27');
  assert.equal(api.fyOf('2027-04-01'), '2027-28');
});

// An answer shaped like the reading service's output (money in paise, quantity in milli-units)
const answer = {
  header: { voucherNo: 'INV-2026-077', date: '2026-11-30', partyName: 'Ganesh Traders', gstin: '27AAPFU0939F1ZV', placeOfSupply: '27-Maharashtra' },
  lines: [
    { description: 'Solar Panel 540W Mono', hsnSac: '85414300', qtyMilli: 2500, uom: 'Nos', ratePaise: 10000, lineTotalPaise: 28910, cgstRate: 0.09, sgstRate: 0.09, igstRate: 0 },
    { description: 'Mystery part', hsnSac: '8504', qtyMilli: 1000, uom: 'Nos', ratePaise: 50000, lineTotalPaise: 59000, cgstRate: 0.09, sgstRate: 0.09, igstRate: 0 },
  ],
  totals: { subtotalPaise: 74500, totalTaxPaise: 13410, roundOffPaise: 0, grandTotalPaise: 87910 },
  matches: { lines: [
    { description: 'Solar Panel 540W Mono', candidates: [{ skuId: 'S1', pct: 96, score: 0.96 }] },
    { description: 'Mystery part', candidates: [{ skuId: 'S9', pct: 58, score: 0.58 }] },
  ] },
  discrepancies: [{ code: 'LINE_TOTAL_MISMATCH', path: 'lines[1].lineTotalPaise', message: 'Taxable value + tax does not equal the line total' }],
  lowConfidence: ['header.partyName'],
};

t('the reader answer fills the form: supplier, invoice, date, total, and lines in rupees', () => {
  api.dp = null;
  api.applyReaderProposal(answer, 'bill.jpg', false);
  const d = api.dp;
  assert.equal(d.supplier, 'Ganesh Traders');
  assert.equal(d.invoiceNo, 'INV-2026-077');
  assert.equal(d.invoiceDate, '2026-11-30');
  assert.equal(d.invoiceTotal, 879.1);
  assert.equal(d.lines.length, 2);
  assert.equal(d.lines[0].qty, 2.5);
  assert.equal(d.lines[0].rate, 100);
  assert.equal(d.lines[0].amount, 289.1);
  assert.equal(d.lines[0].gst, 18);
});
t('a confident item match (90% or more) is chosen; a weak one is left for the person', () => {
  const d = api.dp;
  assert.equal(d.lines[0].code, 'S1');
  assert.equal(d.lines[1].code, '');
});
t('discrepancies and low-confidence fields become warnings the person must see', () => {
  const w = api.dp.warnings.join(' | ');
  assert.ok(w.includes('does not equal the line total'), w);
  assert.ok(w.includes('Please check: header.partyName'), w);
});
t('a PDF with more pages than were read gets a note saying so', () => {
  api.dp = null;
  api.applyReaderProposal({ ...answer, clientNote: 'This PDF has 9 pages. The first 6 were read; check the rest by hand.' }, 'bill.pdf', true);
  assert.ok(api.dp.warnings.some(x => x.includes('first 6 were read')));
});
t('an invoice made out to another buyer is flagged before saving', () => {
  api.dp = null;
  api.applyReaderProposal({ ...answer, header: { ...answer.header, buyerName: 'Other Co', buyerGstin: '27AAPFU0939F1ZV' } }, 'bill.jpg', false);
  assert.ok(api.dp.warnings.some(x => x.includes('made out to Other Co')));
});

console.log(`\n${pass} photo and PDF invoice checks passed`);
