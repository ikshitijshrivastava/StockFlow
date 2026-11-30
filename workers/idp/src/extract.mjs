// OCR extraction: the model prompt, the strict JSON contract, validation and the model call.
// Model: Cloudflare Workers AI (free daily allowance). PDFs are rendered to PNG in the browser first.
import { rupeesToPaise, isValidGstin, GST_RATES } from './validation.mjs';

// Set to the vision model you choose from the Workers AI catalogue. Check its input format before deploying.
export const VISION_MODEL = '@cf/meta/llama-3.2-11b-vision-instruct';

export const CLASSES = ['purchase_order', 'sales_order', 'tax_invoice', 'delivery_challan', 'payment_voucher', 'receipt_voucher', 'unknown'];

export const EXTRACT_PROMPT = [
  'You read one Indian business voucher image and return ONLY a JSON object matching the schema.',
  'Money: plain numbers as strings with two decimals, no currency symbol, no thousands separators (e.g. "24500.00").',
  'Dates: YYYY-MM-DD. GSTIN: 15 characters, or "" if absent. placeOfSupply: two-digit state code and name, e.g. "27-Maharashtra".',
  'Use gstRate as a fraction (0.18 for 18%). If a value is not visible, use "" or 0 and give it confidence 0.',
  'Give every field a confidence from 0 to 1. Do not guess values that are not on the page.',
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
        placeOfSupply: { type: 'string' },
      },
    },
    lines: {
      type: 'array', minItems: 1, maxItems: 200,
      items: {
        type: 'object',
        required: ['description', 'hsnSac', 'qty', 'uom', 'rate', 'taxableValue', 'gstRate', 'lineTotal', 'confidence'],
        properties: {
          description: { type: 'string' }, hsnSac: { type: 'string' }, qty: { type: 'number' }, uom: { type: 'string' },
          rate: { type: 'string' }, discount: { type: 'string' }, taxableValue: { type: 'string' }, gstRate: { type: 'number' },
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
 * Validates the model output and converts it to integer paise and milli-units.
 * @returns {{ok:boolean, errors:string[], value?:object, fieldConfidence?:object}}
 */
export function validateExtraction(o) {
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
      if (!GST_RATES.includes(l.gstRate)) e('gstRate');
      if (typeof l.confidence !== 'number' || l.confidence < 0 || l.confidence > 1) e('confidence');
      lines.push({
        description: l.description, hsnSac: l.hsnSac, uom: l.uom,
        qtyMilli: Math.round(l.qty * 1000),
        ratePaise: rupeesToPaise(l.rate),
        discountPaise: rupeesToPaise(l.discount || '0'),
        taxableValuePaise: rupeesToPaise(l.taxableValue),
        gstRate: l.gstRate,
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
      header: { ...h, gstin, placeOfSupplyCode: h.placeOfSupply.slice(0, 2) },
      lines,
      totals,
      payment: o.payment || {},
    },
  };
}

/**
 * Sends the image to the vision model. Input fields follow the model's published schema:
 * prompt (required text), max_tokens, temperature. The reply is text in `response`.
 */
export const OCR_MAX_BYTES = 3 * 1024 * 1024;

export async function runVision(ai, bytes, mimeType) {
  if (!ai || typeof ai.run !== 'function') throw new Error('AI binding not configured');
  const out = await ai.run(VISION_MODEL, {
    prompt: `${EXTRACT_PROMPT}\n\nImage type: ${mimeType}.\nReturn only the JSON object, no other text.`,
    image: imageInput(bytes),
    max_tokens: 4000,
    temperature: 0,
  });
  const r = out && typeof out.response === 'string' ? out.response : '';
  if (!r) throw new Error('model returned no text');
  return r;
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
 * Finds the JSON object inside the model's text, even if it added words or code fences around it.
 * Throws if no object can be read. The validator checks its contents afterwards.
 */
export function parseModelJson(text) {
  const str = String(text ?? '');
  const start = str.indexOf('{');
  const end = str.lastIndexOf('}');
  if (start === -1 || end <= start) throw new Error('no JSON object in model reply');
  return JSON.parse(str.slice(start, end + 1));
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
