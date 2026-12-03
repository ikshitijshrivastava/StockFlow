// IDP + search tests. Run: node workers/idp/test/idp.test.mjs
import assert from 'node:assert/strict';
import { parseQuery, search, highlight, toSearchDoc } from '../src/search.mjs';
import { rankSkus, matchParty, tokenSetRatio, textScore } from '../src/fuzzy.mjs';
import { validateExtraction, mergeRawPages } from '../src/extract.mjs';
import { checkLines, checkTotals, isValidGstin } from '../src/validation.mjs';
import { verifyFirebaseIdToken } from '../src/auth.mjs';
import { handle } from '../src/worker.mjs';
import { planApproval, diffObjects } from '../src/approve.mjs';

let pass = 0;
const t = async (name, fn) => { await fn(); pass++; console.log('ok  ' + name); };
const PROJECT = 'stockflow-d27fe';
const NOW = Date.UTC(2026, 4, 10, 12, 0, 0);

// ---------- sample data ----------
const GSTIN = '27AAPFU0939F1ZV';          // valid check digit (Maharashtra)
const GSTIN_OTHER_STATE = '29AAPFU0939F1ZV'; // not used for validity, only for place of supply
const validExtraction = () => ({
  classification: 'tax_invoice',
  header: { voucherNo: 'INV/26/001', date: '2026-05-10', partyName: 'Ganesh Traders', gstin: GSTIN, placeOfSupply: '27-Maharashtra', referenceNo: 'PO-12' },
  lines: [{ description: 'Solar Panel 540W Mono', hsnSac: '85414300', qty: 2.5, uom: 'Nos', rate: '100.00', discount: '5.00',
    taxableValue: '245.00', cgstRate: 0.09, sgstRate: 0.09, igstRate: 0, cgst: '22.05', sgst: '22.05', igst: '0', lineTotal: '289.10', confidence: 0.95 }],
  totals: { subtotal: '245.00', totalTax: '44.10', roundOff: '0.00', grandTotal: '289.10' },
  payment: { mode: '', utr: '' },
  fieldConfidence: { voucherNo: 0.97, partyName: 0.92, gstin: 0.99, lines: 0.9 },
});

// ---------- search ----------
const docs = [
  toSearchDoc({ id: 'i1', type: 'item', title: 'Solar Panel 540W Mono', subtitle: 'ITM001', extra: ['85414300'] }),
  toSearchDoc({ id: 'p1', type: 'party', title: 'Ganesh Traders', subtitle: 'Pune', extra: [GSTIN], date: '2026-01-02' }),
  toSearchDoc({ id: 'b1', type: 'invoice', title: 'INV-2026-0042', subtitle: 'Ganesh Traders', extra: [GSTIN], amount: 2891000, date: '2026-05-10', status: 'paid' }),
  toSearchDoc({ id: 'b2', type: 'invoice', title: 'INV-2026-0043', subtitle: 'Sharma Steel', amount: 150000, date: '2026-05-11' }),
  toSearchDoc({ id: 'c1', type: 'challan', title: 'DC-0007', subtitle: 'Ganesh Traders' }),
];

await t('typo in a party name still finds it (edit distance)', () => {
  const r = search(docs, 'ganesh tradrs');
  assert.ok(r.some(d => d.id === 'p1'), 'expected Ganesh Traders');
});
await t('prefix typing finds items as you type', () => {
  assert.ok(search(docs, 'sol').some(d => d.id === 'i1'));
});
await t('an unrelated word finds nothing', () => {
  assert.equal(search(docs, 'zzzqqq').length, 0);
});
await t('gst: filter returns only documents carrying that GSTIN', () => {
  const r = search(docs, 'gst:27AAPFU0939F1ZV');
  assert.deepEqual(r.map(d => d.id).sort(), ['b1', 'p1']);
});
await t('amt:>5000 converts rupees to paise and filters', () => {
  // b1 is Rs 28,910 (above 5000); b2 is Rs 1,500 (below), so only b1 matches
  assert.deepEqual(search(docs, 'amt:>5000').map(d => d.id), ['b1']);
});
await t('amt:range keeps only the matching band', () => {
  assert.deepEqual(search(docs, 'amt:20000-30000').map(d => d.id), ['b1']);
});
await t('from: and to: date filters', () => {
  assert.deepEqual(search(docs, 'from:2026-05-11').map(d => d.id), ['b2']);
});
await t('category tab limits results to that type', () => {
  assert.ok(search(docs, 'ganesh', { tab: 'invoices' }).every(d => d.type === 'invoice'));
  assert.ok(search(docs, 'ganesh', { tab: 'challans' }).every(d => d.type === 'challan'));
});
await t('parseQuery keeps free words and reads prefixes', () => {
  const p = parseQuery('inv:0042 ganesh amt:>100');
  assert.deepEqual(p.terms, ['ganesh']);
  assert.deepEqual(p.filters.inv, ['0042']);
  assert.equal(p.filters.amtMin, 10000);
});
await t('highlight marks matched text and keeps the rest', () => {
  const parts = highlight('Ganesh Traders, Pune', ['trader']);
  assert.deepEqual(parts.map(p => p.hit), [false, true, false]);
  assert.equal(parts.map(p => p.text).join(''), 'Ganesh Traders, Pune');
});

// ---------- fuzzy matching ----------
const skus = [
  { id: 'S1', code: 'ITM001', name: 'Solar Panel 540W Mono' },
  { id: 'S2', code: 'ITM002', name: 'Solar Panel 540W Bifacial' },
  { id: 'S3', code: 'ITM003', name: 'Inverter 5kW Hybrid' },
  { id: 'S4', code: 'ITM004', name: 'Mounting Structure Aluminium' },
];
await t('SKU ranking returns the top 3 with percentages, best first', () => {
  const r = rankSkus('Solar panel 540 W mono', skus);
  assert.equal(r.length, 3);
  assert.equal(r[0].skuId, 'S1');
  assert.ok(r[0].pct >= r[1].pct && r[1].pct >= r[2].pct);
  assert.ok(r.every(c => typeof c.pct === 'number'));
});
await t('a confirmed vendor alias matches at 100 percent', () => {
  const r = rankSkus('Inverter 5KW HYBRID (Dealer code)', skus, { 'inverter 5kw hybrid dealer code': 'S3' });
  assert.equal(r[0].skuId, 'S3');
  assert.equal(r[0].pct, 100);
  assert.equal(r[0].method, 'alias');
});
await t('a party matches by GSTIN exactly, even when the name differs', () => {
  const m = matchParty({ name: 'G. Traders Pvt', gstin: GSTIN }, [{ id: 'P1', name: 'Ganesh Traders', gstin: GSTIN }]);
  assert.equal(m.id, 'P1');
  assert.equal(m.method, 'gstin');
  assert.equal(m.autoMatched, true);
});
await t('party name matching needs 90 percent to auto-match', () => {
  const m = matchParty({ name: 'Sharma Steel Works', gstin: '' }, [{ id: 'P2', name: 'Ganesh Traders' }]);
  assert.equal(m.autoMatched, false);
  assert.ok(tokenSetRatio('Ganesh Traders Pune', 'Ganesh Traders') === 1);
  assert.ok(textScore('Ganesh Traders', 'Ganesh Trders') > 0.85);
});

// ---------- model output validation ----------
await t('a well-formed extraction validates and converts to paise', () => {
  const v = validateExtraction(validExtraction());
  assert.equal(v.ok, true, JSON.stringify(v.errors));
  assert.equal(v.value.lines[0].taxableValuePaise, 24500);
  assert.equal(v.value.lines[0].qtyMilli, 2500);
  assert.equal(v.value.header.placeOfSupplyCode, '27');
  assert.equal(v.value.totals.grandTotalPaise, 28910);
});
await t('a bad date and an invalid GSTIN are listed as missing, not invented', () => {
  const bad = validExtraction();
  bad.header.date = 'tenth of may';
  bad.header.gstin = '27AAPFU0939F1ZX';
  const v = validateExtraction(bad);
  assert.equal(v.ok, true, JSON.stringify(v.errors));
  assert.ok(v.missing.includes('header.date'));
  assert.ok(v.missing.includes('header.gstin'));
  assert.equal(v.value.header.date, '');
  assert.equal(v.value.header.gstin, '');
});
await t('an unknown classification is listed as missing; an out-of-range confidence is corrected', () => {
  const bad = validExtraction();
  bad.classification = 'receipt_note';
  bad.lines[0].confidence = 1.4;
  const v = validateExtraction(bad);
  assert.ok(v.missing.includes('classification'));
  assert.ok(!v.errors.includes('lines[0].confidence'));
});
// ---------- token verification (a real RSA key, signed here) ----------
const keyPair = await crypto.subtle.generateKey(
  { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
const pubJwk = { ...(await crypto.subtle.exportKey('jwk', keyPair.publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
const b64u = bytes => Buffer.from(bytes).toString('base64url');
async function signToken(claims, { kid = 'k1', key = keyPair.privateKey } = {}) {
  const header = b64u(new TextEncoder().encode(JSON.stringify({ alg: 'RS256', kid, typ: 'JWT' })));
  const payload = b64u(new TextEncoder().encode(JSON.stringify(claims)));
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(`${header}.${payload}`));
  return `${header}.${payload}.${b64u(new Uint8Array(sig))}`;
}
const goodClaims = (over = {}) => ({ iss: `https://securetoken.google.com/${PROJECT}`, aud: PROJECT, sub: 'user-A',
  iat: Math.floor(NOW / 1000) - 10, exp: Math.floor(NOW / 1000) + 3000, email: 'a@x.com', ...over });
const getJwks = async () => ({ keys: [pubJwk] });

await t('a correctly signed, unexpired token verifies and returns the user', async () => {
  const who = await verifyFirebaseIdToken(await signToken(goodClaims()), { projectId: PROJECT, getJwks, now: NOW });
  assert.equal(who.uid, 'user-A');
});
await t('a token signed by someone else is rejected', async () => {
  const other = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const forged = await signToken(goodClaims(), { key: other.privateKey });
  await assert.rejects(verifyFirebaseIdToken(forged, { projectId: PROJECT, getJwks, now: NOW }), /bad signature/);
});
await t('a token for another project, or an expired one, is rejected', async () => {
  await assert.rejects(verifyFirebaseIdToken(await signToken(goodClaims({ aud: 'other-project' })), { projectId: PROJECT, getJwks, now: NOW }), /wrong audience/);
  await assert.rejects(verifyFirebaseIdToken(await signToken(goodClaims({ exp: Math.floor(NOW / 1000) - 5 })), { projectId: PROJECT, getJwks, now: NOW }), /expired/);
});

// ---------- the Worker: access rules with mocked services ----------
function fakeFirestore(members) {
  return async (url, init) => {
    const m = /orgs\/([^/]+)\/users\/([^?]+)$/.exec(url);
    if (!m || !init.headers.authorization.startsWith('Bearer ')) return new Response('{}', { status: 403 });
    const rec = members[`${m[1]}/${decodeURIComponent(m[2])}`];
    if (!rec) return new Response('{}', { status: 404 });
    return new Response(JSON.stringify({ fields: { role: { stringValue: rec.role }, active: { booleanValue: rec.active } } }), { status: 200 });
  };
}
const MEMBERS = {
  'ORG1/user-A': { role: 'billdesk', active: true },
  'ORG1/user-K': { role: 'keeper', active: true },
  'ORG1/user-OFF': { role: 'manager', active: false },
  'ORG2/user-A': undefined,
};
const r2 = { 'orgs/ORG1/docs/inv1.png': new Uint8Array([137, 80, 78, 71]) };
function makeEnv(modelReply, { aiFails = false } = {}) {
  return {
    PROJECT_ID: PROJECT,
    AI: { run: async () => { if (aiFails) throw new Error('down'); return { response: modelReply }; } },
    DOCS: { get: async key => (r2[key] ? { arrayBuffer: async () => r2[key].buffer } : null) },
  };
}
async function call(body, { token, modelReply, members = MEMBERS, aiFails, rawAuth } = {}) {
  const tok = token ?? await signToken(goodClaims());
  const headers = { 'content-type': 'application/json' };
  if (rawAuth !== undefined) headers.authorization = rawAuth; else headers.authorization = `Bearer ${tok}`;
  const req = new Request('https://idp.example/v1/extract', { method: 'POST', headers, body: JSON.stringify(body) });
  const res = await handle(req, makeEnv(modelReply ?? JSON.stringify(validExtraction()), { aiFails }),
    { fetchFn: fakeFirestore(members), getJwks, now: () => NOW });
  return { status: res.status, body: await res.json() };
}
const GOOD_BODY = { oid: 'ORG1', r2Key: 'orgs/ORG1/docs/inv1.png', mimeType: 'image/png', sizeBytes: 4 };

await t('no sign-in: 401', async () => {
  const r = await call(GOOD_BODY, { rawAuth: '' });
  assert.equal(r.status, 401);
});
await t('a forged session: 401', async () => {
  const r = await call(GOOD_BODY, { token: 'a.b.c' });
  assert.equal(r.status, 401);
});
await t('a file from another organisation is refused before any OCR runs', async () => {
  const r = await call({ ...GOOD_BODY, r2Key: 'orgs/ORG2/docs/inv1.png' });
  assert.equal(r.status, 403);
});
await t('a non-member (or a deactivated member) gets 403', async () => {
  assert.equal((await call({ ...GOOD_BODY, oid: 'ORG2' })).status, 403);
  const off = await signToken(goodClaims({ sub: 'user-OFF' }));
  assert.equal((await call(GOOD_BODY, { token: off })).status, 403);
});
await t('a keeper cannot process vouchers (role check)', async () => {
  const k = await signToken(goodClaims({ sub: 'user-K' }));
  assert.equal((await call(GOOD_BODY, { token: k })).status, 403);
});
await t('a billdesk member gets a proposal for review, with no writes', async () => {
  const r = await call(GOOD_BODY);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.status, 'needs_review');
  assert.equal(r.body.classification, 'tax_invoice');
  assert.deepEqual(r.body.discrepancies, []);
  assert.ok(Array.isArray(r.body.matches.lines[0].candidates));
});
await t('a wrong line total in the model output shows up as a discrepancy', async () => {
  const bad = validExtraction();
  bad.lines[0].lineTotal = '300.00';
  bad.totals.grandTotal = '300.00';
  const r = await call(GOOD_BODY, { modelReply: JSON.stringify(bad) });
  assert.equal(r.status, 200);
  assert.ok(r.body.discrepancies.some(d => d.code === 'LINE_TOTAL_MISMATCH'));
});
await t('unreadable OCR output is reported as failed, not stored', async () => {
  const r = await call(GOOD_BODY, { modelReply: 'not json at all' });
  assert.equal(r.status, 422);
  assert.equal(r.body.status, 'failed');
});
await t('an AI outage returns 503 with a clear message', async () => {
  const r = await call(GOOD_BODY, { aiFails: true });
  assert.equal(r.status, 503);
});

// ---------- approval planner ----------
const stagingOk = { id: 'V1', type: 'invoice', status: 'needs_review', keyHash: 'kh1', businessKey: 'GST|INV|2026-27' };
// A final draft in paise that passes every math check.
const goodDraft = () => ({
  header: { voucherNo: 'INV/26/001', gstin: GSTIN, placeOfSupply: '27-Maharashtra' },
  lines: [{ description: 'Solar Panel', qtyMilli: 2500, taxableValuePaise: 24500, cgstRate: 0.09, sgstRate: 0.09, igstRate: 0, cgstPaise: 2205, sgstPaise: 2205, igstPaise: 0, lineTotalPaise: 28910 }],
  totals: { subtotalPaise: 24500, totalTaxPaise: 4410, roundOffPaise: 0, grandTotalPaise: 28910 },
});
const baseApproval = (over = {}) => ({
  orgId: 'ORG1', actor: { uid: 'mgr1', role: 'manager' }, staging: stagingOk, overrides: {}, lowConfidence: [], confirmed: [],
  lines: [{ skuId: 'S1', warehouseId: 'W1', qtyMilli: 2500 }], existingKeyStagingId: null,
  rawExtracted: { ...goodDraft(), a: 1 }, finalApproved: { ...goodDraft(), a: 2 },
  nowIso: '2026-05-10T12:00:00Z', autoId: 'AUTO1', ...over,
});
await t('a keeper cannot approve (billdesk is not an approver either)', () => {
  assert.equal(planApproval(baseApproval({ actor: { uid: 'k', role: 'keeper' } })).ok, false);
  const bd = planApproval(baseApproval({ actor: { uid: 'b', role: 'billdesk' } }));
  assert.equal(bd.ok, false);
  assert.equal(bd.ops.length, 0);
});
await t('a duplicate business key blocks approval with nothing written', () => {
  const p = planApproval(baseApproval({ existingKeyStagingId: 'OLDER' }));
  assert.equal(p.ok, false);
  assert.ok(p.errors.some(e => e.startsWith('Duplicate')));
  assert.equal(p.ops.length, 0);
});
await t('math is recomputed from the final draft, so a wrong total cannot be approved', () => {
  const bad = goodDraft();
  bad.lines[0].lineTotalPaise = 30000;
  const p = planApproval(baseApproval({ finalApproved: bad }));
  assert.equal(p.ok, false);
  assert.ok(p.discrepancies.some(d => d.code === 'LINE_TOTAL_MISMATCH'));
});
await t('a math failure needs an admin override with a reason; a manager cannot override', () => {
  const bad = goodDraft();
  bad.lines[0].lineTotalPaise = 30000;
  bad.totals.grandTotalPaise = 30000;
  // both the line and the grand total are wrong, so both paths need a reason
  const reason = 'supplier rounding agreed';
  const both = { 'lines[0].lineTotalPaise': reason, 'totals.grandTotalPaise': reason };
  assert.equal(planApproval(baseApproval({ finalApproved: bad })).ok, false);
  assert.equal(planApproval(baseApproval({ finalApproved: bad, overrides: both })).ok, false, 'manager cannot override');
  const admin = baseApproval({ finalApproved: bad, overrides: both, actor: { uid: 'a1', role: 'admin' } });
  assert.equal(planApproval(admin).ok, true);
});
await t('low-confidence fields must be confirmed by the reviewer', () => {
  assert.equal(planApproval(baseApproval({ lowConfidence: ['header.partyName'] })).ok, false);
  assert.equal(planApproval(baseApproval({ lowConfidence: ['header.partyName'], confirmed: ['header.partyName'] })).ok, true);
});
await t('a valid approval plans one atomic set: key, status, stock, audit, search', () => {
  const p = planApproval(baseApproval());
  assert.equal(p.ok, true, p.errors.join('; '));
  const kinds = p.ops.map(o => o.path.split('/')[2]);
  for (const k of ['voucher_keys', 'staging_vouchers', 'stock', 'audit_logs', 'search_index']) assert.ok(kinds.includes(k), k);
  const audit = p.ops.find(o => o.path.includes('/audit_logs/'));
  assert.deepEqual(audit.data.diff, [{ path: 'a', from: 1, to: 2 }]);
});
await t('a purchase order link adds the voucher to that order', () => {
  const p = planApproval(baseApproval({ linkedPoId: 'PO9' }));
  const link = p.ops.find(o => o.path.endsWith('/purchases/PO9'));
  assert.deepEqual(link.data.linkedVoucherIds, { arrayUnion: 'V1' });
});
await t('diffObjects reports nested changes by path', () => {
  assert.deepEqual(diffObjects({ h: { n: 'a', q: 1 } }, { h: { n: 'b', q: 1 } }), [{ path: 'h.n', from: 'a', to: 'b' }]);
});

// ---------- CORS ----------
// ---------- upload ----------
async function callUpload({ body, oid = 'ORG1', mime = 'image/png', sha, token, members = MEMBERS, store = {} }) {
  const bytes = new TextEncoder().encode(body);
  const hash = sha ?? (await (await import('../src/validation.mjs')).sha256Hex(bytes.buffer));
  const tok = token ?? await signToken(goodClaims());
  const env = { PROJECT_ID: PROJECT, DOCS: {
    head: async k => (store[k] ? { key: k } : null),
    put: async (k, v) => { store[k] = v; },
    get: async () => null } };
  const req = new Request('https://idp.example/v1/upload', { method: 'POST',
    headers: { authorization: `Bearer ${tok}`, 'x-oid': oid, 'x-sha256': hash, 'content-type': mime }, body: bytes });
  const res = await handle(req, env, { fetchFn: fakeFirestore(members), getJwks, now: () => NOW });
  return { status: res.status, body: await res.json(), store };
}
await t('upload stores the file under the organisation path, named by its hash', async () => {
  const r = await callUpload({ body: 'invoice-bytes-1' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.ok(r.body.r2Key.startsWith('orgs/ORG1/docs/'));
  assert.equal(Object.keys(r.store).length, 1);
});
await t('a file whose content does not match its fingerprint is refused', async () => {
  const r = await callUpload({ body: 'invoice-bytes-2', sha: 'a'.repeat(64) });
  assert.equal(r.status, 400);
  assert.equal(Object.keys(r.store).length, 0);
});
await t('the same file uploaded twice is refused as a duplicate', async () => {
  const store = {};
  await callUpload({ body: 'same-file', store });
  const again = await callUpload({ body: 'same-file', store });
  assert.equal(again.status, 409);
  assert.equal(again.body.duplicate, true);
});
await t('a keeper cannot upload, and a non-member cannot upload', async () => {
  const k = await signToken(goodClaims({ sub: 'user-K' }));
  assert.equal((await callUpload({ body: 'x-keeper', token: k })).status, 403);
  assert.equal((await callUpload({ body: 'x-nonmember', oid: 'ORG2' })).status, 403);
});
await t('an unsupported file type is refused before anything is stored', async () => {
  const r = await callUpload({ body: 'x-pdf', mime: 'application/pdf' });
  assert.equal(r.status, 415);
});

// ---------- model reply parsing and request shape ----------
await t('JSON is found inside a reply that has words or a code fence around it', async () => {
  const { parseModelJson } = await import('../src/extract.mjs');
  const v = parseModelJson('Here is the result:\n```json\n{"a": 1}\n```\nDone.');
  assert.equal(v.a, 1);
  assert.throws(() => parseModelJson('no braces here'));
});
await t('the reader passes the real error reason to the app', async () => {
  const env = { PROJECT_ID: PROJECT, AI: { run: async () => { throw new Error('image too large for model'); } } };
  const res = await handle(new Request('https://idp.example/v1/extract', { method: 'POST',
    headers: { authorization: `Bearer ${await signToken(goodClaims())}`, 'content-type': 'application/json' },
    body: JSON.stringify({ oid: 'ORG1', mimeType: 'image/png', imageBase64: Buffer.from([137, 80, 78, 71]).toString('base64') }) }),
    env, { fetchFn: fakeFirestore(MEMBERS), getJwks, now: () => NOW });
  const out = await res.json();
  assert.equal(res.status, 503);
  assert.ok(out.detail.includes('image too large for model'), JSON.stringify(out));
});

await t('image input is an array of integers 0 to 255, one per byte', async () => {
  const { imageInput } = await import('../src/extract.mjs');
  const arr = imageInput(new Uint8Array([0, 128, 255]).buffer);
  assert.deepEqual(arr, [0, 128, 255]);
  assert.ok(arr.every(n => Number.isInteger(n) && n >= 0 && n <= 255));
});
await t('an image over the OCR size cap is refused before the model is called', async () => {
  const { OCR_MAX_BYTES } = await import('../src/extract.mjs');
  const big = new Uint8Array(OCR_MAX_BYTES + 10);
  let called = false;
  const store = {};
  const env = { PROJECT_ID: PROJECT,
    AI: { run: async () => { called = true; return { response: '{}' }; } },
    DOCS: { get: async () => ({ arrayBuffer: async () => big.buffer }) } };
  r2['orgs/ORG1/docs/big.png'] = big;
  const res = await handle(new Request('https://idp.example/v1/extract', { method: 'POST',
    headers: { authorization: `Bearer ${await signToken(goodClaims())}`, 'content-type': 'application/json' },
    body: JSON.stringify({ oid: 'ORG1', r2Key: 'orgs/ORG1/docs/big.png', mimeType: 'image/png', sizeBytes: 1000 }) }),
    env, { fetchFn: fakeFirestore(MEMBERS), getJwks, now: () => NOW });
  assert.equal(res.status, 413);
  assert.equal(called, false);
  delete r2['orgs/ORG1/docs/big.png'];
});

// ---------- no-storage (free) mode ----------
await t('direct mode: a photo sent in the request is read with no storage bucket', async () => {
  const env = { PROJECT_ID: PROJECT, AI: { run: async () => ({ response: JSON.stringify(validExtraction()) }) } };
  const tok = await signToken(goodClaims());
  const body = { oid: 'ORG1', mimeType: 'image/png', imageBase64: Buffer.from([137, 80, 78, 71]).toString('base64') };
  const res = await handle(new Request('https://idp.example/v1/extract', { method: 'POST',
    headers: { authorization: `Bearer ${tok}`, 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    env, { fetchFn: fakeFirestore(MEMBERS), getJwks, now: () => NOW });
  assert.equal(res.status, 200, JSON.stringify(await res.clone().json()));
  assert.equal((await res.json()).status, 'needs_review');
});
await t('direct mode: invalid base64 is refused', async () => {
  const env = { PROJECT_ID: PROJECT, AI: { run: async () => ({ response: '{}' }) } };
  const tok = await signToken(goodClaims());
  const res = await handle(new Request('https://idp.example/v1/extract', { method: 'POST',
    headers: { authorization: `Bearer ${tok}`, 'content-type': 'application/json' },
    body: JSON.stringify({ oid: 'ORG1', mimeType: 'image/png', imageBase64: '!!!not base64!!!' }) }),
    env, { fetchFn: fakeFirestore(MEMBERS), getJwks, now: () => NOW });
  assert.equal(res.status, 400);
});
await t('upload without a bucket verifies the fingerprint and stores nothing', async () => {
  const bytes = new TextEncoder().encode('no-storage-file');
  const hash = await (await import('../src/validation.mjs')).sha256Hex(bytes.buffer);
  const env = { PROJECT_ID: PROJECT };
  const res = await handle(new Request('https://idp.example/v1/upload', { method: 'POST',
    headers: { authorization: `Bearer ${await signToken(goodClaims())}`, 'x-oid': 'ORG1', 'x-sha256': hash, 'content-type': 'image/jpeg' }, body: bytes }),
    env, { fetchFn: fakeFirestore(MEMBERS), getJwks, now: () => NOW });
  assert.equal(res.status, 201);
  assert.equal((await res.json()).status, 'hash_only');
});

// ---------- allowed addresses from the database ----------
const originsDoc = list => ({ fields: { origins: { arrayValue: { values: list.map(stringValue => ({ stringValue })) } } } });
// ---------- three real invoices, entered as the reader should report them ----------
const OWN_GSTIN = '22BSTPM3817R1ZY';   // Shree Solar Synergy (the buyer on all three)
const invoiceA = { // C G SOLAR, 5017, one page
  classification: 'tax_invoice',
  header: { voucherNo: '5017', date: '2026-11-13', partyName: 'C G SOLAR (26X27)', gstin: '22AEOPJ4470R3ZV',
    placeOfSupply: '22-Chhattisgarh', buyerName: 'Shree Solar Synergy', buyerGstin: OWN_GSTIN },
  lines: [{ description: 'ZINC SPRAY', hsnSac: '34039900', qty: 5, uom: 'PCS', rate: '100.00', discount: '0.00',
    taxableValue: '500.00', cgstRate: 0.09, sgstRate: 0.09, igstRate: 0, cgst: '45.00', sgst: '45.00', igst: '0', lineTotal: '590.00', confidence: 0.96 }],
  totals: { subtotal: '500.00', totalTax: '90.00', roundOff: '0.00', grandTotal: '590.00' },
  payment: { mode: '', utr: '' },
  fieldConfidence: { voucherNo: 0.98, date: 0.97, partyName: 0.95, gstin: 0.99, buyerGstin: 0.98, lines: 0.94 },
};
const invoiceB = { // AJAY ENTERPRISES, AE/6796, one page. Prices are before tax, so line totals include tax.
  classification: 'tax_invoice',
  header: { voucherNo: 'AE/6796', date: '2026-11-14', partyName: 'AJAY ENTERPRISES - (from 1-Apr-26)', gstin: '22ADVPA4792R1ZS',
    placeOfSupply: '22-Chhattisgarh', buyerName: 'SHREE SOLAR SYNERGY', buyerGstin: OWN_GSTIN },
  lines: [{ description: 'RAFTER JOINTER', hsnSac: '76041020', qty: 6, uom: 'no', rate: '70.00', discount: '0.00',
    taxableValue: '420.00', cgstRate: 0.09, sgstRate: 0.09, igstRate: 0, cgst: '37.80', sgst: '37.80', igst: '0', lineTotal: '495.60', confidence: 0.95 }],
  totals: { subtotal: '420.00', totalTax: '75.60', roundOff: '0.40', grandTotal: '496.00' },
  payment: { mode: 'ICICI', utr: '' },
  fieldConfidence: { voucherNo: 0.97, date: 0.96, partyName: 0.94, gstin: 0.98, buyerGstin: 0.98, lines: 0.92 },
};
// SSMS/26-27/3521 runs over two pages (items on page 1, totals on page 2) and has an e-Way Bill page 3.
const invoiceCPages = [
  { classification: 'tax_invoice',
    header: { voucherNo: 'SSMS/26-27/3521', date: '2026-11-17', referenceNo: '1159', partyName: 'SHREE SHANKAR MACHINERY STORES',
      gstin: '22ADVPM0808N1Z7', placeOfSupply: '22-Chhattisgarh', buyerName: 'SHREE SOLAR SYNERGY', buyerGstin: OWN_GSTIN },
    lines: [{ description: '630 Wp Bifacial Half Cut Module DCR', hsnSac: '85414300', qty: 12, uom: 'Nos', rate: '15750.00',
      discount: '0.00', taxableValue: '189000.00', cgstRate: 0.025, sgstRate: 0.025, igstRate: 0, cgst: '4725.00', sgst: '4725.00', igst: '0', lineTotal: '198450.00', confidence: 0.93 }],
    payment: { mode: 'ADVANCE', utr: '' },
    fieldConfidence: { voucherNo: 0.98, date: 0.96, partyName: 0.95, gstin: 0.97, buyerGstin: 0.98, lines: 0.91 } },
  { classification: 'unknown',
    header: { voucherNo: 'SSMS/26-27/3521', partyName: 'SHREE SHANKAR MACHINERY STORES', gstin: '22ADVPM0808N1Z7', placeOfSupply: '22-Chhattisgarh' },
    lines: [],
    totals: { subtotal: '189000.00', totalTax: '9450.00', roundOff: '0.00', grandTotal: '198450.00' },
    fieldConfidence: { totals: 0.9 } },
  { classification: 'unknown', header: { voucherNo: 'SSMS/26-27/3521', date: '2026-11-17' }, lines: [], fieldConfidence: {} },
];

const checksFor = raw => {
  const v = validateExtraction(raw);
  assert.equal(v.ok, true, JSON.stringify(v.errors));
  return {
    v,
    discrepancies: [...checkLines(v.value.lines, v.value.header.gstin, v.value.header.placeOfSupplyCode, v.value.header.date), ...checkTotals(v.value.lines, v.value.totals)],
  };
};

await t('invoice 5017 (C G Solar): supplier, buyer, HSN, 9%+9% rate and totals all check out', () => {
  const { v, discrepancies } = checksFor(invoiceA);
  assert.equal(discrepancies.length, 0, JSON.stringify(discrepancies));
  assert.equal(v.value.header.partyName, 'C G SOLAR (26X27)');
  assert.equal(v.value.header.buyerGstin, OWN_GSTIN);
  assert.equal(v.value.lines[0].hsnSac, '34039900');
  assert.equal(v.value.lines[0].cgstRate, 0.09);
  assert.equal(v.value.lines[0].sgstRate, 0.09);
  assert.equal(v.value.lines[0].igstRate, 0);
  assert.equal(v.value.totals.grandTotalPaise, 59000);
});
await t('invoice AE/6796 (Ajay): line total includes tax, round-off of 0.40 is accepted', () => {
  const { v, discrepancies } = checksFor(invoiceB);
  assert.equal(discrepancies.length, 0, JSON.stringify(discrepancies));
  assert.equal(v.value.lines[0].lineTotalPaise, 49560);
  assert.equal(v.value.totals.roundOffPaise, 40);
  assert.equal(v.value.totals.grandTotalPaise, 49600);
});
await t('invoice SSMS/26-27/3521 (two pages, 2.5%+2.5%): pages combine and the totals check out', () => {
  const merged = mergeRawPages(invoiceCPages);
  const { v, discrepancies } = checksFor(merged);
  assert.equal(discrepancies.length, 0, JSON.stringify(discrepancies));
  assert.equal(v.value.header.voucherNo, 'SSMS/26-27/3521');
  assert.equal(v.value.header.date, '2026-11-17');
  assert.equal(v.value.lines.length, 1);
  assert.equal(v.value.totals.grandTotalPaise, 19845000);
  assert.equal(v.value.lines[0].cgstRate, 0.025);
  assert.equal(v.value.lines[0].sgstRate, 0.025);
});
await t('the three issuers have valid GSTINs and the buyer is always the company', () => {
  for (const g of ['22AEOPJ4470R3ZV', '22ADVPA4792R1ZS', '22ADVPM0808N1Z7', OWN_GSTIN]) assert.equal(isValidGstin(g), true, g);
});
await t('a wrong amount on a real invoice is still caught', () => {
  const bad = JSON.parse(JSON.stringify(invoiceA));
  bad.totals.grandTotal = '600.00';
  const { discrepancies } = checksFor(bad);
  assert.ok(discrepancies.some(d => d.code === 'GRAND_TOTAL_MISMATCH'));
});
await t('a page with no items does not stop the invoice from being read', () => {
  const merged = mergeRawPages([null, 'junk', { lines: [] }, invoiceCPages[0], { lines: [] }]);
  assert.equal(merged.lines.length, 1);
});

// ---------- whole-invoice path: two pages go through the Worker and come back combined ----------
await t('a two-page PDF is read page by page and returned as one checked invoice', async () => {
  const replies = [JSON.stringify(invoiceCPages[0]), JSON.stringify(invoiceCPages[1]), JSON.stringify(invoiceCPages[2])];
  let calls = 0;
  const env = { PROJECT_ID: PROJECT, AI: { run: async () => ({ response: replies[calls++] }) } };
  const b64 = Buffer.from([137, 80, 78, 71]).toString('base64');
  const body = { oid: 'ORG1', mimeType: 'image/jpeg', pages: [b64, b64, b64], masters: { items: [] } };
  const res = await handle(new Request('https://idp.example/v1/extract', { method: 'POST',
    headers: { authorization: `Bearer ${await signToken(goodClaims())}`, 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    env, { fetchFn: fakeFirestore(MEMBERS), getJwks, now: () => NOW });
  const out = await res.json();
  assert.equal(res.status, 200, JSON.stringify(out));
  assert.equal(out.pagesRead, 3);
  assert.equal(out.header.voucherNo, 'SSMS/26-27/3521');
  assert.equal(out.totals.grandTotalPaise, 19845000);
  assert.deepEqual(out.discrepancies, []);
  assert.equal(calls, 3);
});
await t('more pages than the limit are refused before any reading', async () => {
  let calls = 0;
  const env = { PROJECT_ID: PROJECT, AI: { run: async () => { calls++; return { response: '{}' }; } } };
  const b64 = Buffer.from([1]).toString('base64');
  const res = await handle(new Request('https://idp.example/v1/extract', { method: 'POST',
    headers: { authorization: `Bearer ${await signToken(goodClaims())}`, 'content-type': 'application/json' },
    body: JSON.stringify({ oid: 'ORG1', mimeType: 'image/jpeg', pages: Array(7).fill(b64) }) }),
    env, { fetchFn: fakeFirestore(MEMBERS), getJwks, now: () => NOW });
  assert.equal(res.status, 400);
  assert.equal(calls, 0);
});

// ---------- rules added after the GST compliance review ----------
await t('a same-state line must show CGST and SGST rates, equal halves of the slab', () => {
  const bad = JSON.parse(JSON.stringify(invoiceA));
  bad.lines[0].cgstRate = 0.09; bad.lines[0].sgstRate = 0.05;
  const { discrepancies } = checksFor(bad);
  assert.ok(discrepancies.some(d => d.code === 'TAX_RATE_SPLIT_MISMATCH'));
});
await t('an inter-state line shows IGST only, with the full slab rate', () => {
  const inter = JSON.parse(JSON.stringify(invoiceA));
  inter.header.placeOfSupply = '29-Karnataka';
  inter.lines[0] = { ...inter.lines[0], cgstRate: 0, sgstRate: 0, igstRate: 0.18, cgst: '0', sgst: '0', igst: '90.00', lineTotal: '590.00' };
  const { discrepancies } = checksFor(inter);
  assert.deepEqual(discrepancies, [], JSON.stringify(discrepancies));
});
await t('a same-state invoice showing IGST is refused', () => {
  const bad = JSON.parse(JSON.stringify(invoiceA));
  bad.lines[0].igstRate = 0.18;
  const { discrepancies } = checksFor(bad);
  assert.ok(discrepancies.some(d => d.code === 'TAX_TYPE_MISMATCH'));
});
await t('an invoice dated before 22 September 2025 may use the old 12% slab; a later one may not', () => {
  const old = JSON.parse(JSON.stringify(invoiceA));
  old.header.date = '2025-08-01';
  old.lines[0].cgstRate = 0.06; old.lines[0].sgstRate = 0.06;
  assert.deepEqual(checksFor(old).discrepancies.filter(d => d.code === 'GST_RATE_UNUSUAL'), []);
  const now = JSON.parse(JSON.stringify(old));
  now.header.date = '2026-11-13';
  assert.ok(checksFor(now).discrepancies.some(d => d.code === 'GST_RATE_UNUSUAL'));
});
await t('the current slabs are 0, 0.25, 3, 5, 18 and 40 per cent', async () => {
  const { SLABS_CURRENT } = await import('../src/validation.mjs');
  assert.deepEqual(SLABS_CURRENT, [0, 0.0025, 0.03, 0.05, 0.18, 0.40]);
});

// ---------- health check ----------
// ---------- health check (used by the app to explain a connection failure) ----------
// ---------- membership: a member record means membership; a removed or missing one does not ----------
await t('a member record without an active flag counts as membership (the app writes name, email, role only)', async () => {
  const { membershipFor } = await import('../src/auth.mjs');
  const fetchFn = async () => new Response(JSON.stringify({ fields: { role: { stringValue: 'billdesk' }, name: { stringValue: 'A' } } }), { status: 200 });
  const m = await membershipFor({ projectId: PROJECT, oid: 'ORG1', uid: 'user-A', idToken: 't', fetchFn });
  assert.equal(m.role, 'billdesk');
});
await t('no record, or a deactivated record, is refused with a clear reason', async () => {
  const { membershipFor } = await import('../src/auth.mjs');
  const missing = await membershipFor({ projectId: PROJECT, oid: 'ORG1', uid: 'x', idToken: 't', fetchFn: async () => new Response('{}', { status: 404 }) });
  assert.equal(missing.error, 'not a member');
  const off = await membershipFor({ projectId: PROJECT, oid: 'ORG1', uid: 'x', idToken: 't',
    fetchFn: async () => new Response(JSON.stringify({ fields: { role: { stringValue: 'manager' }, active: { booleanValue: false } } }), { status: 200 }) });
  assert.equal(off.error, 'not a member');
});
await t('a non-member is refused at the door, with the reason, before any reading happens', async () => {
  let read = false;
  const env = { PROJECT_ID: PROJECT, AI: { run: async () => { read = true; return { response: '{}' }; } }, DOCS: { get: async () => null } };
  const res = await handle(new Request('https://idp.example/v1/extract', { method: 'POST',
    headers: { authorization: `Bearer ${await signToken(goodClaims({ sub: 'stranger' }))}`, 'content-type': 'application/json' },
    body: JSON.stringify({ ...GOOD_BODY, pages: undefined }) }), env, { fetchFn: fakeFirestore(MEMBERS), getJwks, now: () => NOW });
  assert.equal(res.status, 403);
  assert.equal((await res.json()).error, 'you are not a member of this organisation');
  assert.equal(read, false);
});

// ---------- access: any web address may call; the sign-in token and membership decide ----------
await t('a browser preflight from any address is answered, so the real check decides', async () => {
  const res = await handle(new Request('https://idp.example/v1/extract', { method: 'OPTIONS', headers: { origin: 'https://anything.pages.dev' } }),
    { PROJECT_ID: PROJECT }, { fetchFn: fakeFirestore(MEMBERS), getJwks, now: () => NOW });
  assert.equal(res.status, 204);
  assert.equal(res.headers.get('access-control-allow-origin'), '*');
});
await t('a signed-in member can read an invoice from any address (no list to maintain)', async () => {
  const env = { PROJECT_ID: PROJECT, AI: { run: async () => ({ response: JSON.stringify(validExtraction()) }) } };
  const body = { oid: 'ORG1', mimeType: 'image/png', imageBase64: Buffer.from([137, 80, 78, 71]).toString('base64') };
  const res = await handle(new Request('https://idp.example/v1/extract', { method: 'POST',
    headers: { origin: 'https://brand-new-shop.pages.dev', authorization: `Bearer ${await signToken(goodClaims())}`, 'content-type': 'application/json' },
    body: JSON.stringify(body) }), env, { fetchFn: fakeFirestore(MEMBERS), getJwks, now: () => NOW });
  assert.equal(res.status, 200, JSON.stringify(await res.clone().json()));
  assert.equal(res.headers.get('access-control-allow-origin'), '*');
});
await t('without a sign-in token, any address is refused with 401', async () => {
  const env = { PROJECT_ID: PROJECT, AI: { run: async () => ({ response: '{}' }) } };
  const res = await handle(new Request('https://idp.example/v1/extract', { method: 'POST',
    headers: { origin: 'https://evil.example', 'content-type': 'application/json' },
    body: JSON.stringify({ oid: 'ORG1', mimeType: 'image/png', imageBase64: 'AAAA' }) }), env, { fetchFn: fakeFirestore(MEMBERS), getJwks, now: () => NOW });
  assert.equal(res.status, 401);
});
await t('the health check answers without sign-in and reports the reader version', async () => {
  const res = await handle(new Request('https://idp.example/v1/health', { method: 'GET', headers: { origin: 'https://shop.pages.dev' } }),
    { PROJECT_ID: PROJECT }, { fetchFn: fakeFirestore(MEMBERS), getJwks, now: () => NOW });
  const b = await res.json();
  assert.equal(res.status, 200);
  assert.equal(b.ok, true);
  assert.equal(b.service, 'stockbill-idp');
  assert.equal(b.version, '14');
});

await t('a model licence that is not yet accepted gets a clear hint for the account holder', async () => {
  const env = { PROJECT_ID: PROJECT, AI: { run: async () => { throw new Error("5016: Prior to using this model, you must submit the prompt 'agree'."); } } };
  const res = await handle(new Request('https://idp.example/v1/extract', { method: 'POST',
    headers: { authorization: `Bearer ${await signToken(goodClaims())}`, 'content-type': 'application/json' },
    body: JSON.stringify({ oid: 'ORG1', mimeType: 'image/png', imageBase64: Buffer.from([137, 80, 78, 71]).toString('base64') }) }),
    env, { fetchFn: fakeFirestore(MEMBERS), getJwks, now: () => NOW });
  const out = await res.json();
  assert.equal(res.status, 503);
  assert.ok(out.hint && out.hint.includes('accepts it once'), JSON.stringify(out));
});

// ---------- licence acceptance: only the platform owner ----------
const ownerFetch = (ownerUid) => async (url, init) => {
  if (url.includes('/documents/platform/')) {
    return url.endsWith('/platform/' + ownerUid) ? new Response('{}', { status: 200 }) : new Response('{}', { status: 403 });
  }
  return new Response('{}', { status: 403 });
};
await t('only the platform owner can accept the model licence; others are refused', async () => {
  let called = false;
  const env = { PROJECT_ID: PROJECT, AI: { run: async () => { called = true; return { response: 'ok' }; } } };
  const res = await handle(new Request('https://idp.example/v1/accept-licence', { method: 'POST',
    headers: { authorization: `Bearer ${await signToken(goodClaims({ sub: 'user-A' }))}` } }),
    env, { fetchFn: ownerFetch('owner-1'), getJwks, now: () => NOW });
  assert.equal(res.status, 403);
  assert.equal(called, false);
});
await t('the platform owner accepts the licence once, with the one-time prompt agree', async () => {
  const calls = [];
  const env = { PROJECT_ID: PROJECT, AI: { run: async (model, input) => { calls.push({ model, input }); return { response: 'agree' }; } } };
  const res = await handle(new Request('https://idp.example/v1/accept-licence', { method: 'POST',
    headers: { authorization: `Bearer ${await signToken(goodClaims({ sub: 'owner-1' }))}` } }),
    env, { fetchFn: ownerFetch('owner-1'), getJwks, now: () => NOW });
  const out = await res.json();
  assert.equal(res.status, 200, JSON.stringify(out));
  assert.equal(out.status, 'accepted');
  assert.equal(calls[0].input.prompt, 'agree');
});
await t('if the model still refuses, the owner sees the real reason', async () => {
  const env = { PROJECT_ID: PROJECT, AI: { run: async () => { throw new Error('5016: not accepted'); } } };
  const res = await handle(new Request('https://idp.example/v1/accept-licence', { method: 'POST',
    headers: { authorization: `Bearer ${await signToken(goodClaims({ sub: 'owner-1' }))}` } }),
    env, { fetchFn: ownerFetch('owner-1'), getJwks, now: () => NOW });
  const out = await res.json();
  assert.equal(res.status, 503);
  assert.ok(out.detail.includes('5016'));
});

await t('the model reply is read from whichever field it uses', async () => {
  const { replyText } = await import('../src/extract.mjs');
  assert.equal(replyText({ response: '{"a":1}' }), '{"a":1}');
  assert.equal(replyText({ answer: '{"b":2}' }), '{"b":2}');
  assert.equal(replyText({ description: '{"c":3}' }), '{"c":3}');
  assert.equal(replyText({ result: { response: '{"d":4}' } }), '{"d":4}');
  assert.equal(replyText({ choices: [{ message: { content: '{"e":5}' } }] }), '{"e":5}');
});
await t('when the model fails, the real reason reaches the reader', async () => {
  const { runVision } = await import('../src/extract.mjs');
  const ai = { run: async () => { throw new Error('model overloaded: queue full'); } };
  await assert.rejects(runVision(ai, new Uint8Array([1]).buffer, 'image/jpeg'), /model overloaded: queue full/);
});

await t('other model errors stop at once, without a second attempt', async () => {
  const { runVision } = await import('../src/extract.mjs');
  let calls = 0;
  const ai = { run: async () => { calls++; throw new Error('5016: licence not accepted'); } };
  await assert.rejects(runVision(ai, new Uint8Array([1]).buffer, 'image/png'), /5016/);
  assert.equal(calls, 1);
});

await t('the vision model is called once, in the messages format, with the image as a data URI', async () => {
  const { runVision, VISION_MODEL } = await import('../src/extract.mjs');
  assert.equal(VISION_MODEL, '@cf/google/gemma-4-26b-a4b-it');
  const calls = [];
  const ai = { run: async (model, input) => { calls.push({ model, input }); return { response: '{"ok":1}' }; } };
  const out = await runVision(ai, new Uint8Array([1, 2, 3]).buffer, 'image/png');
  assert.equal(out, '{"ok":1}');
  assert.equal(calls.length, 1, 'one call only, no fallbacks');
  assert.equal(calls[0].model, VISION_MODEL);
  const part = calls[0].input.messages[0].content[1];
  assert.equal(part.type, 'image_url');
  assert.ok(part.image_url.url.startsWith('data:image/png;base64,'));
});
await t('the model reply is read when its content is a list of parts', async () => {
  const { replyText } = await import('../src/extract.mjs');
  assert.equal(replyText({ choices: [{ message: { content: [{ type: 'text', text: '{"a":' }, { type: 'text', text: '1}' }] } }] }), '{"a":1}');
});
await t('reasoning text with braces before the answer does not stop the JSON being found', async () => {
  const { parseModelJson } = await import('../src/extract.mjs');
  const v = parseModelJson('Let me think {about} the page. Answer: {"voucherNo":"X1","lines":[]}');
  assert.equal(v.voucherNo, 'X1');
});
await t('a reply in common variant formats is cleaned and then checked, not refused', async () => {
  const variant = {
    classification: 'Tax Invoice',
    header: { voucherNo: ' 5017 ', date: '13-Nov-26', partyName: 'C G SOLAR (26X27)', gstin: '22aeopj4470r3zv',
      placeOfSupply: 'Chhattisgarh (22)', buyerName: 'Shree Solar Synergy', buyerGstin: '22BSTPM3817R1ZY' },
    lines: [{ description: 'ZINC SPRAY', hsnSac: '3403 9900', qty: '5', uom: 'PCS', rate: '₹ 100.00', discount: '',
      taxableValue: '500.00', gstRate: 18, cgst: '45.00', sgst: '45.00', igst: '', lineTotal: '590', confidence: 0.9 }],
    totals: { subtotal: '500', totalTax: '90', roundOff: '', grandTotal: '590.00' },
    fieldConfidence: { voucherNo: 0.9, date: 0.9 },
  };
  const { validateExtraction } = await import('../src/extract.mjs');
  const v = validateExtraction(variant);
  assert.equal(v.ok, true, JSON.stringify(v.errors));
  assert.equal(v.value.header.date, '2026-11-13');
  assert.equal(v.value.header.placeOfSupplyCode, '22');
  assert.equal(v.value.header.gstin, '22AEOPJ4470R3ZV');
  assert.equal(v.value.lines[0].cgstRate, 0.09);
  assert.equal(v.value.lines[0].sgstRate, 0.09);
  assert.equal(v.value.lines[0].hsnSac, '34039900');
});
await t('a combined rate from the model is split into CGST and SGST, not used as one rate', async () => {
  const { normaliseModelOutput } = await import('../src/extract.mjs');
  const o = normaliseModelOutput({ lines: [{ gstRate: 0.18, cgst: '45', sgst: '45', igst: '0' }] });
  assert.equal(o.lines[0].cgstRate, 0.09);
  assert.equal(o.lines[0].sgstRate, 0.09);
  assert.equal(o.lines[0].igstRate, 0);
});
await t('a page with no items is a hard stop; an unreadable date is only listed as missing', async () => {
  const { validateExtraction: ve } = await import('../src/extract.mjs');
  const noItems = { classification: 'tax_invoice', header: { voucherNo: 'X', date: '2026-11-13', partyName: 'A', gstin: '', placeOfSupply: '22-Chhattisgarh' }, lines: [], totals: { subtotal: '1.00', totalTax: '0.18', roundOff: '0', grandTotal: '1.18' }, fieldConfidence: {} };
  const hard = ve(noItems);
  assert.equal(hard.ok, false);
  assert.ok(hard.errors.some(e => e.includes('no items')));
  const soft = ve({ ...noItems, header: { ...noItems.header, date: 'nonsense' }, lines: [{ description: 'x', hsnSac: '1234', qty: 1, uom: 'Nos', rate: '1.00', taxableValue: '1.00', cgstRate: 0.09, sgstRate: 0.09, igstRate: 0, cgst: '0.09', sgst: '0.09', lineTotal: '1.18', confidence: 0.9 }] });
  assert.equal(soft.ok, true, JSON.stringify(soft.errors));
  assert.ok(soft.missing.includes('header.date'));
});
await t('nothing is invented: a missing voucher number and supplier stay empty and are listed', () => {
  const v = validateExtraction({ ...validExtraction(), header: { ...validExtraction().header, voucherNo: '', partyName: '' } });
  assert.equal(v.ok, true, JSON.stringify(v.errors));
  assert.equal(v.value.header.voucherNo, '');
  assert.equal(v.value.header.partyName, '');
  assert.ok(v.missing.includes('header.voucherNo'));
  assert.ok(v.missing.includes('header.partyName'));
});
await t('a missing place of supply is taken from the buyer GSTIN, which is our company', () => {
  const x = validExtraction();
  x.header.placeOfSupply = '';
  x.header.buyerGstin = '22BSTPM3817R1ZY';
  const v = validateExtraction(x);
  assert.equal(v.ok, true, JSON.stringify(v.errors));
  assert.equal(v.value.header.placeOfSupplyCode, '22');
});
await t('missing totals are worked out from the lines and listed for checking', () => {
  const x = validExtraction();
  x.totals = { subtotal: '', totalTax: '', roundOff: '', grandTotal: '' };
  const v = validateExtraction(x);
  assert.equal(v.ok, true, JSON.stringify(v.errors));
  assert.ok(v.missing.includes('totals'));
  assert.equal(v.value.totals.grandTotalPaise, 28910);
});
await t('the reader asks for one call, and retries without settings only if the model refuses them', async () => {
  const { runVision } = await import('../src/extract.mjs');
  const calls = [];
  const refusing = { run: async (m, input) => { calls.push(input); if (input.max_tokens) throw new Error('max_tokens not supported by this model'); return { response: '{"ok":4}' }; } };
  assert.equal(await runVision(refusing, new Uint8Array([1]).buffer, 'image/png'), '{"ok":4}');
  assert.equal(calls.length, 2);
  assert.equal(calls[1].max_tokens, undefined);
  const other = { run: async () => { calls.length = 0; calls.push(1); throw new Error('image too large'); } };
  await assert.rejects(runVision(other, new Uint8Array([1]).buffer, 'image/png'), /image too large/);
  assert.equal(calls.length, 1, 'other errors are not retried');
});
await t('when toMarkdown extracts invoice text, Gemma 4 structures that text directly without slow image reasoning', async () => {
  const { runVision, VISION_MODEL } = await import('../src/extract.mjs');
  const calls = [];
  const ai = {
    toMarkdown: async () => [{ data: 'Tax Invoice INV-101 Date 13-Nov-26 Supplier Sunrise Solar GSTIN 27AAPFU0939F1ZV' }],
    run: async (model, input) => { calls.push({ model, input }); return { response: '{"ok":5}' }; },
  };
  const out = await runVision(ai, new Uint8Array([1, 2, 3]).buffer, 'image/jpeg');
  assert.equal(out, '{"ok":5}');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].model, VISION_MODEL);
  assert.ok(String(calls[0].input.messages[0].content).includes('INV-101'));
});
await t('supplier GSTIN, address and 0.40 round-off are recovered cleanly on Tally PDFs like Sales_4610', async () => {
  const { enrichWithSourceText, validateExtraction } = await import('../src/extract.mjs');
  const pdfText = 'C G SOLAR 26X27\nShop No.04,05,06, Golden Market, beside Mahesh Cold Storage, Bhanpuri Raipur\nGSTIN/UIN: 22AEOPJ4470R3ZV\nConsignee (Ship to)\nShree Solar Synergy\nGSTIN/UIN : 22BSTPM3817R1ZY';
  const raw = {
    classification: 'tax_invoice',
    header: { voucherNo: '4610', date: '19-Oct-26', partyName: 'C G SOLAR 26X27', gstin: '', placeOfSupply: '22-Chhattisgarh', buyerName: 'Shree Solar Synergy', buyerGstin: '22BSTPM3817R1ZY' },
    lines: [{ description: 'WEDGES ANCHOR 12*100', hsnSac: '73181900', qty: 560, uom: 'PCS', rate: '12.00', taxableValue: '6720.00', cgstRate: 0.09, sgstRate: 0.09, igstRate: 0, cgst: '604.80', sgst: '604.80', igst: '0.00', lineTotal: '7929.60', confidence: 0.95 }],
    totals: { subtotal: '6720.00', totalTax: '1209.60', roundOff: '0.00', grandTotal: '7930.00' },
    payment: { mode: '', utr: '' },
    fieldConfidence: { 'header.gstin': 0, payment: 0 },
  };
  const enriched = enrichWithSourceText(raw, pdfText);
  assert.equal(enriched.header.gstin, '22AEOPJ4470R3ZV');
  assert.ok(enriched.header.partyAddress.includes('Golden Market'));
  const v = validateExtraction(enriched);
  assert.equal(v.ok, true, JSON.stringify(v.errors));
  assert.equal(v.value.totals.roundOffPaise, 40);
  assert.equal('payment' in v.fieldConfidence, false);
});
await t('inter-state Gujarat Solar Energy invoice (Bill No 814) recovers GST No, Contact phone, IGST 18% and 3 lines cleanly', async () => {
  const { enrichWithSourceText, validateExtraction } = await import('../src/extract.mjs');
  const pdfText = 'GUJARAT SOLAR ENERGY\nA/10, SHREE CAMPUS, OUTER RING ROAD, NR.SARDAR CHOWK, KHADSAD, Surat, Gujarat, 395013\nContact: 9099989788\nGST No: 24CFGPT9069D1Z3\nBill No: 814\nDate: 14-Oct-2026\nDETAILS OF RECEIVER / BILLED TO:\nShree Solar Synergy 9039099021\nGSTIN: 22BSTPM3817R1ZY';
  const raw = {
    classification: 'tax_invoice',
    header: { voucherNo: '', date: '', partyName: 'GUJARAT SOLAR ENERGY', gstin: '', placeOfSupply: '22-Chhattisgarh', buyerName: 'Shree Solar Synergy', buyerGstin: '22BSTPM3817R1ZY' },
    lines: [
      { description: 'J BOLT 40X40 PIPE SIZE(SS 304)', hsnSac: '73181500', qty: 1000, uom: '', rate: '11.00', taxableValue: '11000.00', gstRate: '18%', lineTotal: '', confidence: 0.95 },
      { description: 'CABLE TIE UV BLACK (300X4.8 MM)', hsnSac: '3826', qty: 10, uom: '', rate: '100.00', taxableValue: '1000.00', gstRate: '18%', lineTotal: '', confidence: 0.95 },
      { description: 'ABS Water Drain Clip 30MM', hsnSac: '3926', qty: 100, uom: '', rate: '6.00', taxableValue: '600.00', gstRate: '18%', lineTotal: '', confidence: 0.95 },
    ],
    totals: { subtotal: '12600.00', totalTax: '2268.00', roundOff: '0.00', grandTotal: '14868.00' },
  };
  const enriched = enrichWithSourceText(raw, pdfText);
  assert.equal(enriched.header.gstin, '24CFGPT9069D1Z3');
  assert.equal(enriched.header.partyPhone, '9099989788');
  assert.equal(enriched.header.voucherNo, '814');
  assert.equal(enriched.header.date, '2026-10-14');
  const v = validateExtraction(enriched);
  assert.equal(v.ok, true, JSON.stringify(v.errors));
  assert.equal(v.value.lines[0].igstRate, 0.18);
  assert.equal(v.value.lines[0].cgstRate, 0);
  assert.equal(v.value.lines[0].igstPaise, 198000);
  assert.equal(v.value.lines[0].lineTotalPaise, 1298000);
});
await t('Busy Accounting tax-inclusive invoice (TAX INV 2439) back-calculates pre-tax rate and CGST/SGST cleanly', async () => {
  const { enrichWithSourceText, validateExtraction } = await import('../src/extract.mjs');
  const pdfText = 'GSTIN : 22AFTFS5423H1ZS\nTAX INVOICE\nSHREE SATGURU SOLAR\nKhara No. 173/13 Central Bank of India Mana Temri Road Raipur Chhattisgarh, 492015\nBilled to :\nSHREE SOLAR SYNERGY\nGSTIN / UIN : 22BSTPM3817R1ZY';
  const raw = {
    classification: 'tax_invoice',
    header: { voucherNo: 'SSS/2627-2439', date: '12-10-2026', partyName: 'SHREE SATGURU SOLAR', gstin: '', placeOfSupply: 'Chhattisgarh (22)', buyerName: 'SHREE SOLAR SYNERGY', buyerGstin: '22BSTPM3817R1ZY' },
    lines: [
      { description: 'Polycab Solar Box ACDB - 3PH 5kw to 10kw', hsnSac: '85369030', qty: 1, uom: 'Nos', rate: '2773.00', taxableValue: '2773.00', cgstRate: 0.09, sgstRate: 0.09, igstRate: 0, cgst: '0.00', sgst: '0.00', lineTotal: '2773.00', confidence: 0.9 },
      { description: 'POLYCAP SOLAR DCDB BOX 5KW TO 10KW', hsnSac: '85369030', qty: 1, uom: 'Nos', rate: '2773.00', taxableValue: '2773.00', cgstRate: 0.09, sgstRate: 0.09, igstRate: 0, cgst: '0.00', sgst: '0.00', lineTotal: '2773.00', confidence: 0.9 },
    ],
    totals: { subtotal: '4700.00', totalTax: '846.00', roundOff: '0.00', grandTotal: '5546.00' },
  };
  const enriched = enrichWithSourceText(raw, pdfText);
  assert.equal(enriched.header.gstin, '22AFTFS5423H1ZS');
  const v = validateExtraction(enriched);
  assert.equal(v.ok, true, JSON.stringify(v.errors));
  assert.equal(v.value.lines[0].taxableValuePaise, 235000);
  assert.equal(v.value.lines[0].ratePaise, 235000);
  assert.equal(v.value.lines[0].cgstPaise, 21150);
  assert.equal(v.value.lines[0].sgstPaise, 21150);
  assert.equal(v.value.lines[0].lineTotalPaise, 277300);
});
await t('Tally invoice with serial-number rows and tax ledger rows (CEI202609048 & SSPLCG/2627/2043) filters bogus rows cleanly', async () => {
  const { validateExtraction } = await import('../src/extract.mjs');
  const raw = {
    classification: 'tax_invoice',
    header: { voucherNo: 'CEI202609048', date: '22-Sep-26', partyName: 'CHHATTISGARH ELECTRICAL INFRASTUCTURE [26-27]', gstin: '22AAKFC4947L2Z6', placeOfSupply: '22-Chhattisgarh', buyerName: 'Shree Solar Synergy', buyerGstin: '22BSTPM3817R1ZY' },
    lines: [
      { description: 'WA TO DCR-580WP\nWS08269076053078, WS08269076053080\nWS08269076053081, WS08269076053032', hsnSac: '85414011', qty: 18, uom: 'NOS', rate: '15,080.00', taxableValue: '2,71,440.00', cgstRate: 0.025, sgstRate: 0.025, igstRate: 0, cgst: '6,786.00', sgst: '6,786.00', lineTotal: '2,85,012.00', confidence: 0.95 },
      { description: 'WS08269076053062, WS08269076053016', hsnSac: '', qty: 0, uom: '', rate: '', taxableValue: '', lineTotal: '' },
      { description: 'OUTPUT CGST @ 2.5%', hsnSac: '', qty: 0, uom: '', rate: '', taxableValue: '', lineTotal: '6,786.00' },
      { description: 'CHHATTISGARH OUTPUT SGST@2.50%', hsnSac: '', qty: 0, uom: '', rate: '', taxableValue: '', lineTotal: '6,786.00' },
    ],
    totals: { subtotal: '2,71,440.00', totalTax: '13,572.00', roundOff: '0.00', grandTotal: '₹2,85,012.00' },
  };
  const v = validateExtraction(raw);
  assert.equal(v.ok, true, JSON.stringify(v.errors));
  assert.equal(v.value.lines.length, 1);
  assert.equal(v.value.lines[0].description, 'WA TO DCR-580WP');
  assert.equal(v.value.lines[0].cgstRate, 0.025);
  assert.equal(v.value.totals.grandTotalPaise, 28501200);
});
await t('Zoho Books format: Invoice #, Oct 14, 2026 date, Bill To, Place of Supply recovery', async () => {
  const { enrichWithSourceText, validateExtraction } = await import('../src/extract.mjs');
  const pdfText = 'SOLARWAVE TECHNOLOGIES PVT LTD\nPlot 42, MIDC Bhosari, Pune, Maharashtra 411026\nGSTIN: 27AAPFU0939F1ZV\nTAX INVOICE\nInvoice # ZB-2026-091\nInvoice Date : Oct 14, 2026\nPlace of Supply : Maharashtra (27)\nBill To\nShree Solar Synergy\nGSTIN: 22BSTPM3817R1ZY';
  const raw = {
    classification: 'tax_invoice',
    header: { voucherNo: '', date: '', partyName: 'SOLARWAVE TECHNOLOGIES PVT LTD', gstin: '', placeOfSupply: '', buyerName: 'Shree Solar Synergy', buyerGstin: '22BSTPM3817R1ZY' },
    lines: [{ description: 'DC Cable 4 sqmm Black', hsnSac: '8544', qty: '100 MTR', uom: 'MTR', rate: '45.00', taxableValue: '4500.00', gstRate: '18% (₹810)', lineTotal: '', confidence: 0.94 }],
    totals: { subtotal: '4500.00', totalTax: '810.00', roundOff: '0.00', grandTotal: '5310.00' },
  };
  const enriched = enrichWithSourceText(raw, pdfText);
  assert.equal(enriched.header.gstin, '27AAPFU0939F1ZV');
  assert.equal(enriched.header.voucherNo, 'ZB-2026-091');
  assert.equal(enriched.header.date, '2026-10-14');
  assert.equal(enriched.header.placeOfSupply, '27-Maharashtra');
  const v = validateExtraction(enriched);
  assert.equal(v.ok, true, JSON.stringify(v.errors));
  assert.equal(v.value.lines[0].qtyMilli, 100000);
  assert.equal(v.value.lines[0].cgstRate, 0.09);
  assert.equal(v.value.lines[0].sgstRate, 0.09);
});
await t('Marg ERP format: 10+1 free-scheme qty, percentage discount conversion, and MRP ignored', async () => {
  const { validateExtraction } = await import('../src/extract.mjs');
  const raw = {
    classification: 'tax_invoice',
    header: { voucherNo: 'MG-441', date: '15.10.26', partyName: 'RAIPUR SOLAR DISTRIBUTORS', gstin: '22AEOPJ4470R3ZV', placeOfSupply: '22-Chhattisgarh', buyerName: 'Shree Solar Synergy', buyerGstin: '22BSTPM3817R1ZY' },
    lines: [{ description: 'MC4 Connector Pair', hsnSac: '85369090', qty: '10+1', uom: 'BOX', rate: '200.00', discount: '10%', taxableValue: '', cgstRate: 0.09, sgstRate: 0.09, igstRate: 0, lineTotal: '', confidence: 0.92 }],
    totals: { subtotal: '1800.00', totalTax: '324.00', roundOff: '0.00', grandTotal: '2124.00' },
  };
  const v = validateExtraction(raw);
  assert.equal(v.ok, true, JSON.stringify(v.errors));
  assert.equal(v.value.header.date, '2026-10-15');
  assert.equal(v.value.lines[0].qtyMilli, 10000);
  assert.equal(v.value.lines[0].discountPaise, 20000);
  assert.equal(v.value.lines[0].taxableValuePaise, 180000);
  assert.equal(v.value.lines[0].lineTotalPaise, 212400);
});
await t('Vyapar / myBillBook format: combined 9%+9% GST, Shipping/TCS rows filtered out', async () => {
  const { validateExtraction } = await import('../src/extract.mjs');
  const raw = {
    classification: 'tax_invoice',
    header: { voucherNo: 'VY-2026-77', date: '2026/10/18', partyName: 'APEX HARDWARE', gstin: '22AEOPJ4470R3ZV', placeOfSupply: 'CG', buyerName: 'Shree Solar Synergy', buyerGstin: '22BSTPM3817R1ZY' },
    lines: [
      { description: 'Earthing Rod Copper Bonded', hsnSac: '8538', qty: 4, uom: 'PCS', rate: '500.00', taxableValue: '', gstRate: '9% + 9%', lineTotal: '', confidence: 0.9 },
      { description: 'Shipping & Packing', hsnSac: '', qty: 0, uom: '', rate: '', taxableValue: '', lineTotal: '150.00' },
      { description: 'TCS @ 0.1%', hsnSac: '', qty: 0, uom: '', rate: '', taxableValue: '', lineTotal: '2.36' },
    ],
    totals: { subtotal: '2000.00', totalTax: '360.00', roundOff: '0.00', grandTotal: '2360.00' },
  };
  const v = validateExtraction(raw);
  assert.equal(v.ok, true, JSON.stringify(v.errors));
  assert.equal(v.value.header.date, '2026-10-18');
  assert.equal(v.value.header.placeOfSupplyCode, '22');
  assert.equal(v.value.lines.length, 1);
  assert.equal(v.value.lines[0].cgstPaise, 18000);
  assert.equal(v.value.lines[0].sgstPaise, 18000);
  assert.equal(v.value.lines[0].lineTotalPaise, 236000);
});
await t('3-page e-Invoice + e-Way Bill PDF (Sales_SSMS_26-27_3415 & Sales_4953): skips e-Way Bill, fixes (-)0.02 & 3.250.00, recovers HSN rates', async () => {
  const { isEwayBillText, normaliseMoney, enrichWithSourceText, validateExtraction } = await import('../src/extract.mjs');
  const ewbPage = 'e-Way Bill\n1. e-Way Bill Details\ne-Way Bill No.: 861765929072\nGenerated By: 22ADVPM0808N1Z7\n2. Address Details\n3. Goods Details\nValid Upto: 5-Nov-26\n4. Transportation Details\n5. Vehicle Details';
  assert.equal(isEwayBillText(ewbPage), true);
  assert.equal(normaliseMoney('(-)0.02'), '-0.02');
  assert.equal(normaliseMoney('3.250.00'), '3250.00');
  assert.equal(normaliseMoney('24.334.02'), '24334.02');
  assert.equal(normaliseMoney('₹7,930.00 Dr'), '7930.00');

  const combinedText = 'IRN: 982245cb28f042c2\nTax Invoice\ne-Invoice\nSHREE SHANKAR MACHINERY STORES\nSanjay Gandhi Chowk Station Road Raipur (C.G.)\nPh:-0771-4053985,4004560\nGSTIN/UIN: 22ADVPM0808N1Z7\nBuyer (Bill to)\nSHREE SOLAR SYNERGY\nGSTIN/UIN: 22BSTPM3817R1ZY\n--- PAGE 2 ---\nHSN/SAC Taxable Value Rate CGST Amount SGST Rate Amount Total Tax\n85414300 1,30,000.00 2.50% 3.250.00 2.50% 3.250.00 6.500.00';
  const raw = {
    classification: 'tax_invoice',
    header: { voucherNo: 'SSMS/26-27/3415', date: '4-Nov-26', partyName: 'SHREE SHANKAR MACHINERY STORES', gstin: '', placeOfSupply: '22-Chhattisgarh', buyerName: 'SHREE SOLAR SYNERGY', buyerGstin: '22BSTPM3817R1ZY' },
    lines: [{ description: '625 Wp Bifacial Half Cut Module NON DCR', hsnSac: '85414300', qty: '16 Nos', uom: 'Nos', rate: '8,125.00', taxableValue: '1,30,000.00', cgstRate: 0, sgstRate: 0, igstRate: 0, lineTotal: '', confidence: 0.95 }],
    totals: { subtotal: '1,30,000.00', totalTax: '6.500.00', roundOff: '(-)0.00', grandTotal: '1,36,500.00' },
  };
  const enriched = enrichWithSourceText(raw, combinedText);
  assert.equal(enriched.header.gstin, '22ADVPM0808N1Z7');
  assert.equal(enriched.header.partyPhone, '0771-4053985');
  const v = validateExtraction(enriched);
  assert.equal(v.ok, true, JSON.stringify(v.errors));
  assert.equal(v.value.lines[0].cgstRate, 0.025);
  assert.equal(v.value.lines[0].sgstRate, 0.025);
  assert.equal(v.value.lines[0].cgstPaise, 325000);
  assert.equal(v.value.lines[0].lineTotalPaise, 13650000);
  assert.equal(v.value.totals.totalTaxPaise, 650000);
});
await t('sliding-window rate limiter blocks burst abuse while allowing normal usage', async () => {
  const { checkRateLimit } = await import('../src/worker.mjs');
  const k = 'test-user-' + Date.now();
  assert.equal(checkRateLimit(k, 1000, 2).ok, true);
  assert.equal(checkRateLimit(k, 2000, 2).ok, true);
  assert.equal(checkRateLimit(k, 3000, 2).ok, false);
  assert.equal(checkRateLimit(k, 65000, 2).ok, true);
});
console.log(`\n${pass} IDP and search checks passed`);
