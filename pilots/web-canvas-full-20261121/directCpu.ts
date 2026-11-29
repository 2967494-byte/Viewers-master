import { indexPlane, yieldNow } from './indexSampling';
import type { BrickVolume } from './brickVolume';

const isFloatPx = (px: any) => px instanceof Float32Array || px instanceof Float64Array;

/** Exact single-layer, unit-lattice orthogonal path. Everything else uses the
 * existing trilinear sampler. Never changes output dimensions or source data. */
export async function renderDirectPlane(geometry:any,frames:any[],p:any,isCancelled:()=>boolean=()=>false,brickVolume:BrickVolume|null=null){
  if((p.slab||1)!==1)return null;
  const q=indexPlane(geometry,p),dims=geometry.dimensions;
  const axis=(v:number[])=>{
    const a=v.findIndex(x=>Math.abs(x)>.5);
    if(a<0||Math.abs(Math.abs(v[a])-1)>1e-6||v.some((x,i)=>i!==a&&Math.abs(x)>1e-6))return -1;
    return a;
  };
  const ua=axis(q.u),va=axis(q.v);if(ua<0||va<0||ua===va)return null;
  const na=3-ua-va,us=Math.sign(q.u[ua]),vs=Math.sign(q.v[va]);
  // The physical matrix inverse may be Float32. Prove every corner remains
  // inside the existing sampler's snap tolerance, rather than snapping a tilt.
  const origin=q.origin.map(Math.round);
  for(const x of [0,p.width-1])for(const y of [0,p.height-1])for(const a of [ua,va]){
    const actual=q.origin[a]+x*q.u[a]+y*q.v[a];
    const expected=origin[a]+(a===ua?x*us:y*vs);
    if(Math.abs(actual-expected)>=1e-4-1e-8)return null;
  }
  // Fractional slice position retains exact linear interpolation; only the
  // two in-plane coordinates must be on the integer lattice.
  if(q.u[na]!==0||q.v[na]!==0)return null;
  let normal=q.origin[na];
  const width=p.width,height=p.height;
  const pixels=new Float32Array(width*height);
  if(normal< -1e-4||normal>dims[na]-1+1e-4){pixels.fill(NaN);return {width,height,pixels,cpuPath:'direct-orthogonal',cpuTiming:{activeMs:0,yieldMs:0}};}
  if(Math.abs(normal-Math.round(normal))<1e-4)normal=Math.round(normal);
  normal=Math.max(0,Math.min(dims[na]-1,normal));origin[na]=Math.floor(normal);
  const [nx,ny,nz]=dims,fraction=normal-origin[na],oneMinus=1-fraction,interpolate=fraction>=1e-10,nextOffset=na===0?1:nx;
  const stride=[1,nx,0],du=stride[ua]*us;
  const maxZ=nz-1,at=[origin[0],origin[1],origin[2]];
  const naInBounds=at[na]>=0&&at[na]<dims[na];
  if(brickVolume&&naInBounds){
    return renderDirectBrick(brickVolume,nx,ny,nz,width,height,origin,at,ua,va,na,us,vs,fraction,oneMinus,interpolate,pixels,isCancelled);
  }
  let deadline=performance.now()+5,activeMs=0,yieldMs=0,segment=performance.now();
  for(let y=0;y<height;y++){
    const output=y*width;
    const atVa=origin[va]+y*vs;
    if(naInBounds&&atVa>=0&&atVa<dims[va]){
      at[va]=atVa;
      let from=0,to=width;
      if(us>0){from=Math.max(0,-at[ua]);to=Math.min(to,dims[ua]-at[ua]);}
      else{from=Math.max(0,at[ua]-dims[ua]+1);to=Math.min(to,at[ua]+1);}
      if(from<to){
        if(from>0)pixels.fill(NaN,output,output+from);
        if(to<width)pixels.fill(NaN,output+to,output+width);
        let source=at[1]*nx+at[0]+from*du;
        if(ua!==2){
          const f=frames[at[2]];
          if(!f){
            pixels.fill(NaN,output+from,output+to);
          }else if(!interpolate){
            const px=f.pixels,slope=f.slope,intercept=f.intercept;
            if(!isFloatPx(px)&&Number.isFinite(slope)&&Number.isFinite(intercept)){
              if(du===1){
                for(let x=from;x<to;x++,source++)pixels[output+x]=px[source]*slope+intercept;
              }else{
                for(let x=from;x<to;x++,source+=du)pixels[output+x]=px[source]*slope+intercept;
              }
            }else{
              for(let x=from;x<to;x++,source+=du){const v=px[source]*slope+intercept;pixels[output+x]=Number.isFinite(v)?v:NaN;}
            }
          }else if(na===2){
            const next=frames[at[2]<maxZ?at[2]+1:maxZ];
            if(!next){
              pixels.fill(NaN,output+from,output+to);
            }else{
              const px=f.pixels,px2=next.pixels,s0=f.slope*oneMinus,s1=next.slope*fraction,bias=f.intercept*oneMinus+next.intercept*fraction;
              if(!isFloatPx(px)&&!isFloatPx(px2)&&Number.isFinite(s0)&&Number.isFinite(s1)&&Number.isFinite(bias)){
                if(du===1){
                  for(let x=from;x<to;x++,source++)pixels[output+x]=px[source]*s0+px2[source]*s1+bias;
                }else{
                  for(let x=from;x<to;x++,source+=du)pixels[output+x]=px[source]*s0+px2[source]*s1+bias;
                }
              }else{
                for(let x=from;x<to;x++,source+=du){const v=(px[source]*f.slope+f.intercept)*oneMinus+(px2[source]*next.slope+next.intercept)*fraction;pixels[output+x]=Number.isFinite(v)?v:NaN;}
              }
            }
          }else{
            const px=f.pixels,w0=oneMinus*f.slope,w1=fraction*f.slope,intercept=f.intercept;
            if(!isFloatPx(px)&&Number.isFinite(w0)&&Number.isFinite(w1)&&Number.isFinite(intercept)){
              if(du===1){
                for(let x=from;x<to;x++,source++)pixels[output+x]=px[source]*w0+px[source+nextOffset]*w1+intercept;
              }else{
                for(let x=from;x<to;x++,source+=du)pixels[output+x]=px[source]*w0+px[source+nextOffset]*w1+intercept;
              }
            }else{
              for(let x=from;x<to;x++,source+=du){const v=(px[source]*oneMinus+px[source+nextOffset]*fraction)*f.slope+intercept;pixels[output+x]=Number.isFinite(v)?v:NaN;}
            }
          }
        }else{
          let z=at[2]+from*us;
          if(!interpolate){
            for(let x=from;x<to;x++,z+=us){
              const f=frames[z];
              if(!f){pixels[output+x]=NaN;continue;}
              const px=f.pixels,v=px[source]*f.slope+f.intercept;
              pixels[output+x]=!isFloatPx(px)&&Number.isFinite(v)?v:Number.isFinite(v)?v:NaN;
            }
          }else{
            for(let x=from;x<to;x++,z+=us){
              const f=frames[z];
              if(!f){pixels[output+x]=NaN;continue;}
              const px=f.pixels,v=(px[source]*oneMinus+px[source+nextOffset]*fraction)*f.slope+f.intercept;
              pixels[output+x]=Number.isFinite(v)?v:NaN;
            }
          }
        }
      }else{
        pixels.fill(NaN,output,output+width);
      }
    }else{
      pixels.fill(NaN,output,output+width);
    }
    if(performance.now()>deadline){
      const t=performance.now();activeMs+=t-segment;await yieldNow();
      if(isCancelled())throw new DOMException('Cancelled','AbortError');
      segment=performance.now();yieldMs+=segment-t;deadline=segment+5;
    }
  }
  activeMs+=performance.now()-segment;
  return {width,height,pixels,cpuPath:'direct-orthogonal',cpuTiming:{activeMs,yieldMs}};
}

async function renderDirectBrick(
  bv:BrickVolume,nx:number,ny:number,nz:number,width:number,height:number,
  origin:number[],at:number[],ua:number,va:number,na:number,us:number,vs:number,
  fraction:number,oneMinus:number,interpolate:boolean,pixels:Float32Array,isCancelled:()=>boolean
){
  const dims=[nx,ny,nz],bxN=bv.bxN,slabs=bv.slabs,loaded=bv.loaded,slopes=bv.slopes,intercepts=bv.intercepts;
  const maxUa=dims[ua],maxVa=dims[va];
  const from=us>0?Math.max(0,-at[ua]):Math.max(0,at[ua]-maxUa+1);
  const to=us>0?Math.min(width,maxUa-at[ua]):Math.min(width,at[ua]+1);
  const hasSpan=from<to;
  let deadline=performance.now()+5,activeMs=0,yieldMs=0,segment=performance.now();

  if(na===2){
    const z0=at[2],z1=interpolate?Math.min(z0+1,nz-1):z0;
    if(!loaded[z0]||(interpolate&&!loaded[z1])){
      pixels.fill(NaN);
      return {width,height,pixels,cpuPath:'direct-orthogonal',cpuTiming:{activeMs:performance.now()-segment,yieldMs:0}};
    }
    const slab0=slabs[z0>>4]!,lzOff0=(z0&15)<<7,s0=slopes[z0],b0=intercepts[z0];
    const slab1=slabs[z1>>4]!,lzOff1=(z1&15)<<7,ws0=s0*oneMinus,ws1=slopes[z1]*fraction,bias=b0*oneMinus+intercepts[z1]*fraction;
    const validScale=interpolate?(Number.isFinite(ws0)&&Number.isFinite(ws1)&&Number.isFinite(bias)):(Number.isFinite(s0)&&Number.isFinite(b0));
    if(!validScale){
      pixels.fill(NaN);
      return {width,height,pixels,cpuPath:'direct-orthogonal',cpuTiming:{activeMs:performance.now()-segment,yieldMs:0}};
    }
    for(let rowStart=0;rowStart<height;rowStart+=16){
      const rowEnd=Math.min(height,rowStart+16);
      fillAxialRows(slab0,slab1,bxN,width,rowStart,rowEnd,origin[va],vs,maxVa,ua,at[ua],us,from,to,hasSpan,lzOff0,lzOff1,s0,b0,ws0,ws1,bias,interpolate,pixels);
      if(performance.now()>deadline){
        const t=performance.now();activeMs+=t-segment;await yieldNow();
        if(isCancelled())throw new DOMException('Cancelled','AbortError');
        segment=performance.now();yieldMs+=segment-t;deadline=segment+5;
      }
    }
    activeMs+=performance.now()-segment;
    return {width,height,pixels,cpuPath:'direct-orthogonal',cpuTiming:{activeMs,yieldMs}};
  }

  if(ua!==2){
    const n0=at[na],n1=interpolate?Math.min(n0+1,dims[na]-1):n0;
    const validRows=new Int32Array(16),rSlopes=new Float64Array(16),rIntercepts=new Float64Array(16),rW0=new Float64Array(16),rW1=new Float64Array(16);
    for(let rowStart=0;rowStart<height;){
      const gz0=origin[2]+rowStart*vs;
      if(gz0<0||gz0>=nz){
        const oob=gz0<0?(vs>0?Math.min(height-rowStart,-gz0):height-rowStart):(vs<0?Math.min(height-rowStart,gz0-nz+1):height-rowStart);
        pixels.fill(NaN,rowStart*width,(rowStart+oob)*width);
        rowStart+=oob;
        continue;
      }
      const slab=slabs[gz0>>4],lz0=gz0&15,zRows=Math.min(height-rowStart,vs>0?16-lz0:lz0+1);
      if(!slab||!hasSpan){
        pixels.fill(NaN,rowStart*width,(rowStart+zRows)*width);
        rowStart+=zRows;
        continue;
      }
      let validCount=0;
      for(let r=0;r<zRows;r++){
        const gz=gz0+r*vs,out=rowStart*width+r*width;
        if(!loaded[gz]){pixels.fill(NaN,out,out+width);continue;}
        const s=slopes[gz],b=intercepts[gz],w0=oneMinus*s,w1=fraction*s;
        const ok=interpolate?(Number.isFinite(w0)&&Number.isFinite(w1)&&Number.isFinite(b)):(Number.isFinite(s)&&Number.isFinite(b));
        if(!ok){pixels.fill(NaN,out,out+width);continue;}
        if(from>0)pixels.fill(NaN,out,out+from);
        if(to<width)pixels.fill(NaN,out+to,out+width);
        validRows[validCount]=r;rSlopes[validCount]=s;rIntercepts[validCount]=b;rW0[validCount]=w0;rW1[validCount]=w1;validCount++;
      }
      if(validCount>0){
        if(ua===1){
          fillSagittalBand(slab,bxN,width,rowStart,gz0,vs,n0,n1,at[1],us,from,to,validRows,validCount,rSlopes,rIntercepts,rW0,rW1,interpolate,pixels);
        }else{
          fillCoronalBand(slab,bxN,width,rowStart,gz0,vs,n0,n1,at[0],us,from,to,validRows,validCount,rSlopes,rIntercepts,rW0,rW1,interpolate,pixels);
        }
      }
      rowStart+=zRows;
      if(performance.now()>deadline){
        const t=performance.now();activeMs+=t-segment;await yieldNow();
        if(isCancelled())throw new DOMException('Cancelled','AbortError');
        segment=performance.now();yieldMs+=segment-t;deadline=segment+5;
      }
    }
    activeMs+=performance.now()-segment;
    return {width,height,pixels,cpuPath:'direct-orthogonal',cpuTiming:{activeMs,yieldMs}};
  }

  for(let y=0;y<height;y++){
    const output=y*width,atVa=origin[va]+y*vs;
    if(hasSpan&&atVa>=0&&atVa<maxVa){
      if(from>0)pixels.fill(NaN,output,output+from);
      if(to<width)pixels.fill(NaN,output+to,output+width);
      fillZLineRow(slabs,loaded,slopes,intercepts,bxN,nx,ny,na,va,atVa,at,us,from,to,fraction,oneMinus,interpolate,output,pixels);
    }else pixels.fill(NaN,output,output+width);
    if(performance.now()>deadline){
      const t=performance.now();activeMs+=t-segment;await yieldNow();
      if(isCancelled())throw new DOMException('Cancelled','AbortError');
      segment=performance.now();yieldMs+=segment-t;deadline=segment+5;
    }
  }
  activeMs+=performance.now()-segment;
  return {width,height,pixels,cpuPath:'direct-orthogonal',cpuTiming:{activeMs,yieldMs}};
}

function fillAxialRows(
  slab0:Int16Array|Uint16Array,slab1:Int16Array|Uint16Array,bxN:number,width:number,
  rowStart:number,rowEnd:number,originVa:number,vs:number,maxVa:number,
  ua:number,atUa:number,us:number,from:number,to:number,hasSpan:boolean,
  lzOff0:number,lzOff1:number,s0:number,b0:number,ws0:number,ws1:number,bias:number,
  interpolate:boolean,pixels:Float32Array
){
  const pStep=us>0?8:-8;
  for(let y=rowStart;y<rowEnd;y++){
    const output=y*width,atVa=originVa+y*vs;
    if(!hasSpan||atVa<0||atVa>=maxVa){pixels.fill(NaN,output,output+width);continue;}
    if(from>0)pixels.fill(NaN,output,output+from);
    if(to<width)pixels.fill(NaN,output+to,output+width);
    let dst=output+from,x=from;
    if(ua===0){
      const byRow=(atVa>>4)*bxN,lyOff0=lzOff0|((atVa&15)<<3),lyOff1=lzOff1|((atVa&15)<<3);
      let gx=atUa+from*us;
      if(us>0){
        while(x<to){
          const bx=gx>>3,lx=gx&7,rem=Math.min(to-x,8-lx),bIdx=(byRow+bx)<<11,p0=bIdx|lyOff0|lx;
          if(!interpolate){for(let k=0;k<rem;k++)pixels[dst++]=slab0[p0+k]*s0+b0;}
          else{const p1=bIdx|lyOff1|lx;for(let k=0;k<rem;k++)pixels[dst++]=slab0[p0+k]*ws0+slab1[p1+k]*ws1+bias;}
          x+=rem;gx+=rem;
        }
      }else{
        while(x<to){
          const bx=gx>>3,lx=gx&7,rem=Math.min(to-x,lx+1),bIdx=(byRow+bx)<<11,p0=bIdx|lyOff0|lx;
          if(!interpolate){for(let k=0;k<rem;k++)pixels[dst++]=slab0[p0-k]*s0+b0;}
          else{const p1=bIdx|lyOff1|lx;for(let k=0;k<rem;k++)pixels[dst++]=slab0[p0-k]*ws0+slab1[p1-k]*ws1+bias;}
          x+=rem;gx-=rem;
        }
      }
    }else{
      const bx=atVa>>3,lx=atVa&7;
      let gy=atUa+from*us;
      while(x<to){
        const by=gy>>4,ly=gy&15,rem=Math.min(to-x,us>0?16-ly:ly+1),bIdx=(by*bxN+bx)<<11;
        let p0=bIdx|lzOff0|(ly<<3)|lx;
        if(!interpolate){for(let k=0;k<rem;k++,p0+=pStep)pixels[dst++]=slab0[p0]*s0+b0;}
        else{let p1=bIdx|lzOff1|(ly<<3)|lx;for(let k=0;k<rem;k++,p0+=pStep,p1+=pStep)pixels[dst++]=slab0[p0]*ws0+slab1[p1]*ws1+bias;}
        x+=rem;gy+=us>0?rem:-rem;
      }
    }
  }
}

function fillSagittalBand(
  slab:Int16Array|Uint16Array,bxN:number,width:number,rowStart:number,gz0:number,vs:number,
  n0:number,n1:number,atUa:number,us:number,from:number,to:number,
  validRows:Int32Array,validCount:number,
  rSlopes:Float64Array,rIntercepts:Float64Array,rW0:Float64Array,rW1:Float64Array,
  interpolate:boolean,pixels:Float32Array
){
  const bx0=n0>>3,lx0=n0&7,bx1=n1>>3,lx1=n1&7,sameBx=bx0===bx1,dLx=lx1-lx0,pStep=us>0?8:-8;
  let x=from,gy=atUa+from*us;
  while(x<to){
    const by=gy>>4,ly=gy&15,rem=Math.min(to-x,us>0?16-ly:ly+1),lyOff=ly<<3;
    const brickBase0=((by*bxN+bx0)<<11)|lyOff|lx0;
    if(!interpolate){
      for(let vi=0;vi<validCount;vi++){
        const r=validRows[vi],s=rSlopes[vi],b=rIntercepts[vi];
        let p=brickBase0|(((gz0+r*vs)&15)<<7),dst=(rowStart+r)*width+x;
        for(let k=0;k<rem;k++,p+=pStep)pixels[dst++]=slab[p]*s+b;
      }
    }else if(sameBx){
      for(let vi=0;vi<validCount;vi++){
        const r=validRows[vi],w0=rW0[vi],w1=rW1[vi],b=rIntercepts[vi];
        let p=brickBase0|(((gz0+r*vs)&15)<<7),dst=(rowStart+r)*width+x;
        for(let k=0;k<rem;k++,p+=pStep)pixels[dst++]=slab[p]*w0+slab[p+dLx]*w1+b;
      }
    }else{
      const brickBase1=((by*bxN+bx1)<<11)|lyOff|lx1;
      for(let vi=0;vi<validCount;vi++){
        const r=validRows[vi],w0=rW0[vi],w1=rW1[vi],b=rIntercepts[vi],lzOff=((gz0+r*vs)&15)<<7;
        let p0=brickBase0|lzOff,p1=brickBase1|lzOff,dst=(rowStart+r)*width+x;
        for(let k=0;k<rem;k++,p0+=pStep,p1+=pStep)pixels[dst++]=slab[p0]*w0+slab[p1]*w1+b;
      }
    }
    x+=rem;gy+=us>0?rem:-rem;
  }
}

function fillCoronalBand(
  slab:Int16Array|Uint16Array,bxN:number,width:number,rowStart:number,gz0:number,vs:number,
  n0:number,n1:number,atUa:number,us:number,from:number,to:number,
  validRows:Int32Array,validCount:number,
  rSlopes:Float64Array,rIntercepts:Float64Array,rW0:Float64Array,rW1:Float64Array,
  interpolate:boolean,pixels:Float32Array
){
  const by0=n0>>4,ly0=n0&15,by1=n1>>4,ly1=n1&15,sameBy=by0===by1,dLy=(ly1-ly0)<<3;
  const byRow0=by0*bxN,byRow1=by1*bxN,yOff0=ly0<<3,yOff1=ly1<<3;
  let x=from,gx=atUa+from*us;
  if(us>0){
    while(x<to){
      const bx=gx>>3,lx=gx&7,rem=Math.min(to-x,8-lx),brickBase0=((byRow0+bx)<<11)|yOff0|lx;
      if(!interpolate){
        for(let vi=0;vi<validCount;vi++){
          const r=validRows[vi],s=rSlopes[vi],b=rIntercepts[vi],p0=brickBase0|(((gz0+r*vs)&15)<<7);
          let dst=(rowStart+r)*width+x;
          for(let k=0;k<rem;k++)pixels[dst++]=slab[p0+k]*s+b;
        }
      }else if(sameBy){
        for(let vi=0;vi<validCount;vi++){
          const r=validRows[vi],w0=rW0[vi],w1=rW1[vi],b=rIntercepts[vi],p0=brickBase0|(((gz0+r*vs)&15)<<7);
          let dst=(rowStart+r)*width+x;
          for(let k=0;k<rem;k++)pixels[dst++]=slab[p0+k]*w0+slab[p0+dLy+k]*w1+b;
        }
      }else{
        const brickBase1=((byRow1+bx)<<11)|yOff1|lx;
        for(let vi=0;vi<validCount;vi++){
          const r=validRows[vi],w0=rW0[vi],w1=rW1[vi],b=rIntercepts[vi],lzOff=((gz0+r*vs)&15)<<7,p0=brickBase0|lzOff,p1=brickBase1|lzOff;
          let dst=(rowStart+r)*width+x;
          for(let k=0;k<rem;k++)pixels[dst++]=slab[p0+k]*w0+slab[p1+k]*w1+b;
        }
      }
      x+=rem;gx+=rem;
    }
  }else{
    while(x<to){
      const bx=gx>>3,lx=gx&7,rem=Math.min(to-x,lx+1),brickBase0=((byRow0+bx)<<11)|yOff0|lx;
      if(!interpolate){
        for(let vi=0;vi<validCount;vi++){
          const r=validRows[vi],s=rSlopes[vi],b=rIntercepts[vi],p0=brickBase0|(((gz0+r*vs)&15)<<7);
          let dst=(rowStart+r)*width+x;
          for(let k=0;k<rem;k++)pixels[dst++]=slab[p0-k]*s+b;
        }
      }else if(sameBy){
        for(let vi=0;vi<validCount;vi++){
          const r=validRows[vi],w0=rW0[vi],w1=rW1[vi],b=rIntercepts[vi],p0=brickBase0|(((gz0+r*vs)&15)<<7);
          let dst=(rowStart+r)*width+x;
          for(let k=0;k<rem;k++)pixels[dst++]=slab[p0-k]*w0+slab[p0+dLy-k]*w1+b;
        }
      }else{
        const brickBase1=((byRow1+bx)<<11)|yOff1|lx;
        for(let vi=0;vi<validCount;vi++){
          const r=validRows[vi],w0=rW0[vi],w1=rW1[vi],b=rIntercepts[vi],lzOff=((gz0+r*vs)&15)<<7,p0=brickBase0|lzOff,p1=brickBase1|lzOff;
          let dst=(rowStart+r)*width+x;
          for(let k=0;k<rem;k++)pixels[dst++]=slab[p0-k]*w0+slab[p1-k]*w1+b;
        }
      }
      x+=rem;gx-=rem;
    }
  }
}

function fillZLineRow(
  slabs:Array<Int16Array|Uint16Array|null>,loaded:Uint8Array,slopes:Float64Array,intercepts:Float64Array,
  bxN:number,nx:number,ny:number,na:number,va:number,atVa:number,at:number[],us:number,from:number,to:number,
  fraction:number,oneMinus:number,interpolate:boolean,output:number,pixels:Float32Array
){
  const x0=va===0?atVa:at[0],y0=va===1?atVa:at[1];
  const x1=na===0?Math.min(x0+1,nx-1):x0,y1=na===1?Math.min(y0+1,ny-1):y0;
  const base0=(((y0>>4)*bxN+(x0>>3))<<11)|((y0&15)<<3)|(x0&7);
  const base1=(((y1>>4)*bxN+(x1>>3))<<11)|((y1&15)<<3)|(x1&7);
  const step=us>0?128:-128;
  let dst=output+from,x=from,gz=at[2]+from*us;
  while(x<to){
    const bz=gz>>4,lz=gz&15,rem=Math.min(to-x,us>0?16-lz:lz+1),slab=slabs[bz];
    if(!slab){pixels.fill(NaN,dst,dst+rem);dst+=rem;x+=rem;gz+=us>0?rem:-rem;continue;}
    let lzOff=lz<<7,z=gz;
    if(!interpolate){
      for(let k=0;k<rem;k++,z+=us,lzOff+=step){
        if(!loaded[z]){pixels[dst++]=NaN;continue;}
        const v=slab[base0|lzOff]*slopes[z]+intercepts[z];
        pixels[dst++]=Number.isFinite(v)?v:NaN;
      }
    }else{
      for(let k=0;k<rem;k++,z+=us,lzOff+=step){
        if(!loaded[z]){pixels[dst++]=NaN;continue;}
        const v=(slab[base0|lzOff]*oneMinus+slab[base1|lzOff]*fraction)*slopes[z]+intercepts[z];
        pixels[dst++]=Number.isFinite(v)?v:NaN;
      }
    }
    x+=rem;gz=z;
  }
}
