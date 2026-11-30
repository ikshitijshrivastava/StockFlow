// Global search engine: typo-tolerant, prefix-aware, with filters.
// Runs in the browser (against the local index) and in the Worker (against D1 history).
import { normalise, levenshtein } from './fuzzy.mjs';

/** Category tabs and the document types they include. */
export const TABS = {
  all: null,
  items: ['item'],
  parties: ['party'],
  invoices: ['invoice'],
  orders: ['po', 'so'],
  challans: ['challan'],
  payments: ['payment'],
};

/**
 * Parses "gst:27AAPF inv:INV-12 amt:>5000 ganesh traders".
 * amt values are in rupees in the query and converted to paise.
 * @returns {{terms:string[], filters:{inv:string[], gst:string[], cat:string[], amtMin?:number, amtMax?:number, from?:string, to?:string}}}
 */
export function parseQuery(q) {
  const filters = { inv: [], gst: [], cat: [] };
  const terms = [];
  for (const raw of String(q ?? '').trim().split(/\s+/).filter(Boolean)) {
    const m = /^(inv|gst|cat|amt|from|to):(.*)$/i.exec(raw);
    if (!m) { const t = normalise(raw); if (t) terms.push(t); continue; }
    const key = m[1].toLowerCase(), val = m[2];
    if (key === 'inv' || key === 'gst') { const v = normalise(val); if (v) filters[key].push(v); }
    else if (key === 'cat') { const v = normalise(val); if (v) filters.cat.push(v); }
    else if (key === 'from' || key === 'to') { if (/^\d{4}-\d{2}-\d{2}$/.test(val)) filters[key] = val; }
    else if (key === 'amt') parseAmount(val, filters);
  }
  return { terms, filters };
}

function parseAmount(val, filters) {
  const toPaise = r => Math.round(Number(r) * 100);
  let m;
  if ((m = /^>=?(\d+(\.\d+)?)$/.exec(val))) filters.amtMin = toPaise(m[1]);
  else if ((m = /^<=?(\d+(\.\d+)?)$/.exec(val))) filters.amtMax = toPaise(m[1]);
  else if ((m = /^(\d+(\.\d+)?)-(\d+(\.\d+)?)$/.exec(val))) { filters.amtMin = toPaise(m[1]); filters.amtMax = toPaise(m[3]); }
  else if ((m = /^(\d+(\.\d+)?)$/.exec(val))) { filters.amtMin = toPaise(m[1]); filters.amtMax = toPaise(m[1]); }
}

/** How well one query term matches one document token: 1 exact, 0.9 prefix, 0.7 typo, 0 none. */
function tokenScore(term, token) {
  if (term === token) return 1;
  if (term.length >= 2 && token.startsWith(term)) return 0.9;
  if (term.length >= 4) {
    const maxEdits = term.length >= 8 ? 2 : 1;
    if (Math.abs(term.length - token.length) <= maxEdits && levenshtein(term, token) <= maxEdits) return 0.7;
  }
  return 0;
}

function termScore(term, tokens) {
  let best = 0;
  for (const tk of tokens) {
    const s = tokenScore(term, tk);
    if (s > best) best = s;
    if (best === 1) break;
  }
  return best;
}

function passesFilters(doc, f) {
  if (f.inv.length && !f.inv.every(v => doc.tokens.some(t => t.startsWith(v)))) return false;
  if (f.gst.length && !f.gst.every(v => doc.tokens.some(t => t === v || (v.length >= 4 && t.startsWith(v))))) return false;
  if (f.amtMin !== undefined && (doc.amount === undefined || doc.amount < f.amtMin)) return false;
  if (f.amtMax !== undefined && (doc.amount === undefined || doc.amount > f.amtMax)) return false;
  if (f.from && (!doc.date || doc.date < f.from)) return false;
  if (f.to && (!doc.date || doc.date > f.to)) return false;
  return true;
}

/**
 * Searches a list of search documents.
 * @param {Array<{id:string,type:string,title:string,subtitle?:string,tokens:string[],amount?:number,date?:string,status?:string}>} docs
 * @param {string} query
 * @param {{tab?:string, limit?:number}} [opts]
 */
export function search(docs, query, { tab = 'all', limit = 50 } = {}) {
  const { terms, filters } = parseQuery(query);
  const types = TABS[tab] ?? null;
  const catTypes = filters.cat.flatMap(c => TABS[c] ?? []);
  const allowed = [types, catTypes.length ? catTypes : null].filter(Boolean);
  const results = [];
  for (const doc of docs) {
    if (allowed.some(list => !list.includes(doc.type))) continue;
    if (!passesFilters(doc, filters)) continue;
    let total = 0, ok = true;
    for (const t of terms) {
      const s = termScore(t, doc.tokens);
      if (s === 0) { ok = false; break; }
      total += s;
    }
    if (!ok) continue;
    const score = terms.length ? total / terms.length : 0.5;
    results.push({ ...doc, score });
  }
  results.sort((a, b) => b.score - a.score || (b.date ?? '').localeCompare(a.date ?? ''));
  return results.slice(0, limit);
}

/**
 * Splits text into highlighted and plain pieces for the terms that match.
 * @returns {{text:string, hit:boolean}[]}
 */
export function highlight(text, terms) {
  const src = String(text ?? '');
  const lower = src.toLowerCase();
  const marks = [];
  for (const t of terms) {
    if (!t) continue;
    let from = 0, i;
    while ((i = lower.indexOf(t.toLowerCase(), from)) !== -1) {
      marks.push([i, i + t.length]);
      from = i + t.length;
    }
  }
  marks.sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const m of marks) {
    if (merged.length && m[0] <= merged[merged.length - 1][1]) merged[merged.length - 1][1] = Math.max(merged[merged.length - 1][1], m[1]);
    else merged.push([...m]);
  }
  const out = [];
  let pos = 0;
  for (const [a, b] of merged) {
    if (a > pos) out.push({ text: src.slice(pos, a), hit: false });
    out.push({ text: src.slice(a, b), hit: true });
    pos = b;
  }
  if (pos < src.length) out.push({ text: src.slice(pos), hit: false });
  return out;
}

/** Builds one search document from a record. Tokens include every field a user might type. */
export function toSearchDoc({ id, type, title, subtitle = '', extra = [], amount, date, status }) {
  const tokens = [...new Set(normalise([title, subtitle, ...extra].join(' ')).split(' ').filter(Boolean))];
  return { id, type, title, subtitle, tokens, amount, date, status };
}
