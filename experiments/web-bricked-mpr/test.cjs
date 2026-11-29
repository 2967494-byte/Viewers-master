// Automated browser test only. The prototype itself is plain HTML/JS over HTTP.
const {app,BrowserWindow}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {startServer}=require('./server.cjs'),{openScalarVolume}=require('../../shared/volume/nodeCache.cjs');
const root=path.resolve(__dirname,'../../tmp/web-bricked-mpr-test');fs.mkdirSync(root,{recursive:true});app.setPath('userData',path.join(root,'profile'));
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
const data=path.resolve(process.argv[2]),source=path.resolve(process.argv[3]),label=process.argv[4]||'synthetic';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
app.whenReady().then(async()=>{
 let server,window,volume;const errors=[];
 try{
  const pointer=JSON.parse(fs.readFileSync(path.join(source,'current.json'),'utf8'));volume=await openScalarVolume(source,pointer.sourceIdentity);
  server=await startServer(data);window=new BrowserWindow({width:1600,height:1000,show:true,webPreferences:{contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}});
  const wc=window.webContents;wc.debugger.attach('1.3');
  wc.on('console-message',event=>{if(event.level==='error')errors.push(event.message);});
  await window.loadURL(server.url);await wc.debugger.sendCommand('Page.bringToFront');
  const run=code=>wc.executeJavaScript(code);
  async function ready(){const deadline=Date.now()+120000;while(Date.now()<deadline){const result=await run(`({ready:!!window.bricked?.metrics.readyMs,pending:window.bricked?.stats().pending,errors:window.bricked?.metrics.errors,status:document.getElementById('status').textContent})`);if(result.errors?.length)throw Error(JSON.stringify(result));if(result.ready&&!result.pending&&!result.status.includes('Подгружаем'))return;await sleep(100);}throw Error('Viewer ready deadline exceeded');}
  await ready();const initial=await run('window.bricked.stats()');assert(initial.gpuBytes<=257*1024**2);assert(initial.resident<=initial.capacity);assert(initial.peakInflightBytes<=8*32**3*2);
  async function compare(){
   const state=await run(`(()=>{const b=window.bricked,r=b.renderer,w=Math.floor(r.canvas.width/3),h=r.canvas.height;return {state:b.state,width:w,height:h,samples:b.state.planes.flatMap((p,i)=>[[.45,.45],[.5,.5],[.55,.55]].map(([x,y])=>({plane:i,x:Math.floor(w*x),y:Math.floor(h*y),value:r.samplePixel(i,Math.floor(w*x),Math.floor(h*y))})))}})()`);
   const m=volume.manifest,bytes=/16/.test(m.scalarType)?2:1;
   async function voxel(x,y,z){const buffer=Buffer.alloc(bytes);await volume.readInto(buffer,((z*m.dimensions[1]+y)*m.dimensions[0]+x)*bytes);const raw=m.scalarType==='uint16'?buffer.readUInt16LE():m.scalarType==='int16'?buffer.readInt16LE():m.scalarType==='int8'?buffer.readInt8():buffer[0];return raw*m.frames[z].slope+m.frames[z].intercept;}
   let maxError=0;
   for(const sample of state.samples){
    const plane=state.state.planes[sample.plane],u=((sample.x+.5)/state.width*2-1)*plane.halfSize[0],v=((sample.y+.5)/state.height*2-1)*plane.halfSize[1];
    const p=state.state.center.map((c,i)=>(c+plane.r[i]*u+plane.u[i]*v)/m.spacing[i]),lo=p.map(Math.floor),f=p.map((v,i)=>v-lo[i]);
    let expected=0;
    for(let z=0;z<2;z++)for(let y=0;y<2;y++)for(let x=0;x<2;x++)expected+=await voxel(Math.min(lo[0]+x,m.dimensions[0]-1),Math.min(lo[1]+y,m.dimensions[1]-1),Math.min(lo[2]+z,m.dimensions[2]-1))*(x?f[0]:1-f[0])*(y?f[1]:1-f[1])*(z?f[2]:1-f[2]);
    maxError=Math.max(maxError,Math.abs(sample.value-expected));
    assert(Math.abs(sample.value-expected)<.25,`GPU/reference mismatch ${sample.value} vs ${expected}`);
   }
   return {samples:state.samples.length,maxError};
  }
  const referenceInitial=await compare();
  await run('window.bricked.state.angles=[17,-13,11];window.bricked.update()');await ready();const referenceOblique=await compare();
  await run(`(()=>{for(let i=0;i<12;i++){window.bricked.state.center[0]+=0.1;void window.bricked.update();}})()`);await ready();
  const after=await run('window.bricked.stats()');assert(after.peakInflightBytes<=8*32**3*2);assert.deepEqual(after.errors,[]);
  // Move to a distant oblique view to force eviction, then verify the original view again.
  await run('window.bricked.state.angles=[45,45,45];window.bricked.state.center=window.bricked.manifest.dimensions.map((n,i)=>(n-1)*.4*window.bricked.manifest.spacing[i]);window.bricked.update()');await ready();
  const displaced=await run('window.bricked.stats()');assert(displaced.resident<=displaced.capacity);
  await run('window.bricked.state.angles=[0,0,0];window.bricked.state.center=window.bricked.manifest.dimensions.map((n,i)=>(n-1)*.5*window.bricked.manifest.spacing[i]);window.bricked.update()');await ready();
  const referenceReturn=await compare(),returned=await run('window.bricked.stats()');assert(returned.resident<=returned.capacity);assert.deepEqual(returned.errors,[]);
  await wc.debugger.sendCommand('HeapProfiler.collectGarbage');await sleep(200);
  const processes=app.getAppMetrics().map(p=>({type:p.type,workingSetKiB:p.memory.workingSetSize,peakWorkingSetKiB:p.memory.peakWorkingSetSize}));
  fs.writeFileSync(path.join(root,label+'.png'),(await wc.capturePage()).toPNG());
  await run('window.bricked.dispose()');const disposed=await run('window.bricked.stats()');assert.equal(disposed.gpuBytes,0);assert.equal(disposed.resident,0);assert.equal(disposed.pending,0);
  assert.deepEqual(errors,[]);
  const result={pass:true,dimensions:volume.manifest.dimensions,initial,after,displaced,returned,referenceInitial,referenceOblique,referenceReturn,disposed,processes,scope:'Single development-PC run; GPU cache bytes are requested allocation, not total process VRAM; exact integer source blocks, trilinear reference tolerance 0.25 scalar units'};
  fs.writeFileSync(path.join(root,label+'.json'),JSON.stringify(result,null,2));
 }catch(error){fs.writeFileSync(path.join(root,label+'.json'),JSON.stringify({pass:false,error:String(error),consoleErrors:errors},null,2));}
 finally{window?.destroy();await server?.close();await volume?.close();app.exit();}
});
