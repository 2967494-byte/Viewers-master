const {app,BrowserWindow}=require('electron');
const fs=require('fs'),path=require('path'),assert=require('assert/strict');
const repo=path.resolve(__dirname,'..'),root=path.join(repo,'tmp/windows-shared-volume-ui');
const profile=path.join(root,'profiles','native-measurements-'+process.versions.electron);
fs.mkdirSync(profile,{recursive:true});
if(!fs.existsSync(path.join(profile,'Studies')))fs.symlinkSync(path.join(repo,'tmp/windows-legacy-diagnostic-prepared-20261119/desktop-probe-v3-user-data/Studies'),path.join(profile,'Studies'),'junction');
app.setPath('userData',profile);process.env.ORBITAL_VOLUME_BACKEND='planes';
app.whenReady().then(async()=>{
  let window,server;const reportFile=path.join(root,'native-measurements-'+process.versions.electron+'.json');
  fs.writeFileSync(reportFile,JSON.stringify({pass:false,status:'running'}));
  const wait=ms=>new Promise(r=>setTimeout(r,ms));
  const run=code=>window.webContents.executeJavaScript(code);
  async function until(code,message){const end=Date.now()+30000;while(!await run(code)){assert(Date.now()<end,message);await wait(100);}}
  const ready=`(()=>{const e=window.services?.cornerstoneViewportService?.getRenderingEngine();return ['mpr-axial','mpr-coronal','mpr-sagittal'].every(id=>e?.getViewport(id)?.isSourcePlaneReady?.());})()`;
  const items=`window.cornerstoneTools.annotation.state.getAllAnnotations().filter(a=>a.metadata?.dentalSourceIdentity)`;
  async function click(id,point){const result=await run(`(()=>{const v=window.services.cornerstoneViewportService.getRenderingEngine().getViewport(${JSON.stringify(id)}),c=v.worldToCanvas(${JSON.stringify(point)}),r=v.element.getBoundingClientRect(),x=r.left+c[0],y=r.top+c[1];
    v.element.dispatchEvent(new MouseEvent('mousemove',{bubbles:true,clientX:x,clientY:y}));
    v.element.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true,button:0,buttons:1,clientX:x,clientY:y}));
    const up=new MouseEvent('mouseup',{bubbles:true,cancelable:true,button:0,buttons:0,clientX:x,clientY:y});document.dispatchEvent(up);return v.canvasToWorld([up.pageX-r.left-window.pageXOffset,up.pageY-r.top-window.pageYOffset]);})()`);await wait(450);return result;}
  async function value(name){await until(`${items}.some(a=>a.metadata.toolName==='${name}'&&a.data.dentalComplete&&Number.isFinite(a.data.cachedStats.dental?.value))`,'measurement must finish and render');return run(`${items}.find(a=>a.metadata.toolName==='${name}')`);}
  try{
    server=await require(path.join(root,'app/dist-electron/ohifServer.js')).startOhifLocalServer();
    window=new BrowserWindow({show:false,width:1440,height:1000,webPreferences:{backgroundThrottling:false}});
    await window.loadURL(server.baseUrl+'/v/legacy-desktop-fixture-123456789-a06-synthetic-16x16');
    await run(`window.__measurementErrors=[];window.addEventListener('error',e=>window.__measurementErrors.push(e.error?.stack||e.message));window.addEventListener('unhandledrejection',e=>window.__measurementErrors.push(String(e.reason)));`);
    await until(ready,'MPR must be ready');
    await run(`(()=>{const e=window.services.cornerstoneViewportService.getRenderingEngine();for(const id of ['mpr-axial','mpr-coronal','mpr-sagittal']){const v=e.getViewport(id),c=v.getCamera();v.setCamera({parallelScale:c.parallelScale*.25});v.render();}})()`);await wait(300);
    const base=await run(`(()=>{const v=window.services.cornerstoneViewportService.getRenderingEngine().getViewport('mpr-axial');return {index:v.getSourceLayerState().index,focal:v.getCamera().focalPoint,camera:v.getCamera(),imageId:v.getCurrentImageId()};})()`);
    await run(`document.querySelector('[aria-label="Линейка"]').click();`);await wait(80);
    await run(`[...document.querySelectorAll('[role="menuitem"]')].find(e=>e.textContent.includes('Линейка 2D')).click();`);
    await wait(500);
    await run(`(()=>{const v=window.services.cornerstoneViewportService.getRenderingEngine().getViewport('mpr-axial'),c=v.worldToCanvas(v.getCamera().focalPoint),r=v.element.getBoundingClientRect(),x=r.left+c[0],y=r.top+c[1];
      v.element.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true,button:0,buttons:1,clientX:x,clientY:y}));document.dispatchEvent(new MouseEvent('mouseup',{bubbles:true,cancelable:true,button:0,buttons:0,clientX:x,clientY:y}));v.setCamera({parallelScale:v.getCamera().parallelScale*1.01});})()`);
    await wait(600);assert.equal(await run(`${items}.length`),0,'a delayed click must not create a point after the image transform changed');
    await run(`(()=>{const v=window.services.cornerstoneViewportService.getRenderingEngine().getViewport('mpr-axial'),c=v.worldToCanvas(v.getCamera().focalPoint),r=v.element.getBoundingClientRect(),x=r.left+c[0],y=r.top+c[1];v.scrollSourceLayers(${base.index+1});
      v.element.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true,button:0,buttons:1,clientX:x,clientY:y}));document.dispatchEvent(new MouseEvent('mouseup',{bubbles:true,cancelable:true,button:0,buttons:0,clientX:x,clientY:y}));})()`);
    await until(ready,'pending source slice must finish');await wait(450);assert.equal(await run(`${items}.length`),0,'clicking while pending must not create a point on the later slice');
    await run(`window.services.cornerstoneViewportService.getRenderingEngine().getViewport('mpr-axial').scrollSourceLayers(${base.index});`);await until(ready,'source slice must return before drawing');
    const a=base.focal.map((v,i)=>v+(i<2?1:0)),b=a.map((v,i)=>v+(i===0?3:i===1?4:0));
    const pa=await click('mpr-axial',a);await wait(200);const pb=await click('mpr-axial',b);
    const ruler=await value('DentalLength2D'),expected=Math.hypot(...pa.map((v,i)=>v-pb[i]));
    assert(Math.abs(expected-5)<.15);assert(Math.abs(ruler.data.cachedStats.dental.value-expected)<1e-6,JSON.stringify({expected,actual:ruler.data.cachedStats.dental.value,points:ruler.data.handles.points,pa,pb}));
    await run(`window.services.cornerstoneViewportService.getRenderingEngine().getViewport('mpr-axial').scrollSourceLayers(${base.index+12});`);
    await until(ready,'scroll must finish');
    const away=await run(`(()=>{const v=window.services.cornerstoneViewportService.getRenderingEngine().getViewport('mpr-axial'),a=${items}.find(a=>a.annotationUID==='${ruler.annotationUID}');return {imageId:v.getCurrentImageId(),points:a.data.handles.points,value:a.data.cachedStats.dental.value};})()`);
    assert.notEqual(away.imageId,base.imageId);assert.deepEqual(away.points,ruler.data.handles.points);assert.equal(away.value,ruler.data.cachedStats.dental.value);
    await run(`window.services.cornerstoneViewportService.getRenderingEngine().getViewport('mpr-axial').scrollSourceLayers(${base.index});`);await until(ready,'return must finish');
    await until(`window.services.cornerstoneViewportService.getRenderingEngine().getViewport('mpr-axial').element.textContent.includes('${expected.toFixed(1)} мм')`,'ruler label must reappear on return');
    const panZoom=await run(`(()=>{const v=window.services.cornerstoneViewportService.getRenderingEngine().getViewport('mpr-axial'),c=v.getCamera();v.setCamera({focalPoint:c.focalPoint.map((p,i)=>p+(i===0?2:0)),position:c.position.map((p,i)=>p+(i===0?2:0)),parallelScale:c.parallelScale*.7});v.render();return v.isSourcePlaneReady();})()`);
    assert(panZoom,'pan/zoom must preserve the exact source plane');
    const afterPan=await value('DentalLength2D');assert.deepEqual(afterPan.data.handles.points,ruler.data.handles.points);assert.equal(afterPan.data.cachedStats.dental.value,expected);
    await run(`(()=>{const v=window.services.cornerstoneViewportService.getRenderingEngine().getViewport('mpr-axial'),c=v.getCamera(),a=Math.PI/12,n=[Math.sin(a),0,-Math.cos(a)],d=Math.hypot(...c.position.map((p,i)=>p-c.focalPoint[i]));v.setCamera({viewPlaneNormal:n,position:c.focalPoint.map((p,i)=>p+n[i]*d)});})()`);
    await until(ready,'oblique plane must finish');
    assert.equal(await run(`(()=>{const v=window.services.cornerstoneViewportService.getRenderingEngine().getViewport('mpr-axial'),g=window.services.toolGroupService.getToolGroupForViewport('mpr-axial');return g.getToolInstance('DentalLength2D').filterInteractableAnnotationsForElement(v.element,${items}.filter(a=>a.metadata.toolName==='DentalLength2D')).length;})()`),0,'a planar ruler must not appear on an unrelated oblique plane');
    await run(`window.services.cornerstoneViewportService.getRenderingEngine().getViewport('mpr-axial').setCamera(${JSON.stringify(base.camera)});`);await until(ready,'original orientation must return');
    await until(`window.services.cornerstoneViewportService.getRenderingEngine().getViewport('mpr-axial').element.textContent.includes('${expected.toFixed(1)} мм')`,'ruler must return with its plane');
    await run(`document.querySelector('[aria-label="Угол 2D"]').click();`);
    await wait(500);
    assert.equal(await run(`window.services.toolGroupService.getToolGroupForViewport('mpr-axial').getActivePrimaryMouseButtonTool()`),'DentalAngle2D');
    for(const delta of [[6,0,0],[0,0,0],[0,6,0]]){await click('mpr-axial',base.focal.map((v,i)=>v+delta[i]));await wait(200);}
    const angle=await value('DentalAngle2D');assert(Math.abs(angle.data.cachedStats.dental.value-90)<.01);
    await run(`window.commandsManager.run('activateDentalTool',{tool:'length3d'});`);
    await wait(500);
    const spatialA=await run(`window.services.cornerstoneViewportService.getRenderingEngine().getViewport('mpr-coronal').getCamera().focalPoint`);
    const sa=await click('mpr-axial',spatialA);await wait(200);const sb=await click('mpr-coronal',spatialA.map((v,i)=>v+(i===0?5:i===2?12:0)));
    const spatial=await value('DentalLength3D'),expectedSpatial=Math.hypot(...sa.map((v,i)=>v-sb[i]));assert(Math.abs(expectedSpatial-13)<.2);assert(Math.abs(spatial.data.cachedStats.dental.value-expectedSpatial)<1e-6);
    await run(`window.commandsManager.run('activateDentalTool',{tool:'canal'});`);await wait(500);await click('mpr-axial',a);
    assert(await run(`${items}.some(a=>!a.data.dentalComplete)`),'close must also clean an unfinished draft');
    await run(`window.dispatchEvent(new Event('beforeunload'));`);
    await until(`window.__orbitalNativePlanes?.closed`,'close must finish');
    assert.equal(await run(`${items}.length`),0,'closing the source must remove its measurements and drafts');
    const errors=await run('window.__measurementErrors');assert.deepEqual(errors,[]);
    const report={pass:true,electron:process.versions.electron,rulerMm:ruler.data.cachedStats.dental.value,expectedMm:expected,angleDegrees:angle.data.cachedStats.dental.value,spatialMm:spatial.data.cachedStats.dental.value,expectedSpatialMm:expectedSpatial,scrollReturn:true,panZoom:true,obliqueReturn:true,blockedPendingClicks:true,blockedChangedTransforms:true,sourceCloseCleared:true,errors};
    fs.writeFileSync(reportFile,JSON.stringify(report,null,2));console.log(JSON.stringify(report));
  }catch(error){const errors=await run('window.__measurementErrors').catch(()=>[]);fs.writeFileSync(reportFile,JSON.stringify({pass:false,error:String(error),errors},null,2));console.error(error,errors);process.exitCode=1;}
  finally{window?.destroy();await server?.close();app.exit(process.exitCode||0);}
});
