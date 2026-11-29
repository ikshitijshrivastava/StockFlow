/*BACKUP-BEGIN*/
/* ---------- BACKUP CORE (pure; the same text is used by the app and by scripts/backup.js) ---------- */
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
// A backup file. kind is "full" or "incremental"; createdAt is a number (ms).
function bkFile(kind,orgId,docs,deleted,createdAt){
  return {format:"stockbill-backup",version:1,kind,orgId,createdAt,docCount:Object.keys(docs).length,deleted:deleted||[],docs};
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
if(typeof module!=="undefined"&&module.exports){module.exports={bkStable,bkHash,bkHashes,bkDiff,bkFile,bkRestore}}
