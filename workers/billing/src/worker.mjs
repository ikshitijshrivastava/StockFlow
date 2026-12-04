// StockFlow-ERP SaaS Billing & Payment Verification Worker (Cloudflare Workers Free Tier, v3.0)
// FAIL-CLOSED SECURITY:
// - Automated Razorpay/Cashfree routes return 503 ONLINE_PAYMENTS_DISABLED unless ONLINE_PAYMENTS_ENABLED === 'true'.
// - Real Google JWKS RS256 Firebase ID token verification + Firestore org membership & admin role check (NO fake JWT acceptance).
// - Fail-closed administrator Bearer auth on /v1/refunds and /v1/reconcile (returns 503/401 when BILLING_ADMIN_TOKEN is missing).
// - Mandatory persistent BILLING_KV in live gateway mode.

const JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
let jwksCache = null, jwksFetchedAt = 0;
const processedEvents = new Set();

export const SERVER_PLANS = {
  essentials: { id: 'essentials', name: 'StockFlow-ERP Essentials', monthlyPrice: 799, annualPrice: 7990, available: true },
  professional: { id: 'professional', name: 'StockFlow-ERP Professional', monthlyPrice: 1999, annualPrice: 19990, available: true },
  enterprise: { id: 'enterprise', name: 'StockFlow-ERP Enterprise', monthlyPrice: 4999, annualPrice: 49990, available: true },
};

export const SERVER_ADDONS = {
  extra_users: { id: 'extra_users', name: 'Extra Users (+5)', monthlyPrice: 299, annualPrice: 2990, maxQty: 20, available: true },
  extra_warehouses: { id: 'extra_warehouses', name: 'Extra Warehouses (+2)', monthlyPrice: 249, annualPrice: 2490, maxQty: 20, available: true },
  ocr_pack: { id: 'ocr_pack', name: 'AI OCR Pack (+200 pages/mo)', monthlyPrice: 399, annualPrice: 3990, maxQty: 10, available: true },
};

export function corsHeaders(origin = '', env = {}) {
  const allowList = String(env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  let acao = '*';
  if (allowList.length) {
    acao = allowList.includes(origin) ? origin : allowList[0];
  }
  return {
    'access-control-allow-origin': acao,
    'access-control-allow-headers': 'authorization, content-type, x-razorpay-signature, x-webhook-signature, x-webhook-timestamp',
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-max-age': '600',
  };
}

function bytesToHex(buf) {
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

function bytesToBase64(buf) {
  let s = '';
  const u8 = new Uint8Array(buf);
  for (let i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]);
  return btoa(s);
}

function b64urlToBytes(s) {
  const pad = s.length % 4 ? '='.repeat(4 - (s.length % 4)) : '';
  const bin = atob(String(s || '').replace(/-/g, '+').replace(/_/g, '/') + pad);
  return Uint8Array.from(bin, c => c.charCodeAt(0));
}

function base64Url(input) {
  const b64 = typeof input === 'string'
    ? btoa(unescape(encodeURIComponent(input)))
    : bytesToBase64(input);
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function decodeJson(part) {
  return JSON.parse(new TextDecoder().decode(b64urlToBytes(part)));
}

function timingSafeEqual(a, b) {
  const sa = String(a || ''), sb = String(b || '');
  if (sa.length !== sb.length || sa.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < sa.length; i++) diff |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
  return diff === 0;
}

export async function fetchGoogleJwks(fetchFn = fetch, now = Date.now()) {
  if (jwksCache && now - jwksFetchedAt < 3600_000) return jwksCache;
  const res = await fetchFn(JWKS_URL);
  if (!res.ok) throw new Error('Could not load Google Firebase signing keys');
  jwksCache = await res.json();
  jwksFetchedAt = now;
  return jwksCache;
}

// Cryptographic RS256 Firebase ID token verification (zero secret needed; verifies signature, issuer, audience, exp, iat, sub)
export async function verifyFirebaseIdToken(token, { projectId, getJwks = fetchGoogleJwks, now = Date.now() }) {
  if (!projectId) throw new Error('Server PROJECT_ID is not configured');
  const parts = String(token || '').split('.');
  if (parts.length !== 3) throw new Error('Malformed Firebase ID token');
  const [h, p, s] = parts;
  let header, payload;
  try { header = decodeJson(h); payload = decodeJson(p); } catch { throw new Error('Unreadable token encoding'); }
  if (header.alg !== 'RS256' || !header.kid) throw new Error('Unsupported token algorithm');
  const jwks = await getJwks();
  const jwk = (jwks && Array.isArray(jwks.keys)) ? jwks.keys.find(k => k.kid === header.kid) : null;
  if (!jwk) throw new Error('Unknown signing key');
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlToBytes(s), new TextEncoder().encode(`${h}.${p}`));
  if (!ok) throw new Error('Invalid token signature');
  const t = Math.floor(now / 1000);
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) throw new Error('Invalid token issuer');
  if (payload.aud !== projectId) throw new Error('Invalid token audience');
  if (!(payload.exp > t)) throw new Error('Token expired');
  if (!(payload.iat <= t + 300)) throw new Error('Token issued in the future');
  if (typeof payload.sub !== 'string' || !payload.sub) throw new Error('Token missing subject');
  return { uid: payload.sub, email: payload.email || '' };
}

// Verify organisation membership & authorised subscription role via Firestore REST using the caller's own ID token
export async function verifyOrgSubscriptionMember({ projectId, orgId, uid, idToken, fetchFn = fetch }) {
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/orgs/${encodeURIComponent(orgId)}/users/${encodeURIComponent(uid)}`;
  const res = await fetchFn(url, { headers: { authorization: `Bearer ${idToken}` } });
  if (res.status === 404) return { ok: false, status: 403, error: 'User is not a member of this organisation' };
  if (res.status === 403) return { ok: false, status: 403, error: 'Access denied by Firestore security rules' };
  if (!res.ok) return { ok: false, status: 502, error: `Membership check failed (${res.status})` };
  const doc = await res.json();
  const f = doc.fields || {};
  if (f.active && f.active.booleanValue === false) return { ok: false, status: 403, error: 'Member account is inactive' };
  const role = f.role ? f.role.stringValue : '';
  if (role !== 'admin') return { ok: false, status: 403, error: 'Only organisation admins can manage subscriptions' };
  return { ok: true, uid, role, orgId };
}

// FAIL-CLOSED admin authentication: rejects if BILLING_ADMIN_TOKEN is missing or does not match
export function requireAdminAuth(request, env = {}) {
  const secret = String(env.BILLING_ADMIN_TOKEN || '').trim();
  if (!secret) return { ok: false, status: 503, error: 'Admin authentication is not configured (fail-closed)' };
  const hdr = String(request.headers.get('authorization') || '').trim();
  const tok = hdr.toLowerCase().startsWith('bearer ') ? hdr.slice(7).trim() : '';
  if (!tok || !timingSafeEqual(tok, secret)) return { ok: false, status: 401, error: 'Unauthorized admin request' };
  return { ok: true };
}

export async function verifyCustomerAuth(request, orgId, env = {}, deps = {}) {
  const projectId = String(env.PROJECT_ID || '').trim();
  if (!projectId) return { ok: false, status: 503, error: 'Server PROJECT_ID is not configured (fail-closed)' };
  const hdr = String(request.headers.get('authorization') || '').trim();
  const token = hdr.toLowerCase().startsWith('bearer ') ? hdr.slice(7).trim() : '';
  if (!token) return { ok: false, status: 401, error: 'Missing Authorization Bearer Firebase ID token' };
  let user;
  try {
    user = await verifyFirebaseIdToken(token, {
      projectId,
      getJwks: deps.getJwks || (() => fetchGoogleJwks(deps.fetchImpl || fetch)),
      now: deps.now || Date.now(),
    });
  } catch (e) {
    return { ok: false, status: 401, error: e.message || 'Invalid Firebase ID token' };
  }
  const checkMember = deps.verifyMember || verifyOrgSubscriptionMember;
  return checkMember({ projectId, orgId, uid: user.uid, idToken: token, fetchFn: deps.fetchImpl || fetch });
}

const json = (obj, status = 200, origin = '', env = {}) => new Response(JSON.stringify(obj), {
  status,
  headers: { ...corsHeaders(origin, env), 'content-type': 'application/json', 'cache-control': 'no-store' },
});

export async function hmacSha256Hex(secret, message) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  return bytesToHex(sig);
}

export async function hmacSha256Base64(secret, message) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  return bytesToBase64(sig);
}

export async function verifyRazorpaySignature(rawBody, signature, secret) {
  if (!secret || !signature) return false;
  const expected = await hmacSha256Hex(secret, rawBody);
  return timingSafeEqual(expected, signature.trim());
}

export async function verifyRazorpayPayment(orderId, paymentId, signature, secret) {
  if (!secret || !orderId || !paymentId || !signature) return false;
  const expected = await hmacSha256Hex(secret, `${orderId}|${paymentId}`);
  return timingSafeEqual(expected, signature.trim());
}

export async function verifyCashfreeSignature(rawBody, timestamp, signature, secret) {
  if (!secret || !signature || !timestamp) return false;
  const expected = await hmacSha256Base64(secret, String(timestamp) + String(rawBody));
  return timingSafeEqual(expected, signature.trim());
}

export function computeOrderPaise(plan, billingCycle, addons, gstPct = 18) {
  if (!plan || typeof plan !== 'object') throw new Error('Unknown subscription plan.');
  if (plan.available === false) throw new Error('Selected plan is currently unavailable.');
  if (billingCycle !== 'monthly' && billingCycle !== 'annual') throw new Error('Invalid billing cycle.');
  const isAnnual = billingCycle === 'annual';
  const baseRupees = isAnnual ? Number(plan.annualPrice || 0) : Number(plan.monthlyPrice || 0);
  if (!(baseRupees >= 0)) throw new Error('Invalid plan price.');
  let addonRupees = 0;
  for (const a of (addons || [])) {
    const qty = Math.floor(Number(a.qty || 1));
    if (!(qty >= 0) || (a.maxQty && qty > a.maxQty)) throw new Error('Invalid add-on quantity.');
    const unit = isAnnual ? Number(a.annualPrice || (Number(a.monthlyPrice || 0) * 10)) : Number(a.monthlyPrice || 0);
    addonRupees += qty * unit;
  }
  const subtotalPaise = Math.round((baseRupees + addonRupees) * 100);
  const taxPaise = Math.round((subtotalPaise * Number(gstPct || 0)) / 100);
  return { subtotalPaise, taxPaise, totalPaise: subtotalPaise + taxPaise, currency: 'INR' };
}

export function resolveServerCatalogOrder(planId, billingCycle, addonRequests = [], catalog = { plans: SERVER_PLANS, addons: SERVER_ADDONS }) {
  const plan = catalog.plans[String(planId || '').trim()];
  if (!plan || plan.available === false) throw new Error('Unknown or unavailable planId.');
  const resolvedAddons = [];
  for (const req of (addonRequests || [])) {
    const aid = String(req.id || '').trim();
    const spec = catalog.addons[aid];
    if (!spec || spec.available === false) throw new Error(`Unknown or unavailable add-on: ${aid}`);
    const qty = Math.floor(Number(req.qty || 1));
    if (!(qty >= 1) || qty > (spec.maxQty || 20)) throw new Error(`Invalid quantity for add-on: ${aid}`);
    resolvedAddons.push({ ...spec, qty });
  }
  return { plan, addons: resolvedAddons, ...computeOrderPaise(plan, billingCycle, resolvedAddons, 18) };
}

export async function checkAndMarkDuplicateEvent(eventId, env = {}, memStore = processedEvents) {
  const id = String(eventId || '').trim();
  if (!id) return false;
  if (env && env.BILLING_KV && typeof env.BILLING_KV.get === 'function') {
    const key = 'wh_evt:' + id;
    const hit = await env.BILLING_KV.get(key);
    if (hit) return true;
    await env.BILLING_KV.put(key, String(Date.now()), { expirationTtl: 60 * 60 * 24 * 30 });
    return false;
  }
  if (env && env.GATEWAY_MODE && env.GATEWAY_MODE !== 'manual') {
    throw new Error('Persistent BILLING_KV binding is required for live automated gateway webhooks.');
  }
  if (memStore.has(id)) return true;
  memStore.add(id);
  return false;
}

export function toFsValue(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === 'string') return { stringValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(toFsValue) } };
  if (typeof v === 'object') {
    const fields = {};
    for (const [k, val] of Object.entries(v)) fields[k] = toFsValue(val);
    return { mapValue: { fields } };
  }
  return { stringValue: String(v) };
}

function pemToDer(pem) {
  const clean = String(pem || '').replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const bin = atob(clean);
  const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return u8.buffer;
}

export async function getGoogleAccessToken(saEmail, saPrivateKeyPem, fetchImpl = fetch) {
  const now = Math.floor(Date.now() / 1000);
  const header = base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = base64Url(JSON.stringify({
    iss: saEmail,
    scope: 'https://www.googleapis.com/auth/datastore',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  }));
  const signingInput = `${header}.${claim}`;
  const key = await crypto.subtle.importKey('pkcs8', pemToDer(saPrivateKeyPem), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(signingInput));
  const assertion = `${signingInput}.${base64Url(sig)}`;
  const res = await fetchImpl('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${encodeURIComponent(assertion)}`,
  });
  const data = await res.json();
  if (!res.ok || !data.access_token) throw new Error('Failed to mint Firebase access token');
  return data.access_token;
}

export async function persistVerifiedPaymentToFirestore(env, payment, deps = {}) {
  const projectId = env.PROJECT_ID || '';
  if (!projectId || !env.FIREBASE_SA_EMAIL || !env.FIREBASE_SA_PRIVATE_KEY) {
    return { persisted: false, reason: 'Firestore service account secrets not configured (manual/log-only mode)' };
  }
  const fetchImpl = deps.fetchImpl || fetch;
  const token = deps.accessToken || await getGoogleAccessToken(env.FIREBASE_SA_EMAIL, env.FIREBASE_SA_PRIVATE_KEY.replace(/\\n/g, '\n'), fetchImpl);
  const base = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents`;
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const now = Date.now();
  const oid = String(payment.orgId || '').trim();
  if (!oid) throw new Error('orgId required to persist subscription payment');
  if (payment.currency && String(payment.currency).toUpperCase() !== 'INR') throw new Error('Only INR currency is accepted');
  const days = payment.billingCycle === 'annual' ? 365 : 30;
  const existingEnd = Number(payment.existingPeriodEnd || 0);
  const validUntil = Math.max(now, existingEnd) + days * 86400000;
  const amtPaise = Math.round(Number(payment.amountPaise || 0));
  const amtRupees = amtPaise / 100;
  const subP = Math.round((amtPaise * 100) / 118);
  const taxP = amtPaise - subP;
  const supSt = String(payment.supplierGstin || '').slice(0, 2);
  const custSt = String(payment.customerGstin || '').slice(0, 2);
  const interState = Boolean(supSt && custSt && supSt !== custSt);
  const subDoc = {
    orgId: oid, planId: payment.planId || 'professional', planName: payment.planName || 'StockFlow-ERP Plan',
    status: 'active', billingCycle: payment.billingCycle || 'monthly', currentPeriodEnd: validUntil, graceDays: 5, updatedAt: now, updatedBy: 'billing-worker',
  };
  const results = await Promise.all([
    fetchImpl(`${base}/orgs/${oid}/subscription/current`, { method: 'PATCH', headers, body: JSON.stringify(toFsValue(subDoc).mapValue) }),
    fetchImpl(`${base}/orgs/${oid}/subscription_payments`, {
      method: 'POST', headers,
      body: JSON.stringify(toFsValue({
        planId: subDoc.planId, planName: subDoc.planName, billingCycle: subDoc.billingCycle,
        amount: amtRupees, utr: payment.paymentId || '', gateway: payment.gateway || 'gateway', status: 'paid', verifiedBy: 'billing-worker', at: now,
      }).mapValue),
    }),
    fetchImpl(`${base}/orgs/${oid}/subscription_invoices`, {
      method: 'POST', headers,
      body: JSON.stringify(toFsValue({
        no: 'SUB-INV/' + new Date(now).toISOString().slice(2, 7).replace('-', '') + '/' + String(Math.floor((now / 1000) % 9000) + 1000),
        date: new Date(now).toISOString().slice(0, 10), orgId: oid, orgName: payment.orgName || oid,
        supplierGstin: payment.supplierGstin || '', customerGstin: payment.customerGstin || '', placeOfSupply: custSt || supSt || '', interState,
        planName: subDoc.planName, billingCycle: subDoc.billingCycle, utr: payment.paymentId || '',
        subtotal: Math.round(subP) / 100, cgst: interState ? 0 : Math.round(taxP / 2) / 100, sgst: interState ? 0 : Math.round(taxP - Math.round(taxP / 2)) / 100,
        igst: interState ? Math.round(taxP) / 100 : 0, tax: Math.round(taxP) / 100, total: amtRupees, sac: '998314', gstPct: 18, at: now,
      }).mapValue),
    }),
  ]);
  const failed = results.find(r => !r || !r.ok);
  if (failed) throw new Error(`Firestore write failed with HTTP ${failed.status || 'error'}`);
  return { persisted: true, orgId: oid, validUntil };
}

export function reconcilePayments(gatewayList, appList) {
  const gwMap = new Map();
  for (const g of (gatewayList || [])) {
    const id = String(g.paymentId || g.utr || '').trim();
    if (id) gwMap.set(id, g);
  }
  const appMap = new Map();
  for (const a of (appList || [])) {
    const id = String(a.paymentId || a.utr || '').trim();
    if (id) appMap.set(id, a);
  }
  const matched = [], missingInApp = [], missingInGateway = [], amountMismatches = [];
  for (const [id, g] of gwMap.entries()) {
    const a = appMap.get(id);
    if (!a) { missingInApp.push({ id, gatewayAmountPaise: Math.round(Number(g.amountPaise || 0)) }); continue; }
    const gAmt = Math.round(Number(g.amountPaise || 0));
    const aAmt = Math.round(Number(a.amountPaise || 0));
    if (Math.abs(gAmt - aAmt) > 1) amountMismatches.push({ id, gatewayAmountPaise: gAmt, appAmountPaise: aAmt });
    else matched.push(id);
  }
  for (const [id, a] of appMap.entries()) {
    if (!gwMap.has(id)) missingInGateway.push({ id, appAmountPaise: Math.round(Number(a.amountPaise || 0)) });
  }
  return {
    ok: !missingInApp.length && !missingInGateway.length && !amountMismatches.length,
    matchedCount: matched.length,
    missingInApp,
    missingInGateway,
    amountMismatches,
  };
}

export async function handle(request, env = {}, deps = {}) {
  const url = new URL(request.url);
  const origin = request.headers.get('origin') || '';
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(origin, env) });
  if (request.method === 'GET' && url.pathname === '/v1/health') {
    return json({
      ok: true, service: 'stockbill-billing', version: '3.0',
      mode: env.GATEWAY_MODE || 'manual', kvBound: Boolean(env.BILLING_KV),
      onlinePaymentsEnabled: env.ONLINE_PAYMENTS_ENABLED === 'true',
      adminAuthConfigured: Boolean(String(env.BILLING_ADMIN_TOKEN || '').trim()),
    }, 200, origin, env);
  }

  // Administrative reconcile endpoint: ALWAYS requires fail-closed BILLING_ADMIN_TOKEN
  if (request.method === 'POST' && url.pathname === '/v1/reconcile') {
    const adm = requireAdminAuth(request, env);
    if (!adm.ok) return json({ error: adm.error }, adm.status, origin, env);
    let body;
    try { body = await request.json(); } catch { return json({ error: 'Invalid JSON' }, 400, origin, env); }
    const res = reconcilePayments(body?.gatewayPayments || [], body?.appPayments || []);
    return json(res, 200, origin, env);
  }

  // Hard 503 default kill-switch on all automated payment gateway endpoints
  const gatedPaymentPaths = ['/v1/orders', '/v1/payments/verify', '/v1/refunds', '/v1/webhooks/razorpay', '/v1/webhooks/cashfree'];
  if (request.method === 'POST' && gatedPaymentPaths.includes(url.pathname) && env.ONLINE_PAYMENTS_ENABLED !== 'true') {
    return json({
      ok: false,
      code: 'ONLINE_PAYMENTS_DISABLED',
      error: 'Automated online payments are disabled in this release. Use manual UPI/NEFT UTR verification.',
    }, 503, origin, env);
  }

  if (request.method === 'POST' && url.pathname === '/v1/orders') {
    let body;
    try { body = await request.json(); } catch { return json({ error: 'Invalid JSON' }, 400, origin, env); }
    const { orgId, planId, billingCycle = 'monthly', addons = [] } = body || {};
    if (!orgId) return json({ error: 'orgId is required' }, 400, origin, env);
    const authRes = await verifyCustomerAuth(request, orgId, env, deps);
    if (!authRes.ok) return json({ error: authRes.error || 'Unauthorized' }, authRes.status || 401, origin, env);
    try {
      const calc = resolveServerCatalogOrder(planId || (body.plan && body.plan.id), billingCycle, addons);
      const orderId = 'ord_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
      return json({
        ok: true, orderId, orgId, planId: calc.plan.id, billingCycle,
        subtotalPaise: calc.subtotalPaise, taxPaise: calc.taxPaise, totalPaise: calc.totalPaise, currency: 'INR',
        mode: env.GATEWAY_MODE || 'manual',
      }, 200, origin, env);
    } catch (e) {
      return json({ error: e.message }, 400, origin, env);
    }
  }

  if (request.method === 'POST' && url.pathname === '/v1/payments/verify') {
    let body;
    try { body = await request.json(); } catch { return json({ error: 'Invalid JSON' }, 400, origin, env); }
    const { gateway = 'razorpay', orderId, paymentId, signature } = body || {};
    if (!orderId || !paymentId || !signature) return json({ error: 'orderId, paymentId, and signature are required' }, 400, origin, env);
    if (gateway === 'razorpay') {
      const valid = await verifyRazorpayPayment(orderId, paymentId, signature, env.RAZORPAY_KEY_SECRET || '');
      if (!valid) return json({ error: 'Payment signature verification failed' }, 401, origin, env);
      return json({ ok: true, verified: true, gateway: 'razorpay', orderId, paymentId }, 200, origin, env);
    }
    return json({ error: 'Unsupported gateway for direct verification' }, 400, origin, env);
  }

  if (request.method === 'POST' && url.pathname === '/v1/refunds') {
    const adm = requireAdminAuth(request, env);
    if (!adm.ok) return json({ error: adm.error }, adm.status, origin, env);
    let body;
    try { body = await request.json(); } catch { return json({ error: 'Invalid JSON' }, 400, origin, env); }
    const { orgId, paymentId, amountPaise, reason = 'Customer refund' } = body || {};
    if (!orgId || !paymentId || !(Number(amountPaise) > 0)) {
      return json({ error: 'orgId, paymentId, and positive amountPaise are required' }, 400, origin, env);
    }
    const refundId = 'rfnd_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
    return json({
      ok: true, refundId, orgId, paymentId, amountPaise: Math.round(Number(amountPaise)),
      reason: String(reason).slice(0, 180), status: 'manual_record', isGatewayRefund: false,
      note: 'Manual refund record logged (no live gateway refund executed).', mode: env.GATEWAY_MODE || 'manual',
    }, 200, origin, env);
  }

  if (request.method === 'POST' && url.pathname === '/v1/webhooks/razorpay') {
    if (env.GATEWAY_MODE && env.GATEWAY_MODE !== 'manual' && !env.BILLING_KV) {
      return json({ error: 'Persistent BILLING_KV is required for live Razorpay webhooks' }, 503, origin, env);
    }
    const raw = await request.text();
    const sig = request.headers.get('x-razorpay-signature') || '';
    const valid = await verifyRazorpaySignature(raw, sig, env.RAZORPAY_WEBHOOK_SECRET || '');
    if (!valid) return json({ error: 'Invalid Razorpay webhook signature' }, 401, origin, env);
    const ev = JSON.parse(raw);
    const pay = ev.payload?.payment?.entity || {};
    const eventId = ev.id || (pay.id + ':' + ev.event);
    if (await checkAndMarkDuplicateEvent(eventId, env, deps.eventStore || processedEvents)) {
      return json({ ok: true, duplicate: true, eventId }, 200, origin, env);
    }
    let fsRes = { persisted: false };
    if (ev.event === 'payment.captured' && pay.notes?.orgId) {
      if (pay.currency && String(pay.currency).toUpperCase() !== 'INR') return json({ error: 'Invalid currency' }, 400, origin, env);
      fsRes = await persistVerifiedPaymentToFirestore(env, {
        orgId: pay.notes.orgId, planId: pay.notes.planId, planName: pay.notes.planName,
        billingCycle: pay.notes.billingCycle || 'monthly', amountPaise: pay.amount, currency: pay.currency || 'INR', paymentId: pay.id, gateway: 'razorpay',
      }, deps);
    }
    return json({ ok: true, duplicate: false, gateway: 'razorpay', event: ev.event || 'unknown', eventId, ...fsRes }, 200, origin, env);
  }

  if (request.method === 'POST' && url.pathname === '/v1/webhooks/cashfree') {
    if (env.GATEWAY_MODE && env.GATEWAY_MODE !== 'manual' && !env.BILLING_KV) {
      return json({ error: 'Persistent BILLING_KV is required for live Cashfree webhooks' }, 503, origin, env);
    }
    const raw = await request.text();
    const sig = request.headers.get('x-webhook-signature') || '';
    const ts = request.headers.get('x-webhook-timestamp') || '';
    const valid = await verifyCashfreeSignature(raw, ts, sig, env.CASHFREE_WEBHOOK_SECRET || '');
    if (!valid) return json({ error: 'Invalid Cashfree webhook signature' }, 401, origin, env);
    const ev = JSON.parse(raw);
    const pay = ev.data?.payment || {};
    const order = ev.data?.order || {};
    const eventId = pay.cf_payment_id || ev.event_time || '';
    if (await checkAndMarkDuplicateEvent(eventId, env, deps.eventStore || processedEvents)) {
      return json({ ok: true, duplicate: true, eventId }, 200, origin, env);
    }
    let fsRes = { persisted: false };
    if (ev.type === 'PAYMENT_SUCCESS_WEBHOOK' && order.order_tags?.orgId) {
      fsRes = await persistVerifiedPaymentToFirestore(env, {
        orgId: order.order_tags.orgId, planId: order.order_tags.planId, planName: order.order_tags.planName,
        billingCycle: order.order_tags.billingCycle || 'monthly', amountPaise: Math.round(Number(pay.payment_amount || 0) * 100), paymentId: pay.cf_payment_id, gateway: 'cashfree',
      }, deps);
    }
    return json({ ok: true, duplicate: false, gateway: 'cashfree', event: ev.type || 'unknown', eventId, ...fsRes }, 200, origin, env);
  }
  return json({ error: 'Not found' }, 404, origin, env);
}

export default {
  fetch(request, env) {
    return handle(request, env);
  },
};
