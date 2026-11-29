const {app,BrowserWindow}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {startIntegration}=require('./integration-server.cjs');
const root=path.resolve(__dirname,'../../tmp/web-bricked-integration');app.setPath('userData',path.join(root,'navigation-test-profile'));app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
app.whenReady().then(async()=>{
 let window,server;const errors=[];
 try{
  server=await startIntegration();window=new BrowserWindow({show:true,width:1600,height:1000,webPreferences:{nodeIntegration:false,contextIsolation:true,backgroundThrottling:false}});
  const wc=window.webContents;wc.on('console-message',e=>{if(e.level==='error')errors.push(e.message);});
  await window.loadURL(server.url);const run=code=>wc.executeJavaScript(code);
  const ready=`(()=>{const e=window.services?.cornerstoneViewportService?.getRenderingEngine();return ['mpr-axial','mpr-coronal','mpr-sagittal'].every(id=>e?.getViewport(id)?.isSourcePlaneReady?.());})()`;
  async function until(code,message){const end=Date.now()+120000;while(!await run(code)){assert(Date.now()<end,message);await sleep(50);}}
  await until(ready,'Initial MPR readiness');
  // Let automatic arch work settle before isolating interactive navigation.
  await until(`!!document.querySelector('.automatic-panorama-image canvas')`,'Panorama readiness');
  const initialCameras=await run(`['mpr-axial','mpr-coronal','mpr-sagittal'].map(id=>window.services.cornerstoneViewportService.getRenderingEngine().getViewport(id).getCamera())`);
  await run(`(()=>{
   const e=window.services.cornerstoneViewportService.getRenderingEngine();window.navFrames=[];window.navDraws=[];
   for(const id of ['mpr-axial','mpr-coronal','mpr-sagittal'])e.getViewport(id).setProperties({voiRange:{lower:-800,upper:2200}});
   document.addEventListener('orbital:web-brick-frame',event=>{if(window.navFrames.length<400)window.navFrames.push({...event.detail,at:performance.now()});});
   document.addEventListener(window.cornerstone.Enums.Events.IMAGE_RENDERED,event=>{const id=event.detail?.viewportId;if(!['mpr-axial','mpr-coronal','mpr-sagittal'].includes(id))return;const v=e.getViewport(id),range=v?.getProperties().voiRange;if(window.navDraws.length<600)window.navDraws.push({id,range:range&&{...range},at:performance.now()});},true);
  })()`);
  const started=Date.now();
  await run(`(async()=>{
   const e=window.services.cornerstoneViewportService.getRenderingEngine(),g=window.cornerstoneTools.ToolGroupManager.getToolGroupForViewport('mpr-axial',e.id),t=g.getToolInstance('Crosshairs'),base=[...t.toolCenter];
   window.navBase=base;
   for(let i=0;i<14;i++){t.setToolCenter(base.map((v,j)=>v+(j===0?(i-7)*4:j===2?(i%2?32:-28):0)));e.renderViewports(['mpr-axial','mpr-coronal','mpr-sagittal']);await new Promise(r=>setTimeout(r,25));}
  })()`);
  await until(ready,'Rapid navigation must converge to the latest target');
  const first=await run(`({frames:window.navFrames,draws:window.navDraws,stats:window.__orbitalWebBricks.stats(),ranges:['mpr-axial','mpr-coronal','mpr-sagittal'].map(id=>window.services.cornerstoneViewportService.getRenderingEngine().getViewport(id).getProperties().voiRange)})`);
  assert(first.frames.some(f=>f.partial&&f.missingPixels>0),'Cold navigation must display incomplete blocks before final pixels');
  assert(first.frames.some(f=>!f.partial),'A complete frame must follow previews');
  for(const frame of first.frames)assert.deepEqual(frame.voiRange,{lower:-800,upper:2200},'VOI must not change with slice content');
  for(const draw of first.draws)assert.deepEqual(draw.range,{lower:-800,upper:2200},'No rendered frame may use temporary auto-VOI');
  for(const range of first.ranges)assert.deepEqual(range,{lower:-800,upper:2200});
  for(const id of ['mpr-axial','mpr-coronal','mpr-sagittal']){
   const frames=first.frames.filter(f=>f.viewportId===id);if(!frames.length)continue;assert.equal(frames.at(-1).partial,false);
   for(let i=1;i<frames.length;i++)assert(frames[i].version>=frames[i-1].version,'Obsolete frame must never replace a newer target');
  }
  assert(first.stats.peakPending<=8);assert(first.stats.gpuBytes<257*1024**2);
  // A deliberate window/level adjustment must still work and survive reslicing.
  await run(`(()=>{const e=window.services.cornerstoneViewportService.getRenderingEngine();for(const id of ['mpr-axial','mpr-coronal','mpr-sagittal'])e.getViewport(id).setProperties({voiRange:{lower:-100,upper:2500}});window.navDraws=[];window.navFrames=[];const v=e.getViewport('mpr-axial');v.scrollSourceLayers(v.getSourceLayerState().index+2);})()`);
  await until(ready,'User VOI navigation');
  const second=await run(`({frames:window.navFrames,draws:window.navDraws,stats:window.__orbitalWebBricks.stats()})`);
  for(const frame of second.frames)assert.deepEqual(frame.voiRange,{lower:-100,upper:2500});
  for(const draw of second.draws)assert.deepEqual(draw.range,{lower:-100,upper:2500});
  // Reproduce the reported edge case: a peripheral sagittal slice must not
  // auto-window the unchanged coronal/axial views.
  await run(`window.services.cornerstoneViewportService.getRenderingEngine().getViewport('mpr-sagittal').scrollSourceLayers(0)`);
  await until(ready,'Peripheral air-only/edge slice');
  const edge=await run(`['mpr-axial','mpr-coronal','mpr-sagittal'].map(id=>window.services.cornerstoneViewportService.getRenderingEngine().getViewport(id).getProperties().voiRange)`);
  for(const range of edge)assert.deepEqual(range,{lower:-100,upper:2500});
  // Keep an active rotation annotation alive across partial image publications.
  await run(`(()=>{const e=window.services.cornerstoneViewportService.getRenderingEngine(),t=window.cornerstoneTools.ToolGroupManager.getToolGroupForViewport('mpr-axial',e.id).getToolInstance('Crosshairs');t.setToolCenter(window.navBase);window.rotationAnnotations=window.cornerstoneTools.annotation.state.getAllAnnotations().filter(a=>a.metadata.toolName==='Crosshairs');window.rotationAnnotations.forEach(a=>a.data.activeOperation=2);window.rotationPivot=[...t.toolCenter];window.rotationCameras=['mpr-coronal','mpr-sagittal'].map(id=>({id,camera:e.getViewport(id).getCamera()}));})()`);
  await run(`(async()=>{const e=window.services.cornerstoneViewportService.getRenderingEngine(),p=window.rotationPivot;for(let step=1;step<=12;step++){const a=step*.035,c=Math.cos(a),s=Math.sin(a),rotate=(v,point)=>{const q=v.map((n,i)=>n-(point?p[i]:0));return [q[0]*c-q[1]*s,q[0]*s+q[1]*c,q[2]].map((n,i)=>n+(point?p[i]:0));};for(const {id,camera:b} of window.rotationCameras)e.getViewport(id).setCamera({position:rotate(b.position,true),focalPoint:rotate(b.focalPoint,true),viewUp:rotate(b.viewUp,false)});e.renderViewports(['mpr-coronal','mpr-sagittal']);await new Promise(r=>setTimeout(r,30));}window.rotationTargets=window.rotationCameras.map(({id})=>({id,camera:e.getViewport(id).getCamera(),pixel:e.getViewport(id).worldToCanvas(p)}));})()`);
  await until(ready,'Oblique rotation settles');
  const rotation=await run(`(()=>{const e=window.services.cornerstoneViewportService.getRenderingEngine();return {preserved:window.rotationAnnotations.every(a=>window.cornerstoneTools.annotation.state.getAllAnnotations().includes(a)&&a.data.activeOperation===2),views:window.rotationTargets.map(t=>({id:t.id,target:t.camera,actual:e.getViewport(t.id).getCamera(),before:t.pixel,after:e.getViewport(t.id).worldToCanvas(window.rotationPivot)}))};})()`);
  assert(rotation.preserved,'Image publication must preserve the active gesture annotation');
  for(const v of rotation.views){for(const k of ['focalPoint','position','viewUp','viewPlaneNormal'])assert(Math.hypot(...v.target[k].map((n,i)=>n-v.actual[k][i]))<1e-4,`Rotation camera drift: ${v.id} ${k}`);assert(Math.hypot(...v.before.map((n,i)=>n-v.after[i]))<.1,'Fixed world pivot must not drift on publication');}
  await run(`window.rotationAnnotations.forEach(a=>a.data.activeOperation=null);document.activeElement?.blur()`);
  wc.focus();wc.sendInputEvent({type:'keyDown',keyCode:'Space'});wc.sendInputEvent({type:'keyUp',keyCode:'Space'});await sleep(200);
  await until(ready,'Space restores original planes');
  const reset=await run(`['mpr-axial','mpr-coronal','mpr-sagittal'].map(id=>window.services.cornerstoneViewportService.getRenderingEngine().getViewport(id).getCamera())`);
  for(let i=0;i<reset.length;i++){
   for(const k of ['viewUp','viewPlaneNormal','focalPoint','position'])assert(Math.hypot(...reset[i][k].map((n,j)=>n-initialCameras[i][k][j]))<1e-4,`Space must reset ${i} ${k}`);
   assert(Math.abs(reset[i].parallelScale-initialCameras[i].parallelScale)<1e-4,'Space must restore original zoom');
  }
  fs.writeFileSync(path.join(root,'navigation.png'),(await wc.capturePage()).toPNG());
  await run('window.services.cornerstoneViewportService.destroy()');await sleep(300);const closed=await run('window.__orbitalWebBricks.stats()');assert.equal(closed.gpuBytes,0);assert.equal(closed.pending,0);assert.deepEqual(errors,[]);
  fs.writeFileSync(path.join(root,'navigation-test.json'),JSON.stringify({pass:true,elapsedMs:Date.now()-started,first,second,edge,rotation,reset,initialCameras,closed,errors},null,2));
 }catch(error){fs.writeFileSync(path.join(root,'navigation-test.json'),JSON.stringify({pass:false,error:String(error),errors},null,2));process.exitCode=1;}
 finally{window?.destroy();await server?.close();app.exit(process.exitCode||0);}
});
