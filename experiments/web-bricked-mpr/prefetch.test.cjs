const test=require('node:test'),assert=require('node:assert/strict');
test('neighbor allowance stays within 15 percent, source bounds and face adjacency',async()=>{
 const {neighborBricks}=await import('./native-client.mjs'),m={grid:[8,8,8]};
 const wanted=[];for(let y=0;y<8;y++)for(let x=0;x<8;x++)wanted.push({id:x+8*(y+8*4),coord:[x,y,4]});
 const neighbors=neighborBricks(m,wanted),ids=new Set(wanted.map(b=>b.id));
 assert.equal(neighbors.length,Math.ceil(wanted.length*.15));
 assert.equal(new Set(neighbors.map(b=>b.id)).size,neighbors.length);
 for(const b of neighbors){assert(!ids.has(b.id));assert(b.coord.every(v=>v>=0&&v<8));assert(wanted.some(w=>w.coord.reduce((s,v,i)=>s+Math.abs(v-b.coord[i]),0)===1));}
 assert(neighbors.some(b=>b.coord[2]===3));assert(neighbors.some(b=>b.coord[2]===5));
 assert.deepEqual(neighborBricks(m,wanted,0),[]);assert.equal(neighborBricks(m,wanted,3).length,3);
});
test('arch corridor is restricted to its physical slab and bounded cache allowance',async()=>{
 const {archCorridorBricks,rasterBricks}=await import('./native-client.mjs');
 const m={grid:[16,16,16],dimensions:[512,512,512],spacing:[1,1,1]};
 const columns=Array.from({length:64},(_,x)=>({origin:[x*8,250,300],v:[0,0,-1],normalStep:[0,1,0]}));
 const input={columns,height:200,slab:41};
 const wanted=rasterBricks(m,input,columns),allowed=new Set(wanted.map(b=>b.id));
 const full=archCorridorBricks(m,input,columns),small=archCorridorBricks(m,input,columns,8);
 assert(full.length>8);assert(full.length<=1024);assert.equal(small.length,8);
 for(const b of full)assert(allowed.has(b.id));
 assert(full.some(b=>b.coord[0]===0));assert(full.some(b=>b.coord[0]===15));
 assert.deepEqual(archCorridorBricks(m,input,columns,0),[]);
});
