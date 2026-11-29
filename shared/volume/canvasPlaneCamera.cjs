'use strict';
// Canvas StackViewport exposes a 2D display camera (position=[0,0,0]) and
// ignores out-of-plane focal shifts/orientation. Prepared MPR needs a separate
// physical navigation camera; pixels are still drawn by the existing Canvas2D
// pipeline using the camera of the completed image during presentation.
const clone=c=>Object.fromEntries(Object.entries(c).map(([k,v])=>[k,Array.isArray(v)||ArrayBuffer.isView(v)?Array.from(v):v]));
const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
const unit=a=>{const n=Math.hypot(...a);if(!Number.isFinite(n)||n<1e-9)throw Error('Invalid Canvas MPR camera');return a.map(v=>v/n);};
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
function installCanvasPlaneCamera(viewport){
  if(!viewport.useCPURendering)return ()=>{};
  if(viewport.reapplySourceCamera)return ()=>{};
  const original={getCamera:viewport.getCamera,setCamera:viewport.setCamera,worldToCanvas:viewport.worldToCanvas,canvasToWorld:viewport.canvasToWorld};
  const initial=original.getCamera.call(viewport);
  if(!initial?.focalPoint||!initial.viewPlaneNormal)return ()=>{};
  let camera=clone(initial);
  camera.viewPlaneNormal=unit(camera.viewPlaneNormal);
  camera.position=camera.focalPoint.map((v,i)=>v+camera.viewPlaneNormal[i]*Math.max(100,2*camera.parallelScale));
  const getCamera=()=>clone(camera);
  const frame=()=>{
    const up=unit(camera.viewUp),right=unit(cross(up,camera.viewPlaneNormal));
    return {up,right,scale:viewport.element.clientHeight/(2*camera.parallelScale),x:viewport.element.clientWidth/2,y:viewport.element.clientHeight/2};
  };
  const worldToCanvas=point=>{
    const f=frame(),d=point.map((v,i)=>v-camera.focalPoint[i]);
    return [f.x+dot(d,f.right)*f.scale*(camera.flipHorizontal?-1:1),f.y-dot(d,f.up)*f.scale*(camera.flipVertical?-1:1)];
  };
  const canvasToWorld=(point,out=[0,0,0])=>{
    const f=frame(),x=(point[0]-f.x)/f.scale*(camera.flipHorizontal?-1:1),y=(point[1]-f.y)/f.scale*(camera.flipVertical?-1:1);
    for(let i=0;i<3;i++)out[i]=camera.focalPoint[i]+f.right[i]*x-f.up[i]*y;
    return out;
  };
  const reapply=()=>{
    // getCameraCPU derives the *display* pan from canvasToWorld. Give the 2D
    // setter its physical raster projection while it computes that delta;
    // public getCamera and camera events still expose the navigation target.
    const navigationProjection=viewport.canvasToWorld;
    viewport.canvasToWorld=original.canvasToWorld;
    try{
      original.setCamera.call(viewport,{focalPoint:camera.focalPoint,parallelScale:camera.parallelScale,flipHorizontal:camera.flipHorizontal,flipVertical:camera.flipVertical});
      camera.scale=original.getCamera.call(viewport).scale;
    }finally{viewport.canvasToWorld=navigationProjection;}
  };
  const setCamera=patch=>{
    const next={...clone(camera),...clone(patch)};
    if(patch.viewPlaneNormal)next.viewPlaneNormal=unit(next.viewPlaneNormal);
    else if(patch.position||patch.focalPoint)next.viewPlaneNormal=unit(next.position.map((v,i)=>v-next.focalPoint[i]));
    if(patch.viewPlaneNormal&&!patch.position){
      const distance=Math.hypot(...camera.position.map((v,i)=>v-camera.focalPoint[i]));
      next.position=next.focalPoint.map((v,i)=>v+next.viewPlaneNormal[i]*distance);
    }
    next.viewUp=unit(next.viewUp.map((v,i)=>v-dot(next.viewUp,next.viewPlaneNormal)*next.viewPlaneNormal[i]));
    if(patch.parallelScale!=null&&(!Number.isFinite(patch.parallelScale)||patch.parallelScale<=0))throw Error('Invalid Canvas MPR scale');
    if(patch.scale!=null&&patch.parallelScale==null)next.parallelScale=camera.parallelScale*camera.scale/patch.scale;
    camera=next;
    reapply();
  };
  viewport.getCamera=getCamera;viewport.setCamera=setCamera;
  viewport.worldToCanvas=worldToCanvas;viewport.canvasToWorld=canvasToWorld;
  viewport.reapplySourceCamera=reapply;
  return ()=>{
    for(const [key,value] of Object.entries(original))if(viewport[key]==={getCamera,setCamera,worldToCanvas,canvasToWorld}[key])viewport[key]=value;
    if(viewport.reapplySourceCamera===reapply)delete viewport.reapplySourceCamera;
  };
}
module.exports={installCanvasPlaneCamera};
