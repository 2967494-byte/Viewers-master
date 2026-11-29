// Resource ownership regression: original UI, isolated synthetic study/profile.
const {app,BrowserWindow}=require('electron');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const repo=path.resolve(__dirname,'..'),root=path.join(repo,'tmp/windows-shared-volume-ui');
const profile=path.join(root,'profiles','native-reopen-'+process.versions.electron);
fs.mkdirSync(profile,{recursive:true});
if(!fs.existsSync(path.join(profile,'Studies')))fs.symlinkSync(path.join(repo,'tmp/windows-legacy-diagnostic-prepared-20261119/desktop-probe-v3-user-data/Studies'),path.join(profile,'Studies'),'junction');
app.setPath('userData',profile);process.env.ORBITAL_VOLUME_BACKEND='planes';
const workers=[],volumes=[];
// Instrument the actual modules used by the staged server, without changing it.
const native=require('../shared/volume/nativePlaneService.cjs'),openNative=native.openPlaneService;
native.openPlaneService=async options=>{
  const service=await openNative(options),entry={pid:service.pid,closed:false,inFlight:0};workers.push(entry);
  for(const method of ['plane','curvedRaster']){
    const original=service[method].bind(service);
    service[method]=async input=>{entry.inFlight++;try{return await original(input);}finally{entry.inFlight--;}};
  }
  const close=service.close.bind(service);
  service.close=async()=>{await close();entry.closed=true;};return service;
};
const cache=require('../shared/volume/nodeCache.cjs'),openVolume=cache.openScalarVolume;
cache.openScalarVolume=async(...args)=>{
  const volume=await openVolume(...args),entry={closed:false};volumes.push(entry);
  const close=volume.close.bind(volume);volume.close=async()=>{await close();entry.closed=true;};return volume;
};
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const alive=pid=>{try{process.kill(pid,0);return true;}catch(error){if(error.code==='ESRCH')return false;throw error;}};
app.whenReady().then(async()=>{
  let window,server;const cycles=[],errors=[];
  const reportFile=path.join(root,'native-reopen-'+process.versions.electron+'.json');
  fs.writeFileSync(reportFile,JSON.stringify({pass:false,status:'running'}));
  const run=code=>window.webContents.executeJavaScript(code);
  async function until(check,message,timeout=30000){const end=Date.now()+timeout;while(!await check()){assert(Date.now()<end,message);await wait(50);}}
  try{
    window=new BrowserWindow({show:false,width:1440,height:1000,webPreferences:{backgroundThrottling:false}});
    window.webContents.on('render-process-gone',(_event,detail)=>errors.push(detail.reason));
    const startServer=require(path.join(root,'app/dist-electron/ohifServer.js')).startOhifLocalServer;
    for(let cycle=0;cycle<6;cycle++){
      const started=Date.now();server=await startServer();
      await window.loadURL(server.baseUrl+'/v/legacy-desktop-fixture-123456789-a06-synthetic-16x16');
      await run(`window.__reopenErrors=[];window.addEventListener('error',e=>window.__reopenErrors.push(e.message));window.addEventListener('unhandledrejection',e=>window.__reopenErrors.push(String(e.reason)));`);
      await until(()=>run(`(()=>{const e=window.services?.cornerstoneViewportService?.getRenderingEngine();return ['mpr-axial','mpr-coronal','mpr-sagittal'].every(id=>e?.getViewport(id)?.isSourcePlaneReady?.());})()`),'three source planes must become ready');
      const openMs=Date.now()-started;
      assert.equal(workers.filter(w=>!w.closed).length,1,'only one native worker may own this study');
      assert.equal(volumes.filter(v=>!v.closed).length,1,'only one scalar file handle may remain open');
      const nativeId=workers.at(-1).pid;
      const before=await run(`(()=>{const c=window.cornerstone.cache;return {volumes:c.getVolumes().length,bytes:c.getCacheSize()};})()`);
      assert.equal(before.volumes,0,'native mode must never allocate a GPU volume');
      if(cycle%2){
        await run(`(()=>{const v=window.services.cornerstoneViewportService.getRenderingEngine().getViewport('mpr-axial');v.setSlabThickness(100);v.scrollSourceLayers(320);})()`);
        await until(()=>workers.at(-1).inFlight>0,'heavy calculation must start before cancellation',5000);
      }
      const closing=Date.now();
      await run(`window.dispatchEvent(new Event('beforeunload'));`);
      await until(()=>run(`window.__orbitalNativePlanes?.closed`),'renderer close must finish',10000);
      await until(()=>!alive(nativeId),'native process must actually exit',5000);
      assert(workers.at(-1).closed,'worker close promise must finish');
      assert.equal(workers.at(-1).inFlight,0,'in-flight native request must settle');
      const after=await run(`(()=>{const c=window.cornerstone.cache;return {bytes:c.getCacheSize(),volumes:c.getVolumes().length,annotations:window.cornerstoneTools.annotation.state.getAllAnnotations().filter(a=>a.metadata?.dentalSourceIdentity).length,errors:window.__reopenErrors};})()`);
      assert.equal(after.volumes,0);assert.equal(after.annotations,0);assert.deepEqual(after.errors,[]);
      assert(after.bytes<before.bytes,'calculated plane buffers must leave the image cache');
      await window.loadURL('about:blank');await server.close();server=null;
      assert(volumes.every(v=>v.closed),'server close must release every scalar handle');
      assert(workers.every(w=>w.closed&&!alive(w.pid)),'no previous native process may survive');
      const memory=app.getAppMetrics().map(p=>({type:p.type,workingSetKiB:p.memory?.workingSetSize,peakWorkingSetKiB:p.memory?.peakWorkingSetSize}));
      const result={cycle:cycle+1,openMs,closeMs:Date.now()-closing,cancelledInFlight:!!(cycle%2),cacheBeforeBytes:before.bytes,cacheAfterBytes:after.bytes,liveNativeWorkers:0,openScalarHandles:0,memory};
      cycles.push(result);console.log(JSON.stringify(result));
    }
    assert.deepEqual(errors,[]);
    fs.writeFileSync(reportFile,JSON.stringify({pass:true,electron:process.versions.electron,cycles,errors,note:'Development PC; OS working sets include reclaimable pages and are not an old-laptop benchmark.'},null,2));
  }catch(error){fs.writeFileSync(reportFile,JSON.stringify({pass:false,error:String(error),cycles,errors},null,2));console.error(error);process.exitCode=1;}
  finally{window?.destroy();await server?.close();app.exit(process.exitCode||0);}
});
