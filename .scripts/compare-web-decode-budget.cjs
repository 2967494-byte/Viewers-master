const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{spawn}=require('node:child_process');
const repo=path.resolve(__dirname,'..'),root=path.join(repo,'tmp/web-decode-budget-20261121'),reports=path.join(repo,'tmp/web-source-memory-20261120');
fs.mkdirSync(root,{recursive:true});
const electron=path.join(repo,'tmp/windows10-fast-unpack-20261120/app/node_modules/electron/dist/electron.exe');
const plans=[['control','normal'],['optimized','normal'],['control','normal'],['optimized','normal'],['control','weak'],['optimized','weak']];
async function run(variant,profile,index){
 const label=`decode-budget-${index}-${variant}-${profile}`;
 const output=fs.openSync(path.join(root,label+'.stdout.log'),'w'),errors=fs.openSync(path.join(root,label+'.stderr.log'),'w');
 const env={...process.env,ORBITAL_WEB_BENCH_DIST:path.join(root,variant),ORBITAL_WEB_BENCH_LABEL:label,ORBITAL_WEB_BENCH_COMPRESSED:'1',ORBITAL_WEB_BENCH_RESOURCE_PROFILE:profile,ORBITAL_WEB_BENCH_FULL_HASH:'1',ORBITAL_WEB_BENCH_RESPONSE:'1',ORBITAL_WEB_BENCH_CLEANUP:'1'};
 delete env.ORBITAL_LOAD_PLAN;delete env.ORBITAL_WEB_BENCH_STUDY;
 fs.writeFileSync(path.join(root,'progress.json'),JSON.stringify({index,variant,profile,label}));
 try{await new Promise((resolve,reject)=>{
  const child=spawn(electron,['.scripts/benchmark-web-source-memory.cjs','optimized'],{cwd:repo,env,stdio:['ignore',output,errors],windowsHide:true});
  const timer=setTimeout(()=>{child.kill();reject(Error('Benchmark deadline'));},180000);
  child.once('error',e=>{clearTimeout(timer);reject(e);});child.once('exit',code=>{clearTimeout(timer);code===0?resolve():reject(Error(`Benchmark exited ${code}`));});
 });}finally{fs.closeSync(output);fs.closeSync(errors);}
 const result=JSON.parse(fs.readFileSync(path.join(reports,label+'-measurement.json'),'utf8'));
 assert.equal(result.pipeline.hardwareThreads,profile==='weak'?4:16);assert.equal(result.pipeline.deviceMemory,profile==='weak'?4:8);
 assert(result.pass);assert(result.pipeline.workers===(profile==='weak'?(variant==='control'?3:1):(variant==='control'?3:2)));
 assert.equal(result.pipeline.tasks.pipelines.active,0);assert.equal(result.pipeline.tasks.decoding.active,0);
 assert.equal(result.fullPixelsHash.count,800*800*750);
 if(variant==='optimized')assert(result.pipeline.tasks.decoding.peakActive<=result.pipeline.tasks.budget.decoders);
 return {label,variant,profile,...result,variant};
}
(async()=>{
 const results=[];
 for(let i=0;i<plans.length;i++){
  const [variant,profile]=plans[i],result=await run(variant,profile,i);
  if(results.length)assert.deepEqual(result.fullPixelsHash,results[0].fullPixelsHash,'Every source voxel must be identical');
  results.push(result);fs.writeFileSync(path.join(root,'comparison.json'),JSON.stringify({results,scope:'Local compressed 800x800x750, development PC; weak profile overrides browser-reported RAM/threads only, does not emulate weak CPU or constrain physical RAM.'},null,2));
 }
 fs.writeFileSync(path.join(root,'progress.json'),JSON.stringify({complete:true,runs:results.length}));
 fs.rmSync(path.join(root,'error.txt'),{force:true});
})().catch(e=>{fs.writeFileSync(path.join(root,'error.txt'),String(e.stack||e));process.exitCode=1;});
