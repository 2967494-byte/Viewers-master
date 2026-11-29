// Same prepared volume, UI, runtime and scripted rotation. GPU uses the normal
// volume-rendering pipeline; decoding/download timings are excluded by design.
const {app,BrowserWindow}=require('electron');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const mode=process.argv.includes('--gpu')?'gpu':'planes';
const repo=path.resolve(__dirname,'..'),root=path.join(repo,'tmp/windows-shared-volume-ui');
const profile=path.join(root,'profiles','benchmark-'+mode+'-'+process.versions.electron);
fs.mkdirSync(profile,{recursive:true});
if(!fs.existsSync(path.join(profile,'Studies')))fs.symlinkSync(path.join(repo,'tmp/windows-legacy-diagnostic-prepared-20261119/desktop-probe-v3-user-data/Studies'),path.join(profile,'Studies'),'junction');
app.setPath('userData',profile);process.env.ORBITAL_VOLUME_BACKEND=mode;
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
app.whenReady().then(async()=>{
  let window,server;const file=path.join(root,`benchmark-${mode}-${process.versions.electron}.json`);
  fs.writeFileSync(file,JSON.stringify({pass:false,status:'running'}));
  const run=code=>window.webContents.executeJavaScript(code);
  const memory=()=>app.getAppMetrics().map(p=>({type:p.type,pid:p.pid,workingSetKiB:p.memory?.workingSetSize,peakWorkingSetKiB:p.memory?.peakWorkingSetSize,cpuPercent:p.cpu?.percentCPUUsage}));
  try{
    server=await require(path.join(root,'app/dist-electron/ohifServer.js')).startOhifLocalServer();
    window=new BrowserWindow({show:true,width:1440,height:1000,webPreferences:{backgroundThrottling:false}});
    const started=Date.now();await window.loadURL(server.baseUrl+'/v/legacy-desktop-fixture-123456789-a06-synthetic-16x16');
    const ready=mode==='planes'?`(()=>{const e=window.services?.cornerstoneViewportService?.getRenderingEngine();return ['mpr-axial','mpr-coronal','mpr-sagittal'].every(id=>e?.getViewport(id)?.isSourcePlaneReady?.());})()`:`window.__orbitalPreparedVolume?.ready&&window.cornerstone?.cache.getVolumes()[0]?.loadStatus?.loaded`;
    const until=async(code,ms=90000)=>{const end=Date.now()+ms;while(!await run(code)){assert(Date.now()<end,'viewer readiness timed out');await wait(50);}};
    await until(ready);const openMs=Date.now()-started;await wait(400);
    const resources=await run(`(()=>{const c=window.cornerstone.cache;return {imageCacheBytes:c.getCacheSize(),volumes:c.getVolumes().map(v=>({dimensions:v.dimensions,sizeInBytes:v.sizeInBytes})),heapBytes:performance.memory?.usedJSHeapSize};})()`);
    const before=memory(),nativeBefore=await global.__orbitalNativePlaneTest.stats();
    const interaction=await run(`(async()=>{
      const native=${mode==='planes'},engine=window.services.cornerstoneViewportService.getRenderingEngine(),ids=['mpr-axial','mpr-coronal','mpr-sagittal'];
      const views=ids.map(id=>engine.getViewport(id)),base=views.map(v=>JSON.parse(JSON.stringify(v.getCamera()))),counts=[0,0,0],last=views.map(v=>v.getCurrentImageId?.()),times=[[],[],[]],previous=[null,null,null],versions=[0,0,0],seen=[0,0,0];
      const listeners=views.map((v,j)=>()=>{const key=native?v.getCurrentImageId():versions[j];if(key===(native?last[j]:seen[j]))return;last[j]=key;seen[j]=key;counts[j]++;const now=performance.now();if(previous[j]!==null)times[j].push(now-previous[j]);previous[j]=now;});
      views.forEach((v,j)=>v.element.addEventListener(window.cornerstone.Enums.Events.IMAGE_RENDERED,listeners[j]));
      const rotate=(v,a,axis)=>{const c=Math.cos(a),s=Math.sin(a);return axis===0?[v[0],c*v[1]-s*v[2],s*v[1]+c*v[2]]:[c*v[0]-s*v[1],s*v[0]+c*v[1],v[2]];};
      const gaps=[];let ticks=0,previousTick=performance.now();const start=previousTick;
      while(performance.now()-start<4000){const now=performance.now();gaps.push(now-previousTick);previousTick=now;const a=Math.sin((now-start)/800)*.35;
        views.forEach((v,j)=>{const c=base[j],n=rotate(c.viewPlaneNormal,a,j===0?0:2),up=rotate(c.viewUp,a,j===0?0:2),d=Math.hypot(...c.position.map((p,i)=>p-c.focalPoint[i]));versions[j]++;v.setCamera({viewPlaneNormal:n,viewUp:up,focalPoint:c.focalPoint,position:c.focalPoint.map((p,i)=>p+n[i]*d)});v.render();});ticks++;await new Promise(r=>setTimeout(r,16));}
      views.forEach((v,j)=>v.element.removeEventListener(window.cornerstone.Enums.Events.IMAGE_RENDERED,listeners[j]));
      const percentile=(values,p)=>{const s=[...values].sort((a,b)=>a-b);return s.length?s[Math.min(s.length-1,Math.floor(s.length*p))]:null;};
      return {durationMs:performance.now()-start,ticks,completedFrames:counts,frameIntervalMedianMs:times.map(t=>percentile(t,.5)),frameIntervalP95Ms:times.map(t=>percentile(t,.95)),inputGapP95Ms:percentile(gaps,.95),inputGapMaxMs:Math.max(...gaps)};
    })()`);
    const settleStarted=Date.now();await until(ready);const finalSettleMs=Date.now()-settleStarted;
    const after=memory(),nativeAfter=await global.__orbitalNativePlaneTest.stats();
    const report={pass:true,mode,electron:process.versions.electron,openMs,resources,before,after,nativeBefore,nativeAfter,interaction,finalSettleMs,note:'Development PC, warm prepared synthetic 800×800×750 source. GPU uses adaptive volume policy. No DICOM decoding comparison; OS working sets include reclaimable mapped pages.'};
    fs.writeFileSync(file,JSON.stringify(report,null,2));console.log(JSON.stringify(report));
  }catch(error){fs.writeFileSync(file,JSON.stringify({pass:false,mode,error:String(error)},null,2));console.error(error);process.exitCode=1;}
  finally{if(window&&!window.isDestroyed()){await run(`window.dispatchEvent(new Event('beforeunload'))`).catch(()=>{});await wait(100);window.destroy();}await server?.close();app.exit(process.exitCode||0);}
});
