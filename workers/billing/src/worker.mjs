// StockBill / StockFlow-ERP SaaS Billing & Payment Verification Worker (Cloudflare Workers Free Tier, v1.1)
// Keeps all payment gateway secrets server-side. Never activates a subscription from a browser success callback alone.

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

export function isDuplicateEvent(eventId, store = processedEvents) {
  const id = String(eventId || '').trim();
  if (!id) return false;
  if (store.has(id)) return true;
  store.add(id);
  return false;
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
    return json({ ok: true, service: 'stockbill-billing', version: '1.1', mode: env.GATEWAY_MODE || 'manual' });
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
    const eventId = ev.id || (ev.payload?.payment?.entity?.id + ':' + ev.event);
    if (isDuplicateEvent(eventId, deps.eventStore || processedEvents)) {
      return json({ ok: true, duplicate: true, eventId });
    }
    return json({ ok: true, duplicate: false, gateway: 'razorpay', event: ev.event || 'unknown', eventId });
  }
  if (request.method === 'POST' && url.pathname === '/v1/webhooks/cashfree') {
    const raw = await request.text();
    const sig = request.headers.get('x-webhook-signature') || '';
    const ts = request.headers.get('x-webhook-timestamp') || '';
    const valid = await verifyCashfreeSignature(raw, ts, sig, env.CASHFREE_WEBHOOK_SECRET || '');
    if (!valid) return json({ error: 'Invalid Cashfree webhook signature' }, 401);
    const ev = JSON.parse(raw);
    const eventId = ev.data?.payment?.cf_payment_id || ev.event_time || '';
    if (isDuplicateEvent(eventId, deps.eventStore || processedEvents)) {
      return json({ ok: true, duplicate: true, eventId });
    }
    return json({ ok: true, duplicate: false, gateway: 'cashfree', event: ev.type || 'unknown', eventId });
  }
  return json({ error: 'Not found' }, 404);
}

export default {
  fetch(request, env) {
    return handle(request, env);
  },
};
