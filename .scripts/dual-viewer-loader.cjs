// Production composition: retain the existing GPU implementation and reuse the
// tested full-interface CPU adapter only for an explicitly selected CPU route.
const path = require('node:path');
const pilot = require('../pilots/web-canvas-full-20261121/integration-loader.cjs');
const root = path.resolve(__dirname, '..');
const imp = p => JSON.stringify(path.join(root, p).replaceAll('\\', '/'));
const mode = '@ohif/core/src/constants/orbitalViewerBackend';
const replace = (s, a, b) => { if (!s.includes(a)) throw Error('Dual build anchor missing: ' + a.slice(0, 100)); return s.replace(a, b); };
module.exports = function(source) {
  const file = this.resourcePath.replaceAll('\\', '/');
  if (file.endsWith('/App.tsx')) {
    source = `import {configureViewerBackend,isWebCpuMode,rememberViewerLaunch,saveWebCpuCanvas2d,switchViewerBackend,isViewerBackendSwitching} from '${mode}';\n` + source;
    source = replace(source, "  getGraphicsError,\n  subscribeGraphicsError,\n} from '@ohif/core/src/constants/orbitalRendering';", "  getGraphicsError,\n  reportGraphicsError,\n  subscribeGraphicsError,\n} from '@ohif/core/src/constants/orbitalRendering';");
    source = replace(source, '      const support = checkVolumeRenderingSupport();', `      rememberViewerLaunch();
      const support = checkVolumeRenderingSupport();
      configureViewerBackend(config,support);
      // Both paths read the same runtime cloud configuration and launch grants.
      Object.assign((window as any).config,config);
      if(!support.supported) Object.assign(support,{supported:true,max3DTextureSize:0,gpuDevice:{renderer:'',deviceMemory:(navigator as any).deviceMemory}});`);
    source = replace(source, '        initialized.appConfig.max3DTextureSize = support.max3DTextureSize;', `        initialized.appConfig.max3DTextureSize = support.max3DTextureSize;
        (window as any).config.max3DTextureSize=support.max3DTextureSize;`);
    source = replace(source, '      if (getGraphicsError() &&', `      if(getGraphicsError()&&!isWebCpuMode())switchViewerBackend('cpu','confirmed-volume-graphics-error');
      if (getGraphicsError() &&`);
    // Persist only mode/reason. Never store tokens, signed URLs or cloud grants.
    source = replace(source, '    const unsubscribe = subscribeGraphicsError', `    const contextLost = (event:any) => {
      if(isViewerBackendSwitching() || !(event.target instanceof HTMLCanvasElement) || event.target.closest?.('.web-cpu-skull-canvas'))return;
      getViewerOpenTracker()?.fail('context-lost');
      if(isWebCpuMode()){
        saveWebCpuCanvas2d('web-cpu-context-lost');
        reportGraphicsError('Браузер потерял доступ к видеокарте в режиме совместимости. Откройте исследование заново — оно запустится в безопасном режиме Canvas2D без WebGL.');
        return;
      }
      if(!switchViewerBackend('cpu','webgl-context-lost')){
        reportGraphicsError('Браузер потерял доступ к видеокарте. Режим совместимости (CPU) включён для этого снимка — вернитесь в кабинет и откройте исследование заново.');
      }
    };
    document.addEventListener('webglcontextlost',contextLost,true);
    const unsubscribe = subscribeGraphicsError`);
    source = replace(source, 'return () => { unsubscribe(); stopTelemetry?.(); };', 'return () => { document.removeEventListener("webglcontextlost",contextLost,true); unsubscribe(); stopTelemetry?.(); };');
    return source;
  }
  if(file.endsWith('/GraphicsRecoveryBoundary.tsx')){
    source=`import CpuPreparationScreen from './CpuPreparationScreen';\nimport {isViewerBackendSwitching,subscribeViewerBackendSwitch} from '${mode}';\n`+source;
    source=replace(source,"  const blocked = phase !== 'idle' || !!error;","  const switching=useSyncExternalStore(subscribeViewerBackendSwitch,isViewerBackendSwitching,isViewerBackendSwitching);\n  const blocked = switching || phase !== 'idle' || !!error;");
    return replace(source,"  return <>","  if(switching)return <CpuPreparationScreen transition/>;\n  return <>");
  }
  if(file.endsWith('/TokenViewer.tsx')) {
    source=`import {rememberViewerLaunch} from '${mode}';\n`+source;
    return replace(source,'    const controller = new AbortController();','    rememberViewerLaunch();\n    const controller = new AbortController();');
  }
  if(file.endsWith('/useS3Loader.ts')) {
    source=`import {rememberViewerLaunch,activateStudyBackend,isWebCpuMode} from '${mode}';\n`+source;
    source=replace(source,'if (firstSeries?.length)', 'if (!isWebCpuMode() && firstSeries?.length)');
    source=replace(source,'        registerOrbitalS3ImageLoader();', '        await activateStudyBackend(prefix+"|"+(options?.sourceVersion||""));\n        if((window as any).config?.useCPURendering)(window as any).cornerstone?.setUseCPURendering?.(true,false);\n        registerOrbitalS3ImageLoader();');
    return replace(source,'      setPatientReturnUrl(options?.patientReturnUrl || null);',`      if(!/\\/v\\/[^/]+\\/?$/.test(location.pathname))rememberViewerLaunch(null);
      setPatientReturnUrl(options?.patientReturnUrl || null);`);
  }
  if(file.endsWith('/filesToStudies.js')) {
    source=pilot.call(this,source);
    source=`import {rememberViewerLaunch} from '${mode}';\n`+source;
    return replace(source,'export const processFile = async file => {','export const processFile = async file => {\n  rememberViewerLaunch(null);');
  }
  if(file.endsWith('/RenderingModeControl.tsx')) {
    source = `import CpuRenderingModeControl from './CpuRenderingModeControl';\nimport {isWebCpuMode,switchViewerBackend} from '${mode}';\n`+source;
    source = replace(source,'export default function RenderingModeControl()', 'function NormalRenderingModeControl()');
    source = replace(source, "      {profile.reason === 'previous-graphics-error'", `      <button type="button" role="menuitem" onClick={()=>switchViewerBackend('cpu')}>Расчёт CPU · совместимость</button>
      {profile.reason === 'previous-graphics-error'`);
    return source + '\nexport default function RenderingModeControl(){return isWebCpuMode()?<CpuRenderingModeControl/>:<NormalRenderingModeControl/>;}\n';
  }
  if(file.endsWith('/CornerstoneCacheService.ts')) {
    source = `import { preflightWebVolume } from '../../utils/webCpuPreflight';\nimport { markGpuStudyInflight } from '${mode}';\n` + source;
    source = replace(source, '    if (isDesktopNativePlanes()) {', `    if(!isDesktopNativePlanes() && displaySets.length===1 && preflightWebVolume(this._getCornerstoneStackImageIds(displaySets[0],dataSource))) {
      throw new DOMException('Переключаем на CPU','AbortError');
    }
    if (!isDesktopNativePlanes()) markGpuStudyInflight();
    if (isDesktopNativePlanes()) {`);
    return source;
  }
  if(file.endsWith('/isDisplaySetReconstructable.js')) {
    source=`import {isWebCpuMode,switchViewerBackend} from '../constants/orbitalViewerBackend';\n`+source;
    return replace(source, '    if (rows > appConfig.max3DTextureSize || columns > appConfig.max3DTextureSize) {', `    if (!isWebCpuMode() && (rows > appConfig.max3DTextureSize || columns > appConfig.max3DTextureSize)) {
      if(appConfig.webCpuFallback && ['CT','MR'].includes(firstInstance.Modality) && (instances.length>1 || isMultiframe))switchViewerBackend('cpu','texture-size-preflight');`);
  }
  if(file.endsWith('/adaptiveVolumeTexture.ts')) {
    source=`import {isWebCpuMode,switchViewerBackend} from '${mode}';\n`+source;
    return replace(source,'  if (!activeCanvas(canvas)) return;',`  if (!activeCanvas(canvas)) return;
  if((window as any).config?.webCpuFallback&&!isWebCpuMode()){
    getViewerOpenTracker()?.fail('context-lost');
    switchViewerBackend('cpu','volume-context-lost');return;
  }`);
  }
  if(file.endsWith('/cpuBackend.ts')) {
    this.addDependency(path.join(__dirname, 'cpu-preparation-loop.txt'));
    source = replace(source, "let computeMode = sessionStorage.getItem('orbital-mpr-compute-v9') || 'cpu';", "let computeMode = 'cpu';");
    source = replace(source, "const configured = Number(sessionStorage.getItem('orbital-cpu-budget-mib'));", "let configured=1536;try{configured=Number(localStorage.getItem('orbital:web-cpu-budget-mib'))||1536;}catch{}");
    source = replace(source, 'const defaultMiB = Math.min(1536, Math.max(768, ((navigator as any).deviceMemory || 4) * 256));', 'const defaultMiB = 1536;');
    source = replace(source, "'cpu-worker.js'", JSON.stringify(this.getOptions().workerName));
    // Cloud loaders own source datasets and release them through decache. They
    // must not be passed to wadouri's local URL/dataset API.
    source = replace(source, 'if(pinnedUri!==parsed.url){', "if(['dicomfile','wadouri','dicomweb'].includes(parsed.scheme) && pinnedUri!==parsed.url){");
    source = replace(source, 'core.imageLoader.loadImage(imageId,', 'core.imageLoader.loadAndCacheImage(imageId,');
    source = replace(source, "mark('loading', { loaded: 0, total: order.length, sourceMiB: series.estimatedBytes/mib });", `mark('loading', { loaded: 0, total: order.length, sourceMiB: series.estimatedBytes/mib });
    // requestedMode/readyMode are the existing quality-profile wire fields,
    // not the compute backend. Keep older CRM validators compatible and avoid
    // reporting a CPU RAM cap as a GPU texture budget.
    getViewerOpenTracker()?.update({requestedMode:getRenderingPreference(),readyMode:null,readyBudgetMiB:null,profileReason:'cpu-compatibility',sourceDimensions:g.dimensions,displayDimensions:g.dimensions,textureBytes:0,budgetMiB:null},false);`);
    source = replace(source, '      check(); count++;', '      check(); count++; getViewerOpenTracker()?.progress(count,order.length,0);');
    source = replace(source, '  const worker = new Worker(', '  const worker = new Worker(');
    // A bounded report survives a failed opening; worker/resources still close.
    source = replace(source, "} catch (error) { mark('error', { message: error.message }); close(); throw error; }", "} catch (error) { preparation.fail(error);mark('error', { message: error.message }); (window as any).__orbitalLastCpuReport=backend.report(); close(); throw error; }");
    source=replace(source,'export async function openWebCpuBackend(imageIds: string[], displaySet: any, signal: AbortSignal) {',`export async function openWebCpuBackend(imageIds: string[], displaySet: any, signal: AbortSignal){
      const preparation=new CpuPreparationDiagnostics();
      try{return await openPreparedCpuBackend(imageIds,displaySet,signal,preparation);}catch(error){preparation.fail(error);if(!(window as any).__orbitalLastCpuReport)(window as any).__orbitalLastCpuReport={preparation:preparation.snapshot()};if(error?.name!=='AbortError')getViewerOpenTracker()?.fail('slice-load-failed');throw error;}
    }
    async function openPreparedCpuBackend(imageIds:string[],displaySet:any,signal:AbortSignal,preparation:CpuPreparationDiagnostics){`);
    const begin=source.indexOf('    let count = 0;'),end=source.indexOf('    check(); backend.ready = true;',begin);
    if(begin<0||end<0)throw Error('CPU load loop anchor missing');
    source=source.slice(0,begin)+require('node:fs').readFileSync(require('node:path').join(__dirname,'cpu-preparation-loop.txt'),'utf8')+source.slice(end);
    source=replace(source,'    events.push(event);','    boundedPush(events,event);');
    source=replace(source,"    mark('closed');","    preparation.close();mark('closed');");
    source=replace(source,"  worker.onerror =","  preparation.setLive(()=>({...counts,inFlight:backend.inFlight,queued:pending.size,heapUsedBytes:(performance as any).memory?.usedJSHeapSize||0,heapLimitBytes:(performance as any).memory?.jsHeapSizeLimit||0}));\n  worker.onerror =");
    source=replace(source,'report: () => ({ version: 9,',`report: () => ({ preparation:preparation.snapshot(),unfinishedPreparation:getUnfinishedCpuPreparation(),displayBackend:(()=>{try{return Object.fromEntries((core.getRenderingEngines?.()||[]).flatMap(e=>e.getViewports()).filter(v=>['mpr-axial','mpr-coronal','mpr-sagittal'].includes(v.id)).map(v=>[v.id,v.useCPURendering?'canvas2d':'webgl2d']));}catch{return {};}})(),version: 9,`);
    source=replace(source,"worker.onerror = () => { mark('worker-error'); close(); };","worker.onerror = () => {preparation.fail(Error('worker'),'worker');getViewerOpenTracker()?.fail('slice-load-failed');mark('worker-error');close();};");
    source=replace(source,'if (signal.aborted) throw',"if (signal.aborted || typeof closed!=='undefined'&&closed) throw");
    return `import {CpuPreparationDiagnostics,getUnfinishedCpuPreparation} from '@ohif/core/src/constants/orbitalCpuPreparation';\nimport {getOrbitalCpuDecodeBudget} from '@ohif/core/src/constants/orbitalDecodeBudget';\nimport {prepareCpuSlices} from ${imp('shared/volume/prepareCpuSlices.cjs')};\nimport {getViewerOpenTracker} from '@ohif/core/src/constants/orbitalOpenTelemetry';\nimport {getRenderingPreference} from '@ohif/core/src/constants/orbitalRendering';\n`+source;
  }
  if(file.endsWith('/WebCpuTools.tsx')) {
    source=`import CpuPreparationScreen from ${imp('platform/app/src/components/CpuPreparationScreen')};\n`+source;
    const begin=source.indexOf("    {progress?.type === 'loading' &&"),end=source.indexOf('    <div className="web-cpu-actions">',begin);
    if(begin<0||end<0)throw Error('CPU loading UI anchor missing');
    source=source.slice(0,begin)+'    <CpuPreparationScreen showPreparingOverlay={false}/>\n'+source.slice(end);

    source = replace(source, "const report = (window as any).__orbitalWebCpu?.report?.() ||", "const report = (window as any).__orbitalWebCpu?.report?.() || (window as any).__orbitalLastCpuReport ||");
    // Optional skull starts on an explicit action, including in the editor.
    return replace(source,'sourceOpen && (show || editor)', 'sourceOpen && show');
  }
  if(file.endsWith('/viewerOpenTelemetry.ts')) {
    source = replace(source, '      const volumeId = viewport.getVolumeId?.();', `      if((window as any).config?.desktopPreparedVolume?.backend==='web-cpu') {
        const hasCanvas=viewport.canvas?.width>0&&viewport.canvas?.height>0;
        const hasImage=viewport.useCPURendering
          ?Boolean(viewport._cpuFallbackEnabledElement?.image)
          :Boolean(viewport.getActor?.(viewport.id)||viewport._imageData);
        let glLost=false;
        if(!viewport.useCPURendering){
          const idx=this.contextPool?.getContextIndexForViewport?.(viewport.id);
          const gl=(idx!==undefined?this.contextPool?.getContextByIndex?.(idx)?.context:this.offscreenMultiRenderWindow)
            ?.getOpenGLRenderWindow?.()?.get3DContext?.();
          glLost=Boolean(gl?.isContextLost?.());
        }
        if(hasCanvas&&hasImage&&!glLost)tracker?.frame(viewport.id);
        return result;
      }
      const volumeId = viewport.getVolumeId?.();`);
    return source;
  }
  if(file.endsWith('/desktopNativePlanes.ts')) {
    const begin=source.indexOf('    const response = await fetch(`${endpoint}/manifest?');
    const final=source.indexOf('    const sourceSops',begin);
    if(begin<0||final<0)throw Error('Original manifest validation missing');
    const original=source.slice(begin,final).replace('const manifest = validateManifest','manifest = validateManifest');
    source=pilot.call(this,source);
    source=replace(source,'    const cpu = await openWebCpuBackend(imageIds, displaySet, abort.signal);\n    const manifest = cpu.manifest;\n    check();\n', `    const cpu = (window as any).config?.desktopPreparedVolume?.backend==='web-cpu'?await openWebCpuBackend(imageIds, displaySet, abort.signal):null;
    let manifest;
    if(cpu){manifest=cpu.manifest;check();}else{
${original}    }
`);
    source=replace(source,'async function ensureSession(displaySet, imageIds) {',`async function ensureSession(displaySet, imageIds) {
      if(!listening){
        window.addEventListener('pagehide',()=>{void closeDesktopNativePlanes();});
        window.addEventListener('beforeunload',()=>{void closeDesktopNativePlanes();});
        window.addEventListener('orbital:release-study-resources',()=>{void closeDesktopNativePlanes();});
        listening=true;
      }`);
    return replace(source, 'invert: cpu.geometry.invert', 'invert: cpu?.geometry.invert || false');
  }
  source=pilot.call(this,source);
  if(file.endsWith('/OHIFCornerstoneViewport.tsx')) source=replace(source,"viewportId === 'mpr-3d' && <WebCpuTools", "nativePlanes && (window as any).config?.desktopPreparedVolume?.backend==='web-cpu' && viewportId === 'mpr-3d' && <WebCpuTools");
  return source;
};
