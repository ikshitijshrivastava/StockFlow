// Restore an organisation from backup files. A DRY RUN unless --apply is given.
//   node scripts/restore.js --org <orgId> --full <full.json> [--inc <file.json>]... [--apply] [--allow-existing]
// Needs FIREBASE_SERVICE_ACCOUNT in the environment when --apply is used.
const fs=require('fs');
const {bkRestore}=require('./backup-lib.js');
const args=process.argv.slice(2);
const opt=name=>{const out=[];for(let i=0;i<args.length;i++){if(args[i]===name)out.push(args[i+1])}return out};
const org=opt('--org')[0],full=opt('--full')[0],incs=opt('--inc');
const apply=args.includes('--apply'),allowExisting=args.includes('--allow-existing');
if(!org||!full){console.log('Usage: node scripts/restore.js --org <orgId> --full <full.json> [--inc <file.json>]... [--apply]');process.exit(1)}

const read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const docs=bkRestore(read(full),incs.map(read));
const counts={};
Object.keys(docs).forEach(p=>{const c=p.split('/')[0];counts[c]=(counts[c]||0)+1});
console.log(`Organisation ${org}: ${Object.keys(docs).length} records to restore.`,counts);
if(!apply){console.log('DRY RUN: nothing was written. Check the counts above, then run again with --apply.');process.exit(0)}

const {initializeApp,cert}=require('firebase-admin/app');
const {getFirestore}=require('firebase-admin/firestore');
initializeApp({credential:cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT))});
const db=getFirestore();
(async()=>{
  const existing=await db.collection(`orgs/${org}/items`).limit(1).get();
  if(!existing.empty&&!allowExisting){
    console.log('This organisation already has items. Restore into an EMPTY organisation, or add --allow-existing to overwrite matching records.');
    process.exit(1);
  }
  let batch=db.batch(),n=0;
  for(const [p,data] of Object.entries(docs)){
    batch.set(db.doc(`orgs/${org}/${p}`),data);n++;
    if(n%400===0){await batch.commit();batch=db.batch()}
  }
  await batch.commit();
  console.log(`Restored ${n} records into ${org}.`);
})().catch(e=>{console.error(e);process.exit(1)});
