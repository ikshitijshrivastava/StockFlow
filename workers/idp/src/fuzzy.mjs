// Fuzzy matching for party names, SKU descriptions and search terms.
// Pure JavaScript (ES modules), so the same file runs in the Cloudflare Worker and in the browser.

/** Lower case, accents removed, punctuation turned into single spaces. */
export function normalise(s) {
  return String(s ?? '')
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

/** Edit distance between two strings (insert, delete, substitute each cost 1). */
export function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

/** 1 for identical strings, 0 for completely different ones. */
export function similarity(a, b) {
  const m = Math.max(a.length, b.length);
  return m === 0 ? 1 : 1 - levenshtein(a, b) / m;
}

/** Jaro-Winkler similarity, 0 to 1. Rewards a shared prefix, so good for names. */
export function jaroWinkler(s1, s2) {
  if (s1 === s2) return 1;
  const l1 = s1.length, l2 = s2.length;
  if (!l1 || !l2) return 0;
  const range = Math.max(0, Math.floor(Math.max(l1, l2) / 2) - 1);
  const m1 = new Array(l1).fill(false), m2 = new Array(l2).fill(false);
  let matches = 0;
  for (let i = 0; i < l1; i++) {
    const lo = Math.max(0, i - range), hi = Math.min(i + range + 1, l2);
    for (let j = lo; j < hi; j++) {
      if (m2[j] || s1[i] !== s2[j]) continue;
      m1[i] = m2[j] = true;
      matches++;
      break;
    }
  }
  if (!matches) return 0;
  let transpositions = 0, k = 0;
  for (let i = 0; i < l1; i++) {
    if (!m1[i]) continue;
    while (!m2[k]) k++;
    if (s1[i] !== s2[k]) transpositions++;
    k++;
  }
  const t = transpositions / 2;
  const jaro = (matches / l1 + matches / l2 + (matches - t) / matches) / 3;
  let prefix = 0;
  while (prefix < 4 && prefix < Math.min(l1, l2) && s1[prefix] === s2[prefix]) prefix++;
  return jaro + prefix * 0.1 * (1 - jaro);
}

/**
 * Token-set ratio: compares the shared words and the leftover words, so
 * "Ganesh Traders Pune" and "Ganesh Traders" score 1.0.
 */
export function tokenSetRatio(a, b) {
  const A = new Set(normalise(a).split(' ').filter(Boolean));
  const B = new Set(normalise(b).split(' ').filter(Boolean));
  if (!A.size || !B.size) return 0;
  const sect = [...A].filter(t => B.has(t)).sort().join(' ');
  const dA = [...A].filter(t => !B.has(t)).sort().join(' ');
  const dB = [...B].filter(t => !A.has(t)).sort().join(' ');
  const ta = [sect, dA].filter(Boolean).join(' ');
  const tb = [sect, dB].filter(Boolean).join(' ');
  return Math.max(similarity(sect, ta), similarity(sect, tb), similarity(ta, tb));
}

/** Combined text score used everywhere: 60% token-set, 40% Jaro-Winkler. */
export function textScore(a, b) {
  const na = normalise(a), nb = normalise(b);
  if (!na || !nb) return 0;
  return 0.6 * tokenSetRatio(na, nb) + 0.4 * jaroWinkler(na, nb);
}

/** Valid Indian GSTIN format and check digit (see validation.mjs). */
export function looksLikeGstin(g) {
  return /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(String(g ?? '').toUpperCase());
}

/**
 * Ranks SKUs for one vendor line.
 * 1. An alias confirmed before for this vendor matches at 100%.
 * 2. Otherwise the best text score against the SKU name or code.
 * Returns the top `limit` candidates, best first, with a percentage.
 * @param {string} description vendor's item text
 * @param {{id:string, code?:string, name:string}[]} skus internal items
 * @param {Object<string,string>} [aliases] normalised alias text -> skuId, for this vendor only
 */
export function rankSkus(description, skus, aliases = {}, limit = 3) {
  const key = normalise(description);
  if (aliases[key]) {
    const hit = skus.find(s => s.id === aliases[key]);
    if (hit) return [{ skuId: hit.id, code: hit.code ?? '', name: hit.name, score: 1, pct: 100, method: 'alias' }];
  }
  const scored = skus.map(s => {
    const score = Math.max(textScore(description, s.name), s.code ? textScore(description, s.code) : 0);
    return { skuId: s.id, code: s.code ?? '', name: s.name, score, pct: Math.round(score * 100), method: 'fuzzy' };
  });
  return scored.sort((a, b) => b.score - a.score).slice(0, limit);
}

/**
 * Matches a party. A valid GSTIN that equals a master's GSTIN wins outright (score 1).
 * Otherwise the best name score is used, and auto-matching needs at least 0.90.
 */
export function matchParty(extracted, masters) {
  const g = String(extracted.gstin ?? '').toUpperCase();
  if (looksLikeGstin(g)) {
    const byGstin = masters.find(m => String(m.gstin ?? '').toUpperCase() === g);
    if (byGstin) return { id: byGstin.id, name: byGstin.name, score: 1, pct: 100, method: 'gstin', autoMatched: true };
  }
  let best = null;
  for (const m of masters) {
    const score = textScore(extracted.name ?? '', m.name ?? '');
    if (!best || score > best.score) best = { id: m.id, name: m.name, score };
  }
  if (!best) return { id: null, name: null, score: 0, pct: 0, method: 'none', autoMatched: false };
  return { ...best, pct: Math.round(best.score * 100), method: 'name', autoMatched: best.score >= 0.9 };
}
