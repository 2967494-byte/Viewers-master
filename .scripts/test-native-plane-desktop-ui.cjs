// Native MPR in the actual OHIF desktop route; no private replacement renderer.
const {app,BrowserWindow}=require('electron');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const repo=path.resolve(__dirname,'..'),root=path.join(repo,'tmp/windows-shared-volume-ui');
process.env.ORBITAL_VOLUME_BACKEND='planes';
const profile=path.join(root,'profiles','native-'+process.versions.electron);
fs.mkdirSync(profile,{recursive:true});
if(!fs.existsSync(path.join(profile,'Studies')))fs.symlinkSync(path.join(repo,'tmp/windows-legacy-diagnostic-prepared-20261119/desktop-probe-v3-user-data/Studies'),path.join(profile,'Studies'),'junction');
app.setPath('userData',profile);
app.whenReady().then(async()=>{
  const reportFile=path.join(root,`native-ui-${process.versions.electron}.json`);
  fs.writeFileSync(reportFile,JSON.stringify({pass:false,status:'running'}));
  let window,server,sampler;const started=Date.now(),requests={planes:0,curved:0,ranges:0,dicom:0};
  let failPlaneRequest=false;
  const resources={peakWorkingSetMiB:0};
  async function evaluate(code){return window.webContents.executeJavaScript(code);}
  async function settled(){
    const deadline=Date.now()+90000;let state;
    do{await new Promise(resolve=>setTimeout(resolve,150));state=await evaluate(`(()=>({
      ready:window.__orbitalNativePlanes?.ready,statuses:[...document.querySelectorAll('[data-native-viewport] [role="status"]')].map(e=>e.textContent),
      errors:[...document.querySelectorAll('.desktop-native-error')].map(e=>e.textContent),
      types:window.services?.cornerstoneViewportService?.getRenderingEngine()?.getViewports().map(v=>v.type),
      volumes:window.cornerstone?.cache.getVolumes().length}))()`);
      if(state.errors.length)throw Error(JSON.stringify(state));
      if(state.ready&&state.statuses.length===3&&state.statuses.every(s=>/^\d+ \/ \d+$/.test(s)))return state;
    }while(Date.now()<deadline);throw Error('Native UI readiness timed out: '+JSON.stringify(state));
  }
  try{
    sampler=setInterval(()=>{resources.peakWorkingSetMiB=Math.max(resources.peakWorkingSetMiB,app.getAppMetrics().reduce((s,p)=>s+p.memory.workingSetSize/1024,0));},150);
    server=await require(path.join(root,'app/dist-electron/ohifServer.js')).startOhifLocalServer();
    window=new BrowserWindow({show:false,width:1440,height:1000,webPreferences:{backgroundThrottling:false}});
    window.webContents.on('console-message',(_event,...args)=>{if(Number(args[0])>=2)console.error(String(args[1]).slice(0,1500));});
    window.webContents.session.webRequest.onBeforeRequest((details,callback)=>{
      if(details.url.includes('/desktop-volume/v1/plane?')){requests.planes++;if(failPlaneRequest){failPlaneRequest=false;callback({cancel:true});return;}}
      if(details.url.includes('/desktop-volume/v1/curved-raster?'))requests.curved++;
      if(details.url.includes('/desktop-volume/v1/range?'))requests.ranges++;
      if(/\.dcm(?:\?|$)/i.test(details.url))requests.dicom++;callback({});
    });
    await window.loadURL(server.baseUrl+'/v/legacy-desktop-fixture-123456789-a06-synthetic-16x16');
    await evaluate(`window.__nativeErrors=[];window.addEventListener('error',e=>window.__nativeErrors.push(e.error?.stack||e.message));window.addEventListener('unhandledrejection',e=>window.__nativeErrors.push(e.reason?.stack||String(e.reason)));`);
    const initial=await settled(),initialReadyMs=Date.now()-started;console.log('Initial',JSON.stringify(initial));
    assert(initial.types.every(type=>type==='stack'));assert.equal(initial.volumes,0);assert.equal(requests.ranges,0);
    const checks=await evaluate(`(()=>{
      const engine=window.services.cornerstoneViewportService.getRenderingEngine(),core=window.cornerstone;
      const displays=['mpr-axial','mpr-coronal','mpr-sagittal'].map(id=>{const v=engine.getViewport(id),canvas=v.getCanvas(),rgba=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;let nonBlack=0;for(let i=0;i<rgba.length;i+=4)if(rgba[i]||rgba[i+1]||rgba[i+2])nonBlack++;const camera=v.getCamera(),point=camera.focalPoint,roundtrip=v.canvasToWorld(v.worldToCanvas(point));return {id,nonBlack,normal:camera.viewPlaneNormal,roundtripError:Math.hypot(...roundtrip.map((v,i)=>v-point[i]))};});
      const tool=window.services.toolGroupService.getToolGroupForViewport('mpr-axial').getToolInstance('Crosshairs');
      if(!tool||tool.toolCenter.some(v=>!Number.isFinite(v)))throw Error('Real crosshair tool not initialized');
      const v=engine.getViewport('mpr-axial'),r=v.element.getBoundingClientRect();
      const canvas=v.worldToCanvas(tool.toolCenter.map((p,i)=>p+(i===0?8:i===1?5:0)));
      const click={x:Math.round(r.left+canvas[0]),y:Math.round(r.top+canvas[1])};
      const target=v.canvasToWorld([click.x-r.left,click.y-r.top]);window.__nativeTarget=target;
      return {displays,target,click,cacheBytes:core.cache.getCacheSize()};})()`);
    console.log('Checks',JSON.stringify(checks));
    assert(checks.displays.every(d=>d.nonBlack>0&&d.roundtripError<.01),'native images/coordinates must display correctly');
    await evaluate(`(()=>{
      const e=window.services.cornerstoneViewportService.getRenderingEngine().getViewport('mpr-axial').element;
      const p=${JSON.stringify(checks.click)};
      e.dispatchEvent(new MouseEvent('mousemove',{bubbles:true,clientX:p.x,clientY:p.y}));
      e.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true,button:0,buttons:1,clientX:p.x,clientY:p.y}));
      document.dispatchEvent(new MouseEvent('mouseup',{bubbles:true,cancelable:true,button:0,buttons:0,clientX:p.x,clientY:p.y}));
    })()`);
    await new Promise(resolve=>setTimeout(resolve,500));
    await settled();
    const clickedCenter=await evaluate(`window.services.toolGroupService.getToolGroupForViewport('mpr-axial').getToolInstance('Crosshairs').toolCenter`);
    console.log('Click',JSON.stringify({clickedCenter,target:checks.target}));
    assert(Math.hypot(...clickedCenter.map((v,i)=>v-checks.target[i]))<.01,'a real mouse click must move the shared crosshair in patient coordinates');
    const crosshair=await evaluate(`(()=>{const engine=window.services.cornerstoneViewportService.getRenderingEngine();return ['mpr-axial','mpr-coronal','mpr-sagittal'].map(id=>{const v=engine.getViewport(id),image=window.cornerstone.metaData.get('imagePlaneModule',v.getCurrentImageId()),n=v.getCamera().viewPlaneNormal;return Math.abs(window.__nativeTarget.reduce((s,p,i)=>s+(p-image.imagePositionPatient[i])*n[i],0));});})()`);
    assert(crosshair.every(error=>error<.01),'new plane pixels must follow the real crosshair in patient space');
    await evaluate(`(()=>{const e=window.services.cornerstoneViewportService.getRenderingEngine();
      for(const id of ['mpr-coronal','mpr-sagittal']){const v=e.getViewport(id),original=v.getProperties.bind(v);let once=true;
        v.getProperties=(...args)=>{const p=original(...args);if(once){once=false;return {...p,voiRange:null};}return p;};
        const c=v.getCamera(),n=c.viewPlaneNormal;v.setCamera({focalPoint:c.focalPoint.map((p,i)=>p+n[i]*.3),position:c.position.map((p,i)=>p+n[i]*.3)});
      }})()`);
    await settled();
    const animation=await evaluate(`(async()=>{
      const engine=window.services.cornerstoneViewportService.getRenderingEngine();
      const views=['mpr-coronal','mpr-sagittal'].map(id=>engine.getViewport(id));
      const base=views.map(v=>v.getCamera()),last=views.map(v=>v.getCurrentImageId()),updates=[0,0];
      const started=performance.now();let ticks=0;
      while(performance.now()-started<1200){
        ticks++;
        views.forEach((v,j)=>{const c=base[j],n=c.viewPlaneNormal,delta=Math.sin(ticks*.08)*8;
          v.setCamera({focalPoint:c.focalPoint.map((p,i)=>p+n[i]*delta),position:c.position.map((p,i)=>p+n[i]*delta)});
          const id=v.getCurrentImageId();if(id!==last[j]){updates[j]++;last[j]=id;}
        });
        await new Promise(resolve=>setTimeout(resolve,16));
      }
      return {updates,ticks};})()`);
    assert(animation.updates.every(n=>n>=3),'both other windows must publish multiple frames while axes are still moving');
    await settled();
    const finalOffsets=await evaluate(`(()=>{const e=window.services.cornerstoneViewportService.getRenderingEngine();return ['mpr-coronal','mpr-sagittal'].map(id=>{const v=e.getViewport(id),p=window.cornerstone.metaData.get('imagePlaneModule',v.getCurrentImageId()),c=v.getCamera();return Math.abs(c.focalPoint.reduce((s,x,i)=>s+(x-p.imagePositionPatient[i])*c.viewPlaneNormal[i],0));});})()`);
    assert(finalOffsets.every(n=>n<.01),'last published slice must match the final target exactly');
    console.log('Continuous movement',JSON.stringify({animation,finalOffsets}));
    const beforeScroll=requests.planes;
    await evaluate(`(()=>{const v=window.services.cornerstoneViewportService.getRenderingEngine().getViewport('mpr-axial');v.setProperties({voiRange:{lower:-700,upper:900}});for(let i=0;i<30;i++)v.element.dispatchEvent(new WheelEvent('wheel',{deltaY:100,bubbles:true,cancelable:true}));})()`);
    const afterScroll=await settled();
    assert(requests.planes-beforeScroll<15,'rapid scrolling must discard obsolete calculations');
    await evaluate(`(()=>{
      const slider=document.querySelector('[data-native-viewport="mpr-axial"] input[type="range"]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(slider,'450');
      slider.dispatchEvent(new Event('input',{bubbles:true}));
    })()`);
    const sliderState=await settled();
    assert(sliderState.statuses.includes('451 / 750'),'the original right scrollbar must navigate physical source layers');
    await evaluate(`(()=>{const v=window.services.cornerstoneViewportService.getRenderingEngine().getViewport('mpr-axial');v.setBlendMode(window.cornerstone.Enums.BlendModes.MAXIMUM_INTENSITY_BLEND);v.setSlabThickness(30);})()`);
    const duringThick=await evaluate(`(()=>{const v=window.services.cornerstoneViewportService.getRenderingEngine().getViewport('mpr-axial'),c=v.getCanvas(),d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;return {visible:d.some((x,i)=>i%4!==3&&x>0),errors:[...document.querySelectorAll('.desktop-native-error')].map(e=>e.textContent)};})()`);
    assert(duringThick.visible,'the last image must stay visible during thick-slab calculation');assert.deepEqual(duringThick.errors,[]);
    const thickState=await settled();
    assert.equal(await evaluate("window.services.cornerstoneViewportService.getRenderingEngine().getViewport('mpr-axial').getSlabThickness()"),30);
    await evaluate(`(()=>{const v=window.services.cornerstoneViewportService.getRenderingEngine().getViewport('mpr-axial');v.setBlendMode(window.cornerstone.Enums.BlendModes.MAXIMUM_INTENSITY_BLEND);v.setSlabThickness(.6);})()`);
    await settled();
    assert.equal(await evaluate("window.services.cornerstoneViewportService.getRenderingEngine().getViewport('mpr-axial').getSlabThickness()"),.6);
    await evaluate(`window.services.cornerstoneViewportService.getRenderingEngine().getViewport('mpr-axial').resetSlabThickness();`);
    await settled();
    const beforeFailure=await evaluate(`window.services.cornerstoneViewportService.getRenderingEngine().getViewport('mpr-axial').getCurrentImageId()`);
    failPlaneRequest=true;
    await evaluate(`window.services.cornerstoneViewportService.getRenderingEngine().getViewport('mpr-axial').element.dispatchEvent(new WheelEvent('wheel',{deltaY:100,bubbles:true,cancelable:true}));`);
    const warningDeadline=Date.now()+10000;
    while(!await evaluate(`!!document.querySelector('.desktop-native-warning')`)){assert(Date.now()<warningDeadline,'a failed update must show a warning');await new Promise(resolve=>setTimeout(resolve,100));}
    assert.equal(await evaluate(`window.services.cornerstoneViewportService.getRenderingEngine().getViewport('mpr-axial').getCurrentImageId()`),beforeFailure,'failed calculation must retain the last image');
    assert.equal(await evaluate(`document.querySelectorAll('.desktop-native-error').length`),0,'recoverable error must not cover the slice');
    await evaluate(`window.services.cornerstoneViewportService.getRenderingEngine().getViewport('mpr-axial').element.dispatchEvent(new WheelEvent('wheel',{deltaY:100,bubbles:true,cancelable:true}));`);
    await settled();
    assert.equal(await evaluate(`document.querySelectorAll('.desktop-native-warning').length`),0,'a successful update must clear the warning');
    const interaction=await evaluate(`(()=>{
      const v=window.services.cornerstoneViewportService.getRenderingEngine().getViewport('mpr-axial'),camera=v.getCamera(),n=camera.viewPlaneNormal;
      const oldRange=v.getProperties().voiRange;if(oldRange.lower!==-700||oldRange.upper!==900)throw Error('Window level was reset during slice replacement');
      const shifted=camera.focalPoint.map((x,i)=>x+(i===0?2:0)),position=camera.position.map((x,i)=>x+(i===0?2:0));
      v.setCamera({focalPoint:shifted,position,parallelScale:camera.parallelScale*.8});v.render();
      const point=v.canvasToWorld([100,100]),roundtrip=v.canvasToWorld(v.worldToCanvas(point));
      return {range:oldRange,scale:v.getCamera().parallelScale,expectedScale:camera.parallelScale*.8,roundtripError:Math.hypot(...roundtrip.map((x,i)=>x-point[i]))};})()`);
    const afterPan=requests.planes;await new Promise(resolve=>setTimeout(resolve,300));
    assert.equal(requests.planes,afterPan,'pan and zoom must not calculate another volume plane');
    assert.equal(interaction.scale,interaction.expectedScale);assert(interaction.roundtripError<.01);
    const buttonZoom=await evaluate(`(()=>{const v=window.services.cornerstoneViewportService.getRenderingEngine().getViewport('mpr-axial'),before=v.getCamera().parallelScale;document.querySelector('[data-viewportid="mpr-axial"]').parentElement.querySelector('.mpr-zoom-in').click();return {before,after:v.getCamera().parallelScale};})()`);
    assert(Math.abs(buttonZoom.after-buttonZoom.before/1.25)<.001,'original plus button must zoom calculated images');
    await evaluate(`(()=>{const v=window.services.cornerstoneViewportService.getRenderingEngine().getViewport('mpr-axial'),camera=v.getCamera(),angle=Math.PI/18,n=[-Math.sin(angle),0,-Math.cos(angle)],distance=Math.hypot(...camera.position.map((p,i)=>p-camera.focalPoint[i]));v.setCamera({viewPlaneNormal:n,viewUp:[0,-1,0],position:camera.focalPoint.map((p,i)=>p+n[i]*distance)});})()`);
    await settled();
    const oblique=await evaluate(`(()=>{const v=window.services.cornerstoneViewportService.getRenderingEngine().getViewport('mpr-axial'),p=window.cornerstone.metaData.get('imagePlaneModule',v.getCurrentImageId()),a=p.rowCosines,b=p.columnCosines,n=[a[2]*b[1]-a[1]*b[2],a[0]*b[2]-a[2]*b[0],a[1]*b[0]-a[0]*b[1]],camera=v.getCamera();return {alignment:n.reduce((s,x,i)=>s+x*camera.viewPlaneNormal[i],0),offset:Math.abs(camera.focalPoint.reduce((s,x,i)=>s+(x-p.imagePositionPatient[i])*n[i],0))};})()`);
    assert(Math.abs(oblique.alignment-1)<.001&&oblique.offset<.01,'oblique pixels must follow the camera plane');
    await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))');
    fs.writeFileSync(path.join(root,`native-ui-${process.versions.electron}.png`),(await window.webContents.capturePage()).toPNG());
    await evaluate(`(()=>{const v=window.services.cornerstoneViewportService.getRenderingEngine().getViewport('mpr-axial'),c=v.getCamera();v.setCamera({viewPlaneNormal:[0,0,-1],viewUp:[0,-1,0],position:[c.focalPoint[0],c.focalPoint[1],c.focalPoint[2]-100]});})()`);
    await settled();
    await evaluate(`window.dispatchEvent(new Event('orbital:start-manual-panorama'));`);
    await new Promise(resolve=>setTimeout(resolve,300));
    await evaluate(`(async()=>{
      const source=window.services.cornerstoneViewportService.getRenderingEngine().getViewport('mpr-axial');
      const svg=document.querySelector('.manual-drawing .manual-arch-overlay');if(!svg)throw Error('Native manual editor missing');
      const rect=svg.getBoundingClientRect(),z=source.getCamera().focalPoint[2];
      for(const [x,y] of [[.25,.65],[.35,.45],[.5,.35],[.65,.45],[.75,.65]]){
        const p=source.worldToCanvas([x*159.8,y*159.8,z]);
        svg.dispatchEvent(new MouseEvent('click',{bubbles:true,button:0,detail:1,clientX:rect.left+p[0],clientY:rect.top+p[1]}));
        await new Promise(resolve=>setTimeout(resolve,30));
      }
      const button=[...document.querySelectorAll('button')].find(b=>b.textContent==='Построить');
      if(!button||button.disabled)throw Error('Native arch not accepted');button.click();
    })()`);
    let dental;const dentalDeadline=Date.now()+60000;
    do{
      await new Promise(resolve=>setTimeout(resolve,200));
      dental=await evaluate(`(()=>({panorama:!!document.querySelector('.manual-panorama-workspace .manual-panel:nth-child(3) canvas.manual-raster'),sections:document.querySelectorAll('.manual-sections canvas.manual-raster').length,busy:!!document.querySelector('.manual-progress[role="status"]'),error:document.querySelector('.manual-error')?.textContent}))()`);
      if(dental.error)throw Error(dental.error);
      if(dental.panorama&&dental.sections===9&&!dental.busy)break;
    }while(Date.now()<dentalDeadline);
    assert(dental.panorama&&dental.sections===9&&!dental.busy,'native panorama and nine sections must display: '+JSON.stringify(dental));
    await evaluate(`document.querySelector('.manual-section-focus').click();`);
    await new Promise(resolve=>setTimeout(resolve,300));
    assert(await evaluate(`!!document.querySelector('.manual-section-expanded canvas.manual-raster')`));
    const curvedBeforeTilt=requests.curved;
    await evaluate(`(()=>{const slider=document.querySelector('input[aria-label="Наклон поперечного сечения"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(slider,'15');slider.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    await new Promise(resolve=>setTimeout(resolve,600));
    assert(requests.curved>curvedBeforeTilt,'native expanded-section tilt must calculate physical pixels');
    assert.equal(await evaluate(`window.cornerstone.cache.getVolumes().length`),0);
    assert.equal(requests.ranges,0,'native dental editor must never download a scalar copy');
    await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))');
    fs.writeFileSync(path.join(root,`native-dental-ui-${process.versions.electron}.png`),(await window.webContents.capturePage()).toPNG());
    await evaluate(`window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));`);
    await new Promise(resolve=>setTimeout(resolve,300));
    const nativeResources=await global.__orbitalNativePlaneTest.stats();
    const cached=await evaluate('window.cornerstone.cache.getCacheSize()');
    let errors=await evaluate('window.__nativeErrors');assert.deepEqual(errors,[]);
    await evaluate(`window.services.cornerstoneViewportService.getRenderingEngine().getViewport('mpr-axial').setSlabThickness(10);`);
    await new Promise(resolve=>setTimeout(resolve,50));
    let closedDuringCalculation=false;
    try { await global.__orbitalNativePlaneTest.stats(); } catch(error) { if(/unavailable/.test(String(error)))closedDuringCalculation=true;else throw error; }
    assert(closedDuringCalculation,'close test must interrupt an actual native calculation');
    await evaluate(`window.dispatchEvent(new Event('beforeunload'));`);
    const closeDeadline=Date.now()+5000;
    while(!(await evaluate('window.__orbitalNativePlanes?.closed'))){if(Date.now()>closeDeadline)throw Error('Native worker did not close');await new Promise(resolve=>setTimeout(resolve,50));}
    assert.equal(await global.__orbitalNativePlaneTest.stats(),null);
    const finalCache=await evaluate('window.cornerstone.cache.getCacheSize()');
    assert(finalCache<cached/2,'close must release native plane pixels');
    const unsupported=await evaluate(`(async()=>{
      try { await window.services.cornerstoneCacheService.createViewportData([{SeriesInstanceUID:'9.9'}],{viewportId:'mpr-axial'},{getImageIdsForDisplaySet:()=>[]});return null; }
      catch(error) { return error.message; }
    })()`);
    assert.match(unsupported,/реальных исследований/);
    await new Promise(resolve=>setTimeout(resolve,200));
    await evaluate(`(()=>{for(const id of ['mpr-axial','mpr-coronal','mpr-sagittal']){const e=window.services.cornerstoneViewportService.getRenderingEngine().getViewport(id).element,r=e.getBoundingClientRect();e.dispatchEvent(new MouseEvent('mousemove',{bubbles:true,clientX:r.left+100,clientY:r.top+100}));}})()`);
    await new Promise(resolve=>setTimeout(resolve,200));
    errors=await evaluate('window.__nativeErrors');assert.deepEqual(errors,[],'hover after source rejection/teardown must not crash Crosshairs');
    assert.equal(await evaluate(`document.querySelectorAll('.desktop-native-error').length`),4,'old images must be covered by explicit source errors');
    const report={pass:true,electron:process.versions.electron,initialReadyMs,totalMs:Date.now()-started,initial,checks,crosshair,animation,finalOffsets,afterScroll,sliderState,duringThick,thickState,interaction,buttonZoom,oblique,dental,requests,resources,nativeResources,cached,finalCache,closedDuringCalculation,unsupported,errors};
    fs.writeFileSync(reportFile,JSON.stringify(report,null,2));console.log(JSON.stringify(report));
  }catch(error){const details=await evaluate('window.__nativeErrors').catch(()=>[]);fs.writeFileSync(reportFile,JSON.stringify({pass:false,error:String(error),details},null,2));if(window)fs.writeFileSync(path.join(root,`native-ui-${process.versions.electron}-failure.png`),(await window.webContents.capturePage()).toPNG());console.error(error,details);process.exitCode=1;}
  finally{clearInterval(sampler);window?.destroy();await server?.close();app.exit(process.exitCode||0);}
});
