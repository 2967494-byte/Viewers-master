// Architecture comparison: full clinical UI vs minimal three-plane prototype.
// Not an isolated renderer benchmark or a decoding-speed comparison.
const {app,BrowserWindow}=require('electron');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {startServer}=require('./server.cjs');
const {startIntegration}=require('./integration-server.cjs');
const mode=process.argv[2],label=process.argv[3]||mode;
assert(['full','bricked','integrated'].includes(mode));
const root=path.resolve(__dirname,'../../tmp/web-bricked-memory');fs.mkdirSync(root,{recursive:true});
app.setPath('userData',path.join(root,'profiles',label));
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function observeTextures(){
 const contexts=new WeakMap(),summary=window.__mprTextureMemory={currentBytes:0,peakBytes:0,allocations:0,releases:0,formats:[]};
 const proto=WebGL2RenderingContext.prototype;
 const state=gl=>{let s=contexts.get(gl);if(!s){s={bound:null,textures:new Map()};contexts.set(gl,s);}return s;};
 const bind=proto.bindTexture;proto.bindTexture=function(target,texture){if(target===this.TEXTURE_3D)state(this).bound=texture;return bind.apply(this,arguments);};
 const bytesFor=(gl,format)=>{for(const [name,bytes] of [['R8',1],['R8I',1],['R8UI',1],['R16I',2],['R16UI',2],['R16F',2],['R16_EXT',2],['R16_SNORM_EXT',2],['R32F',4],['R32I',4],['R32UI',4],['RG8',2],['RG16F',4],['RG32F',8],['RGBA8',4],['RGBA16F',8],['RGBA32F',16]])if(gl[name]===format)return bytes;if(format===0x822A||format===0x8F98)return 2;throw Error('Uncounted 3D texture format '+format);};
 function record(gl,format,w,h,d,levels=1){
  const s=state(gl);if(!s.bound)return;
  let bytes=0;for(let i=0;i<levels;i++)bytes+=Math.max(1,w>>i)*Math.max(1,h>>i)*Math.max(1,d>>i)*bytesFor(gl,format);
  summary.currentBytes-=s.textures.get(s.bound)||0;s.textures.set(s.bound,bytes);summary.currentBytes+=bytes;
  summary.peakBytes=Math.max(summary.peakBytes,summary.currentBytes);summary.allocations++;
  if(summary.formats.length<12)summary.formats.push({format,dimensions:[w,h,d],bytes});
 }
 const storage=proto.texStorage3D;proto.texStorage3D=function(target,levels,format,w,h,d){const r=storage.apply(this,arguments);if(target===this.TEXTURE_3D)record(this,format,w,h,d,levels);return r;};
 const image=proto.texImage3D;proto.texImage3D=function(target,level,format,w,h,d){const r=image.apply(this,arguments);if(target===this.TEXTURE_3D&&level===0)record(this,format,w,h,d);return r;};
 const remove=proto.deleteTexture;proto.deleteTexture=function(texture){const s=state(this),bytes=s.textures.get(texture);if(bytes!==undefined){summary.currentBytes-=bytes;s.textures.delete(texture);summary.releases++;}return remove.apply(this,arguments);};
}
app.whenReady().then(async()=>{
 let window,server,timer;const samples=[],errors=[];let phase='blank';
 const processes=()=>app.getAppMetrics().map(p=>({type:p.type,pid:p.pid,workingSetKiB:p.memory.workingSetSize,peakWorkingSetKiB:p.memory.peakWorkingSetSize,privateKiB:p.memory.privateBytes??null}));
 const sample=()=>samples.push({atMs:Date.now(),phase,processes:processes()});
 try{
  fs.writeFileSync(path.join(root,label+'-trace.txt'),'app ready\n');
  window=new BrowserWindow({width:1600,height:1000,show:true,webPreferences:{contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}});
  const wc=window.webContents;await window.loadURL('about:blank');wc.debugger.attach('1.3');const run=code=>wc.executeJavaScript(code);
  wc.on('console-message',event=>{if(event.level==='error'&&errors.length<20)errors.push(event.message);});
  await wc.debugger.sendCommand('Page.enable');
  await wc.debugger.sendCommand('Page.addScriptToEvaluateOnNewDocument',{source:'('+observeTextures.toString()+')()'});
  fs.appendFileSync(path.join(root,label+'-trace.txt'),'debugger ready\n');
  await sleep(200);sample();const blank=processes();timer=setInterval(sample,200);
  if(mode==='bricked')server=await startServer(path.resolve(__dirname,'../../tmp/web-bricked-mpr-data/synthetic-large'));
  if(mode==='integrated')server=await startIntegration('synthetic');
  const url=server?server.url:'http://127.0.0.1:62286/3dviewer/v/legacy-desktop-fixture-123456789-a06-synthetic-16x16';
  phase='opening';const started=Date.now();fs.appendFileSync(path.join(root,label+'-trace.txt'),'loading '+url+'\n');
  await Promise.race([window.loadURL(url),sleep(60000).then(()=>{throw Error('Page load timed out');})]);await wc.debugger.sendCommand('Page.bringToFront');
  const ready=mode==='bricked'?`!!window.bricked?.metrics.readyMs&&!window.bricked.stats().pending&&!document.getElementById('status').textContent.includes('Подгружаем')`:`!!window.cornerstone?.cache.getVolumes()[0]?.loadStatus?.loaded&&['mpr-axial','mpr-coronal','mpr-sagittal'].every(id=>!!window.services?.cornerstoneViewportService?.getRenderingEngine()?.getViewport(id)?.getImageData?.()?.dimensions)`;
  const readyCheck=mode==='integrated'?`(()=>{const e=window.services?.cornerstoneViewportService?.getRenderingEngine();return ['mpr-axial','mpr-coronal','mpr-sagittal'].every(id=>e?.getViewport(id)?.isSourcePlaneReady?.());})()`:ready;
  const deadline=Date.now()+120000;let nextProgress=Date.now()+10000;
  while(!await run(readyCheck)){
   if(Date.now()>=nextProgress){nextProgress+=10000;fs.writeFileSync(path.join(root,label+'-progress.json'),JSON.stringify({errors,view:await run(`({url:location.href,body:document.body.innerText.slice(-2000),volumes:window.cornerstone?.cache.getVolumes().map(v=>({dimensions:v.dimensions,status:v.loadStatus})),texture:window.__mprTextureMemory})`)}));}
   assert(Date.now()<deadline,'Opening timed out');await sleep(100);
  }
  const openMs=Date.now()-started;phase='ready';await sleep(300);
  async function snapshot(){sample();return {processes:processes(),heap:await wc.debugger.sendCommand('Runtime.getHeapUsage'),textures:await run('window.__mprTextureMemory')};}
  const readyBeforeGC=await snapshot();await wc.debugger.sendCommand('HeapProfiler.collectGarbage');await sleep(200);const readyAfterGC=await snapshot();
  const source=await run(mode==='integrated'?`({dimensions:[800,800,750],imageCacheBytes:window.cornerstone.cache.getCacheSize(),volumes:window.cornerstone.cache.getVolumes().length,bricks:window.__orbitalWebBricks.stats()})`:mode==='bricked'?`({dimensions:window.bricked.manifest.dimensions,sourceSha256:window.bricked.manifest.sourceSha256,rawVolumeBytes:window.bricked.manifest.rawVolumeBytes})`:`(()=>{const c=window.cornerstone.cache,v=c.getVolumes()[0];let hash=2166136261;for(const id of v.imageIds){const p=c.getImage(id).getPixelData();for(let j=0;j<128;j++)hash=Math.imul(hash^p[Math.floor(j*(p.length-1)/127)],16777619)>>>0;}return {dimensions:v.dimensions,pixelSampleHash:hash,imageCacheBytes:c.getCacheSize(),skullActors:window.services.cornerstoneViewportService.getRenderingEngine().getViewport('mpr-3d').getActors().length};})()`);
  assert.deepEqual(source.dimensions,[800,800,750]);if(mode==='full')assert.equal(source.skullActors,0,'Skull must remain lazy');
  phase='rotations';
  const interaction=await run(`(async()=>{
   const angles=[[17,-13,11],[45,45,45],[0,0,0]],result=[];
   const rotate=(v,a)=>{let [x,y,z]=v;for(let i=0;i<3;i++){const c=Math.cos(a[i]*Math.PI/180),s=Math.sin(a[i]*Math.PI/180);if(i===0)[y,z]=[c*y-s*z,s*y+c*z];if(i===1)[x,z]=[c*x+s*z,-s*x+c*z];if(i===2)[x,y]=[c*x-s*y,s*x+c*y];}return [x,y,z];};
   const engine=window.services?.cornerstoneViewportService?.getRenderingEngine(),ids=['mpr-axial','mpr-coronal','mpr-sagittal'],views=engine&&ids.map(id=>engine.getViewport(id)),base=views?.map(v=>v.getCamera());
   for(const a of angles){const begin=performance.now();
    if(window.bricked){window.bricked.state.angles=a;await window.bricked.update();if(window.bricked.metrics.errors.length)throw Error(window.bricked.metrics.errors.join(';'));}
    else await new Promise((resolve,reject)=>{
     const pending=new Set(ids),name=window.cornerstone.Enums.Events.IMAGE_RENDERED,cleanup=()=>{clearTimeout(timeout);document.removeEventListener(name,onFrame,true);};
     const onFrame=e=>{pending.delete(e.detail?.viewportId);if(!pending.size){cleanup();resolve();}};
     const timeout=setTimeout(()=>{cleanup();reject(Error('Rotation frame timeout'));},20000);document.addEventListener(name,onFrame,true);
     views.forEach((v,i)=>{const c=base[i],n=rotate(c.viewPlaneNormal,a),up=rotate(c.viewUp,a),d=Math.hypot(...c.position.map((p,j)=>p-c.focalPoint[j]));v.setCamera({viewPlaneNormal:n,viewUp:up,focalPoint:c.focalPoint,position:c.focalPoint.map((p,j)=>p+n[j]*d)});v.render();});
    });
    if(window.__orbitalWebBricks){const end=performance.now()+90000;while(!views.every(v=>v.isSourcePlaneReady())){if(performance.now()>end)throw Error('Source planes did not settle');await new Promise(r=>setTimeout(r,20));}}
    result.push({angles:a,readyMs:performance.now()-begin});await new Promise(r=>setTimeout(r,200));
   }return result;
  })()`);
  const afterInteraction=await snapshot();phase='settled';await wc.debugger.sendCommand('HeapProfiler.collectGarbage');await sleep(200);const settled=await snapshot();
  phase='cleanup';await run(mode==='bricked'?'window.bricked.dispose()':'window.services.cornerstoneViewportService.destroy()');await wc.debugger.sendCommand('HeapProfiler.collectGarbage');await sleep(400);const cleanup=await snapshot();
  const resourcesAfterCleanup=await run(mode==='bricked'?'window.bricked.stats()':'({images:window.cornerstone.cache.getCacheSize(),volumes:window.cornerstone.cache.getVolumes().length,bricks:window.__orbitalWebBricks?.stats()})');
  if(mode!=='bricked'){assert.equal(resourcesAfterCleanup.images,0);assert.equal(resourcesAfterCleanup.volumes,0);}else{assert.equal(cleanup.textures.currentBytes,0);assert.equal(resourcesAfterCleanup.resident,0);assert.equal(resourcesAfterCleanup.pending,0);}
  if(mode==='integrated'){assert.equal(resourcesAfterCleanup.bricks.gpuBytes,0);assert.equal(resourcesAfterCleanup.bricks.pending,0);assert.equal(cleanup.textures.currentBytes,0);}
  fs.writeFileSync(path.join(root,label+'.json'),JSON.stringify({pass:true,mode,label,electron:process.versions.electron,openMs,source,blank,readyBeforeGC,readyAfterGC,interaction,afterInteraction,settled,cleanup,resourcesAfterCleanup,samples,consoleErrors:errors,scope:'Development PC, local prepared data; full UI vs minimal MPR, same synthetic study and runtime/window. Texture counters are requested 3D storage, not free VRAM. Process working sets include shared/reclaimable pages and are not additive physical RAM. Open speed is not comparable codec performance.'},null,2));
 }catch(error){fs.writeFileSync(path.join(root,label+'.json'),JSON.stringify({pass:false,error:String(error),samples,consoleErrors:errors},null,2));process.exitCode=1;}
 finally{clearInterval(timer);window?.destroy();await server?.close();app.exit(process.exitCode||0);}
});
