const fs=require('node:fs'),path=require('node:path'),{spawnSync}=require('node:child_process');
const original=fs.readFileSync(path.join(__dirname,'test-web-dual-cloud.cjs'),'utf8');
const start=original.indexOf('  const stats=await page.evaluate('),end=original.indexOf(' }}finally',start);
if(start<0||end<0)throw Error('Probe anchor missing');
const probe=`
  const snapshot=()=>page.evaluate(()=>{
    const engine=window.services.cornerstoneViewportService.getRenderingEngine(),v=engine.getViewport('mpr-axial');
    const group=window.cornerstoneTools.ToolGroupManager.getToolGroupForViewport(v.id,engine.id),t=group.getToolInstance('Crosshairs');
    return {camera:['mpr-axial','mpr-coronal','mpr-sagittal'].map(id=>({id,...engine.getViewport(id).getCamera()})),center:Array.from(t.toolCenter),displayCpu:v.useCPURendering,counts:window.__orbitalWebCpu.report().performance.counts,edit:t.editData?.annotation?.data?.handles?.activeOperation};
  });
  await page.evaluate(()=>window.commandsManager.run('activateDentalTool',{tool:'navigate'}));
  const before=await snapshot();
  const pt=await page.evaluate(()=>{
    const e=window.services.cornerstoneViewportService.getRenderingEngine(),v=e.getViewport('mpr-axial'),t=window.cornerstoneTools.ToolGroupManager.getToolGroupForViewport(v.id,e.id).getToolInstance('Crosshairs'),p=v.worldToCanvas(t.toolCenter),r=v.element.getBoundingClientRect();
    return [r.left+p[0]+55,r.top+p[1]];
  });
  await page.mouse.move(...pt);await page.mouse.down();const selected=await snapshot();
  await page.mouse.move(pt[0],pt[1]+28,{steps:12});await page.mouse.up();await page.waitForTimeout(1400);
  const shifted=await snapshot();
  assert(Math.hypot(...shifted.center.map((v,i)=>v-before.center[i]))>1,'pointer drag must move physical crosshair center');
  assert(shifted.counts.published>before.counts.published,'pointer drag must produce new images');
  const turn=await page.evaluate(()=>{
    const e=window.services.cornerstoneViewportService.getRenderingEngine(),v=e.getViewport('mpr-axial'),t=window.cornerstoneTools.ToolGroupManager.getToolGroupForViewport(v.id,e.id).getToolInstance('Crosshairs');
    const a=t.filterInteractableAnnotationsForElement(v.element,t._getAnnotations(window.cornerstone.getEnabledElement(v.element)))[0],r=v.element.getBoundingClientRect(),p=v.worldToCanvas(t.toolCenter);
    const h=t.getDentalHandles(v,a).find(h=>h.kind==='rotation'&&h.center[0]>30&&h.center[0]<r.width-30&&h.center[1]>30&&h.center[1]<r.height-30);
    if(!h)throw Error('No visible rotation grip');
    const dx=h.center[0]-p[0],dy=h.center[1]-p[1],angle=.12;
    return {from:[r.left+h.center[0],r.top+h.center[1]],to:[r.left+p[0]+dx*Math.cos(angle)-dy*Math.sin(angle),r.top+p[1]+dx*Math.sin(angle)+dy*Math.cos(angle)]};
  });
  await page.mouse.move(...turn.from);await page.mouse.down();await page.mouse.move(...turn.to,{steps:15});await page.mouse.up();await page.waitForTimeout(1600);
  const rotated=await snapshot();
  assert(rotated.camera.some((c,i)=>Math.hypot(...c.viewPlaneNormal.map((v,k)=>v-shifted.camera[i].viewPlaneNormal[k]))>.02),'rotation grip must rotate physical plane');
  assert(rotated.counts.published>shifted.counts.published,'rotation must publish newly resliced images');
  const projection=await page.evaluate(()=>{
    const e=window.services.cornerstoneViewportService.getRenderingEngine();
    return ['mpr-axial','mpr-coronal','mpr-sagittal'].map(id=>{const v=e.getViewport(id),c=v.getCamera(),p=[c.focalPoint[0]+1,c.focalPoint[1]+1,c.focalPoint[2]];
      const center=v.worldToCanvas(c.focalPoint),actual=v.useCPURendering?v.worldToCanvasCPU(c.focalPoint):center;
      const alignment=v.useCPURendering?[[center[0]+35,center[1]+20],[center[0]-35,center[1]-20]].map(p=>{const a=v.worldToCanvasCPU(v.canvasToWorld(p));return Math.hypot(a[0]-p[0],a[1]-p[1]);}):[0];
      return {id,ready:v.isSourcePlaneReady(),center,actual,alignment};});
  });
  assert(projection.every(p=>p.ready),'every rendered plane must catch up');
  assert(projection.every(p=>Math.hypot(...p.center.map((v,i)=>v-p.actual[i]))<.1),'Canvas display and physical navigation must agree');
  assert(projection.every(p=>p.alignment.every(d=>d<.1)),'off-center world projection must also agree after rotation');
  console.log('INPUT-PROBE',JSON.stringify({scenario,before,selected,shifted,rotated,projection}));
  await page.evaluate(()=>window.dispatchEvent(new Event('orbital:release-study-resources')));
  await page.waitForFunction(()=>window.__orbitalNativePlanes?.closed);
  assert.deepEqual(errors,[]);
  results.push({scenario,before,selected,shifted,rotated,projection});await context.close();
`;
const target=path.join(__dirname,'_cpu-input-probe-run.cjs');
fs.writeFileSync(target,original.slice(0,start)+probe+original.slice(end));
const result=spawnSync(process.execPath,[target],{stdio:'inherit',env:{...process.env,DUAL_TEST_SCENARIOS:process.env.DUAL_TEST_SCENARIOS||'error,canvas',DUAL_TEST_SLICES:'64',DUAL_TEST_OUTPUT:process.env.DUAL_TEST_OUTPUT||'input-camera-fixed.json'}});
process.exitCode=result.status??1;

