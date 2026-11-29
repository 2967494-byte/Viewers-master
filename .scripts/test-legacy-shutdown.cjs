const {app,BrowserWindow,BrowserView,webContents}=require('electron');
const fs=require('fs'),path=require('path'),assert=require('assert/strict');
const root=path.resolve(__dirname,'../tmp/windows-legacy-diagnostic-shutdown-20261119');
// Reuse only the isolated synthetic test profile, never the installed doctor's data.
app.setPath('userData',path.resolve(__dirname,'../tmp/windows-legacy-diagnostic-prepared-20261119/desktop-probe-v3-user-data'));
app.whenReady().then(async()=>{
 let main,server;const runs=[];
 try {
  const {startLegacyDiagnostics}=require(path.join(root,'app/dist-electron/legacyNativeDiagnostics.js'));startLegacyDiagnostics();
  const {shutdownLegacyViewer}=require(path.join(root,'app/dist-electron/legacyViewerShutdown.js'));
  server=await require(path.join(root,'app/dist-electron/ohifServer.js')).startOhifLocalServer();
  main=new BrowserWindow({show:false,width:1360,height:900});
  for(let index=0;index<2;index++) {
   const view=new BrowserView({webPreferences:{backgroundThrottling:false}});main.addBrowserView(view);view.setBounds({x:0,y:0,width:1360,height:900});
   const wc=view.webContents,id=wc.id;let destroyed=false;wc.once('destroyed',()=>{destroyed=true;});
   const opening=Date.now();
   await wc.loadURL(`${server.baseUrl}/v/legacy-desktop-fixture-123456789-a06-synthetic-16x16`);
   let state;const until=Date.now()+90000;
   do {
    await new Promise(resolve=>setTimeout(resolve,200));
    state=await wc.executeJavaScript(`(() => {const c=window.cornerstone,v=c?.cache.getVolumes()[0];return {frames:v?.framesLoaded||0,loaded:v?.loadStatus?.loaded||false,cache:c?.cache.getCacheSize()||0};})()`);
    if(index===0?state.frames>=30:state.loaded)break;
   }while(Date.now()<until);
   assert(index===0?state.frames>=30:state.loaded,'both openings must actually progress');
   main.removeBrowserView(view);
   const closing=Date.now();await shutdownLegacyViewer(wc);
   assert(destroyed&&wc.isDestroyed(),'old WebContents must be destroyed before next open');
   assert(!webContents.getAllWebContents().some(w=>w.id===id),'old viewer must be absent from Electron registry');
   runs.push({index,openMs:closing-opening,closeMs:Date.now()-closing,state,destroyed});
  }
  const journal=fs.readFileSync(path.join(app.getPath('userData'),'diagnostics/legacy-latest.jsonl'),'utf8');
  assert(journal.includes('viewer-close-complete'));
  fs.writeFileSync(path.join(root,'shutdown-test.json'),JSON.stringify({electron:process.versions.electron,runs},null,2));
 }catch(error){console.error(error);process.exitCode=1;}
 finally{main?.destroy();await server?.close();app.exit(process.exitCode||0);}
});
