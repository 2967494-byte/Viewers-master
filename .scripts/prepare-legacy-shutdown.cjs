// Clone only local source/build assets; do not modify the tested 0.1.6 candidate.
const fs=require('node:fs'),path=require('node:path');
const repo=path.resolve(__dirname,'..'),previous=path.join(repo,'tmp/windows-legacy-diagnostic-prepared-20261119');
const root=path.join(repo,'tmp/windows-legacy-diagnostic-shutdown-20261119'),target=path.join(root,'app');
if(fs.existsSync(root))throw Error('Shutdown stage already exists');
fs.mkdirSync(target,{recursive:true});
for(const name of ['electron','src','public','prepared-runtime','cpu-viewer','index.html','package.json','tsconfig.json','tsconfig.electron.json','vite.config.ts','electron-builder.win7.json'])fs.cpSync(path.join(previous,'app',name),path.join(target,name),{recursive:true});
for(const name of ['node_modules','electron-win7-dist'])fs.symlinkSync(fs.realpathSync(path.join(previous,'app',name)),path.join(target,name),'junction');
fs.cpSync(path.join(previous,'viewer-dist'),path.join(root,'viewer-dist'),{recursive:true});
fs.copyFileSync(path.join(previous,'source-baseline.json'),path.join(root,'source-baseline.json'));
fs.copyFileSync(path.join(__dirname,'legacyViewerShutdown.ts'),path.join(target,'electron/legacyViewerShutdown.ts'));
fs.copyFileSync(path.join(__dirname,'legacyLocalFileMetrics.ts'),path.join(target,'electron/legacyLocalFileMetrics.ts'));
const serverFile=path.join(target,'electron/ohifServer.ts');
let serverSource=fs.readFileSync(serverFile,'utf8');
serverSource="import { serveMeasuredLocalImage } from './legacyLocalFileMetrics';\n"+serverSource;
const streamBlock="      const stream = fs.createReadStream(targetFile);\n      stream.on('error', () => res.destroy());\n      stream.pipe(res);";
if(!serverSource.includes(streamBlock))throw Error('Local stream metrics patch mismatch');
serverSource=serverSource.replace(streamBlock,"      serveMeasuredLocalImage(targetFile, res);");
fs.writeFileSync(serverFile,serverSource);
const file=path.join(target,'electron/main.ts');let source=fs.readFileSync(file,'utf8');
function patch(from,to){if(!source.includes(from)||source.indexOf(from)!==source.lastIndexOf(from))throw Error('Shutdown patch mismatch '+from);source=source.replace(from,to);}
patch("import * as ElectronNamespace from 'electron';","import * as ElectronNamespace from 'electron';\nimport { shutdownLegacyViewer } from './legacyViewerShutdown';");
patch('function closeEmbeddedViewer(): void {\n  if (!viewerHandle) return;',`let viewerCloseTask: Promise<void> = Promise.resolve();
function closeEmbeddedViewer(): Promise<void> {
  if (!viewerHandle) return viewerCloseTask;
  const closing = viewerHandle;
  viewerHandle = null;
  currentOpenStudyId = null;`);
const a=source.indexOf('  if (mainWindow && !mainWindow.isDestroyed()) {',source.indexOf('function closeEmbeddedViewer'));
const b=source.indexOf('\nfunction toPublicAuthState',a);
if(a<0||b<0)throw Error('Shutdown block not found');
source=source.slice(0,a)+source.slice(a,b).replaceAll('viewerHandle.kind','closing.kind').replaceAll('viewerHandle.view','closing.view').replace(/  try \{[\s\S]*?  currentOpenStudyId = null;\n\}/,`  viewerCloseTask = viewerCloseTask.catch(() => {}).then(() => shutdownLegacyViewer(closing.view.webContents));
  // Event callbacks also initiate teardown without awaiting it. Keep rejection
  // handled while the next opening still awaits the original barrier.
  void viewerCloseTask.catch(error => legacyDiagnostic('viewer-close-failed', {message:String(error)}));
  return viewerCloseTask;
}`)+source.slice(b);
patch("    const local = studyIdOrRoute && getStudyBundle(studyIdOrRoute);", "    await closeEmbeddedViewer();\n    const local = studyIdOrRoute && getStudyBundle(studyIdOrRoute);");
patch('    const server = await startOhifLocalServer();\n    closeEmbeddedViewer();', '    const server = await startOhifLocalServer();\n    await closeEmbeddedViewer();');
patch("  ipcMain.handle('viewer:open', async (_event, studyIdOrRoute?: string) => {\n    return openEmbeddedViewer(studyIdOrRoute);\n  });", `  let openingTask: ReturnType<typeof openEmbeddedViewer> | null = null;
  ipcMain.handle('viewer:open', async (_event, studyIdOrRoute?: string) => {
    if (openingTask) return openingTask;
    openingTask = openEmbeddedViewer(studyIdOrRoute);
    try { return await openingTask; } finally { openingTask = null; }
  });`);
patch("    closeEmbeddedViewer();\n  });\n\n  createSplashWindow();", "    await closeEmbeddedViewer();\n  });\n\n  createSplashWindow();");
patch('    if (currentOpenStudyId === studyId) closeEmbeddedViewer();','    if (currentOpenStudyId === studyId) await closeEmbeddedViewer();');
fs.writeFileSync(file,source);
const pkgFile=path.join(target,'package.json'),pkg=JSON.parse(fs.readFileSync(pkgFile));pkg.version='0.1.7';fs.writeFileSync(pkgFile,JSON.stringify(pkg,null,2));
const cfgFile=path.join(target,'electron-builder.win7.json'),cfg=JSON.parse(fs.readFileSync(cfgFile));
cfg.extraResources=cfg.extraResources.map(item=>({...item,from:item.to==='ohif-dist'?path.join(root,'viewer-dist'):item.to==='prepared-runtime'?path.join(target,'prepared-runtime'):item.from}));fs.writeFileSync(cfgFile,JSON.stringify(cfg,null,2));
console.log(target);
