// Money, GST, GSTIN, duplicate-key and status rules. Money is integer paise; quantities are milli-units.
// Same logic as the Phase 1 validation module, written as plain ES modules so the Worker and browser share it.

export const TOLERANCE_PAISE = 1;
export const ROUND_OFF_LIMIT_PAISE = 50;
export const CONFIDENCE_FLOOR = 0.85;
export const MATCH_FLOOR = 0.90;
// GST slabs (total rate). From 22 September 2025: 0%, 5%, 18% and 40%, plus nil and special rates.
// Invoices dated before that keep the older 12% and 28% slabs.
export const SLABS_CURRENT = [0, 0.0025, 0.03, 0.05, 0.18, 0.40];
export const SLABS_BEFORE_22SEP2025 = [0, 0.0025, 0.03, 0.05, 0.12, 0.18, 0.28];
export const SLAB_CHANGE_DATE = '2025-09-22';
export function slabsFor(isoDate) {
  return isoDate && isoDate < SLAB_CHANGE_DATE ? SLABS_BEFORE_22SEP2025 : SLABS_CURRENT;
}
const near = (a, b) => Math.abs(a - b) < 1e-9;

/** Parses "1,23,450.50" or "(100.5)" to integer paise. Throws on anything else. */
export function rupeesToPaise(text) {
  const cleaned = String(text).replace(/[₹,\s]/g, '').replace(/^\((.*)\)$/, '-$1');
  if (!/^-?\d+(\.\d{1,2})?$/.test(cleaned)) throw new Error(`Not a money amount: "${text}"`);
  const negative = cleaned.startsWith('-');
  const [whole, frac = ''] = cleaned.replace('-', '').split('.');
  const paise = Number(whole) * 100 + Number((frac + '00').slice(0, 2));
  return negative ? -paise : paise;
}

/** Round half away from zero, the usual invoice convention. */
export function roundHalfAway(x) {
  return x < 0 ? -Math.round(-x) : Math.round(x);
}

/** Taxable value in paise = qty x rate - discount. */
export function lineTaxablePaise(line) {
  return roundHalfAway((line.qtyMilli * line.ratePaise) / 1000) - line.discountPaise;
}

const VALID_STATE_CODES = new Set(Array.from({ length: 38 }, (_, i) => String(i + 1).padStart(2, '0')));
const GSTIN_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

export function gstinCheckDigit(first14) {
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const prod = GSTIN_CHARS.indexOf(first14[i]) * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(prod / 36) + (prod % 36);
  }
  return GSTIN_CHARS[(36 - (sum % 36)) % 36];
}

export function isValidGstin(gstin) {
  if (!/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(gstin)) return false;
  if (!VALID_STATE_CODES.has(gstin.slice(0, 2))) return false;
  return gstinCheckDigit(gstin.slice(0, 14)) === gstin[14];
}

export function gstinStateCode(gstin) {
  return isValidGstin(gstin) ? gstin.slice(0, 2) : null;
}

/** CGST + SGST for same-state supply, IGST for inter-state. Unknown if either code is invalid. */
export function determineTaxType(supplierGstin, placeOfSupplyCode) {
  const supplierState = gstinStateCode(supplierGstin);
  if (!supplierState || !VALID_STATE_CODES.has(placeOfSupplyCode)) return 'UNKNOWN';
  return supplierState === placeOfSupplyCode ? 'CGST_SGST' : 'IGST';
}

/** CGST takes the rounding paisa, so CGST + SGST always equals the tax. */
export function splitGst(taxPaise, type) {
  if (type === 'IGST') return { cgstPaise: 0, sgstPaise: 0, igstPaise: taxPaise };
  const cgst = Math.ceil(taxPaise / 2);
  return { cgstPaise: cgst, sgstPaise: taxPaise - cgst, igstPaise: 0 };
}

/** Indian financial year, April to March: 2027-03-31 is "2026-27". */
export function financialYear(isoDate) {
  const [y, m] = isoDate.split('-').map(Number);
  const start = m >= 4 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

/** Party + normalised voucher number + financial year. */
export function businessKey(partyKey, voucherNo, isoDate) {
  const normalisedNo = String(voucherNo).toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!partyKey || !normalisedNo) throw new Error('Business key needs a party and a voucher number');
  return `${String(partyKey).toUpperCase()}|${normalisedNo}|${financialYear(isoDate)}`;
}

/** Hex SHA-256 of raw bytes. Works in Workers and browsers. */
export async function sha256Hex(bytes) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Line checks. Each line carries its own rates as printed (Rule 46):
 * intra-state: CGST rate and SGST rate (equal halves of the slab), IGST 0;
 * inter-state: IGST rate (the full slab), CGST and SGST 0.
 */
export function checkLines(lines, supplierGstin, placeOfSupplyCode, invoiceDate) {
  const out = [];
  const taxType = determineTaxType(supplierGstin, placeOfSupplyCode);
  const slabs = slabsFor(invoiceDate);
  lines.forEach((l, i) => {
    const p = `lines[${i}]`;
    const taxable = lineTaxablePaise(l);
    if (Math.abs(taxable - l.taxableValuePaise) > TOLERANCE_PAISE) {
      out.push({ code: 'LINE_TAXABLE_MISMATCH', path: `${p}.taxableValuePaise`, expected: taxable, actual: l.taxableValuePaise, message: 'Qty x Rate - Discount does not equal the taxable value' });
    }
    const c = l.cgstRate ?? 0, sg = l.sgstRate ?? 0, ig = l.igstRate ?? 0;
    if (taxType === 'CGST_SGST') {
      if (!near(c, sg)) out.push({ code: 'TAX_RATE_SPLIT_MISMATCH', path: p, message: 'CGST rate and SGST rate must be equal for a same-state supply' });
      if (ig !== 0 || l.igstPaise !== 0) out.push({ code: 'TAX_TYPE_MISMATCH', path: p, message: 'Same-state supply shows CGST and SGST, not IGST' });
      if (!slabs.some(x => near(x, c + sg))) out.push({ code: 'GST_RATE_UNUSUAL', path: p, actual: c + sg, message: 'CGST + SGST is not a valid GST slab for this invoice date' });
      const cgstAmt = roundHalfAway(l.taxableValuePaise * c);
      const sgstAmt = roundHalfAway(l.taxableValuePaise * sg);
      if (Math.abs(cgstAmt - l.cgstPaise) > TOLERANCE_PAISE) out.push({ code: 'LINE_TAX_MISMATCH', path: `${p}.cgst`, expected: cgstAmt, actual: l.cgstPaise, message: 'CGST amount does not match taxable value x CGST rate' });
      if (Math.abs(sgstAmt - l.sgstPaise) > TOLERANCE_PAISE) out.push({ code: 'LINE_TAX_MISMATCH', path: `${p}.sgst`, expected: sgstAmt, actual: l.sgstPaise, message: 'SGST amount does not match taxable value x SGST rate' });
    } else if (taxType === 'IGST') {
      if (c !== 0 || sg !== 0 || l.cgstPaise !== 0 || l.sgstPaise !== 0) out.push({ code: 'TAX_TYPE_MISMATCH', path: p, message: 'Inter-state supply shows IGST only' });
      if (!slabs.some(x => near(x, ig))) out.push({ code: 'GST_RATE_UNUSUAL', path: p, actual: ig, message: 'IGST rate is not a valid GST slab for this invoice date' });
      const igstAmt = roundHalfAway(l.taxableValuePaise * ig);
      if (Math.abs(igstAmt - l.igstPaise) > TOLERANCE_PAISE) out.push({ code: 'LINE_TAX_MISMATCH', path: `${p}.igst`, expected: igstAmt, actual: l.igstPaise, message: 'IGST amount does not match taxable value x IGST rate' });
    }
    const extractedTax = l.cgstPaise + l.sgstPaise + l.igstPaise;
    const total = l.taxableValuePaise + extractedTax;
    if (Math.abs(total - l.lineTotalPaise) > TOLERANCE_PAISE) {
      out.push({ code: 'LINE_TOTAL_MISMATCH', path: `${p}.lineTotalPaise`, expected: total, actual: l.lineTotalPaise, message: 'Taxable value + CGST + SGST (or IGST) does not equal the line total' });
    }
  });
  return out;
}

/** Document totals: subtotal, total tax, round-off limit, grand total. */
export function checkTotals(lines, t) {
  const out = [];
  const subtotal = lines.reduce((s, l) => s + l.taxableValuePaise, 0);
  const tax = lines.reduce((s, l) => s + l.cgstPaise + l.sgstPaise + l.igstPaise, 0);
  if (Math.abs(subtotal - t.subtotalPaise) > TOLERANCE_PAISE) {
    out.push({ code: 'SUBTOTAL_MISMATCH', path: 'totals.subtotalPaise', expected: subtotal, actual: t.subtotalPaise, message: 'Sum of taxable values differs from subtotal' });
  }
  if (Math.abs(tax - t.totalTaxPaise) > TOLERANCE_PAISE) {
    out.push({ code: 'TAX_TOTAL_MISMATCH', path: 'totals.totalTaxPaise', expected: tax, actual: t.totalTaxPaise, message: 'Sum of line taxes differs from total tax' });
  }
  if (Math.abs(t.roundOffPaise) > ROUND_OFF_LIMIT_PAISE) {
    out.push({ code: 'ROUND_OFF_LARGE', path: 'totals.roundOffPaise', actual: t.roundOffPaise, message: 'Round-off is more than Rs 0.50' });
  }
  const grand = subtotal + tax + t.roundOffPaise;
  if (Math.abs(grand - t.grandTotalPaise) > TOLERANCE_PAISE) {
    out.push({ code: 'GRAND_TOTAL_MISMATCH', path: 'totals.grandTotalPaise', expected: grand, actual: t.grandTotalPaise, message: 'Subtotal + tax + round-off does not equal the grand total' });
  }
  return out;
}

/** Field paths whose OCR confidence is below the floor. */
export function lowConfidencePaths(fields) {
  return Object.entries(fields).filter(([, c]) => c < CONFIDENCE_FLOOR).map(([k]) => k);
}

const TRANSITIONS = {
  uploaded: ['processing', 'rejected'],
  processing: ['needs_review', 'rejected'],
  needs_review: ['needs_review', 'approved', 'rejected'],
  approved: [],
  rejected: [],
};

export function canTransition(from, to) {
  return (TRANSITIONS[from] ?? []).includes(to);
}
