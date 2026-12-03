// Cloudflare Worker: photo and PDF invoice reader.
// Routes: GET /v1/health (no sign-in), POST /v1/extract, POST /v1/upload (both need a signed-in member).
// Security: every request needs a valid Firebase ID token (no cookies), then membership and role.
// Browsers may call the reader from any address, because a page without the user's token can do nothing.
import { verifyFirebaseIdToken, fetchGoogleJwks, membershipFor } from './auth.mjs';
import { validateExtraction, runVision, runTextExtraction, isEwayBillText, parseModelJson, OCR_MAX_BYTES, base64ToBytes, mergeRawPages, VISION_MODEL, replyText } from './extract.mjs';
import { checkLines, checkTotals, lowConfidencePaths, sha256Hex } from './validation.mjs';
import { matchParty, rankSkus } from './fuzzy.mjs';

export const MAX_BYTES = 10 * 1024 * 1024;
export const ALLOWED_MIME = ['image/jpeg', 'image/png', 'image/webp'];
export const MAX_PAGES = 6;
const UPLOAD_ROLES = ['admin', 'manager', 'billdesk'];
const MAX_PARTIES = 2000, MAX_ITEMS = 5000;
const RATE_WINDOW_MS = 60 * 1000;
const MAX_REQ_PER_MIN = 20;
const rateBuckets = new Map();
export function checkRateLimit(key, nowMs, limit = MAX_REQ_PER_MIN) {
  const now = nowMs || Date.now();
  const prev = (rateBuckets.get(key) || []).filter(ts => now - ts < RATE_WINDOW_MS);
  if (prev.length >= limit) { rateBuckets.set(key, prev); return { ok: false, remaining: 0 }; }
  prev.push(now);
  rateBuckets.set(key, prev);
  return { ok: true, remaining: limit - prev.length };
}

/** CORS: any web page may call the reader. Safe because every request must carry the signed-in
 * user's ID token (no cookies), and the reader then checks membership and role. */
export function corsHeaders() {
  return {
    'access-control-allow-origin': '*',
    'access-control-allow-headers': 'authorization, content-type, x-oid, x-sha256',
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-max-age': '600',
  };
}

const json = (obj, status = 200) => new Response(JSON.stringify(obj), {
  status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
});

export default {
  fetch(request, env) {
    return handle(request, env, {
      fetchFn: fetch,
      getJwks: () => fetchGoogleJwks(fetch),
      now: () => Date.now(),
    });
  },
};

/** The request handler, with its outside dependencies passed in so it can be tested. */
export async function handle(request, env, deps) {
  const cors = corsHeaders();
  const url = new URL(request.url);
  if (request.method === 'GET' && url.pathname === '/v1/health') {
    return new Response(JSON.stringify({ ok: true, service: 'stockbill-idp', version: '14', originAllowed: true }), {
      status: 200, headers: { ...cors, 'content-type': 'application/json', 'cache-control': 'no-store' },
    });
  }
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  const res = await route(request, env, deps);
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(cors)) headers.set(k, v);
  return new Response(res.body, { status: res.status, headers });
}

async function route(request, env, deps) {
  const url = new URL(request.url);
  if (request.method === 'POST' && url.pathname === '/v1/accept-licence') return handleAcceptLicence(request, env, deps);
  if (request.method === 'POST' && url.pathname === '/v1/upload') return handleUpload(request, env, deps);
  if (request.method !== 'POST' || url.pathname !== '/v1/extract') return json({ error: 'not found' }, 404);

  const auth = request.headers.get('authorization') || '';
  if (!auth.startsWith('Bearer ')) return json({ error: 'sign in required' }, 401);
  const idToken = auth.slice(7);

  let who;
  try {
    who = await verifyFirebaseIdToken(idToken, { projectId: env.PROJECT_ID, getJwks: deps.getJwks, now: deps.now() });
  } catch {
    return json({ error: 'your session has expired, sign in again' }, 401);
  }

  const rl = checkRateLimit(who.uid || 'anon', deps.now());
  if (!rl.ok) return json({ error: 'Too many invoice reading requests. Please wait a minute and try again.' }, 429);

  let body;
  try { body = await request.json(); } catch { return json({ error: 'request is not valid JSON' }, 400); }
  const { oid, r2Key, mimeType, masters = {}, aliases = {} } = body || {};

  // Pages: a list of pictures, one per page (a PDF). A single picture is still accepted.
  const pagesIn = Array.isArray(body?.pages) ? body.pages : (typeof body?.imageBase64 === 'string' ? [body.imageBase64] : null);
  const pageTexts = Array.isArray(body?.pageTexts) ? body.pageTexts : [];
  const direct = pagesIn !== null;

  if (typeof oid !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(oid)) return json({ error: 'bad organisation' }, 400);
  if (!direct && (typeof r2Key !== 'string' || !r2Key.startsWith(`orgs/${oid}/`) || r2Key.includes('..'))) {
    return json({ error: 'that file does not belong to this organisation' }, 403);
  }
  if (!ALLOWED_MIME.includes(mimeType)) return json({ error: 'unsupported file type (JPG, PNG or WebP)' }, 415);
  if (!direct && !(body?.sizeBytes > 0 && body.sizeBytes <= MAX_BYTES)) return json({ error: 'file is too large (10 MB limit)' }, 413);
  if (direct && (pagesIn.length < 1 || pagesIn.length > MAX_PAGES)) {
    return json({ error: `send between 1 and ${MAX_PAGES} pages` }, 400);
  }
  if ((masters.parties || []).length > MAX_PARTIES || (masters.items || []).length > MAX_ITEMS) {
    return json({ error: 'masters list is too long' }, 413);
  }

  const member = await membershipFor({ projectId: env.PROJECT_ID, oid, uid: who.uid, idToken, fetchFn: deps.fetchFn });
  if (member.error) return json({ error: member.error === 'not a member' ? 'you are not a member of this organisation' : member.error }, 403);
  if (!UPLOAD_ROLES.includes(member.role)) return json({ error: 'your role cannot process vouchers' }, 403);

  // Read each page. A page that cannot be read stops the whole invoice, so nothing partial is saved.
  let pageBytes = [];
  if (direct) {
    for (let i = 0; i < pagesIn.length; i++) {
      const b = base64ToBytes(pagesIn[i]);
      if (!b) return json({ error: `page ${i + 1} is not valid image data` }, 400);
      if (b.byteLength > OCR_MAX_BYTES) return json({ error: `page ${i + 1} is too large for OCR (3 MB limit). Resize it and upload again.` }, 413);
      pageBytes.push(b);
    }
  } else {
    if (!env.DOCS) return json({ error: 'stored files are not enabled; send the image directly' }, 400);
    const obj = await env.DOCS.get(r2Key);
    if (!obj) return json({ error: 'file not found' }, 404);
    const b = await obj.arrayBuffer();
    if (b.byteLength > OCR_MAX_BYTES) return json({ error: 'image is too large for OCR (3 MB limit). Resize it and upload again.' }, 413);
    pageBytes.push(b);
  }

  // Filter out standalone e-Way Bill pages when Tax Invoice pages are present, and combine
  // multi-page digital PDF text into ONE fast LLM call so Page 1 items & Page 2 HSN/totals stay unified.
  let rawPages = [];
  const cleanTexts = pageBytes.map((_, i) => (typeof pageTexts[i] === 'string' ? pageTexts[i].trim() : ''));
  const nonEwbIdx = cleanTexts
    .map((t, i) => ({ t, i }))
    .filter(x => !isEwayBillText(x.t));
  const activeIdx = nonEwbIdx.length ? nonEwbIdx.map(x => x.i) : pageBytes.map((_, i) => i);
  const allActiveDigital = activeIdx.length > 0 && activeIdx.every(i => cleanTexts[i].length >= 60);

  if (allActiveDigital && activeIdx.length > 1) {
    const combinedText = activeIdx.map((idx, n) => `--- PAGE ${n + 1} ---\n${cleanTexts[idx]}`).join('\n\n');
    try {
      const raw = await runTextExtraction(env.AI, combinedText);
      rawPages = [parseModelJson(raw)];
    } catch (err) {
      const detail = String((err && err.message) || err).slice(0, 300);
      const hint = /5016|agree/i.test(detail)
        ? 'The model licence has not been accepted yet. The account holder accepts it once in Cloudflare Workers AI Playground.'
        : undefined;
      return json({ status: 'failed', error: 'The reading service could not read this page', detail, hint }, 503);
    }
  } else {
    // Read active pages in parallel so multi-page scanned PDFs finish in the time of a single page.
    const pageResults = await Promise.all(activeIdx.map(async (origIdx) => {
      let raw;
      try {
        raw = await runVision(env.AI, pageBytes[origIdx], mimeType, cleanTexts[origIdx] || undefined);
      } catch (err) {
        const detail = String((err && err.message) || err).slice(0, 300);
        const hint = /5016|agree/i.test(detail)
          ? 'The model licence has not been accepted yet. The account holder accepts it once in Cloudflare Workers AI Playground.'
          : undefined;
        return { errorResponse: json({ status: 'failed', error: 'The reading service could not read this page', detail, hint }, 503) };
      }
      try {
        return { parsed: parseModelJson(raw) };
      } catch {
        return { errorResponse: json({ status: 'failed', error: `OCR output could not be read (page ${origIdx + 1})` }, 422) };
      }
    }));

    const goodPages = pageResults.filter(r => r.parsed).map(r => r.parsed);
    const failed = pageResults.find(r => r.errorResponse);
    // If all pages failed or none extracted items, return the real error; otherwise keep valid pages
    if (failed && !goodPages.some(p => Array.isArray(p.lines) && p.lines.length > 0)) {
      return failed.errorResponse;
    }
    rawPages = goodPages;
  }

  // Combine the pages, then run the full checks on the whole invoice.
  const merged = mergeRawPages(rawPages);
  const v = validateExtraction(merged);
  if (!v.ok) return json({ status: 'failed', error: 'OCR output did not match the expected layout', errors: v.errors }, 422);
  const x = v.value;
  const discrepancies = [
    ...checkLines(x.lines, x.header.gstin, x.header.placeOfSupplyCode, x.header.date),
    ...checkTotals(x.lines, x.totals),
  ];
  const party = matchParty({ name: x.header.partyName, gstin: x.header.gstin }, masters.parties || []);
  const lineMatches = x.lines.map(l => ({
    description: l.description,
    candidates: rankSkus(l.description, masters.items || [], aliases, 3),
  }));

  return json({
    status: 'needs_review',
    classification: x.classification,
    header: x.header,
    lines: x.lines,
    totals: x.totals,
    payment: x.payment,
    fieldConfidence: v.fieldConfidence,
    lowConfidence: lowConfidencePaths(v.fieldConfidence),
    missing: v.missing,
    discrepancies,
    matches: { party, lines: lineMatches },
    rawModelOutput: merged,
    pagesRead: rawPages.length,
    memberRole: member.role,
  });
}

/**
 * POST /v1/upload: stores the raw file in R2 under the organisation's own path.
 * Headers: authorization (Bearer ID token), x-oid, x-sha256 (client-computed), content-type (the file type).
 * The Worker recomputes the hash and refuses a mismatch. An existing copy is a duplicate (409).
 */
async function handleUpload(request, env, deps) {
  const auth = request.headers.get('authorization') || '';
  if (!auth.startsWith('Bearer ')) return json({ error: 'sign in required' }, 401);
  const idToken = auth.slice(7);
  let who;
  try {
    who = await verifyFirebaseIdToken(idToken, { projectId: env.PROJECT_ID, getJwks: deps.getJwks, now: deps.now() });
  } catch {
    return json({ error: 'your session has expired, sign in again' }, 401);
  }
  const oid = request.headers.get('x-oid') || '';
  const mimeType = (request.headers.get('content-type') || '').split(';')[0].trim();
  const declared = (request.headers.get('x-sha256') || '').toLowerCase();
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(oid)) return json({ error: 'bad organisation' }, 400);
  if (!ALLOWED_MIME.includes(mimeType)) return json({ error: 'unsupported file type (JPG, PNG or WebP)' }, 415);
  if (!/^[0-9a-f]{64}$/.test(declared)) return json({ error: 'missing file fingerprint' }, 400);

  const bytes = await request.arrayBuffer();
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_BYTES) return json({ error: 'file is empty or too large (10 MB limit)' }, 413);
  if ((await sha256Hex(bytes)) !== declared) return json({ error: 'file does not match its fingerprint, upload again' }, 400);

  const member = await membershipFor({ projectId: env.PROJECT_ID, oid, uid: who.uid, idToken, fetchFn: deps.fetchFn });
  if (member.error) return json({ error: member.error === 'not a member' ? 'you are not a member of this organisation' : member.error }, 403);
  if (!UPLOAD_ROLES.includes(member.role)) return json({ error: 'your role cannot upload vouchers' }, 403);

  // No storage bucket configured: the file is verified and not kept. Duplicates are checked in Firestore.
  if (!env.DOCS) return json({ status: 'hash_only', sha256: declared, sizeBytes: bytes.byteLength }, 201);

  const r2Key = `orgs/${oid}/docs/${declared}`;
  if (await env.DOCS.head(r2Key)) return json({ error: 'this exact file was already uploaded', duplicate: true, r2Key }, 409);
  await env.DOCS.put(r2Key, bytes, { httpMetadata: { contentType: mimeType } });
  return json({ status: 'stored', r2Key, sha256: declared, sizeBytes: bytes.byteLength }, 201);
}

/**
 * POST /v1/accept-licence: the platform owner accepts the vision model's licence once.
 * Sends the one-time prompt "agree" to the model, as Cloudflare requires. Only the platform owner may call it.
 */
async function handleAcceptLicence(request, env, deps) {
  const auth = request.headers.get('authorization') || '';
  if (!auth.startsWith('Bearer ')) return json({ error: 'sign in required' }, 401);
  const idToken = auth.slice(7);
  let who;
  try {
    who = await verifyFirebaseIdToken(idToken, { projectId: env.PROJECT_ID, getJwks: deps.getJwks, now: deps.now() });
  } catch {
    return json({ error: 'your session has expired, sign in again' }, 401);
  }
  const url = `https://firestore.googleapis.com/v1/projects/${env.PROJECT_ID}/databases/(default)/documents/platform/${encodeURIComponent(who.uid)}`;
  const res = await deps.fetchFn(url, { headers: { authorization: `Bearer ${idToken}` } });
  if (!res.ok) return json({ error: 'only the platform owner can accept the model licence' }, 403);
  try {
    const out = await env.AI.run(VISION_MODEL, { prompt: 'agree', max_tokens: 10 });
    return json({ status: 'accepted', reply: replyText(out).slice(0, 100) }, 200);
  } catch (err) {
    return json({ status: 'failed', detail: String((err && err.message) || err).slice(0, 300) }, 503);
  }
}
