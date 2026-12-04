/*BACKUP-BEGIN*/
/* ---------- BACKUP CORE (pure; the same text is used by the app and by scripts/backup.js) ---------- */
const BACKUP_ALL_COLLECTIONS=[
  "items","products","warehouses","stock","stock_balances","parties",
  "challans","bills","notes","quotes","projects","eway_bills",
  "purchases","offers","counters","users","audit",
  "staging_vouchers","voucher_keys","vendor_sku_aliases","search_index","audit_logs",
  "expenses","subscription","subscription_history","subscription_payments","subscription_invoices","payment_requests","usage"
];
const BACKUP_ALL_SETTINGS=[
  "settings/company","settings/itemLabels","settings/compliance","settings/ewayConfig","settings/backupStatus","settings/bankRecon"
];
const BACKUP_EXCLUDED_META=[
  {item:"Firebase Auth passwords & tokens",reason:"Managed by Firebase Authentication; never stored in Firestore."},
  {item:"Browser localStorage drafts & session locks",reason:"Temporary device-local UI state, not permanent business records."}
];
// Stable text for any value: the same data always gives the same text, whatever order its keys were written in.
const bkStable=v=>{
  if(Array.isArray(v))return "["+v.map(bkStable).join(",")+"]";
  if(v&&typeof v==="object"){
    if(typeof v.toMillis==="function")return JSON.stringify(v.toMillis());
    return "{"+Object.keys(v).sort().filter(k=>v[k]!==undefined).map(k=>JSON.stringify(k)+":"+bkStable(v[k])).join(",")+"}";
  }
  return JSON.stringify(v===undefined?null:v);
};
// Short fingerprint of a text (FNV-1a, 32 bit). Used only to spot changed documents.
const bkHash=s=>{let h=2166136261;for(let i=0;i<s.length;i++){h^=s.charCodeAt(i);h=Math.imul(h,16777619)}return (h>>>0).toString(16).padStart(8,"0")};
// One fingerprint per document path ("items/ITM001" -> hash)
function bkHashes(docs){const m={};Object.keys(docs).forEach(p=>{m[p]=bkHash(bkStable(docs[p]))});return m};
// What changed since the last backup: changed documents, removed paths, and the new fingerprints to keep.
function bkDiff(prevManifest,docs){
  const cur=bkHashes(docs),changed={},deleted=[];
  Object.keys(docs).forEach(p=>{if(!prevManifest||prevManifest[p]!==cur[p])changed[p]=docs[p]});
  Object.keys(prevManifest||{}).forEach(p=>{if(!(p in docs))deleted.push(p)});
  return {changed,deleted,manifest:cur};
}
// Builds a human-readable backup manifest with collection counts, integrity hash, and excluded items.
function bkBuildManifest(orgId,kind,docs,opts){
  opts=opts||{};
  const counts={};
  Object.keys(docs||{}).forEach(p=>{
    const col=p.startsWith("settings/")?"settings":(p==="_meta/org"?"_meta":p.split("/")[0]);
    counts[col]=(counts[col]||0)+1;
  });
  const payload=bkStable(docs||{});
  return {
    orgId:String(orgId||""),
    kind:String(kind||"full"),
    createdAt:opts.createdAt||Date.now(),
    createdAtIso:new Date(opts.createdAt||Date.now()).toISOString(),
    appBuild:String(opts.appBuild||"16.5"),
    collections:Object.keys(counts).sort(),
    counts,
    docCount:Object.keys(docs||{}).length,
    payloadBytes:payload.length,
    fnvHash:bkHash(payload),
    sha256:opts.sha256||"",
    skipped:Array.isArray(opts.skipped)?opts.skipped:[],
    excluded:BACKUP_EXCLUDED_META,
    status:opts.status||"ok"
  };
}
// A backup file. kind is "full" or "incremental"; createdAt is a number (ms).
function bkFile(kind,orgId,docs,deleted,createdAt,meta){
  const f={format:"stockbill-backup",version:1,kind,orgId,createdAt,docCount:Object.keys(docs).length,deleted:deleted||[],docs};
  if(meta&&typeof meta==="object")f.manifest=meta;
  return f;
}
// Verifies a backup object before upload or restore. Returns {ok, errors, warnings}.
function bkVerifyBackup(file,expectedSha256){
  const errors=[],warnings=[];
  if(!file||typeof file!=="object")return {ok:false,errors:["Backup file is not a valid JSON object."],warnings};
  if(file.format!=="stockbill-backup"||file.version!==1)errors.push("Unsupported backup format or version.");
  if(file.kind!=="full"&&file.kind!=="incremental")errors.push("Backup kind must be full or incremental.");
  if(!file.orgId)errors.push("Backup is missing orgId.");
  if(!file.docs||typeof file.docs!=="object")errors.push("Backup is missing docs map.");
  else{
    const actualCount=Object.keys(file.docs).length;
    if(file.docCount!==actualCount)errors.push(`Document count mismatch: header says ${file.docCount}, found ${actualCount}.`);
    if(file.manifest){
      const payload=bkStable(file.docs);
      if(file.manifest.fnvHash&&file.manifest.fnvHash!==bkHash(payload))errors.push("Backup integrity check failed (payload fingerprint mismatch).");
      if(expectedSha256&&file.manifest.sha256&&file.manifest.sha256!==expectedSha256)errors.push("Backup SHA-256 hash mismatch.");
      if(Array.isArray(file.manifest.skipped)&&file.manifest.skipped.length)warnings.push("Skipped collections: "+file.manifest.skipped.join(", "));
    }
  }
  return {ok:!errors.length,errors,warnings};
}
// Dry-run diff for safe restore: shows what will be created, replaced, or skipped.
function bkRestoreDiff(incomingDocs,existingDocs){
  const inc=incomingDocs||{},ext=existingDocs||{};
  const created=[],replaced=[],skipped=[];
  Object.keys(inc).sort().forEach(p=>{
    if(!(p in ext))created.push(p);
    else if(bkStable(inc[p])!==bkStable(ext[p]))replaced.push(p);
    else skipped.push(p);
  });
  return {created,replaced,skipped,counts:{created:created.length,replaced:replaced.length,skipped:skipped.length,total:Object.keys(inc).length}};
}
// Rebuilds the data: start from one full backup, then apply incremental backups in the order they were taken.
function bkRestore(full,incrementals){
  if(!full||full.format!=="stockbill-backup"||full.version!==1||full.kind!=="full")throw new Error("Start from a FULL backup file.");
  let docs={...full.docs},last=full.createdAt;
  (incrementals||[]).forEach((f,n)=>{
    if(!f||f.format!=="stockbill-backup"||f.kind!=="incremental")throw new Error("Incremental file "+(n+1)+" is not an incremental backup.");
    if(f.orgId!==full.orgId)throw new Error("Incremental file "+(n+1)+" belongs to another organisation.");
    if(!(f.createdAt>last))throw new Error("Incremental files must be in the order they were taken (file "+(n+1)+" is out of order).");
    Object.assign(docs,f.docs);
    (f.deleted||[]).forEach(p=>{delete docs[p]});
    last=f.createdAt;
  });
  return docs;
}
/*BACKUP-END*/

// Used by scripts/backup.js and scripts/restore.js (not part of the page copy)
if(typeof module!=="undefined"&&module.exports){module.exports={BACKUP_ALL_COLLECTIONS,BACKUP_ALL_SETTINGS,BACKUP_EXCLUDED_META,bkStable,bkHash,bkHashes,bkDiff,bkBuildManifest,bkFile,bkVerifyBackup,bkRestoreDiff,bkRestore}}
