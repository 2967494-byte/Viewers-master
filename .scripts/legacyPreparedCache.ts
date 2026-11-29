import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Worker } from 'node:worker_threads';
type Bundle = {files:string[];sourceVersion:unknown;representationId?:string;generationId?:string};
const running = new Map<string, {worker?:Worker;cancelled:boolean;promise:Promise<void>}>();
const markers = new Map<string, {mtime:number;identity:string;files:Set<string>}>();
const identity = (bundle:Bundle) => crypto.createHash('sha256').update(JSON.stringify([1,bundle.sourceVersion,bundle.representationId,bundle.generationId,bundle.files])).digest('hex');
function inside(root:string,relative:string) {
  const resolved=path.resolve(root,relative);
  if(!resolved.startsWith(path.resolve(root)+path.sep) || relative.includes('\\') || relative.split('/').includes('..')) throw Error('Некорректный путь локального снимка');
  return resolved;
}
function folder(root:string) { return inside(root,'_prepared'); }
export function preparedStudyFile(root:string,relative:string,bundle:Bundle):string|null {
  try {
    if(!/\.dcm$/i.test(relative))return null;
    const markerPath=path.join(folder(root),'ready.json');
    const mtime=fs.statSync(markerPath).mtimeMs;
    let marker=markers.get(root);
    if(!marker || marker.mtime!==mtime) {
      const data=JSON.parse(fs.readFileSync(markerPath,'utf8'));
      marker={mtime,identity:data.identity,files:new Set<string>(data.files)};
      markers.set(root,marker);
    }
    if(marker.identity!==identity(bundle) || !marker.files.has(relative))return null;
    const target=inside(folder(root),relative);
    return fs.existsSync(target)?target:null;
  } catch {return null;}
}
export async function cancelPreparedStudy(root:string) {
  const active=running.get(path.resolve(root));
  if(active){active.cancelled=true;await active.worker?.terminate();await active.promise.catch(()=>{});}
}
export async function prepareLocalStudy(root:string,bundle:Bundle,progress:(completed:number,total:number)=>void):Promise<void> {
  root=path.resolve(root);
  const current=running.get(root);if(current)return current.promise;
  const files=bundle.files.filter(file=>/\.dcm$/i.test(file));
  if(!files.length)throw Error('В скачанном исследовании нет DICOM-файлов');
  if(files.every(file=>preparedStudyFile(root,file,bundle))) {progress(files.length,files.length);return;}
  const task:{worker?:Worker;cancelled:boolean;promise:Promise<void>}={cancelled:false,promise:Promise.resolve()};
  const run=async()=>{
    const target=folder(root);
    markers.delete(root);
    // Verified descendant of this study; this directory contains derived data only.
    await fs.promises.rm(target,{recursive:true,force:true});
    await fs.promises.mkdir(target,{recursive:true});
    if(task.cancelled)throw Error('Подготовка исследования прервана');
    progress(0,files.length);
    const worker=new Worker(path.join(__dirname,'legacyPreparedWorker.cjs'),{workerData:{files:files.map(file=>({input:inside(root,file),output:inside(target,file)}))}});
    task.worker=worker;
    await new Promise<void>((resolve,reject)=>{
    let done=false;
    worker.on('message',message=>{
      if(message.error){reject(Error(message.error));return;}
      if(message.ready){done=true;return;}
      progress(message.completed,message.total);
    });
    worker.on('error',reject);
    worker.on('exit',code=>{
      if(code!==0 || !done || task.cancelled){reject(Error('Подготовка исследования прервана'));return;}
      fs.promises.writeFile(path.join(target,'ready.json.partial'),JSON.stringify({identity:identity(bundle),files}))
        .then(()=>fs.promises.rename(path.join(target,'ready.json.partial'),path.join(target,'ready.json'))).then(()=>resolve(),reject);
    });
    });
  };
  task.promise=Promise.resolve().then(run);
  running.set(root,task);
  try {await task.promise;}
  finally {running.delete(root);}
}
