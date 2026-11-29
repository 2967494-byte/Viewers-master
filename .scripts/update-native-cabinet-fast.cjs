// Upgrade only the isolated cabinet pilot. Retain its app ID/profile and caches.
const fs=require('node:fs'),path=require('node:path');
const repo=path.resolve(__dirname,'..'),app=path.join(repo,'tmp/windows-native-cabinet-20261120/app');
function edit(file,fn){const name=path.join(app,file);let text=fs.readFileSync(name,'utf8').replace(/\r\n/g,'\n');
 const replace=(from,to)=>{if(!text.includes(from))throw Error('Pilot update mismatch '+file+': '+from);text=text.replace(from,to);};fn(replace,()=>text,next=>{text=next;});fs.writeFileSync(name,text);}
const pkgFile=path.join(app,'package.json'),pkg=JSON.parse(fs.readFileSync(pkgFile));
if(pkg.version!=='0.1.8-native.1')throw Error('Expected first native pilot');
for(const name of ['nodeCache','scalarFrame'])fs.copyFileSync(path.join(repo,'shared/volume',name+'.cjs'),path.join(app,'native-runtime',name+'.cjs'));
for(const name of ['native-cabinet-runtime','native-cabinet-worker'])fs.copyFileSync(path.join(__dirname,name+'.cjs'),path.join(app,'native-runtime',name+'.cjs'));
edit('electron/studyManager.ts',(replace,get,set)=>{
 replace('  completedFiles: number;','  preparationPhase?: string;\n  completedFiles: number;');
 replace("status: 'preparing', completedFiles, totalFiles, downloadedBytes","status: 'preparing', preparationPhase:'decode', completedFiles, totalFiles, downloadedBytes");
 replace("(completedFiles:number,totalFiles:number)=>onProgress({studyId,status:'preparing',completedFiles,totalFiles,downloadedBytes})","(completedFiles:number,totalFiles:number,preparationPhase:string)=>onProgress({studyId,status:'preparing',preparationPhase,completedFiles,totalFiles,downloadedBytes})");
});
edit('electron/main.ts',(replace)=>{
 replace('    let local = studyIdOrRoute && getStudyBundle(studyIdOrRoute);',"    if(studyIdOrRoute)mainWindow.webContents.send('studies:download-progress',{studyId:studyIdOrRoute,status:'preparing',preparationPhase:'checking',completedFiles:0,totalFiles:0,downloadedBytes:0});\n    let local = studyIdOrRoute && getStudyBundle(studyIdOrRoute);");
 replace("status:'preparing', completedFiles, totalFiles, downloadedBytes:local.totalBytes","status:'preparing', preparationPhase:'decode', completedFiles, totalFiles, downloadedBytes:local.totalBytes");
 replace("(completedFiles:number,totalFiles:number)=>mainWindow?.webContents.send('studies:download-progress',{studyId,status:'preparing',completedFiles,totalFiles,downloadedBytes:local.totalBytes})","(completedFiles:number,totalFiles:number,preparationPhase:string)=>mainWindow?.webContents.send('studies:download-progress',{studyId,status:'preparing',preparationPhase,completedFiles,totalFiles,downloadedBytes:local.totalBytes})");
});
edit('src/App.tsx',(replace)=>{
 replace('export default function App() {',`function nativePreparationLabel(phase?:string){
  if(phase==='decode')return 'Распаковка DICOM';
  if(phase==='index')return 'Чтение параметров серии';
  if(phase==='volume')return 'Сборка файла объёма';
  if(phase==='verify')return 'Проверка готового объёма';
  return 'Проверка локальных данных';
}
export default function App() {`);
 replace('<p>Подготавливаем данные и объём: {downloadProgressMap[activeViewerStudy.id].completedFiles} из {downloadProgressMap[activeViewerStudy.id].totalFiles}</p>',"<p>{nativePreparationLabel(downloadProgressMap[activeViewerStudy.id].preparationPhase)}{downloadProgressMap[activeViewerStudy.id].totalFiles>0?<>: {downloadProgressMap[activeViewerStudy.id].completedFiles} из {downloadProgressMap[activeViewerStudy.id].totalFiles}</>:<>…</>}</p>");
 replace('value={downloadProgressMap[activeViewerStudy.id].completedFiles} max={downloadProgressMap[activeViewerStudy.id].totalFiles}', 'value={downloadProgressMap[activeViewerStudy.id].totalFiles>0?downloadProgressMap[activeViewerStudy.id].completedFiles:undefined} max={downloadProgressMap[activeViewerStudy.id].totalFiles||1}');
});
pkg.version='0.1.8-native.2';fs.writeFileSync(pkgFile,JSON.stringify(pkg,null,2));console.log('Updated isolated pilot to '+pkg.version);
