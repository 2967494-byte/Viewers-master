// Real OHIF route, original desktop windows and ToolGroups; synthetic data only.
const {app,BrowserWindow}=require('electron');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const repo=path.resolve(__dirname,'..'),root=path.join(repo,'tmp/windows-shared-volume-ui');
const profile=path.join(root,'profiles',process.versions.electron);
fs.mkdirSync(profile,{recursive:true});
if(!fs.existsSync(path.join(profile,'Studies')))fs.symlinkSync(path.join(repo,'tmp/windows-legacy-diagnostic-prepared-20261119/desktop-probe-v3-user-data/Studies'),path.join(profile,'Studies'),'junction');
app.setPath('userData',profile);
app.whenReady().then(async()=>{
  const reportFile=path.join(root,`desktop-ui-${process.versions.electron}.json`);
  fs.writeFileSync(reportFile,JSON.stringify({pass:false,status:'running'}));
  let window,server;const requests={ranges:0,dicom:0},errors=[];const started=Date.now();
  try{
    server=await require(path.join(root,'app/dist-electron/ohifServer.js')).startOhifLocalServer();
    window=new BrowserWindow({show:false,width:1440,height:1000,webPreferences:{backgroundThrottling:false}});
    window.webContents.on('console-message',(_event,...args)=>{if(Number(args[0])>=2)console.error(String(args[1]).slice(0,1500));});
    window.webContents.session.webRequest.onBeforeRequest((details,callback)=>{if(details.url.includes('/desktop-volume/v1/range?'))requests.ranges++;if(/\.dcm(?:\?|$)/i.test(details.url))requests.dicom++;callback({});});
    await window.loadURL(server.baseUrl+'/v/legacy-desktop-fixture-123456789-a06-synthetic-16x16');
    await window.webContents.executeJavaScript(`(()=>{
      window.__preparedProgress={max:0};
      const sample=()=>{const bar=document.querySelector('.orbital-load-boundary');if(!bar)return;
        const value=Number(bar.getAttribute('aria-valuenow'));
        if(value>=window.__preparedProgress.max)window.__preparedProgress={max:value,text:bar.getAttribute('aria-valuetext')};};
      const observer=new MutationObserver(sample);observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['aria-valuenow']});sample();
      window.__stopProgressProbe=()=>observer.disconnect();
    })()`);
    let state;const deadline=Date.now()+90000;
    do{
      await new Promise(resolve=>setTimeout(resolve,400));
      state=await window.webContents.executeJavaScript(`(()=>{
        const c=window.cornerstone,v=c?.cache.getVolumes()[0],engine=window.services?.cornerstoneViewportService?.getRenderingEngine();
        return {bridge:window.__orbitalPreparedVolume,loaded:v?.loadStatus?.loaded,frames:v?.framesLoaded,
          viewports:engine?.getViewports().map(v=>v.id)||[],panorama:!!document.querySelector('canvas[aria-label="Автопанорама исследования"]'),
          message:document.querySelector('.automatic-panorama-message')?.textContent,alert:document.querySelector('[role="alert"]')?.textContent,
          body:!v?document.body.innerText.slice(-600):undefined};})()`);
      if(state.bridge?.ready&&state.loaded&&state.viewports.includes('mpr-axial')&&(state.panorama||state.message?.includes('Постройте её вручную')))break;
    }while(Date.now()<deadline);
    console.log('State',JSON.stringify(state));
    assert(state.bridge?.ready&&state.loaded,'actual UI must use the prepared volume');
    // The stress phantom has no anatomical jaw. Exercise actual manual CPR UI
    // with a known curve rather than treating failed anatomical detection as a loader failure.
    const checks=await window.webContents.executeJavaScript(`(async()=>{
      const c=window.cornerstone,service=window.services.cornerstoneViewportService,engine=service.getRenderingEngine(),volume=c.cache.getVolumes()[0];
      const ids=['mpr-axial','mpr-coronal','mpr-sagittal'];
      const displays=ids.map(id=>{const viewport=engine.getViewport(id),canvas=viewport.getCanvas(),rgba=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;let nonBlack=0;for(let i=0;i<rgba.length;i+=4)if(rgba[i]||rgba[i+1]||rgba[i+2])nonBlack++;return {id,nonBlack,volumeId:viewport.getVolumeId()};});
      const group=window.services.toolGroupService.getToolGroupForViewport('mpr-axial'),crosshairs=group?.getToolInstance('Crosshairs');
      if(!crosshairs)throw Error('Original crosshair tool missing');
      const before=crosshairs.toolCenter.slice(),target=before.map((v,i)=>v+(i===0?1:0));
      crosshairs.setToolCenter(target);await new Promise(resolve=>setTimeout(resolve,100));
      const center=crosshairs.toolCenter.slice();
      if(center.some((v,i)=>Math.abs(v-target[i])>0.001))throw Error('Crosshair synchronization failed');
      const viewport=engine.getViewport('mpr-axial'),point=viewport.getCamera().focalPoint,roundtrip=viewport.canvasToWorld(viewport.worldToCanvas(point));
      if(roundtrip.some((v,i)=>Math.abs(v-point[i])>0.01))throw Error('Patient coordinates changed');
      const a=volume.voxelManager.getCompleteScalarDataArray(),b=volume.voxelManager.getCompleteScalarDataArray();
      if(a!==b)throw Error('A second complete pixel array was allocated');
      if(volume.imageData.get('voxelManager').voxelManager.getCompleteScalarDataArray()!==a)throw Error('VTK holds a second scalar buffer');
      const original=volume.referencedImageIds.every((id,z)=>c.metaData.get('sopCommonModule',id)?.sopInstanceUID===c.metaData.get('sopCommonModule',volume.imageIds[z])?.sopInstanceUID);
      if(!original)throw Error('Source SOP mapping changed');
      return {displays,center,roundtrip:true,reusedScalarBuffer:true,sourceSops:true,
        toolbar:!!document.querySelector('.mpr-panorama-edit'),images:volume.imageIds.length};})()`);
    assert(checks.displays.every(d=>d.nonBlack>0),'three original windows must display image data');
    assert(requests.dicom<=1,'volume loading must not fetch individual DICOM frames; one thumbnail is allowed');
    assert(requests.ranges>0);
    await window.webContents.executeJavaScript(`window.dispatchEvent(new Event('orbital:start-manual-panorama'));`);
    await new Promise(resolve=>setTimeout(resolve,300));
    await window.webContents.executeJavaScript(`(async()=>{
      const core=window.cornerstone,volume=core.cache.getVolumes()[0],source=window.services.cornerstoneViewportService.getRenderingEngine().getViewport('mpr-axial');
      const svg=document.querySelector('.manual-drawing .manual-arch-overlay');if(!svg)throw Error('Manual arch UI missing');
      const rect=svg.getBoundingClientRect(),dims=volume.dimensions;
      for(const [x,y] of [[.25,.65],[.35,.45],[.5,.35],[.65,.45],[.75,.65]]){
        const point=volume.imageData.indexToWorld([x*(dims[0]-1),y*(dims[1]-1),Math.floor(dims[2]/2)]);
        const p=source.worldToCanvas(point);
        svg.dispatchEvent(new MouseEvent('click',{bubbles:true,button:0,detail:1,clientX:rect.left+p[0],clientY:rect.top+p[1]}));
        await new Promise(resolve=>setTimeout(resolve,30));
      }
      const build=[...document.querySelectorAll('button')].find(b=>b.textContent==='Построить');if(!build||build.disabled)throw Error('Manual curve not accepted');build.click();
    })()`);
    let editor;const editorDeadline=Date.now()+60000;
    do{
      await new Promise(resolve=>setTimeout(resolve,300));
      editor=await window.webContents.executeJavaScript(`(()=>({workspace:!!document.querySelector('.manual-panorama-workspace'),panorama:!!document.querySelector('.manual-panorama-workspace .manual-panel:nth-child(3) canvas.manual-raster'),sections:document.querySelectorAll('.manual-sections canvas.manual-raster').length,busy:!!document.querySelector('.manual-progress[role="status"]'),error:document.querySelector('.manual-error')?.textContent}))()`);
      if(editor.panorama&&editor.sections===9&&!editor.busy)break;
    }while(Date.now()<editorDeadline);
    assert(editor.panorama&&editor.sections===9&&!editor.busy,'original panorama and nine cross-sections must reconstruct: '+JSON.stringify(editor));
    await window.webContents.executeJavaScript(`(()=>{const b=document.querySelector('.manual-section-focus');if(!b)throw Error('Section focus missing');b.click();})()`);
    await new Promise(resolve=>setTimeout(resolve,300));
    const expanded=await window.webContents.executeJavaScript(`!!document.querySelector('.manual-section-expanded canvas')`);
    assert(expanded,'original expanded section must display');
    await window.webContents.executeJavaScript('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))');
    fs.writeFileSync(path.join(root,`desktop-ui-${process.versions.electron}.png`),(await window.webContents.capturePage()).toPNG());
    const progress=await window.webContents.executeJavaScript('window.__stopProgressProbe();window.__preparedProgress');
    assert(progress.max===100&&progress.text.includes('750 из 750'),'prepared source frames must complete actual UI progress: '+JSON.stringify(progress));
    const cleanup=await window.webContents.executeJavaScript(`(()=>{
      window.dispatchEvent(new Event('beforeunload'));
      return {volumes:window.cornerstone.cache.getVolumes().length};
    })()`);
    assert.equal(cleanup.volumes,0,'close must remove the prepared GPU volume');
    const report={pass:true,electron:process.versions.electron,totalMs:Date.now()-started,requests,state,checks,editor,expanded,progress,cleanup};
    fs.writeFileSync(path.join(root,`desktop-ui-${process.versions.electron}.json`),JSON.stringify(report,null,2));console.log(JSON.stringify(report));
  }catch(error){fs.writeFileSync(reportFile,JSON.stringify({pass:false,error:String(error),electron:process.versions.electron},null,2));console.error(error);process.exitCode=1;}
  finally{window?.destroy();await server?.close();app.exit(process.exitCode||0);}
});
