const {app,BrowserWindow}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {startIntegration}=require('./integration-server.cjs');
const root=path.resolve(__dirname,'../../tmp/web-bricked-integration');app.setPath('userData',path.join(root,'ui-test-profile'));app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
app.whenReady().then(async()=>{
 let window,server;const errors=[];
 try{
  server=await startIntegration();window=new BrowserWindow({show:true,width:1600,height:1000,webPreferences:{nodeIntegration:false,contextIsolation:true,backgroundThrottling:false}});
  const wc=window.webContents;wc.on('console-message',event=>{if(event.level==='error'&&errors.length<30)errors.push(event.message);});
  await window.loadURL(server.url);const run=code=>wc.executeJavaScript(code);wc.debugger.attach('1.3');
  const until=async(check,message,timeout=120000)=>{const deadline=Date.now()+timeout;while(!await run(check)){fs.writeFileSync(path.join(root,'ui-progress.json'),JSON.stringify({message,errors,state:await run(`({body:document.body.innerText.slice(-1800),config:window.config?.desktopPreparedVolume,bricks:window.__orbitalWebBricks?.stats(),native:window.__orbitalNativePlanes,volumes:window.cornerstone?.cache.getVolumes().length})`)}));assert(Date.now()<deadline,message);await sleep(500);}};
  const started=Date.now();await until(`(()=>{const e=window.services?.cornerstoneViewportService?.getRenderingEngine();return ['mpr-axial','mpr-coronal','mpr-sagittal'].every(id=>e?.getViewport(id)?.isSourcePlaneReady?.());})()`,'MPR readiness');const openMs=Date.now()-started;
  await until(`!!document.querySelector('.automatic-panorama-image canvas, .automatic-panorama-image img, .automatic-panorama-content canvas, [aria-label="Окно автопанорамы"] canvas')`,'Panorama canvas',180000);
  const initial=await run(`({panorama:(()=>{const c=document.querySelector('.automatic-panorama-image canvas'),r=c.getBoundingClientRect();return {width:c.width,height:c.height,displayWidth:r.width,displayHeight:r.height,visibleWidth:Math.min(r.width,c.width*r.height/c.height)};})(),bricks:window.__orbitalWebBricks.stats(),images:window.cornerstone.cache.getCacheSize(),volumes:window.cornerstone.cache.getVolumes().length,heap:performance.memory?.usedJSHeapSize,body:document.body.innerText.slice(-800)})`);assert.equal(initial.volumes,0);
  fs.writeFileSync(path.join(root,'panorama-layout.json'),JSON.stringify(initial.panorama));
  fs.writeFileSync(path.join(root,'panorama-layout.png'),(await wc.capturePage()).toPNG());
  assert(initial.panorama.height<350,'Fully uncovered outer rows should be removed from the 400-row panorama');
  assert(initial.panorama.visibleWidth/initial.panorama.displayWidth>.8,'Panorama should maximize its viewport while preserving the whole image');
  await until(`(()=>{const s=window.__orbitalWebBricks.stats();return s.corridorTarget>0&&s.corridorResident===s.corridorTarget&&s.pending===0;})()`,'Arch corridor is resident');
  const corridor=await run('window.__orbitalWebBricks.stats()');assert(corridor.corridorTarget<=1024);assert.equal(corridor.gpuBytes,initial.bricks.gpuBytes);assert(corridor.peakPending<=8);
  // Move the shared crosshair, then let all native-compatible viewports settle.
  await run(`(()=>{const e=window.services.cornerstoneViewportService.getRenderingEngine(),g=window.cornerstoneTools.ToolGroupManager.getToolGroupForViewport('mpr-axial',e.id),t=g.getToolInstance('Crosshairs');t.setToolCenter(t.toolCenter.map((v,i)=>v+(i===0?.4:0)));e.renderViewports(['mpr-axial','mpr-coronal','mpr-sagittal']);})()`);
  await until(`(()=>{const e=window.services.cornerstoneViewportService.getRenderingEngine();return ['mpr-axial','mpr-coronal','mpr-sagittal'].every(id=>e.getViewport(id).isSourcePlaneReady());})()`,'Crosshair readiness');
  const focus=await run(`window.services.cornerstoneViewportService.getRenderingEngine().getViewport('mpr-axial').getCamera().focalPoint`);
  async function click(world){const picked=await run(`(()=>{const v=window.services.cornerstoneViewportService.getRenderingEngine().getViewport('mpr-axial'),p=v.worldToCanvas(${JSON.stringify(world)}),r=v.element.getBoundingClientRect(),x=r.left+p[0],y=r.top+p[1];v.element.dispatchEvent(new MouseEvent('mousemove',{bubbles:true,clientX:x,clientY:y}));v.element.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true,button:0,buttons:1,clientX:x,clientY:y}));const up=new MouseEvent('mouseup',{bubbles:true,cancelable:true,button:0,clientX:x,clientY:y});document.dispatchEvent(up);return v.canvasToWorld([up.clientX-r.left,up.clientY-r.top]);})()`);await sleep(500);return picked;}
  await run(`window.commandsManager.run('activateDentalTool',{tool:'length2d'})`);await sleep(300);
  const rulerStart=await click(focus.map((v,i)=>v+(i<2?1:0))),rulerEnd=await click(focus.map((v,i)=>v+(i===0?4:i===1?5:0)));
  await until(`window.cornerstoneTools.annotation.state.getAllAnnotations().some(a=>a.metadata.toolName==='DentalLength2D'&&a.data.dentalComplete&&Number.isFinite(a.data.cachedStats.dental?.value))`,'Ruler completes');
  const ruler=await run(`window.cornerstoneTools.annotation.state.getAllAnnotations().find(a=>a.metadata.toolName==='DentalLength2D')`);assert(Math.abs(ruler.data.cachedStats.dental.value-5)<.5);
  const rulerExpected=Math.hypot(...rulerStart.map((v,i)=>v-rulerEnd[i]));assert(Math.abs(ruler.data.cachedStats.dental.value-rulerExpected)<1e-6);
  await run(`window.commandsManager.run('activateDentalTool',{tool:'implant',implant:{name:'Local test',dimensions:{length:8,diameter:4}}})`);await sleep(300);
  fs.writeFileSync(path.join(root,'implant-debug.json'),JSON.stringify(await run(`(()=>{const v=window.services.cornerstoneViewportService.getRenderingEngine().getViewport('mpr-axial'),p=${JSON.stringify(focus.map((v,i)=>v+(i===0?3:0)))};return {ready:v.isMeasurementInputReady(),planeReady:v.isSourcePlaneReady(),planeIndex:v.getImageData().imageData.worldToIndex(p),sourceIndex:v.getNavigationBounds().imageData.worldToIndex(p),tool:window.services.toolGroupService.getToolGroupForViewport('mpr-axial').getActivePrimaryMouseButtonTool()};})()`)));
  await click(focus.map((v,i)=>v+(i===0?3:0)));
  const implant=await run(`window.cornerstoneTools.annotation.state.getAllAnnotations().find(a=>a.metadata.toolName==='DentalImplant')`);assert(implant?.metadata.dentalVolumeId?.includes(':'));assert.equal(Math.hypot(...implant.data.handles.points[0].map((v,i)=>v-implant.data.handles.points[1][i])),8);
  await run(`document.querySelector('[aria-label="Закрыть редактор импланта"]')?.click();window.commandsManager.run('activateDentalTool',{tool:'navigate'})`);
  fs.writeFileSync(path.join(root,'ui.png'),(await wc.capturePage()).toPNG());
  const processes=app.getAppMetrics().map(p=>({type:p.type,workingSetKiB:p.memory.workingSetSize,peakWorkingSetKiB:p.memory.peakWorkingSetSize}));
  await run(`document.querySelector('[aria-label="Открыть редактор автопанорамы"]').click()`);
  await until(`document.body.classList.contains('manual-panorama-active')`,'Editor opens');await sleep(1500);
  fs.writeFileSync(path.join(root,'editor.png'),(await wc.capturePage()).toPNG());
  const final=await run(`({bricks:window.__orbitalWebBricks.stats(),volumes:window.cornerstone.cache.getVolumes().length,body:document.body.innerText.slice(-1000)})`);
  await run(`window.services.cornerstoneViewportService.destroy()`);await sleep(300);const closed=await run('window.__orbitalWebBricks.stats()');assert.equal(closed.gpuBytes,0);assert.equal(closed.pending,0);assert.deepEqual(errors,[]);
  fs.writeFileSync(path.join(root,'ui-test.json'),JSON.stringify({pass:true,openMs,initial,corridor,final,processes,rulerMm:ruler.data.cachedStats.dental.value,rulerExpected,implantSource:implant.metadata.dentalVolumeId,closed,errors},null,2));
 }catch(error){fs.writeFileSync(path.join(root,'ui-test.json'),JSON.stringify({pass:false,error:String(error),errors},null,2));process.exitCode=1;}
 finally{window?.destroy();await server?.close();app.exit(process.exitCode||0);}
});
