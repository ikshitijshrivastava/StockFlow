// Scheduled local backups: file names, pruning that keeps restore chains whole, and the runner.
const assert=require('assert');
const fs=require('fs');
const os=require('os');
const path=require('path');
const {spawnSync}=require('child_process');
const {backupName}=require('../scripts/backup-store.js');
const {parseBackupName,planPrune}=require('../scripts/backup-retention.js');

let pass=0;
const t=(n,f)=>{f();pass++;console.log('ok  '+n)};

const WEEK=7*24*3600*1000;
const T0=Date.UTC(2026,0,4,20,30,0,0); // a Sunday

// Builds a weekly full backup plus two incrementals per week, as backup.js does.
function chain(org,weeks){
  const names=[];
  for(let w=0;w<weeks;w++){
    const base=T0+w*WEEK;
    names.push(backupName(org,'full',base));
    names.push(backupName(org,'incremental',base+1*24*3600*1000));
    names.push(backupName(org,'incremental',base+2*24*3600*1000));
  }
  return names;
}

t('a file name made by the backup code is read back exactly (org, kind, time)',()=>{
  const n=backupName('ORG1','full',Date.UTC(2026,10,29,20,30,0,123));
  const p=parseBackupName(n);
  assert.strictEqual(p.org,'ORG1');
  assert.strictEqual(p.kind,'full');
  assert.strictEqual(p.createdAt,Date.UTC(2026,10,29,20,30,0,123));
});
t('an organisation ID with a hyphen is read correctly',()=>{
  const p=parseBackupName(backupName('ABC-LTD','incremental',T0));
  assert.strictEqual(p.org,'ABC-LTD');
  assert.strictEqual(p.kind,'incremental');
});
t('pruning keeps the newest 2 full backups and their incrementals, and deletes the rest',()=>{
  const names=chain('ORG1',6);
  const plan=planPrune(names,{keepFull:2});
  const cutoff=T0+4*WEEK;
  for(const n of plan.keep){assert.ok(parseBackupName(n).createdAt>=cutoff,'kept an older file: '+n)}
  for(const n of plan.delete){assert.ok(parseBackupName(n).createdAt<cutoff,'deleted a recent file: '+n)}
  assert.strictEqual(plan.keep.length,6);   // weeks 4 and 5, three files each
  assert.strictEqual(plan.delete.length,12);
});
t('no incremental is kept without the full backup it depends on',()=>{
  const plan=planPrune(chain('ORG1',5),{keepFull:3});
  const fulls=plan.keep.map(parseBackupName).filter(p=>p.kind==='full').map(p=>p.createdAt).sort((a,b)=>a-b);
  const oldestFull=fulls[0];
  for(const n of plan.keep){assert.ok(parseBackupName(n).createdAt>=oldestFull,'orphan incremental kept: '+n)}
});
t('when there are fewer full backups than the limit, everything is kept',()=>{
  const names=chain('ORG1',2);
  const plan=planPrune(names,{keepFull:4});
  assert.strictEqual(plan.delete.length,0);
  assert.strictEqual(plan.keep.length,names.length);
});
t('keepFull of 0 is treated as 1, so the latest backup is never removed',()=>{
  const plan=planPrune(chain('ORG1',3),{keepFull:0});
  const latestFull=T0+2*WEEK;
  assert.ok(plan.keep.some(n=>parseBackupName(n).createdAt===latestFull));
});
t('files that are not backups are never deleted',()=>{
  const plan=planPrune([...chain('ORG1',5),'notes.txt','manifest.json'],{keepFull:1});
  assert.ok(plan.keep.includes('notes.txt'));
  assert.ok(plan.keep.includes('manifest.json'));
  assert.ok(!plan.delete.includes('notes.txt'));
});
t('each organisation is pruned separately',()=>{
  const names=[...chain('ORG1',4),...chain('ORG2',1)];
  const plan=planPrune(names,{keepFull:2});
  const org2Deleted=plan.delete.filter(n=>parseBackupName(n).org==='ORG2');
  assert.strictEqual(org2Deleted.length,0);
});

// ---- the runner, end to end, with a fake backup script ----
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'sbsched-'));
const fakeOk=path.join(tmp,'fake-ok.js');
const fakeFail=path.join(tmp,'fake-fail.js');
fs.writeFileSync(fakeOk,'console.log("fake backup written");process.exit(0);');
fs.writeFileSync(fakeFail,'console.error("drive not found");process.exit(1);');
const runner=path.resolve(__dirname,'..','scripts','run-scheduled-backup.js');

function runWith(extraEnv,envFileLines){
  const envFile=path.join(tmp,'backup.env');
  fs.writeFileSync(envFile,envFileLines.join('\n'));
  const log=path.join(tmp,'backup.log');
  const env={...process.env,BACKUP_ENV_FILE:envFile,BACKUP_LOG:log,NTFY_TOPIC:'',...extraEnv};
  const r=spawnSync(process.execPath,[runner],{env,encoding:'utf8'});
  return {status:r.status,out:r.stdout+r.stderr,log:fs.existsSync(log)?fs.readFileSync(log,'utf8'):''};
}

t('runner: a successful backup on a local folder prunes old files and logs it',()=>{
  const dir=path.join(tmp,'drive');
  const orgDir=path.join(dir,'ORG1');
  fs.mkdirSync(orgDir,{recursive:true});
  for(const n of chain('ORG1',4))fs.writeFileSync(path.join(orgDir,n),'{}');
  const r=runWith({BACKUP_SCRIPT:fakeOk},[
    'BACKUP_TARGET=local',`BACKUP_LOCAL_DIR=${dir}`,'ORG_IDS=ORG1','KEEP_FULL=1']);
  assert.strictEqual(r.status,0,r.out);
  assert.ok(r.log.includes('Scheduled backup finished OK.'),r.log);
  assert.ok(r.log.includes('Pruned 9 old backup files.'),r.log);
  const left=fs.readdirSync(orgDir);
  assert.strictEqual(left.length,3,'only the latest full and its incrementals should remain');
  assert.ok(left.every(n=>parseBackupName(n).createdAt>=T0+3*WEEK));
});
t('runner: a failed backup exits with an error and records why',()=>{
  const r=runWith({BACKUP_SCRIPT:fakeFail},['BACKUP_TARGET=local',`BACKUP_LOCAL_DIR=${tmp}`,'ORG_IDS=ORG1']);
  assert.strictEqual(r.status,1);
  assert.ok(r.log.includes('Backup failed (exit 1)'),r.log);
  assert.ok(r.log.includes('drive not found'),r.log);
});
t('runner: a missing settings file is reported clearly',()=>{
  const r=spawnSync(process.execPath,[runner],{env:{...process.env,BACKUP_ENV_FILE:path.join(tmp,'nope.env'),BACKUP_LOG:path.join(tmp,'x.log')},encoding:'utf8'});
  assert.strictEqual(r.status,1);
  assert.ok((r.stdout+r.stderr).includes('Settings file not found'));
});
t('runner: a value that is already set in the environment is not overwritten by the settings file',()=>{
  const dir=path.join(tmp,'drive2');
  const r=runWith({BACKUP_SCRIPT:fakeOk,BACKUP_TARGET:'local',BACKUP_LOCAL_DIR:dir},['BACKUP_LOCAL_DIR=/should/not/use','ORG_IDS=ORG9']);
  assert.strictEqual(r.status,0,r.out);
  assert.ok(r.log.includes('Scheduled backup finished OK.'));
});

fs.rmSync(tmp,{recursive:true,force:true});
console.log(`\n${pass} scheduled-backup checks passed`);
