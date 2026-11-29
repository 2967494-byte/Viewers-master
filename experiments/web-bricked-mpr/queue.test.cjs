const test=require('node:test'),assert=require('node:assert/strict');
const {createLatestPlaneQueue}=require('../../shared/volume/latestPlaneQueue.cjs');
test('interactive MPR goes before queued panorama work and obsolete queued targets are discarded',async()=>{
 let release;const hold=new Promise(r=>release=r),order=[];
 const q=createLatestPlaneQueue({priority:key=>key.startsWith('mpr-')?10:0,calculate:async input=>{order.push(input);if(input==='running')await hold;return input;}});
 const running=q.request('dental-panorama','running'),background=q.request('dental-section','background');
 const obsolete=q.request('mpr-axial','obsolete'),latest=q.request('mpr-axial','latest');
 release();assert.deepEqual(await obsolete,{stale:true});assert.deepEqual(await latest,{stale:false,value:'latest'});await running;await background;
 assert.deepEqual(order,['running','latest','background']);await q.close();
});
test('default queue preserves the existing native FIFO behavior',async()=>{
 let release;const hold=new Promise(r=>release=r),order=[];
 const q=createLatestPlaneQueue({calculate:async input=>{order.push(input);if(input===0)await hold;return input;}});
 const a=q.request('a',0),b=q.request('background',1),c=q.request('mpr-axial',2);release();await Promise.all([a,b,c]);
 assert.deepEqual(order,[0,1,2]);await q.close();
});
test('a superseded running calculation never publishes as the newest target',async()=>{
 let release;const hold=new Promise(r=>release=r);
 const q=createLatestPlaneQueue({calculate:async input=>{if(input===0)await hold;return input;}});
 const old=q.request('mpr-axial',0),latest=q.request('mpr-axial',1);release();
 assert.deepEqual(await old,{stale:true});assert.deepEqual(await latest,{stale:false,value:1});await q.close();
});
