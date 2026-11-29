const {app,BrowserWindow,BrowserView,webContents}=require('electron');
const fs=require('fs'),path=require('path');
const output=path.resolve(__dirname,'../tmp/windows-legacy-diagnostic-prepared-20261119/lifecycle-probe.json');
app.setPath('userData',path.dirname(output)+'/lifecycle-probe-user-data');
app.whenReady().then(async()=>{
 const window=new BrowserWindow({show:false});
 const view=new BrowserView({webPreferences:{backgroundThrottling:false}});
 window.addBrowserView(view);
 await view.webContents.loadURL('data:text/html,<canvas></canvas>');
 const wc=view.webContents;
 const result={electron:process.versions.electron,close:typeof wc.close,destroy:typeof wc.destroy,stop:typeof wc.stop,idsBefore:webContents.getAllWebContents().map(w=>w.id)};
 let destroyed=false;wc.once('destroyed',()=>{destroyed=true;});
 window.removeBrowserView(view);
 wc.stop();
 if(typeof wc.destroy==='function')wc.destroy();else wc.close();
 await new Promise(resolve=>setTimeout(resolve,300));
 Object.assign(result,{destroyedEvent:destroyed,isDestroyed:wc.isDestroyed(),idsAfter:webContents.getAllWebContents().map(w=>w.id)});
 fs.writeFileSync(output,JSON.stringify(result,null,2));window.destroy();app.quit();
}).catch(error=>{console.error(error);app.exit(1);});
