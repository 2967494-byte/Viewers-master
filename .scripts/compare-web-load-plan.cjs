const fs=require('node:fs'),path=require('node:path'),{spawn}=require('node:child_process');
const repo=path.resolve(__dirname,'..'),root=path.join(repo,'tmp/web-source-memory-20261120');
const electron=path.join(repo,'tmp/windows10-fast-unpack-20261120/app/node_modules/electron/dist/electron.exe');
async function run(name,dist){
  const label='regression-'+name;
  const output=fs.openSync(path.join(root,label+'.stdout.log'),'w'),errors=fs.openSync(path.join(root,label+'.stderr.log'),'w');
  const env={...process.env,ORBITAL_WEB_BENCH_COMPRESSED:'1',ORBITAL_WEB_BENCH_LABEL:label,ORBITAL_WEB_BENCH_DIST:dist,ORBITAL_WEB_BENCH_RESPONSE:'1'};
  delete env.ORBITAL_LOAD_PLAN;delete env.ORBITAL_WEB_BENCH_STUDY;
  await new Promise((resolve,reject)=>{
    const child=spawn(electron,['.scripts/benchmark-web-source-memory.cjs','optimized'],{cwd:repo,env,stdio:['ignore',output,errors],windowsHide:true});
    const timer=setTimeout(()=>{child.kill();reject(Error('Benchmark deadline exceeded'));},120000);
    child.on('error',e=>{clearTimeout(timer);reject(e);});child.on('exit',()=>{clearTimeout(timer);resolve();});
  }).finally(()=>{fs.closeSync(output);fs.closeSync(errors);});
  const result=JSON.parse(fs.readFileSync(path.join(root,label+'-measurement.json'),'utf8'));
  if(!result.pass)throw Error(label+': '+result.error);
  return {name,...result};
}
(async()=>{
 const results=[];
 for(const name of ['before-1','after-1','before-2','after-2']){
   const before=name.startsWith('before');
   results.push(await run(name,before?path.join(root,'optimized'):path.join(repo,'tmp/web-load-plan-20261120/optimized')));
 }
 fs.writeFileSync(path.join(root,'regression-comparison.json'),JSON.stringify({results,scope:'Two alternating runs per build on the same development PC; OS cache and GPU-process state not controlled'},null,2));
})().catch(error=>{fs.writeFileSync(path.join(root,'regression-comparison-error.txt'),String(error));process.exitCode=1;});
