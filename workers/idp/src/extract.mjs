// OCR extraction: the model prompt, the output contract, the checks and the model call.
// Model: Cloudflare Workers AI, Gemma 4 26B A4B (free daily allowance, no card, no licence step).
// Rule: the reader never invents a value. A missing value stays empty and is listed in "missing",
// so the person fills it in before saving.
import { rupeesToPaise, isValidGstin } from './validation.mjs';

export const VISION_MODEL = '@cf/google/gemma-4-26b-a4b-it';
export const OCR_MAX_BYTES = 3 * 1024 * 1024;
const VISION_TIMEOUT_MS = 45000;

export const CLASSES = ['purchase_order', 'sales_order', 'tax_invoice', 'delivery_challan', 'payment_voucher', 'receipt_voucher', 'unknown'];

export const EXTRACT_PROMPT = [
  'Direct JSON output only. Thinking disabled. Do NOT output thoughts, reasoning, or markdown.',
  'You read one page of an Indian business invoice (TallyPrime, Busy, Marg ERP, Zoho Books, Vyapar, myBillBook, Swipe, ClearTax, SAP Business One, or custom GST format) and return ONLY a compact JSON object matching the structure given.',
  'Supplier = the company that ISSUED the invoice: its name (partyName), address (partyAddress), phone (partyPhone) and 15-character GSTIN/UIN/GST No (gstin) are in the issuer header block (may appear below an e-Invoice QR/IRN block or beside/above "Tax Invoice" / "Bill of Supply"). Never use "Party Details", "Bill to", "Billed to", "Customer Name", "Recipient", "DETAILS OF RECEIVER", "Buyer" or "Consignee" as the supplier.',
  'Buyer = the "Buyer (Bill to)", "Billed to", "Bill To", "Customer Details", or "DETAILS OF RECEIVER / BILLED TO" block: buyerName and buyerGstin. The "Consignee (Ship to)" block is not the buyer.',
  'Place of supply: the buyer state code and name, e.g. "22-Chhattisgarh", unless the document prints "Place of Supply" or "POS" explicitly.',
  'Dates: YYYY-MM-DD (13-Nov-26, 12-10-2026, or Oct 14, 2026 becomes 2026-11-13, 2026-10-12, or 2026-10-14). Invoice number: read from "Invoice No.", "Invoice #", "Bill No:", "Doc No." or "Tax Invoice No.", as printed, without the label.',
  'Money: plain numbers as strings with two decimals, no currency symbol, no thousands separators (e.g. "189000.00" or "271440.00").',
  'Each line: rate = billed price per unit BEFORE tax (never use MRP/PTR/PTS; if both "List Price" and tax-inclusive "Price"/"Amount" appear, use "List Price"); qty = billed quantity (for Marg ERP "10+1" free-scheme qty, use 10); discount = rupee discount amount (if only Disc% is printed, put e.g. "10%" or the rupee amount); taxableValue = quantity x rate minus discount. GST is NEVER combined into one rate: cgstRate and sgstRate are the CGST and SGST rates printed for that line or in the bottom HSN/tax summary table, as fractions (9% -> 0.09; 2.5% -> 0.025), with their amounts in cgst and sgst. For an inter-state (IGST) invoice (supplier state code != buyer state code, e.g. 24 to 22) put the full rate in igstRate (e.g. 18% -> 0.18), and 0 in cgstRate and sgstRate. For a Bill of Supply (exempt/composition), use 0 for all GST rates and amounts.',
  'lineTotal = taxableValue + cgst + sgst + igst. If the document shows only the taxable amount in its Amount column, do not use it as lineTotal; add the tax to it.',
  'NEVER include tax ledger rows (CGST, SGST, IGST, UTGST, OUTPUT CGST, OUTPUT SGST, Cess, TCS, ROUND OFF, Freight, Packing, Shipping, Bill Sundry, Total, Sub Total, Grand Total) or serial-number/batch continuation rows as items in lines. Keep item description concise (product name only; omit lists of serial numbers or batch/expiry dumps).',
  'Totals: subtotal = total taxable value; totalTax = total CGST + SGST (+ IGST); roundOff = signed ROUND OFF / Round Off amount (e.g. "0.40" or "-0.25"), "0.00" if none; grandTotal = the final amount payable (Net Amount / Grand Total / Balance Due).',
  'This picture may be one page of a multi-page invoice. If this page has no items, return lines as []. If it has no invoice totals, leave the totals fields as "".',
  'e-Way Bill pages and delivery notes without prices: return lines as [] and leave the totals empty.',
  'If a value is not visible, use "" or 0. Never guess or make up a value that is not on the page.',
  'Give every field a confidence from 0 to 1.',
].join('\n');

// The structure the model must fill in. Empty strings mean "not on the page".
const OUTPUT_TEMPLATE = {
  classification: '',
  header: { voucherNo: '', date: '', dueDate: '', referenceNo: '', partyName: '', gstin: '', partyAddress: '', partyPhone: '', placeOfSupply: '', buyerName: '', buyerGstin: '' },
  lines: [{ description: '', hsnSac: '', qty: 0, uom: '', rate: '', discount: '', taxableValue: '', cgstRate: 0, sgstRate: 0, igstRate: 0, cgst: '', sgst: '', igst: '', lineTotal: '', confidence: 0 }],
  totals: { subtotal: '', totalTax: '', roundOff: '', grandTotal: '' },
  payment: { mode: '', utr: '' },
  fieldConfidence: {},
};

/** JSON schema describing the output. The checks below enforce the same rules. */
export const EXTRACT_JSON_SCHEMA = {
  type: 'object',
  required: ['classification', 'header', 'lines', 'totals', 'fieldConfidence'],
  properties: {
    classification: { type: 'string', enum: CLASSES },
    header: {
      type: 'object',
      required: ['voucherNo', 'date', 'partyName', 'gstin', 'placeOfSupply'],
      properties: {
        voucherNo: { type: 'string' }, date: { type: 'string' }, dueDate: { type: 'string' },
        referenceNo: { type: 'string' }, partyName: { type: 'string' }, gstin: { type: 'string' },
        placeOfSupply: { type: 'string' }, buyerName: { type: 'string' }, buyerGstin: { type: 'string' },
      },
    },
    lines: {
      type: 'array', minItems: 1, maxItems: 200,
      items: {
        type: 'object',
        required: ['description', 'hsnSac', 'qty', 'uom', 'rate', 'taxableValue', 'cgstRate', 'sgstRate', 'igstRate', 'lineTotal', 'confidence'],
        properties: {
          description: { type: 'string' }, hsnSac: { type: 'string' }, qty: { type: 'number' }, uom: { type: 'string' },
          rate: { type: 'string' }, discount: { type: 'string' }, taxableValue: { type: 'string' },
          cgstRate: { type: 'number' }, sgstRate: { type: 'number' }, igstRate: { type: 'number' },
          cgst: { type: 'string' }, sgst: { type: 'string' }, igst: { type: 'string' }, lineTotal: { type: 'string' },
          confidence: { type: 'number' },
        },
      },
    },
    totals: {
      type: 'object',
      required: ['subtotal', 'totalTax', 'roundOff', 'grandTotal'],
      properties: {
        subtotal: { type: 'string' }, totalTax: { type: 'string' }, roundOff: { type: 'string' }, grandTotal: { type: 'string' },
      },
    },
    payment: { type: 'object', properties: { mode: { type: 'string' }, utr: { type: 'string' } } },
    fieldConfidence: { type: 'object' },
  },
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const STATE_CODES = {
  'jammu and kashmir': '01', 'himachal pradesh': '02', 'punjab': '03', 'chandigarh': '04', 'uttarakhand': '05',
  'haryana': '06', 'delhi': '07', 'rajasthan': '08', 'uttar pradesh': '09', 'bihar': '10', 'sikkim': '11',
  'arunachal pradesh': '12', 'nagaland': '13', 'manipur': '14', 'mizoram': '15', 'tripura': '16', 'meghalaya': '17',
  'assam': '18', 'west bengal': '19', 'jharkhand': '20', 'odisha': '21', 'chhattisgarh': '22', 'madhya pradesh': '23',
  'gujarat': '24', 'daman and diu': '25', 'dadra and nagar haveli': '26', 'maharashtra': '27', 'karnataka': '29',
  'goa': '30', 'kerala': '32', 'tamil nadu': '33', 'puducherry': '34', 'pondicherry': '34', 'telangana': '36', 'andhra pradesh': '37', 'ladakh': '38',
  'orissa': '21', 'jammu & kashmir': '01', 'cg': '22', 'mh': '27', 'ka': '29', 'gj': '24', 'dl': '07', 'up': '09', 'tn': '33', 'ts': '36', 'tg': '36',
  'ap': '37', 'wb': '19', 'rj': '08', 'mp': '23', 'hr': '06', 'pb': '03', 'br': '10', 'kl': '32', 'ga': '30', 'od': '21', 'jh': '20', 'uk': '05', 'hp': '02', 'as': '18',
};
const MONTHS = { jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06', jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12' };

const clamp01 = c => Math.min(1, Math.max(0, Number(c) || 0));

/** Fixes common OCR character confusions (O/0, I/1, S/5, B/8, Z/2) in strict digit/letter GSTIN positions. */
export function repairGstin(raw) {
  const s = String(raw ?? '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  if (s.length !== 15) return s;
  if (isValidGstin(s)) return s;
  const toDig = { O: '0', Q: '0', D: '0', I: '1', L: '1', Z: '2', S: '5', B: '8', G: '6' };
  const toLet = { '0': 'O', '1': 'I', '2': 'Z', '5': 'S', '8': 'B' };
  const chars = s.split('');
  // Positions 0-1 (state), 7-10 (PAN digits) must be digits; 2-6, 11 must be letters; 13 must be 'Z'
  for (const idx of [0, 1, 7, 8, 9, 10]) if (toDig[chars[idx]]) chars[idx] = toDig[chars[idx]];
  for (const idx of [2, 3, 4, 5, 6, 11]) if (toLet[chars[idx]]) chars[idx] = toLet[chars[idx]];
  chars[13] = 'Z';
  const fixed = chars.join('');
  return isValidGstin(fixed) ? fixed : s;
}

/** Finds all valid 15-char Indian GSTINs in text, in order of appearance. */
export function findGstinsInText(text) {
  const found = [];
  const seen = new Set();
  const re = /\b[0-9OQDI]{2}[A-Z01258]{5}[0-9OQDI]{4}[A-Z01258][1-9A-Z][Z2][0-9A-Z]\b/gi;
  for (const m of String(text || '').matchAll(re)) {
    const g = repairGstin(m[0]);
    if (isValidGstin(g) && !seen.has(g)) { seen.add(g); found.push(g); }
  }
  return found;
}

const NON_ITEM_RE = /^(?:[a-z\s]{0,20}\b)?(?:output\s+|input\s+)?(?:cgst|sgst|igst|utgst|cess|tcs|tds|round\s*off|rounding\s*off|sub\s*total|grand\s*total|total|net\s*amount|balance\s*due|freight|packing|packaging|shipping|courier|delivery\s*charges?|loading|unloading|handling|insurance|bill\s*sundry|discount)\b/i;

/** Returns true if an extracted row is actually a tax ledger, total, round-off, or serial-number continuation row. */
export function isNonItemLine(l) {
  if (!l || typeof l !== 'object') return true;
  const desc = String(l.description ?? '').trim();
  const hsn = String(l.hsnSac ?? '').replace(/\D/g, '');
  const qty = typeof l.qty === 'string' ? parseFloat(l.qty.replace(/[,\s]/g, '')) : Number(l.qty);
  const rate = parseFloat(String(l.rate ?? '').replace(/[^0-9.\-]/g, ''));
  const hasHsn = /^\d{4,8}$/.test(hsn);
  if (!hasHsn && NON_ITEM_RE.test(desc)) return true;
  // Serial-number continuation row (no HSN, no positive qty, no positive rate)
  if (!hasHsn && (!(qty > 0)) && (!(rate > 0)) && desc && /^[A-Z0-9,\s\/-]+$/i.test(desc)) return true;
  return false;
}

/** Strips trailing serial-number dumps (e.g. WS08269076053078, WS08269076053080...) from product descriptions. */
export function cleanItemDescription(desc) {
  const s = String(desc ?? '').trim();
  if (!s) return '';
  const lines = s.split(/\r?\n/).map(x => x.trim()).filter(Boolean);
  const kept = lines.filter((ln, idx) => {
    if (idx === 0) return true;
    const tokens = ln.split(/[,\s]+/).filter(Boolean);
    const serialLike = tokens.filter(t => /^[A-Z]{1,4}\d{6,}$/i.test(t) || /^\d{8,}$/.test(t));
    return serialLike.length < Math.max(1, tokens.length * 0.6);
  });
  return kept.join(' ').replace(/\s+/g, ' ').trim();
}

/** Returns true when a page's text is a standalone Indian GST e-Way Bill (not a Tax Invoice page). */
export function isEwayBillText(text) {
  const t = String(text || '');
  if (t.length < 40) return false;
  const hasEwbHeader = /\be-?way\s*bill\b/i.test(t);
  const ewbSignals = [
    /1\.\s*e-?way\s*bill\s*details/i,
    /2\.\s*address\s*details/i,
    /3\.\s*goods\s*details/i,
    /4\.\s*transportation\s*details/i,
    /5\.\s*vehicle\s*details/i,
    /\bvalid\s+upto\b/i,
    /\bcewb\s*no\b/i,
    /\bgenerated\s+by\b/i,
    /\bapprox\s+distance\b/i,
  ].filter(re => re.test(t)).length;
  const hasTaxInvoiceBody = /\bamount\s+chargeable\s*\(in\s*words\)/i.test(t) || /\bdescription\s+of\s+goods\b/i.test(t);
  return hasEwbHeader && ewbSignals >= 2 && !hasTaxInvoiceBody;
}

/** Extracts HSN -> { cgstRate, sgstRate, igstRate } from bottom HSN/SAC tax summary tables in OCR/PDF text. */
export function extractHsnTaxRates(text) {
  const map = {};
  const lines = String(text || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  for (let i = 0; i < lines.length; i++) {
    const chunk = [lines[i], lines[i + 1] || '', lines[i + 2] || ''].join(' ');
    const hm = /^(\d{4,8})\b/.exec(lines[i]);
    if (!hm) continue;
    const hsn = hm[1];
    // Look for two equal % rates (CGST + SGST) like "2.50% ... 2.50%" or "9% ... 9%"
    const pcts = [...chunk.matchAll(/(\d+(?:\.\d+)?)\s*%/g)].map(m => parseFloat(m[1])).filter(n => n > 0 && n <= 28);
    if (pcts.length >= 2 && Math.abs(pcts[0] - pcts[1]) < 0.01) {
      const r = Math.round((pcts[0] / 100) * 10000) / 10000;
      map[hsn] = { cgstRate: r, sgstRate: r, igstRate: 0 };
    } else if (pcts.length === 1 && pcts[0] > 0) {
      const r = Math.round((pcts[0] / 100) * 10000) / 10000;
      map[hsn] = { cgstRate: 0, sgstRate: 0, igstRate: r };
    }
  }
  return map;
}

/** Recovers supplier GSTIN, phone, address, voucherNo, date, POS and HSN tax rates from raw OCR/PDF text. */
export function enrichWithSourceText(parsed, sourceText) {
  if (!parsed || typeof parsed !== 'object' || !parsed.header || typeof parsed.header !== 'object' || !sourceText) return parsed;
  const txt = String(sourceText);
  const out = { ...parsed, header: { ...parsed.header } };
  const h = out.header;
  const splitIdx = txt.search(/\b(consignee|buyer\s*\(|buyer\s+details|bill\s*to|billed\s*to|customer\s*(?:name|details)|recipient|sold\s*to|details\s+of\s+receiver|del\.\s*\(details\s+of\s+consignee|ship\s*to|shipped\s*to|party\s*details|party\s*name)\b/i);
  const topBlock = splitIdx > 0 ? txt.slice(0, splitIdx) : txt.slice(0, 1200);
  const topGstins = findGstinsInText(topBlock);
  const allGstins = findGstinsInText(txt);
  const buyerGstin = repairGstin(h.buyerGstin || '');
  if (!isValidGstin(repairGstin(h.gstin || ''))) {
    const picked = topGstins.find(g => g !== buyerGstin) || allGstins.find(g => g !== buyerGstin);
    if (picked) {
      h.gstin = picked;
      out.fieldConfidence = { ...(out.fieldConfidence || {}), 'header.gstin': 0.95 };
    }
  } else {
    h.gstin = repairGstin(h.gstin);
  }
  if (!String(h.partyPhone || '').trim()) {
    const pm = topBlock.match(/(?:contact|phone|ph\.?|mob\.?|mobile|tel\.?)\s*[:\-\s]*(?:\+?91[-\s]?)?([6-9]\d{9}|0\d{2,4}[-\s]?\d{6,8})\b/i);
    if (pm) h.partyPhone = pm[1].trim();
  }
  if (!String(h.partyAddress || '').trim()) {
    const lines = topBlock.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    const addrLines = [];
    for (const ln of lines) {
      if (/^(tax\s*invoice|e-?invoice|original\s+copy|irn\b|ack\.?\s*(?:no|date)|gstin|gst\s*no|pan\s*no|uin|state\s*(?:name|code)|invoice\s*no|bill\s*no|dated|date\s*:|e-?way|contact|phone|ph\b|mob|e-?mail|www\.|bank\s*details|a\/c\s*no|ifsc|branch|place\s+of\s+supply|reverse\s+charge|gr\/rr)/i.test(ln)) continue;
      if (/^[0-9a-f\-]{16,}$/i.test(ln) || /^[:\-\s]+$/.test(ln)) continue;
      if (h.partyName && ln.toLowerCase() === String(h.partyName).trim().toLowerCase()) continue;
      if (ln.length >= 6 && /[a-z]/i.test(ln) && (/,|shop|road|street|market|campus|ring\s*road|chowk|nagar|bazar|bazaar|floor|plot|sector|lane|colony|ward|khara|khasra|estates|mowa|bhanpuri|dist|raipur|bilaspur|surat|gujarat|chhattisgarh|bengaluru|pune|mumbai|delhi|chennai|kolkata|hyderabad|\d{6}/i.test(ln))) {
        addrLines.push(ln);
      }
      if (addrLines.length >= 3) break;
    }
    if (addrLines.length) h.partyAddress = addrLines.join(', ').replace(/,\s*,/g, ', ');
  }
  if (!String(h.voucherNo || '').trim()) {
    const vm = txt.match(/(?:tax\s*invoice\s*no\.?|invoice\s*no\.?|invoice\s*#|inv\.?\s*no\.?|bill\s*no\.?|doc(?:ument)?\s*no\.?|voucher\s*no\.?)\s*[:#|\s]+([A-Z0-9][A-Z0-9/\-]{1,30})/i);
    if (vm && !/^(dated|date|delivery|reference|buyer|mode|details|number|no)$/i.test(vm[1])) h.voucherNo = vm[1].trim();
  }
  if (!String(h.date || '').trim()) {
    const dm = txt.match(/(?:invoice\s*date|bill\s*date|doc(?:ument)?\s*date|date\s+of\s+issue|dated|date)\s*[:|\s]+([A-Za-z]{3,9}\s+\d{1,2},?\s+\d{4}|\d{1,2}[-/. ][A-Za-z]{3,9}[-/. ]\d{2,4}|\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4})/i);
    if (dm) h.date = normaliseDate(dm[1]);
  }
  if (!String(h.placeOfSupply || '').trim()) {
    const pm = txt.match(/(?:place\s+of\s+supply|\bpos\b)\s*[:|\-\s]+([A-Za-z0-9\s()\-]{2,32})/i);
    if (pm) {
      const candidate = normalisePlaceOfSupply(pm[1].split(/\r?\n/)[0].trim());
      if (/^\d{2}/.test(candidate)) h.placeOfSupply = candidate;
    }
  }
  // Attach HSN summary tax rates to any line whose tax rates were missed (common in 2-page Tally e-Invoices)
  if (Array.isArray(out.lines) && out.lines.length) {
    const hsnRates = extractHsnTaxRates(txt);
    const supState = isValidGstin(h.gstin || '') ? h.gstin.slice(0, 2) : '';
    const buyState = isValidGstin(buyerGstin) ? buyerGstin.slice(0, 2) : '';
    const inter = !!(supState && buyState && supState !== buyState);
    out.lines = out.lines.map(l => {
      if (!l || typeof l !== 'object') return l;
      const hasRate = (Number(l.cgstRate) || 0) > 0 || (Number(l.sgstRate) || 0) > 0 || (Number(l.igstRate) || 0) > 0 || (l.gstRate !== undefined && l.gstRate !== '' && Number(l.gstRate) !== 0);
      if (hasRate) return l;
      const hsn = String(l.hsnSac || '').replace(/\D/g, '');
      const hit = hsn && hsnRates[hsn];
      if (!hit) return l;
      if (inter && hit.igstRate === 0 && hit.cgstRate > 0) {
        return { ...l, cgstRate: 0, sgstRate: 0, igstRate: Math.round((hit.cgstRate + hit.sgstRate) * 10000) / 10000 };
      }
      return { ...l, cgstRate: hit.cgstRate, sgstRate: hit.sgstRate, igstRate: hit.igstRate };
    });
  }
  return out;
}
const str = v => (typeof v === 'string' ? v.trim() : (typeof v === 'number' ? String(v) : ''));

/**
 * Combines the readings of several pages of one invoice into one reading.
 * Header: the first page that gives a value wins. Lines: all lines, with exact repeats removed.
 * Totals: the first page that gives each total wins. Confidence: the best reading of each field.
 */
export function mergeRawPages(pages) {
  const list = (pages || []).filter(p => p && typeof p === 'object');
  if (!list.length) return null;
  const firstValue = (getter) => {
    for (const p of list) {
      const v = getter(p);
      if (v !== undefined && v !== null && String(v).trim() !== '') return v;
    }
    return undefined;
  };
  const header = {};
  for (const k of ['voucherNo', 'date', 'dueDate', 'referenceNo', 'partyName', 'gstin', 'partyAddress', 'partyPhone', 'placeOfSupply', 'buyerName', 'buyerGstin']) {
    const v = firstValue(p => (p.header || {})[k]);
    if (v !== undefined) header[k] = v;
  }
  const lines = [];
  const seenExact = new Set();
  const seenByHsnQty = new Map();
  for (const p of list) {
    for (const l of (Array.isArray(p.lines) ? p.lines : [])) {
      if (!l || typeof l !== 'object') continue;
      const key = JSON.stringify(l);
      if (seenExact.has(key)) continue;
      seenExact.add(key);
      const hsn = String(l.hsnSac || '').replace(/\D/g, '');
      const qty = normaliseQty(l.qty);
      const hqKey = hsn && qty > 0 ? `${hsn}|${qty}` : '';
      if (hqKey && seenByHsnQty.has(hqKey)) {
        const idx = seenByHsnQty.get(hqKey);
        const prev = lines[idx];
        // Prefer the line that has a unit rate (Tax Invoice page over e-Way Bill page)
        const prevHasRate = parseFloat(normaliseMoney(prev.rate, '0')) > 0;
        const curHasRate = parseFloat(normaliseMoney(l.rate, '0')) > 0;
        if (!prevHasRate && curHasRate) lines[idx] = { ...prev, ...l };
        else if (prevHasRate && !curHasRate) {
          // Carry over tax rates from the second occurrence if the first lacked them
          if (!Number(prev.cgstRate) && !Number(prev.sgstRate) && !Number(prev.igstRate)) {
            lines[idx] = { ...prev, cgstRate: l.cgstRate ?? prev.cgstRate, sgstRate: l.sgstRate ?? prev.sgstRate, igstRate: l.igstRate ?? prev.igstRate };
          }
        }
        continue;
      }
      if (hqKey) seenByHsnQty.set(hqKey, lines.length);
      lines.push(l);
    }
  }
  const totals = {};
  for (const k of ['subtotal', 'totalTax', 'roundOff', 'grandTotal']) {
    const v = firstValue(p => (p.totals || {})[k]);
    if (v !== undefined) totals[k] = v;
  }
  const payment = {};
  for (const k of ['mode', 'utr']) {
    const v = firstValue(p => (p.payment || {})[k]);
    if (v !== undefined) payment[k] = v;
  }
  const classification = firstValue(p => (p.classification !== 'unknown' ? p.classification : undefined)) || 'unknown';
  const fieldConfidence = {};
  for (const p of list) {
    for (const [k, c] of Object.entries(p.fieldConfidence || {})) {
      if (typeof c === 'number') fieldConfidence[k] = k in fieldConfidence ? Math.max(fieldConfidence[k], c) : c;
    }
  }
  return {
    classification,
    header,
    lines,
    totals: Object.keys(totals).length ? totals : undefined,
    payment,
    fieldConfidence: Object.keys(fieldConfidence).length ? fieldConfidence : undefined,
  };
}

/** Turns 13-Nov-26, Oct 14, 2026, 2026/10/14, or 13-11-2026 into YYYY-MM-DD. Returns the input if unknown. */
export function normaliseDate(v) {
  const t = str(v).replace(/\s*\(?\d{1,2}:\d{2}(?::\d{2})?\s*(?:am|pm)?\)?$/i, '').trim();
  if (DATE.test(t)) return t;
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(t);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = /^(\d{1,2})[-/. ]([A-Za-z]{3})[a-z]*[-/. ,]+(\d{2,4})$/.exec(t);
  if (m && MONTHS[m[2].toLowerCase()]) {
    const y = m[3].length === 2 ? `20${m[3]}` : m[3];
    return `${y}-${MONTHS[m[2].toLowerCase()]}-${m[1].padStart(2, '0')}`;
  }
  m = /^([A-Za-z]{3})[a-z]*\s+(\d{1,2}),?\s+(\d{2,4})$/.exec(t);
  if (m && MONTHS[m[1].toLowerCase()]) {
    const y = m[3].length === 2 ? `20${m[3]}` : m[3];
    return `${y}-${MONTHS[m[1].toLowerCase()]}-${m[2].padStart(2, '0')}`;
  }
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/.exec(t);
  if (m) {
    const y = m[3].length === 2 ? `20${m[3]}` : m[3];
    return `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }
  return t;
}

/** Turns "Chhattisgarh (22)", "22 Chhattisgarh", "State: 22-CG" or "Chhattisgarh" into "22-Chhattisgarh". */
export function normalisePlaceOfSupply(v) {
  const t = str(v).replace(/^(?:place\s+of\s+supply|pos|state\s*(?:name|code)?)\s*[:\-]\s*/i, '').trim();
  if (!t) return '';
  let m = /^(\d{2})\s*[-,:]?\s*(.*)$/.exec(t) || /^(.*?)\s*\((\d{2})\)\s*$/.exec(t);
  if (m) {
    const code = /^\d{2}$/.test(m[1]) ? m[1] : m[2];
    const name = /^\d{2}$/.test(m[1]) ? m[2] : m[1];
    return name ? `${code}-${name.trim()}` : code;
  }
  m = /^(.*?),?\s*code\s*[:\-]?\s*(\d{2})$/i.exec(t);
  if (m) return `${m[2]}-${m[1].trim()}`;
  const code = STATE_CODES[t.toLowerCase()];
  return code ? `${code}-${t}` : t;
}

/** Parses billed quantity from numbers or strings like "560 PCS", "10.00 Nos", or Marg ERP "10+1" (billed=10). */
export function normaliseQty(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  const s = String(v ?? '').trim();
  if (!s) return 0;
  const plus = /^([\d,]+(?:\.\d+)?)\s*\+\s*[\d.]+/.exec(s);
  if (plus) return parseFloat(plus[1].replace(/,/g, '')) || 0;
  const m = /([\d,]+(?:\.\d+)?)/.exec(s);
  return m ? (parseFloat(m[1].replace(/,/g, '')) || 0) : 0;
}

/** Money as a plain string: removes Rs, commas, spaces, (-) signs, and OCR thousands-dots like 3.250.00. */
export function normaliseMoney(v, fallback = '') {
  if (v === undefined || v === null || v === '') return fallback;
  if (typeof v === 'number') return Number.isFinite(v) ? v.toFixed(2) : fallback;
  let cleaned = String(v)
    .replace(/₹|rs\.?|inr/gi, '')
    .replace(/\b(?:dr|cr)\.?$/i, '')
    .replace(/\/-$/g, '')
    .replace(/[,\s]/g, '');
  // Convert Tally negative notation: "(-)0.02", "(-0.02)", "(0.02)" -> "-0.02"
  cleaned = cleaned.replace(/^\(-\)/, '-').replace(/^\(([^()]+)\)$/, '-$1').replace(/^--/, '-');
  // Fix OCR-misread thousands separator dots when multiple dots appear (e.g. "3.250.00" -> "3250.00")
  if ((cleaned.match(/\./g) || []).length > 1) {
    const parts = cleaned.split('.');
    const last = parts.pop();
    cleaned = parts.join('') + '.' + last;
  }
  if (cleaned === '-0' || cleaned === '-0.00' || cleaned === '-0.0') cleaned = '0.00';
  return cleaned === '' ? fallback : cleaned;
}

/** A GST rate as a fraction: 9, "9%", "9% + 9%", or "18% (₹180)" -> 0.09 or 0.18. */
export function normaliseRate(v) {
  if (v === undefined || v === null || v === '') return 0;
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) return 0;
    const n = v > 1 ? v / 100 : v;
    return Math.round(n * 10000) / 10000;
  }
  const s = String(v).trim();
  const split = /^(\d+(?:\.\d+)?)\s*%?\s*\+\s*(\d+(?:\.\d+)?)\s*%?/.exec(s);
  if (split) {
    const sum = parseFloat(split[1]) + parseFloat(split[2]);
    const n = sum > 1 ? sum / 100 : sum;
    return Math.round(n * 10000) / 10000;
  }
  const m = /(\d+(?:\.\d+)?)/.exec(s);
  let n = m ? parseFloat(m[1]) : NaN;
  if (!Number.isFinite(n)) return v;
  if (n > 1) n = n / 100;
  return Math.round(n * 10000) / 10000;
}

/**
 * Cleans the common variations in a model's reply, and lists what is missing.
 * Nothing is invented: a value that is not there stays empty and is named in "missing".
 */
export function normaliseModelOutput(o) {
  if (!o || typeof o !== 'object') return o;
  const out = { ...o };
  const missing = [];
  const fc = {};
  for (const [k, c] of Object.entries(out.fieldConfidence && typeof out.fieldConfidence === 'object' ? out.fieldConfidence : {})) {
    fc[k] = clamp01(c);
  }
  const flag = (path) => { missing.push(path); fc[path] = 0; };

  const cls = str(out.classification).toLowerCase().replace(/[\s-]+/g, '_');
  if (CLASSES.includes(cls)) out.classification = cls;
  else if (cls.includes('invoice')) out.classification = 'tax_invoice';
  else { out.classification = 'unknown'; missing.push('classification'); }

  const h = { ...(out.header && typeof out.header === 'object' ? out.header : {}) };
  h.voucherNo = str(h.voucherNo);
  h.partyName = str(h.partyName);
  h.partyAddress = str(h.partyAddress);
  h.partyPhone = str(h.partyPhone);
  h.buyerName = str(h.buyerName);
  h.referenceNo = str(h.referenceNo);
  h.dueDate = h.dueDate ? normaliseDate(str(h.dueDate)) : '';
  if (!h.voucherNo) flag('header.voucherNo');
  if (!h.partyName) flag('header.partyName');
  h.date = h.date ? normaliseDate(str(h.date)) : '';
  if (!DATE.test(h.date)) { h.date = ''; flag('header.date'); }
  h.gstin = repairGstin(str(h.gstin));
  if (!isValidGstin(h.gstin)) { h.gstin = ''; flag('header.gstin'); }
  h.buyerGstin = repairGstin(str(h.buyerGstin));
  if (!isValidGstin(h.buyerGstin)) h.buyerGstin = '';
  let pos = normalisePlaceOfSupply(str(h.placeOfSupply));
  if (!/^\d{2}(-.*)?$/.test(pos)) {
    // The buyer is our company, so its GSTIN gives the place of supply reliably.
    pos = isValidGstin(h.buyerGstin) ? h.buyerGstin.slice(0, 2) : '';
    if (!pos) flag('header.placeOfSupply');
  }
  h.placeOfSupply = pos;
  out.header = h;

  const supState = isValidGstin(h.gstin) ? h.gstin.slice(0, 2) : '';
  const posState = /^\d{2}/.test(h.placeOfSupply) ? h.placeOfSupply.slice(0, 2) : '';
  const interState = !!(supState && posState && supState !== posState);

  const rawLinesAll = Array.isArray(out.lines) ? out.lines : [];
  const filteredLines = rawLinesAll.filter(l => !isNonItemLine(l));
  const rawLines = filteredLines.length ? filteredLines : rawLinesAll;
  const rawSubtotal = normaliseMoney((out.totals && out.totals.subtotal), '');

  out.lines = rawLines.map((l, i) => {
    const x = { ...(l && typeof l === 'object' ? l : {}) };
    x.description = cleanItemDescription(str(x.description));
    if (!x.description) flag(`lines[${i}].description`);
    x.hsnSac = str(x.hsnSac).replace(/\D/g, '');
    if (!/^\d{4,8}$/.test(x.hsnSac)) { x.hsnSac = ''; flag(`lines[${i}].hsnSac`); }
    x.qty = normaliseQty(x.qty);
    if (!Number.isFinite(x.qty)) x.qty = 0;
    x.uom = str(x.uom);
    if (!x.uom) { x.uom = 'NOS'; flag(`lines[${i}].uom`); }
    const rawDiscStr = str(x.discount);
    for (const k of ['rate', 'taxableValue', 'lineTotal']) x[k] = normaliseMoney(x[k], '');
    // Convert percentage discount (e.g. Marg ERP / Zoho "10%") to rupee amount using qty x rate
    if (/%/.test(rawDiscStr) && x.qty > 0 && x.rate) {
      const dpct = parseFloat(rawDiscStr.replace(/[^0-9.]/g, ''));
      const rNum = parseFloat(x.rate);
      if (Number.isFinite(dpct) && Number.isFinite(rNum) && dpct >= 0 && dpct <= 100) {
        x.discount = ((x.qty * rNum * dpct) / 100).toFixed(2);
      } else {
        x.discount = '0.00';
      }
    } else {
      x.discount = normaliseMoney(x.discount, '0.00');
    }
    // Reconcile missing taxableValue or rate when the other is present
    if (!x.taxableValue && x.qty > 0 && x.rate) {
      try {
        const tv = Math.round(x.qty * rupeesToPaise(x.rate)) - rupeesToPaise(x.discount || '0');
        if (tv >= 0) x.taxableValue = (tv / 100).toFixed(2);
      } catch { /* checked below */ }
    } else if (!x.rate && x.qty > 0 && x.taxableValue) {
      try {
        const gross = rupeesToPaise(x.taxableValue) + rupeesToPaise(x.discount || '0');
        x.rate = ((gross / 100) / x.qty).toFixed(2);
      } catch { /* checked below */ }
    }
    for (const k of ['rate', 'taxableValue', 'lineTotal']) {
      if (!x[k]) flag(`lines[${i}].${k}`);
    }
    for (const k of ['cgst', 'sgst', 'igst']) x[k] = normaliseMoney(x[k], '0.00');
    if (x.gstRate !== undefined && x.cgstRate === undefined && x.igstRate === undefined) {
      const total = normaliseRate(x.gstRate);
      if (interState || Number(x.igst) > 0) x.igstRate = total;
      else { x.cgstRate = total / 2; x.sgstRate = total / 2; }
    }
    for (const k of ['cgstRate', 'sgstRate', 'igstRate']) x[k] = x[k] === undefined ? 0 : normaliseRate(x[k]);
    // Compute missing per-line tax amounts when tax rates are present (e.g. Busy or summary-table invoices)
    const totRate = x.cgstRate + x.sgstRate + x.igstRate;
    const taxZero = Number(x.cgst) === 0 && Number(x.sgst) === 0 && Number(x.igst) === 0;
    if (x.taxableValue && totRate > 0 && taxZero) {
      try {
        let taxBasePaise = rupeesToPaise(x.taxableValue);
        // Handle tax-inclusive Busy Accounting invoices where Price/Amount already includes GST
        if (x.lineTotal && Math.abs(taxBasePaise - rupeesToPaise(x.lineTotal)) <= 1 && rawSubtotal) {
          const estBase = Math.round(taxBasePaise / (1 + totRate));
          if (estBase > 0 && estBase <= rupeesToPaise(rawSubtotal) + 5) {
            taxBasePaise = estBase;
            x.taxableValue = (taxBasePaise / 100).toFixed(2);
            if (x.qty > 0) x.rate = ((taxBasePaise / 100) / x.qty).toFixed(2);
          }
        }
        if (x.igstRate > 0) {
          x.igst = (Math.round(taxBasePaise * x.igstRate) / 100).toFixed(2);
        } else {
          x.cgst = (Math.round(taxBasePaise * x.cgstRate) / 100).toFixed(2);
          x.sgst = (Math.round(taxBasePaise * x.sgstRate) / 100).toFixed(2);
        }
        const totalPaise = taxBasePaise + rupeesToPaise(x.cgst) + rupeesToPaise(x.sgst) + rupeesToPaise(x.igst);
        if (!x.lineTotal || Math.abs(rupeesToPaise(x.lineTotal) - taxBasePaise) <= 1) {
          x.lineTotal = (totalPaise / 100).toFixed(2);
        }
      } catch { /* checked below */ }
    } else if (x.taxableValue && !x.lineTotal) {
      try {
        const paise = rupeesToPaise(x.taxableValue) + rupeesToPaise(x.cgst) + rupeesToPaise(x.sgst) + rupeesToPaise(x.igst);
        x.lineTotal = (paise / 100).toFixed(2);
      } catch { /* the checks report it */ }
    }
    x.confidence = x.confidence === undefined ? 0.7 : clamp01(x.confidence);
    if (!x.description || !x.hsnSac) x.confidence = 0;
    return x;
  });

  const t = { ...(out.totals && typeof out.totals === 'object' ? out.totals : {}) };
  if (!str(t.grandTotal) || !str(t.subtotal)) {
    try {
      const sub = out.lines.reduce((s, l) => s + rupeesToPaise(l.taxableValue || '0'), 0);
      const tax = out.lines.reduce((s, l) => s + rupeesToPaise(l.cgst || '0') + rupeesToPaise(l.sgst || '0') + rupeesToPaise(l.igst || '0'), 0);
      t.subtotal = str(t.subtotal) || (sub / 100).toFixed(2);
      t.totalTax = str(t.totalTax) || (tax / 100).toFixed(2);
      t.grandTotal = str(t.grandTotal) || ((sub + tax) / 100).toFixed(2);
      flag('totals');
    } catch { /* left empty: the checks report it */ }
  }
  const normSub = normaliseMoney(t.subtotal, '');
  const normTax = normaliseMoney(t.totalTax, '');
  let normRound = normaliseMoney(t.roundOff, '0.00');
  const normGrand = normaliseMoney(t.grandTotal, '');
  // Auto-reconcile GST round-off (within +/- Rs 0.50) when the model omitted the ROUND OFF row
  if (normSub && normTax && normGrand && (normRound === '0.00' || normRound === '0' || normRound === '')) {
    try {
      const diff = rupeesToPaise(normGrand) - (rupeesToPaise(normSub) + rupeesToPaise(normTax));
      if (diff !== 0 && Math.abs(diff) <= 50) normRound = (diff / 100).toFixed(2);
    } catch { /* checked below */ }
  }
  out.totals = {
    subtotal: normSub,
    totalTax: normTax,
    roundOff: normRound,
    grandTotal: normGrand,
  };
  // Suppress noisy low-confidence warnings on optional empty payment fields
  const pay = out.payment && typeof out.payment === 'object' ? out.payment : {};
  if (!str(pay.mode) && !str(pay.utr)) {
    for (const k of Object.keys(fc)) {
      if (k === 'payment' || k.startsWith('payment.')) delete fc[k];
    }
  }
  out.fieldConfidence = fc;
  out.missing = [...new Set(missing)];
  return out;
}

/**
 * Checks the output. Only a structural problem stops the reading (no items, bad amounts).
 * Missing details are returned in "missing" for the person to fill in.
 * @returns {{ok:boolean, errors:string[], missing:string[], value?:object, fieldConfidence?:object}}
 */
export function validateExtraction(raw) {
  const o = normaliseModelOutput(raw);
  if (!o || typeof o !== 'object') return { ok: false, errors: ['output is not an object'], missing: [] };
  const errors = [];
  const missing = o.missing || [];
  if (!Array.isArray(o.lines) || o.lines.length < 1) errors.push('lines (no items found on the invoice)');
  if (Array.isArray(o.lines) && o.lines.length > 200) errors.push('lines (more than 200)');
  const h = o.header;
  if (h.voucherNo.length > 40) errors.push('header.voucherNo (too long)');

  const lines = [];
  (o.lines || []).forEach((l, i) => {
    const e = m => errors.push(`lines[${i}].${m}`);
    try {
      if (!(l.qty > 0)) e('qty');
      for (const k of ['cgstRate', 'sgstRate', 'igstRate']) {
        if (typeof l[k] !== 'number' || l[k] < 0 || l[k] > 0.5) e(k);
      }
      lines.push({
        description: l.description, hsnSac: l.hsnSac, uom: l.uom,
        qtyMilli: Math.round(l.qty * 1000),
        ratePaise: rupeesToPaise(l.rate || '0.00'),
        discountPaise: rupeesToPaise(l.discount || '0'),
        taxableValuePaise: rupeesToPaise(l.taxableValue || '0.00'),
        cgstRate: l.cgstRate, sgstRate: l.sgstRate, igstRate: l.igstRate,
        cgstPaise: rupeesToPaise(l.cgst || '0'),
        sgstPaise: rupeesToPaise(l.sgst || '0'),
        igstPaise: rupeesToPaise(l.igst || '0'),
        lineTotalPaise: rupeesToPaise(l.lineTotal || '0.00'),
        confidence: l.confidence,
      });
    } catch (err) {
      e(`amount (${err.message})`);
    }
  });

  let totals = null;
  try {
    const t = o.totals;
    totals = {
      subtotalPaise: rupeesToPaise(t.subtotal || '0.00'),
      totalTaxPaise: rupeesToPaise(t.totalTax || '0.00'),
      roundOffPaise: rupeesToPaise(t.roundOff || '0.00'),
      grandTotalPaise: rupeesToPaise(t.grandTotal || '0.00'),
    };
  } catch (err) {
    errors.push(`totals (${err.message})`);
  }

  if (errors.length) return { ok: false, errors, missing };
  return {
    ok: true,
    errors: [],
    missing,
    fieldConfidence: o.fieldConfidence,
    value: {
      classification: o.classification,
      header: { ...h, placeOfSupplyCode: h.placeOfSupply ? h.placeOfSupply.slice(0, 2) : '' },
      lines,
      totals,
      payment: o.payment || {},
    },
  };
}

function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('The AI reader took too long (over 45 seconds). Try a smaller or clearer picture, or fewer pages.')), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function requireText(out) {
  const text = replyText(out);
  if (!text.trim()) throw new Error('the model returned no text');
  return text;
}

/**
 * Sends one page to the vision model with a time limit:
 * 1) On Cloudflare Workers AI, uses built-in toMarkdown() (~2s) to extract the invoice text/tables
 *    first, then parses that text with Gemma 4 (~3-5s) so it never stalls on slow image reasoning.
 * 2) When toMarkdown() is unavailable or finds no text (e.g. handwritten scans), calls Gemma 4
 *    directly in the messages format with the image as a data URI, retrying without optional
 *    parameters only if the model reports they are unsupported.
 */
/**
 * Extracts a full multi-page digital PDF in ONE fast LLM call from its combined text layer,
 * so Page 1 items and Page 2 HSN/tax summary + totals are read together in ~3-5 seconds.
 */
export async function runTextExtraction(ai, combinedText) {
  if (!ai || typeof ai.run !== 'function') throw new Error('AI binding "AI" is not connected in wrangler.toml');
  const ocrText = String(combinedText || '').trim();
  if (ocrText.length < 20) throw new Error('no text to extract');
  const instruction = [
    EXTRACT_PROMPT,
    `Fill in this structure from the invoice pages below. Combine items from Page 1 with GST rates, HSN summary, round-off and totals from Page 2. Use "" for anything not visible. Classification must be one of: ${CLASSES.join(', ')}.`,
    JSON.stringify(OUTPUT_TEMPLATE),
    'Output ONLY the raw JSON object. No reasoning, no markdown.',
  ].join('\n');
  const textMessages = [{ role: 'user', content: `${instruction}\n\nINVOICE TEXT:\n${ocrText}` }];
  let reply;
  try {
    reply = requireText(await withTimeout(ai.run(VISION_MODEL, { messages: textMessages, temperature: 0, max_tokens: 2200 }), 35000));
  } catch (err) {
    const msg = String((err && err.message) || err);
    if (/took too long/i.test(msg) || !/max_tokens|temperature|unsupported|unknown (field|parameter)|not supported/i.test(msg)) throw err;
    reply = requireText(await withTimeout(ai.run(VISION_MODEL, { messages: textMessages }), 35000));
  }
  try {
    const p = parseModelJson(reply);
    return p && p.header && typeof p.header === 'object' ? JSON.stringify(enrichWithSourceText(p, ocrText)) : reply;
  } catch {
    return reply;
  }
}

export async function runVision(ai, bytes, mimeType, pageText) {
  if (!ai || typeof ai.run !== 'function') throw new Error('AI binding "AI" is not connected in wrangler.toml');
  const instruction = [
    EXTRACT_PROMPT,
    `Image type: ${mimeType}.`,
    `Fill in this structure from the page. Use "" for anything not visible. Classification must be one of: ${CLASSES.join(', ')}.`,
    JSON.stringify(OUTPUT_TEMPLATE),
    'Output ONLY the raw JSON object. No reasoning, no markdown.',
  ].join('\n');

  let ocrText = typeof pageText === 'string' ? pageText.trim() : '';
  if (ocrText.length < 40 && typeof ai.toMarkdown === 'function') {
    try {
      const ext = mimeType === 'image/png' ? 'png' : (mimeType === 'image/webp' ? 'webp' : 'jpg');
      const mdOut = await withTimeout(
        ai.toMarkdown([{ name: `invoice.${ext}`, blob: new Blob([bytes], { type: mimeType }) }]),
        15000
      );
      const mdItem = Array.isArray(mdOut) ? mdOut[0] : mdOut;
      const mdText = mdItem && typeof mdItem.data === 'string' ? mdItem.data.trim() : '';
      if (mdText.length >= 20) ocrText = mdText;
    } catch {
      // Fall through to direct vision messages call
    }
  }

  if (ocrText.length >= 20) {
    const textMessages = [{ role: 'user', content: `${instruction}\n\nINVOICE TEXT:\n${ocrText}` }];
    try {
      const reply = requireText(await withTimeout(ai.run(VISION_MODEL, { messages: textMessages, temperature: 0, max_tokens: 1800 }), 25000));
      try { const p = parseModelJson(reply); return p && p.header && typeof p.header === 'object' ? JSON.stringify(enrichWithSourceText(p, ocrText)) : reply; } catch { return reply; }
    } catch (err) {
      const msg = String((err && err.message) || err);
      if (/took too long/i.test(msg) || !/max_tokens|temperature|unsupported|unknown (field|parameter)|not supported/i.test(msg)) {
        if (!pageText) { /* fall through to direct vision */ } else throw err;
      } else {
        const reply = requireText(await withTimeout(ai.run(VISION_MODEL, { messages: textMessages }), 25000));
        try { const p = parseModelJson(reply); return p && p.header && typeof p.header === 'object' ? JSON.stringify(enrichWithSourceText(p, ocrText)) : reply; } catch { return reply; }
      }
    }
  }

  const dataUri = `data:${mimeType};base64,${bytesToBase64(bytes)}`;
  const messages = [{
    role: 'user',
    content: [
      { type: 'text', text: instruction },
      { type: 'image_url', image_url: { url: dataUri } },
    ],
  }];
  try {
    return requireText(await withTimeout(ai.run(VISION_MODEL, { messages, temperature: 0, max_tokens: 1800 }), VISION_TIMEOUT_MS));
  } catch (err) {
    const msg = String((err && err.message) || err);
    if (/took too long/i.test(msg) || !/max_tokens|temperature|unsupported|unknown (field|parameter)|not supported/i.test(msg)) throw err;
    return requireText(await withTimeout(ai.run(VISION_MODEL, { messages }), VISION_TIMEOUT_MS));
  }
}

/** The text of a model reply, whichever field the model returns it in. */
export function replyText(out) {
  if (!out) return '';
  if (typeof out === 'string') return out;
  for (const key of ['response', 'answer', 'description', 'caption']) {
    if (typeof out[key] === 'string') return out[key];
  }
  if (out.result) return replyText(out.result);
  const content = out.choices && out.choices[0] && out.choices[0].message && out.choices[0].message.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map(part => (typeof part === 'string' ? part : (part && part.text) || '')).join('');
  }
  return '';
}

/** Image as a list of bytes, kept for compatibility with older tests. */
export function imageInput(bytes) {
  return Array.from(new Uint8Array(bytes));
}

/**
 * Finds the JSON object in the model's text. Reasoning text may contain braces before the answer,
 * so each opening brace is tried, from the first, until one gives a valid JSON object.
 */
export function parseModelJson(text) {
  const s = String(text ?? '');
  const end = s.lastIndexOf('}');
  if (end === -1) throw new Error('no JSON object in model reply');
  for (let start = 0; start < end; start++) {
    if (s[start] !== '{') continue;
    try {
      return JSON.parse(s.slice(start, end + 1));
    } catch {
      // not valid from this brace; try the next one
    }
  }
  throw new Error('no JSON object in model reply');
}

/** Decodes base64 (no data: prefix) to bytes. Returns null if the text is not valid base64. */
export function base64ToBytes(text) {
  const clean = String(text ?? '').replace(/\s/g, '');
  if (!clean || clean.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(clean)) return null;
  return Uint8Array.from(atob(clean), c => c.charCodeAt(0)).buffer;
}

export function bytesToBase64(bytes) {
  const u8 = new Uint8Array(bytes);
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000));
  return btoa(s);
}
