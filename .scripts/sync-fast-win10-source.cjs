// Authorized Win10+ update; backup the touched files before writing.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const repo=path.resolve(__dirname,'..'),stage=path.join(repo,'tmp/windows10-fast-unpack-20261120/app');
const target='C:/Users/Matvey/Documents/Projects/orbital_win_doc',backup=path.join(repo,'tmp/windows10-fast-unpack-20261120/source-backup');
if(fs.existsSync(backup))throw Error('Source backup already exists; do not apply twice');fs.mkdirSync(backup,{recursive:true});
const files=['electron/main.ts','electron/studyManager.ts','electron/ohifServer.ts','electron/legacyPreparedCache.ts','src/App.tsx','src/components/PatientDetailView.tsx','package.json'];
const hashes={};
for(const file of files){const old=path.join(target,file);if(fs.existsSync(old)){const bytes=fs.readFileSync(old),copy=path.join(backup,file);fs.mkdirSync(path.dirname(copy),{recursive:true});fs.writeFileSync(copy,bytes);hashes[file]=crypto.createHash('sha256').update(bytes).digest('hex');}}
fs.writeFileSync(path.join(backup,'hashes.json'),JSON.stringify(hashes,null,2));
for(const file of files.filter(f=>f!=='package.json'))fs.copyFileSync(path.join(stage,file),path.join(target,file));
const pkg=JSON.parse(fs.readFileSync(path.join(stage,'package.json')));pkg.build.directories.output='release';pkg.build.extraResources=pkg.build.extraResources.map(r=>({...r,from:r.to==='ohif-dist'?'../Viewers-master/platform/app/dist':r.from}));
fs.writeFileSync(path.join(target,'package.json'),JSON.stringify(pkg,null,2));
fs.cpSync(path.join(stage,'prepared-runtime'),path.join(target,'prepared-runtime'),{recursive:true});
console.log(JSON.stringify({pass:true,source:target,version:pkg.version,backedUpFiles:Object.keys(hashes)}));
