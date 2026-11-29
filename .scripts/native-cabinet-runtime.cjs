const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {Worker}=require('node:worker_threads');
const {openScalarVolume}=require('./nodeCache.cjs');
const {openPlaneService}=require('./nativePlaneService.cjs');
const {createPreparedVolumeRoutes}=require('./localServer.cjs');
const running=new Map();let active=null,diagnostic=()=>{};
function setDiagnostic(callback){diagnostic=callback;}
function record(event,data){try{diagnostic('native-'+event,data);}catch{}}
function prepareNativeStudy(root,bundle,onProgress=()=>{}){
  root=path.resolve(root);if(running.has(root))return running.get(root).promise;
  const identity=crypto.createHash('sha256').update(JSON.stringify([1,bundle.sourceVersion,bundle.representationId,bundle.generationId,bundle.files])).digest('hex');
  const marker=JSON.parse(fs.readFileSync(path.join(root,'_prepared/ready.json'),'utf8'));
  if(marker.identity!==identity)throw Error('Распакованный снимок относится к предыдущей версии исследования');
  const files=bundle.files.filter(file=>/\.dcm$/i.test(file));
  if(!files.length||files.some(file=>file.includes('\\')||file.split('/').includes('..')||!marker.files.includes(file)))throw Error('Некорректный состав подготовленного исследования');
  const sourceIdentity=crypto.createHash('sha256').update('native-cabinet-v1:'+identity).digest('hex');
  const worker=new Worker(path.join(__dirname,'native-cabinet-worker.cjs'),{workerData:{root,files,sourceIdentity}});
  const started=Date.now();let phase,phaseStarted=started;
  const task={worker,promise:null};
  task.promise=new Promise((resolve,reject)=>{
    let result,error;
    worker.on('message',message=>{if(message.progress){const p=message.progress;if(p.phase!==phase){if(phase)record('preparation-phase',{phase,durationMs:Date.now()-phaseStarted});phase=p.phase;phaseStarted=Date.now();record('preparation-start',{phase});}onProgress(p.done,p.total,p.phase);}if(message.result)result=message.result;if(message.error)error=message.error;});
    worker.on('error',reject);
    worker.on('exit',code=>{running.delete(root);if(phase)record('preparation-phase',{phase,durationMs:Date.now()-phaseStarted});record('preparation-complete',{durationMs:Date.now()-started,code,reused:result?.reused,dimensions:result?.dimensions});if(code===0&&result)resolve(result);else reject(Error(error||'Подготовка объёма прервана (код '+code+')'));});
  });
  // Close/cancel may race the caller attaching its await.
  void task.promise.catch(()=>{});running.set(root,task);return task.promise;
}
async function cancelNativePreparation(root){const task=running.get(path.resolve(root));if(task){await task.worker.terminate();await task.promise.catch(()=>{});}}
function activateNativeStudy(entry){active=entry;}
function createServerResources(getOrigin){
  const entry=active;let volumeTask,nativeTask,closing=false;
  const closeNative=async()=>{const task=nativeTask;nativeTask=null;if(task)await (await task).close();};
  const routes=createPreparedVolumeRoutes({getOrigin,getVolume:async series=>{
    if(closing||!entry||entry.seriesInstanceUID!==series)return null;
    if(!volumeTask){const started=Date.now();volumeTask=openScalarVolume(entry.cacheRoot,entry.sourceIdentity).then(volume=>{record('volume-verified',{durationMs:Date.now()-started});return volume;});}
    return volumeTask;
  },getPlaneService:async(_series,volume)=>{
    if(closing)throw Error('Viewer closed');
    if(!nativeTask){const started=Date.now();nativeTask=openPlaneService({executable:path.join(__dirname,'planeWorker.exe'),directory:volume.directory,manifest:volume.manifest}).then(service=>{
      record('mapper-ready',{durationMs:Date.now()-started});let count=0;
      for(const method of ['plane','curvedRaster']){const original=service[method].bind(service);service[method]=async input=>{const began=Date.now();try{return await original(input);}finally{if(count++<6)record('first-raster',{method,durationMs:Date.now()-began,width:input.width,height:input.height,slab:input.slab||1});}};}
      return service;
    });}
    return nativeTask;
  },closePlaneService:closeNative});
  return {routes,async close(){closing=true;try{await closeNative();}finally{if(volumeTask){const task=volumeTask;volumeTask=null;await (await task).close();}}}};
}
module.exports={prepareNativeStudy,cancelNativePreparation,activateNativeStudy,createServerResources,setDiagnostic};
