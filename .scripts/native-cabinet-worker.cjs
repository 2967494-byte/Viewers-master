const {parentPort,workerData}=require('node:worker_threads');
const fs=require('node:fs'),path=require('node:path');
const parser=require(path.join(__dirname,'vendor/dicomParser.min.js'));
const {prepareScalarVolume,openScalarVolume,readPreparedHeader}=require('./nodeCache.cjs');
const {selectVolumeEntries}=require('./localSeries.cjs');
const {root,files,sourceIdentity}=workerData;
const cacheRoot=path.join(root,'_native');
const progress=(done,total,phase='volume')=>parentPort.postMessage({progress:{done,total,phase}});
async function run(){
  try{
    progress(0,files.length,'verify');
    const volume=await openScalarVolume(cacheRoot,sourceIdentity);
    const result={cacheRoot,sourceIdentity,seriesInstanceUID:volume.manifest.seriesInstanceUID,dimensions:volume.manifest.dimensions,reused:true};
    await volume.close();progress(files.length,files.length,'verify');return result;
  }catch(error){if(error.code!=='ENOENT'&&!/Stale|checksum|Truncated/.test(error.message))throw error;}
  const entries=[];
  for(let i=0;i<files.length;i++){
    const file=path.resolve(root,'_prepared',files[i]);
    if(!file.startsWith(path.join(root,'_prepared')+path.sep))throw Error('Invalid prepared source path');
    const ds=await readPreparedHeader(file,parser);
    const vector=(tag,size)=>{const values=ds.string(tag)?.split('\\');return values?.length===size&&values.every(v=>v.trim()!==''&&Number.isFinite(Number(v)));};
    entries.push({file,header:{seriesUID:ds.string('x0020000e'),samples:ds.uint16('x00280002'),photo:ds.string('x00280004'),frames:Number(ds.string('x00280008')||1),spatial:!!(vector('x00200032',3)&&vector('x00200037',6)),derived:(ds.string('x00080008')||'').split('\\').includes('DERIVED')}});
    progress(i+1,files.length,'index');
  }
  const selected=selectVolumeEntries(entries);
  progress(0,selected.length,'volume');
  const volume=await prepareScalarVolume({files:selected.map(e=>e.file),sourceIdentity,cacheRoot,parser,onProgress:progress});
  return {cacheRoot,sourceIdentity,seriesInstanceUID:volume.manifest.seriesInstanceUID,dimensions:volume.manifest.dimensions,reused:false};
}
run().then(result=>parentPort.postMessage({result})).catch(error=>{parentPort.postMessage({error:String(error.message||error)});process.exitCode=1;});
