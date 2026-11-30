import { recordViewerEvent } from './orbitalViewerDiagnostics';
import { getOrbitalCpuDecodeBudget } from './orbitalDecodeBudget';

export type ViewerBackend = 'gpu' | 'cpu';
export const VIEWER_BACKEND_KEY = 'orbital:web-viewer-backend:v1';
let selected: ViewerBackend = 'gpu';
let switching = false;
let launchUrl: string | null = null;
export const STUDY_BACKEND_KEY='orbital:web-study-backends:v2';
export const GPU_INFLIGHT_KEY='orbital:web-gpu-inflight:v1';
const TTL=24*60*60*1000;
const INFLIGHT_HEARTBEAT_MS=1500;
const INFLIGHT_STALE_MS=5000;
const INFLIGHT_MAX_AGE_MS=30*60*1000;
let studyKey:string|null=null, runtimeConfig:any=null, volumeSupported=true;
let inflightTimer:ReturnType<typeof setInterval>|null=null, inflightStudyKey:string|null=null, inflightListenersBound=false;
const cpuWorkers = () => (typeof navigator === 'undefined' ? 1 : getOrbitalCpuDecodeBudget().decoders);
const applyCpu=(config:any)=>{
  if(!config)return;
  config.desktopPreparedVolume={enabled:true,backend:'web-cpu'};
  config.maxNumberOfWebWorkers=cpuWorkers();config.showCPUFallbackMessage=false;
  config.useCPURendering=!volumeSupported;
};
function rememberedStudies(){
  try{const data=JSON.parse(localStorage.getItem(STUDY_BACKEND_KEY)||'{}');
    return Object.fromEntries(Object.entries(data).filter(([k,v])=>/^[a-f0-9]{64}$/.test(k)&&typeof v==='number'&&v>Date.now()-TTL&&v<=Date.now()));
  }catch{return {};}
}
function readInflight(now=Date.now()){
  try{const data=JSON.parse(localStorage.getItem(GPU_INFLIGHT_KEY)||'{}');
    return Object.fromEntries(Object.entries(data).filter(([k,v])=>/^[a-f0-9]{64}$/.test(k)&&typeof v==='number'&&v>now-INFLIGHT_MAX_AGE_MS&&v<=now));
  }catch{return {};}
}
function writeInflightEntry(key:string,at:number){
  try{
    const entries=readInflight(at);
    entries[key]=at;
    localStorage.setItem(GPU_INFLIGHT_KEY,JSON.stringify(Object.fromEntries(Object.entries(entries).sort((a,b)=>Number(b[1])-Number(a[1])).slice(0,16))));
  }catch(_error){}
}
export function clearGpuStudyInflight(targetKey:string|null=inflightStudyKey){
  if(inflightTimer!==null&&(!targetKey||targetKey===inflightStudyKey)){
    clearInterval(inflightTimer);inflightTimer=null;
  }
  if(!targetKey||targetKey===inflightStudyKey)inflightStudyKey=null;
  if(!targetKey)return;
  try{
    const entries=readInflight();
    if(targetKey in entries){
      delete entries[targetKey];
      localStorage.setItem(GPU_INFLIGHT_KEY,JSON.stringify(entries));
    }
  }catch(_error){}
}
function bindInflightListeners(){
  if(inflightListenersBound||typeof window==='undefined'||typeof window.addEventListener!=='function')return;
  inflightListenersBound=true;
  const clear=()=>clearGpuStudyInflight();
  for(const ev of ['pagehide','beforeunload','orbital:release-study-resources','orbital:viewer-backend-switch','orbital:gpu-study-settled']){
    window.addEventListener(ev,clear);
  }
}
/** Record an active GPU load heartbeat so a sudden OOM tab kill promotes to web-cpu on retry. */
export function markGpuStudyInflight(now=Date.now()){
  if(selected!=='gpu'||!studyKey||switching)return;
  bindInflightListeners();
  const key=studyKey;
  if(inflightTimer!==null){clearInterval(inflightTimer);inflightTimer=null;}
  inflightStudyKey=key;
  writeInflightEntry(key,now);
  inflightTimer=setInterval(()=>{
    if(selected!=='gpu'||switching||inflightStudyKey!==key){clearGpuStudyInflight(key);return;}
    writeInflightEntry(key,Date.now());
  },INFLIGHT_HEARTBEAT_MS);
}
/** Scope to the source revision, never to a patient name or access token. */
export async function activateStudyBackend(identity:string){
  clearGpuStudyInflight();
  studyKey=null;
  try{const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(identity));
    studyKey=Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,'0')).join('');
  }catch(_error){} // Storage/hashing failure must not stop opening a study.
  if(selected==='gpu'&&studyKey){
    const inflightAt=readInflight()[studyKey];
    if(typeof inflightAt==='number'&&Date.now()-inflightAt>=INFLIGHT_STALE_MS){
      clearGpuStudyInflight(studyKey);
      saveViewerBackend('cpu','previous-gpu-oom');
    }
  }
  if(selected==='gpu'&&studyKey&&rememberedStudies()[studyKey]){
    selected='cpu';applyCpu(runtimeConfig);if((window as any).config)applyCpu((window as any).config);
  }
  return selected;
}
export const subscribeViewerBackendSwitch=(listener:()=>void)=>{
  window.addEventListener('orbital:viewer-backend-switch',listener);
  return ()=>window.removeEventListener('orbital:viewer-backend-switch',listener);
};
export const isWebCpuMode = () => selected === 'cpu';
export const getViewerBackend = () => selected;
export const isViewerBackendSwitching = () => switching;
export function rememberViewerLaunch(url: string | null = location.href) {
  if (url === null) { launchUrl = null; return; }
  const parsed = new URL(url, location.href);
  if (parsed.origin === location.origin && /\/v\/[^/]+\/?$/.test(parsed.pathname)) launchUrl = parsed.href;
}
/** Capability and explicit launch routing; no global failure preference. */
export function configureViewerBackend(config: any, support: { supported: boolean }, force?: ViewerBackend) {
  clearGpuStudyInflight();
  runtimeConfig=config;volumeSupported=support.supported;studyKey=null;switching=false;
  // Migrate the former global preference: one failed study must not penalize all others.
  for(const kind of ['localStorage','sessionStorage'])try{window[kind].removeItem(VIEWER_BACKEND_KEY);}catch(_error){}
  const explicitCpu = new URL(location.href).searchParams.get('viewerBackend') === 'cpu';
  selected = force || (explicitCpu || !support.supported ? 'cpu' : 'gpu');
  config.webCpuFallback = true;
  if (selected === 'cpu') applyCpu(config);
  return selected;
}
export function saveViewerBackend(mode: ViewerBackend, reason: string) {
  if (!['cpu', 'gpu'].includes(mode)) return;
  if(studyKey)try{
    const entries=rememberedStudies();
    if(mode==='cpu')entries[studyKey]=Date.now();else delete entries[studyKey];
    localStorage.setItem(STUDY_BACKEND_KEY,JSON.stringify(Object.fromEntries(Object.entries(entries).sort((a,b)=>Number(b[1])-Number(a[1])).slice(0,32))));
  }catch(_error){}
  // Keep the deployed telemetry schema compatible; code 20020 denotes a
  // backend choice, distinct from a change in the GPU detail profile.
  recordViewerEvent('mode', { value: mode === 'cpu' ? 'compatibility' : 'auto', code: 20020 });
  try { sessionStorage.setItem('orbital:web-backend-reason', reason.slice(0, 80)); } catch {}
}
/** One-way automatic fallback per page. A navigation destroys the old JS heap,
 * decoder workers and GL contexts before the replacement study is loaded. */
export function switchViewerBackend(mode: ViewerBackend, reason = 'manual') {
  if (switching || mode === selected) return false;
  switching = true;
  clearGpuStudyInflight();
  saveViewerBackend(mode, reason);
  // Normal loaders reject their outstanding promises when leaving the study.
  // Suppress only those expected aborts during this terminal navigation; real
  // decode/network errors in a running viewer remain visible and reportable.
  window.addEventListener('unhandledrejection', event => {
    if (switching && event.reason?.name === 'AbortError') event.preventDefault();
  });
  window.dispatchEvent(new CustomEvent('orbital:viewer-backend-switch', { detail: { mode, reason } }));
  window.dispatchEvent(new Event('orbital:release-study-resources'));
  // No token or access grants are persisted. Re-resolve the original same-origin
  // launch URL; a local File selection must be repeated after navigation.
  const target = new URL(launchUrl || (window as any).config?.routerBasename || '/3dviewer/', location.origin);
  target.searchParams.delete('viewerBackend');
  // A browser blocking storage must not repeatedly reload the failing GPU
  // route. This flag selects a backend and grants no access to an image.
  if (mode === 'cpu') target.searchParams.set('viewerBackend', 'cpu');
  setTimeout(() => location.replace(target.href), 100);
  return true;
}

