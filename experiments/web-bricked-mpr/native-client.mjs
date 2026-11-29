import {BrickRenderer} from './renderer.mjs';
import {dot,cross} from './geometry.mjs';
const unit=v=>{const n=Math.hypot(...v);if(n<1e-10)throw Error('Invalid raster axis');return v.map(x=>x/n);};
const add=(a,b,scale=1)=>a.map((v,i)=>v+b[i]*scale);
// A bounded number of face-adjacent blocks, interleaved across the visible plane.
export function neighborBricks(manifest,wanted,limit=Math.ceil(wanted.length*.15)){
 const known=new Set(wanted.map(b=>b.id)),result=[],directions=[[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]];
 if(limit<=0)return result;
 for(const b of wanted)for(const d of directions){
  const coord=b.coord.map((v,i)=>v+d[i]);if(coord.some((v,i)=>v<0||v>=manifest.grid[i]))continue;
  const id=coord[0]+manifest.grid[0]*(coord[1]+manifest.grid[1]*coord[2]);
  if(!known.has(id)){known.add(id);result.push({id,coord});if(result.length>=limit)return result;}
 }return result;
}
export function rasterBricks(m,input,columns){
 const result=[],slab=input.slab||1,halfSlab=(slab-1)/2;
 let planes,center;
 if(!input.columns){
  const u=columns.length>1?columns[1].origin.map((v,i)=>v-columns[0].origin[i]):input.localU;
  const v=columns[0].v,n=unit(cross(u,v)),r=unit(u),up=unit(v),normal=columns[0].normalStep;
  center=add(add(columns[0].origin,u,(columns.length-1)/2),v,(input.height-1)/2);
  const axes=[[1,0,0],[0,1,0],[0,0,1],r,up,n];
  planes=axes.map(axis=>({axis,radius:Math.abs(dot(axis,u))*(columns.length-1)/2+Math.abs(dot(axis,v))*(input.height-1)/2+Math.abs(dot(axis,normal))*halfSlab}));
 }
 for(let z=0;z<m.grid[2];z++)for(let y=0;y<m.grid[1];y++)for(let x=0;x<m.grid[0];x++){
  const coord=[x,y,z],lo=coord.map((v,i)=>Math.max(0,v*32-1)*m.spacing[i]),hi=coord.map((v,i)=>Math.min(m.dimensions[i]-1,(v+1)*32)*m.spacing[i]);
  const middle=lo.map((v,i)=>(v+hi[i])/2),half=lo.map((v,i)=>(hi[i]-v)/2);
  let visible;
  if(planes)visible=planes.every(({axis,radius})=>Math.abs(dot(axis,middle.map((v,i)=>v-center[i])))<=radius+dot(axis.map(Math.abs),half)+.0001);
  else visible=columns.some(c=>{
   let start=0,end=input.height-1;
   for(let i=0;i<3;i++){
    const margin=Math.abs(c.normalStep[i])*halfSlab+.0001,min=lo[i]-margin,max=hi[i]+margin;
    if(Math.abs(c.v[i])<1e-12){if(c.origin[i]<min||c.origin[i]>max)return false;}
    else{const a=(min-c.origin[i])/c.v[i],b=(max-c.origin[i])/c.v[i];start=Math.max(start,Math.min(a,b));end=Math.min(end,Math.max(a,b));if(start>end)return false;}
   }return true;
  });
  if(visible)result.push({id:x+m.grid[0]*(y+m.grid[1]*z),coord});
 }return result;
}
export function archCorridorBricks(m,input,columns,limit=1024){
 // Use the panorama's physical slab and height. Prefer blocks closest to the
 // arch's central height, distributed along the whole curve, within 64 MiB.
 const points=columns.filter((_,i)=>i%Math.max(1,Math.floor(columns.length/128))===0)
  .map(c=>add(c.origin,c.v,(input.height-1)/2));
 return rasterBricks(m,input,columns).map(b=>{
  const p=b.coord.map((v,i)=>Math.min(m.dimensions[i]-1,v*32+15.5)*m.spacing[i]);
  return {...b,distance:Math.min(...points.map(q=>p.reduce((s,v,i)=>s+(v-q[i])**2,0)))};
 }).sort((a,b)=>a.distance-b.distance||a.id-b.id).slice(0,Math.max(0,limit));
}
export async function createWebBrickedBackend(source){
 const response=await fetch(new URL('./manifest.json',import.meta.url));if(!response.ok)throw Error('Нет блоков для веб-движка');
 const manifest=await response.json();if(manifest.sourceIdentity!==source.sourceIdentity||manifest.sourceSha256!==source.sha256)throw Error('Блоки не соответствуют выбранному снимку');
 const canvas=document.createElement('canvas'),renderer=new BrickRenderer(canvas,manifest,256),worker=new Worker(new URL('./worker.mjs',import.meta.url),{type:'module'});
 const pending=new Map(),visiblePlanes=new Map();let sequence=0,closed=false,serial=Promise.resolve(),generation=0,prefetchTimer,lastWanted,corridor=[];
 const metrics={requests:0,bytes:0,rasters:0,previews:0,aborted:0,peakPending:0,prefetched:0,prefetchErrors:0,prefetchTarget:0};
 worker.onmessage=({data})=>{const p=pending.get(data.token);if(!p)return;pending.delete(data.token);if(data.error)p.reject(Error(data.error));else{metrics.requests++;metrics.bytes+=data.bytes;p.resolve(data.raw);}};
 worker.onerror=event=>{for(const p of pending.values())p.reject(Error(event.message));pending.clear();};
 const localVector=v=>[0,1,2].map(axis=>dot(v,source.direction.slice(axis*3,axis*3+3)));
 const localPoint=p=>localVector(p.map((v,i)=>v-source.origin[i]));
 const request=id=>new Promise((resolve,reject)=>{const token=++sequence;pending.set(token,{resolve,reject});metrics.peakPending=Math.max(metrics.peakPending,pending.size);worker.postMessage({id,token});});
 function geometry(input,enforceCapacity=true){
  if(closed)throw new DOMException('Closed','AbortError');
  const width=input.columns?.length||input.width,height=input.height,slab=input.slab||1;
  if(!Number.isInteger(width)||width<1||width>4096||!Number.isInteger(height)||height<1||height>4096||!Number.isInteger(slab)||slab<1||slab>512||width*height*slab>64000000)throw Error('Некорректный размер расчёта');
  const columns=input.columns?input.columns.map(c=>({origin:localPoint(c.origin),v:localVector(c.v),normalStep:localVector(c.normalStep)})):
   Array.from({length:width},(_,x)=>({origin:localPoint(add(input.origin,input.u,x)),v:localVector(input.v),normalStep:localVector(input.normalStep||[0,0,0])}));
  const wanted=rasterBricks(manifest,{...input,slab,localU:input.u&&localVector(input.u)},columns);
  if(enforceCapacity&&wanted.length>renderer.capacity)throw Error(`Расчёт требует ${wanted.length} блоков при кэше ${renderer.capacity}; уменьшите толщину слоя`);
  return {columns,height,slab,wanted};
 }
 const check=input=>{if(closed||input.signal?.aborted)throw new DOMException('Cancelled','AbortError');};
 async function calculate(input){
  check(input);const {columns,height,slab,wanted}=geometry(input),pinned=new Set(wanted.map(b=>b.id));
  // The corridor has soft priority: a visible plane can always reclaim space.
  for(const b of corridor)if(renderer.has(b.id)&&pinned.size<renderer.capacity)pinned.add(b.id);
  wanted.forEach(b=>renderer.touch(b.id));const queue=wanted.filter(b=>!renderer.has(b.id));let index=0;
  let lastPreview=performance.now();
  while(index<queue.length){
   check(input);const batch=queue.slice(index,index+8);index+=batch.length;
   // Drain the entire batch before returning on cancellation: obsolete work
   // must not make a following request exceed the global eight-block bound.
   const results=await Promise.allSettled(batch.map(item=>request(item.id)));check(input);
   for(let i=0;i<results.length;i++){const r=results[i];if(r.status==='rejected')throw r.reason;renderer.upload(batch[i],r.value,pinned);}
   if(input.onPartial&&index<queue.length&&performance.now()-lastPreview>=90){
    const frame=renderer.raster(columns,height,slab,input.projection,input.previewRange||{lower:-1000,upper:2000});metrics.previews++;
    await input.onPartial({...frame,progress:Math.round(index*100/queue.length)});check(input);lastPreview=performance.now();
   }
  }
  const result=renderer.raster(columns,height,slab,input.projection, null,!!input.columns);metrics.rasters++;
  if(!input.columns){
   // Retain the three most recently displayed MPR orientations during idle work.
   const key=input.viewportId||unit(cross(localVector(input.u),localVector(input.v))).map(v=>v.toFixed(2)).join(',');
   visiblePlanes.delete(key);visiblePlanes.set(key,wanted);while(visiblePlanes.size>3)visiblePlanes.delete(visiblePlanes.keys().next().value);
   lastWanted=wanted;
  }
  if(lastWanted)schedulePrefetch(lastWanted,generation);
  return result;
 }
 function schedulePrefetch(wanted,version){
  clearTimeout(prefetchTimer);
  prefetchTimer=setTimeout(()=>{
   if(closed||version!==generation)return;
   const task=serial.then(async()=>{
    const pinned=new Set([...visiblePlanes.values()].flatMap(items=>items.map(b=>b.id)));
    const room=Math.max(0,renderer.capacity-pinned.size);
    const candidates=corridor.length?corridor:neighborBricks(manifest,wanted);
    const selected=candidates.filter(b=>!pinned.has(b.id)).slice(0,room);
    metrics.prefetchTarget=selected.length;
    const queue=selected.filter(b=>!renderer.has(b.id));
    for(const b of selected)if(renderer.has(b.id))pinned.add(b.id);
    for(let i=0;i<queue.length;i+=8){
     if(closed||version!==generation)return;
     const batch=queue.slice(i,i+8),results=await Promise.allSettled(batch.map(b=>request(b.id)));
     if(closed||version!==generation)return;
     for(let j=0;j<results.length;j++){
      if(results[j].status==='fulfilled'){renderer.upload(batch[j],results[j].value,pinned);pinned.add(batch[j].id);metrics.prefetched++;}
      else metrics.prefetchErrors++;
     }
    }
   }).catch(()=>{if(!closed)metrics.prefetchErrors++;});
   serial=task;
  },120);
 }
 const backend={
  setArchCorridor(input){
   if(closed)return;
   const {columns}=geometry(input,false);
   corridor=archCorridorBricks(manifest,input,columns,Math.min(1024,Math.floor(renderer.capacity/4)));
   generation++;clearTimeout(prefetchTimer);
   if(lastWanted)schedulePrefetch(lastWanted,generation);
  },
  preview(input){check(input);const {columns,height,slab}=geometry(input);metrics.previews++;return renderer.raster(columns,height,slab,input.projection,input.previewRange||{lower:-1000,upper:2000});},
  calculate(input){generation++;clearTimeout(prefetchTimer);const task=serial.then(()=>calculate(input)).catch(error=>{if(error.name==='AbortError')metrics.aborted++;throw error;});serial=task.catch(()=>{});return task;},
  close(){closed=true;generation++;clearTimeout(prefetchTimer);visiblePlanes.clear();corridor=[];worker.terminate();for(const p of pending.values())p.reject(new DOMException('Closed','AbortError'));pending.clear();renderer.dispose();},
  stats:()=>({backend:'web-bricks',gpuBytes:renderer.gpuBytes,resident:renderer.cache.size,capacity:renderer.capacity,evictions:renderer.evictions,pending:pending.size,corridorTarget:corridor.length,corridorResident:corridor.filter(b=>renderer.has(b.id)).length,corridorBudgetBytes:1024*32**3*2,...metrics}),
 };
 window.__orbitalWebBricks=backend;return backend;
}
