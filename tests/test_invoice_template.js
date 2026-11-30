// The purchase invoice template must read back through the app's own parser.
// It runs the template code from index.html, so the test follows the real file.
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(path.resolve(__dirname, '..', 'index.html'), 'utf8');

function extract(name, from, to) {
  const i = html.indexOf(from);
  if (i === -1) throw new Error('missing ' + name);
  const j = to ? html.indexOf(to, i) : i + 1;
  return html.slice(i, j);
}

// the helpers the parser needs, taken from index.html
const helpers = ['rnd', 'money', 'normKey', 'num', 'normDate', 'detectHeader', 'columnMap', 'metaFrom', 'parseInvoiceRows'];
function lineOf(name) {
  for (const pat of [`\nconst ${name}=`, `\nfunction ${name}(`]) {
    const i = html.indexOf(pat);
    if (i === -1) continue;
    const start = i + 1;
    if (html.slice(start).startsWith('const')) return html.slice(start, html.indexOf('\n', start));
    let depth = 0, started = false, j = start;
    for (;; j++) {
      const c = html[j];
      if (c === '{') { depth++; started = true; }
      else if (c === '}') { depth--; if (started && depth === 0) return html.slice(start, j + 1); }
    }
  }
  throw new Error('missing helper ' + name);
}
const parser = new Function(helpers.map(lineOf).join('\n') + '\nreturn parseInvoiceRows;')();

// the template code from index.html, with csvDownload replaced by a capture
const tplSrc = extract('tplInvoice', 'window.tplInvoice=()=>{', 'window.readInvoice=async');
let captured = null;
const csvDownload = (name, head, rows) => { captured = { name, rows: [head, ...rows] }; };
const window = {};
eval(tplSrc);
window.tplInvoice();

let pass = 0;
const t = (n, f) => { f(); pass++; console.log('ok  ' + n); };

t('the template file has the expected name', () => {
  assert.equal(captured.name, 'purchase_invoice_template.csv');
});
t('the template reads back: supplier, GSTIN, invoice number, date, total', () => {
  const r = parser(captured.rows.map(x => x.map(v => (v === undefined ? '' : v))));
  assert.equal(r.ok, true, JSON.stringify(r.warnings));
  assert.equal(r.supplier, 'Sunrise Solar Traders');
  assert.equal(r.gstin, '27AAPFU0939F1ZV');
  assert.equal(r.invoiceNo, 'INV-2026-001');
  assert.equal(r.invoiceDate, '2026-11-30');
  assert.equal(r.invoiceTotal, 95000);
});
t('the template line reads back with item code, quantity, rate, amount and GST', () => {
  const r = parser(captured.rows.map(x => x.map(v => (v === undefined ? '' : v))));
  assert.equal(r.lines.length, 1);
  const l = r.lines[0];
  assert.equal(l.code, 'ITM001');
  assert.equal(l.qty, 10);
  assert.equal(l.rate, 9500);
  assert.equal(l.amount, 95000);
  assert.equal(l.gst, 12);
  assert.deepEqual(r.warnings, []);
});

console.log(`\n${pass} purchase invoice template checks passed`);
