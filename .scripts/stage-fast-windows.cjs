const fs=require('node:fs'),path=require('node:path');
const repo=path.resolve(__dirname,'..'),source='C:/Users/Matvey/Documents/Projects/orbital_win_doc';
const root=path.join(repo,'tmp/windows10-fast-unpack-20261120'),app=path.join(root,'app');
if(fs.existsSync(root))throw Error('Stage already exists');fs.mkdirSync(app,{recursive:true});
for(const name of ['electron','src','public','cpu-viewer','index.html','package.json','tsconfig.json','tsconfig.electron.json','vite.config.ts'])fs.cpSync(path.join(source,name),path.join(app,name),{recursive:true});
fs.symlinkSync(fs.realpathSync(path.join(source,'node_modules')),path.join(app,'node_modules'),'junction');
const legacy=path.join(repo,'tmp/windows-native-cabinet-20261120/app');
fs.copyFileSync(path.join(legacy,'electron/legacyPreparedCache.ts'),path.join(app,'electron/legacyPreparedCache.ts'));
function edit(file,from,to){const name=path.join(app,file),text=fs.readFileSync(name,'utf8').replace(/\r\n/g,'\n');if(!text.includes(from))throw Error('Patch mismatch '+file+': '+from);fs.writeFileSync(name,text.replace(from,to));}
edit('electron/main.ts',"import fs from 'node:fs';","import { prepareLocalStudy, cancelPreparedStudy } from './legacyPreparedCache';\nimport fs from 'node:fs';");
edit('electron/main.ts',"const VIEWER_TOP_OFFSET = 36;",`if(process.env.ORBITAL_FAST_TEST_PROFILE)app.setPath('userData',process.env.ORBITAL_FAST_TEST_PROFILE);
let viewerRequest=0;let pendingPreparedStudy:string|null=null;
const VIEWER_TOP_OFFSET = 36;`);
edit('electron/main.ts','function closeEmbeddedViewer(): void {',`function closeEmbeddedViewer(): void {
  viewerRequest++;const pending=pendingPreparedStudy;pendingPreparedStudy=null;
  if(pending)void cancelPreparedStudy(getStudyDir(pending));`);
edit('electron/main.ts',"    const server = await startOhifLocalServer();\n    closeEmbeddedViewer();",`    closeEmbeddedViewer();const request=viewerRequest;
    const local=studyIdOrRoute&&getStudyBundle(studyIdOrRoute);
    if(local&&studyIdOrRoute){
      const studyId=studyIdOrRoute;pendingPreparedStudy=studyId;
      try{await prepareLocalStudy(getStudyDir(studyId),local,(completedFiles,totalFiles)=>mainWindow?.webContents.send('studies:download-progress',{studyId,status:'preparing',completedFiles,totalFiles,downloadedBytes:local.totalBytes}));}
      finally{if(pendingPreparedStudy===studyId)pendingPreparedStudy=null;}
      if(request!==viewerRequest)throw Error('Открытие исследования отменено');
      mainWindow.webContents.send('studies:download-progress',{studyId,status:'ready',completedFiles:local.fileCount,totalFiles:local.fileCount,downloadedBytes:local.totalBytes});
    }
    const server = await startOhifLocalServer();
    if(request!==viewerRequest)throw Error('Открытие исследования отменено');`);
edit('electron/main.ts',"  ipcMain.handle('studies:delete-local', (_event, studyId: string) => {",`  ipcMain.handle('studies:delete-local', async (_event, studyId: string) => {
    if(currentOpenStudyId===studyId||pendingPreparedStudy===studyId)closeEmbeddedViewer();
    await cancelPreparedStudy(getStudyDir(studyId));`);
// A pinned local test must not replace itself with the published version.
const main=path.join(app,'electron/main.ts');let mainText=fs.readFileSync(main,'utf8').replaceAll('setupAutoUpdater(() => mainWindow);','// Fast unpack pilot: automatic updates disabled.');
mainText=mainText.replace("  ipcMain.on('app:ready', () => {",`  const pilotUpdate={state:'dev-disabled',currentVersion:app.getVersion(),channel:'win10',feedUrl:'',message:'Тест ускоренной распаковки'};
  ipcMain.handle('updater:get-status',()=>pilotUpdate);ipcMain.handle('updater:check',()=>pilotUpdate);ipcMain.handle('updater:install',()=>undefined);
  ipcMain.on('app:ready', () => {`);fs.writeFileSync(main,mainText);
edit('electron/studyManager.ts',"import { app } from 'electron';","import { prepareLocalStudy, cancelPreparedStudy } from './legacyPreparedCache';\nimport { app } from 'electron';");
edit('electron/studyManager.ts',"status: 'fetching_urls' | 'downloading' | 'ready' | 'error' | 'cancelled';","status: 'fetching_urls' | 'downloading' | 'preparing' | 'ready' | 'error' | 'cancelled';");
edit('electron/studyManager.ts','export function cancelStudyDownload(studyId: string): void {','export function cancelStudyDownload(studyId: string): void {\n  void cancelPreparedStudy(getStudyDir(studyId));');
edit('electron/studyManager.ts','    pinPanoramaCache(studyId);',`    pinPanoramaCache(studyId);
    await prepareLocalStudy(studyDir,bundle,(completedFiles,totalFiles)=>onProgress({studyId,status:'preparing',completedFiles,totalFiles,downloadedBytes}));`);
edit('electron/ohifServer.ts',"import fs from 'node:fs';","import { preparedStudyFile } from './legacyPreparedCache';\nimport fs from 'node:fs';");
edit('electron/ohifServer.ts','    const targetFile = path.resolve(studyRoot, fileRel);',`    const localBundle=getStudyBundle(studyId);
    const targetFile = (localBundle&&preparedStudyFile(studyRoot,fileRel,localBundle))||path.resolve(studyRoot,fileRel);`);
edit('electron/ohifServer.ts','targetFile.startsWith(studyRoot)','targetFile.startsWith(studyRoot+path.sep)');
edit('src/App.tsx',`        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="window-titlebar">`,`        </div>
        {downloadProgressMap[activeViewerStudy.id]?.status==='preparing'&&<div style={{padding:48,color:'#d6dcf0',maxWidth:600,margin:'15vh auto'}}>
          <h2>Подготовка исследования</h2><p>Распаковка DICOM: {downloadProgressMap[activeViewerStudy.id].completedFiles} из {downloadProgressMap[activeViewerStudy.id].totalFiles}</p>
          <progress style={{width:'100%',accentColor:'#9333ea'}} value={downloadProgressMap[activeViewerStudy.id].completedFiles} max={downloadProgressMap[activeViewerStudy.id].totalFiles||1}/>
        </div>}
      </div>
    );
  }

  return (
    <div>
      <div className="window-titlebar">`);
edit('src/components/PatientDetailView.tsx',"downloadProgress.status === 'downloading'","(downloadProgress.status === 'downloading'||downloadProgress.status === 'preparing')");
edit('src/components/PatientDetailView.tsx','Скачивание на ПК: {downloadProgress.completedFiles}',"{downloadProgress.status==='preparing'?'Распаковка DICOM':'Скачивание на ПК'}: {downloadProgress.completedFiles}");
const pkg=JSON.parse(fs.readFileSync(path.join(app,'package.json')));pkg.version='0.1.1-fast.1';pkg.build.publish=null;pkg.build.nsis.runAfterFinish=false;pkg.build.directories.output=path.join(root,'release');pkg.build.artifactName='ORBITAL3D-Win10-Fast-Unpack-${version}.${ext}';
pkg.build.extraResources=pkg.build.extraResources.map(r=>({...r,from:r.to==='ohif-dist'?path.join(repo,'platform/app/dist'):r.from}));pkg.build.extraResources.push({from:'prepared-runtime',to:'prepared-runtime'});
fs.writeFileSync(path.join(app,'package.json'),JSON.stringify(pkg,null,2));
fs.cpSync(path.join(legacy,'prepared-runtime'),path.join(app,'prepared-runtime'),{recursive:true});
console.log(app);
