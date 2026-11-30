const {test}=require('node:test'),assert=require('node:assert/strict');
const {installCanvasPlaneCamera}=require('../shared/volume/canvasPlaneCamera.cjs');
const near=(a,b)=>a.forEach((v,i)=>assert(Math.abs(v-b[i])<1e-8,`${a} != ${b}`));
function fixture(){
 const v={useCPURendering:true,element:{clientWidth:800,clientHeight:600},calls:[],getCamera(){return {focalPoint:[20,30,40],position:[0,0,0],viewPlaneNormal:[0,0,-1],viewUp:[0,-1,0],parallelScale:60,scale:1,flipHorizontal:false,flipVertical:false};},setCamera(p){this.calls.push(p);},worldToCanvas(){},canvasToWorld(){}};
 return v;
}
test('retains physical out-of-plane navigation although the 2D setter ignores it',()=>{
 const v=fixture();installCanvasPlaneCamera(v);const first=v.getCamera();
 v.setCamera({position:first.position.map((x,i)=>x+(i===2?5:0)),focalPoint:[20,30,45]});
 near(v.getCamera().focalPoint,[20,30,45]);near(v.getCamera().viewPlaneNormal,[0,0,-1]);
 near(v.canvasToWorld([400,300]),[20,30,45]);near(v.worldToCanvas([20,30,45]),[400,300]);
 const copy=v.getCamera();copy.focalPoint[0]=999;assert.equal(v.getCamera().focalPoint[0],20);
});
test('supports oblique rotation and exact screen/world round trip with zoom and flips',()=>{
 const v=fixture();installCanvasPlaneCamera(v);v.setCamera({viewPlaneNormal:[1,0,-1],viewUp:[0,-1,0],parallelScale:30,flipHorizontal:true,flipVertical:true});
 for(const p of [[0,0],[400,300],[799,599],[220,180]])near(v.worldToCanvas(v.canvasToWorld(p)),p);
 near(v.getCamera().viewPlaneNormal,[Math.SQRT1_2,0,-Math.SQRT1_2]);
});
test('reapplies display transform after raster replacement and removes only its own wrappers',()=>{
 const v=fixture(),original=v.getCamera,remove=installCanvasPlaneCamera(v);v.reapplySourceCamera();assert.equal(v.calls.length,1);remove();assert.equal(v.getCamera,original);assert.equal(v.reapplySourceCamera,undefined);
 const gpu={...fixture(),useCPURendering:false},before=gpu.getCamera;assert.equal(installCanvasPlaneCamera(gpu),null);assert.equal(gpu.getCamera,before);
});
test('returns null before setStack populates metadata/camera and installs once ready',()=>{
 const base=fixture();
 let ready=false;
 const v={...base,getCamera(){return ready?base.getCamera():{};}};
 assert.equal(installCanvasPlaneCamera(v),null);
 assert.equal(v.reapplySourceCamera,undefined);
 ready=true;
 const remove=installCanvasPlaneCamera(v);
 assert.equal(typeof remove,'function');
 assert.equal(typeof v.reapplySourceCamera,'function');
 remove();
});
