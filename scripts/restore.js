// Safe restore for a StockBill organisation. Always a DRY RUN unless --apply and --confirm-org=<id> are both passed.
// Usage:
//   node scripts/restore.js --org <sourceOrgId> --full <full.json> [--inc <file.json>]... [--target-org <destOrgId>] [--apply --confirm-org=<destOrgId>] [--allow-existing]
const fs=require('fs');
const crypto=require('crypto');
const {BACKUP_ALL_COLLECTIONS,BACKUP_ALL_SETTINGS,bkStable,bkRestore,bkVerifyBackup,bkRestoreDiff}=require('./backup-lib.js');

const args=process.argv.slice(2);
const opt=name=>{const out=[];for(let i=0;i<args.length;i++){if(args[i]===name)out.push(args[i+1]);else if(args[i].startsWith(name+'='))out.push(args[i].slice(name.length+1))}return out};
const sourceOrg=opt('--org')[0],targetOrg=opt('--target-org')[0]||sourceOrg,fullPath=opt('--full')[0],incs=opt('--inc');
const confirmOrg=opt('--confirm-org')[0]||'';
const apply=args.includes('--apply'),allowExisting=args.includes('--allow-existing');
if(!sourceOrg||!fullPath){
  console.log('Usage: node scripts/restore.js --org <orgId> --full <full.json> [--inc <file.json>]... [--target-org <testOrgId>] [--apply --confirm-org=<destOrgId>] [--allow-existing]');
  process.exit(1);
}

const sha256=text=>crypto.createHash('sha256').update(text,'utf8').digest('hex');
const readAndVerify=p=>{
  const obj=JSON.parse(fs.readFileSync(p,'utf8'));
  const calcSha=obj&&obj.docs?sha256(bkStable(obj.docs)):'';
  const ver=bkVerifyBackup(obj,calcSha);
  if(!ver.ok)throw new Error(`Backup verification failed for ${p}: ${ver.errors.join('; ')}`);
  if(obj.orgId!==sourceOrg)throw new Error(`Organisation mismatch in ${p}: file is for "${obj.orgId}", expected "${sourceOrg}".`);
  return obj;
};

const fullObj=readAndVerify(fullPath);
const incObjs=incs.map(readAndVerify);
const docs=bkRestore(fullObj,incObjs);
const counts={};
Object.keys(docs).forEach(p=>{const c=p.startsWith('settings/')?'settings':(p==='_meta/org'?'_meta':p.split('/')[0]);counts[c]=(counts[c]||0)+1});
console.log(`Verified backup chain for source org "${sourceOrg}" -> target org "${targetOrg}": ${Object.keys(docs).length} total records.`,counts);
if(targetOrg!==sourceOrg)console.log(`NOTE: Isolated recovery target "${targetOrg}" differs from source "${sourceOrg}" (original org will not be modified).`);

if(!apply){
  console.log('DRY RUN COMPLETE: Nothing was written to Firestore. To apply, pass --apply --confirm-org='+targetOrg);
  process.exit(0);
}
if(confirmOrg!==targetOrg){
  console.error(`REFUSED: You must pass --confirm-org=${targetOrg} to confirm the exact destination organisation.`);
  process.exit(1);
}

const {initializeApp,cert}=require('firebase-admin/app');
const {getFirestore}=require('firebase-admin/firestore');
initializeApp({credential:cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT))});
const db=getFirestore();

(async()=>{
  const existingDocs={};
  const rootSnap=await db.doc(`orgs/${targetOrg}`).get();
  if(rootSnap.exists)existingDocs['_meta/org']=rootSnap.data();
  for(const c of BACKUP_ALL_COLLECTIONS){
    const s=await db.collection(`orgs/${targetOrg}/${c}`).get();
    s.docs.forEach(d=>{existingDocs[c+'/'+d.id]=d.data()});
  }
  for(const p of BACKUP_ALL_SETTINGS){
    const s=await db.doc(`orgs/${targetOrg}/${p}`).get();
    if(s.exists)existingDocs[p]=s.data();
  }
  const existingCount=Object.keys(existingDocs).length;
  const diff=bkRestoreDiff(docs,existingDocs);
  console.log('Restore diff preview:',diff.counts);
  if(existingCount>0&&!allowExisting){
    console.error(`REFUSED: Target organisation "${targetOrg}" is NOT empty (${existingCount} existing records across collections). Restore into a fresh empty org, or add --allow-existing to merge/overwrite.`);
    process.exit(1);
  }
  const entries=Object.entries(docs);
  let batch=db.batch(),n=0;
  for(const [p,data] of entries){
    if(p==='_meta/org'){
      if(targetOrg===sourceOrg)batch.set(db.doc(`orgs/${targetOrg}`),data,{merge:true});
      else batch.set(db.doc(`orgs/${targetOrg}`),{...data,restoredFrom:sourceOrg,restoredAt:Date.now()},{merge:true});
    }else{
      batch.set(db.doc(`orgs/${targetOrg}/${p}`),data);
    }
    n++;
    if(n%400===0){
      await batch.commit();
      console.log(`Checkpoint: committed ${n}/${entries.length} records...`);
      batch=db.batch();
    }
  }
  if(n%400!==0)await batch.commit();
  console.log(`Restore complete: ${n} records written to orgs/${targetOrg}.`);
})().catch(e=>{console.error('Restore failed:',e);process.exit(1)});
