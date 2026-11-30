import {
  configureViewerBackend,
  getViewerBackend,
  saveViewerBackend,
  saveWebCpuCanvas2d,
  activateStudyBackend,
  rememberViewerLaunch,
  canReloadViewerLaunch,
  switchViewerBackend,
  markGpuStudyInflight,
  clearGpuStudyInflight,
  VIEWER_BACKEND_KEY,
  STUDY_BACKEND_KEY,
  WEB_CPU_CANVAS2D_KEY,
  GPU_INFLIGHT_KEY,
} from './orbitalViewerBackend';
jest.mock('./orbitalViewerDiagnostics',()=>({recordViewerEvent:jest.fn()}));
beforeAll(()=>{Object.defineProperty(global,'crypto',{value:require('crypto').webcrypto,configurable:true});global.TextEncoder=require('util').TextEncoder;});
beforeEach(()=>{clearGpuStudyInflight();rememberViewerLaunch(null);localStorage.clear();sessionStorage.clear();history.replaceState(null,'','/');});
afterEach(()=>{clearGpuStudyInflight();});
it('keeps ordinary GPU and ignores former global CPU preference',()=>{
 localStorage.setItem(VIEWER_BACKEND_KEY,'cpu');const config:any={s3:{compressedOnly:true}};
 configureViewerBackend(config,{supported:true});expect(getViewerBackend()).toBe('gpu');expect(config.desktopPreparedVolume).toBeUndefined();expect(config.s3.compressedOnly).toBe(true);
});
it('remembers only the failed source revision and allows a manual retry',async()=>{
 configureViewerBackend({}, {supported:true});await activateStudyBackend('large|v1');saveViewerBackend('cpu','error');
 const stored=localStorage.getItem(STUDY_BACKEND_KEY);expect(stored).not.toContain('large');
 const config:any={};configureViewerBackend(config,{supported:true});await activateStudyBackend('large|v1');expect(getViewerBackend()).toBe('cpu');expect(config.desktopPreparedVolume.backend).toBe('web-cpu');
 saveViewerBackend('gpu','manual');configureViewerBackend({}, {supported:true});await activateStudyBackend('large|v1');expect(getViewerBackend()).toBe('gpu');
});
it('tries GPU for a smaller study or a changed revision',async()=>{
 configureViewerBackend({}, {supported:true});await activateStudyBackend('large|v1');saveViewerBackend('cpu','error');
 for(const source of ['small|v1','large|v2']){configureViewerBackend({}, {supported:true});await activateStudyBackend(source);expect(getViewerBackend()).toBe('gpu');}
});
it('expires remembered failures after one day',async()=>{
 configureViewerBackend({}, {supported:true});await activateStudyBackend('large');saveViewerBackend('cpu','error');
 const entries=JSON.parse(localStorage.getItem(STUDY_BACKEND_KEY));for(const key in entries)entries[key]-=25*3600000;localStorage.setItem(STUDY_BACKEND_KEY,JSON.stringify(entries));
 configureViewerBackend({}, {supported:true});await activateStudyBackend('large');expect(getViewerBackend()).toBe('gpu');
});
it('uses Canvas when WebGL is absent without saving a global preference',()=>{
 const config:any={};configureViewerBackend(config,{supported:false});expect(config.useCPURendering).toBe(true);expect(localStorage.getItem(VIEWER_BACKEND_KEY)).toBeNull();
});
it('carries a one-launch CPU choice even with storage blocked',()=>{
 history.replaceState(null,'','/?viewerBackend=cpu');const spy=jest.spyOn(Storage.prototype,'getItem').mockImplementation(()=>{throw Error('blocked');});
 try{configureViewerBackend({}, {supported:true});expect(getViewerBackend()).toBe('cpu');}finally{spy.mockRestore();}
});
it('scales CPU decoder workers conservatively by memory and core count',()=>{
 const prevMem=Object.getOwnPropertyDescriptor(navigator,'deviceMemory');
 const prevCpu=Object.getOwnPropertyDescriptor(navigator,'hardwareConcurrency');
 const setProps=(mem:number,cores:number)=>{
  Object.defineProperty(navigator,'deviceMemory',{value:mem,configurable:true});
  Object.defineProperty(navigator,'hardwareConcurrency',{value:cores,configurable:true});
 };
 try{
  setProps(2,4);const tinyMem:any={};configureViewerBackend(tinyMem,{supported:true},'cpu');expect(tinyMem.maxNumberOfWebWorkers).toBe(1);
  setProps(4,1);const oneCore:any={};configureViewerBackend(oneCore,{supported:true},'cpu');expect(oneCore.maxNumberOfWebWorkers).toBe(1);
  setProps(4,2);const dualCore:any={};configureViewerBackend(dualCore,{supported:true},'cpu');expect(dualCore.maxNumberOfWebWorkers).toBe(2);
  setProps(4,8);const lowConfig:any={};configureViewerBackend(lowConfig,{supported:true},'cpu');expect(lowConfig.maxNumberOfWebWorkers).toBe(2);
  setProps(8,8);const hiConfig:any={};configureViewerBackend(hiConfig,{supported:true},'cpu');expect(hiConfig.maxNumberOfWebWorkers).toBe(3);
 }finally{
  if(prevMem)Object.defineProperty(navigator,'deviceMemory',prevMem);else delete (navigator as any).deviceMemory;
  if(prevCpu)Object.defineProperty(navigator,'hardwareConcurrency',prevCpu);else delete (navigator as any).hardwareConcurrency;
 }
});

it('promotes a stale unfinished GPU study load to cpu after an OOM tab kill and ignores fresh/settled ones', async () => {
  const config: any = {};
  configureViewerBackend(config, { supported: true });
  await activateStudyBackend('big-study|v1');
  markGpuStudyInflight(Date.now() - 6000);
  expect(JSON.parse(localStorage.getItem(GPU_INFLIGHT_KEY) || '{}')).not.toEqual({});

  // Fresh concurrent load (< 5000ms) stays on gpu
  configureViewerBackend(config, { supported: true });
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('fresh-study|v1'));
  const freshKey = Array.from(new Uint8Array(digest), v => v.toString(16).padStart(2, '0')).join('');
  localStorage.setItem(GPU_INFLIGHT_KEY, JSON.stringify({ [freshKey]: Date.now() - 1000 }));
  await activateStudyBackend('fresh-study|v1');
  expect(getViewerBackend()).toBe('gpu');

  // Settled event clears inflight entry so next opening stays on gpu
  markGpuStudyInflight(Date.now() - 10000);
  window.dispatchEvent(new Event('orbital:gpu-study-settled'));
  expect(JSON.parse(localStorage.getItem(GPU_INFLIGHT_KEY) || '{}')[freshKey]).toBeUndefined();

  // Stale (>= 5000ms) inflight entry promotes next opening to cpu and clears inflight marker
  const bigDigest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('big-study|v1'));
  const bigKey = Array.from(new Uint8Array(bigDigest), v => v.toString(16).padStart(2, '0')).join('');
  configureViewerBackend(config, { supported: true });
  localStorage.setItem(GPU_INFLIGHT_KEY, JSON.stringify({ [bigKey]: Date.now() - 6000 }));
  await activateStudyBackend('big-study|v1');
  expect(getViewerBackend()).toBe('cpu');
  expect(config.desktopPreparedVolume.backend).toBe('web-cpu');
  expect(JSON.parse(localStorage.getItem(GPU_INFLIGHT_KEY) || '{}')[bigKey]).toBeUndefined();
});

it('remembers Canvas2D escalation across tabs and clears it on manual GPU retry', async () => {
  const config: any = {};
  configureViewerBackend(config, { supported: true });
  await activateStudyBackend('study-c2d|v1');
  saveViewerBackend('cpu', 'context-lost');
  saveWebCpuCanvas2d('web-cpu-context-lost');
  expect(localStorage.getItem(WEB_CPU_CANVAS2D_KEY)).toBeTruthy();

  // Simulate a new tab (empty sessionStorage, fresh app boot)
  sessionStorage.clear();
  const nextConfig: any = {};
  configureViewerBackend(nextConfig, { supported: true });
  await activateStudyBackend('study-c2d|v1');
  expect(getViewerBackend()).toBe('cpu');
  expect(nextConfig.useCPURendering).toBe(true);

  // Manual GPU retry clears Canvas2D override
  saveViewerBackend('gpu', 'manual');
  sessionStorage.clear();
  const gpuConfig: any = {};
  configureViewerBackend(gpuConfig, { supported: true });
  await activateStudyBackend('study-c2d|v1');
  expect(getViewerBackend()).toBe('gpu');
  expect(gpuConfig.useCPURendering).toBeUndefined();
});

it('refuses reload when launch token is older than 95s so late context-lost shows recovery screen instead of 410', async () => {
  const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
  try {
    configureViewerBackend({}, { supported: true });
    rememberViewerLaunch('http://localhost/3dviewer/v/tok123');
    await activateStudyBackend('study-late|v1');
    expect(canReloadViewerLaunch()).toBe(true);

    nowSpy.mockReturnValue(1_096_000);
    expect(canReloadViewerLaunch()).toBe(false);
    expect(switchViewerBackend('cpu', 'webgl-context-lost')).toBe(false);

    // CPU fallback was still saved for next manual launch from patient card
    const nextConfig: any = {};
    configureViewerBackend(nextConfig, { supported: true });
    await activateStudyBackend('study-late|v1');
    expect(getViewerBackend()).toBe('cpu');
  } finally {
    nowSpy.mockRestore();
  }
});
