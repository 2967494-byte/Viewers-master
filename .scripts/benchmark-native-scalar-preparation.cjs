// Compare only scalar assembly, using identical already decoded test inputs.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const repo=path.resolve(__dirname,'..'),stage=path.join(repo,'tmp/windows-native-cabinet-20261120');
const fixture=path.join(repo,'tmp/windows-legacy-diagnostic-prepared-20261119/desktop-probe-v3-user-data/Studies/legacy-desktop-fixture-123456789-a06-synthetic-16x16');
const root=fs.mkdtempSync(path.join(repo,'tmp/scalar-assembly-benchmark-'));
const original=path.join(stage,'release/win-unpacked/resources/native-runtime');
for(const name of ['nodeCache.cjs','manifest.cjs'])fs.copyFileSync(path.join(original,name),path.join(root,name));
const old=require(path.join(root,'nodeCache.cjs')),current=require('../shared/volume/nodeCache.cjs');
const parser=require(path.join(stage,'app/native-runtime/vendor/dicomParser.min.js'));
const bundle=JSON.parse(fs.readFileSync(path.join(fixture,'bundle.json')));
const files=bundle.files.filter(f=>/\.dcm$/i.test(f)).map(f=>path.join(fixture,'_prepared',f));
async function run(){
  const results=[];
  for(const [name,implementation] of [['before',old],['after',current]]){
    const start=Date.now(),value=await implementation.prepareScalarVolume({files,sourceIdentity:'a'.repeat(64),cacheRoot:path.join(root,name),parser});
    results.push({name,durationMs:Date.now()-start,manifest:value.manifest});
  }
  assert.deepEqual(results[0].manifest,results[1].manifest,'all geometry, pixels hash, range and frames must match');
  const report={pass:true,frames:files.length,dimensions:results[0].manifest.dimensions,bytes:results[0].manifest.byteLength,beforeMs:results[0].durationMs,afterMs:results[1].durationMs,speedup:results[0].durationMs/results[1].durationMs,scope:'scalar-file assembly only, development PC, sequential runs with OS filesystem cache; excludes JPEG2000 decode and viewer startup',identicalManifest:true};
  fs.writeFileSync(path.join(stage,'scalar-assembly-benchmark.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));
}
run().catch(e=>{console.error(e);process.exitCode=1;});
