const assert = require('assert');
const { BACKUP_ALL_COLLECTIONS, BACKUP_ALL_SETTINGS, bkStable, bkFile, bkBuildManifest, bkVerifyBackup, bkRestore, bkRestoreDiff } = require('../scripts/backup-lib.js');
const { validateRestoreRequest, sha256Hex, verifyAndBuildRecoverySet, executeBatchRestore } = require('../scripts/restore-from-drive.js');

let pass = 0;
const t = async (name, fn) => { await fn(); pass++; console.log('ok  ' + name); };

(async () => {
  await t('backup inventory covers all 29 collections (including expenses) and 6 settings (including bankRecon)', async () => {
    assert.strictEqual(BACKUP_ALL_COLLECTIONS.length, 29);
    assert.strictEqual(BACKUP_ALL_SETTINGS.length, 6);
    assert.ok(BACKUP_ALL_COLLECTIONS.includes('expenses'));
    assert.ok(BACKUP_ALL_SETTINGS.includes('settings/bankRecon'));
  });

  await t('validateRestoreRequest blocks live-org overwrite unless OVERWRITE_LIVE_ORG is explicitly typed and enforces RESTORE for separate org', async () => {
    assert.doesNotThrow(() => validateRestoreRequest({ sourceOrg: 'ORG_LIVE', targetOrg: 'ORG_LIVE', mode: 'dry-run' }));
    assert.throws(() => validateRestoreRequest({ sourceOrg: 'ORG_LIVE', targetOrg: 'ORG_LIVE', mode: 'execute', confirmPhrase: 'RESTORE' }), /OVERWRITE_LIVE_ORG/);
    assert.doesNotThrow(() => validateRestoreRequest({ sourceOrg: 'ORG_LIVE', targetOrg: 'ORG_LIVE', mode: 'execute', confirmPhrase: 'OVERWRITE_LIVE_ORG' }));
    assert.throws(() => validateRestoreRequest({ sourceOrg: 'ORG_LIVE', targetOrg: 'ORG_RECOVERY', mode: 'execute', confirmPhrase: '' }), /RESTORE/);
    assert.doesNotThrow(() => validateRestoreRequest({ sourceOrg: 'ORG_LIVE', targetOrg: 'ORG_RECOVERY', mode: 'execute', confirmPhrase: 'RESTORE' }));
  });

  await t('verifyAndBuildRecoverySet validates SHA-256 integrity, rejects tampered files, and merges full + incremental chain accurately', async () => {
    const fullDocs = { 'items/i1': { code: 'P1', name: 'Panel 1' }, 'expenses/e1': { amount: 5000, category: 'Rent' }, 'settings/company': { name: 'Shree Solar' } };
    const full = bkFile('full', 'ORG_A', fullDocs, [], 1000);
    full.manifest = bkBuildManifest('ORG_A', 'full', fullDocs, { createdAt: 1000, sha256: sha256Hex(bkStable(fullDocs)) });

    const incDocs = { 'items/i2': { code: 'P2', name: 'Panel 2' } };
    const inc = bkFile('incremental', 'ORG_A', incDocs, ['items/i1'], 2000);
    inc.manifest = bkBuildManifest('ORG_A', 'incremental', incDocs, { createdAt: 2000, sha256: sha256Hex(bkStable(incDocs)) });

    const rec = verifyAndBuildRecoverySet(full, [inc]);
    assert.strictEqual(rec.totalDocs, 3);
    assert.ok(!('items/i1' in rec.mergedDocs) && 'items/i2' in rec.mergedDocs && 'expenses/e1' in rec.mergedDocs);

    // Tampering with a document must fail verification
    const tampered = JSON.parse(JSON.stringify(full));
    tampered.docs['expenses/e1'].amount = 999999;
    assert.throws(() => verifyAndBuildRecoverySet(tampered, []), /verification FAILED/);
  });

  await t('executeBatchRestore handles separate-org restore, exact counts, and interrupted-recovery idempotency', async () => {
    const mergedDocs = {};
    for (let i = 0; i < 10; i++) mergedDocs[`items/it_${i}`] = { code: `C${i}` };
    const targetStore = {};
    // Simulate an interrupted first run that fails on batch #2
    let failOnce = true;
    await assert.rejects(() => executeBatchRestore(mergedDocs, 'ORG_RECOVERY', async (slice, batchNo) => {
      if (batchNo === 2 && failOnce) { failOnce = false; throw new Error('Simulated network drop'); }
      slice.forEach(item => { targetStore[item.fullPath] = item.data; });
    }, 4), /Simulated network drop/);
    assert.strictEqual(Object.keys(targetStore).length, 4);

    // Re-running after interruption completes cleanly with exact 10 docs & zero duplicates
    const done = await executeBatchRestore(mergedDocs, 'ORG_RECOVERY', async (slice) => {
      slice.forEach(item => { targetStore[item.fullPath] = item.data; });
    }, 4);
    assert.strictEqual(done.written, 10);
    assert.strictEqual(Object.keys(targetStore).length, 10);
    assert.ok(Object.keys(targetStore).every(k => k.startsWith('orgs/ORG_RECOVERY/')));
  });

  console.log(`\n${pass} backup integrity, dry-run, separate-org & interrupted-recovery tests passed`);
})().catch(e => { console.error(e); process.exit(1); });
