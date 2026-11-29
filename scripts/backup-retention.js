// Keeps local backups restorable while limiting disk use.
// A restore needs one full backup plus the incremental backups taken after it. Pruning therefore
// never deletes anything from the oldest full backup that is kept onward, and it never touches
// file names it does not recognise.
const NAME=/^stockbill-(.+?)-(full|incremental)-(\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z)\.json$/;

// Reads org, kind and time from a file name made by backupName() in backup-store.js.
function parseBackupName(name){
  const m=NAME.exec(name);
  if(!m)return null;
  const [,org,kind,stamp]=m;
  const iso=stamp.replace(/^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z$/,'$1T$2:$3:$4.$5Z');
  const createdAt=Date.parse(iso);
  if(Number.isNaN(createdAt))return null;
  return {org,kind,createdAt,name};
}

// names: file names found in one folder. Returns which names to keep and which to delete.
function planPrune(names,{keepFull=4}={}){
  const keepCount=Math.max(1,Math.floor(keepFull));
  const byOrg={};
  for(const n of names){
    const p=parseBackupName(n);
    if(p)(byOrg[p.org]??=[]).push(p);
  }
  const keep=[],del=[];
  for(const org of Object.keys(byOrg)){
    const items=byOrg[org].sort((a,b)=>a.createdAt-b.createdAt);
    const fulls=items.filter(i=>i.kind==='full');
    if(fulls.length<=keepCount){
      keep.push(...items.map(i=>i.name));
      continue;
    }
    const cutoff=fulls[fulls.length-keepCount].createdAt;
    for(const i of items)(i.createdAt>=cutoff?keep:del).push(i.name);
  }
  // Unrecognised files are never deleted.
  for(const n of names)if(!parseBackupName(n))keep.push(n);
  return {keep,delete:del};
}

module.exports={parseBackupName,planPrune};
