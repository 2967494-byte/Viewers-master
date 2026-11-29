import { indexPlane } from './indexSampling';
import { copyBrick } from './copyBrick';
import { GpuBlockCache, pageBox, slotSize, boxBytes } from './gpuBlockCache';

const EDGE=128, TILE=120, OUTPUT_LIMIT=8*1024**2;
const CACHE_LIMIT=48*1024**2;
const vertex=`#version 300 es
void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(p*2.0-1.0,0,1);}`;
const fragment=`#version 300 es
precision highp float;
precision highp int;
precision highp usampler3D;
precision highp sampler2D;
uniform usampler3D voxels;
uniform sampler2D scaling;
uniform vec3 origin,u,v,normalStep;
uniform ivec3 dimensions,blockOrigin,blockSize;
uniform ivec2 tileOffset;
uniform int slab,projection,width,hasInput;
out vec4 result;
float emptyValue(){return uintBitsToFloat(0x7fc00000u);}
float raw(ivec3 local){
  if(any(lessThan(local,ivec3(0)))||any(greaterThanEqual(local,blockSize)))return emptyValue();
  vec3 scale=texelFetch(scaling,ivec2(local.z,0),0).rgb;
  float value=float(texelFetch(voxels,local,0).r);
  if(scale.z>0.5&&value>=32768.0)value-=65536.0;
  return value*scale.x+scale.y;
}
float layer(ivec3 a,ivec3 b,vec3 f){
  float lo=raw(a);
  if(f.x>1e-10)lo=lo*(1.0-f.x)+raw(ivec3(b.x,a.y,a.z))*f.x;
  if(f.y>1e-10){float hi=raw(ivec3(a.x,b.y,a.z));if(f.x>1e-10)hi=hi*(1.0-f.x)+raw(ivec3(b.x,b.y,a.z))*f.x;lo=lo*(1.0-f.y)+hi*f.y;}
  return lo;
}
float sampleAt(vec3 p,out bool valid){
  vec3 minimum=-vec3(blockOrigin),maximum=vec3(dimensions-1-blockOrigin);
  valid=hasInput!=0&&!any(lessThan(p,minimum-0.0001))&&!any(greaterThan(p,maximum+0.0001));
  if(!valid)return 0.0;
  vec3 rounded=floor(p+0.5);
  p=mix(p,rounded,lessThan(abs(p-rounded),vec3(0.0001)));
  p=clamp(p,minimum,maximum);
  ivec3 a=ivec3(floor(p)),b=min(a+1,dimensions-1-blockOrigin);vec3 f=p-vec3(a);
  float lo=layer(a,b,f);
  if(f.z<1e-10)return lo;
  return lo*(1.0-f.z)+layer(ivec3(a.xy,b.z),b,f)*f.z;
}
float pixelAt(int x,int y){
  if(x>=width)return emptyValue();
  vec3 p=origin+float(x-tileOffset.x)*u+float(y-tileOffset.y)*v;
  float sum=0.0,hi=-3.402823466e38,lo=3.402823466e38;int count=0;
  for(int s=0;s<slab;s++){
    bool valid;
    float value=sampleAt(p+(float(s)-float(slab-1)*0.5)*normalStep,valid);
    if(valid){sum+=value;count++;hi=max(hi,value);lo=min(lo,value);}
  }
  if(count==0)return emptyValue();
  return projection==1?hi:projection==2?lo:sum/float(count);
}
void main(){int x=int(gl_FragCoord.x)*4,y=int(gl_FragCoord.y);result=vec4(pixelAt(x,y),pixelAt(x+1,y),pixelAt(x+2,y),pixelAt(x+3,y));}`;

/** Two reusable 4 MiB integer bricks, not a texture of the complete study.
 * Every output frame is complete before publication; there is no network paging.
 */
export class BoundedGpu {
  private canvas:OffscreenCanvas;
  private gl:WebGL2RenderingContext;
  private program:WebGLProgram;
  private textures:WebGLTexture[]=[];
  private scales:WebGLTexture[]=[];
  private output:WebGLTexture;
  private framebuffer:WebGLFramebuffer;
  private vao:WebGLVertexArrayObject;
  private locations=new Map<string,WebGLUniformLocation>();
  private cache=new GpuBlockCache<any>(CACHE_LIMIT,r=>{this.gl?.deleteTexture(r.texture);this.gl?.deleteTexture(r.scale);});
  private cacheEnabled=true;private cacheFailure='';
  private textureAllocations=0;private textureReuses=0;
  private orientations=new Map<string,any>();
  private staging=new Uint16Array(EDGE**3);
  private scaleStaging=new Float32Array(EDGE*4);
  private outWidth=0;private outHeight=0;private lost=false;
  private tail:Promise<any>=Promise.resolve();
  readonly renderer:string;
  frames=0;tiles=0;bytesUploaded=0;peakTextureBytes=0;
  constructor(allowSoftware=false,cacheEnabled=true){
    this.cacheEnabled=cacheEnabled;
    if(typeof OffscreenCanvas==='undefined')throw Error('OffscreenCanvas недоступен');
    this.canvas=new OffscreenCanvas(1,1);
    const gl=this.canvas.getContext('webgl2',{antialias:false,alpha:false,depth:false,stencil:false,preserveDrawingBuffer:false}) as WebGL2RenderingContext;
    if(!gl)throw Error('WebGL 2 в worker недоступен');this.gl=gl;
    try{
      if(!gl.getExtension('EXT_color_buffer_float'))throw Error('Нет поддержки точного float-расчёта на GPU');
      const info=gl.getExtension('WEBGL_debug_renderer_info');this.renderer=String(gl.getParameter(info?info.UNMASKED_RENDERER_WEBGL:gl.RENDERER));
      if(!allowSoftware&&/SwiftShader|llvmpipe|Software Rasterizer|Microsoft Basic Render/i.test(this.renderer))throw Error('Программная видеокарта: выбран прямой CPU-расчёт');
      this.canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();this.lost=true;});
      const shaders=[this.compile(gl.VERTEX_SHADER,vertex),this.compile(gl.FRAGMENT_SHADER,fragment)];
      this.program=gl.createProgram();shaders.forEach(s=>gl.attachShader(this.program,s));gl.linkProgram(this.program);shaders.forEach(s=>gl.deleteShader(s));
      if(!gl.getProgramParameter(this.program,gl.LINK_STATUS))throw Error('Ошибка программы GPU: '+gl.getProgramInfoLog(this.program));
      this.vao=gl.createVertexArray();gl.bindVertexArray(this.vao);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT,1);gl.pixelStorei(gl.PACK_ALIGNMENT,1);
      for(let i=0;i<2;i++){
        const texture=gl.createTexture();this.textures.push(texture);gl.bindTexture(gl.TEXTURE_3D,texture);
        gl.texParameteri(gl.TEXTURE_3D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);gl.texParameteri(gl.TEXTURE_3D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_3D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_3D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_3D,gl.TEXTURE_WRAP_R,gl.CLAMP_TO_EDGE);
        gl.texStorage3D(gl.TEXTURE_3D,1,gl.R16UI,EDGE,EDGE,EDGE);
        const scale=gl.createTexture();this.scales.push(scale);gl.bindTexture(gl.TEXTURE_2D,scale);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
        gl.texStorage2D(gl.TEXTURE_2D,1,gl.RGBA32F,EDGE,1);
      }
      this.output=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,this.output);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
      this.framebuffer=gl.createFramebuffer();
      if(gl.getError()!==gl.NO_ERROR)throw Error('Не удалось выделить ограниченный GPU-буфер');
    }catch(error){this.dispose();throw error;}
  }
  private compile(type:number,source:string){const gl=this.gl,s=gl.createShader(type);gl.shaderSource(s,source);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS)){const log=gl.getShaderInfoLog(s);gl.deleteShader(s);throw Error(log);}return s;}
  private location(name:string){if(!this.locations.has(name))this.locations.set(name,this.gl.getUniformLocation(this.program,name));return this.locations.get(name);}
  stats(){return {renderer:this.renderer,inputFormat:'R16UI',inputBytesPerVoxel:2,tileTarget:TILE,frames:this.frames,tiles:this.tiles,bytesUploaded:this.bytesUploaded,cache:{enabled:this.cacheEnabled,failure:this.cacheFailure,textureAllocations:this.textureAllocations,textureReuses:this.textureReuses,...this.cache.stats()},peakTextureBytes:this.peakTextureBytes,textureBytes:this.gl?2*EDGE**3*2+EDGE*4*4*2+this.outWidth*this.outHeight*16+this.cache.bytes:0,lost:this.lost};}
  clearCache(){this.cache.clear();}
  setCacheEnabled(enabled:boolean){this.cacheEnabled=enabled;this.cacheFailure='';this.cache.clear();this.orientations.clear();}
  private cacheResource(box:any){
    const gl=this.gl,texture=gl.createTexture(),scale=gl.createTexture();
    try{
      gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_3D,texture);
      gl.texParameteri(gl.TEXTURE_3D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);gl.texParameteri(gl.TEXTURE_3D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_3D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_3D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_3D,gl.TEXTURE_WRAP_R,gl.CLAMP_TO_EDGE);
      gl.texStorage3D(gl.TEXTURE_3D,1,gl.R16UI,...box.size);
      gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,scale);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
      gl.texStorage2D(gl.TEXTURE_2D,1,gl.RGBA32F,box.size[2],1);
      if(gl.getError()!==gl.NO_ERROR)throw Error('GPU-кэш недоступен: оставлен расчёт без кэша');
      this.textureAllocations++;return {texture,scale,size:[...box.size]};
    }catch(error){gl.deleteTexture(texture);gl.deleteTexture(scale);throw error;}
  }
  idle(){return this.tail.catch(()=>{});}
  dispose(){
    this.cache.clear();
    const gl=this.gl;if(!gl)return;
    this.textures.forEach(t=>gl.deleteTexture(t));this.scales.forEach(t=>gl.deleteTexture(t));
    if(this.output)gl.deleteTexture(this.output);if(this.framebuffer)gl.deleteFramebuffer(this.framebuffer);if(this.vao)gl.deleteVertexArray(this.vao);if(this.program)gl.deleteProgram(this.program);
    gl.getExtension('WEBGL_lose_context')?.loseContext();this.gl=null;this.staging=null;this.scaleStaging=null;
  }
  render(geometry:any,frames:any[],p:any,brickVolume?:any){
    const job=this.tail.then(()=>this.draw(geometry,frames,p,brickVolume));this.tail=job.catch(()=>{});return job;
  }
  private async draw(geometry:any,frames:any[],p:any,brickVolume?:any){
    const started=performance.now();
    const stages={planMs:0,setupMs:0,cacheLookupMs:0,cacheAllocMs:0,tileBindCheckMs:0,copyMs:0,uploadSubmitMs:0,drawSubmitMs:0,outputAllocMs:0,readbackWaitMs:0,errorCheckMs:0,trimAllocMs:0,unpackMs:0,unaccountedMs:0,totalMs:0};
    const gl=this.gl;if(!gl||this.lost||gl.isContextLost())throw Error('GPU-контекст потерян');
    const packedWidth=Math.ceil(p.width/4), outputBytes=packedWidth*p.height*16;
    if(outputBytes>OUTPUT_LIMIT)throw new RangeError('Кадр превышает ограниченный бюджет GPU');
    if(!brickVolume && frames.some(f=>f&&!(f.pixels instanceof Int16Array||f.pixels instanceof Uint16Array||f.pixels instanceof Int8Array||f.pixels instanceof Uint8Array)))throw new RangeError('Этот тип пикселей рассчитывается без округления на CPU');
    const q=indexPlane(geometry,p),dims=geometry.dimensions,slab=p.slab||1,half=(slab-1)/2;
    const partition=p.viewportId||'default',previous=this.orientations.get(partition);
    const admit=!previous||['u','v'].every(axis=>q[axis].every((v,a)=>Math.abs(v-previous[axis][a])<1e-7));
    this.orientations.set(partition,{u:q.u,v:q.v});
    const bounds=(x:number,y:number,w:number,h:number)=>{
      const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
      for(const xx of [x,x+w-1])for(const yy of [y,y+h-1])for(const s of [-half,half])for(let a=0;a<3;a++){
        const v=q.origin[a]+xx*q.u[a]+yy*q.v[a]+s*q.normal[a];lo[a]=Math.min(lo[a],v);hi[a]=Math.max(hi[a],v);
      }
      if(lo.some((v,a)=>v>dims[a]-1+1e-4)||hi.some(v=>v< -1e-4))return null;
      const origin=lo.map(v=>Math.max(0,Math.floor(v)-1));
      const size=hi.map((v,a)=>Math.min(dims[a]-1,Math.ceil(v)+1)-origin[a]+1);
      return {origin,size};
    };
    const tiles:any[]=[];
    const split=(x:number,y:number,w:number,h:number)=>{
      const b=bounds(x,y,w,h);
      // Larger output tiles help axis-aligned planes, but their 3D bounding
      // boxes can overfetch much more data on oblique planes. Split those.
      let excessiveOverfetch=false;
      if(b&&(w>64||h>64)){
        const alongX=w>=h&&w>4,cut=alongX?Math.max(4,Math.floor(w/8)*4):Math.floor(h/2);
        const first=alongX?bounds(x,y,cut,h):bounds(x,y,w,cut);
        const second=alongX?bounds(x+cut,y,w-cut,h):bounds(x,y+cut,w,h-cut);
        const volume=(box:any)=>box?box.size.reduce((n,v)=>n*v,1):0;
        excessiveOverfetch=volume(b)>1.15*(volume(first)+volume(second));
      }
      if(b&&(b.size.some(v=>v>EDGE)||excessiveOverfetch)){
        // X cuts align to packed groups. Very thick slabs use the exact CPU path.
        if(w>=h&&w>4){const a=Math.max(4,Math.floor(w/8)*4);split(x,y,a,h);split(x+a,y,w-a,h);}
        else if(h>1){const a=Math.floor(h/2);split(x,y,w,a);split(x,y+a,w,h-a);}
        else if(w>4){const a=Math.max(4,Math.floor(w/8)*4);split(x,y,a,h);split(x+a,y,w-a,h);}
        else throw new RangeError('Толстый слой превышает размер GPU-порции');
      }else tiles.push({x,y,w,h,b});
    };
    for(let y=0;y<p.height;y+=TILE)for(let x=0;x<p.width;x+=TILE)split(x,y,Math.min(TILE,p.width-x),Math.min(TILE,p.height-y));
    stages.planMs=performance.now()-started;const setupStarted=performance.now();
    gl.useProgram(this.program);gl.bindVertexArray(this.vao);gl.disable(gl.DEPTH_TEST);gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER,this.framebuffer);
    if(this.outWidth!==packedWidth||this.outHeight!==p.height){
      gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,this.output);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA32F,packedWidth,p.height,0,gl.RGBA,gl.FLOAT,null);
      gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,this.output,0);
      if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error('Точный GPU-кадр недоступен');
      this.outWidth=packedWidth;this.outHeight=p.height;
    }
    gl.viewport(0,0,packedWidth,p.height);gl.enable(gl.SCISSOR_TEST);
    for(const name of ['u','v'])gl.uniform3fv(this.location(name),q[name]);gl.uniform3fv(this.location('normalStep'),q.normal);
    gl.uniform3iv(this.location('dimensions'),dims);gl.uniform1i(this.location('slab'),slab);gl.uniform1i(this.location('width'),p.width);
    gl.uniform1i(this.location('projection'),p.projection==='max'?1:p.projection==='min'?2:0);
    gl.uniform1i(this.location('voxels'),0);gl.uniform1i(this.location('scaling'),1);
    stages.setupMs=performance.now()-setupStarted;
    let uploaded=0,index=0,narrowRows=0,wideRows=0,uploadCalls=0,sourceVoxels=0,admissionSkips=0;
    const pinned=new Set<any>(),cacheBefore=this.cache.stats();
    const pinStarted=performance.now();
    if(this.cacheEnabled)this.cache.pinNeeded(tiles.map(t=>t.b).filter(Boolean),pinned);
    stages.cacheLookupMs+=performance.now()-pinStarted;
    for(const tile of tiles){
      const lookupStarted=performance.now();
      const slot=index++%2,required=tile.b;
      let b=required,resource:any={texture:this.textures[slot],scale:this.scales[slot]},entry:any=null,newEntry=false;
      if(required&&this.cacheEnabled){
        entry=this.cache.find(required,pinned);
        if(entry){b=entry.box;resource=entry.resource;}
      }
      stages.cacheLookupMs+=performance.now()-lookupStarted;
      if(required&&this.cacheEnabled&&!entry&&!admit){admissionSkips++;this.cache.skips++;}
      if(required&&this.cacheEnabled&&!entry&&admit){
        const allocationStarted=performance.now();
        const expanded=pageBox(required,dims),allLoaded=Array.from({length:expanded.size[2]},(_,z)=>!!frames[expanded.origin[2]+z]).every(Boolean);
        const candidate=allLoaded?expanded:required,capacity=slotSize(candidate.size),bytes=boxBytes({origin:candidate.origin,size:capacity});
        for(let z=0;z<candidate.size[2];z++)if(!frames[candidate.origin[2]+z])throw new RangeError('Часть исходных срезов ещё не загружена');
        const recycled=this.cache.takeReusable(capacity,pinned,partition);
        if(this.cache.reserve(bytes,pinned,partition)){
          try{resource=recycled||this.cacheResource({size:capacity});if(recycled)this.textureReuses++;b=candidate;newEntry=true;}
          catch(error){this.cacheFailure=error.message;this.cacheEnabled=false;this.cache.clear();}
        }
        if(recycled&&!newEntry){gl.deleteTexture(recycled.texture);gl.deleteTexture(recycled.scale);}
        stages.cacheAllocMs+=performance.now()-allocationStarted;
      }
      const bindStarted=performance.now();
      if(this.lost||gl.isContextLost())throw Error('GPU-контекст потерян');
      gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_3D,resource.texture);gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,resource.scale);
      stages.tileBindCheckMs+=performance.now()-bindStarted;
      if(b&&(!entry||newEntry)){
        const copyStarted=performance.now();
        const [nx,ny,nz]=b.size;
        let at:number;
        try{at=copyBrick(frames,dims,b.origin,b.size,this.staging,this.scaleStaging,true,brickVolume);}
        catch(error){if(newEntry){gl.deleteTexture(resource.texture);gl.deleteTexture(resource.scale);}throw error;}
        sourceVoxels+=at;uploadCalls+=2;
        if(nx<=16)narrowRows+=ny*nz;else wideRows+=ny*nz;
        stages.copyMs+=performance.now()-copyStarted;const uploadStarted=performance.now();
        gl.activeTexture(gl.TEXTURE0);gl.texSubImage3D(gl.TEXTURE_3D,0,0,0,0,nx,ny,nz,gl.RED_INTEGER,gl.UNSIGNED_SHORT,this.staging.subarray(0,at));
        gl.activeTexture(gl.TEXTURE1);gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,nz,1,gl.RGBA,gl.FLOAT,this.scaleStaging.subarray(0,nz*4));
        uploaded+=at*2+nz*16;
        if(newEntry)entry=this.cache.insert(b,boxBytes({origin:b.origin,size:resource.size}),resource,pinned,partition);
        stages.uploadSubmitMs+=performance.now()-uploadStarted;
      }
      const drawStarted=performance.now();
      if(b){gl.uniform3iv(this.location('blockOrigin'),b.origin);gl.uniform3iv(this.location('blockSize'),b.size);}
      gl.uniform1i(this.location('hasInput'),b?1:0);
      gl.uniform2i(this.location('tileOffset'),tile.x,tile.y);
      gl.uniform3fv(this.location('origin'),q.origin.map((value,a)=>value+tile.x*q.u[a]+tile.y*q.v[a]-(b?b.origin[a]:0)));
      gl.scissor(tile.x/4,tile.y,Math.ceil(tile.w/4),tile.h);gl.drawArrays(gl.TRIANGLES,0,3);
      stages.drawSubmitMs+=performance.now()-drawStarted;
    }
    gl.disable(gl.SCISSOR_TEST);
    const allocationStarted=performance.now();
    const packed=new Float32Array(packedWidth*p.height*4);
    stages.outputAllocMs=performance.now()-allocationStarted;
    const readbackStarted=performance.now();
    gl.readPixels(0,0,packedWidth,p.height,gl.RGBA,gl.FLOAT,packed);
    stages.readbackWaitMs=performance.now()-readbackStarted;
    const errorStarted=performance.now();
    const glError=gl.getError(),contextLost=gl.isContextLost();
    stages.errorCheckMs=performance.now()-errorStarted;
    if(glError!==gl.NO_ERROR||contextLost)throw Error('Ошибка GPU-расчёта');
    let pixels=packed;
    if(packedWidth*4!==p.width){
      const trimStarted=performance.now();pixels=new Float32Array(p.width*p.height);stages.trimAllocMs=performance.now()-trimStarted;
      const unpackStarted=performance.now();for(let y=0;y<p.height;y++)pixels.set(packed.subarray(y*packedWidth*4,y*packedWidth*4+p.width),y*p.width);
      stages.unpackMs=performance.now()-unpackStarted;
    }
    stages.totalMs=performance.now()-started;
    stages.unaccountedMs=Math.max(0,stages.totalMs-Object.entries(stages).reduce((s,[key,value])=>s+(key==='totalMs'?0:value),0));
    this.frames++;this.tiles+=tiles.length;this.bytesUploaded+=uploaded;
    this.peakTextureBytes=Math.max(this.peakTextureBytes,this.stats().textureBytes);
    const cacheAfter=this.cache.stats();
    return {width:p.width,height:p.height,pixels,gpuTiles:tiles.length,uploadedBytes:uploaded,stages,cache:{enabled:this.cacheEnabled,admission:admit?'stable-plane':'moving-angle',admissionSkips,hits:cacheAfter.hits-cacheBefore.hits,misses:cacheAfter.misses-cacheBefore.misses,evictions:cacheAfter.evictions-cacheBefore.evictions,reuses:cacheAfter.reuses-cacheBefore.reuses,textureAllocations:this.textureAllocations,textureReuses:this.textureReuses,skips:cacheAfter.skips-cacheBefore.skips,residentBytes:cacheAfter.residentBytes,limitBytes:CACHE_LIMIT},packing:{inputFormat:'R16UI',inputBytesPerVoxel:2,sourceVoxels,uploadCalls,tileTarget:TILE,baseline64GridTiles:Math.ceil(p.width/64)*Math.ceil(p.height/64),narrowRows,wideRows,avoidedRowViews:narrowRows,outputAllocatedBytes:packed.byteLength+(pixels===packed?0:pixels.byteLength)}};
  }
}
