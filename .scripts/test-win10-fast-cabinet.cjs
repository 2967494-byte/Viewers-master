const {app,BrowserWindow,ipcMain,webContents}=require('electron');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const repo=path.resolve(__dirname,'..'),root=path.join(repo,'tmp/windows10-fast-unpack-20261120'),stage=path.join(root,'app'),profile=path.join(root,'test-profile');
const study='legacy-desktop-fixture-123456789-a06-synthetic-16x16';
const original=path.join(repo,'tmp/windows-legacy-diagnostic-prepared-20261119/desktop-probe-v3-user-data/Studies',study),bundle=JSON.parse(fs.readFileSync(path.join(original,'bundle.json')));
fs.mkdirSync(path.join(profile,'Studies',study),{recursive:true});
for(const f of ['bundle.json',...bundle.files]){const output=path.join(profile,'Studies',study,f);if(!fs.existsSync(output)){fs.mkdirSync(path.dirname(output),{recursive:true});fs.copyFileSync(path.join(original,f),output);}}
fs.writeFileSync(path.join(profile,'render-policy.json'),JSON.stringify({overrideMode:'gpu',autoSwitchedToCpu:false,gpuFailures:0}));
process.env.ORBITAL_FAST_TEST_PROFILE=profile;app.setPath('userData',profile);
const handles=new Map(),handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(key,fn)=>{handles.set(key,fn);return handle(key,fn);};
const wait=ms=>new Promise(r=>setTimeout(r,ms));require(path.join(stage,'dist-electron/main.js'));
app.whenReady().then(async()=>{
  const runs=[],report=path.join(root,'cabinet-test.json');
  try{
    for(let i=0;i<2;i++){
      const start=Date.now(),opened=await handles.get('viewer:open')({},study);assert.equal(opened.mode,'gpu');
      const wc=webContents.getAllWebContents().find(w=>w.getURL().includes('/3dviewer/'));assert(wc);let state;
      const end=Date.now()+120000;
      do{await wait(250);try{state=await wc.executeJavaScript(`(()=>{const c=window.cornerstone?.cache,v=c?.getVolumes()?.[0],e=window.services?.cornerstoneViewportService?.getRenderingEngine();return {loaded:v?.loadStatus?.loaded,framesLoaded:v?.framesLoaded,dimensions:v?.dimensions,toolbar:!!document.querySelector('[aria-label="Линейка"]'),viewports:['mpr-axial','mpr-coronal','mpr-sagittal'].map(id=>!!e?.getViewport(id)?.getImageData?.()?.dimensions),path:location.pathname};})()`);}catch(e){if(!/context.*destroyed|disposed|not ready/i.test(String(e)))throw e;}if(state?.loaded&&state.viewports.every(Boolean))break;}while(Date.now()<end);
      assert(state?.loaded&&state.viewports.every(Boolean),JSON.stringify(state));assert(state.toolbar);
      const marker=JSON.parse(fs.readFileSync(path.join(profile,'Studies',study,'_prepared/ready.json')));assert.equal(marker.unpackMetrics.decoder,'native-openjpeg');
      runs.push({index:i+1,totalOpenMs:Date.now()-start,unpack:marker.unpackMetrics,state});const id=wc.id;
      await handles.get('viewer:close')({});await wait(300);assert(!webContents.getAllWebContents().some(w=>w.id===id));
    }
    fs.writeFileSync(report,JSON.stringify({pass:true,version:app.getVersion(),electron:process.versions.electron,runs},null,2));console.log(JSON.stringify({pass:true,runs}));
  }catch(e){fs.writeFileSync(report,JSON.stringify({pass:false,error:String(e),runs},null,2));console.error(e);process.exitCode=1;}
  finally{await handles.get('viewer:close')?.({});BrowserWindow.getAllWindows().forEach(w=>w.destroy());app.exit(process.exitCode||0);}
});
