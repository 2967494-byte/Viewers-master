import {frames,requiredBricks} from './geometry.mjs';
import {BrickRenderer} from './renderer.mjs';
const $=id=>document.getElementById(id),canvas=$('view'),status=$('status'),started=performance.now();
const metrics={fetches:0,networkBytes:0,peakInflightBytes:0,readyMs:null,lastNavigationMs:0,errors:[],cancelled:0};
let renderer,manifest,state,worker,activeController,generation=0,token=0,disposed=false;
const pending=new Map();
const waiting=[];
function pump(){
 while(pending.size<8&&waiting.length){
  const job=waiting.shift();if(job.signal.aborted){job.cleanup();job.reject(new DOMException('Cancelled','AbortError'));continue;}
  pending.set(job.key,job);metrics.peakInflightBytes=Math.max(metrics.peakInflightBytes,pending.size*32**3*2);
  worker.postMessage({id:job.id,token:job.key});
 }
}
function request(id,signal){
 return new Promise((resolve,reject)=>{
  const key=++token,abort=()=>{
   const index=waiting.findIndex(job=>job.key===key);
   if(index>=0){const job=waiting.splice(index,1)[0];job.cleanup();reject(new DOMException('Cancelled','AbortError'));}
   else worker.postMessage({cancel:true,token:key});
  };
  signal.addEventListener('abort',abort,{once:true});
  waiting.push({id,key,resolve,reject,signal,cleanup:()=>signal.removeEventListener('abort',abort)});pump();
 });
}
function report(){
 $('metrics').textContent=manifest?`${manifest.dimensions.join(' × ')} · исходный объём ${(manifest.rawVolumeBytes/1024**2).toFixed(1)} МиБ\nКэш GPU: ${(renderer.gpuBytes/1024**2).toFixed(1)} МиБ · блоков ${renderer.cache.size} / ${renderer.capacity} · выгружено ${renderer.evictions}\nПолучено ${(metrics.networkBytes/1024**2).toFixed(1)} МиБ · запросов ${metrics.fetches} · первый готовый показ ${metrics.readyMs===null?'…':(metrics.readyMs/1000).toFixed(2)+' с'}\nПоследняя навигация ${(metrics.lastNavigationMs/1000).toFixed(2)} с · до 8 запросов одновременно · распакованный блок 64 КиБ`:'Подготовка…';
}
async function update(){
 if(disposed||!renderer)return;
 const attempt=++generation;activeController?.abort();const controller=activeController=new AbortController(),begin=performance.now();
 state.planes=frames(state.angles);const wanted=requiredBricks(manifest,state.center,state.planes),pinned=new Set(wanted.map(b=>b.id));
 if(wanted.length>renderer.capacity){status.textContent=`Плоскостям нужно ${wanted.length} блоков, кэш вмещает ${renderer.capacity}. Лимит не повышался.`;metrics.errors.push('working-set-overflow');return;}
 wanted.forEach(b=>renderer.touch(b.id));const queue=wanted.filter(b=>!renderer.has(b.id));
 status.textContent=`Подгружаем исходные данные: ${wanted.length-queue.length} / ${wanted.length} блоков`;renderer.draw(state);report();
 let next=0,complete=wanted.length-queue.length;
 try{
  await Promise.all(Array.from({length:Math.min(8,queue.length)},async()=>{
   while(next<queue.length){
    if(controller.signal.aborted)throw new DOMException('Cancelled','AbortError');
    const item=queue[next++],raw=await request(item.id,controller.signal);
    if(controller.signal.aborted||attempt!==generation)throw new DOMException('Cancelled','AbortError');
    renderer.upload(item,raw,pinned);complete++;
    if(complete%16===0){status.textContent=`Подгружаем исходные данные: ${complete} / ${wanted.length} блоков`;renderer.draw(state);report();}
   }
  }));
  if(attempt!==generation)return;
  renderer.draw(state);metrics.lastNavigationMs=performance.now()-begin;metrics.readyMs??=performance.now()-started;
  status.textContent='Все три среза готовы · исходное разрешение';report();
  window.dispatchEvent(new CustomEvent('bricked-ready'));
 }catch(error){
  if(controller.signal.aborted||error.name==='AbortError'){metrics.cancelled++;return;}
  controller.abort();metrics.errors.push(String(error));status.textContent='Ошибка: '+error;report();
 }
}
function controls(){
 for(const [i,id] of ['x','y','z'].entries()){
  $(id).max=manifest.dimensions[i]-1;$(id).value=(manifest.dimensions[i]-1)/2;
  $(id).oninput=()=>{state.center[i]=Number($(id).value)*manifest.spacing[i];void update();};
 }
 for(const [i,id] of ['rx','ry','rz'].entries()){$(id).value=state.angles[i];$(id+'v').value=state.angles[i]+'°';$(id).oninput=()=>{state.angles[i]=Number($(id).value);$(id+'v').value=$(id).value+'°';void update();};}
 for(const id of ['ww','wc'])$(id).oninput=()=>{state[id]=Number($(id).value);renderer.draw(state);};
 $('reset').onclick=()=>{state.center=manifest.dimensions.map((n,i)=>(n-1)/2*manifest.spacing[i]);state.angles=[0,0,0];controls();void update();};
 canvas.onwheel=event=>{
  event.preventDefault();const index=Math.min(2,Math.floor((event.clientX-canvas.getBoundingClientRect().left)/canvas.clientWidth*3)),normal=state.planes[index].n,step=Math.min(...manifest.spacing);
  state.center=state.center.map((v,i)=>Math.max(0,Math.min((manifest.dimensions[i]-1)*manifest.spacing[i],v+Math.sign(event.deltaY)*normal[i]*step)));
  ['x','y','z'].forEach((id,i)=>$(id).value=state.center[i]/manifest.spacing[i]);void update();
 };
 canvas.onclick=event=>{
  const rect=canvas.getBoundingClientRect(),index=Math.min(2,Math.floor((event.clientX-rect.left)/rect.width*3)),plane=state.planes[index];
  const x=((event.clientX-rect.left)/(rect.width/3)-index)*2-1,y=1-(event.clientY-rect.top)/rect.height*2;
  state.center=state.center.map((v,i)=>Math.max(0,Math.min((manifest.dimensions[i]-1)*manifest.spacing[i],v+plane.r[i]*x*plane.halfSize[0]+plane.u[i]*y*plane.halfSize[1])));
  ['x','y','z'].forEach((id,i)=>$(id).value=state.center[i]/manifest.spacing[i]);void update();
 };
}
function dispose(){
 disposed=true;generation++;activeController?.abort();worker?.terminate();
  pending.forEach(p=>{p.cleanup();p.reject(new DOMException('Cancelled','AbortError'));});pending.clear();waiting.splice(0).forEach(p=>{p.cleanup();p.reject(new DOMException('Cancelled','AbortError'));});renderer?.dispose();
 status.textContent='Ресурсы освобождены. Для повторного открытия обновите страницу.';report();
}
$('release').onclick=dispose;window.addEventListener('pagehide',dispose);window.addEventListener('resize',()=>{if(!disposed&&state)renderer.draw(state);});
try{
 manifest=await (await fetch('/manifest.json')).json();
 if(manifest.schema!=='orbital.web-bricks'||manifest.brickSize!==32)throw Error('Неподдерживаемый формат блоков');
 state={center:manifest.dimensions.map((n,i)=>(n-1)/2*manifest.spacing[i]),angles:[0,0,0],planes:frames([0,0,0]),ww:3000,wc:500};
 renderer=new BrickRenderer(canvas,manifest,256);worker=new Worker('/worker.mjs',{type:'module'});
 worker.onerror=event=>{const message=event.message||'Ошибка фоновой загрузки блоков';metrics.errors.push(message);dispose();status.textContent=message;};
 worker.onmessage=({data})=>{
  const p=pending.get(data.token);if(!p)return;pending.delete(data.token);p.cleanup();pump();
  if(p.signal.aborted||data.aborted){p.reject(new DOMException('Cancelled','AbortError'));return;}
  if(data.error){p.reject(Error(data.error));return;}
  metrics.fetches++;metrics.networkBytes+=data.bytes;p.resolve(data.raw);
 };
 canvas.addEventListener('webglcontextlost',event=>{event.preventDefault();metrics.errors.push('context-lost');dispose();status.textContent='Браузер потерял графический контекст';});
 controls();
 window.bricked={manifest,renderer,state,metrics,update,dispose,stats:()=>({gpuBytes:renderer.gpuBytes,resident:renderer.cache.size,capacity:renderer.capacity,pending:pending.size,...metrics})};
 await update();
}catch(error){metrics.errors.push(String(error));status.textContent='Не удалось запустить прототип: '+error;}
