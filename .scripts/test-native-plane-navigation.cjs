const assert=require('node:assert/strict');
const {initialPlane,cameraPlane,samePlane,world,dot}=require('../shared/volume/planeNavigation.cjs');
const {createLatestPlaneQueue,createProgressivePlanePump}=require('../shared/volume/latestPlaneQueue.cjs');
const m={dimensions:[5,7,9],spacing:[.5,.7,1.2],origin:[20,-10,3],direction:[0,1,0,-1,0,0,0,0,1]};
const near=(a,b)=>a.forEach((v,i)=>assert(Math.abs(v-b[i])<1e-7,`${a} != ${b}`));
for(const [id,axis,horizontal,vertical] of [['mpr-axial',2,0,1],['mpr-coronal',1,0,2],['mpr-sagittal',0,1,2]]){
  const p=initialPlane(m,id,1),x=2,y=2,ijk=[0,0,0];ijk[axis]=1;ijk[horizontal]=x;ijk[vertical]=axis===2?y:m.dimensions[2]-1-y;
  near(p.origin.map((v,k)=>v+p.u[k]*x+p.v[k]*y),world(m,ijk));
  assert.equal(p.width,m.dimensions[horizontal]);assert.equal(p.height,m.dimensions[vertical]);
}
const normal=[1,1,1].map(v=>v/Math.sqrt(3)),up=[-1,1,0].map(v=>v/Math.sqrt(2)),focal=world(m,[2,3,4]);
const p=cameraPlane(m,{viewPlaneNormal:normal,viewUp:up,focalPoint:focal});
assert(Math.abs(dot(p.origin.map((v,i)=>v-focal[i]),normal))<1e-7);
assert(Math.abs(dot(p.u,p.v))<1e-7);assert(Math.abs(Math.hypot(...p.u)-.5)<1e-7);
assert(Math.abs(dot(p.v,up)+.5)<1e-7,'output rows point downward');
const wide={...p,width:800};assert(samePlane(wide,{...wide,origin:wide.origin.map(v=>v+1e-6)}));
assert(!samePlane(wide,{...wide,u:wide.u.map((v,i)=>v+(i===0?5e-5:0))}),'small angular motion cannot hide a physical far-edge displacement');
assert.throws(()=>cameraPlane({...m,dimensions:[10000,7,9]},{viewPlaneNormal:[0,0,-1],viewUp:[1,0,0],focalPoint:focal}),/limit/);
(async()=>{
  const gates=[],shown=[],calculated=[];let alive=true;
  const pump=createProgressivePlanePump({calculate:input=>{calculated.push(input);return new Promise(resolve=>gates.push(resolve));},
    publish:async(input,result)=>{assert.equal(input,result);shown.push(input);},isCurrent:()=>alive});
  pump.request(1);pump.request(2);pump.request(3);
  gates.shift()(1);await new Promise(setImmediate);
  assert.deepEqual(shown,[1],'continuous input must not starve intermediate frames');
  assert.deepEqual(calculated,[1,3],'only the newest pending target is calculated');
  pump.request(4);gates.shift()(3);await new Promise(setImmediate);
  assert.deepEqual(shown,[1,3]);gates.shift()(4);await new Promise(setImmediate);
  assert.deepEqual(shown,[1,3,4]);assert.equal(pump.busy,false);
  pump.request(5);pump.request(6);alive=false;gates.shift()(5);await new Promise(setImmediate);
  assert.deepEqual(shown,[1,3,4],'closing prevents late publication and queued work');
  const active=[],started=[];
  const queue=createLatestPlaneQueue({calculate:input=>{started.push(input);return new Promise(resolve=>active.push(resolve));},close:async()=>active.shift()?.('closed')});
  const first=queue.request('a',1),replaced=queue.request('a',2),other=queue.request('b',3),latest=queue.request('a',4);
  assert.equal(queue.state.pending,2);assert.deepEqual(await replaced,{stale:true});
  active.shift()(1);assert.deepEqual(await first,{stale:true});
  await new Promise(setImmediate);active.shift()(4);assert.deepEqual(await latest,{stale:false,value:4});
  await new Promise(setImmediate);active.shift()(3);assert.deepEqual(await other,{stale:false,value:3});
  assert.deepEqual(started,[1,4,3]);
  const inflight=queue.request('c',5),pending=queue.request('a',6);
  await assert.rejects(queue.request('fourth',7),/Too many/);
  await queue.close();assert.deepEqual(await inflight,{stale:true});assert.deepEqual(await pending,{stale:true});
  await assert.rejects(queue.request('a',8),/closed/);
  console.log('PASS: rotated/anisotropic geometry, oblique full-resolution plane, bounded latest-per-viewport queue and close');
})().catch(error=>{console.error(error);process.exitCode=1;});
