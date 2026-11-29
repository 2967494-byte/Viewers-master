// Test local opt-in, source association and lifecycle without allocating a GB.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const file=path.resolve(__dirname,'../extensions/cornerstone/src/utils/desktopPreparedVolume.ts');
const code=require('@babel/core').transformSync(fs.readFileSync(file,'utf8'),{
  filename:file,configFile:false,babelrc:false,
  presets:[require.resolve('@babel/preset-typescript')],plugins:[require.resolve('@babel/plugin-transform-modules-commonjs')],
}).code;
function setup({enabled=true,hostname='127.0.0.1',status=200,series='1.2.3',sops=['2','1'],originalSops=['1','2']}={}){
  const calls={fetch:0,loads:0,events:0,disposed:0},volumes=new Map(),listeners={};
  const core={cache:{getVolume:id=>volumes.get(id)},metaData:{get:(_type,id)=>({sopInstanceUID:originalSops[Number(id)-1]})},
    eventTarget:{},Enums:{Events:{IMAGE_VOLUME_LOADING_COMPLETED:'complete'}},triggerEvent:()=>calls.events++};
  const exports={},context={exports,AbortController,URLSearchParams,Uint8Array,
    location:{hostname},window:{config:{desktopPreparedVolume:{enabled}},addEventListener:(name,fn)=>listeners[name]=fn},
    fetch:async url=>{calls.fetch++;return url.includes('/manifest?')?{status,ok:status===200,json:async()=>({seriesInstanceUID:series,frames:sops.map(sopInstanceUID=>({sopInstanceUID})),sourceIdentity:'identity'})}:{ok:true,arrayBuffer:async()=>new ArrayBuffer(2)};},
    require:name=>name==='@cornerstonejs/core'?core:{loadPreparedVolume:async options=>{
      calls.loads++;calls.ordered=Array.from(options.sourceImageIds);
      await options.readRange(0,2,options.signal);
      const volume={id:options.volumeId};volumes.set(options.volumeId,volume);
      return {volume,dispose:()=>{calls.disposed++;volumes.delete(options.volumeId);}};
    }},
  };
  vm.runInNewContext(code,context,{filename:file});
  return {api:exports,calls,volumes,listeners,input:{volumeId:'v',imageIds:['1','2'],displaySet:{SeriesInstanceUID:'1.2.3'}}};
}
(async()=>{
  for(const config of [{enabled:false},{hostname:'admin.orbital3d.ru'}]){
    const t=setup(config);assert.equal(await t.api.getDesktopPreparedVolume(t.input),null);assert.equal(t.calls.fetch,0);
  }
  const absent=setup({status:404});assert.equal(await absent.api.getDesktopPreparedVolume(absent.input),null);assert.equal(absent.calls.loads,0);
  for(const config of [{status:500},{series:'9.9'},{sops:['2','missing']},{originalSops:['1','1']}]){
    const t=setup(config);await assert.rejects(t.api.getDesktopPreparedVolume(t.input));assert.equal(t.calls.loads,0);
  }
  const t=setup(),[a,b]=await Promise.all([t.api.getDesktopPreparedVolume(t.input),t.api.getDesktopPreparedVolume(t.input)]);
  assert.equal(a,b);assert.equal(t.calls.fetch,2);assert.equal(t.calls.loads,1);assert.equal(t.calls.events,1);
  assert.deepEqual(t.calls.ordered,['2','1']);
  assert.equal(await t.api.getDesktopPreparedVolume(t.input),a);assert.equal(t.calls.loads,1);
  t.listeners.beforeunload();assert.equal(t.volumes.size,0);assert.equal(t.calls.disposed,1);
  await t.api.getDesktopPreparedVolume(t.input);assert.equal(t.calls.loads,2);
  console.log('PASS: opt-in/loopback, missing cache, source mismatch rejection, concurrent dedup, SOP order, completion, close/reopen');
})().catch(error=>{console.error(error);process.exitCode=1;});
