const fs=require('node:fs'),path=require('node:path');
const repo=path.resolve(__dirname,'..');
const apps=['tmp/windows10-fast-unpack-20261120/app','tmp/windows-native-cabinet-20261120/app'].map(p=>path.join(repo,p));
for(const app of apps){
  const runtime=path.join(app,'prepared-runtime');
  fs.copyFileSync(path.join(__dirname,'fastPreparedWorker.cjs'),path.join(runtime,'legacyPreparedWorker.cjs'));
  for(const file of ['fast-dicom.cjs','native-adapter.cjs'])fs.copyFileSync(path.join(__dirname,'native-decode-benchmark',file),path.join(runtime,file));
  fs.copyFileSync(path.join(repo,'tmp/decoder-native-benchmark-20261120/build/openjpeg/bin/Release/decode-benchmark.exe'),path.join(runtime,'jpeg2000-decode.exe'));
  fs.copyFileSync(path.join(repo,'tmp/decoder-native-benchmark-20261120/openjpeg/LICENSE'),path.join(runtime,'OpenJPEG-LICENSE.txt'));
  const file=path.join(app,'electron/legacyPreparedCache.ts');let ts=fs.readFileSync(file,'utf8').replace(/\r\n/g,'\n');
  if(!ts.includes('let done=false,unpackMetrics'))ts=ts.replace('let done=false;','let done=false,unpackMetrics:unknown;').replace('if(message.ready){done=true;return;}','if(message.ready){done=true;unpackMetrics=message.metrics;return;}').replace('JSON.stringify({identity:identity(bundle),files})','JSON.stringify({identity:identity(bundle),files,unpackMetrics})');
  fs.writeFileSync(file,ts);
}
const file=path.join(apps[1],'package.json'),pkg=JSON.parse(fs.readFileSync(file));pkg.version='0.1.8-native.3';fs.writeFileSync(file,JSON.stringify(pkg,null,2));
console.log('Installed shared fast unpack module in both isolated app stages');
