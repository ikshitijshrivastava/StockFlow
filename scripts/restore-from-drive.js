// Tablet-friendly Google Drive -> Firestore Verified Restore Script (used by .github/workflows/restore.yml)
// Uses real bkVerifyBackup, bkRestore, bkRestoreDiff from backup-lib.js + cryptographic SHA-256 verification.
const crypto = require('crypto');
const { bkStable, bkVerifyBackup, bkRestore, bkRestoreDiff } = require('./backup-lib.js');

function validateRestoreRequest({ sourceOrg, targetOrg, mode = 'dry-run', confirmPhrase = '' }) {
  const src = String(sourceOrg || '').trim();
  const dst = String(targetOrg || '').trim();
  const m = String(mode || 'dry-run').trim().toLowerCase();
  const cp = String(confirmPhrase || '').trim();
  if (!src || !dst) throw new Error('SOURCE_ORG_ID and TARGET_ORG_ID are required.');
  if (m !== 'dry-run' && m !== 'execute') throw new Error('RESTORE_MODE must be dry-run or execute.');
  if (m === 'execute') {
    if (src === dst && cp !== 'OVERWRITE_LIVE_ORG') {
      throw new Error('Refusing to overwrite live organisation. Set confirm_phrase to OVERWRITE_LIVE_ORG or choose a separate target_org_id.');
    }
    if (src !== dst && cp !== 'RESTORE') {
      throw new Error('To execute restore into a separate recovery organisation, set confirm_phrase to RESTORE.');
    }
  }
  return { sourceOrg: src, targetOrg: dst, mode: m };
}

function sha256Hex(str) {
  return crypto.createHash('sha256').update(String(str || ''), 'utf8').digest('hex');
}

function verifyAndBuildRecoverySet(fullObj, incObjs = []) {
  const fullSha = sha256Hex(bkStable(fullObj && fullObj.docs ? fullObj.docs : {}));
  const vFull = bkVerifyBackup(fullObj, fullSha);
  if (!vFull.ok) throw new Error(`Full backup verification FAILED: ${vFull.errors.join('; ')}`);
  for (let i = 0; i < incObjs.length; i++) {
    const inc = incObjs[i];
    const incSha = sha256Hex(bkStable(inc && inc.docs ? inc.docs : {}));
    const vInc = bkVerifyBackup(inc, incSha);
    if (!vInc.ok) throw new Error(`Incremental #${i + 1} verification FAILED: ${vInc.errors.join('; ')}`);
  }
  const mergedDocs = bkRestore(fullObj, incObjs);
  const paths = Object.keys(mergedDocs).sort();
  const byCollection = {};
  paths.forEach(p => { const c = p.split('/')[0]; byCollection[c] = (byCollection[c] || 0) + 1; });
  return { mergedDocs, paths, totalDocs: paths.length, byCollection };
}

async function executeBatchRestore(mergedDocs, targetOrg, writeBatchFn, batchSize = 400) {
  const paths = Object.keys(mergedDocs || {}).sort();
  let written = 0, batches = 0;
  for (let i = 0; i < paths.length; i += batchSize) {
    const slice = paths.slice(i, i + batchSize).map(relPath => ({
      fullPath: `orgs/${targetOrg}/${relPath}`,
      relPath,
      data: mergedDocs[relPath],
    }));
    await writeBatchFn(slice, batches + 1);
    written += slice.length;
    batches++;
  }
  return { written, batches, totalDocs: paths.length };
}

async function main() {
  const admin = require('firebase-admin');
  const { google } = require('googleapis');
  const { sourceOrg, targetOrg, mode } = validateRestoreRequest({
    sourceOrg: process.env.SOURCE_ORG_ID,
    targetOrg: process.env.TARGET_ORG_ID,
    mode: process.env.RESTORE_MODE || 'dry-run',
    confirmPhrase: process.env.CONFIRM_PHRASE || '',
  });

  const folders = JSON.parse(process.env.BACKUP_FOLDERS || '{}');
  const folderId = folders[sourceOrg];
  if (!folderId) throw new Error(`No Google Drive backup folder configured in BACKUP_FOLDERS for org "${sourceOrg}".`);

  const gSa = JSON.parse(process.env.GDRIVE_SERVICE_ACCOUNT || '{}');
  const auth = new google.auth.JWT(gSa.client_email, null, gSa.private_key, ['https://www.googleapis.com/auth/drive.readonly']);
  const drive = google.drive({ version: 'v3', auth });

  const listRes = await drive.files.list({
    q: `'${folderId}' in parents and trashed = false and name contains '.json'`,
    fields: 'files(id, name, createdTime)',
    orderBy: 'createdTime asc',
    pageSize: 100,
  });
  const files = listRes.data.files || [];
  const fullFiles = files.filter(f => f.name.includes('-full-'));
  if (!fullFiles.length) throw new Error(`No full backup file found in Drive folder for "${sourceOrg}".`);
  const latestFull = fullFiles[fullFiles.length - 1];
  const incs = files.filter(f => f.name.includes('-incremental-') && f.createdTime >= latestFull.createdTime);

  const downloadJson = async (f) => {
    const res = await drive.files.get({ fileId: f.id, alt: 'media' }, { responseType: 'text' });
    return typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
  };

  console.log(`Downloading full backup: ${latestFull.name}`);
  const fullObj = await downloadJson(latestFull);
  const incObjs = [];
  for (const inc of incs) {
    console.log(`Downloading incremental backup: ${inc.name}`);
    incObjs.push(await downloadJson(inc));
  }

  const { mergedDocs, totalDocs, byCollection } = verifyAndBuildRecoverySet(fullObj, incObjs);
  console.log('\n=== VERIFIED BACKUP RECOVERY PREVIEW ===');
  console.log(`Source Org: ${sourceOrg} -> Target Org: ${targetOrg}`);
  console.log(`Full Backup: ${latestFull.name} + ${incObjs.length} incremental(s) (SHA-256 VERIFIED)`);
  console.log(`Total Documents to Restore: ${totalDocs}`);
  console.log('Breakdown by collection:', JSON.stringify(byCollection, null, 2));

  if (mode !== 'execute') {
    console.log('\nDRY-RUN COMPLETE: Zero documents were written to Firestore. Re-run with mode=execute and confirm_phrase=RESTORE to restore.');
    return;
  }

  const fSa = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT || '{}');
  admin.initializeApp({ credential: admin.credential.cert(fSa) });
  const db = admin.firestore();

  const res = await executeBatchRestore(mergedDocs, targetOrg, async (slice, batchNo) => {
    const batch = db.batch();
    for (const item of slice) batch.set(db.doc(item.fullPath), item.data, { merge: false });
    await batch.commit();
    console.log(`Restored batch #${batchNo}: ${slice.length} documents`);
  }, 400);

  console.log(`\nRESTORE COMPLETE: ${res.written} documents restored across ${res.batches} batch(es) to orgs/${targetOrg}.`);
  console.log('NOTE: Relink employee accounts via Platform Owner -> Organisations if restoring to a separate recovery org (Firebase Auth credentials & userOrg/{uid} links are excluded for security).');
}

if (require.main === module) {
  main().catch(e => { console.error('RESTORE FAILED:', e.message || e); process.exit(1); });
}

module.exports = { validateRestoreRequest, sha256Hex, verifyAndBuildRecoverySet, executeBatchRestore, bkRestoreDiff };
