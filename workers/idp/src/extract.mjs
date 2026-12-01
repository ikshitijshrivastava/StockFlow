// OCR extraction: the model prompt, the output contract, the checks and the model call.
import { rupeesToPaise, isValidGstin } from './validation.mjs';

export const VISION_MODEL = '@cf/google/gemma-3-12b-it';
export const OCR_MAX_BYTES = 3 * 1024 * 1024;
const VISION_TIMEOUT_MS = 45000;

export const CLASSES = ['purchase_order', 'sales_order', 'tax_invoice', 'delivery_challan', 'payment_voucher', 'receipt_voucher', 'unknown'];

export const EXTRACT_PROMPT = [
  'You read one page of an Indian business invoice and return ONLY a compact JSON object matching the structure given. Do NOT write any explanation or markdown.',
  'Supplier = the company that ISSUED the invoice: its name and GSTIN are in the header block at the top, usually beside the words "Tax Invoice". Never use "Party Details", "Bill to", "Buyer" or "Consignee" as the supplier.',
  'Buyer = the "Buyer (Bill to)" block: buyerName and buyerGstin. The "Consignee (Ship to)" block is not the buyer.',
  'Place of supply: the buyer state code and name, e.g. "22-Chhattisgarh", unless the document prints "Place of Supply" explicitly.',
  'Dates: YYYY-MM-DD (13-Nov-26 becomes 2026-11-13). Invoice number: as printed, without the label.',
  'Money: plain numbers as strings with two decimals, no currency symbol, no thousands separators (e.g. "189000.00").',
  'Each line: rate = price per unit before tax; taxableValue = quantity x rate minus discount. GST is NEVER combined into one rate: cgstRate and sgstRate are the CGST and SGST rates printed for that line, as fractions (9% -> 0.09; 2.5% -> 0.025), with their amounts in cgst and sgst. For an inter-state (IGST) invoice put the rate in igstRate, and 0 in cgstRate and sgstRate.',
  'lineTotal = taxableValue + cgst + sgst + igst. If the document shows only the taxable amount in its Amount column, do not use it as lineTotal; add the tax to it.',
  'Totals: subtotal = total taxable value; totalTax = total CGST + SGST (+ IGST); roundOff = signed round-off, "0.00" if none; grandTotal = the final amount payable.',
  'If this page has no items, return lines as []. If it has no invoice totals, omit totals.',
  'Omit any field that is not visible, empty ("") or 0. Never guess or make up a value that is not on the page.',
  'Give visible fields a confidence from 0 to 1.',
].join('\n');

const OUTPUT_TEMPLATE = {
  classification: 'tax_invoice',
  header: { voucherNo: '', date: 'YYYY-MM-DD', dueDate: '', referenceNo: '', partyName: '', gstin: '', placeOfSupply: '22-State', buyerName: '', buyerGstin: '' },
  lines: [{ description: '', hsnSac: '', qty: 1, uom: 'NOS', rate: '0.00', discount: '0.00', taxableValue: '0.00', cgstRate: 0, sgstRate: 0, igstRate: 0, cgst: '0.00', sgst: '0.00', igst: '0.00', lineTotal: '0.00', confidence: 0.9 }],
  totals: { subtotal: '0.00', totalTax: '0.00', roundOff: '0.00', grandTotal: '0.00' },
  payment: { mode: '', utr: '' },
  fieldConfidence: { 'header.voucherNo': 0.9 },
};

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
// --- END PART 1 ---
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const STATE_CODES = {
  'jammu and kashmir': '01', 'himachal pradesh': '02', 'punjab': '03', 'chandigarh': '04', 'uttarakhand': '05',
  'haryana': '06', 'delhi': '07', 'rajasthan': '08', 'uttar pradesh': '09', 'bihar': '10', 'sikkim': '11',
  'arunachal pradesh': '12', 'nagaland': '13', 'manipur': '14', 'mizoram': '15', 'tripura': '16', 'meghalaya': '17',
  'assam': '18', 'west bengal': '19', 'jharkhand': '20', 'odisha': '21', 'chhattisgarh': '22', 'madhya pradesh': '23',
  'gujarat': '24', 'daman and diu': '25', 'dadra and nagar haveli': '26', 'maharashtra': '27', 'karnataka': '29',
  'goa': '30', 'kerala': '32', 'tamil nadu': '33', 'puducherry': '34', 'telangana': '36', 'andhra pradesh': '37', 'ladakh': '38',
};
const MONTHS = { jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06', jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12' };
const clamp01 = c => Math.min(1, Math.max(0, Number(c) || 0));
const str = v => (typeof v === 'string' ? v.trim() : (typeof v === 'number' ? String(v) : ''));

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
  for (const k of ['voucherNo', 'date', 'dueDate', 'referenceNo', 'partyName', 'gstin', 'placeOfSupply', 'buyerName', 'buyerGstin']) {
    const v = firstValue(p => (p.header || {})[k]);
    if (v !== undefined) header[k] = v;
  }
  const lines = [], seen = new Set();
  for (const p of list) {
    for (const l of (Array.isArray(p.lines) ? p.lines : [])) {
      const key = JSON.stringify(l);
      if (!seen.has(key)) { seen.add(key); lines.push(l); }
    }
  }
  const totals = {}, payment = {}, fieldConfidence = {};
  for (const k of ['subtotal', 'totalTax', 'roundOff', 'grandTotal']) { const v = firstValue(p => (p.totals || {})[k]); if (v !== undefined) totals[k] = v; }
  for (const k of ['mode', 'utr']) { const v = firstValue(p => (p.payment || {})[k]); if (v !== undefined) payment[k] = v; }
  const classification = firstValue(p => (p.classification !== 'unknown' ? p.classification : undefined)) || 'unknown';
  for (const p of list) {
    for (const [k, c] of Object.entries(p.fieldConfidence || {})) {
      if (typeof c === 'number') fieldConfidence[k] = k in fieldConfidence ? Math.max(fieldConfidence[k], c) : c;
    }
  }
  return { classification, header, lines, totals: Object.keys(totals).length ? totals : undefined, payment, fieldConfidence: Object.keys(fieldConfidence).length ? fieldConfidence : undefined };
}

export function normaliseDate(v) {
  const t = str(v);
  if (DATE.test(t)) return t;
  let m = /^(\d{1,2})[-/ ]([A-Za-z]{3})[a-z]*[-/ ](\d{2,4})$/.exec(t);
  if (m && MONTHS[m[2].toLowerCase()]) return `${m[3].length === 2 ? '20' + m[3] : m[3]}-${MONTHS[m[2].toLowerCase()]}-${m[1].padStart(2, '0')}`;
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/.exec(t);
  if (m) return `${m[3].length === 2 ? '20' + m[3] : m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return t;
}

export function normalisePlaceOfSupply(v) {
  const t = str(v);
  if (!t) return '';
  const m = /^(\d{2})\s*[-,:]?\s*(.*)$/.exec(t) || /^(.*?)\s*\((\d{2})\)\s*$/.exec(t);
  if (m) { const code = /^\d{2}$/.test(m[1]) ? m[1] : m[2], name = /^\d{2}$/.test(m[1]) ? m[2] : m[1]; return name ? `${code}-${name.trim()}` : code; }
  const code = STATE_CODES[t.toLowerCase()];
  return code ? `${code}-${t}` : t;
}

export function normaliseMoney(v, fallback = '') {
  if (v === undefined || v === null || v === '') return fallback;
  if (typeof v === 'number') return Number.isFinite(v) ? v.toFixed(2) : fallback;
  const cleaned = String(v).replace(/₹|rs\.?|inr/gi, '').replace(/[,\s]/g, '');
  return cleaned === '' ? fallback : cleaned;
}

export function normaliseRate(v) {
  if (v === undefined || v === null || v === '') return 0;
  let n = typeof v === 'number' ? v : parseFloat(String(v).replace('%', '').trim());
  if (!Number.isFinite(n)) return v;
  if (n > 1) n = n / 100;
  return Math.round(n * 10000) / 10000;
}
// --- END PART 2 ---
export function normaliseModelOutput(o) {
  if (!o || typeof o !== 'object') return o;
  const out = { ...o }, missing = [], fc = {};
  for (const [k, c] of Object.entries(out.fieldConfidence && typeof out.fieldConfidence === 'object' ? out.fieldConfidence : {})) fc[k] = clamp01(c);
  const flag = (path) => { missing.push(path); fc[path] = 0; };
  const cls = str(out.classification).toLowerCase().replace(/[\s-]+/g, '_');
  if (CLASSES.includes(cls)) out.classification = cls;
  else if (cls.includes('invoice')) out.classification = 'tax_invoice';
  else { out.classification = 'unknown'; missing.push('classification'); }

  const h = { ...(out.header && typeof out.header === 'object' ? out.header : {}) };
  h.voucherNo = str(h.voucherNo); h.partyName = str(h.partyName); h.buyerName = str(h.buyerName); h.referenceNo = str(h.referenceNo);
  h.dueDate = h.dueDate ? normaliseDate(str(h.dueDate)) : '';
  if (!h.voucherNo) flag('header.voucherNo');
  if (!h.partyName) flag('header.partyName');
  h.date = h.date ? normaliseDate(str(h.date)) : '';
  if (!DATE.test(h.date)) { h.date = ''; flag('header.date'); }
  h.gstin = str(h.gstin).replace(/\s+/g, '').toUpperCase();
  if (!isValidGstin(h.gstin)) { h.gstin = ''; flag('header.gstin'); }
  h.buyerGstin = str(h.buyerGstin).replace(/\s+/g, '').toUpperCase();
  if (!isValidGstin(h.buyerGstin)) h.buyerGstin = '';
  let pos = normalisePlaceOfSupply(str(h.placeOfSupply));
  if (!/^\d{2}(-.*)?$/.test(pos)) { pos = isValidGstin(h.buyerGstin) ? h.buyerGstin.slice(0, 2) : ''; if (!pos) flag('header.placeOfSupply'); }
  h.placeOfSupply = pos; out.header = h;

  const rawLines = Array.isArray(out.lines) ? out.lines : [];
  out.lines = rawLines.map((l, i) => {
    const x = { ...(l && typeof l === 'object' ? l : {}) };
    x.description = str(x.description); if (!x.description) flag(`lines[${i}].description`);
    x.hsnSac = str(x.hsnSac).replace(/\D/g, ''); if (!/^\d{4,8}$/.test(x.hsnSac)) { x.hsnSac = ''; flag(`lines[${i}].hsnSac`); }
    x.qty = typeof x.qty === 'string' ? parseFloat(x.qty.replace(/[,\s]/g, '')) : Number(x.qty);
    if (!Number.isFinite(x.qty) || x.qty <= 0) { x.qty = 1; flag(`lines[${i}].qty`); }
    x.uom = str(x.uom); if (!x.uom) flag(`lines[${i}].uom`);
    for (const k of ['rate', 'taxableValue', 'lineTotal']) { x[k] = normaliseMoney(x[k], ''); if (!x[k]) { x[k] = '0.00'; flag(`lines[${i}].${k}`); } }
    for (const k of ['discount', 'cgst', 'sgst', 'igst']) x[k] = normaliseMoney(x[k], '0.00');
    if (x.taxableValue !== '0.00' && x.lineTotal === '0.00') {
      try { x.lineTotal = ((rupeesToPaise(x.taxableValue) + rupeesToPaise(x.cgst) + rupeesToPaise(x.sgst) + rupeesToPaise(x.igst)) / 100).toFixed(2); } catch {}
    }
    if (x.gstRate !== undefined && x.cgstRate === undefined && x.igstRate === undefined) {
      const total = normaliseRate(x.gstRate);
      if (Number(x.igst) > 0) x.igstRate = total; else { x.cgstRate = total / 2; x.sgstRate = total / 2; }
    }
    for (const k of ['cgstRate', 'sgstRate', 'igstRate']) x[k] = x[k] === undefined ? 0 : normaliseRate(x[k]);
    x.confidence = x.confidence === undefined ? 0.7 : clamp01(x.confidence);
    if (!x.description || !x.hsnSac) x.confidence = 0;
    return x;
  });

  const t = { ...(out.totals && typeof out.totals === 'object' ? out.totals : {}) };
  if (!str(t.grandTotal) || !str(t.subtotal)) {
    try {
      const sub = out.lines.reduce((s, l) => s + rupeesToPaise(l.taxableValue || '0'), 0);
      const tax = out.lines.reduce((s, l) => s + rupeesToPaise(l.cgst || '0') + rupeesToPaise(l.sgst || '0') + rupeesToPaise(l.igst || '0'), 0);
      t.subtotal = str(t.subtotal) || (sub / 100).toFixed(2); t.totalTax = str(t.totalTax) || (tax / 100).toFixed(2);
      t.grandTotal = str(t.grandTotal) || ((sub + tax) / 100).toFixed(2); flag('totals');
    } catch {}
  }
  out.totals = { subtotal: normaliseMoney(t.subtotal, '0.00'), totalTax: normaliseMoney(t.totalTax, '0.00'), roundOff: normaliseMoney(t.roundOff, '0.00'), grandTotal: normaliseMoney(t.grandTotal, '0.00') };
  out.fieldConfidence = fc; out.missing = [...new Set(missing)];
  return out;
}
// --- END PART 3 ---
export function validateExtraction(raw) {
  const o = normaliseModelOutput(raw);
  if (!o || typeof o !== 'object') return { ok: false, errors: ['output is not an object'], missing: [] };
  const errors = [], missing = o.missing || [], h = o.header;
  if (!Array.isArray(o.lines) || o.lines.length < 1) errors.push('lines (no items found on the invoice)');
  if (Array.isArray(o.lines) && o.lines.length > 200) errors.push('lines (more than 200)');
  if (h.voucherNo.length > 40) errors.push('header.voucherNo (too long)');
  const lines = [];
  (o.lines || []).forEach((l, i) => {
    const e = m => errors.push(`lines[${i}].${m}`);
    try {
      if (!(l.qty > 0)) e('qty');
      for (const k of ['cgstRate', 'sgstRate', 'igstRate']) if (typeof l[k] !== 'number' || l[k] < 0 || l[k] > 0.5) e(k);
      lines.push({ description: l.description, hsnSac: l.hsnSac, uom: l.uom, qtyMilli: Math.round(l.qty * 1000), ratePaise: rupeesToPaise(l.rate || '0.00'), discountPaise: rupeesToPaise(l.discount || '0.00'), taxableValuePaise: rupeesToPaise(l.taxableValue || '0.00'), cgstRate: l.cgstRate, sgstRate: l.sgstRate, igstRate: l.igstRate, cgstPaise: rupeesToPaise(l.cgst || '0.00'), sgstPaise: rupeesToPaise(l.sgst || '0.00'), igstPaise: rupeesToPaise(l.igst || '0.00'), lineTotalPaise: rupeesToPaise(l.lineTotal || '0.00'), confidence: l.confidence });
    } catch (err) { e(`amount (${err.message})`); }
  });
  let totals = null;
  try { const t = o.totals; totals = { subtotalPaise: rupeesToPaise(t.subtotal || '0.00'), totalTaxPaise: rupeesToPaise(t.totalTax || '0.00'), roundOffPaise: rupeesToPaise(t.roundOff || '0.00'), grandTotalPaise: rupeesToPaise(t.grandTotal || '0.00') }; } catch (err) { errors.push(`totals (${err.message})`); }
  if (errors.length) return { ok: false, errors, missing };
  return { ok: true, errors: [], missing, fieldConfidence: o.fieldConfidence, value: { classification: o.classification, header: { ...h, placeOfSupplyCode: h.placeOfSupply ? h.placeOfSupply.slice(0, 2) : '' }, lines, totals, payment: o.payment || {} } };
}

function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('The AI reader took over 45 seconds. Please try a clearer photo or 1 page at a time.')), ms); });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}
function requireText(out) { const text = replyText(out); if (!text.trim()) throw new Error('the model returned no text'); return text; }

export async function runVision(ai, bytes, mimeType) {
  if (!ai || typeof ai.run !== 'function') throw new Error('AI binding "AI" is not connected in wrangler.toml');
  const schemaPrompt = [EXTRACT_PROMPT, `Fill in this compact structure (omit empty "" or 0 keys). Classification must be one of: ${CLASSES.join(', ')}.`, JSON.stringify(OUTPUT_TEMPLATE), 'Output ONLY the raw JSON object immediately. No reasoning, no markdown.'].join('\n');
  if (typeof ai.toMarkdown === 'function') {
    try {
      const ext = mimeType === 'image/png' ? 'png' : (mimeType === 'image/webp' ? 'webp' : 'jpg');
      const mdOut = await withTimeout(ai.toMarkdown([{ name: `invoice.${ext}`, blob: new Blob([bytes], { type: mimeType }) }]), 15000);
      const mdItem = Array.isArray(mdOut) ? mdOut[0] : mdOut;
      const ocrText = mdItem && typeof mdItem.data === 'string' ? mdItem.data.trim() : '';
      if (ocrText.length >= 20) return requireText(await withTimeout(ai.run(VISION_MODEL, { messages: [{ role: 'user', content: `${schemaPrompt}\n\nOCR TEXT FROM INVOICE:\n${ocrText}` }] }), 25000));
    } catch {}
  }
  const dataUri = `data:${mimeType};base64,${bytesToBase64(bytes)}`;
  const messages = [{ role: 'user', content: [{ type: 'text', text: `${schemaPrompt}\nImage type: ${mimeType}.` }, { type: 'image_url', image_url: { url: dataUri } }] }];
  return requireText(await withTimeout(ai.run(VISION_MODEL, { messages }), VISION_TIMEOUT_MS));
}

export function replyText(out) {
  if (!out) return '';
  if (typeof out === 'string') return out;
  for (const key of ['response', 'answer', 'description', 'caption']) if (typeof out[key] === 'string') return out[key];
  if (out.result) return replyText(out.result);
  const content = out.choices && out.choices[0] && out.choices[0].message && out.choices[0].message.content;
  if (typeof content === 'string') return content;
  return Array.isArray(content) ? content.map(part => (typeof part === 'string' ? part : (part && part.text) || '')).join('') : '';
}
export function imageInput(bytes) { return Array.from(new Uint8Array(bytes)); }
export function parseModelJson(text) {
  const str = String(text ?? ''), end = str.lastIndexOf('}');
  if (end === -1) throw new Error('no JSON object in model reply');
  for (let start = 0; start < end; start++) { if (str[start] !== '{') continue; try { return JSON.parse(str.slice(start, end + 1)); } catch {} }
  throw new Error('no JSON object in model reply');
}
export function base64ToBytes(text) {
  const clean = String(text ?? '').replace(/\s/g, '');
  if (!clean || clean.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(clean)) return null;
  return Uint8Array.from(atob(clean), c => c.charCodeAt(0)).buffer;
}
export function bytesToBase64(bytes) {
  const u8 = new Uint8Array(bytes); let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000));
  return btoa(s);
}
// --- END PART 4 (COMPLETE) ---
