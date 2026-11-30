// Cloudflare Worker: POST /v1/extract
// Checks the signed-in user, their membership and role, the file location and type, then runs OCR and matching.
// It returns a proposal for review. It writes nothing to Firestore.
// Bindings: env.AI (Workers AI), env.DOCS (R2 bucket), env.PROJECT_ID (Firebase project ID, a plain string).
import { verifyFirebaseIdToken, fetchGoogleJwks, membershipFor } from './auth.mjs';
import { validateExtraction, runVision, parseModelJson, OCR_MAX_BYTES, base64ToBytes, mergeRawPages } from './extract.mjs';
import { checkLines, checkTotals, lowConfidencePaths } from './validation.mjs';
import { matchParty, rankSkus } from './fuzzy.mjs';
import { sha256Hex } from './validation.mjs';

export const MAX_BYTES = 10 * 1024 * 1024;
export const ALLOWED_MIME = ['image/jpeg', 'image/png', 'image/webp'];
export const MAX_PAGES = 6;
const UPLOAD_ROLES = ['admin', 'manager', 'billdesk'];
const MAX_PARTIES = 2000, MAX_ITEMS = 5000;

const json = (obj, status = 200) => new Response(JSON.stringify(obj), {
  status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
});

// The allowed-address list lives in the database (meta/idp), changed by the platform owner in the app.
// It's read without a sign-in (the document holds only addresses), cached for 5 minutes,
// and falls back to ALLOWED_ORIGINS in wrangler.toml if the database can't be reached.
const ORIGIN_CACHE_MS = 5 * 60 * 1000;
let originCache = null; // { list, at }
let originSource = 'none'; // 'database' or 'fallback': shown by the health check

export function resetOriginCache() { originCache = null; originSource = 'none'; }

export function parseOriginsDoc(doc) {
  const values = doc?.fields?.origins?.arrayValue?.values ?? [];
  return values.map(v => v?.stringValue).filter(x => typeof x === 'string' && /^https:\/\/[a-z0-9.-]+$/.test(x));
}

export async function allowedOrigins(env, deps) {
  const now = deps.now();
  if (originCache && now - originCache.at < ORIGIN_CACHE_MS) return originCache.list;
  const fallback = String(env.ALLOWED_ORIGINS || '').split(',').map(x => x.trim()).filter(Boolean);
  try {
    // Google's Firestore service refuses unregistered callers unless a key is given. The key is public
    // (it is already in the app's own configuration), so it is safe here.
    const key = env.FIREBASE_API_KEY ? `?key=${encodeURIComponent(env.FIREBASE_API_KEY)}` : '';
    const url = `https://firestore.googleapis.com/v1/projects/${env.PROJECT_ID}/databases/(default)/documents/meta/idp${key}`;
    const res = await deps.fetchFn(url);
    if (res.ok) {
      const list = [...new Set([...parseOriginsDoc(await res.json()), ...fallback])];
      originCache = { list, at: now }; // cached only after a successful read
      originSource = 'database';
      return list;
    }
    originSource = 'fallback';
  } catch {
    originSource = 'fallback';
    // unreachable: fall through to the fallback, which is NOT cached so the next request retries
  }
  return fallback;
}

/** CORS: only the listed addresses may call the Worker from a browser. */
export function corsHeaders(origin, allowed) {
  if (!origin || !allowed.includes(origin)) return {};
  return {
    'access-control-allow-origin': origin,
    'access-control-allow-headers': 'authorization, content-type',
    'access-control-allow-methods': 'POST, OPTIONS',
    'access-control-max-age': '600',
    vary: 'origin',
  };
}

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
  const allowed = await allowedOrigins(env, deps);
  const origin = request.headers.get('origin');
  const cors = corsHeaders(origin, allowed);
  // Health check: no sign-in, no personal data. Lets the app say exactly what is wrong.
  if (request.method === 'GET' && new URL(request.url).pathname === '/v1/health') {
    return new Response(JSON.stringify({ ok: true, service: 'stockbill-idp', version: '3', originAllowed: !!origin && allowed.includes(origin), addressListFrom: originSource }), {
      status: 200, headers: { ...cors, 'content-type': 'application/json', 'cache-control': 'no-store' },
    });
  }
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  // Health check: open in the app to see whether the service is running and whether this address is allowed.
  if (request.method === 'GET' && new URL(request.url).pathname === '/v1/health') {
    return new Response(JSON.stringify({
      ok: true,
      originAllowed: !!origin && allowed.includes(origin),
      checkedAt: new Date(deps.now()).toISOString(),
    }), { status: 200, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...cors } });
  }
  const res = await route(request, env, deps);
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(cors)) headers.set(k, v);
  return new Response(res.body, { status: res.status, headers });
}

async function route(request, env, deps) {
  const url = new URL(request.url);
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

  let body;
  try { body = await request.json(); } catch { return json({ error: 'request is not valid JSON' }, 400); }
  const { oid, r2Key, mimeType, masters = {}, aliases = {} } = body || {};
  // Direct mode: the photo is sent in the request as base64 and is not stored anywhere (no R2 needed).
  // Pages: a list of pictures, one per page (a PDF). A single picture is still accepted.
  const pagesIn = Array.isArray(body?.pages) ? body.pages : (typeof body?.imageBase64 === 'string' ? [body.imageBase64] : null);
  const direct = pagesIn !== null;
  const sizeBytes = direct ? undefined : body?.sizeBytes;

  if (typeof oid !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(oid)) return json({ error: 'bad organisation' }, 400);
  if (!direct && (typeof r2Key !== 'string' || !r2Key.startsWith(`orgs/${oid}/`) || r2Key.includes('..'))) {
    return json({ error: 'that file does not belong to this organisation' }, 403);
  }
  if (!ALLOWED_MIME.includes(mimeType)) return json({ error: 'unsupported file type (JPG, PNG or WebP)' }, 415);
  if (!direct && !(sizeBytes > 0 && sizeBytes <= MAX_BYTES)) return json({ error: 'file is too large (10 MB limit)' }, 413);
  if (direct && (pagesIn.length < 1 || pagesIn.length > MAX_PAGES)) {
    return json({ error: `send between 1 and ${MAX_PAGES} pages` }, 400);
  }
  if ((masters.parties || []).length > MAX_PARTIES || (masters.items || []).length > MAX_ITEMS) {
    return json({ error: 'masters list is too long' }, 413);
  }

  const member = await membershipFor({ projectId: env.PROJECT_ID, oid, uid: who.uid, idToken, fetchFn: deps.fetchFn });
  if (member.error) return json({ error: member.error === 'not a member' ? 'you are not a member of this organisation' : member.error }, 403);
  if (!UPLOAD_ROLES.includes(member.role)) return json({ error: 'your role cannot process vouchers' }, 403);

  // Pages to read: the direct pictures, or the one stored file.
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

  // Read each page. A page that cannot be read stops the whole invoice, so nothing partial is saved.
  const rawPages = [];
  for (let i = 0; i < pageBytes.length; i++) {
    let raw;
    try {
      raw = await runVision(env.AI, pageBytes[i], mimeType);
    } catch {
      return json({ status: 'failed', error: 'OCR service is busy, try again shortly' }, 503);
    }
    try {
      rawPages.push(parseModelJson(raw));
    } catch {
      return json({ status: 'failed', error: `OCR output could not be read (page ${i + 1})` }, 422);
    }
  }

  // Combine the pages, then run the full checks on the whole invoice.
  const merged = mergeRawPages(rawPages);
  const v = validateExtraction(merged);
  if (!v.ok) return json({ status: 'failed', error: 'OCR output did not match the expected layout', errors: v.errors }, 422);
  const parsed = merged;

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
    discrepancies,
    matches: { party, lines: lineMatches },
    rawModelOutput: parsed,
    pagesRead: rawPages.length,
    memberRole: member.role,
  });
}

/**
 * POST /v1/upload: stores the raw file in R2 under the organisation's own path.
 * Headers: authorization (Bearer ID token), x-oid, x-sha256 (client-computed), content-type (the file type).
 * The Worker recomputes the hash, so a wrong hash is refused. An existing copy is a duplicate (409).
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
