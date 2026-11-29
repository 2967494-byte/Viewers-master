const {chromium}=require('playwright'),assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({headless:true,args:process.env.CPU_TEST_NO_GPU==='1'?['--disable-webgl']:[]});
 try{
  const page=await browser.newPage();await page.goto('http://127.0.0.1:5183/test/');
  const result=await page.evaluate(async()=>{
   const worker=new Worker('/test/cpu-worker.js',{type:'module'});let next=0;const pending=new Map();
   worker.onmessage=({data})=>{if(data.progress!==undefined)return;const p=pending.get(data.id);pending.delete(data.id);data.error?p.reject(Error(data.error)):p.resolve(data.result)};
   const request=(kind,payload,transfer=[])=>new Promise((resolve,reject)=>{const id=++next;pending.set(id,{resolve,reject});worker.postMessage({id,kind,payload},transfer)});
   const geometry={dimensions:[8,8,8],worldToIndex:[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1],indexToWorld:[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]};
   await request('init',{geometry});let detached=true;
   for(let z=0;z<8;z++){const pixels=new Int16Array(64);for(let y=0;y<8;y++)for(let x=0;x<8;x++)pixels[y*8+x]=z*100+y*10+x;await request('slice',{index:z,pixels,slope:2,intercept:-1000},[pixels.buffer]);detached=detached&&pixels.byteLength===0;}
   const input={width:2,height:2,origin:[1.5,2.5,3.5],u:[1,0,0],v:[0,1,0],slab:1};
   const plane=await request('plane',input),max=await request('plane',{...input,slab:3,normalStep:[0,0,1],projection:'max'});
   const curved=await request('curved',{columns:[{origin:[1.5,2.5,3.5],v:[0,1,0],normalStep:[0,0,0]}],height:2,slab:1});
   const outside=await request('plane',{...input,origin:[-2,0,0]});
   const fallback=await request('plane',{...input,width:128,height:128,u:[.01,0,0],v:[0,.01,0]});
   const volume=await request('volume3d',{original:true});const stats=await request('stats',{});worker.terminate();
   return {detached,plane:[...plane.pixels],max:[...max.pixels],curved:[...curved.pixels],outside:[...outside.pixels].every(Number.isNaN),first3d:volume.values[0],last3d:volume.values[511],stats,fallback:fallback.calculation,fallbackFirst:fallback.pixels[0]};
  });
  assert(result.detached);assert.deepEqual(result.plane,[-247,-245,-227,-225]);assert.deepEqual(result.max,[-47,-45,-27,-25]);assert.deepEqual(result.curved,[-247,-227]);assert(result.outside);assert.equal(result.first3d,-1000);assert.equal(result.last3d,554);assert.equal(result.stats.bytes,1024);assert.equal(result.stats.frames,8);
  assert.equal(result.fallbackFirst,-247);if(process.env.CPU_TEST_NO_GPU==='1'){assert.equal(result.fallback.mode,'cpu');assert.match(result.fallback.reason,/WebGL|Программная видеокарта/);}
  console.log(JSON.stringify({pass:true,...result}));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
