// OCR extraction: the model prompt, the strict JSON contract, validation and the model call.
// Model: Cloudflare Workers AI (free daily allowance). PDFs are rendered to PNG in the browser first.
import { rupeesToPaise, isValidGstin } from './validation.mjs';

// Set to the vision model you choose from the Workers AI catalogue. Check its input format before deploying.
// Free-tier multimodal vision model on Workers AI (Gemma 4 26B A4B, announced 4 April 2026).
// Standard messages format with the image. Check the model's terms once in the Cloudflare dashboard.
export const VISION_MODEL = '@cf/google/gemma-4-26b-a4b-it';

export const CLASSES = ['purchase_order', 'sales_order', 'tax_invoice', 'delivery_challan', 'payment_voucher', 'receipt_voucher', 'unknown'];

export const EXTRACT_PROMPT = [
  'You read one page of an Indian business invoice (a picture) and return ONLY a JSON object matching the schema.',
  'Supplier = the company that ISSUED the invoice: its name and GSTIN are in the header block at the top, usually beside the words "Tax Invoice". Never use "Party Details", "Bill to", "Buyer" or "Consignee" as the supplier.',
  'Buyer = the "Buyer (Bill to)" block: buyerName and buyerGstin. The "Consignee (Ship to)" block is not the buyer.',
  'Place of supply: the buyer state code and name, e.g. "22-Chhattisgarh", unless the document prints "Place of Supply" explicitly.',
  'Dates: YYYY-MM-DD (13-Nov-26 becomes 2026-11-13). Invoice number: as printed, without the label.',
  'Money: plain numbers as strings with two decimals, no currency symbol, no thousands separators (e.g. "189000.00").',
  'Each line: rate = price per unit before tax; taxableValue = quantity x rate minus discount. GST is NEVER combined into one rate: cgstRate and sgstRate are the CGST and SGST rates printed for that line, as fractions (9% -> 0.09; 2.5% -> 0.025), with their amounts in cgst and sgst. For an inter-state (IGST) invoice put the rate in igstRate, and 0 in cgstRate and sgstRate.',
  'lineTotal = taxableValue + cgst + sgst + igst. If the document shows only the taxable amount in its Amount column, do not use it as lineTotal; add the tax to it.',
  'Totals: subtotal = total taxable value; totalTax = total CGST + SGST (+ IGST); roundOff = signed round-off, "0.00" if none; grandTotal = the final amount payable.',
  'This picture may be one page of a multi-page invoice. If this page has no items, return lines as []. If it has no invoice totals, leave the totals fields as "" rather than guessing.',
  'e-Way Bill pages and delivery notes without prices: return lines as [] and leave the totals empty.',
  'If a value is not visible, use "" or 0 and give it confidence 0. Do not guess values that are not on the page.',
  'Give every field a confidence from 0 to 1.',
].join('\n');

/** JSON schema sent to the model. The validator below enforces the same rules. */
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
          rate: { type: 'string' }, discount: { type: 'string' }, taxableValue: { type: 'string' }, cgstRate: { type: 'number' }, sgstRate: { type: 'number' }, igstRate: { type: 'number' },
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

/**
 * Combines the readings of several pages of one invoice into one reading.
 * Header: the first page that gives a value wins. Lines: all lines, with exact repeats removed.
 * Totals: the first page that gives each total wins. Confidence: the best reading of each field.
 * Pages with no items or no totals (continuation and e-Way Bill pages) simply add nothing.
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
  for (const k of ['voucherNo', 'date', 'dueDate', 'referenceNo', 'partyName', 'gstin', 'placeOfSupply', 'buyerName', 'buyerGstin']) {
    const v = firstValue(p => (p.header || {})[k]);
    if (v !== undefined) header[k] = v;
  }
  const lines = [];
  const seen = new Set();
  for (const p of list) {
    for (const l of (Array.isArray(p.lines) ? p.lines : [])) {
      const key = JSON.stringify(l);
      if (!seen.has(key)) { seen.add(key); lines.push(l); }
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

const STATE_CODES = {
  'jammu and kashmir': '01', 'himachal pradesh': '02', 'punjab': '03', 'chandigarh': '04', 'uttarakhand': '05',
  'haryana': '06', 'delhi': '07', 'rajasthan': '08', 'uttar pradesh': '09', 'bihar': '10', 'sikkim': '11',
  'arunachal pradesh': '12', 'nagaland': '13', 'manipur': '14', 'mizoram': '15', 'tripura': '16', 'meghalaya': '17',
  'assam': '18', 'west bengal': '19', 'jharkhand': '20', 'odisha': '21', 'chhattisgarh': '22', 'madhya pradesh': '23',
  'gujarat': '24', 'daman and diu': '25', 'dadra and nagar haveli': '26', 'maharashtra': '27', 'karnataka': '29',
  'goa': '30', 'kerala': '32', 'tamil nadu': '33', 'puducherry': '34', 'andhra pradesh': '37', 'telangana': '36',
};
const MONTHS = { jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06', jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12' };

/** Turns a date written as 13-Nov-26, 13/11/2026 or 13-11-2026 into YYYY-MM-DD. Returns the input if unknown. */
export function normaliseDate(v) {
  const t = String(v ?? '').trim();
  if (DATE.test(t)) return t;
  let m = /^(\d{1,2})[-/ ]([A-Za-z]{3})[a-z]*[-/ ](\d{2,4})$/.exec(t);
  if (m && MONTHS[m[2].toLowerCase()]) {
    const y = m[3].length === 2 ? `20${m[3]}` : m[3];
    return `${y}-${MONTHS[m[2].toLowerCase()]}-${m[1].padStart(2, '0')}`;
  }
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/.exec(t);
  if (m) {
    const y = m[3].length === 2 ? `20${m[3]}` : m[3];
    return `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }
  return t;
}

/** Turns a state written as "Chhattisgarh (22)", "22 Chhattisgarh" or "Chhattisgarh" into "22-Chhattisgarh". */
export function normalisePlaceOfSupply(v) {
  const t = String(v ?? '').trim();
  if (!t) return '';
  let m = /^(\d{2})\s*[-,:]?\s*(.*)$/.exec(t) || /^(.*?)\s*\((\d{2})\)\s*$/.exec(t);
  if (m) {
    const code = /^\d{2}$/.test(m[1]) ? m[1] : m[2];
    const name = /^\d{2}$/.test(m[1]) ? m[2] : m[1];
    return name ? `${code}-${name.trim()}` : code;
  }
  const code = STATE_CODES[t.toLowerCase()];
  return code ? `${code}-${t}` : t;
}

/** Money as a plain two-decimal string: removes ₹, Rs, commas and spaces; numbers are formatted. */
export function normaliseMoney(v, fallback = '0.00') {
  if (v === undefined || v === null || v === '') return fallback;
  if (typeof v === 'number') return Number.isFinite(v) ? v.toFixed(2) : fallback;
  const cleaned = String(v).replace(/₹|rs\.?|inr/gi, '').replace(/[,\s]/g, '');
  return cleaned === '' ? fallback : cleaned;
}

/** A GST rate as a fraction: 9 or "9%" becomes 0.09; 0.09 stays 0.09. */
export function normaliseRate(v) {
  if (v === undefined || v === null || v === '') return 0;
  let n = typeof v === 'number' ? v : parseFloat(String(v).replace('%', '').trim());
  if (!Number.isFinite(n)) return v;
  if (n > 1) n = n / 100;
  return Math.round(n * 10000) / 10000;
}

/**
 * Cleans the common variations in a model's reply before it is checked: numbers and dates in other
 * formats, state written by name, rates written as percentages, amounts with symbols. The checks
 * still decide what is right; this only removes formatting differences.
 */
export function normaliseModelOutput(o) {
  if (!o || typeof o !== 'object') return o;
  const out = { ...o };
  if (typeof out.classification === 'string') {
    const c = out.classification.trim().toLowerCase().replace(/[\s-]+/g, '_');
    out.classification = CLASSES.includes(c) ? c : (c.includes('invoice') ? 'tax_invoice' : c);
  }
  const h = { ...(out.header || {}) };
  for (const k of ['voucherNo', 'partyName', 'buyerName', 'referenceNo', 'dueDate']) {
    if (typeof h[k] === 'string') h[k] = h[k].trim();
  }
  if (h.date !== undefined) h.date = normaliseDate(h.date);
  if (h.dueDate !== undefined) h.dueDate = normaliseDate(h.dueDate);
  if (h.gstin !== undefined) h.gstin = String(h.gstin).replace(/\s+/g, '').toUpperCase();
  if (h.buyerGstin !== undefined) h.buyerGstin = String(h.buyerGstin).replace(/\s+/g, '').toUpperCase();
  if (h.placeOfSupply !== undefined) h.placeOfSupply = normalisePlaceOfSupply(h.placeOfSupply);
  out.header = h;
  if (Array.isArray(out.lines)) {
    out.lines = out.lines.map(l => {
      const x = { ...(l || {}) };
      x.description = typeof x.description === 'string' ? x.description.trim() : x.description;
      if (x.hsnSac !== undefined) x.hsnSac = String(x.hsnSac).replace(/\s+/g, '');
      if (typeof x.qty === 'string') x.qty = parseFloat(x.qty.replace(/[,\s]/g, ''));
      for (const k of ['rate', 'discount', 'taxableValue', 'cgst', 'sgst', 'igst', 'lineTotal']) {
        if (x[k] !== undefined) x[k] = normaliseMoney(x[k], k === 'discount' || k === 'cgst' || k === 'sgst' || k === 'igst' ? '0.00' : undefined);
      }
      // A combined rate is only used when the model did not give the separate rates.
      if (x.gstRate !== undefined && x.cgstRate === undefined && x.igstRate === undefined) {
        const total = normaliseRate(x.gstRate);
        if (Number(x.igst) > 0) x.igstRate = total;
        else { x.cgstRate = total / 2; x.sgstRate = total / 2; }
      }
      for (const k of ['cgstRate', 'sgstRate', 'igstRate']) {
        x[k] = x[k] === undefined ? 0 : normaliseRate(x[k]);
      }
      if (x.confidence !== undefined) x.confidence = Math.min(1, Math.max(0, Number(x.confidence) || 0));
      return x;
    });
  }
  if (out.totals && typeof out.totals === 'object') {
    const t = { ...out.totals };
    for (const k of ['subtotal', 'totalTax', 'grandTotal']) if (t[k] !== undefined) t[k] = normaliseMoney(t[k], '');
    if (t.roundOff !== undefined) t.roundOff = normaliseMoney(t.roundOff, '0.00');
    out.totals = t;
  }
  const fc = {};
  for (const [k, c] of Object.entries(out.fieldConfidence && typeof out.fieldConfidence === 'object' ? out.fieldConfidence : {})) {
    fc[k] = Math.min(1, Math.max(0, Number(c) || 0));
  }
  out.fieldConfidence = fc;
  return out;
}

/**
 * Validates the model output and converts it to integer paise and milli-units.
 * @returns {{ok:boolean, errors:string[], value?:object, fieldConfidence?:object}}
 */
export function validateExtraction(raw) {
  const o = normaliseModelOutput(raw);
  const errors = [];
  if (!o || typeof o !== 'object') return { ok: false, errors: ['output is not an object'] };
  if (!CLASSES.includes(o.classification)) errors.push('classification');
  const h = o.header || {};
  if (typeof h.voucherNo !== 'string' || !h.voucherNo.trim() || h.voucherNo.length > 40) errors.push('header.voucherNo');
  if (!DATE.test(h.date || '')) errors.push('header.date');
  if (typeof h.partyName !== 'string' || !h.partyName.trim()) errors.push('header.partyName');
  const gstin = String(h.gstin ?? '').toUpperCase();
  if (gstin !== '' && !isValidGstin(gstin)) errors.push('header.gstin');
  if (!/^\d{2}(-.*)?$/.test(h.placeOfSupply || '')) errors.push('header.placeOfSupply');
  if (!Array.isArray(o.lines) || o.lines.length < 1 || o.lines.length > 200) errors.push('lines (1 to 200)');

  const lines = [];
  (Array.isArray(o.lines) ? o.lines : []).forEach((l, i) => {
    const e = m => errors.push(`lines[${i}].${m}`);
    try {
      if (typeof l.description !== 'string' || !l.description.trim()) e('description');
      if (!/^\d{4,8}$/.test(l.hsnSac || '')) e('hsnSac');
      if (typeof l.qty !== 'number' || !(l.qty > 0)) e('qty');
      if (typeof l.uom !== 'string' || !l.uom) e('uom');
      for (const k of ['cgstRate', 'sgstRate', 'igstRate']) {
        if (typeof l[k] !== 'number' || l[k] < 0 || l[k] > 0.5) e(k);
      }
      if (typeof l.confidence !== 'number' || l.confidence < 0 || l.confidence > 1) e('confidence');
      lines.push({
        description: l.description, hsnSac: l.hsnSac, uom: l.uom,
        qtyMilli: Math.round(l.qty * 1000),
        ratePaise: rupeesToPaise(l.rate),
        discountPaise: rupeesToPaise(l.discount || '0'),
        taxableValuePaise: rupeesToPaise(l.taxableValue),
        cgstRate: l.cgstRate, sgstRate: l.sgstRate, igstRate: l.igstRate,
        cgstPaise: rupeesToPaise(l.cgst || '0'),
        sgstPaise: rupeesToPaise(l.sgst || '0'),
        igstPaise: rupeesToPaise(l.igst || '0'),
        lineTotalPaise: rupeesToPaise(l.lineTotal),
        confidence: l.confidence,
      });
    } catch (err) {
      e(`amount (${err.message})`);
    }
  });

  let totals = null;
  try {
    const t = o.totals || {};
    totals = {
      subtotalPaise: rupeesToPaise(t.subtotal),
      totalTaxPaise: rupeesToPaise(t.totalTax),
      roundOffPaise: rupeesToPaise(t.roundOff || '0'),
      grandTotalPaise: rupeesToPaise(t.grandTotal),
    };
  } catch (err) {
    errors.push(`totals (${err.message})`);
  }

  const fc = o.fieldConfidence && typeof o.fieldConfidence === 'object' ? o.fieldConfidence : null;
  if (!fc || Object.values(fc).some(c => typeof c !== 'number' || c < 0 || c > 1)) errors.push('fieldConfidence');

  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    errors: [],
    fieldConfidence: fc,
    value: {
      classification: o.classification,
      header: { ...h, gstin, buyerGstin: String(h.buyerGstin ?? '').toUpperCase(), placeOfSupplyCode: h.placeOfSupply.slice(0, 2) },
      lines,
      totals,
      payment: o.payment || {},
    },
  };
}

export const OCR_MAX_BYTES = 3 * 1024 * 1024;

/**
 * Sends the page to the vision model in one call, using the standard messages format with the image
 * as a data URI. No fallbacks: a failure is reported exactly as the model returns it.
 */
export async function runVision(ai, bytes, mimeType) {
  if (!ai || typeof ai.run !== 'function') throw new Error('AI binding "AI" is not connected in wrangler.toml');
  const instruction = `${EXTRACT_PROMPT}\n\nImage type: ${mimeType}.\nReturn only the JSON object, no other text.`;
  const dataUri = `data:${mimeType};base64,${bytesToBase64(bytes)}`;
  const out = await ai.run(VISION_MODEL, {
    messages: [{
      role: 'user',
      content: [
        { type: 'text', text: instruction },
        { type: 'image_url', image_url: { url: dataUri } },
      ],
    }],
    temperature: 0.1,
    max_tokens: 4096,
  });
  const text = replyText(out);
  if (!text.trim()) throw new Error('the model returned no text');
  return text;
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

/**
 * Image input: option 1 of the model's `image` field, an array of integers 0 to 255, one per byte.
 * Option 1 is marked deprecated in the model's schema (which prefers image inside messages), but it
 * is documented and works now. Switch when the messages format is confirmed.
 * Large arrays are heavy, so the Worker caps OCR input (OCR_MAX_BYTES) and the browser resizes photos.
 */
export function imageInput(bytes) {
  return Array.from(new Uint8Array(bytes));
}

/**
 * Finds the JSON object in the model's text. Reasoning text may contain braces before the answer,
 * so each opening brace is tried, from the first, until one gives a valid JSON object.
 * The validator checks its contents afterwards.
 */
export function parseModelJson(text) {
  const str = String(text ?? '');
  const end = str.lastIndexOf('}');
  if (end === -1) throw new Error('no JSON object in model reply');
  for (let start = 0; start < end; start++) {
    if (str[start] !== '{') continue;
    try {
      return JSON.parse(str.slice(start, end + 1));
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
