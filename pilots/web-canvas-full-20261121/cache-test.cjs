const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict'),ts=require('typescript');
const exportsObject={};vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname,'gpuBlockCache.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText,{exports:exportsObject});
const {GpuBlockCache,growBox}=exportsObject,deleted=[],cache=new GpuBlockCache(96,r=>deleted.push(r));
const box=x=>({origin:[x,0,0],size:[2,2,2]});let pinned=new Set();
const add=(x,bytes,partition='default')=>{assert(cache.reserve(bytes,pinned,partition));return cache.insert(box(x),bytes,x,pinned,partition);};
const a=add(0,32),b=add(10,32);pinned=new Set();assert.equal(cache.find(box(0),pinned),a);add(20,48);assert(deleted.includes(10));assert(!deleted.includes(0));assert.equal(cache.reserve(96,pinned),false);assert(cache.bytes<=96);
cache.clear();assert.equal(cache.bytes,0);pinned=new Set();
add(0,32,'mpr-axial');pinned=new Set();add(10,32,'mpr-coronal');pinned=new Set();add(20,32,'mpr-sagittal');
const keep=new Set();cache.pinNeeded([box(0),box(20)],keep);assert.equal(keep.size,2);pinned=keep;
assert.equal(cache.reserve(16,pinned,'mpr-axial'),false);assert.equal(cache.bytes,96);
assert.equal(cache.reserve(32,pinned,'mpr-coronal'),true);cache.insert(box(30),32,30,pinned,'mpr-coronal');assert.equal(cache.bytes,96);assert(cache.find(box(0),pinned));assert(cache.find(box(20),pinned));
for(let i=0;i<5000;i++){
 const dims=[900,900,750],size=[1+i%100,1+i%127,1+i%80],origin=dims.map((d,a)=>(i*(a*17+1))%(d-size[a]+1)),input={origin,size},grown=growBox(input,dims);
 for(let a=0;a<3;a++){assert(grown.size[a]<=128);assert(grown.origin[a]>=0);assert(grown.origin[a]<=origin[a]);assert(grown.origin[a]+grown.size[a]>=origin[a]+size[a]);assert(grown.origin[a]+grown.size[a]<=dims[a]);}
}
cache.clear();assert.equal(cache.stats().entries,0);
const tiny=new GpuBlockCache(10000,()=>{});for(let i=0;i<500;i++){const pins=new Set();assert(tiny.reserve(1,pins));tiny.insert(box(i*10),1,i,pins);}assert.equal(tiny.entries.length,384);assert.equal(tiny.evictions,116);
console.log('PASS: containment, bounded LRU, pinned entries, viewport fairness, entry cap, cleanup, 5000 grown boxes');

const reuse=new GpuBlockCache(60,()=>{throw Error('Reusable texture must not be deleted');});
const resource={size:[2,2,2]},pins=new Set();reuse.insert(box(0),32,resource,pins,'mpr-axial');
assert.equal(reuse.takeReusable([2,2,2],pins,'mpr-axial'),null);
assert.equal(reuse.takeReusable([2,2,2],new Set(),'mpr-coronal'),null);
assert.equal(reuse.takeReusable([4,2,2],new Set(),'mpr-axial'),null);
assert.equal(reuse.takeReusable([2,2,2],new Set(),'mpr-axial'),resource);assert.equal(reuse.bytes,0);assert.equal(reuse.stats().reuses,1);
console.log('PASS: pinned GPU slot reuse, partition isolation and physical capacity accounting');
