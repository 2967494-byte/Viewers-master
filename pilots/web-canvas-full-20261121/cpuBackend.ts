import * as core from '@cornerstonejs/core';
import dicomLoader from '@cornerstonejs/dicom-image-loader';
import { selectCpuSeries } from '../web-canvas-mpr-20261121/src/cpu/cpuGeometry';

const mib = 1024 ** 2;
let active: any;
export function getWebCpuBackend() { return active; }
export async function openWebCpuBackend(imageIds: string[], displaySet: any, signal: AbortSignal) {
  const start = performance.now(), events: any[] = [], calculations: number[] = [];
  let optional3dBytes = 0, lastPlane: any = null, firstOpenMs: number | null = null;
  let isolatedSagittal=false,diagnosticSuppressed=0;const diagnosticRuns:any[]=[];const curvedWaiters:any[]=[];const readyWaiters:any[]=[];
  const trace:any[]=[], presentations:any[]=[], longTasks:any[]=[];
  const memorySamples:any[]=[], loadingBatches:any[]=[];
  const loadingTotals={sourceLoadMs:0,decodeMs:0,pixelPreparationMs:0,transferToWorkerMs:0,cleanupMs:0,yieldMs:0,loaded:0};
  let lastMemoryAt=-Infinity;
  const sampleMemory=()=>{const now=performance.now();if(now-lastMemoryAt<1000)return;lastMemoryAt=now;
    const heap=(performance as any).memory;
    boundedPush(memorySamples,{atMs:Math.round(now-start),visible:document.visibilityState==='visible',
      heap:heap?{usedBytes:heap.usedJSHeapSize,totalBytes:heap.totalJSHeapSize,limitBytes:heap.jsHeapSizeLimit}:null},80);
  };
  const counts={requested:0,calculated:0,published:0,renderEvents:0,cancelled:0};
  const boundedPush=(list:any[],value:any,limit=240)=>{list.push(value);if(list.length>limit)list.shift();};
  const rounded=(value:number)=>Math.round(value*100)/100;
  let observer:PerformanceObserver|null=null;
  let computeMode = sessionStorage.getItem('orbital-mpr-compute-v9') || 'cpu';
  let gpuCacheEnabled=sessionStorage.getItem('orbital-gpu-cache')!=='off';
  if (!['auto','cpu'].includes(computeMode)) computeMode='cpu';
  const mark = (type: string, value: any = {}) => {
    const event = { atMs: Math.round(performance.now() - start), type, ...value };
    events.push(event);
    if (type === '3d-ready') optional3dBytes = value.displayBytes || 0;
    if (type === '3d-closed') optional3dBytes = 0;
    window.dispatchEvent(new CustomEvent('orbital:web-cpu-progress', { detail: event }));
  };
  const check = () => { if (signal.aborted) throw new DOMException('Cancelled', 'AbortError'); };
  const configured = Number(sessionStorage.getItem('orbital-cpu-budget-mib'));
  const defaultMiB = Math.min(1536, Math.max(768, ((navigator as any).deviceMemory || 4) * 256));
  const budget = ([768, 1024, 1536, 2048, 3072].includes(configured) ? configured : Math.max(1536, defaultMiB)) * mib;
  const items = imageIds.map(imageId => {
    const p = core.metaData.get('imagePlaneModule', imageId), pixel = core.metaData.get('imagePixelModule', imageId) || {};
    const lut = core.metaData.get('modalityLutModule', imageId) || {}, voi = core.metaData.get('voiLutModule', imageId) || {};
    const sop = core.metaData.get('sopCommonModule', imageId) || {};
    const general = core.metaData.get('generalSeriesModule', imageId) || {};
    const arr = v => Array.isArray(v) ? v : v && [v.x, v.y, v.z];
    if (!p) throw Error('Нет геометрии DICOM');
    return { source: imageId, dataset: {
      Modality: general.modality || displaySet.Modality || 'CT', SamplesPerPixel: pixel.samplesPerPixel || 1,
      StudyInstanceUID: displaySet.StudyInstanceUID, SeriesInstanceUID: displaySet.SeriesInstanceUID,
      SOPInstanceUID: sop.sopInstanceUID || imageId, FrameOfReferenceUID: p.frameOfReferenceUID,
      Rows: p.rows, Columns: p.columns, BitsAllocated: pixel.bitsAllocated || 16,
      PhotometricInterpretation: pixel.photometricInterpretation || 'MONOCHROME2',
      ImagePositionPatient: arr(p.imagePositionPatient), ImageOrientationPatient: [...arr(p.rowCosines), ...arr(p.columnCosines)],
      PixelSpacing: [p.rowPixelSpacing, p.columnPixelSpacing], RescaleSlope: lut.rescaleSlope ?? 1, RescaleIntercept: lut.rescaleIntercept ?? 0,
      WindowCenter: voi.windowCenter, WindowWidth: voi.windowWidth,
    } };
  });
  const series = selectCpuSeries(items, budget), g = series.geometry, matrix = g.indexToWorld;
  const spacing = [0, 4, 8].map(i => Math.hypot(matrix[i], matrix[i+1], matrix[i+2]));
  const direction = [0, 1, 2].flatMap(a => matrix.slice(a * 4, a * 4 + 3).map(v => v / spacing[a]));
  // The existing native navigation adapter needs an orthogonal physical lattice.
  if (Math.abs(direction.slice(0,3).reduce((s,v,i)=>s+v*direction[6+i],0)) > 1e-4 ||
      Math.abs(direction.slice(3,6).reduce((s,v,i)=>s+v*direction[6+i],0)) > 1e-4) throw Error('Эта тестовая версия пока не поддерживает наклон стола сканера');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(imageIds.join('\n')));
  const identity = Array.from(new Uint8Array(digest), v => v.toString(16).padStart(2, '0')).join('');
  const manifest = { dimensions: g.dimensions, origin: matrix.slice(12, 15), spacing, direction,
    coordinateSystem: 'DICOM-LPS', frameOfReferenceUID: items[0].dataset.FrameOfReferenceUID,
    seriesInstanceUID: displaySet.SeriesInstanceUID, sourceIdentity: identity,
    frames: series.frames.map(f => ({ sopInstanceUID: f.sop, position: f.position, slope: f.slope, intercept: f.intercept })),
  };
  const worker = new Worker((window as any).PUBLIC_URL.replace(/\/?$/, '/') + 'cpu-worker.js', { type: 'module' });
  let next = 0, closed = false;
  const pending = new Map<number, any>();
  worker.onmessage = ({ data }) => {
    const item = pending.get(data.id); if (!item) return;
    if (data.progress !== undefined) { item.progress?.(data.progress); return; }
    pending.delete(data.id);
    if (data.error) item.reject(data.error === 'cancelled' ? new DOMException('Cancelled', 'AbortError') : Error(data.error));
    else {
      const c=data.result?.calculation,mt=c?.messageTiming;
      if(mt)c.transport={toWorkerMs:Math.max(0,mt.receivedEpochMs-item.sentEpochMs),fromWorkerMs:Math.max(0,performance.timeOrigin+performance.now()-mt.replyEpochMs),postMessageMs:item.postMessageMs||0};
      item.resolve(data.result);
    }
  };
  const request = (kind, payload, transfer: Transferable[] = [], progress?) => new Promise<any>((resolve, reject) => {
    if (closed || (kind==='volume3d'&&(isolatedSagittal||backend.diagnosticRunning))) { reject(new DOMException('Cancelled', 'AbortError')); return; }
    const id = ++next, sentEpochMs=performance.timeOrigin+performance.now(),item={resolve,reject,progress,sentEpochMs,postMessageMs:0}; pending.set(id,item);
    try {const postStarted=performance.now();worker.postMessage({ id, kind, payload }, transfer);item.postMessageMs=performance.now()-postStarted;} catch (error) { pending.delete(id); reject(error); }
  });
  let pinnedUri: string | null = null;
  const loadedSet = new Set<number>();
  let prioritizeFn: ((sliceIndex: number) => void) | null = null;
  const releaseSource = () => {if(pinnedUri){dicomLoader.wadouri.dataSetCacheManager.unload(pinnedUri);pinnedUri=null;}};
  const close = () => {
    if (closed) return; closed = true; backend.ready=false;for(const w of curvedWaiters.splice(0))w.reject(new DOMException('Cancelled','AbortError'));for(const w of readyWaiters.splice(0))w.reject(new DOMException('Cancelled','AbortError'));releaseSource();worker.terminate();observer?.disconnect();
    pending.forEach(item => item.reject(new DOMException('Cancelled', 'AbortError'))); pending.clear();
    signal.removeEventListener('abort', close); if (active === backend) active = null;
    if ((window as any).__orbitalWebCpu?.report === backend.report) delete (window as any).__orbitalWebCpu;
    mark('closed');
  };
  const backend = { manifest, geometry: g, request, close, ready: false, loadedSlices: 0, userInFlight: 0, bgTickMs: 0, lastBgBurstMs: 0, getComputeMode: () => computeMode, hasSlice: (index: number) => loadedSet.has(index), record: mark,inFlight:0,diagnosticRunning:false,getQueueState:null as any,
    nowMs:()=>performance.now()-start,
    isIsolation:()=>isolatedSagittal,
    waitCurved:()=>closed?Promise.reject(new DOMException('Cancelled','AbortError')):(!isolatedSagittal&&backend.ready)?Promise.resolve():new Promise((resolve,reject)=>{
      const waiter={resolve:()=>{if(closed)reject(new DOMException('Cancelled','AbortError'));else if(!isolatedSagittal&&backend.ready)resolve(undefined);else (backend.ready?curvedWaiters:readyWaiters).push(waiter);},reject};
      (isolatedSagittal?curvedWaiters:readyWaiters).push(waiter);
    }),
    cancelViewport:(viewportId:string)=>{if(closed)return;counts.cancelled++;try{worker.postMessage({id:0,kind:'cancel',payload:{viewportId}});}catch{}},
    prioritizeSlice:(sliceIndex:number)=>prioritizeFn?.(sliceIndex),
    allowsViewport:(id:string)=>!isolatedSagittal||id==='mpr-sagittal',
    allowsInput:(input:any)=>!isolatedSagittal||(!input.curved&&input.viewportId==='mpr-sagittal'),
    setIsolation:async(enabled:boolean)=>{
      if(enabled&&document.body.classList.contains('manual-panorama-active'))throw Error('Закройте редактор панорамы перед тестом');
      isolatedSagittal=enabled;if(enabled)await request('cancel3d',{});else for(const w of curvedWaiters.splice(0))w.resolve();
      mark('isolation-mode',{enabled});window.dispatchEvent(new CustomEvent('orbital:mpr-compute-changed'));
    },
    diagnosticRunRecord:(run:any,finished=false)=>{
      if(!finished){boundedPush(diagnosticRuns,run,4);mark('diagnostic-run-start');void request('cancel3d',{}).catch(()=>{});}
      else mark('diagnostic-run-end',{complete:run.complete,error:run.error||null});
    },
    setGpuCache: async (enabled:boolean) => {
      await request('cache',{enabled});gpuCacheEnabled=enabled;sessionStorage.setItem('orbital-gpu-cache',enabled?'on':'off');
      mark('gpu-cache-mode',{enabled});window.dispatchEvent(new CustomEvent('orbital:mpr-compute-changed'));
    },
    recordRequest: (viewportId:string) => ({id:++counts.requested,viewportId,requestedAt:performance.now()}),
    recordPresentation: (value:any) => {
      if(value.stage==='render-event')counts.renderEvents++;else counts.published++;
      boundedPush(presentations,{...value,atMs:rounded(performance.now()-start)});
    },
    setComputeMode: async (mode: string) => {
      if (!['auto','cpu'].includes(mode)) throw Error('Неверный режим расчёта');
      await request('compute',{mode}); computeMode=mode; sessionStorage.setItem('orbital-mpr-compute-v9',mode);
      mark('compute-mode',{mode}); window.dispatchEvent(new CustomEvent('orbital:mpr-compute-changed'));
    },
    calculate: async input => {if(!backend.allowsInput(input)){diagnosticSuppressed++;throw new DOMException('Diagnostic pause','AbortError');}const t=performance.now(),userReq=!input.__backgroundRedraw;backend.inFlight++;if(userReq)backend.userInFlight++;let result:any;try{result=await request(input.curved ? 'curved' : 'plane', input);}finally{backend.inFlight--;if(userReq)backend.userInFlight--;}const roundTrip=performance.now()-t;calculations.push(Math.round(roundTrip));if(calculations.length>100)calculations.shift();counts.calculated++;sampleMemory();
      const c=result.calculation;
      if(!userReq)backend.bgTickMs=(backend.bgTickMs||0)+(c?.durationMs||roundTrip);
      boundedPush(trace,{atMs:rounded(t-start),requestId:input.__diagnostic?.id||null,viewportId:input.viewportId||null,
        kind:input.curved?'curved':'plane',width:result.width,height:result.height,slab:input.slab||1,projection:input.projection||'mean',mode:c?.mode,
        requestAgeAtDispatchMs:input.__diagnostic?rounded(t-input.__diagnostic.requestedAt):null,
        roundTripMs:rounded(roundTrip),workerMs:c?.durationMs,
        workerTransportAndSchedulingMs:c?rounded(Math.max(0,roundTrip-c.durationMs)):null,
        gpuInitMs:rounded(c?.gpuInitMs||0),cpuPath:c?.cpuPath||null,cpuCacheHit:Boolean(c?.cpuCacheHit),cpuTiming:c?.cpuTiming||null,transport:c?.transport||null,packing:c?.packing||null,cache:c?.cache||null,
        stages:c?.stages?Object.fromEntries(Object.entries(c.stages).map(([k,v])=>[k,rounded(v as number)])):null,
        tiles:c?.tiles||0,uploadedBytes:c?.uploadedBytes||0,outputBytes:result.pixels.byteLength,interactivePreview:Boolean(input.__interactivePreview),reason:c?.reason});
      if (!input.curved && result.calculation) {lastPlane=result.calculation;window.dispatchEvent(new CustomEvent('orbital:mpr-calculation',{detail:lastPlane}));} return result;},
    report: () => ({ version: 9, diagnosticBuild:'cpu-isolation-v9', backend: 'web-cpu-direct-with-optional-gpu', computeMode, gpuCacheEnabled, firstOpenMs, lastPlane,isolatedSagittal,diagnosticSuppressed,curvedWaiting:curvedWaiters.length,diagnosticRuns:diagnosticRuns.slice(), budgetMiB: budget/mib, sourceMiB: series.estimatedBytes/mib,
      performance:{counts:{...counts},recentCalculations:trace.slice(),recentPresentations:presentations.slice(),mainThreadLongTasks:longTasks.slice(),memorySamples:memorySamples.slice(),loadingTotals:{...loadingTotals},loadingBatches:loadingBatches.slice(),
        timingNotes:'CPU wall-clock measurements; uploadSubmitMs and drawSubmitMs include driver submission/stalls, not isolated GPU execution. readbackWaitMs includes outstanding GPU completion plus pixel readback. No extra GPU synchronization. requestAgeAtDispatchMs includes latest-target pump and global queue waiting. publishMs measures image replacement submission; render-event is IMAGE_RENDERED, not a monitor presentation timestamp. outputAllocMs/trimAllocMs measure buffer allocation; errorCheckMs measures getError/context check; tileBindCheckMs measures per-tile binding/context check. unaccountedMs is residual wall time, not a GC diagnosis. transport uses worker/main epoch clocks and includes scheduling. Loading decodeMs includes imageLoader access/decoder scheduling; sourceLoadMs includes source-cache release/load. performance.memory is optional browser JS-heap information, not OS RAM/free memory and not complete voxel/GPU accounting. Rings: 240 calculations, 240 presentations, 80 long tasks/heap samples, 100 cumulative loading batches.'},
      deviceMemory: (navigator as any).deviceMemory, hardwareThreads: navigator.hardwareConcurrency, events,
      mprFullVolumeTexture: false, optional3dBytes, recentCalculationMs: calculations.slice(),
      note: 'Оценки буферов, не свободная RAM/VRAM и не общая память браузера.', sourceDimensions: g.dimensions }),
  };
  worker.onerror = () => { mark('worker-error'); close(); };
  try {if(PerformanceObserver.supportedEntryTypes?.includes('longtask')){
    observer=new PerformanceObserver(list=>{for(const e of list.getEntries())boundedPush(longTasks,{atMs:rounded(e.startTime-start),durationMs:rounded(e.duration)},80);});
    observer.observe({entryTypes:['longtask']});
  }}catch{}
  signal.addEventListener('abort', close, { once: true }); active = backend;
  let backgroundLoading = false;
  try {
    check(); await request('init', { geometry: g, budget, computeMode, gpuCacheEnabled });
    const middle = Math.floor(series.frames.length / 2);
    const order = series.frames.map((_, i) => i).sort((a,b) => Math.abs(a-middle)-Math.abs(b-middle));
    mark('loading', { loaded: 0, total: order.length, sourceMiB: series.estimatedBytes/mib });
    (window as any).__orbitalWebCpu = Object.assign(backend,{stats:()=>request('stats',{})});
    let count = 0;
    const urlCounts = new Map<string, number>();
    for (const index of order) {
      const u = dicomLoader.wadouri.parseImageId(series.frames[index].source as string).url;
      urlCounts.set(u, (urlCounts.get(u) || 0) + 1);
    }
    const singleFrameOnly = [...urlCounts.values()].every(n => n === 1);
    const remaining = order.slice();
    const remainingSet = new Set<number>(remaining);
    prioritizeFn = (sliceIndex: number) => {
      if (closed || !remainingSet.size) return;
      const near = [sliceIndex, sliceIndex - 1, sliceIndex + 1, sliceIndex - 2, sliceIndex + 2].filter(idx => remainingSet.has(idx));
      if (!near.length) return;
      const nearSet = new Set(near);
      const rest = remaining.filter(idx => !nearSet.has(idx));
      remaining.length = 0;
      remaining.push(...near, ...rest);
    };
    let lastProgressAt = performance.now(), lastUiUpdateAt = performance.now(), lastUiLoaded = 0;
    const loadOne = async (index: number) => {
      check(); const frame = series.frames[index], imageId = frame.source as string;
      const parsed = dicomLoader.wadouri.parseImageId(imageId);
      const wasLoaded = singleFrameOnly ? dicomLoader.wadouri.dataSetCacheManager.isLoaded(parsed.url) : false;
      try {
        if (!singleFrameOnly) {
          if(pinnedUri!==parsed.url){
            const sourceStarted=performance.now();
            releaseSource();
            await dicomLoader.wadouri.dataSetCacheManager.load(parsed.url,dicomLoader.wadouri.getLoaderForScheme(parsed.scheme),imageId);
            pinnedUri=parsed.url;check();
            loadingTotals.sourceLoadMs+=performance.now()-sourceStarted;
          }
        }
        const decodeStarted=performance.now();
        const image = await core.imageLoader.loadImage(imageId, { preScale: { enabled: false } });
        loadingTotals.decodeMs+=performance.now()-decodeStarted;const prepareStarted=performance.now();
        check(); const raw = image.getPixelData();
        // Move pixels when the loader has not cached them; never detach a shared cached image.
        const sourceBuffer = dicomLoader.wadouri.dataSetCacheManager.get(parsed.url)?.byteArray?.buffer;
        const pixels = core.cache.getImage(imageId) || raw.buffer===sourceBuffer || raw.byteOffset!==0 || raw.byteLength!==raw.buffer.byteLength || !(raw.buffer instanceof ArrayBuffer) ? raw.slice() : raw;
        const scaled = image.preScale?.scaled;
        const canTrustMinMax = !scaled && Number.isFinite(image.minPixelValue) && Number.isFinite(image.maxPixelValue) && image.minPixelValue <= image.maxPixelValue;
        loadingTotals.pixelPreparationMs+=performance.now()-prepareStarted;const transferStarted=performance.now();
        await request('slice', { index, pixels, slope: scaled ? 1 : frame.slope, intercept: scaled ? 0 : frame.intercept, ...(canTrustMinMax ? { minPixelValue: image.minPixelValue, maxPixelValue: image.maxPixelValue } : {}) }, [pixels.buffer]);
        loadedSet.add(index);
        loadingTotals.transferToWorkerMs+=performance.now()-transferStarted;const cleanupStarted=performance.now();
      check(); count++;
        if (singleFrameOnly && !wasLoaded && dicomLoader.wadouri.dataSetCacheManager.isLoaded(parsed.url)) dicomLoader.wadouri.dataSetCacheManager.unload(parsed.url);
        core.cache.getImageLoadObject(imageId) && core.cache.removeImageLoadObject(imageId, { force: true });
        loadingTotals.cleanupMs+=performance.now()-cleanupStarted;loadingTotals.loaded=count;backend.loadedSlices=count;
        const now = performance.now();
        if (count === 1 || count === order.length || now - lastProgressAt >= 200) {
          lastProgressAt = now;
          mark('loading', { loaded: count, total: order.length, progressive: backgroundLoading });
        }
        const bgCostMs = backend.bgTickMs || backend.lastBgBurstMs || 0;
        const uiIntervalMs = Math.min(4000, Math.max(500, Math.round(bgCostMs * 14)));
        if (backgroundLoading && count > lastUiLoaded && backend.inFlight === 0 && now - lastUiUpdateAt >= uiIntervalMs) {
          if (backend.bgTickMs > 0) backend.lastBgBurstMs = backend.bgTickMs;
          backend.bgTickMs = 0;
          lastUiUpdateAt = now; lastUiLoaded = count;
          window.dispatchEvent(new CustomEvent('orbital:web-cpu-slices-updated', { detail: { loaded: count, total: order.length, complete: false } }));
        }
        if(count%8===0||count===order.length){boundedPush(loadingBatches,{atMs:rounded(performance.now()-start),...loadingTotals},100);sampleMemory();}
      } catch (err) {
        if (singleFrameOnly && !wasLoaded && dicomLoader.wadouri.dataSetCacheManager.isLoaded(parsed.url)) dicomLoader.wadouri.dataSetCacheManager.unload(parsed.url);
        core.cache.getImageLoadObject(imageId) && core.cache.removeImageLoadObject(imageId, { force: true });
        throw err;
      }
    };
    const cores = (navigator as any).hardwareConcurrency || 2;
    const mem = (navigator as any).deviceMemory || 4;
    const concurrency = !singleFrameOnly ? 1 : (mem <= 4 || cores <= 4) ? 2 : Math.min(4, Math.max(2, Math.floor(cores / 2)));
    const initialTarget = Math.min(8, order.length);
    const runPool = async (limit: number) => {
      let failed: any = null;
      const workerTask = async () => {
        while (!failed && !closed && !signal.aborted) {
          const index = remaining.shift();
          if (index === undefined) return;
          remainingSet.delete(index);
          if (backend.inFlight > 0) {
            const yieldStarted = performance.now();
            await new Promise(resolve => setTimeout(resolve, 16));
            loadingTotals.yieldMs += performance.now() - yieldStarted;
            if (closed || signal.aborted) return;
          }
          await loadOne(index);
        }
      };
      await Promise.all(Array.from({ length: limit }, () => workerTask().catch(err => { if (!failed) failed = err; })));
      if (failed) throw failed;
    };
    while (count < initialTarget && remaining.length > 0) {
      const idx = remaining.shift()!;
      remainingSet.delete(idx);
      await loadOne(idx);
    }
    if (remaining.length > 0) {
      firstOpenMs = Math.round(performance.now() - start);
      backgroundLoading = true;
      mark('loading', { loaded: count, total: order.length, progressive: true });
      void runPool(concurrency).then(() => {
        if (closed || signal.aborted) return;
        backend.ready = true;
        for (const w of readyWaiters.splice(0)) w.resolve();
        mark('ready', { total: order.length });
        window.dispatchEvent(new CustomEvent('orbital:web-cpu-slices-updated', { detail: { loaded: count, total: order.length, complete: true } }));
      }).catch(error => {
        if (!closed && error?.name !== 'AbortError') { mark('error', { message: error?.message || String(error?.error || error) }); close(); }
      }).finally(() => { releaseSource(); });
      return backend;
    }
    check(); backend.ready = true;
    for (const w of readyWaiters.splice(0)) w.resolve();
    if (firstOpenMs === null) firstOpenMs = Math.round(performance.now() - start);
    mark('ready', { total: order.length });
    (window as any).__orbitalWebCpu = Object.assign(backend,{stats:()=>request('stats',{})});
    return backend;
  } catch (error) { mark('error', { message: error.message }); close(); throw error; }
  finally { if (!backgroundLoading) releaseSource(); }
}
