// Runs scripts/backup.js on a schedule from a computer you control (Windows Task Scheduler, cron, launchd).
// Settings come from a KEY=VALUE file kept OUTSIDE the repository (BACKUP_ENV_FILE, default ./backup.env).
// Destinations: BACKUP_TARGET=local with BACKUP_LOCAL_DIR, or BACKUP_TARGET=drive (Google Drive).
// Local folders are pruned to the newest KEEP_FULL full backups (restore chains are never broken).
// Failures are logged, and sent to ntfy when NTFY_TOPIC is set.
const fs=require('fs');
const path=require('path');
const {spawnSync}=require('child_process');
const {planPrune}=require('./backup-retention.js');

const REPO=path.resolve(__dirname,'..');
const envFile=path.resolve(process.env.BACKUP_ENV_FILE||path.join(REPO,'backup.env'));
const logFile=process.env.BACKUP_LOG||path.join(path.dirname(envFile),'backup.log');

function log(msg){
  const line=`${new Date().toISOString()} ${msg}\n`;
  process.stdout.write(line);
  try{fs.appendFileSync(logFile,line)}catch(e){process.stderr.write(`could not write log: ${e.message}\n`)}
}

// KEY=VALUE lines. Blank lines and lines starting with # are ignored. Existing variables win.
function loadEnvFile(file){
  if(!fs.existsSync(file))throw new Error(`Settings file not found: ${file}. Copy backup.env.example and fill it in.`);
  for(const raw of fs.readFileSync(file,'utf8').split(/\r?\n/)){
    const line=raw.trim();
    if(!line||line.startsWith('#'))continue;
    const eq=line.indexOf('=');
    if(eq<1)continue;
    const key=line.slice(0,eq).trim();
    let val=line.slice(eq+1).trim();
    if(/^".*"$|^'.*'$/.test(val))val=val.slice(1,-1);
    if(process.env[key]===undefined)process.env[key]=val;
  }
}

async function notify(message){
  if(!process.env.NTFY_TOPIC)return;
  try{
    await fetch(`https://ntfy.sh/${process.env.NTFY_TOPIC}`,{method:'POST',
      headers:{Title:'StockBill backup problem',Priority:'high'},body:message});
  }catch(e){log(`could not send alert: ${e.message}`)}
}

function prune(){
  const dir=process.env.BACKUP_LOCAL_DIR;
  const orgs=(process.env.ORG_IDS||'').split(',').map(s=>s.trim()).filter(Boolean);
  let removed=0;
  for(const org of orgs){
    const folder=path.join(dir,org);
    if(!fs.existsSync(folder))continue;
    const plan=planPrune(fs.readdirSync(folder),{keepFull:Number(process.env.KEEP_FULL||4)});
    for(const name of plan.delete){
      fs.unlinkSync(path.join(folder,name));
      removed++;
    }
    log(`${org}: kept ${plan.keep.length} files, removed ${plan.delete.length}`);
  }
  return removed;
}

async function main(){
  loadEnvFile(envFile);
  log(`Scheduled backup started (target: ${process.env.BACKUP_TARGET||'drive'})`);
  const script=process.env.BACKUP_SCRIPT||path.join(REPO,'scripts','backup.js');
  const run=spawnSync(process.execPath,[script],{cwd:REPO,env:process.env,encoding:'utf8'});
  if(run.stdout)log(run.stdout.trim());
  if(run.stderr)log(run.stderr.trim());
  if(run.status!==0){
    const why=`Backup failed (exit ${run.status}). The drive may be unplugged or the settings may be wrong. See ${logFile}.`;
    log(why);
    await notify(why);
    process.exitCode=1;
    return;
  }
  if((process.env.BACKUP_TARGET||'drive')==='local'){
    try{
      log(`Pruned ${prune()} old backup files.`);
    }catch(e){
      log(`Prune failed: ${e.message}. The new backup is still saved.`);
      await notify(`Backup saved, but cleaning old files failed: ${e.message}`);
    }
  }
  log('Scheduled backup finished OK.');
}

main().catch(async e=>{
  log(`Scheduled backup crashed: ${e.message}`);
  await notify(`Scheduled backup crashed: ${e.message}`);
  process.exitCode=1;
});
