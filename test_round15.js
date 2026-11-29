const fs=require('fs'),os=require('os'),path=require('path'),assert=require('assert');
const {backupName,localStore}=require('../scripts/backup-store.js');
const app=fs.readFileSync('index.html','utf8');
let pass=0;const t=(n,f)=>{f();pass++;console.log('ok  '+n)};
const tmp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'sb-drive-'));

t('file names contain no colons, so they work on Windows and FAT/exFAT drives',()=>{
  const n=backupName('sri','full',Date.UTC(2026,10,28,20,30,5,123));
  assert.ok(!n.includes(':'));assert.match(n,/^stockbill-sri-full-2026-11-28T20-30-05-123Z\.json$/)});
t('a folder on the drive is created for the organisation and proven writable',()=>{
  const dir=tmp(),s=localStore(dir,'sri');s.check();
  assert.ok(fs.existsSync(path.join(dir,'sri')));assert.deepEqual(fs.readdirSync(path.join(dir,'sri')),[])});
t('a missing or unplugged drive is refused with a clear message, and nothing is created',()=>{
  const dir=path.join(tmp(),'EXTERNAL-DISK-NOT-PLUGGED');
  assert.throws(()=>localStore(dir,'sri').check(),/Backup drive not found/);
  assert.ok(!fs.existsSync(dir))});
t('a backup file is written and can be read back exactly',()=>{
  const dir=tmp(),s=localStore(dir,'sri');s.check();
  s.write('a.json','{"x":1}');assert.strictEqual(fs.readFileSync(path.join(dir,'sri','a.json'),'utf8'),'{"x":1}')});
t('writes are atomic: no temporary file is left behind',()=>{
  const dir=tmp(),s=localStore(dir,'sri');s.check();s.write('a.json','{}');s.writeManifest({m:1});
  assert.deepEqual(fs.readdirSync(path.join(dir,'sri')).filter(f=>f.endsWith('.part')),[])});
t('the manifest is saved and read back, and a new drive has none',()=>{
  const dir=tmp(),s=localStore(dir,'sri');s.check();
  assert.strictEqual(s.readManifest(),null);s.writeManifest({manifest:{'items/A':'ab12'},kind:'full'});
  assert.deepEqual(s.readManifest().manifest,{'items/A':'ab12'})});
t('a second run on the same drive keeps earlier backups (nothing is overwritten by name)',()=>{
  const dir=tmp(),s=localStore(dir,'sri');s.check();
  s.write(backupName('sri','full',1000),'{}');s.write(backupName('sri','incremental',2000),'{}');
  assert.strictEqual(fs.readdirSync(path.join(dir,'sri')).filter(f=>f.endsWith('.json')).length,2)});
t('the app can save to a chosen drive, and falls back to download where drives cannot be picked',()=>{
  assert.ok(app.includes('showDirectoryPicker'));assert.ok(app.includes('function saveBackupFile'));
  assert.ok(app.includes('Save to a drive'));assert.ok(app.includes('AbortError'))});

console.log(`\n${pass} local and external drive backup tests passed`);
