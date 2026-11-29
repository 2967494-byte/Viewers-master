// Interactive, synthetic-only local preview. Never uses the installed app profile.
const {app,BrowserWindow,dialog}=require('electron');
const fs=require('node:fs'),path=require('node:path');
const repo=path.resolve(__dirname,'..');
const root=path.join(repo,'tmp/windows-shared-volume-ui');
const profile=path.join(root,'profiles','interactive-native-'+process.versions.electron);
const studies=path.join(repo,'tmp/windows-legacy-diagnostic-prepared-20261119/desktop-probe-v3-user-data/Studies');
process.env.ORBITAL_VOLUME_BACKEND='planes';
fs.mkdirSync(profile,{recursive:true});
app.setPath('userData',profile);
let window,server,stopping=false;
async function stop(){
  if(stopping)return;stopping=true;
  await server?.close();app.quit();
}
app.on('window-all-closed',()=>{void stop();});
app.whenReady().then(async()=>{
  for(const file of [path.join(root,'viewer-dist/index.html'),path.join(repo,'tmp/shared-plane-native/planeWorker.exe'),
    path.join(repo,'tmp/shared-volume-large/current.json'),studies]){
    if(!fs.existsSync(file))throw Error('Не найден компонент тестовой сборки: '+file);
  }
  const localStudies=path.join(profile,'Studies');
  if(!fs.existsSync(localStudies))fs.symlinkSync(studies,localStudies,'junction');
  server=await require(path.join(root,'app/dist-electron/ohifServer.js')).startOhifLocalServer();
  window=new BrowserWindow({show:false,width:1440,height:1000,
    title:'ORBITAL 3D — локальный тест, искусственный объём',
    webPreferences:{backgroundThrottling:false,nodeIntegration:false,contextIsolation:true}});
  window.setMenuBarVisibility(false);
  window.once('ready-to-show',()=>{window.maximize();window.show();});
  await window.loadURL(server.baseUrl+'/v/legacy-desktop-fixture-123456789-a06-synthetic-16x16');
}).catch(async error=>{
  dialog.showErrorBox('Локальная тестовая сборка',String(error.stack||error));
  await stop();
});
