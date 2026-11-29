const {parentPort,workerData}=require('node:worker_threads');
const {importLocalStudy}=require('./localStudy.cjs');
const {cancellation,...input}=workerData;
const flag=cancellation&&new Int32Array(cancellation);
const signal={get aborted(){return !!flag&&Atomics.load(flag,0)!==0;}};
let lastPhase,lastSent=0;
importLocalStudy({...input,signal,onProgress:progress=>{
  const now=Date.now();
  if(progress.phase!==lastPhase||progress.completed===progress.total||now-lastSent>=100){
    lastPhase=progress.phase;lastSent=now;parentPort.postMessage({progress});
  }
}})
  .then(result=>parentPort.postMessage({result}))
  .catch(error=>{parentPort.postMessage({error:String(error.message||error)});process.exitCode=1;});
