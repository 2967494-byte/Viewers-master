const vertex=`#version 300 es
out vec2 uv;
void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);uv=p;gl_Position=vec4(p*2.0-1.0,0,1);}`;
const fragment=`#version 300 es
precision highp float;precision highp int;precision highp isampler3D;precision highp usampler3D;
in vec2 uv;out vec4 color;
uniform isampler3D atlas;uniform usampler3D pages;uniform sampler2D transforms;
uniform ivec3 dimensions;uniform int poolSide;uniform bool unsignedSource;uniform bool encode;
uniform vec3 spacing;uniform vec3 center;uniform vec3 rightAxis;uniform vec3 upAxis;
uniform vec2 halfSize;uniform vec2 windowRange;
bool missing=false;
float voxel(ivec3 p){
 if(any(lessThan(p,ivec3(0)))||any(greaterThanEqual(p,dimensions)))return -1024.0;
 ivec3 block=p/32;uint slot=texelFetch(pages,block,0).r;
 if(slot==0u){missing=true;return 0.0;}
 int index=int(slot)-1;ivec3 location=ivec3(index%poolSide,(index/poolSide)%poolSide,index/(poolSide*poolSide))*32+(p%32);
 float value=float(texelFetch(atlas,location,0).r);
 if(unsignedSource&&value<0.0)value+=65536.0;
 vec2 transform=texelFetch(transforms,ivec2(0,p.z),0).rg;
 return value*transform.x+transform.y;
}
void main(){
 vec3 p=(center+rightAxis*((uv.x*2.0-1.0)*halfSize.x)+upAxis*((uv.y*2.0-1.0)*halfSize.y))/spacing;
 if(any(lessThan(p,vec3(0)))||any(greaterThan(p,vec3(dimensions-1)))){color=vec4(0,0,0,1);return;}
 ivec3 lo=ivec3(floor(p)),hi=min(lo+1,dimensions-1);vec3 f=fract(p);
 float a=mix(voxel(lo),voxel(ivec3(hi.x,lo.y,lo.z)),f.x);
 float b=mix(voxel(ivec3(lo.x,hi.y,lo.z)),voxel(ivec3(hi.x,hi.y,lo.z)),f.x);
 float c=mix(voxel(ivec3(lo.x,lo.y,hi.z)),voxel(ivec3(hi.x,lo.y,hi.z)),f.x);
 float d=mix(voxel(ivec3(lo.x,hi.y,hi.z)),voxel(hi),f.x);
 float value=mix(mix(a,b,f.y),mix(c,d,f.y),f.z);
 if(missing){color=vec4(0.09,0.04,0.13,1);return;}
 if(encode){uint bits=floatBitsToUint(value);color=vec4(float(bits&255u),float((bits>>8)&255u),float((bits>>16)&255u),float(bits>>24))/255.0;return;}
 float gray=clamp((value-windowRange.x)/(windowRange.y-windowRange.x),0.0,1.0);color=vec4(vec3(gray),1);
}`;
// Reuse exactly the same voxel lookup/interpolation for UI-backed scalar rasters.
const sampleBody=fragment.slice(fragment.indexOf(' ivec3 lo='),fragment.indexOf(' if(missing){'));
const rasterFragment=fragment.slice(0,fragment.indexOf('void main(){'))+`
uniform sampler2D columns;uniform int slab;uniform int projection;uniform bool preserveOutside;
bool sampled=false;
float sampleValue(vec3 p){
 if(any(lessThan(p,vec3(-0.0001)))||any(greaterThan(p,vec3(dimensions-1)+0.0001)))return -1024.0;
 p=clamp(p,vec3(0),vec3(dimensions-1));
 sampled=true;
 ${sampleBody}
 return value;
}
void main(){
 ivec2 pixel=ivec2(gl_FragCoord.xy);
 vec3 origin=texelFetch(columns,ivec2(0,pixel.x),0).xyz;
 vec3 step=texelFetch(columns,ivec2(1,pixel.x),0).xyz;
 vec3 normal=texelFetch(columns,ivec2(2,pixel.x),0).xyz;
 float value=projection==1?-3.4e38:projection==2?3.4e38:0.0;
 for(int i=0;i<512;i++){
  if(i>=slab)break;
  float current=sampleValue((origin+step*float(pixel.y)+normal*(float(i)-float(slab-1)/2.0))/spacing);
  if(projection==1)value=max(value,current);else if(projection==2)value=min(value,current);else value+=current;
 }
 if(projection==0)value/=float(slab);
 // Distinguish absent source coverage from a block that is still loading.
 uint bits=missing?0x7fc00000u:(!sampled&&preserveOutside?0x7f800000u:floatBitsToUint(value));
 color=vec4(float(bits&255u),float((bits>>8)&255u),float((bits>>16)&255u),float(bits>>24))/255.0;
}`;
function program(gl,fragmentSource=fragment){
 const shaders=[[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragmentSource]].map(([type,source])=>{
  const shader=gl.createShader(type);gl.shaderSource(shader,source);gl.compileShader(shader);
  if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(shader));return shader;
 });
 const value=gl.createProgram();shaders.forEach(s=>gl.attachShader(value,s));gl.linkProgram(value);shaders.forEach(s=>gl.deleteShader(s));
 if(!gl.getProgramParameter(value,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(value));return value;
}
export class BrickRenderer{
 constructor(canvas,manifest,budgetMiB=256){
  this.canvas=canvas;this.m=manifest;this.cache=new Map();this.clock=0;this.uploads=0;this.evictions=0;this.draws=0;
  const gl=this.gl=canvas.getContext('webgl2',{alpha:true,premultipliedAlpha:false,antialias:false,depth:false,stencil:false,preserveDrawingBuffer:true});
  if(!gl)throw Error('Браузер не предоставил WebGL 2');
  gl.disable(gl.DITHER);
  this.side=Math.floor(Math.cbrt(budgetMiB*1024**2/(32**3*2)));this.capacity=this.side**3;
  const size=this.side*32;if(size>gl.getParameter(gl.MAX_3D_TEXTURE_SIZE))throw Error('Недостаточный размер текстуры');
  this.gpuBytes=size**3*2+manifest.grid.reduce((a,v)=>a*v,2)+manifest.dimensions[2]*8;
  this.p=program(gl);gl.useProgram(this.p);this.vao=gl.createVertexArray();gl.bindVertexArray(this.vao);
  this.locations=new Map();this.free=Array.from({length:this.capacity},(_,i)=>this.capacity-i-1);
  this.atlas=this.texture(gl.TEXTURE_3D,gl.R16I,[size,size,size],gl.RED_INTEGER,gl.SHORT,null,0);
  this.pages=this.texture(gl.TEXTURE_3D,gl.R16UI,manifest.grid,gl.RED_INTEGER,gl.UNSIGNED_SHORT,new Uint16Array(manifest.grid.reduce((a,v)=>a*v,1)),1);
  const transforms=new Float32Array(manifest.frames.length*2);manifest.frames.forEach((f,i)=>{transforms[i*2]=f.slope;transforms[i*2+1]=f.intercept;});
  this.transforms=this.texture(gl.TEXTURE_2D,gl.RG32F,[1,manifest.frames.length],gl.RG,gl.FLOAT,transforms,2);
  gl.uniform1i(this.loc('atlas'),0);gl.uniform1i(this.loc('pages'),1);gl.uniform1i(this.loc('transforms'),2);
  gl.uniform3iv(this.loc('dimensions'),manifest.dimensions);gl.uniform3fv(this.loc('spacing'),manifest.spacing);
  gl.uniform1i(this.loc('poolSide'),this.side);gl.uniform1i(this.loc('unsignedSource'),manifest.unsigned?1:0);
  const error=gl.getError();if(error)throw Error('Не удалось выделить кэш GPU: '+error);
 }
 loc(name){if(!this.locations.has(name))this.locations.set(name,this.gl.getUniformLocation(this.p,name));return this.locations.get(name);}
 texture(target,format,size,external,type,data,unit){
  const gl=this.gl,t=gl.createTexture();gl.activeTexture(gl.TEXTURE0+unit);gl.bindTexture(target,t);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT,1);gl.texParameteri(target,gl.TEXTURE_MIN_FILTER,gl.NEAREST);gl.texParameteri(target,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
  for(const p of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T,...(target===gl.TEXTURE_3D?[gl.TEXTURE_WRAP_R]:[])])gl.texParameteri(target,p,gl.CLAMP_TO_EDGE);
  if(target===gl.TEXTURE_3D){gl.texStorage3D(target,1,format,...size);if(data)gl.texSubImage3D(target,0,0,0,0,...size,external,type,data);}
  else gl.texImage2D(target,0,format,...size,0,external,type,data);
  return t;
 }
 page(coord,value){const gl=this.gl;gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_3D,this.pages);gl.texSubImage3D(gl.TEXTURE_3D,0,...coord,1,1,1,gl.RED_INTEGER,gl.UNSIGNED_SHORT,new Uint16Array([value]));}
 has(id){return this.cache.has(id);}
 touch(id){const item=this.cache.get(id);if(item)item.used=++this.clock;}
 upload(item,raw,pinned){
  if(this.cache.has(item.id)){this.touch(item.id);return;}
  let slot=this.free.pop();
  if(slot===undefined){
   let victim;
   for(const entry of this.cache.values())if(!pinned.has(entry.id)&&(!victim||entry.used<victim.used))victim=entry;
   if(!victim)throw Error('Видимые плоскости не помещаются в установленный кэш GPU');
   this.cache.delete(victim.id);this.page(victim.coord,0);slot=victim.slot;this.evictions++;
  }
  const gl=this.gl,xyz=[slot%this.side,Math.floor(slot/this.side)%this.side,Math.floor(slot/(this.side**2))].map(v=>v*32);
  gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_3D,this.atlas);
  gl.texSubImage3D(gl.TEXTURE_3D,0,...xyz,32,32,32,gl.RED_INTEGER,gl.SHORT,new Int16Array(raw));
  const error=gl.getError();if(error)throw Error('Ошибка загрузки блока в GPU: '+error);
  this.page(item.coord,slot+1);this.cache.set(item.id,{...item,slot,used:++this.clock});this.uploads++;
 }
 draw(state,encode=false){
  if(this.disposed)return;
  const gl=this.gl,ratio=Math.min(devicePixelRatio||1,1.5),w=Math.round(this.canvas.clientWidth*ratio),h=Math.round(this.canvas.clientHeight*ratio);
  if(this.canvas.width!==w||this.canvas.height!==h){this.canvas.width=w;this.canvas.height=h;}
  gl.useProgram(this.p);gl.uniform1i(this.loc('encode'),encode?1:0);
  gl.uniform3fv(this.loc('center'),state.center);gl.uniform2fv(this.loc('windowRange'),[state.wc-state.ww/2,state.wc+state.ww/2]);
  gl.clearColor(0,0,0,1);gl.clear(gl.COLOR_BUFFER_BIT);
  const width=Math.floor(w/3),extent=Math.max(...this.m.dimensions.map((n,i)=>(n-1)*this.m.spacing[i]))*1.05;
  state.planes.forEach((plane,i)=>{
   gl.viewport(i*width,0,width,h);
   const half=[extent/2*Math.max(1,width/h),extent/2*Math.max(1,h/width)];
   gl.uniform3fv(this.loc('rightAxis'),plane.r);gl.uniform3fv(this.loc('upAxis'),plane.u);gl.uniform2fv(this.loc('halfSize'),half);
   gl.drawArrays(gl.TRIANGLES,0,3);plane.halfSize=half;
  });
  this.draws++;this.state=state;
 }
 samplePixel(plane,x,y){
  this.draw(this.state,true);const gl=this.gl,bytes=new Uint8Array(4),width=Math.floor(this.canvas.width/3);
  gl.readPixels(plane*width+x,y,1,1,gl.RGBA,gl.UNSIGNED_BYTE,bytes);const value=new DataView(bytes.buffer).getFloat32(0,true);
  this.draw(this.state);return value;
 }
 raster(columns,height,slab=1,projection='mean',previewRange=null,preserveOutside=false){
  if(this.disposed)throw Error('Renderer closed');
  const gl=this.gl,width=columns.length;
  if(!this.rasterProgram){this.rasterProgram=program(gl,rasterFragment);this.framebuffer=gl.createFramebuffer();}
  gl.useProgram(this.rasterProgram);gl.bindVertexArray(this.vao);
  const loc=name=>gl.getUniformLocation(this.rasterProgram,name);
  [this.atlas,this.pages,this.transforms].forEach((t,i)=>{gl.activeTexture(gl.TEXTURE0+i);gl.bindTexture(i===2?gl.TEXTURE_2D:gl.TEXTURE_3D,t);});
  gl.uniform1i(loc('atlas'),0);gl.uniform1i(loc('pages'),1);gl.uniform1i(loc('transforms'),2);
  gl.uniform3iv(loc('dimensions'),this.m.dimensions);gl.uniform3fv(loc('spacing'),this.m.spacing);
  gl.uniform1i(loc('poolSide'),this.side);gl.uniform1i(loc('unsignedSource'),this.m.unsigned?1:0);
  gl.uniform1i(loc('slab'),slab);gl.uniform1i(loc('projection'),projection==='max'?1:projection==='min'?2:0);
  gl.uniform1i(loc('preserveOutside'),preserveOutside?1:0);
  const data=new Float32Array(width*12);columns.forEach((c,i)=>{data.set(c.origin,i*12);data.set(c.v,i*12+4);data.set(c.normalStep,i*12+8);});
  const columnTexture=this.texture(gl.TEXTURE_2D,gl.RGBA32F,[3,width],gl.RGBA,gl.FLOAT,data,3);
  gl.uniform1i(loc('columns'),3);
  const target=this.texture(gl.TEXTURE_2D,gl.RGBA8,[width,height],gl.RGBA,gl.UNSIGNED_BYTE,null,4);
  try{
   gl.bindFramebuffer(gl.FRAMEBUFFER,this.framebuffer);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,target,0);
   if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error('Incomplete scalar framebuffer');
   gl.viewport(0,0,width,height);gl.drawArrays(gl.TRIANGLES,0,3);
   const bytes=new Uint8Array(width*height*4);gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,bytes);
   const error=gl.getError();if(error)throw Error('Scalar rendering failed: '+error);
   const pixels=new Float32Array(bytes.buffer);let missingPixels=0;
   for(let i=0;i<pixels.length;i++)if(!Number.isFinite(pixels[i])){
    if(pixels[i]===Infinity){pixels[i]=NaN;continue;}
    if(!previewRange)throw Error('Отсутствуют блоки для полного среза');
    missingPixels++;
    const hatch=((Math.floor((i%width)/8)+Math.floor(Math.floor(i/width)/8))%2)?0.09:0.16;
    pixels[i]=previewRange.lower+(previewRange.upper-previewRange.lower)*hatch;
   }
   return {width,height,pixels,partial:!!previewRange,missingPixels};
  }finally{gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.deleteTexture(target);gl.deleteTexture(columnTexture);}
 }
 dispose(){
  if(this.disposed)return;this.disposed=true;const gl=this.gl;
  [this.atlas,this.pages,this.transforms].forEach(t=>gl.deleteTexture(t));gl.deleteVertexArray(this.vao);gl.deleteProgram(this.p);
  if(this.rasterProgram)gl.deleteProgram(this.rasterProgram);if(this.framebuffer)gl.deleteFramebuffer(this.framebuffer);this.cache.clear();this.gpuBytes=0;
 }
}
