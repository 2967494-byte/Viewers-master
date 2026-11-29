// Worker-only synthetic experiment. Never imports patient files or changes the stand.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
function workerMain(){
 const pause=()=>new Promise(r=>setTimeout(r,0));
 const stats=a=>{const s=a.slice().sort((x,y)=>x-y);return {medianMs:s[Math.floor(s.length/2)],p95Ms:s[Math.min(s.length-1,Math.floor(s.length*.95))],minMs:s[0],maxMs:s.at(-1)};};
 self.onmessage=async({data:{dims,edge,iterations,warmup}})=>{
  try{
   const [nx,ny,nz]=dims,rawBytes=nx*ny*nz*2;
   const frames=[],slopes=new Float64Array(nz),intercepts=new Float64Array(nz);
   const generated=performance.now();
   for(let z=0;z<nz;z++){
    const pixels=new Int16Array(nx*ny);slopes[z]=.5+(z%3)*.25;intercepts[z]=-1024+z%4;
    for(let y=0;y<ny;y++)for(let x=0;x<nx;x++)pixels[y*nx+x]=((x*37+y*211+z*991)%12001)-3000;
    frames.push(pixels);if(z%32===0)await pause();
   }
   const generationMs=performance.now()-generated;
   const output=new Float32Array(Math.max(nx*ny,nx*nz,ny*nz));
   const shape=axis=>axis===2?[nx,ny]:axis===1?[nx,nz]:[ny,nz];
   function slicesPlane(axis,position,out=output){
    if(axis===2){const src=frames[position],s=slopes[position],b=intercepts[position];for(let i=0;i<nx*ny;i++)out[i]=src[i]*s+b;}
    else if(axis===1)for(let z=0;z<nz;z++){const src=frames[z],base=position*nx,s=slopes[z],b=intercepts[z];for(let x=0;x<nx;x++)out[z*nx+x]=src[base+x]*s+b;}
    else for(let z=0;z<nz;z++){const src=frames[z],s=slopes[z],b=intercepts[z];for(let y=0;y<ny;y++)out[z*ny+y]=src[y*nx+position]*s+b;}
    return out;
   }
   const positions=axis=>Array.from({length:iterations},(_,i)=>Math.min(dims[axis]-2,Math.floor(dims[axis]*.45)+i%23));
   async function measure(render){
    const result={};let checksum=0;
    for(const axis of [2,1,0]){
     const times=[],pp=positions(axis);for(let i=0;i<pp.length+warmup;i++){
      const p=pp[Math.max(0,i-warmup)],t=performance.now();render(axis,p);const ms=performance.now()-t;
      checksum+=output[(i*7919)%(shape(axis).reduce((a,b)=>a*b,1))];if(i>=warmup)times.push(ms);
      if(i%8===0)await pause();
     }
     result[axis]=stats(times);
    }
    return {planes:result,checksum};
   }
   const reference=[];
   for(const axis of [0,1,2])for(const pos of [0,Math.min(dims[axis]-1,edge-1),Math.floor(dims[axis]/2),dims[axis]-1]){
    const [w,h]=shape(axis),pixels=new Float32Array(w*h);slicesPlane(axis,pos,pixels);reference.push({axis,pos,pixels});
   }
   const baseline=await measure(slicesPlane);
   self.postMessage({progress:'baseline',edge,baseline});
   const bx=Math.ceil(nx/edge),by=Math.ceil(ny/edge),bz=Math.ceil(nz/edge),blocks=new Array(bx*by*bz);
   let allocated=0,released=0,peakOwned=rawBytes;
   const convertStarted=performance.now();
   // At most one Z-band has both source and destination ownership. Old slice
   // references are dropped as each is scattered; no second complete volume.
   for(let z=0;z<nz;z++){
    const zi=Math.floor(z/edge),lz=z%edge,sz=Math.min(edge,nz-zi*edge),src=frames[z];
    for(let yb=0;yb<by;yb++)for(let xb=0;xb<bx;xb++){
     const id=(zi*by+yb)*bx+xb,sx=Math.min(edge,nx-xb*edge),sy=Math.min(edge,ny-yb*edge);
     let b=blocks[id];if(!b){b=blocks[id]={sx,sy,pixels:new Int16Array(sx*sy*sz)};allocated+=b.pixels.byteLength;peakOwned=Math.max(peakOwned,rawBytes-released+allocated);}
     for(let y=0;y<sy;y++){const from=(yb*edge+y)*nx+xb*edge;b.pixels.set(src.subarray(from,from+sx),(lz*sy+y)*sx);}
    }
    frames[z]=null;released+=src.byteLength;if(z%16===0)await pause();
   }
   const conversionMs=performance.now()-convertStarted;
   if(allocated!==rawBytes||released!==rawBytes||frames.some(Boolean))throw Error('Ownership accounting failed');
   await pause();
   function blockedPlane(axis,position,out=output){
    if(axis===2){
     const zi=Math.floor(position/edge),lz=position%edge,s=slopes[position],b0=intercepts[position];
     for(let yb=0;yb<by;yb++)for(let xb=0;xb<bx;xb++){
      const b=blocks[(zi*by+yb)*bx+xb],src=b.pixels;
      for(let y=0;y<b.sy;y++){let at=(lz*b.sy+y)*b.sx;const dest=(yb*edge+y)*nx+xb*edge;for(let x=0;x<b.sx;x++)out[dest+x]=src[at+x]*s+b0;}
     }
    }else if(axis===1){
     const yi=Math.floor(position/edge),ly=position%edge;
     for(let zi=0;zi<bz;zi++)for(let xb=0;xb<bx;xb++){
      const b=blocks[(zi*by+yi)*bx+xb],src=b.pixels,sz=Math.min(edge,nz-zi*edge);
      for(let z=0;z<sz;z++){const zz=zi*edge+z,s=slopes[zz],b0=intercepts[zz],at=(z*b.sy+ly)*b.sx,dest=zz*nx+xb*edge;for(let x=0;x<b.sx;x++)out[dest+x]=src[at+x]*s+b0;}
     }
    }else{
     const xi=Math.floor(position/edge),lx=position%edge;
     for(let zi=0;zi<bz;zi++)for(let yb=0;yb<by;yb++){
      const b=blocks[(zi*by+yb)*bx+xi],src=b.pixels,sz=Math.min(edge,nz-zi*edge);
      for(let z=0;z<sz;z++){const zz=zi*edge+z,s=slopes[zz],b0=intercepts[zz],dest=zz*ny+yb*edge;let at=z*b.sy*b.sx+lx;for(let y=0;y<b.sy;y++,at+=b.sx)out[dest+y]=src[at]*s+b0;}
     }
    }
    return out;
   }
   let compared=0,maxDifference=0;
   for(const r of reference){blockedPlane(r.axis,r.pos);for(let i=0;i<r.pixels.length;i++){const d=Math.abs(output[i]-r.pixels[i]);maxDifference=Math.max(maxDifference,d);compared++;}}
   if(maxDifference!==0)throw Error('Pixel mismatch '+maxDifference);
   // Independent random-coordinate check catches partial edge brick addressing.
   let randomChecks=0;
   for(let i=0;i<10000;i++){
    const x=(i*7919)%nx,y=(i*1543)%ny,z=(i*331)%nz;
    const xi=Math.floor(x/edge),yi=Math.floor(y/edge),zi=Math.floor(z/edge),b=blocks[(zi*by+yi)*bx+xi];
    if(b.pixels[((z%edge)*b.sy+y%edge)*b.sx+x%edge]!==((x*37+y*211+z*991)%12001)-3000)throw Error('Random brick mismatch');randomChecks++;
   }
   const blocked=await measure(blockedPlane);
   self.postMessage({done:true,result:{dims,edge,generationMs,conversionMs,rawBytes,blockBytes:allocated,sourceBytesRetained:rawBytes-released,peakOwnedVoxelBytes:peakOwned,brickCount:blocks.length,referenceBytes:reference.reduce((n,r)=>n+r.pixels.byteLength,0),outputBytes:output.byteLength,compared,maxDifference,randomChecks,baseline,blocked}});
  }catch(e){self.postMessage({error:e.stack});}
 };
}
function rootOutput(){return process.env.BLOCK_REPORT||path.resolve(__dirname,'../../tmp/cpu-block-layout-20261122.json');}
(async()=>{
 const dims=(process.env.BLOCK_DIMS||'900,900,750').split(',').map(Number),edges=(process.env.BLOCK_EDGES||'8,16,32,64').split(',').map(Number),iterations=Number(process.env.BLOCK_ITERATIONS||48),warmup=Number(process.env.BLOCK_WARMUP||16);
 const browser=await chromium.launch({headless:true});
 const report={date:'2026-11-22',dims,iterations,warmup,results:[],notes:['Current PC, not the weak laptop. Synthetic raw Int16 data; no codec, network, GPU, annotations or display queue.','Same original resolution, per-Z rescale, output scratch reused by both kernels. Axis-specific loops in both layouts.','One worker per layout size, terminated before the next. Baseline is measured before conversion. No CPU throttling.','peakOwnedVoxelBytes counts reachable voxel arrays, not OS RSS/heap high water: GC may temporarily retain released buffers.','Reference outputs and one output scratch are extra planes, not a second full volume.','Orthogonal exact single-layer planes only. Does not establish oblique/trilinear or full-viewer performance.']};
 try{
  for(const edge of edges){
   const page=await browser.newPage();await page.goto('about:blank');
   const result=await page.evaluate(({code,dims,edge,iterations,warmup})=>new Promise((resolve,reject)=>{
    const url=URL.createObjectURL(new Blob([code],{type:'text/javascript'})),w=new Worker(url);URL.revokeObjectURL(url);
    w.onmessage=({data})=>{if(data.error){w.terminate();reject(Error(data.error));}if(data.done){w.terminate();resolve(data.result);}};w.onerror=e=>reject(Error(e.message));w.postMessage({dims,edge,iterations,warmup});
   }),{code:`(${workerMain.toString()})()`,dims,edge,iterations,warmup});
   assert.equal(result.maxDifference,0);assert.equal(result.sourceBytesRetained,0);assert.equal(result.blockBytes,result.rawBytes);
   report.results.push(result);console.log(JSON.stringify(result));await page.close();
  }
  report.pass=true;fs.mkdirSync(path.resolve(__dirname,'../../tmp'),{recursive:true});const file=path.resolve(rootOutput());fs.writeFileSync(file,JSON.stringify(report,null,2));console.log('PASS '+file);
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
