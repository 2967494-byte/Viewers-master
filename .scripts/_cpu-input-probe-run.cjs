// Local-only synthetic CRM/object grants exercise the real cloud loader. No
// patient data, real launch token, credential or remote medical file is used.
const {chromium}=require('playwright'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..'),base=process.env.DUAL_TEST_URL||'http://127.0.0.1:5185/3dviewer/',origin=new URL(base).origin;
const defaultFixture=path.join(root,'tmp/windows10-fast-unpack-20261120/test-profile/Studies/legacy-desktop-fixture-123456789-a06-synthetic-16x16/_viewer/a06-synthetic-16x16-v1/jpeg2000-20x/a06-generation/series');
const fixture=fs.existsSync(defaultFixture)?defaultFixture:path.resolve(process.env.DUAL_TEST_FIXTURE||'/tmp/orbital-web-dual-synth-fixture');
const metadata=JSON.parse(fs.readFileSync(path.join(fixture,'ohif_metadata.json'),'utf8')).slice(0,Number(process.env.DUAL_TEST_SLICES||16));
const sliceRows=Number(metadata[0]?.Rows||metadata[0]?.['00280010']?.Value?.[0]||800);
const sliceCols=Number(metadata[0]?.Columns||metadata[0]?.['00280011']?.Value?.[0]||800);
const prefix='hot/synthetic/appt_dual/',viewer=prefix+'_viewer/',generation=viewer+'1/j2k/g1/',future=new Date(Date.now()+3600000).toISOString();
const objects={
 [viewer+'representations.json']:{schemaVersion:1,sourceVersion:1,expiresAt:future,defaultRepresentationId:'j2k',representations:[{id:'j2k',status:'ready',manifest:'1/j2k/g1/manifest.json'}]},
 [generation+'manifest.json']:{schemaVersion:1,sourceVersion:1,id:'j2k',status:'ready',expiresAt:future,profile:{codec:'jpeg2000'},series:[{index:'series/ohif_metadata.json',instanceCount:metadata.length}]},
 [generation+'series/ohif_metadata.json']:metadata,
};
for(const item of metadata)objects[generation+'series/'+item._url]=fs.readFileSync(path.join(fixture,item._url));
const resources=Object.fromEntries(Object.keys(objects).map(k=>[k,origin+'/synthetic-bucket/'+k]));
const key='orbital:web-viewer-backend:v1';
(async()=>{
 const browser=await chromium.launch({headless:true,args:process.platform==='darwin'?['--use-gl=angle','--use-angle=metal']:['--use-angle=d3d11','--disable-vulkan']});const results=[];
 try{for(const scenario of (process.env.DUAL_TEST_SCENARIOS||'error,allocation,policy,network,canvas').split(',')){
  const cpuReports=[];const context=await browser.newContext({viewport:{width:1440,height:1000}}),page=await context.newPage(),errors=[];let resolves=0,workerRequests=0;
  page.setDefaultTimeout(90000);page.on('pageerror',e=>{errors.push(e.message);console.log('PAGE ERROR',scenario,e.message);});
  page.on('request',r=>{if(/cpu-worker\.[a-f0-9]+\.js/.test(r.url()))workerRequests++;});
  page.on('console',m=>{if(m.type()==='error'||process.env.DUAL_DEBUG)console.log('CONSOLE',scenario,m.text().slice(0,600));});
  await page.route('**/app-config.js',async route=>{
   const response=await route.fetch();const text=await response.text();
   await route.fulfill({response,body:text+`\nwindow.config.s3.endpoint=${JSON.stringify(origin)};window.config.s3.bucket='synthetic-bucket';window.config.viewerIntegration.resolveUrl=${JSON.stringify(origin+'/synthetic-resolve/{token}')};window.config.showWarningMessageForCrossOrigin=false;window.config.cpuPreparationLookahead=${Number(process.env.DUAL_LOOKAHEAD)||2};`});
  });
  await page.route('**/synthetic-resolve/*',route=>{resolves++;return route.fulfill({json:{schemaVersion:1,viewerAvailable:true,s3Prefix:prefix,sourceVersion:1,access:{expiresAt:future,resources}}});});
  // Health checks must not create synthetic reports in a production CRM.
  await page.route('**/api/viewer/**',route=>{
   if(route.request().url().endsWith('/telemetry/config'))return route.fulfill({json:{csrfToken:'synthetic-only',diagnosticsVersion:1,cpuDiagnosticsVersion:1}});
   const body=route.request().postDataJSON();if(body?.diagnostics?.cpu)cpuReports.push(body.diagnostics.cpu);
   return route.fulfill({status:204});
  });
  await page.route('**/synthetic-bucket/**',route=>{
   const k=decodeURIComponent(new URL(route.request().url()).pathname.slice('/synthetic-bucket/'.length));const object=objects[k];
   if(process.env.DUAL_FETCH_DELAY&&Buffer.isBuffer(object))return new Promise(resolve=>setTimeout(()=>resolve(route.fulfill({body:object,contentType:'application/dicom',headers:{'Cross-Origin-Resource-Policy':'same-origin'}})),Number(process.env.DUAL_FETCH_DELAY)));
   if(scenario==='network'&&k.endsWith('representations.json'))return route.fulfill({status:503,body:'Synthetic network failure'});
   if(!object)return route.fulfill({status:404});
   const body=Buffer.isBuffer(object)?object:Buffer.from(JSON.stringify(object));
   return route.fulfill({body,contentType:Buffer.isBuffer(object)?'application/dicom':'application/json',headers:{'Cross-Origin-Resource-Policy':'same-origin','Content-Length':String(body.length)}});
  });
  await context.addInitScript(({scenario,key})=>{
   if(scenario==='canvas'){
    const original=HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext=function(type,...args){return /webgl/.test(type)?null:original.call(this,type,...args);};
   }
   if(scenario==='policy'){
    const original=WebGL2RenderingContext.prototype.getParameter;
    WebGL2RenderingContext.prototype.getParameter=function(p){return p===this.MAX_3D_TEXTURE_SIZE?256:original.call(this,p);};
   }
   if(scenario==='allocation'){
    for(const name of ['texStorage3D','texImage3D']){
     const original=WebGL2RenderingContext.prototype[name];
     WebGL2RenderingContext.prototype[name]=function(...args){if(args[3]*args[4]*args[5]>1000000){this.__syntheticOom=true;return;}return original.apply(this,args);};
    }
    const original=WebGL2RenderingContext.prototype.getError;
    WebGL2RenderingContext.prototype.getError=function(){if(this.__syntheticOom){this.__syntheticOom=false;return this.OUT_OF_MEMORY;}return original.call(this);};
   }
  },{scenario,key});
  const launch=base+'v/synthetic-dual-launch-123456789';await page.goto(launch);
  if(scenario==='network'){
   await page.waitForTimeout(5000);assert.equal(resolves,1);assert.notEqual(await page.evaluate(key=>localStorage.getItem(key),key),'cpu');assert.equal(workerRequests,0);results.push({scenario,noFallback:true});await context.close();continue;
  }
  if(scenario==='error'){
   await page.waitForFunction(()=>window.services?.cornerstoneViewportService.getRenderingEngine()?.getViewport('mpr-axial')?.getVolumeId?.());
   await page.waitForFunction(()=>{const v=window.services.cornerstoneViewportService.getRenderingEngine().getViewport('mpr-axial');return window.cornerstone.cache.getVolume(v.getVolumeId())?.vtkOpenGLTexture?.get?.()?.context;});assert.equal(workerRequests,0);
   await page.evaluate(()=>{const v=window.services.cornerstoneViewportService.getRenderingEngine().getViewport('mpr-axial');const gl=window.cornerstone.cache.getVolume(v.getVolumeId()).vtkOpenGLTexture.get().context;gl.getExtension('WEBGL_lose_context').loseContext();});
  }
  if(process.env.DUAL_SCREENSHOT){await page.locator('.orbital-preparation-card').waitFor();await page.screenshot({path:path.join(root,'tmp/web-dual-release-20261122/preparation.png')});}
  try{await page.waitForFunction(()=>window.__orbitalWebCpu?.ready,null,{timeout:process.env.DUAL_DEBUG?15000:90000});}catch(e){console.log('FAILED',scenario,await page.evaluate(()=>({url:location.href,body:document.body.innerText,loader:document.getElementById('orbital-study-loader')?.shadowRoot?.textContent?.slice(-2000),native:window.__orbitalNativePlanes,last:window.__orbitalLastCpuReport,mode:window.config.desktopPreparedVolume,displayCPU:window.config.useCPURendering,modal:window.config.showCPUFallbackMessage,active:window.services?.displaySetService.getActiveDisplaySets().map(s=>({id:s.displaySetInstanceUID,count:s.images?.length})),viewports:window.services&&[...window.services.viewportGridService.getState().viewports.keys()]})));throw e;}
  await page.waitForFunction(()=>['mpr-axial','mpr-coronal','mpr-sagittal'].every(id=>window.services.cornerstoneViewportService.getRenderingEngine()?.getViewport(id)?.isSourcePlaneReady?.()));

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
 }}finally{await browser.close();}
 const html=await (await fetch(base)).text();
 fs.writeFileSync(path.join(root,'tmp/web-dual-release-20261122',process.env.DUAL_TEST_OUTPUT||'cloud-smoke.json'),JSON.stringify({pass:true,indexSHA256:crypto.createHash('sha256').update(html).digest('hex'),results},null,2));
})().catch(e=>{console.error(e);process.exitCode=1;});

