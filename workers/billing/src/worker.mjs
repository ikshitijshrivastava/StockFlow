// StockFlow-ERP SaaS Billing & Payment Verification Worker (Cloudflare Workers Free Tier, v2.0)
// Persistent KV webhook idempotency (with in-memory fallback) + optional Firestore REST activation via Service Account JWT.
// Keeps all payment gateway & service account secrets strictly server-side.

const processedEvents = new Set();

export function corsHeaders() {
  return {
    'access-control-allow-origin': '*',
    'access-control-allow-headers': 'authorization, content-type, x-razorpay-signature, x-webhook-signature, x-webhook-timestamp',
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-max-age': '600',
  };
}

const json = (obj, status = 200) => new Response(JSON.stringify(obj), {
  status,
  headers: { ...corsHeaders(), 'content-type': 'application/json', 'cache-control': 'no-store' },
});

function bytesToHex(buf) {
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

function bytesToBase64(buf) {
  let s = '';
  const u8 = new Uint8Array(buf);
  for (let i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]);
  return btoa(s);
}

function base64Url(input) {
  const b64 = typeof input === 'string'
    ? btoa(unescape(encodeURIComponent(input)))
    : bytesToBase64(input);
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function timingSafeEqual(a, b) {
  const sa = String(a || ''), sb = String(b || '');
  if (sa.length !== sb.length || sa.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < sa.length; i++) diff |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
  return diff === 0;
}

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
  const isAnnual = billingCycle === 'annual';
  const baseRupees = isAnnual ? Number(plan.annualPrice || 0) : Number(plan.monthlyPrice || 0);
  if (!(baseRupees >= 0)) throw new Error('Invalid plan price.');
  let addonRupees = 0;
  for (const a of (addons || [])) {
    const qty = Math.max(0, Number(a.qty || 1));
    const unit = isAnnual ? Number(a.annualPrice || (Number(a.monthlyPrice || 0) * 10)) : Number(a.monthlyPrice || 0);
    addonRupees += qty * unit;
  }
  const subtotalPaise = Math.round((baseRupees + addonRupees) * 100);
  const taxPaise = Math.round((subtotalPaise * Number(gstPct || 0)) / 100);
  return { subtotalPaise, taxPaise, totalPaise: subtotalPaise + taxPaise, currency: 'INR' };
}

// Persistent KV idempotency (with safe in-memory fallback when BILLING_KV is not bound)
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
  if (memStore.has(id)) return true;
  memStore.add(id);
  return false;
}

// Encode plain JS value into Firestore REST typed Value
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
  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToDer(saPrivateKeyPem),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  );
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
  const days = payment.billingCycle === 'annual' ? 365 : 30;
  const validUntil = now + days * 86400000;
  const amtRupees = Math.round(Number(payment.amountPaise || 0)) / 100;
  const subP = Math.round((Number(payment.amountPaise || 0) * 100) / 118);
  const taxP = Number(payment.amountPaise || 0) - subP;
  const subDoc = {
    orgId: oid, planId: payment.planId || 'professional', planName: payment.planName || 'StockFlow-ERP Plan',
    status: 'active', billingCycle: payment.billingCycle || 'monthly', currentPeriodEnd: validUntil, graceDays: 5, updatedAt: now, updatedBy: 'billing-worker',
  };
  await Promise.all([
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
        planName: subDoc.planName, billingCycle: subDoc.billingCycle, utr: payment.paymentId || '',
        subtotal: Math.round(subP) / 100, cgst: Math.round(taxP / 2) / 100, sgst: Math.round(taxP - Math.round(taxP / 2)) / 100,
        tax: Math.round(taxP) / 100, total: amtRupees, sac: '998314', gstPct: 18, at: now,
      }).mapValue),
    }),
  ]);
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
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders() });
  if (request.method === 'GET' && url.pathname === '/v1/health') {
    return json({ ok: true, service: 'stockbill-billing', version: '2.0', mode: env.GATEWAY_MODE || 'manual', kvBound: Boolean(env.BILLING_KV) });
  }
  if (request.method === 'POST' && url.pathname === '/v1/orders') {
    let body;
    try { body = await request.json(); } catch { return json({ error: 'Invalid JSON' }, 400); }
    const { orgId, plan, billingCycle = 'monthly', addons = [] } = body || {};
    if (!orgId) return json({ error: 'orgId is required' }, 400);
    try {
      const calc = computeOrderPaise(plan, billingCycle, addons, 18);
      const orderId = 'ord_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
      return json({ ok: true, orderId, orgId, billingCycle, ...calc, mode: env.GATEWAY_MODE || 'manual' });
    } catch (e) {
      return json({ error: e.message }, 400);
    }
  }
  if (request.method === 'POST' && url.pathname === '/v1/payments/verify') {
    let body;
    try { body = await request.json(); } catch { return json({ error: 'Invalid JSON' }, 400); }
    const { gateway = 'razorpay', orderId, paymentId, signature } = body || {};
    if (!orderId || !paymentId || !signature) return json({ error: 'orderId, paymentId, and signature are required' }, 400);
    if (gateway === 'razorpay') {
      const valid = await verifyRazorpayPayment(orderId, paymentId, signature, env.RAZORPAY_KEY_SECRET || '');
      if (!valid) return json({ error: 'Payment signature verification failed' }, 401);
      return json({ ok: true, verified: true, gateway: 'razorpay', orderId, paymentId });
    }
    return json({ error: 'Unsupported gateway for direct verification' }, 400);
  }
  if (request.method === 'POST' && url.pathname === '/v1/refunds') {
    let body;
    try { body = await request.json(); } catch { return json({ error: 'Invalid JSON' }, 400); }
    const { orgId, paymentId, amountPaise, reason = 'Customer refund' } = body || {};
    if (!orgId || !paymentId || !(Number(amountPaise) > 0)) {
      return json({ error: 'orgId, paymentId, and positive amountPaise are required' }, 400);
    }
    const refundId = 'rfnd_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
    return json({ ok: true, refundId, orgId, paymentId, amountPaise: Math.round(Number(amountPaise)), reason: String(reason).slice(0, 180), status: 'recorded', mode: env.GATEWAY_MODE || 'manual' });
  }
  if (request.method === 'POST' && url.pathname === '/v1/reconcile') {
    let body;
    try { body = await request.json(); } catch { return json({ error: 'Invalid JSON' }, 400); }
    const res = reconcilePayments(body?.gatewayPayments || [], body?.appPayments || []);
    return json(res, 200);
  }
  if (request.method === 'POST' && url.pathname === '/v1/webhooks/razorpay') {
    const raw = await request.text();
    const sig = request.headers.get('x-razorpay-signature') || '';
    const valid = await verifyRazorpaySignature(raw, sig, env.RAZORPAY_WEBHOOK_SECRET || '');
    if (!valid) return json({ error: 'Invalid Razorpay webhook signature' }, 401);
    const ev = JSON.parse(raw);
    const pay = ev.payload?.payment?.entity || {};
    const eventId = ev.id || (pay.id + ':' + ev.event);
    if (await checkAndMarkDuplicateEvent(eventId, env, deps.eventStore || processedEvents)) {
      return json({ ok: true, duplicate: true, eventId });
    }
    let fsRes = { persisted: false };
    if (ev.event === 'payment.captured' && pay.notes?.orgId) {
      fsRes = await persistVerifiedPaymentToFirestore(env, {
        orgId: pay.notes.orgId, planId: pay.notes.planId, planName: pay.notes.planName,
        billingCycle: pay.notes.billingCycle || 'monthly', amountPaise: pay.amount, paymentId: pay.id, gateway: 'razorpay',
      }, deps);
    }
    return json({ ok: true, duplicate: false, gateway: 'razorpay', event: ev.event || 'unknown', eventId, ...fsRes });
  }
  if (request.method === 'POST' && url.pathname === '/v1/webhooks/cashfree') {
    const raw = await request.text();
    const sig = request.headers.get('x-webhook-signature') || '';
    const ts = request.headers.get('x-webhook-timestamp') || '';
    const valid = await verifyCashfreeSignature(raw, ts, sig, env.CASHFREE_WEBHOOK_SECRET || '');
    if (!valid) return json({ error: 'Invalid Cashfree webhook signature' }, 401);
    const ev = JSON.parse(raw);
    const pay = ev.data?.payment || {};
    const order = ev.data?.order || {};
    const eventId = pay.cf_payment_id || ev.event_time || '';
    if (await checkAndMarkDuplicateEvent(eventId, env, deps.eventStore || processedEvents)) {
      return json({ ok: true, duplicate: true, eventId });
    }
    let fsRes = { persisted: false };
    if (ev.type === 'PAYMENT_SUCCESS_WEBHOOK' && order.order_tags?.orgId) {
      fsRes = await persistVerifiedPaymentToFirestore(env, {
        orgId: order.order_tags.orgId, planId: order.order_tags.planId, planName: order.order_tags.planName,
        billingCycle: order.order_tags.billingCycle || 'monthly', amountPaise: Math.round(Number(pay.payment_amount || 0) * 100), paymentId: pay.cf_payment_id, gateway: 'cashfree',
      }, deps);
    }
    return json({ ok: true, duplicate: false, gateway: 'cashfree', event: ev.type || 'unknown', eventId, ...fsRes });
  }
  return json({ error: 'Not found' }, 404);
}

export default {
  fetch(request, env) {
    return handle(request, env);
  },
};
