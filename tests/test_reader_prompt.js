// The reader must take the supplier from the top of the invoice, not the buyer block.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.resolve(__dirname, '..', 'workers', 'idp', 'src', 'extract.mjs'), 'utf8');
let pass = 0;
const t = (n, f) => { f(); pass++; console.log('ok  ' + n); };

t('the reader is told the supplier is the issuer at the top, not the buyer block', () => {
  assert.ok(src.includes('ISSUED the invoice'));
  assert.ok(src.includes('"Party Details"'));
});
t('the reader is told how to write the place of supply and combined GST rate', () => {
  assert.ok(src.includes('GST is NEVER combined into one rate'));
  assert.ok(src.includes('cgstRate and sgstRate are the CGST and SGST rates'));
  assert.ok(src.includes('lineTotal = taxableValue'));
  assert.ok(src.includes('22-Chhattisgarh'));
});
console.log(`\n${pass} reader prompt checks passed`);
