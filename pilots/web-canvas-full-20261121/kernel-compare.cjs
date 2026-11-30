const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
(async()=>{
 const browser=await chromium.launch({headless:true,args:process.platform==='win32'?['--use-angle=d3d11','--disable-vulkan']:[]});
 try{
  const page=await browser.newPage();await page.goto('http://127.0.0.1:5183/test/');
  const report=await page.evaluate(async()=>{
   const w=new Worker('/test/cpu-worker.js',{type:'module'}),pending=new Map();let next=0;
   w.onmessage=({data})=>{if(data.progress!==undefined)return;const p=pending.get(data.id);if(!p)return;pending.delete(data.id);data.error?p.reject(Error(data.error)):p.resolve(data.result)};
   const req=(kind,payload,transfer=[])=>new Promise((resolve,reject)=>{const id=++next;pending.set(id,{resolve,reject});w.postMessage({id,kind,payload},transfer)});
   const n=160, matrix=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1];
   await req('init',{geometry:{dimensions:[n,n,n],worldToIndex:matrix,indexToWorld:matrix},computeMode:'cpu'});
   for(let z=0;z<n;z++){const pixels=new Int16Array(n*n);for(let y=0;y<n;y++)for(let x=0;x<n;x++)pixels[y*n+x]=((x*997+y*331+z*193)%60001)-30000;await req('slice',{index:z,pixels,slope:.5+(z%3)*.25,intercept:-1024+z%4},[pixels.buffer]);}
   const cases=[
    {name:'axial',width:603,height:501,origin:[-5,-3,70.5],u:[.28,0,0],v:[0,.3,0],slab:1},
    {name:'coronal',width:591,height:487,origin:[-5,75.25,-3],u:[.28,0,0],v:[0,0,.3],slab:1},
    {name:'oblique',width:523,height:519,origin:[-20,0,30],u:[.25,.1,.05],v:[-.04,.25,.1],slab:1},
    {name:'mean',width:255,height:249,origin:[-5,7,30],u:[.6,.1,.08],v:[-.12,.5,.1],normalStep:[.1,-.2,.5],slab:7,projection:'mean'},
    {name:'mip',width:255,height:249,origin:[-5,7,30],u:[.6,.1,.08],v:[-.12,.5,.1],normalStep:[.1,-.2,.5],slab:7,projection:'max'},
    {name:'min',width:255,height:249,origin:[-5,7,30],u:[.6,.1,.08],v:[-.12,.5,.1],normalStep:[.1,-.2,.5],slab:7,projection:'min'},
    {name:'boundary',width:165,height:165,origin:[-2,-2,159],u:[1,0,0],v:[0,1,0],slab:1},
    {name:'direct-slab-axial-max',width:165,height:165,origin:[-2,-2,80],u:[1,0,0],v:[0,1,0],normalStep:[0,0,1],slab:17,projection:'max'},
    {name:'direct-slab-coronal-max-even',width:165,height:165,origin:[-2,80.375,161],u:[1,0,0],v:[0,0,-1],normalStep:[0,1,0],slab:16,projection:'max'},
    {name:'direct-slab-coronal-mean',width:165,height:165,origin:[161,80,-2],u:[-1,0,0],v:[0,0,1],normalStep:[0,1,0],slab:15,projection:'mean'},
    {name:'direct-slab-sagittal-min',width:165,height:165,origin:[80.25,161,161],u:[0,-1,0],v:[0,0,-1],normalStep:[1,0,0],slab:17,projection:'min'},
   ];
   for(const [ua,va] of [[0,1],[0,2],[1,0],[1,2],[2,0],[2,1]])for(const sign of [-1,1]){
    const u=[0,0,0],v=[0,0,0];u[ua]=sign;v[va]=-sign;
    const origin=[80,80,80];origin[ua]=sign>0?-3:162;origin[va]=sign>0?162:-3;
    cases.push({name:'direct-'+ua+va+'-'+sign,width:167,height:169,origin,u,v,slab:1});
    const fractional=origin.slice();fractional[3-ua-va]+=.375;
    cases.push({name:'direct-fractional-'+ua+va+'-'+sign,width:167,height:169,origin:fractional,u,v,slab:1});
   }
   const results=[];
   const compare=(a,b)=>{let max=0,mask=0,values=0,examples=[];for(let i=0;i<a.length;i++){if(Number.isFinite(a[i])!==Number.isFinite(b[i])){mask++;if(examples.length<8)examples.push({i,a:a[i],b:b[i]});}if(Number.isFinite(a[i])&&Number.isFinite(b[i])){max=Math.max(max,Math.abs(a[i]-b[i]));values++;}}return {max,mask,values,examples};};
   for(const c of cases){
    const t=performance.now(),ref=await req('reference',c),referenceMs=performance.now()-t;
    await req('compute',{mode:'cpu'});const cpu=await req('plane',c);
    await req('compute',{mode:'gpu'});const gpu=await req('plane',c);const warm=await req('plane',c);
    results.push({name:c.name,referenceMs,cpu:cpu.calculation,gpu:gpu.calculation,gpuWarm:warm.calculation,cpuDiff:compare(ref.pixels,cpu.pixels),gpuDiff:compare(ref.pixels,gpu.pixels),warmDiff:compare(ref.pixels,warm.pixels)});
   }
   await req('cache',{enabled:true});const base=cases[0],cold=await req('plane',base),repeated=await req('plane',base);
   const neighborInput={...base,origin:base.origin.map((v,i)=>v+(i===2?1:0))},neighborRef=await req('reference',neighborInput),neighbor=await req('plane',neighborInput);
   await req('plane',cases[1]);const revisited=await req('plane',neighborInput);
   await req('cache',{enabled:false});const disabled=await req('plane',base);
   await req('cache',{enabled:true});await req('plane',base);
   const changed=new Int16Array(n*n);changed.fill(123);await req('slice',{index:70,pixels:changed,slope:1,intercept:0},[changed.buffer]);
   const changedRef=await req('reference',base),changedGpu=await req('plane',base);
   const restored=new Int16Array(n*n);for(let y=0;y<n;y++)for(let x=0;x<n;x++)restored[y*n+x]=((x*997+y*331+70*193)%60001)-30000;
   await req('slice',{index:70,pixels:restored,slope:.5+(70%3)*.25,intercept:-1024+70%4},[restored.buffer]);
   const cacheChecks={cold:cold.calculation,repeated:repeated.calculation,neighbor:neighbor.calculation,neighborDiff:compare(neighborRef.pixels,neighbor.pixels),revisited:revisited.calculation,disabled:disabled.calculation,changed:changedGpu.calculation,changedDiff:compare(changedRef.pixels,changedGpu.pixels)};
   await req('cache',{enabled:true});await req('plane',base);
   const tilted={...base,u:[.28,.02,.02]},tiltedRef=await req('reference',tilted),turning=await req('plane',tilted);
   await req('plane',tilted);const held=await req('plane',tilted);
   const rotationChecks={turning:turning.calculation,held:held.calculation,diff:compare(tiltedRef.pixels,turning.pixels),heldDiff:compare(tiltedRef.pixels,held.pixels)};
   await req('cache',{enabled:true});const recycling=[];
   for(let i=0;i<48;i++){
    const input={...base,viewportId:'mpr-axial',origin:[-5,-3,16+(i%16)*8]};
    const ref=await req('reference',input),actual=await req('plane',input);
    recycling.push({calculation:actual.calculation,diff:compare(ref.pixels,actual.pixels)});
   }
   await req('compute',{mode:'cpu'});const released=await req('stats',{});
   await req('compute',{mode:'gpu'});
   const thick=await req('plane',{width:4,height:4,origin:[2,2,80],u:[1,0,0],v:[0,1,0],normalStep:[0,0,1],slab:200});
   const still=await req('plane',cases[0]);
   const stats=await req('stats',{});
   await req('init',{geometry:{dimensions:[8,8,8],worldToIndex:matrix,indexToWorld:matrix},computeMode:'gpu'});
   const mixed=[],Types=[Int16Array,Uint16Array,Int8Array,Uint8Array];
   for(let z=0;z<8;z++){const pixels=new Types[z%4](64);const values=[-32768,65535,-128,255,-1,32768,127,0];pixels.fill(values[z]);await req('slice',{index:z,pixels,slope:.5+(z%3)*.25,intercept:-1024+z},[pixels.buffer]);}
   for(const z of [.5,1.5,2.5,3.5,4.5,5.5,6.5]){
    const input={width:128,height:128,origin:[0,0,z],u:[.03125,0,0],v:[0,.03125,0],slab:1};
    const ref=await req('reference',input),actual=await req('plane',input);mixed.push({z,mode:actual.calculation.mode,diff:compare(ref.pixels,actual.pixels)});
   }
   w.terminate();
   return {results,mixed,cacheChecks,rotationChecks,recycling,released,thick:thick.calculation,afterThick:still.calculation,stats};
  });
  console.log(JSON.stringify(report,null,2));
  fs.mkdirSync(path.resolve(__dirname,'../../tmp/web-cpu-hybrid-test'),{recursive:true});fs.writeFileSync(path.resolve(__dirname,'../../tmp/web-cpu-hybrid-test/kernel-comparison.json'),JSON.stringify(report,null,2));
  for(const r of report.results){assert.equal(r.cpuDiff.mask,0,r.name+' CPU mask');assert(r.cpuDiff.max<.005,r.name+' CPU values '+r.cpuDiff.max);assert.equal(r.gpu.mode,'gpu',r.name+': '+r.gpu.reason);assert.equal(r.gpuDiff.mask,0,r.name+' GPU mask');assert(r.gpuDiff.max<.5,r.name+' GPU values '+r.gpuDiff.max);}
  for(const r of report.results.filter(x=>x.name.startsWith('direct-')&&!x.name.startsWith('direct-slab-'))){assert.equal(r.cpu.cpuPath,'direct-orthogonal');assert(r.cpu.cpuTiming.activeMs>=0);}
  for(const r of report.results.filter(x=>x.name.startsWith('direct-slab-'))){assert.equal(r.cpu.cpuPath,'direct-orthogonal-slab');assert(r.cpu.cpuTiming.activeMs>=0);}
  assert.equal(report.results[0].cpu.cpuPath,'trilinear');
  assert.equal(report.released.gpu.textureBytes,0);assert.equal(report.released.gpu.cache.residentBytes,0);assert(report.stats.gpu.peakTextureBytes<64*1024**2+8192);assert.equal(report.thick.mode,'cpu');assert.equal(report.afterThick.mode,'gpu');
  for(const r of report.results){assert.equal(r.warmDiff.mask,0);assert(r.warmDiff.max<.5);assert.equal(r.gpuWarm.uploadedBytes,0,r.name+' warm upload');assert(r.gpuWarm.cache.hits>0);}
  const cc=report.cacheChecks;assert(cc.cold.uploadedBytes>0);assert.equal(cc.repeated.uploadedBytes,0);assert.equal(cc.neighbor.uploadedBytes,0);assert.equal(cc.revisited.uploadedBytes,0);assert(cc.disabled.uploadedBytes>0);assert.equal(cc.disabled.cache.enabled,false);assert(cc.changed.uploadedBytes>0);
  for(const d of [cc.neighborDiff,cc.changedDiff]){assert.equal(d.mask,0);assert(d.max<.5);}
  const rc=report.rotationChecks;assert.equal(rc.turning.cache.admission,'moving-angle');assert(rc.turning.cache.admissionSkips>0);assert.equal(rc.turning.stages.cacheAllocMs,0);assert.equal(rc.held.uploadedBytes,0);for(const d of [rc.diff,rc.heldDiff]){assert.equal(d.mask,0);assert(d.max<.5);}
  for(const r of report.results){assert(r.gpuWarm.stages.totalMs>0);assert(Object.values(r.gpuWarm.stages).every(v=>Number.isFinite(v)&&v>=0));}
  assert.equal(report.stats.gpu.inputFormat,'R16UI');assert.equal(report.stats.gpu.inputBytesPerVoxel,2);assert(report.results[0].gpuWarm.tiles<50);
  for(const m of report.mixed){assert.equal(m.mode,'gpu');assert.equal(m.diff.mask,0);assert(m.diff.max<.005,'mixed signed/unsigned: '+m.diff.max);}
  for(const r of report.recycling){assert.equal(r.diff.mask,0);assert(r.diff.max<.5);assert(r.calculation.gpu.cache.residentBytes<=48*1024**2);}
  const recycling=report.recycling;assert(recycling.at(-1).calculation.gpu.cache.textureReuses>0,'Slots must actually be reused');
  assert.equal(recycling.at(-1).calculation.gpu.cache.textureAllocations,recycling[24].calculation.gpu.cache.textureAllocations,'No new source textures after slot warmup');
  report.pass=true;report.workerSHA256=require('node:crypto').createHash('sha256').update(fs.readFileSync(path.join(__dirname,'dist/cpu-worker.js'))).digest('hex');
  fs.writeFileSync(path.resolve(__dirname,'../../tmp/web-cpu-hybrid-test/kernel-comparison.json'),JSON.stringify(report,null,2));console.log('PASS');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
