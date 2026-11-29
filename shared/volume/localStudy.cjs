'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const parser=require('dicom-parser'),dcmjs=require('dcmjs');
const {prepareScalarVolume,openScalarVolume}=require('./nodeCache.cjs');
const {selectVolumeEntries}=require('./localSeries.cjs');
const check=signal=>{if(signal?.aborted)throw Object.assign(Error('Подготовка отменена'),{name:'AbortError'});};

/** Local opt-in import. Sources are read-only; derived data lives in studiesRoot.
 * Initially supports regular, uncompressed, single-frame monochrome series.
 * Work must run off the Electron/UI thread. No complete volume is held in JS.
 */
async function importLocalStudy({sourceDirectory,studiesRoot,signal,onProgress=()=>{}}){
  sourceDirectory=await fs.promises.realpath(sourceDirectory);
  studiesRoot=path.resolve(studiesRoot);
  if(studiesRoot===sourceDirectory||studiesRoot.startsWith(sourceDirectory+path.sep)||sourceDirectory.startsWith(studiesRoot+path.sep))
    throw Error('Папка исходных файлов должна быть отдельно от тестового кэша');
  const files=[];
  async function walk(dir){
    for(const entry of await fs.promises.readdir(dir,{withFileTypes:true})){
      check(signal);const file=path.join(dir,entry.name);
      if(entry.isDirectory())await walk(file);
      else if(entry.isFile()&&/\.dcm$/i.test(entry.name))files.push(file);
    }
  }
  await walk(sourceDirectory);files.sort();
  if(!files.length)throw Error('В выбранной папке нет DICOM-файлов .dcm');
  const hash=crypto.createHash('sha256').update('orbital-local-original-v2');
  const entries=[];
  for(let i=0;i<files.length;i++){
    check(signal);const file=files[i],before=await fs.promises.stat(file),bytes=await fs.promises.readFile(file);
    const digest=crypto.createHash('sha256').update(bytes).digest('hex');
    const relative=path.relative(sourceDirectory,file);
    const ds=parser.parseDicom(bytes,{untilTag:'x7fe00010'});
    const vector=(tag,length)=>{const value=ds.string(tag)?.split('\\');return value?.length===length&&value.every(n=>n.trim()!==''&&Number.isFinite(Number(n)));};
    const header={seriesUID:ds.string('x0020000e'),samples:ds.uint16('x00280002'),photo:ds.string('x00280004'),
      frames:Number(ds.string('x00280008')||1),spatial:!!(vector('x00200032',3)&&vector('x00200037',6)),
      derived:(ds.string('x00080008')||'').split('\\').includes('DERIVED')};
    hash.update(JSON.stringify([relative,digest]));entries.push({file,size:before.size,mtimeMs:before.mtimeMs,digest,header});
    onProgress({phase:'checking',completed:i+1,total:files.length});
  }
  const selected=selectVolumeEntries(entries),auxiliaryFiles=entries.length-selected.length;
  const sourceIdentity=hash.digest('hex'),studyId='local-'+sourceIdentity.slice(0,32);
  await fs.promises.mkdir(studiesRoot,{recursive:true});
  const target=path.join(studiesRoot,studyId),cacheRoot=path.join(target,'_scalar');
  if(fs.existsSync(path.join(target,'bundle.json'))){
    const opened=await openScalarVolume(cacheRoot,sourceIdentity);
    try{return {studyId,studyDirectory:target,cacheRoot,sourceIdentity,seriesInstanceUID:opened.manifest.seriesInstanceUID,
      dimensions:opened.manifest.dimensions,auxiliaryFiles,reused:true};}finally{await opened.close();}
  }
  const staging=await fs.promises.mkdtemp(path.join(studiesRoot,'import-'));
  let published=false;
  try{
    const indexRoot='_viewer/local-original',pixelFiles=[],index=[],bundleFiles=[indexRoot+'/ohif_metadata.json'];let seriesUID;
    await fs.promises.mkdir(path.join(staging,indexRoot,'series'),{recursive:true});
    for(let i=0;i<selected.length;i++){
      check(signal);const entry=selected[i],bytes=await fs.promises.readFile(entry.file);
      if(crypto.createHash('sha256').update(bytes).digest('hex')!==entry.digest)throw Error('Исходный снимок изменился во время подготовки');
      const ds=parser.parseDicom(bytes,{untilTag:'x7fe00010'}),syntax=ds.string('x00020010');
      if(!['1.2.840.10008.1.2','1.2.840.10008.1.2.1'].includes(syntax))
        throw Error('Этот локальный импорт пока поддерживает только несжатый DICOM. Выберите распакованную серию.');
      const uid=ds.string('x0020000e');
      if(!uid||seriesUID&&seriesUID!==uid)throw Error('В папке несколько серий. Выберите папку одной серии КТ.');
      seriesUID=uid;
      const dataset=dcmjs.data.DicomMessage.readFile(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength));
      delete dataset.dict['7FE00010'];
      const name=String(i).padStart(6,'0')+'.dcm',relative='series/'+name;
      // Index contains metadata only; stored pixels and all source tags stay in
      // immutable copied DICOM files. Never rewrite patient geometry or UIDs.
      index.push({...dataset.dict,_url:relative});
      await fs.promises.writeFile(path.join(staging,indexRoot,relative),bytes,{flag:'wx'});
      pixelFiles.push(path.join(staging,indexRoot,relative));bundleFiles.push(indexRoot+'/'+relative);
      onProgress({phase:'indexing',completed:i+1,total:selected.length});
    }
    const prepared=await prepareScalarVolume({files:pixelFiles,sourceIdentity,cacheRoot:path.join(staging,'_scalar'),parser,signal,
      onProgress:(completed,total)=>onProgress({phase:'volume',completed,total})});
    await fs.promises.writeFile(path.join(staging,indexRoot,'ohif_metadata.json'),JSON.stringify(index));
    check(signal);
    await fs.promises.writeFile(path.join(staging,'bundle.json'),JSON.stringify({ready:true,studyId,sourceVersion:sourceIdentity,files:bundleFiles,retention:'pinned',localOriginal:true}));
    await fs.promises.rename(staging,target);published=true;
    return {studyId,studyDirectory:target,cacheRoot,sourceIdentity,seriesInstanceUID:prepared.manifest.seriesInstanceUID,
      dimensions:prepared.manifest.dimensions,auxiliaryFiles,reused:false};
  }finally{
    // Only our freshly-created, verified descendant may be removed.
    if(!published&&path.dirname(staging)===studiesRoot&&path.basename(staging).startsWith('import-'))await fs.promises.rm(staging,{recursive:true,force:true});
  }
}
module.exports={importLocalStudy};
