// Scheduled backup for StockBill. Runs in GitHub Actions, or on any computer with Node.js 22.
// Destination (BACKUP_TARGET):
//   drive  (default): a Google Drive folder per organisation (BACKUP_FOLDERS). Needs GDRIVE_SERVICE_ACCOUNT.
//   local: any folder on a local or external drive (BACKUP_LOCAL_DIR), e.g. E:\StockBill or /media/usb/StockBill.
// Full backup on Sundays and on the first run; incremental on other days. KIND=full|incremental forces one.
// Nothing is written to the repository.
const {initializeApp,cert}=require('firebase-admin/app');
const {getFirestore}=require('firebase-admin/firestore');
const {Readable}=require('stream');
const {bkHashes,bkDiff,bkFile}=require('./backup-lib.js');
const {backupName,localStore}=require('./backup-store.js');

const env=process.env;
const KIND=env.KIND||'auto';
const TARGET=env.BACKUP_TARGET||'drive';
const BACKUP_COLLECTIONS=['items','products','warehouses','stock','challans','bills','purchases','offers','counters','users','audit'];
const BACKUP_SETTINGS=['settings/company','settings/itemLabels'];

initializeApp({credential:cert(JSON.parse(env.FIREBASE_SERVICE_ACCOUNT))});
const db=getFirestore();
const folders=JSON.parse(env.BACKUP_FOLDERS||'{}');
const orgIds=(env.ORG_IDS||'').split(',').map(s=>s.trim()).filter(Boolean);

let drive=null;
function driveClient(){
  if(drive)return drive;
  const {google}=require('googleapis');
  drive=google.drive({version:'v3',auth:new google.auth.GoogleAuth({
    credentials:JSON.parse(env.GDRIVE_SERVICE_ACCOUNT),scopes:['https://www.googleapis.com/auth/drive']})});
  return drive;
}
// One interface for both destinations: readManifest, write, writeManifest.
async function storeFor(org){
  if(TARGET==='local'){
    if(!env.BACKUP_LOCAL_DIR)throw new Error('BACKUP_LOCAL_DIR is not set (the folder on the drive).');
    const s=localStore(env.BACKUP_LOCAL_DIR,org);
    s.check();                                    // refuses a drive that is not plugged in
    return {readManifest:async()=>s.readManifest(),write:async(n,t)=>s.write(n,t),writeManifest:async o=>s.writeManifest(o)};
  }
  const folder=folders[org];
  if(!folder)throw new Error(`No Google Drive folder set for ${org} (BACKUP_FOLDERS).`);
  const d=driveClient(),mName=`manifest-${org}.json`;
  const findFile=async name=>{const r=await d.files.list({q:`name='${name}' and '${folder}' in parents and trashed=false`,fields:'files(id,name)',spaces:'drive'});return r.data.files[0]||null};
  const upload=async(name,text,existingId)=>{
    const media={mimeType:'application/json',body:Readable.from([text])};
    if(existingId)return d.files.update({fileId:existingId,media});
    return d.files.create({requestBody:{name,parents:[folder]},media,fields:'id'});
  };
  return {
    readManifest:async()=>{const f=await findFile(mName);if(!f)return null;const r=await d.files.get({fileId:f.id,alt:'media'},{responseType:'text'});return JSON.parse(r.data)},
    write:async(n,t)=>{await upload(n,t,null)},
    writeManifest:async o=>{const f=await findFile(mName);await upload(mName,JSON.stringify(o),f?f.id:null)}
  };
}
async function collect(org){
  const docs={},skipped=[];
  for(const c of BACKUP_COLLECTIONS){
    const s=await db.collection(`orgs/${org}/${c}`).get();
    s.docs.forEach(x=>{docs[c+'/'+x.id]=x.data()});
  }
  for(const p of BACKUP_SETTINGS){
    const x=await db.doc(`orgs/${org}/${p}`).get();
    if(x.exists)docs[p]=x.data();
  }
  return {docs,skipped};
}
async function setStatus(org,status){await db.doc(`orgs/${org}/settings/backupStatus`).set(status)}
async function notify(message){
  if(!env.NTFY_TOPIC)return;
  await fetch(`https://ntfy.sh/${env.NTFY_TOPIC}`,{method:'POST',headers:{Title:'StockBill backup problem',Priority:'high'},body:message}).catch(()=>{});
}
async function runOrg(org){
  const store=await storeFor(org);                // checks the destination before anything else
  const now=Date.now();
  const prev=await store.readManifest();
  let want=KIND;
  if(KIND==='auto')want=(!prev||new Date(now).getUTCDay()===0)?'full':'incremental';
  if(want==='incremental'&&!prev)want='full';
  const {docs,skipped}=await collect(org);
  let file,manifest;
  if(want==='full'){manifest=bkHashes(docs);file=bkFile('full',org,docs,[],now)}
  else{const d=bkDiff(prev.manifest,docs);manifest=d.manifest;file=bkFile('incremental',org,d.changed,d.deleted,now)}
  const name=backupName(org,want,now);
  await store.write(name,JSON.stringify(file));
  await store.writeManifest({manifest,lastFile:name,at:now,kind:want});
  await setStatus(org,{lastAt:now,lastKind:want,lastOk:true,docCount:file.docCount,skipped,lastError:'',target:TARGET});
  console.log(`${org}: ${want} backup written to ${TARGET} (${file.docCount} records)`);
}
(async()=>{
  const failures=[];
  const ids=orgIds.length?orgIds:(TARGET==='local'?orgIds:Object.keys(folders));
  for(const org of ids){
    try{await runOrg(org)}
    catch(e){
      failures.push(org+': '+(e.message||e));console.error(org,e);
      try{await setStatus(org,{lastAt:Date.now(),lastKind:KIND,lastOk:false,lastError:String(e.message||e),target:TARGET})}catch(_){}
    }
  }
  if(failures.length){await notify('Backup failed: '+failures.join(' | '));process.exit(1)}
  console.log('All backups completed.');
})().catch(async e=>{console.error(e);await notify('Backup crashed: '+(e.message||e));process.exit(1)});
