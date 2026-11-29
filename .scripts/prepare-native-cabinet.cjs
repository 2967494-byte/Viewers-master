// Separate pilot cabinet/installer; never modify the installed Win10+ project.
const fs=require('node:fs'),path=require('node:path');
const repo=path.resolve(__dirname,'..'),source=path.join(repo,'tmp/windows-legacy-diagnostic-shutdown-20261119/app');
const root=path.join(repo,'tmp/windows-native-cabinet-20261120'),target=path.join(root,'app');
if(fs.existsSync(root))throw Error('Native cabinet stage already exists');
fs.mkdirSync(target,{recursive:true});
for(const name of ['electron','src','public','prepared-runtime','cpu-viewer','index.html','package.json','tsconfig.json','tsconfig.electron.json','vite.config.ts','electron-builder.win7.json'])fs.cpSync(path.join(source,name),path.join(target,name),{recursive:true});
for(const name of ['node_modules','electron-win7-dist'])fs.symlinkSync(fs.realpathSync(path.join(source,name)),path.join(target,name),'junction');
fs.cpSync(path.join(repo,'tmp/windows-shared-volume-ui/viewer-dist'),path.join(root,'viewer-dist'),{recursive:true});
const runtime=path.join(target,'native-runtime');fs.mkdirSync(path.join(runtime,'vendor'),{recursive:true});
for(const name of ['manifest','nodeCache','scalarFrame','localSeries','localServer','nativePlaneService'])fs.copyFileSync(path.join(repo,'shared/volume',name+'.cjs'),path.join(runtime,name+'.cjs'));
for(const name of ['native-cabinet-runtime','native-cabinet-worker'])fs.copyFileSync(path.join(__dirname,name+'.cjs'),path.join(runtime,name+'.cjs'));
fs.copyFileSync(path.join(repo,'tmp/shared-plane-native/planeWorker.exe'),path.join(runtime,'planeWorker.exe'));
fs.copyFileSync(path.join(target,'prepared-runtime/prepared-vendor/dicomParser.min.js'),path.join(runtime,'vendor/dicomParser.min.js'));
fs.copyFileSync(path.join(target,'prepared-runtime/prepared-vendor/dicom-parser-LICENSE.txt'),path.join(runtime,'vendor/dicom-parser-LICENSE.txt'));
fs.writeFileSync(path.join(target,'electron/nativeIntegration.ts'),`import fs from 'node:fs';
import path from 'node:path';
const local=path.join(__dirname,'../native-runtime/native-cabinet-runtime.cjs');
export const nativeRuntime=require(fs.existsSync(local)?local:path.join(process.resourcesPath,'native-runtime/native-cabinet-runtime.cjs'));
`);
function change(file,edit){const name=path.join(target,file);let value=fs.readFileSync(name,'utf8').replace(/\r\n/g,'\n');
  const replace=(from,to)=>{if(!value.includes(from)||value.indexOf(from)!==value.lastIndexOf(from))throw Error('Native cabinet patch mismatch '+file+': '+from);value=value.replace(from,to);};
  edit(replace,()=>value,next=>{value=next;});fs.writeFileSync(name,value);
}
change('electron/main.ts',(replace,get,set)=>{
  replace("import { shutdownLegacyViewer } from './legacyViewerShutdown';","import { shutdownLegacyViewer } from './legacyViewerShutdown';\nimport { nativeRuntime } from './nativeIntegration';");
  replace("import { resolveStudyAccess, startOhifLocalServer } from './ohifServer';","import { resolveStudyAccess, startOhifLocalServer, closeOhifLocalServer } from './ohifServer';");
  replace("app.commandLine.appendSwitch('disable-gpu-shader-disk-cache');", "app.setName('ORBITAL3D-Win7-8-Native-Test');\napp.setPath('userData',process.env.ORBITAL_NATIVE_TEST_PROFILE||path.join(app.getPath('appData'),'ORBITAL3D-Win7-8-Native-Test'));\napp.commandLine.appendSwitch('disable-gpu-shader-disk-cache');");
  replace('then(() => shutdownLegacyViewer(closing.view.webContents))','then(async () => { try { await shutdownLegacyViewer(closing.view.webContents); } finally { await closeOhifLocalServer(); } })');
  replace('    const viewOpts = {\n      webPreferences: {','    const viewOpts = {\n      webPreferences: {\n        backgroundThrottling: false,');
  replace("  ipcMain.on('app:ready', () => {", `  const pilotUpdate={state:'dev-disabled',currentVersion:app.getVersion(),channel:'win7',feedUrl:'',message:'Тестовая сборка: автообновление отключено'};
  ipcMain.handle('updater:get-status',()=>pilotUpdate);
  ipcMain.handle('updater:check',()=>pilotUpdate);
  ipcMain.handle('updater:install',()=>undefined);
  ipcMain.on('app:ready', () => {`);
  replace('    const local = studyIdOrRoute && getStudyBundle(studyIdOrRoute);',`    let local = studyIdOrRoute && getStudyBundle(studyIdOrRoute);
    if (studyIdOrRoute && !studyIdOrRoute.startsWith('/') && !studyIdOrRoute.startsWith('demo-') && !local) {
      pendingPreparedStudy=studyIdOrRoute;
      try { local=await downloadStudyToDisk(studyIdOrRoute,{},progress=>mainWindow?.webContents.send('studies:download-progress',progress)); }
      catch(error) { pendingPreparedStudy=null;throw error; }
    }`);
  replace("try { await prepareLocalStudy(getStudyDir(studyId), local, (completedFiles, totalFiles) => mainWindow?.webContents.send('studies:download-progress', {studyId, status:'preparing', completedFiles, totalFiles, downloadedBytes:local.totalBytes})); }",`try {
        await prepareLocalStudy(getStudyDir(studyId), local, (completedFiles, totalFiles) => mainWindow?.webContents.send('studies:download-progress', {studyId, status:'preparing', completedFiles, totalFiles, downloadedBytes:local.totalBytes}));
        const entry=await nativeRuntime.prepareNativeStudy(getStudyDir(studyId),local,(completedFiles:number,totalFiles:number)=>mainWindow?.webContents.send('studies:download-progress',{studyId,status:'preparing',completedFiles,totalFiles,downloadedBytes:local.totalBytes}));
        nativeRuntime.activateNativeStudy(entry);
      }`);
  set(get().replaceAll('await cancelPreparedStudy(getStudyDir(pending));','await cancelPreparedStudy(getStudyDir(pending));\n      await nativeRuntime.cancelNativePreparation(getStudyDir(pending));').replaceAll('await cancelPreparedStudy(getStudyDir(studyId));','await cancelPreparedStudy(getStudyDir(studyId));\n    await nativeRuntime.cancelNativePreparation(getStudyDir(studyId));').replaceAll('setupAutoUpdater(() => mainWindow);','// Pilot is pinned: no automatic updates.').replaceAll(' — переход на Canvas 2D',' — закройте исследование и повторите открытие'));
});
change('electron/studyManager.ts',(replace,get,set)=>{
  set("import { nativeRuntime } from './nativeIntegration';\n"+get());
  replace("    await prepareLocalStudy(studyDir, bundle, (completedFiles, totalFiles) => onProgress({studyId, status: 'preparing', completedFiles, totalFiles, downloadedBytes}));",`    await prepareLocalStudy(studyDir, bundle, (completedFiles, totalFiles) => onProgress({studyId, status: 'preparing', completedFiles, totalFiles, downloadedBytes}));
    await nativeRuntime.prepareNativeStudy(studyDir,bundle,(completedFiles:number,totalFiles:number)=>onProgress({studyId,status:'preparing',completedFiles,totalFiles,downloadedBytes}));`);
  replace('  void cancelPreparedStudy(getStudyDir(studyId));','  void cancelPreparedStudy(getStudyDir(studyId));\n  void nativeRuntime.cancelNativePreparation(getStudyDir(studyId));');
});
change('electron/ohifServer.ts',(replace,get,set)=>{
  set("import { nativeRuntime } from './nativeIntegration';\n"+get());
  replace("    path.join(__dirname, '../../viewer-dist'),","    path.join(__dirname, '../../viewer-dist'),");
  replace('  let boundPort = 0;','  let boundPort = 0;\n  const nativeResources=nativeRuntime.createServerResources(()=>`http://127.0.0.1:${boundPort}`);');
  replace("    const rawUrl = (req.url || '/3dviewer/').split('?')[0];", "    const rawUrl = (req.url || '/3dviewer/').split('?')[0];\n    if(rawUrl.startsWith('/3dviewer/desktop-volume/v1/')) {void nativeResources.routes(req,res);return;}");
  replace('      res.end(patched);',`      res.end(patched+';window.config.viewerIntegration.resolveUrl='+JSON.stringify(localResolveUrl)+';window.config.s3.endpoint='+JSON.stringify(localOrigin)+';window.config.desktopPreparedVolume={enabled:true,backend:"planes",downloadedStudy:true};window.config.s3.compressedOnly=true;');`);
  replace('  await new Promise<void>((resolve, reject) => {',`  const sockets=new Set<import('node:net').Socket>();
  server.on('connection',socket=>{sockets.add(socket);socket.once('close',()=>sockets.delete(socket));});
  await new Promise<void>((resolve, reject) => {`);
  replace('        server.close(() => resolve());',`        server.close(() => {void nativeResources.close().then(()=>resolve(),()=>resolve());});
        for(const socket of sockets)socket.destroy();`);
  set(get()+`\nexport async function closeOhifLocalServer():Promise<void>{await activeServer?.close();}\n`);
});
change('electron/legacyViewerShutdown.ts',(replace)=>{
  replace('    const core=window.cornerstone;',"    window.dispatchEvent(new Event('beforeunload'));\n    const core=window.cornerstone;");
  replace('    if (!core) return {ready:false};',"    if (!core) return {ready:false};\n    if(window.config?.desktopPreparedVolume?.backend==='planes')return {ready:true,native:true,cacheBefore:core.cache?.getCacheSize?.()};");
});
change('src/App.tsx',(replace,get,set)=>set(get().replaceAll('Декодируем данные:','Подготавливаем данные и объём:').replaceAll('Полный настольный просмотрщик · обычный графический режим','Новый просмотрщик · расчёт срезов на процессоре · тест')));
const pkgFile=path.join(target,'package.json'),pkg=JSON.parse(fs.readFileSync(pkgFile));pkg.version='0.1.8-native.1';pkg.description='ORBITAL 3D — Windows 7–8 native plane pilot';fs.writeFileSync(pkgFile,JSON.stringify(pkg,null,2));
const cfgFile=path.join(target,'electron-builder.win7.json'),cfg=JSON.parse(fs.readFileSync(cfgFile));
cfg.appId='ru.orbital3d.doctor.windows.legacy.nativepilot';cfg.productName='ORBITAL 3D (Win 7-8 Native Test)';cfg.artifactName='ORBITAL3D-Win7-8-Native-Pilot-${version}.${ext}';cfg.directories.output=path.join(root,'release');
cfg.extraResources=cfg.extraResources.map(item=>({...item,from:item.to==='ohif-dist'?path.join(root,'viewer-dist'):item.to==='prepared-runtime'?path.join(target,'prepared-runtime'):item.from}));
cfg.extraResources.push({from:runtime,to:'native-runtime'});cfg.publish=null;
fs.writeFileSync(cfgFile,JSON.stringify(cfg,null,2));console.log(target);
