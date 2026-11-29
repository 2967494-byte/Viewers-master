const {test}=require('node:test'),assert=require('node:assert/strict');
const {prepareCpuSlices}=require('../shared/volume/prepareCpuSlices.cjs');
test('overlaps at most two original frames and consumes in order',async()=>{
 const started=[],consumed=[],disposed=[],c=new AbortController();let peak=0;
 const result=await prepareCpuSlices({order:[3,2,4,1],signal:c.signal,load:i=>{started.push(i);return {promise:Promise.resolve(i),dispose:()=>disposed.push(i)};},consume:async(i,value)=>{assert.equal(i,value);if(!consumed.length)assert.deepEqual(started,[3,2]);consumed.push(i);},queues:(n,p)=>peak=p});
 assert.deepEqual(consumed,[3,2,4,1]);assert.deepEqual(disposed,consumed);assert.equal(peak,2);assert.equal(result.loaded,4);
});
test('aborts pending frames and disposes a late result',async()=>{
 const c=new AbortController(),disposed=[],cancelled=[];let complete;
 const running=prepareCpuSlices({order:[0,1,2],signal:c.signal,load:i=>({promise:new Promise(r=>{if(i===0)complete=r;}),cancel:()=>cancelled.push(i),dispose:()=>disposed.push(i)}),consume:()=>assert.fail('must not consume')});
 c.abort();await assert.rejects(running,{name:'AbortError'});complete(0);await new Promise(r=>setTimeout(r,0));assert(disposed.includes(0));assert(cancelled.includes(1));
});
test('handles ahead decode rejection without losing original error',async()=>{
 const c=new AbortController();const failure=Error('decoder');let disposed=0;
 await assert.rejects(prepareCpuSlices({order:[0,1],signal:c.signal,load:i=>({promise:i?Promise.reject(failure):Promise.resolve(0),dispose:()=>disposed++}),consume:async()=>{await new Promise(r=>setTimeout(r,1));}}),e=>e===failure);assert.equal(disposed,2);
});
test('completes fast frames ahead of slow frames when unordered with limit 4',async()=>{
 const consumed=[],disposed=[],c=new AbortController();let peak=0;
 const result=await prepareCpuSlices({order:[0,1,2,3,4,5],limit:4,unordered:true,signal:c.signal,
  load:i=>({promise:new Promise(r=>setTimeout(()=>r(i),i===0?40:2)),dispose:()=>disposed.push(i)}),
  consume:async(i,value)=>{assert.equal(i,value);consumed.push(i);},
  queues:(_n,p)=>{peak=p;}
 });
 assert.equal(result.loaded,6);assert.equal(peak,4);assert.equal(disposed.length,6);
 assert(consumed.indexOf(1)<consumed.indexOf(0)&&consumed.indexOf(2)<consumed.indexOf(0),'fast frames must not block behind frame 0');
});
