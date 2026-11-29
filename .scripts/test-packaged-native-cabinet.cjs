// Validate the actual packaged executable/resources through its own preload API.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{spawn}=require('node:child_process');
const win10=process.argv[2]==='win10';
const repo=path.resolve(__dirname,'..'),root=path.join(repo,win10?'tmp/windows10-fast-unpack-20261120':'tmp/windows-native-cabinet-20261120');
const profile=path.join(root,'packaged-test-profile');fs.mkdirSync(profile,{recursive:true});
if(!fs.existsSync(path.join(profile,'Studies')))fs.symlinkSync(win10?path.join(root,'test-profile/Studies'):path.join(repo,'tmp/windows-legacy-diagnostic-prepared-20261119/desktop-probe-v3-user-data/Studies'),path.join(profile,'Studies'),'junction');
if(win10)fs.writeFileSync(path.join(profile,'render-policy.json'),JSON.stringify({overrideMode:'gpu',autoSwitchedToCpu:false,gpuFailures:0}));
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function connect(url){
  const ws=new WebSocket(url),pending=new Map();let sequence=0;
  await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject;});
  ws.onmessage=event=>{const message=JSON.parse(event.data);if(message.id){const p=pending.get(message.id);pending.delete(message.id);if(p){clearTimeout(p.timer);message.error?p.reject(Error(JSON.stringify(message.error))):p.resolve(message.result);}}};
  ws.onclose=()=>{for(const p of pending.values()){clearTimeout(p.timer);p.reject(Error('Target closed'));}pending.clear();};
  const send=(method,params)=>new Promise((resolve,reject)=>{const id=++sequence,timer=setTimeout(()=>{pending.delete(id);reject(Error('CDP timeout: '+method));},60000);pending.set(id,{resolve,reject,timer});ws.send(JSON.stringify({id,method,params}));});
  return {send,close:()=>ws.close(),async run(expression){const result=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(result.exceptionDetails)throw Error(JSON.stringify(result.exceptionDetails));return result.result.value;}};
}
async function main(){
  const net=require('node:net'),socket=net.createServer();await new Promise(r=>socket.listen(0,'127.0.0.1',r));const port=socket.address().port;await new Promise(r=>socket.close(r));
  const exe=path.join(root,'release/win-unpacked',win10?'ORBITAL 3D.exe':'ORBITAL 3D (Win 7-8 Native Test).exe');
  const log=fs.openSync(path.join(root,'packaged-test-output.log'),'w');
  const child=spawn(exe,['--remote-debugging-port='+port],{windowsHide:true,env:{...process.env,[win10?'ORBITAL_FAST_TEST_PROFILE':'ORBITAL_NATIVE_TEST_PROFILE']:profile},stdio:['ignore',log,log]});
  let cabinet,viewer;const runs=[],reportFile=path.join(root,'packaged-test.json');
  fs.writeFileSync(reportFile,JSON.stringify({pass:false,status:'running'}));
  const targets=()=>fetch('http://127.0.0.1:'+port+'/json').then(r=>r.json());
  async function find(test){const end=Date.now()+30000;while(Date.now()<end){const list=await targets().catch(()=>[]),target=list.find(test);if(target)return target;await wait(100);}throw Error('Packaged application target not found');}
  try{
    cabinet=await connect((await find(t=>t.type==='page'&&t.url.startsWith('file:')&&t.url.includes('/dist/index.html'))).webSocketDebuggerUrl);
    let status;const cabinetReadyEnd=Date.now()+15000;
    while(Date.now()<cabinetReadyEnd){try{status=await cabinet.run('document.readyState === "complete" && window.orbitalDesktop ? window.orbitalDesktop.getAppUpdateStatus() : null');if(status)break;}catch(error){if(!/context.*destroyed/i.test(String(error)))throw error;}await wait(100);}
    assert(status,'cabinet preload must become ready');assert.equal(status.currentVersion,JSON.parse(fs.readFileSync(path.join(root,'app/package.json'))).version);assert.equal(status.state,'dev-disabled');
    await cabinet.send('Page.bringToFront');
    for(let i=0;i<2;i++){
      const started=Date.now();await cabinet.run(`window.orbitalDesktop.openOhifViewer('legacy-desktop-fixture-123456789-a06-synthetic-16x16')`);
      const target=await find(t=>t.type==='page'&&t.url.includes('/3dviewer/'));viewer=await connect(target.webSocketDebuggerUrl);
      await viewer.send('Page.bringToFront');
      let state;const end=Date.now()+45000;
      do{await wait(100);try{state=await viewer.run(`(()=>{const e=window.services?.cornerstoneViewportService?.getRenderingEngine(),volumes=window.cornerstone?.cache.getVolumes();return {backend:window.config?.desktopPreparedVolume?.backend,ready:${win10?"!!volumes?.[0]?.loadStatus?.loaded&&['mpr-axial','mpr-coronal','mpr-sagittal'].every(id=>!!e?.getViewport(id)?.getImageData?.()?.dimensions)":"['mpr-axial','mpr-coronal','mpr-sagittal'].every(id=>e?.getViewport(id)?.isSourcePlaneReady?.())"},volumes:volumes?.length};})()`);}catch(error){if(/context.*destroyed/i.test(String(error)))continue;throw error;}if(state.ready)break;}while(Date.now()<end);
      if(!state.ready)state.details=await viewer.run(`({visibility:document.visibilityState,body:document.body.innerText.slice(-1600),viewports:window.services?.cornerstoneViewportService?.getRenderingEngine()?.getViewports()?.map(v=>({id:v.id,ready:v.isSourcePlaneReady?.(),image:v.getCurrentImageId?.(),width:v.canvas?.width,height:v.canvas?.height}))})`);
      assert(state.ready,JSON.stringify(state));if(win10){assert.notEqual(state.backend,'planes');assert(state.volumes>0);}else{assert.equal(state.backend,'planes');assert.equal(state.volumes,0);}
      const openMs=Date.now()-started;await cabinet.run('window.orbitalDesktop.closeOhifViewer()');viewer.close();viewer=null;
      assert(!(await targets()).some(t=>t.id===target.id),'closed embedded viewer must disappear');runs.push({index:i+1,openMs,state});
    }
    fs.writeFileSync(reportFile,JSON.stringify({pass:true,actualPackagedExe:true,status,runs},null,2));console.log(JSON.stringify({pass:true,runs}));
  }catch(error){fs.writeFileSync(reportFile,JSON.stringify({pass:false,error:String(error),runs},null,2));throw error;}
  finally{viewer?.close();if(cabinet){await cabinet.send('Page.close').catch(()=>{});cabinet.close();}const end=Date.now()+5000;while(child.exitCode===null&&Date.now()<end)await wait(100);if(child.exitCode===null)child.kill();fs.closeSync(log);}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
