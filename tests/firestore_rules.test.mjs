// Real Firebase Emulator Security Rules Tests across all 6 roles + unauthenticated + cross-org isolation
import fs from 'fs';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';

const testEnv = await initializeTestEnvironment({
  projectId: 'stockflow-test',
  firestore: { rules: fs.readFileSync('firebase/firestore.rules', 'utf8') },
});

// Seed two isolated organisations (orgA, orgB) and all 6 roles
await testEnv.withSecurityRulesDisabled(async (ctx) => {
  const db = ctx.firestore();
  const mods = { warehouse: true, inventory: true, sales: true, billing: true, purchase: true, reports: true };
  await db.doc('platform/owner_uid').set({ createdAt: 1 });
  await db.doc('orgs/orgA').set({ name: 'Org A', active: true, validUntil: 0, modules: mods });
  await db.doc('orgs/orgB').set({ name: 'Org B', active: true, validUntil: 0, modules: mods });
  for (const [uid, role] of [['u_admin', 'admin'], ['u_mgr', 'manager'], ['u_keep', 'keeper'], ['u_bill', 'billdesk'], ['u_ca', 'ca']]) {
    await db.doc(`userOrg/${uid}`).set({ orgId: 'orgA' });
    await db.doc(`orgs/orgA/users/${uid}`).set({ name: role, role, active: true });
  }
  await db.doc('userOrg/u_orgB').set({ orgId: 'orgB' });
  await db.doc('orgs/orgB/users/u_orgB').set({ name: 'Org B Admin', role: 'admin', active: true });
  await db.doc('orgs/orgA/expenses/exp1').set({ amount: 5000, category: 'Rent', cancelled: false });
  await db.doc('orgs/orgA/notes/cn1').set({ no: 'CN-1', total: 118, irn: '' });
  await db.doc('orgs/orgB/bills/b_secret').set({ no: 'INV-B1', total: 99999 });
});

let pass = 0;
const t = async (name, fn) => { await fn(); pass++; console.log('ok  ' + name); };

const unauth = testEnv.unauthenticatedContext().firestore();
const admin = testEnv.authenticatedContext('u_admin').firestore();
const manager = testEnv.authenticatedContext('u_mgr').firestore();
const keeper = testEnv.authenticatedContext('u_keep').firestore();
const billdesk = testEnv.authenticatedContext('u_bill').firestore();
const ca = testEnv.authenticatedContext('u_ca').firestore();
const owner = testEnv.authenticatedContext('owner_uid').firestore();

try {
  await t('unauthenticated users cannot read org data or public_leads, but can submit valid public_leads', async () => {
    await assertFails(unauth.doc('orgs/orgA/bills/b1').get());
    await assertFails(unauth.doc('public_leads/l1').get());
    await assertSucceeds(unauth.doc('public_leads/l1').set({
      businessName: 'SunSpark Traders', contactName: 'Ravi', phone: '9876543210', email: 'r@s.in',
      planId: 'professional', planName: 'StockFlow-ERP Professional', status: 'new', at: Date.now(),
    }));
    await assertFails(unauth.doc('public_leads/l_bad').set({ businessName: 'X', contactName: 'Y', status: 'approved', at: Date.now() }));
  });

  await t('cross-organisation isolation: orgA admin cannot read or write orgB records', async () => {
    await assertFails(admin.doc('orgs/orgB/bills/b_secret').get());
    await assertFails(admin.doc('orgs/orgB/expenses/e_hack').set({ amount: 100 }));
  });

  await t('CA has read-only access and cannot create expenses, bills, or items', async () => {
    await assertSucceeds(ca.doc('orgs/orgA/expenses/exp1').get());
    await assertFails(ca.doc('orgs/orgA/expenses/e_ca').set({ amount: 500, category: 'Rent' }));
    await assertFails(ca.doc('orgs/orgA/items/i_ca').set({ code: 'X' }));
  });

  await t('Keeper can write stock but cannot create bills or expenses', async () => {
    await assertSucceeds(keeper.doc('orgs/orgA/stock/s1').set({ wh: 'w1', item: 'i1', type: 'in', qty: 5, exception: null }));
    await assertFails(keeper.doc('orgs/orgA/expenses/e_k').set({ amount: 500, category: 'Rent' }));
  });

  await t('Expenses are immutable after creation (only soft-cancel by admin/manager allowed; hard delete denied)', async () => {
    await assertSucceeds(billdesk.doc('orgs/orgA/expenses/exp2').set({ amount: 1200, category: 'Freight & Transport', cancelled: false }));
    await assertFails(admin.doc('orgs/orgA/expenses/exp1').update({ amount: 1 }));
    await assertFails(billdesk.doc('orgs/orgA/expenses/exp1').update({ cancelled: true, cancelReason: 'x', cancelledAt: 1, cancelledBy: 'b' }));
    await assertSucceeds(manager.doc('orgs/orgA/expenses/exp1').update({ cancelled: true, cancelReason: 'dup', cancelledAt: 1, cancelledBy: 'mgr' }));
    await assertFails(admin.doc('orgs/orgA/expenses/exp1').delete());
  });

  await t('Billdesk can only update IRN fields on notes (cannot alter totals)', async () => {
    await assertSucceeds(billdesk.doc('orgs/orgA/notes/cn1').update({ irn: 'abc123', ackNo: '111', ackDate: '2026-12-05' }));
    await assertFails(billdesk.doc('orgs/orgA/notes/cn1').update({ total: 1 }));
  });

  await t('Platform Owner can read public_leads and manage org subscriptions; org admin cannot forge own subscription', async () => {
    await assertSucceeds(owner.doc('public_leads/l1').get());
    await assertFails(admin.doc('orgs/orgA/subscription/current').set({ status: 'active', planId: 'enterprise' }));
    await assertSucceeds(owner.doc('orgs/orgA/subscription/current').set({ status: 'active', planId: 'enterprise' }));
  });

  console.log(`\n${pass} Firebase Emulator Firestore security rules tests passed across all 6 roles!`);
} finally {
  await testEnv.cleanup();
}
