const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const ts=require('typescript');
const code=ts.transpileModule(fs.readFileSync(path.join(__dirname,'copyBrick.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText;
const moduleExports={};vm.runInNewContext(code,{exports:moduleExports,Float32Array,Int16Array,Int8Array,RangeError});const {copyBrick}=moduleExports;
const dims=[900,900,40],frames=Array.from({length:40},(_,z)=>{
 const pixels=z%2?new Int16Array(900*900):new Uint16Array(900*900);
 for(let i=0;i<pixels.length;i++)pixels[i]=(i*37+z*101)%65536;
 return {pixels,slope:.5+z%3,intercept:-1024+z};
});
function previous(frames,dims,origin,size,output,scaling){
 const [bx,by,bz]=origin,[nx,ny,nz]=size;let at=0;
 for(let z=0;z<nz;z++){const f=frames[bz+z];for(let y=0;y<ny;y++){const from=(by+y)*dims[0]+bx;output.set(f.pixels.subarray(from,from+nx),at);at+=nx;}scaling[z*2]=f.slope;scaling[z*2+1]=f.intercept;}return at;
}
const results=[];
for(const nx of [1,3,8,16,17,64,128]){
 const origin=[7,13,3],size=[nx,96,32],length=nx*96*32;
 const a=new Float32Array(length),b=new Float32Array(length),sa=new Float32Array(64),sb=new Float32Array(64);
 assert.equal(previous(frames,dims,origin,size,a,sa),copyBrick(frames,dims,origin,size,b,sb));assert.deepEqual(a,b);assert.deepEqual(sa,sb);
 const packed=new Uint16Array(length),integerScaling=new Float32Array(32*4);
 assert.equal(copyBrick(frames,dims,origin,size,packed,integerScaling,true),length);
 for(let z=0;z<32;z++){
   assert.equal(integerScaling[z*4],sa[z*2]);assert.equal(integerScaling[z*4+1],sa[z*2+1]);
   const signed=frames[origin[2]+z].pixels instanceof Int16Array;assert.equal(integerScaling[z*4+2],signed?1:0);
   for(let i=z*nx*96;i<(z+1)*nx*96;i++)assert.equal(signed&&packed[i]>=32768?packed[i]-65536:packed[i],a[i]);
 }
 const repetitions=nx<=16?120:30,oldTimes=[],newTimes=[];
 const measure=fn=>{const start=performance.now();for(let i=0;i<repetitions;i++)fn(frames,dims,origin,size,b,sb);return (performance.now()-start)/repetitions;};
 for(let warm=0;warm<10;warm++){previous(frames,dims,origin,size,a,sa);copyBrick(frames,dims,origin,size,b,sb);}
 for(let run=0;run<5;run++){if(run%2){newTimes.push(measure(copyBrick));oldTimes.push(measure(previous));}else{oldTimes.push(measure(previous));newTimes.push(measure(copyBrick));}}
 oldTimes.sort((a,b)=>a-b);newTimes.sort((a,b)=>a-b);
 results.push({nx,rows:96*32,previousMedianMs:oldTimes[2],newMedianMs:newTimes[2],ratio:oldTimes[2]/newTimes[2],identical:true});
}
assert.throws(()=>copyBrick([],dims,[0,0,0],[1,1,1],new Float32Array(1),new Float32Array(2)),/исходных/);
const report={pass:true,note:'Microbenchmark on current PC, not the old laptop. Same packing order and float output.',results};
fs.mkdirSync(path.resolve(__dirname,'../../tmp/web-cpu-hybrid-test'),{recursive:true});fs.writeFileSync(path.resolve(__dirname,'../../tmp/web-cpu-hybrid-test/copy-benchmark.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
