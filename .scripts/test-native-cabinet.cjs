// Boot the actual staged cabinet main process; no login or remote mutation.
const {app,BrowserWindow,ipcMain,webContents}=require('electron');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const repo=path.resolve(__dirname,'..'),root=path.join(repo,'tmp/windows-native-cabinet-20261120');
const profile=path.join(root,'test-profile');fs.mkdirSync(profile,{recursive:true});
if(!fs.existsSync(path.join(profile,'Studies')))fs.symlinkSync(path.join(repo,'tmp/windows-legacy-diagnostic-prepared-20261119/desktop-probe-v3-user-data/Studies'),path.join(profile,'Studies'),'junction');
app.setPath('userData',profile);
process.env.ORBITAL_NATIVE_TEST_PROFILE=profile;
// Exercise the real cabinet lifecycle without surfacing test windows.
if(process.env.ORBITAL_CABINET_VISIBLE!=='1'){BrowserWindow.prototype.show=function(){};BrowserWindow.prototype.showInactive=function(){};}
const handlers=new Map(),handle=ipcMain.handle.bind(ipcMain);
ipcMain.handle=(name,listener)=>{handlers.set(name,listener);return handle(name,listener);};
const workers=[],moduleNative=require(path.join(root,'app/native-runtime/nativePlaneService.cjs')),open=moduleNative.openPlaneService;
moduleNative.openPlaneService=async options=>{const service=await open(options),entry={pid:service.pid,closed:false};workers.push(entry);const close=service.close.bind(service);service.close=async()=>{await close();entry.closed=true;};return service;};
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
require(path.join(root,'app/dist-electron/main.js'));
const alive=pid=>{try{process.kill(pid,0);return true;}catch(error){if(error.code==='ESRCH')return false;throw error;}};
app.whenReady().then(async()=>{
  const reportFile=path.join(root,'cabinet-test.json'),runs=[];
  fs.writeFileSync(reportFile,JSON.stringify({pass:false,status:'running'}));
  try{
    assert(handlers.has('viewer:open'));assert(handlers.has('viewer:close'));
    const main=BrowserWindow.getAllWindows().find(w=>w.getBrowserView!==undefined&&w.getTitle()!=='');
    assert(main,'real cabinet main window must exist');
    const study='legacy-desktop-fixture-123456789-a06-synthetic-16x16';
    for(let index=0;index<2;index++){
      const started=Date.now();const opened=await handlers.get('viewer:open')({},study);assert(opened.ok);
      const wc=webContents.getAllWebContents().find(w=>w.getURL().includes('/3dviewer/v/'));assert(wc,'cabinet must open its embedded desktop viewer');
      wc.on('console-message',(_event,level,message)=>{if(level>=2)console.error(String(message).slice(0,900));});
      let state;const end=Date.now()+60000;
      do{await wait(100);state=await wc.executeJavaScript(`(()=>{const e=window.services?.cornerstoneViewportService?.getRenderingEngine();return {backend:window.config?.desktopPreparedVolume?.backend,ready:['mpr-axial','mpr-coronal','mpr-sagittal'].every(id=>e?.getViewport(id)?.isSourcePlaneReady?.()),volumes:window.cornerstone?.cache.getVolumes().length,errors:[...document.querySelectorAll('.desktop-native-error')].map(e=>e.textContent),toolbar:!!document.querySelector('[aria-label="Линейка"]')};})()`);if(state.ready)break;}while(Date.now()<end);
      if(!state.ready)state.diagnostic=await wc.executeJavaScript(`({body:document.body.innerText.slice(-2000),path:location.href,errors:document.getElementById('orbital-study-loader')?.shadowRoot?.textContent?.slice(-2000)})`);
      assert(state.ready,JSON.stringify(state));assert.equal(state.backend,'planes');assert.equal(state.volumes,0);assert.equal(state.toolbar,true);assert.deepEqual(state.errors,[]);
      assert.equal(workers.filter(w=>!w.closed).length,1);
      const openMs=Date.now()-started,id=wc.id,closing=Date.now();await handlers.get('viewer:close')({});
      assert(wc.isDestroyed());assert(!webContents.getAllWebContents().some(w=>w.id===id));assert(workers.every(w=>w.closed&&!alive(w.pid)),'closing cabinet viewer must release all native processes');
      runs.push({index:index+1,openMs,closeMs:Date.now()-closing,state});console.log(JSON.stringify(runs.at(-1)));
    }
    fs.writeFileSync(reportFile,JSON.stringify({pass:true,electron:process.versions.electron,runs,actualCabinetMain:true,source:'synthetic 800×800×750; no patient data'},null,2));
  }catch(error){fs.writeFileSync(reportFile,JSON.stringify({pass:false,error:String(error),runs},null,2));console.error(error);process.exitCode=1;}
  finally{await handlers.get('viewer:close')?.({}).catch(()=>{});BrowserWindow.getAllWindows().forEach(w=>w.destroy());app.exit(process.exitCode||0);}
});
