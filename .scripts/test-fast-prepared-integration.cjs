const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto'),{Worker}=require('node:worker_threads');
const repo=path.resolve(__dirname,'..'),app=path.resolve(process.argv[2]);
const {prepareLocalStudy,preparedStudyFile,cancelPreparedStudy}=require(path.join(app,'dist-electron/legacyPreparedCache.js'));
const parser=require(path.join(app,'prepared-runtime/prepared-vendor/dicomParser.min.js'));
const fixture=path.join(repo,'tmp/a06-synthetic-16x16'),walk=p=>fs.readdirSync(p,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(path.join(p,e.name)):[path.join(p,e.name)]);
const source=walk(path.join(fixture,'_viewer')).filter(f=>f.endsWith('.dcm')).sort().slice(0,8),files=source.map(f=>path.relative(fixture,f).replaceAll('\\','/'));
const root=fs.mkdtempSync(path.join(repo,'tmp/fast-unpack-integration-'));
const hash=b=>crypto.createHash('sha256').update(b).digest('hex'),before=source.map(f=>hash(fs.readFileSync(f)));
const bundle={sourceVersion:'test-v1',generationId:'generation1',representationId:'jpeg2000-20x',files};
const wait=ms=>new Promise(r=>setTimeout(r,ms));
function copy(dir){fs.mkdirSync(dir,{recursive:true});files.forEach((f,i)=>{const target=path.join(dir,f);fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(source[i],target);});}
async function main(){
  const study=path.join(root,'study');copy(study);const progress=[];
  await prepareLocalStudy(study,bundle,(...p)=>progress.push(p));assert.deepEqual(progress.at(-1),[8,8]);
  const ready=JSON.parse(fs.readFileSync(path.join(study,'_prepared/ready.json')));assert.equal(ready.unpackMetrics.decoder,'native-openjpeg');assert.equal(ready.unpackMetrics.fallbacks,0);
  files.forEach((f,i)=>{const file=preparedStudyFile(study,f,bundle);assert(file);const ds=parser.parseDicom(fs.readFileSync(file));assert.equal(ds.string('x00020010'),'1.2.840.10008.1.2.1');assert.equal(hash(fs.readFileSync(source[i])),before[i]);});
  const again=[];await prepareLocalStudy(study,bundle,(...p)=>again.push(p));assert.deepEqual(again,[[8,8]]);
  assert.equal(preparedStudyFile(study,files[0],{...bundle,sourceVersion:'new'}),null);
  assert.equal(preparedStudyFile(study,'../escape.dcm',bundle),null);
  const cancel=path.join(root,'cancel');copy(cancel);const pending=prepareLocalStudy(cancel,bundle,()=>{}),rejected=assert.rejects(pending,/прервана/);await wait(30);await cancelPreparedStudy(cancel);await rejected;assert(!preparedStudyFile(cancel,files[0],bundle));
  await prepareLocalStudy(cancel,bundle,()=>{});assert(preparedStudyFile(cancel,files[0],bundle));
  const pids=[],out=path.join(root,'worker-cancel');fs.mkdirSync(out);
  const worker=new Worker(path.join(app,'prepared-runtime/legacyPreparedWorker.cjs'),{workerData:{diagnostics:true,files:Array.from({length:750},(_,i)=>({input:source[0],output:path.join(out,i+'.dcm')}))}});
  await new Promise((resolve,reject)=>{worker.on('error',reject);worker.on('message',m=>{if(m.nativePid)pids.push(m.nativePid);if(pids.length===2)resolve();});});
  await worker.terminate();const alive=pid=>{try{process.kill(pid,0);return true;}catch(e){if(e.code==='ESRCH')return false;throw e;}};
  const end=Date.now()+5000;while(pids.some(alive)&&Date.now()<end)await wait(50);assert(pids.every(p=>!alive(p)),'cancellation must release native children');
  const report={pass:true,version:JSON.parse(fs.readFileSync(path.join(app,'package.json'))).version,ready:ready.unpackMetrics,checks:['full native decode','reused cache','version isolation','path containment','source unchanged','cancel and retry','native children exit on cancellation']};
  fs.writeFileSync(path.join(app,'../fast-integration-test.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
