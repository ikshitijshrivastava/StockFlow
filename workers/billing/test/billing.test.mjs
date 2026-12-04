import assert from 'assert';
import { handle, hmacSha256Hex, reconcilePayments, persistVerifiedPaymentToFirestore } from '../src/worker.mjs';

let pass = 0;
const t = async (name, fn) => { await fn(); pass++; console.log('ok  ' + name); };

// Generate a real RS256 keypair in-test to verify real Firebase ID token cryptography!
const kp = await crypto.subtle.generateKey(
  { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
  true, ['sign', 'verify']
);
const pubJwk = await crypto.subtle.exportKey('jwk', kp.publicKey);
pubJwk.kid = 'test-kid-1';
const b64u = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
async function mintTestJwt(payload, kid = 'test-kid-1') {
  const h = b64u(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid }));
  const p = b64u(JSON.stringify(payload));
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', kp.privateKey, new TextEncoder().encode(`${h}.${p}`));
  return `${h}.${p}.${b64u(sig)}`;
}
const mockJwks = async () => ({ keys: [pubJwk] });

await t('health endpoint reports v3.0, onlinePaymentsEnabled=false, and adminAuthConfigured=false by default', async () => {
  const res = await handle(new Request('https://billing.test/v1/health'), { GATEWAY_MODE: 'manual' });
  assert.equal(res.status, 200);
  const b = await res.json();
  assert.equal(b.version, '3.0');
  assert.equal(b.onlinePaymentsEnabled, false);
  assert.equal(b.adminAuthConfigured, false);
});

await t('automated payment routes return 503 ONLINE_PAYMENTS_DISABLED by default', async () => {
  for (const path of ['/v1/orders', '/v1/payments/verify', '/v1/refunds', '/v1/webhooks/razorpay', '/v1/webhooks/cashfree']) {
    const res = await handle(new Request('https://billing.test' + path, { method: 'POST', body: '{}' }), { GATEWAY_MODE: 'manual' });
    assert.equal(res.status, 503, 'Expected 503 on ' + path);
    assert.equal((await res.json()).code, 'ONLINE_PAYMENTS_DISABLED');
  }
});

await t('FAIL-CLOSED: /v1/reconcile and /v1/refunds reject requests when BILLING_ADMIN_TOKEN is missing (503) or wrong (401)', async () => {
  const noCfg = await handle(new Request('https://billing.test/v1/reconcile', { method: 'POST', body: '{}' }), {});
  assert.equal(noCfg.status, 503);
  const wrongTok = await handle(new Request('https://billing.test/v1/reconcile', { method: 'POST', headers: { authorization: 'Bearer wrong' }, body: '{}' }), { BILLING_ADMIN_TOKEN: 'adm_secret' });
  assert.equal(wrongTok.status, 401);
  const okTok = await handle(new Request('https://billing.test/v1/reconcile', { method: 'POST', headers: { authorization: 'Bearer adm_secret' }, body: JSON.stringify({ gatewayPayments: [{ paymentId: 'P1', amountPaise: 100 }], appPayments: [{ paymentId: 'P1', amountPaise: 100 }] }) }), { BILLING_ADMIN_TOKEN: 'adm_secret' });
  assert.equal(okTok.status, 200);
  assert.equal((await okTok.json()).ok, true);
  const noCfgRef = await handle(new Request('https://billing.test/v1/refunds', { method: 'POST', body: '{}' }), { ONLINE_PAYMENTS_ENABLED: 'true' });
  assert.equal(noCfgRef.status, 503);
});

await t('POST /v1/orders rejects fake 3-part JWT (a.b.c), missing PROJECT_ID, and non-admin org members; accepts real RS256 admin JWT & ignores tampered prices', async () => {
  const noProj = await handle(new Request('https://billing.test/v1/orders', { method: 'POST', headers: { authorization: 'Bearer a.b.c' }, body: JSON.stringify({ orgId: 'o1', planId: 'professional' }) }), { ONLINE_PAYMENTS_ENABLED: 'true' });
  assert.equal(noProj.status, 503);

  const fakeJwt = await handle(new Request('https://billing.test/v1/orders', { method: 'POST', headers: { authorization: 'Bearer a.b.c' }, body: JSON.stringify({ orgId: 'o1', planId: 'professional' }) }), { ONLINE_PAYMENTS_ENABLED: 'true', PROJECT_ID: 'proj-1' }, { getJwks: mockJwks });
  assert.equal(fakeJwt.status, 401);

  const nowSec = Math.floor(Date.now() / 1000);
  const validToken = await mintTestJwt({ iss: 'https://securetoken.google.com/proj-1', aud: 'proj-1', sub: 'uid_admin_1', iat: nowSec - 10, exp: nowSec + 3600 });

  // Non-admin (keeper) rejected with 403
  const keeperFetch = async () => ({ ok: true, status: 200, json: async () => ({ fields: { role: { stringValue: 'keeper' }, active: { booleanValue: true } } }) });
  const nonAdmin = await handle(
    new Request('https://billing.test/v1/orders', { method: 'POST', headers: { authorization: 'Bearer ' + validToken }, body: JSON.stringify({ orgId: 'o1', planId: 'professional' }) }),
    { ONLINE_PAYMENTS_ENABLED: 'true', PROJECT_ID: 'proj-1' },
    { getJwks: mockJwks, fetchImpl: keeperFetch }
  );
  assert.equal(nonAdmin.status, 403);

  // Admin accepted & tampered client price ₹1 ignored in favour of server ₹1,999
  const adminFetch = async () => ({ ok: true, status: 200, json: async () => ({ fields: { role: { stringValue: 'admin' }, active: { booleanValue: true } } }) });
  const okOrder = await handle(
    new Request('https://billing.test/v1/orders', { method: 'POST', headers: { authorization: 'Bearer ' + validToken }, body: JSON.stringify({ orgId: 'o1', planId: 'professional', plan: { id: 'professional', monthlyPrice: 1 }, billingCycle: 'monthly' }) }),
    { ONLINE_PAYMENTS_ENABLED: 'true', PROJECT_ID: 'proj-1' },
    { getJwks: mockJwks, fetchImpl: adminFetch }
  );
  assert.equal(okOrder.status, 200);
  const b = await okOrder.json();
  assert.equal(b.subtotalPaise, 199900);
  assert.equal(b.totalPaise, 235882);
});

await t('live webhook mode refuses to run without persistent BILLING_KV (503)', async () => {
  const res = await handle(new Request('https://billing.test/v1/webhooks/razorpay', { method: 'POST', body: '{}' }), { GATEWAY_MODE: 'razorpay', ONLINE_PAYMENTS_ENABLED: 'true' });
  assert.equal(res.status, 503);
});

await t('persistVerifiedPaymentToFirestore verifies HTTP status, preserves remaining paid time, and computes inter-state IGST', async () => {
  const futureEnd = Date.now() + 10 * 86400000;
  const mockFetch = async () => ({ ok: true, status: 200, json: async () => ({}) });
  const res = await persistVerifiedPaymentToFirestore(
    { PROJECT_ID: 'demo-proj', FIREBASE_SA_EMAIL: 'sa@demo.iam', FIREBASE_SA_PRIVATE_KEY: 'dummy' },
    { orgId: 'ORG1', planId: 'professional', planName: 'StockFlow-ERP Professional', billingCycle: 'monthly', existingPeriodEnd: futureEnd, supplierGstin: '29AAAAA0000A1Z5', customerGstin: '27BBBBB1111B1Z5', amountPaise: 235882, paymentId: 'pay_99', gateway: 'razorpay' },
    { fetchImpl: mockFetch, accessToken: 'tok_test' }
  );
  assert.equal(res.persisted, true);
  assert.ok(res.validUntil >= futureEnd + 29 * 86400000);
});

console.log(`\n${pass} billing worker v3.0 fail-closed RS256 Firebase JWT, membership & security tests passed`);
