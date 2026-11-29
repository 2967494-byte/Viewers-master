const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'../tmp/windows-legacy-diagnostic-prepared-20261119');
const {prepareLocalStudy,preparedStudyFile,cancelPreparedStudy}=require(path.join(root,'app/dist-electron/legacyPreparedCache.js'));
const parser=require('dicom-parser');
const vm=require('node:vm'),ts=require('typescript');
const memoryContext={exports:{},window:{}};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname,'legacyPreparedImageMemory.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText,memoryContext);
const pixels=new Int16Array([-1024,42,2047]);let released=0;
const image={data:{string:tag=>tag==='x00020010'?'1.2.840.10008.1.2.1':'1',byteArray:new Uint8Array(100)},getPixelData:()=>pixels};
assert(memoryContext.exports.releasePreparedImageSource(image,()=>released++));
assert.equal(image.getPixelData(),pixels);assert.equal(image.data,undefined);assert.equal(released,1);
assert.equal(memoryContext.exports.releasePreparedImageSource({data:{string:()=> '1.2.840.10008.1.2.4.90'}},()=>released++),false);
assert.equal(released,1,'compressed paths keep their existing lifecycle');
const fixture=path.resolve(__dirname,'../tmp/a06-synthetic-16x16');
const walk=dir=>fs.readdirSync(dir,{withFileTypes:true}).flatMap(entry=>entry.isDirectory()?walk(path.join(dir,entry.name)):[path.join(dir,entry.name)]);
const relative=walk(path.join(fixture,'_viewer')).filter(file=>file.endsWith('.dcm')).slice(0,3).map(file=>path.relative(fixture,file).replaceAll('\\','/'));
const hash=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
async function main(){
  assert.equal(relative.length,3);
  const study=fs.mkdtempSync(path.join(root,'prepared-cache-test-'));
  fs.mkdirSync(study,{recursive:true});
  for(const rel of relative){fs.mkdirSync(path.dirname(path.join(study,rel)),{recursive:true});fs.copyFileSync(path.join(fixture,rel),path.join(study,rel));}
  const original=relative.map(rel=>hash(path.join(study,rel)));
  const bundle={sourceVersion:'test-v1',generationId:'generation1',representationId:'jpeg2000-20x',files:relative};
  const progress=[];
  await prepareLocalStudy(study,bundle,(done,total)=>progress.push([done,total]));
  assert.deepEqual(progress.at(-1),[3,3]);
  for(let i=0;i<relative.length;i++){
    const rel=relative[i],prepared=preparedStudyFile(study,rel,bundle);
    assert(prepared,'ready cache must resolve');
    assert.equal(hash(path.join(study,rel)),original[i],'compressed source unchanged');
    const source=parser.parseDicom(fs.readFileSync(path.join(study,rel))),output=parser.parseDicom(fs.readFileSync(prepared));
    assert.equal(output.string('x00020010'),'1.2.840.10008.1.2.1');
    for(const tag of ['x0020000d','x0020000e','x00080018','x00200032','x00200037','x00280030','x00281052','x00281053'])assert.equal(output.string(tag),source.string(tag),tag+' metadata unchanged');
    for(const tag of ['x00280010','x00280011','x00280100','x00280101','x00280103'])assert.equal(output.uint16(tag),source.uint16(tag),tag+' pixel metadata unchanged');
  }
  const again=[];await prepareLocalStudy(study,bundle,(...args)=>again.push(args));
  assert.deepEqual(again,[[3,3]],'ready cache reused without starting decode');
  assert.equal(preparedStudyFile(study,relative[0],{...bundle,sourceVersion:'new-version'}),null,'old cache never used for new source version');
  assert.equal(preparedStudyFile(study,'../escape.dcm',bundle),null);
  // Cancel a larger preparation; no completion marker can be published.
  const cancelled=fs.mkdtempSync(path.join(root,'prepared-cache-cancellation-test-'));fs.mkdirSync(cancelled,{recursive:true});
  for(const rel of relative){fs.mkdirSync(path.dirname(path.join(cancelled,rel)),{recursive:true});fs.copyFileSync(path.join(study,rel),path.join(cancelled,rel));}
  const promise=prepareLocalStudy(cancelled,bundle,()=>{});
  const rejected=assert.rejects(promise,/прервана/);
  // Allow async directory creation to finish and the worker to be registered.
  await new Promise(resolve=>setTimeout(resolve,20));
  await cancelPreparedStudy(cancelled);await rejected;
  assert.equal(preparedStudyFile(cancelled,relative[0],bundle),null,'partial cache is not served');
  await prepareLocalStudy(cancelled,bundle,()=>{});
  assert(preparedStudyFile(cancelled,relative[0],bundle),'retry recovers partial preparation');
  console.log('PASS: actual JPEG2000 -> explicit LE, stored pixel validation, geometry/UID/rescale preserved, source unchanged, reuse/version isolation, cancellation and retry.');
}
main().catch(error=>{console.error(error);process.exitCode=1;});
