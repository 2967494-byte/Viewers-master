const {app,BrowserWindow}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {startServer}=require('./server.cjs'),{openScalarVolume}=require('../../shared/volume/nodeCache.cjs');
const repo=path.resolve(__dirname,'../..'),out=path.join(repo,'tmp/web-bricked-integration');fs.mkdirSync(out,{recursive:true});app.setPath('userData',path.join(out,'raster-test-profile'));
app.whenReady().then(async()=>{
 let server,window,volume;
 try{
  const source=path.join(repo,'tmp/shared-volume-large'),pointer=JSON.parse(fs.readFileSync(path.join(source,'current.json')));volume=await openScalarVolume(source,pointer.sourceIdentity);const m=volume.manifest;
  server=await startServer(path.join(repo,'tmp/web-bricked-mpr-data/synthetic-large'));window=new BrowserWindow({show:true,width:1000,height:800,webPreferences:{contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}});
  window.webContents.on('console-message',event=>{if(event.level==='error')console.error(event.message);});
  await window.loadURL(server.url);const run=code=>window.webContents.executeJavaScript(code);
  while(!await run('!!window.bricked?.metrics.readyMs'))await new Promise(r=>setTimeout(r,100));
  await run(`(async()=>{window.bricked.dispose();window.rasterBackend=await (await import('/native-client.mjs')).createWebBrickedBackend(${JSON.stringify(m)});})()`);
  const cases=[
   {width:65,height:61,origin:[6.3,12.75,25.45],u:[.2,0,0],v:[0,.2,0],normalStep:[0,0,.2],slab:3,projection:'mean'},
   {width:55,height:59,origin:[50,60,70],u:[.16,.12,0],v:[-.12,.16,0],normalStep:[0,0,.2],slab:5,projection:'max'},
   {columns:[{origin:[6.3,12.75,25.45],v:[0,0,.2],normalStep:[.2,0,0]},{origin:[90,70,60],v:[0,.2,0],normalStep:[.2,0,0]}],height:45,slab:3,projection:'min'},
  ];
  async function voxel(x,y,z){const b=Buffer.alloc(2);await volume.readInto(b,((z*m.dimensions[1]+y)*m.dimensions[0]+x)*2);return b.readUInt16LE()*m.frames[z].slope+m.frames[z].intercept;}
  async function sample(world){const p=world.map((v,i)=>v/m.spacing[i]),lo=p.map(Math.floor),f=p.map((v,i)=>v-lo[i]);let value=0;for(let z=0;z<2;z++)for(let y=0;y<2;y++)for(let x=0;x<2;x++)value+=await voxel(lo[0]+x,lo[1]+y,lo[2]+z)*(x?f[0]:1-f[0])*(y?f[1]:1-f[1])*(z?f[2]:1-f[2]);return value;}
  const results=[];
  for(const input of cases){
   const output=await run(`(async()=>{const r=await window.rasterBackend.calculate(${JSON.stringify(input)});return {width:r.width,height:r.height,samples:[0,Math.floor(r.width/2),r.width-1].flatMap(x=>[0,Math.floor(r.height/2),r.height-1].map(y=>({x,y,value:r.pixels[y*r.width+x]})))};})()`);let maxError=0;
   for(const s of output.samples){const column=input.columns?.[s.x]||{origin:input.origin.map((v,i)=>v+input.u[i]*s.x),v:input.v,normalStep:input.normalStep},values=[];
    for(let z=0;z<input.slab;z++)values.push(await sample(column.origin.map((v,i)=>v+column.v[i]*s.y+column.normalStep[i]*(z-(input.slab-1)/2))));
    const expected=input.projection==='max'?Math.max(...values):input.projection==='min'?Math.min(...values):values.reduce((a,b)=>a+b,0)/values.length;
    maxError=Math.max(maxError,Math.abs(s.value-expected));assert(Math.abs(s.value-expected)<.25,`${s.value} vs ${expected}`);
   }results.push({projection:input.projection,curved:!!input.columns,samples:output.samples.length,maxError});
  }
  // Outside source coverage is not a loading hole: panorama can safely trim it.
  const outside=await run(`(async()=>{const r=await window.rasterBackend.calculate({columns:[{origin:[-20,-20,-20],v:[0,.2,0],normalStep:[0,0,0]}],height:4,slab:1});return {empty:Array.from(r.pixels).every(Number.isNaN),missing:r.missingPixels};})()`);
  assert.equal(outside.empty,true);assert.equal(outside.missing,0);
  await run(`window.rasterBackend.calculate(${JSON.stringify(cases[0])})`);
  const idleDeadline=Date.now()+20000;let idle;
  do{await new Promise(r=>setTimeout(r,100));idle=await run('window.rasterBackend.stats()');}while((!idle.prefetched||idle.pending)&&Date.now()<idleDeadline);
  assert(idle.prefetched>0,'Idle neighbors should be prefetched');assert(idle.peakPending<=8);assert(idle.resident<=idle.capacity);assert.equal(idle.prefetchErrors,0);
  await run(`window.rasterBackend.setArchCorridor({columns:Array.from({length:40},(_,x)=>({origin:[100+x*.2,100,100],v:[0,0,-.2],normalStep:[0,.2,0]})),height:80,slab:21})`);
  const corridorDeadline=Date.now()+20000;let corridor;
  do{await new Promise(r=>setTimeout(r,100));corridor=await run('window.rasterBackend.stats()');}while((corridor.corridorResident!==corridor.corridorTarget||corridor.pending)&&Date.now()<corridorDeadline);
  assert(corridor.corridorTarget>0);assert(corridor.corridorTarget<=1024);assert.equal(corridor.corridorResident,corridor.corridorTarget);assert.equal(corridor.gpuBytes,idle.gpuBytes);assert(corridor.peakPending<=8);
  const before=await run('window.rasterBackend.stats()');await run('window.rasterBackend.close()');const after=await run('window.rasterBackend.stats()');assert.equal(after.gpuBytes,0);assert.equal(after.pending,0);
  fs.writeFileSync(path.join(out,'raster-test.json'),JSON.stringify({pass:true,results,outside,idle,corridor,before,after},null,2));
 }catch(error){fs.writeFileSync(path.join(out,'raster-test.json'),JSON.stringify({pass:false,error:String(error)},null,2));process.exitCode=1;}
 finally{window?.destroy();await server?.close();await volume?.close();app.exit(process.exitCode||0);}
});
