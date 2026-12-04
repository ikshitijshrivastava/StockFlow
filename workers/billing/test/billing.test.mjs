import assert from 'assert';
import { handle, hmacSha256Hex, hmacSha256Base64, computeOrderPaise, reconcilePayments, persistVerifiedPaymentToFirestore } from '../src/worker.mjs';

let pass = 0;
const t = async (name, fn) => { await fn(); pass++; console.log('ok  ' + name); };

await t('billing worker health endpoint reports service, version 2.0, mode and KV binding', async () => {
  const res = await handle(new Request('https://billing.test/v1/health'), { GATEWAY_MODE: 'manual' });
  assert.equal(res.status, 200);
  const b = await res.json();
  assert.equal(b.ok, true);
  assert.equal(b.service, 'stockbill-billing');
  assert.equal(b.version, '2.0');
  assert.equal(b.kvBound, false);
});

await t('server-side order calculator computes plan + add-ons + 18% GST in integer paise', async () => {
  const calc = computeOrderPaise({ monthlyPrice: 999, annualPrice: 9990 }, 'monthly', [{ monthlyPrice: 199, qty: 2 }], 18);
  assert.equal(calc.subtotalPaise, 139700);
  assert.equal(calc.taxPaise, 25146);
  assert.equal(calc.totalPaise, 164846);
});

await t('payment status verification validates Razorpay order|payment HMAC-SHA256 signature', async () => {
  const secret = 'rzp_key_secret_test';
  const goodSig = await hmacSha256Hex(secret, 'ord_101|pay_202');
  const badRes = await handle(new Request('https://billing.test/v1/payments/verify', { method: 'POST', body: JSON.stringify({ gateway: 'razorpay', orderId: 'ord_101', paymentId: 'pay_202', signature: 'tampered' }) }), { RAZORPAY_KEY_SECRET: secret });
  assert.equal(badRes.status, 401);
  const okRes = await handle(new Request('https://billing.test/v1/payments/verify', { method: 'POST', body: JSON.stringify({ gateway: 'razorpay', orderId: 'ord_101', paymentId: 'pay_202', signature: goodSig }) }), { RAZORPAY_KEY_SECRET: secret });
  assert.equal(okRes.status, 200);
  assert.equal((await okRes.json()).verified, true);
});

await t('refund endpoint validates positive paise amount and records refund reference', async () => {
  const bad = await handle(new Request('https://billing.test/v1/refunds', { method: 'POST', body: JSON.stringify({ orgId: 'o1', paymentId: 'p1', amountPaise: 0 }) }));
  assert.equal(bad.status, 400);
  const ok = await handle(new Request('https://billing.test/v1/refunds', { method: 'POST', body: JSON.stringify({ orgId: 'o1', paymentId: 'p1', amountPaise: 99900, reason: 'Duplicate charge' }) }));
  assert.equal(ok.status, 200);
  const b = await ok.json();
  assert.equal(b.status, 'recorded');
  assert.equal(b.amountPaise, 99900);
});

await t('payment reconciliation detects matched, missing-in-app, missing-in-gateway, and amount mismatches', async () => {
  const r = reconcilePayments(
    [{ paymentId: 'P1', amountPaise: 100000 }, { paymentId: 'P2', amountPaise: 200000 }, { paymentId: 'P3', amountPaise: 50000 }],
    [{ paymentId: 'P1', amountPaise: 100000 }, { paymentId: 'P2', amountPaise: 190000 }, { paymentId: 'P4', amountPaise: 75000 }]
  );
  assert.equal(r.ok, false);
  assert.equal(r.matchedCount, 1);
  assert.equal(r.missingInApp.length, 1);
  assert.equal(r.missingInGateway.length, 1);
  assert.equal(r.amountMismatches.length, 1);
});

await t('Razorpay webhook uses Cloudflare KV idempotency when BILLING_KV is bound', async () => {
  const secret = 'rzp_wh_test_secret';
  const payload = JSON.stringify({ id: 'evt_rzp_kv1', event: 'payment.captured', payload: { payment: { entity: { id: 'pay_1', amount: 117882 } } } });
  const goodSig = await hmacSha256Hex(secret, payload);
  const kvMap = new Map();
  const mockKv = { get: async k => kvMap.get(k) || null, put: async (k, v) => kvMap.set(k, v) };
  const ok1 = await handle(new Request('https://billing.test/v1/webhooks/razorpay', { method: 'POST', body: payload, headers: { 'x-razorpay-signature': goodSig } }), { RAZORPAY_WEBHOOK_SECRET: secret, BILLING_KV: mockKv });
  assert.equal((await ok1.json()).duplicate, false);
  const ok2 = await handle(new Request('https://billing.test/v1/webhooks/razorpay', { method: 'POST', body: payload, headers: { 'x-razorpay-signature': goodSig } }), { RAZORPAY_WEBHOOK_SECRET: secret, BILLING_KV: mockKv });
  assert.equal((await ok2.json()).duplicate, true);
});

await t('Cashfree webhook verifies HMAC-SHA256 Base64 signature and deduplicates duplicate events', async () => {
  const secret = 'cf_wh_test_secret';
  const ts = '1733300000';
  const payload = JSON.stringify({ type: 'PAYMENT_SUCCESS_WEBHOOK', data: { payment: { cf_payment_id: 'cf_pay_99', payment_amount: 1178.82 } } });
  const badRes = await handle(new Request('https://billing.test/v1/webhooks/cashfree', { method: 'POST', body: payload, headers: { 'x-webhook-timestamp': ts, 'x-webhook-signature': 'wrong' } }), { CASHFREE_WEBHOOK_SECRET: secret });
  assert.equal(badRes.status, 401);
  const goodSig = await hmacSha256Base64(secret, ts + payload);
  const store = new Set();
  const ok1 = await handle(new Request('https://billing.test/v1/webhooks/cashfree', { method: 'POST', body: payload, headers: { 'x-webhook-timestamp': ts, 'x-webhook-signature': goodSig } }), { CASHFREE_WEBHOOK_SECRET: secret }, { eventStore: store });
  assert.equal((await ok1.json()).duplicate, false);
  const ok2 = await handle(new Request('https://billing.test/v1/webhooks/cashfree', { method: 'POST', body: payload, headers: { 'x-webhook-timestamp': ts, 'x-webhook-signature': goodSig } }), { CASHFREE_WEBHOOK_SECRET: secret }, { eventStore: store });
  assert.equal((await ok2.json()).duplicate, true);
});

await t('persistVerifiedPaymentToFirestore writes subscription, payment, and GST invoice via Firestore REST', async () => {
  const calls = [];
  const mockFetch = async (url, init) => { calls.push({ url, method: init.method }); return { ok: true, json: async () => ({}) }; };
  const res = await persistVerifiedPaymentToFirestore(
    { PROJECT_ID: 'demo-proj', FIREBASE_SA_EMAIL: 'sa@demo.iam', FIREBASE_SA_PRIVATE_KEY: 'dummy' },
    { orgId: 'ORG1', planId: 'professional', planName: 'StockFlow-ERP Professional', billingCycle: 'monthly', amountPaise: 235882, paymentId: 'pay_99', gateway: 'razorpay' },
    { fetchImpl: mockFetch, accessToken: 'tok_test' }
  );
  assert.equal(res.persisted, true);
  assert.equal(calls.length, 3);
  assert.ok(calls.some(c => c.url.includes('/orgs/ORG1/subscription/current')));
  assert.ok(calls.some(c => c.url.includes('/orgs/ORG1/subscription_payments')));
  assert.ok(calls.some(c => c.url.includes('/orgs/ORG1/subscription_invoices')));
});

console.log(`\n${pass} billing worker v2.0 security, KV idempotency, Firestore REST, refund, reconcile & webhook tests passed`);
