// Synthetic development data only. Produces a cache for both Electron runtimes.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {prepareScalarVolume}=require('../shared/volume/nodeCache.cjs');
const parser=require('dicom-parser');
const large=process.argv.includes('--large');
const source=path.resolve(__dirname,large?
  '../tmp/windows-legacy-diagnostic-prepared-20261119/desktop-probe-v3-user-data/Studies/legacy-desktop-fixture-123456789-a06-synthetic-16x16/_prepared':
  '../tmp/windows-legacy-diagnostic-prepared-20261119/prepared-cache-test-eII2Mz/_prepared');
const walk=dir=>fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(path.join(dir,e.name)):[path.join(dir,e.name)]);
const files=walk(source).filter(f=>/\.dcm$/i.test(f));
const sourceIdentity=crypto.createHash('sha256').update(JSON.stringify(['synthetic-shared-volume-v1',files])).digest('hex');
const root=path.resolve(__dirname,`../tmp/shared-volume-${large?'large':'small'}`);
const started=Date.now();
prepareScalarVolume({files,sourceIdentity,cacheRoot:root,parser}).then(result=>{
  const report={cacheRoot:root,sourceIdentity,dimensions:result.manifest.dimensions,bytes:result.manifest.byteLength,prepareMs:Date.now()-started};
  fs.writeFileSync(path.join(root,'fixture.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));
}).catch(error=>{console.error(error);process.exitCode=1;});
