const {app,BrowserWindow}=require('electron');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const repo=path.resolve(__dirname,'..'),root=path.join(repo,'tmp/web-source-memory-20261120'),variant=process.argv[2];
const studyToken=process.env.ORBITAL_WEB_BENCH_STUDY || 'legacy-desktop-fixture-123456789-a06-synthetic-16x16';
const compressed=process.env.ORBITAL_WEB_BENCH_COMPRESSED==='1',label=process.env.ORBITAL_WEB_BENCH_LABEL || variant+(compressed?'-compressed':'');
assert(['baseline','optimized'].includes(variant));
const profile=path.join(root,'profiles',label);fs.mkdirSync(profile,{recursive:true});
if(!fs.existsSync(path.join(profile,'Studies')))fs.symlinkSync(process.env.ORBITAL_WEB_BENCH_STUDIES || path.join(repo,'tmp/windows10-fast-unpack-20261120/test-profile/Studies'),path.join(profile,'Studies'),'junction');
app.setPath('userData',profile);app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
const compiled=path.join(root,'bench-app/dist-electron');fs.mkdirSync(compiled,{recursive:true});
const stage=path.join(repo,'tmp/windows10-fast-unpack-20261120/app');
fs.cpSync(path.join(stage,'dist-electron'),compiled,{recursive:true});
const file=path.join(compiled,'ohifServer.js');let code=fs.readFileSync(file,'utf8');code=code.replace('function resolveOhifDistDir() {',`function resolveOhifDistDir() { return ${JSON.stringify(process.env.ORBITAL_WEB_BENCH_DIST || path.join(root,variant))};`);
code=code.replace('res.end(patched);',`res.end(patched+';window.config.viewerIntegration.resolveUrl='+JSON.stringify(localResolveUrl)+';window.config.s3.endpoint='+JSON.stringify(localOrigin)+';');`);
if(process.env.ORBITAL_WEB_BENCH_RESOURCE_PROFILE){
 const weak=process.env.ORBITAL_WEB_BENCH_RESOURCE_PROFILE==='weak';
 const profileScript=`Object.defineProperty(navigator,'deviceMemory',{get:()=>${weak?4:8}});Object.defineProperty(navigator,'hardwareConcurrency',{get:()=>${weak?4:16}});`;
 assert(code.includes('res.end(patched+'),'Config injection anchor');
 code=code.replace('res.end(patched+',`res.end(${JSON.stringify(profileScript)}+patched+`);
}
if(compressed)code=code.replace('(localBundle && (0, legacyPreparedCache_1.preparedStudyFile)(studyRoot, fileRel, localBundle)) || ','');fs.writeFileSync(file,code);
if(!fs.existsSync(path.join(root,'bench-app/cpu-viewer')))fs.symlinkSync(path.join(stage,'cpu-viewer'),path.join(root,'bench-app/cpu-viewer'),'junction');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
app.whenReady().then(async()=>{
  let window,server;const report=path.join(root,label+'-measurement.json');
  try{
    server=await require(file).startOhifLocalServer();window=new BrowserWindow({width:1440,height:1000,show:true,webPreferences:{contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}});
    const wc=window.webContents;
    await window.loadURL('about:blank');
    wc.debugger.attach('1.3');
    const resourceProfile=process.env.ORBITAL_WEB_BENCH_RESOURCE_PROFILE;
    wc.on('console-message',(event,level,message)=>{if((event.level??level)>=2||['error','warning'].includes(event.level))console.error(String(event.message||message).slice(0,1200));});
    const start=Date.now();await window.loadURL(server.baseUrl+'/v/'+encodeURIComponent(studyToken));
    const run=code=>wc.executeJavaScript(code);let ready=false;
    const end=Date.now()+60000;while(Date.now()<end){ready=await run(`(()=>{const e=window.services?.cornerstoneViewportService?.getRenderingEngine(),v=window.cornerstone?.cache.getVolumes()[0];return !!v?.loadStatus?.loaded&&['mpr-axial','mpr-coronal','mpr-sagittal'].every(id=>!!e?.getViewport(id)?.getImageData?.()?.dimensions);})()`);if(ready)break;await wait(150);}
    if(!ready)console.error(await run(`JSON.stringify({body:document.body.innerText.slice(-2400),loader:document.getElementById('orbital-study-loader')?.shadowRoot?.textContent?.slice(-1600),path:location.href,volumes:window.cornerstone?.cache.getVolumes().map(v=>({loaded:v.loadStatus,frames:v.framesLoaded,dimensions:v.dimensions})),viewports:window.services?.cornerstoneViewportService?.getRenderingEngine()?.getViewports()?.map(v=>({id:v.id,dimensions:v.getImageData?.()?.dimensions}))})`));assert(ready,'volume must load');
    const openMs=Date.now()-start;await wait(1500);await wc.debugger.sendCommand('HeapProfiler.collectGarbage');await wait(300);
    const pipeline=await run(`({tasks:window.__orbitalImageTaskStats?.(),workers:window.cornerstone.getWebWorkerManager?.().workerRegistry?.dicomImageLoader?.instances?.length,hardwareThreads:navigator.hardwareConcurrency,deviceMemory:navigator.deviceMemory})`);
    const state=await run(`(()=>{const c=window.cornerstone.cache,v=c.getVolumes()[0],buffers=new Set();let sourceBytes=0,sources=0,pixelsHash=2166136261,missingMetadata=0;for(const id of v.imageIds){const image=c.getImage(id),source=image?.data?.byteArray;if(source){sources++;if(!buffers.has(source.buffer)){buffers.add(source.buffer);sourceBytes+=source.byteLength;}}const pixels=image?.getPixelData();if(!pixels)throw Error('missing pixels');for(let j=0;j<128;j++){pixelsHash=Math.imul(pixelsHash^pixels[Math.floor(j*(pixels.length-1)/127)],16777619)>>>0;}if(!window.cornerstone.metaData.get('imagePlaneModule',id))missingMetadata++;}return {dimensions:v.dimensions,frames:v.imageIds.length,pixelsHash,imageCacheBytes:c.getCacheSize(),retainedSourceFiles:sources,retainedSourceBytes:sourceBytes,missingMetadata,cleanup:window.__orbitalImageSourceMemory||null};})()`);
    const metrics=app.getAppMetrics().map(p=>({type:p.type,workingSetKiB:p.memory.workingSetSize,peakWorkingSetKiB:p.memory.peakWorkingSetSize}));
    let fullPixelsHash=null;
    if(process.env.ORBITAL_WEB_BENCH_FULL_HASH==='1')fullPixelsHash=await run(`(()=>{let hash=2166136261,count=0;const c=window.cornerstone.cache;for(const id of c.getVolumes()[0].imageIds){const p=c.getImage(id).getPixelData();for(let j=0;j<p.length;j++)hash=Math.imul(hash^p[j],16777619)>>>0;count+=p.length;}return {hash,count};})()`);
    if(!process.env.ORBITAL_WEB_BENCH_STUDY)assert.deepEqual(state.dimensions,[800,800,750]);assert.equal(state.missingMetadata,0);if(variant==='optimized'){
      // The first frame is loaded for metadata before the volume and retains its
      // stack lifecycle. Leave that single source alone rather than evicting it.
      assert(state.retainedSourceFiles<=1);assert(state.cleanup.detachedFiles>=state.frames-1);
    }
    const interaction=await run(`(async()=>{const e=window.services.cornerstoneViewportService.getRenderingEngine();for(const id of ['mpr-axial','mpr-coronal','mpr-sagittal']){const v=e.getViewport(id),camera=v.getCamera();v.setCamera({...camera,parallelScale:camera.parallelScale*.95});v.render();}await new Promise(r=>setTimeout(r,250));return ['mpr-axial','mpr-coronal','mpr-sagittal'].every(id=>!!e.getViewport(id).getImageData?.());})()`);assert(interaction);
    let response=null;
    if(process.env.ORBITAL_WEB_BENCH_RESPONSE==='1') {
      response=await run(`(async()=>{
        const engine=window.services.cornerstoneViewportService.getRenderingEngine(),ids=['mpr-axial','mpr-coronal','mpr-sagittal'];
        const group=window.cornerstoneTools.ToolGroupManager.getToolGroupForViewport('mpr-axial',engine.id),tool=group.getToolInstance('Crosshairs');
        const center=[...tool.toolCenter],samples=[];
        for(let i=0;i<12;i++) {
          const started=performance.now();
          await new Promise((resolve,reject)=>{
            const pending=new Set(ids),eventName=window.cornerstone.Enums.Events.IMAGE_RENDERED;
            const cleanup=()=>{clearTimeout(timeout);document.removeEventListener(eventName,onFrame,true);};
            const onFrame=event=>{pending.delete(event.detail?.viewportId);if(!pending.size){cleanup();resolve();}};
            const timeout=setTimeout(()=>{cleanup();reject(Error('MPR frames did not complete'));},5000);
            document.addEventListener(eventName,onFrame,true);
            tool.setToolCenter(center.map((v,j)=>v+(j===0?(i%2?1:-1):0)));
            engine.renderViewports(ids);
          });
          samples.push(performance.now()-started);
        }
        tool.setToolCenter(center);samples.sort((a,b)=>a-b);
        return {steps:samples.length,medianMs:samples[Math.floor(samples.length/2)],maxMs:samples[samples.length-1]};
      })()`);
    }
    let lifecycle=null;
    if(process.env.ORBITAL_WEB_BENCH_CLEANUP==='1'){
      await run(`window.services.cornerstoneViewportService.destroy()`);await wait(300);
      const empty=await run(`({images:window.cornerstone.cache.getCacheSize(),volumes:window.cornerstone.cache.getVolumes().length,tasks:window.__orbitalImageTaskStats?.()})`);
      assert.equal(empty.images,0);assert.equal(empty.volumes,0);
      if(empty.tasks){assert.equal(empty.tasks.activeRequests,0);assert.equal(empty.tasks.decoding.active,0);assert.equal(empty.tasks.decoding.queued,0);}
      await window.loadURL(server.baseUrl+'/v/'+encodeURIComponent(studyToken));
      const reopenEnd=Date.now()+60000;let reopened=false;
      while(Date.now()<reopenEnd){reopened=await run(`!!window.cornerstone?.cache.getVolumes()[0]?.loadStatus?.loaded`);if(reopened)break;await wait(150);}
      assert(reopened,'Reopen after resource cleanup');lifecycle={empty,reopened};
    }
    if(process.env.ORBITAL_LOAD_PLAN==='1') {
      const before=await run(`window.services.cornerstoneViewportService.getRenderingEngine().getViewport('mpr-3d').getActors().length`);
      assert.equal(before,0,'hidden skull must have no actor');
      await run(`document.querySelector('[aria-label="Показать череп"]').click()`);
      const skullDeadline=Date.now()+45000;let skullReady=false;
      while(Date.now()<skullDeadline){skullReady=await run(`window.services.cornerstoneViewportService.getRenderingEngine().getViewport('mpr-3d').getActors().length>0`);if(skullReady)break;await wait(150);}
      assert(skullReady,'explicit skull must initialize');await wait(300);
      await run(`document.querySelector('[aria-label="Показать автопанораму"]').click()`);
      await run(`window.services.cornerstoneViewportService.destroy()`);await wait(500);
      const empty=await run(`({images:window.cornerstone.cache.getCacheSize(),volumes:window.cornerstone.cache.getVolumes().length})`);
      assert.equal(empty.images,0);assert.equal(empty.volumes,0);
      await window.loadURL(server.baseUrl+'/v/'+encodeURIComponent(studyToken));
      const reopenDeadline=Date.now()+60000;let reopened=false;
      while(Date.now()<reopenDeadline){reopened=await run(`!!window.cornerstone?.cache.getVolumes()[0]?.loadStatus?.loaded`);if(reopened)break;await wait(150);}
      assert(reopened,'study must reopen after cleanup');
      await run(`window.dispatchEvent(new CustomEvent('orbital:start-automatic-panorama'))`);
      const editorDeadline=Date.now()+45000;let editorSkull=false;
      while(Date.now()<editorDeadline){editorSkull=await run(`document.body.classList.contains('manual-panorama-active')&&window.services.cornerstoneViewportService.getRenderingEngine().getViewport('mpr-3d').getActors().length>0`);if(editorSkull)break;await wait(150);}
      assert(editorSkull,'editor must prepare skull after reopening');
      await wc.debugger.sendCommand('Page.bringToFront');await wait(500);
      fs.writeFileSync(path.join(root,label+'-editor.png'),(await wc.capturePage()).toPNG());
      lifecycle={hiddenSkullActors:before,explicitSkullReady:true,cacheAfterExit:empty,reopened,editorSkull};
    }
    const result={pass:true,variant,source:compressed?'jpeg2000':'prepared-dicom',electron:process.versions.electron,openMs,state,pipeline,resourceProfile,fullPixelsHash,processes:metrics,navigationAfterCleanup:true,response,lifecycle,scope:`full-resolution local ${state.dimensions.join('x')}; process memory after forced GC; development PC, single run, not an old-laptop performance guarantee`};
    fs.writeFileSync(report,JSON.stringify(result,null,2));console.log(JSON.stringify(result));
  }catch(e){fs.writeFileSync(report,JSON.stringify({pass:false,error:String(e)},null,2));console.error(e);process.exitCode=1;}
  finally{window?.destroy();if(server)await server.close();app.exit(process.exitCode||0);}
});
