const assert=require('node:assert/strict');
const {registerPlanePresentation,copyCamera}=require('../shared/volume/planePresentation.cjs');
const camera={viewUp:new Float64Array([0,1,0]),focalPoint:[1,2,3],parallelScale:5},snapshot=copyCamera(camera);
camera.viewUp[1]=0;camera.focalPoint[0]=99;
assert.deepEqual(snapshot,{viewUp:[0,1,0],focalPoint:[1,2,3],parallelScale:5});
for(const mode of ['pool','tiled','cpu']){
  const seen=[],state={camera:'target',presenting:false},viewport={id:'a',useCPURendering:mode==='cpu',getCamera:()=>state.camera,setCamera:camera=>{assert(state.presenting);state.camera=camera;}};
  const implementation={contextPool:mode==='pool'?{}:null,renderViewportUsingCustomOrVtkPipeline(view){seen.push([view.id,state.camera]);return 'drawn';}};
  if(mode==='tiled')implementation.performVtkDrawCall=function(){seen.push(['vtk',state.camera]);};
  const original=implementation.renderViewportUsingCustomOrVtkPipeline,originalDraw=implementation.performVtkDrawCall;
  const options={getCamera:()=>state.camera==='target'?'completed':null,applying:value=>{state.presenting=value;}};
  const remove=registerPlanePresentation({_implementation:implementation},viewport,options);
  if(mode==='tiled')implementation.performVtkDrawCall();
  assert.equal(implementation.renderViewportUsingCustomOrVtkPipeline(viewport),'drawn');
  assert.equal(seen[0][1],'completed');assert.equal(state.camera,'target');assert.equal(state.presenting,false);
  const other={id:'other'};implementation.renderViewportUsingCustomOrVtkPipeline(other);assert.equal(seen.at(-1)[1],'target');
  remove();assert.equal(implementation.renderViewportUsingCustomOrVtkPipeline,original);assert.equal(implementation.performVtkDrawCall,originalDraw);
}
{
  const state={camera:'target',presenting:false};
  const implementation={contextPool:{},renderViewportUsingCustomOrVtkPipeline(){throw Error('draw failed');}};
  const view={id:'a',getCamera:()=>state.camera,setCamera:c=>{state.camera=c;}};
  const remove=registerPlanePresentation({_implementation:implementation},view,{getCamera:()=> 'completed',applying:v=>{state.presenting=v;}});
  assert.throws(()=>implementation.renderViewportUsingCustomOrVtkPipeline(view),/draw failed/);
  assert.equal(state.camera,'target');assert.equal(state.presenting,false);remove();
}
console.log('PASS: native completed-frame camera, target restoration, pool/tiled/CPU rendering, unrelated viewport and teardown');
