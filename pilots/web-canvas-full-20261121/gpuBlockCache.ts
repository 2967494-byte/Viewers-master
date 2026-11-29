export type Box={origin:number[],size:number[]};
export const boxBytes=(b:Box)=>b.size.reduce((n,v)=>n*v,2)+b.size[2]*16;
function contains(outer:Box,inner:Box){for(let a=0;a<3;a++)if(inner.origin[a]<outer.origin[a]||inner.origin[a]+inner.size[a]>outer.origin[a]+outer.size[a])return false;return true;}
export function growBox(box:Box,dimensions:number[],edge=128):Box {
  for(let a=0;a<3;a++)if(box.size[a]<1||box.size[a]>edge||box.origin[a]<0||box.origin[a]+box.size[a]>dimensions[a])throw new RangeError('Некорректный блок GPU-кэша');
  const origin:number[]=[],size:number[]=[];
  for(let a=0;a<3;a++){
    const margin=box.size[a]<=16?2:1, end=box.origin[a]+box.size[a];
    let lo=Math.max(0,Math.floor((box.origin[a]-margin)/2)*2);
    let hi=Math.min(dimensions[a],Math.ceil((end+margin)/2)*2);
    if(hi-lo>edge){lo=Math.max(0,box.origin[a]-Math.floor((edge-box.size[a])/2));hi=Math.min(dimensions[a],lo+edge);}
    origin.push(lo);size.push(hi-lo);
  }
  return {origin,size};
}
/** Align small translations to the same source page when it fits the brick limit.
 * Large/oblique boxes keep the bounded halo rather than overfetching a full cube. */
export function pageBox(box:Box,dimensions:number[],edge=128):Box {
  const grown=growBox(box,dimensions,edge);
  for(let a=0;a<3;a++){
    if(box.size[a]>16)continue;
    const grid=4;
    const lo=Math.floor(grown.origin[a]/grid)*grid;
    const hi=Math.min(dimensions[a],Math.ceil((grown.origin[a]+grown.size[a])/grid)*grid);
    if(hi-lo<=edge){grown.origin[a]=lo;grown.size[a]=hi-lo;}
  }
  return grown;
}
export function slotSize(size:number[]){return size.map(v=>v<=16?Math.ceil(v/4)*4:2**Math.ceil(Math.log2(v)));}
/** GPU resources only. Pinned entries cannot be evicted until readback ends. */
export class GpuBlockCache<T> {
  entries:any[]=[];bytes=0;peakBytes=0;hits=0;misses=0;evictions=0;skips=0;invalidations=0;
  reuses=0;
  private clock=0;
  private partitions=new Map<string,number>();
  constructor(readonly limitBytes:number,private destroy:(resource:T)=>void){}
  find(box:Box,pinned:Set<any>){
    let best:any=null;
    for(const e of this.entries)if(contains(e.box,box))
      if(!best||e.bytes<best.bytes)best=e;
    if(best){this.hits++;best.used=++this.clock;pinned.add(best);}else this.misses++;
    return best;
  }
  pinNeeded(boxes:Box[],pinned:Set<any>){
    for(const e of this.entries)for(const box of boxes)if(contains(e.box,box)){pinned.add(e);break;}
  }
  takeReusable(size:number[],pinned:Set<any>,partition='default'){
    const quota=partition.startsWith('mpr-')?Math.floor(this.limitBytes/3):this.limitBytes;
    const bytes=boxBytes({origin:[0,0,0],size});
    // Keep useful history while there is room; recycle a victim only under pressure.
    if(this.entries.length<384&&this.bytes+bytes<=this.limitBytes&&(this.partitions.get(partition)||0)+bytes<=quota)return null;
    let best:any=null;
    for(const e of this.entries)if(e.partition===partition&&!pinned.has(e)&&e.resource.size?.every((v,a)=>v===size[a])&&(!best||e.used<best.used))best=e;
    if(!best)return null;
    this.entries.splice(this.entries.indexOf(best),1);this.bytes-=best.bytes;
    this.partitions.set(partition,(this.partitions.get(partition)||0)-best.bytes);
    this.evictions++;this.reuses++;return best.resource;
  }
  reserve(bytes:number,pinned:Set<any>,partition='default'){
    const quota=partition.startsWith('mpr-')?Math.floor(this.limitBytes/3):this.limitBytes;
    if(bytes>quota){this.skips++;return false;}
    while(this.entries.length>=384||this.bytes+bytes>this.limitBytes||(this.partitions.get(partition)||0)+bytes>quota){
      const ownQuota=(this.partitions.get(partition)||0)+bytes>quota;
      let oldest:any=null;for(const e of this.entries)if(!pinned.has(e)&&(!ownQuota||e.partition===partition)&&(!oldest||e.used<oldest.used))oldest=e;
      if(!oldest){this.skips++;return false;}
      this.entries.splice(this.entries.indexOf(oldest),1);this.bytes-=oldest.bytes;this.partitions.set(oldest.partition,(this.partitions.get(oldest.partition)||0)-oldest.bytes);this.evictions++;this.destroy(oldest.resource);
    }
    return true;
  }
  insert(box:Box,bytes:number,resource:T,pinned:Set<any>,partition='default'){
    const e={box,bytes,resource,partition,used:++this.clock};this.entries.push(e);this.bytes+=bytes;this.partitions.set(partition,(this.partitions.get(partition)||0)+bytes);this.peakBytes=Math.max(this.peakBytes,this.bytes);pinned.add(e);return e;
  }
  clear(){for(const e of this.entries)this.destroy(e.resource);this.entries=[];this.partitions.clear();this.bytes=0;this.invalidations++;}
  stats(){return {limitBytes:this.limitBytes,maxEntries:384,residentBytes:this.bytes,partitions:Object.fromEntries(this.partitions),peakBytes:this.peakBytes,entries:this.entries.length,hits:this.hits,misses:this.misses,evictions:this.evictions,reuses:this.reuses,skips:this.skips,invalidations:this.invalidations};}
}
