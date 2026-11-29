// Where scheduled backups are written: a folder on any local or external drive.
// Files are written under a temporary name and renamed only when complete, so a drive that is
// unplugged mid-write cannot leave a half-written backup that looks valid.
const fs=require('fs');
const path=require('path');

// File name that is safe on Windows, Mac, Linux and exFAT/FAT32 drives (no colons).
function backupName(org,kind,now){
  const stamp=new Date(now).toISOString().replace(/[:.]/g,'-');
  return `stockbill-${org}-${kind}-${stamp}.json`;
}

function localStore(dir,org){
  const base=path.join(dir,org);
  const writeAtomic=(file,text)=>{
    const tmp=file+'.part';
    fs.writeFileSync(tmp,text);
    fs.renameSync(tmp,file);
  };
  return {
    // Confirms the drive is there and writable before anything is collected.
    check(){
      if(!fs.existsSync(dir))throw new Error(`Backup drive not found at ${dir}. Connect the drive and run the backup again.`);
      fs.mkdirSync(base,{recursive:true});
      const probe=path.join(base,'.write-test');
      fs.writeFileSync(probe,'ok');fs.unlinkSync(probe);
    },
    readManifest(){
      const p=path.join(base,'manifest.json');
      return fs.existsSync(p)?JSON.parse(fs.readFileSync(p,'utf8')):null;
    },
    write(name,text){writeAtomic(path.join(base,name),text);},
    writeManifest(obj){writeAtomic(path.join(base,'manifest.json'),JSON.stringify(obj));},
    location(){return base;}
  };
}
module.exports={backupName,localStore};
