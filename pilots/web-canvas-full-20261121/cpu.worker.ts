import { cpuSampler } from '../web-canvas-mpr-20261121/src/cpu/cpuGeometry';
import { renderIndexedPlane, buildFrameTable, type FrameTable } from './indexSampling';
import { renderDirectPlane } from './directCpu';
import { BoundedGpu } from './boundedGpu';
import { BrickVolume, isBrickablePixels, brickSampler } from './brickVolume';

// The only owner of the original voxel buffers. MPR and CPR share these frames.
let geometry: any, frames: any[] = [], bytes = 0, budget = Infinity;
let brickVolume: BrickVolume | null = null, brickDisabled = false;
let volumeVersion = 0, framesVersion = 0, cachedFrameTable: FrameTable | null = null, volumeMin = Infinity, volumeMax = -Infinity;
let computeMode='auto',gpu:BoundedGpu|null=null,gpuFailure='',lastCalculation:any=null,lastGpuStats:any=null,gpuCacheEnabled=true;
const cancelledGen = new Map<string, number>();
const CPU_PLANE_CACHE_LIMIT = 24 * 1024 * 1024;
const CPU_PLANE_MAX_ENTRY = 12 * 1024 * 1024;
const planeCache = new Map<string, { width: number; height: number; pixels: Float32Array; bytes: number; cpuPath: string }>();
let planeCacheBytes = 0;
function clearPlaneCache(){planeCache.clear();planeCacheBytes=0;}
function getFrameTable(){return (cachedFrameTable ||= buildFrameTable(geometry.dimensions, frames));}
function releaseGpu(){if(gpu){gpu.dispose();lastGpuStats=gpu.stats();gpu=null;}}
const pause = () => new Promise(resolve => setTimeout(resolve, 0));
const scope: DedicatedWorkerGlobalScope = self as any;
scope.onmessage = async ({ data: { id, kind, payload } }) => {
  if (kind === 'cancel') {
    const vpKey = payload?.viewportId || 'default';
    cancelledGen.set(vpKey, (cancelledGen.get(vpKey) || 0) + 1);
    if (id) scope.postMessage({ id, result: { cancelled: true } });
    return;
  }
  const receivedEpochMs=performance.timeOrigin+performance.now();
  try {
    let result: any, transfer: Transferable[] = [];
    if (kind === 'init') { releaseGpu();geometry = payload.geometry; frames = []; brickVolume = null; brickDisabled = false; bytes = 0; budget = payload.budget || Infinity;computeMode=payload.computeMode||'auto';gpuCacheEnabled=payload.gpuCacheEnabled!==false;gpuFailure='';lastCalculation=null;lastGpuStats=null;framesVersion++;cachedFrameTable=null;clearPlaneCache();cancelledGen.clear();volumeMin=Infinity;volumeMax=-Infinity; }
    else if (kind === 'slice') {
      if(gpu){await gpu.idle();gpu.clearCache();}
      if (payload.pixels.length !== geometry.dimensions[0] * geometry.dimensions[1]) throw Error('Неверный размер среза');
      const nextBytes = bytes + payload.pixels.byteLength - (frames[payload.index]?.byteLength || frames[payload.index]?.pixels?.byteLength || 0);
      if(nextBytes>budget)throw Error('Декодированные пиксели превышают выбранный лимит памяти. Увеличьте лимит перед повторным открытием.');
      bytes=nextBytes;
      const px = payload.pixels, s = payload.slope, b = payload.intercept;
      let lo = Infinity, hi = -Infinity;
      if (Number.isFinite(payload.minPixelValue) && Number.isFinite(payload.maxPixelValue) && payload.minPixelValue <= payload.maxPixelValue) {
        lo = payload.minPixelValue;
        hi = payload.maxPixelValue;
      } else {
        for (let i = 0; i < px.length; i++) { const v = px[i]; if (v < lo) lo = v; if (v > hi) hi = v; }
      }
      if (Number.isFinite(lo) && Number.isFinite(hi)) {
        const a = lo * s + b, c = hi * s + b;
        const sMin = a < c ? a : c, sMax = a > c ? a : c;
        if (sMin < volumeMin) volumeMin = sMin;
        if (sMax > volumeMax) volumeMax = sMax;
      }
      if (!brickDisabled && isBrickablePixels(px) && Number.isFinite(lo) && Number.isFinite(hi)) {
        if (!brickVolume) brickVolume = new BrickVolume(geometry.dimensions, !(lo >= 0 && hi > 32767));
        if (brickVolume.ensureCompatible(lo, hi)) {
          brickVolume.setSlice(payload.index, px, s, b, lo, hi);
          frames[payload.index] = { slope: s, intercept: b, byteLength: px.byteLength };
        } else {
          brickVolume.unbrickToFrames(frames);
          brickVolume = null;
          brickDisabled = true;
          frames[payload.index] = { pixels: px, slope: s, intercept: b, byteLength: px.byteLength };
        }
      } else {
        if (brickVolume) {
          brickVolume.unbrickToFrames(frames);
          brickVolume = null;
        }
        brickDisabled = true;
        frames[payload.index] = { pixels: px, slope: s, intercept: b, byteLength: px.byteLength };
      }
      framesVersion++;cachedFrameTable=null;clearPlaneCache();
    } else if (kind === 'stats') {
      result = { bytes, frames: frames.filter(Boolean).length, dimensions: geometry.dimensions,computeMode,lastCalculation,gpu:gpu?.stats()||lastGpuStats,gpuFailure };
    } else if(kind==='cache'){
      gpuCacheEnabled=payload.enabled!==false;await gpu?.idle();gpu?.setCacheEnabled(gpuCacheEnabled);result={enabled:gpuCacheEnabled};
    } else if(kind==='compute'){
      if(!['auto','gpu','cpu'].includes(payload.mode))throw Error('Неверный режим расчёта');
      computeMode=payload.mode;
      if(computeMode==='cpu'){await gpu?.idle();releaseGpu();}else gpuFailure='';
      result={mode:computeMode};
    } else if (kind === 'cancel3d') { volumeVersion++; }
    else if (kind === 'plane' || kind === 'curved' || kind==='reference') {
      const p = payload;
      const width = kind === 'curved' ? p.columns.length : p.width;
      const height = p.height, slab = p.slab || 1;
      if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > 4096 || height > 4096 || !Number.isInteger(slab) || slab < 1 || slab > 512) throw Error('Некорректная сетка расчёта');
      const started=performance.now();let calculated:any=null,reason='',gpuInitMs=0;
      if(kind==='plane'&&computeMode!=='cpu'&&!gpuFailure&&(computeMode==='gpu'||width*height>=4096)){
        try{if(!gpu){const initStarted=performance.now();gpu=new BoundedGpu(computeMode==='gpu',gpuCacheEnabled);gpuInitMs=performance.now()-initStarted;}calculated=await gpu.render(geometry,frames,p,brickVolume);}
        catch(error){reason=error.message;if(!(error instanceof RangeError)){gpuFailure=reason;releaseGpu();}}
      }
      if(kind!=='reference'){
        const usedGpu=!!calculated;
        if(!calculated){
          const vpKey = p.viewportId || 'default';
          const gen = cancelledGen.get(vpKey) || 0;
          const isCancelled = () => (cancelledGen.get(vpKey) || 0) !== gen;
          const q5=(n:number)=>Math.round(n*1e5), q7=(n:number)=>Math.round(n*1e7);
          const planeKey = kind === 'plane' && slab === 1
            ? `${framesVersion}|${width}x${height}|${q5(p.origin[0])},${q5(p.origin[1])},${q5(p.origin[2])}|${q7(p.u[0])},${q7(p.u[1])},${q7(p.u[2])}|${q7(p.v[0])},${q7(p.v[1])},${q7(p.v[2])}`
            : '';
          const hit = planeKey ? planeCache.get(planeKey) : undefined;
          if (hit) {
            planeCache.delete(planeKey);
            planeCache.set(planeKey, hit);
            calculated = { width: hit.width, height: hit.height, pixels: hit.pixels.slice(), cpuPath: hit.cpuPath, cacheHit: true, cpuTiming: { activeMs: Math.round((performance.now() - started) * 1000) / 1000, yieldMs: 0 } };
          } else {
            calculated=(kind==='plane'?await renderDirectPlane(geometry,frames,p,isCancelled,brickVolume):null)||await renderIndexedPlane(geometry,frames,p,kind==='curved',isCancelled,brickVolume?undefined:getFrameTable(),brickVolume);
            if(planeKey&&(calculated.cpuPath==='direct-orthogonal'||calculated.cpuPath==='trilinear')&&calculated.pixels.byteLength<=CPU_PLANE_MAX_ENTRY){
              const stored={width:calculated.width,height:calculated.height,pixels:calculated.pixels.slice(),bytes:calculated.pixels.byteLength,cpuPath:calculated.cpuPath};
              planeCache.set(planeKey,stored);planeCacheBytes+=stored.bytes;
              while(planeCacheBytes>CPU_PLANE_CACHE_LIMIT&&planeCache.size>0){
                const oldestKey=planeCache.keys().next().value;
                const oldest=planeCache.get(oldestKey);planeCache.delete(oldestKey);
                if(oldest)planeCacheBytes-=oldest.bytes;
              }
            }
          }
        }
        if (kind === 'plane') {
          const minPx = Number.isFinite(volumeMin) ? Math.floor(volumeMin) : -1024;
          let maxPx = Number.isFinite(volumeMax) ? Math.ceil(volumeMax) : 3071;
          if (maxPx <= minPx) maxPx = minPx + 1;
          calculated.minPixelValue = minPx;
          calculated.maxPixelValue = maxPx;
        }
        lastCalculation={mode:usedGpu?'gpu':'cpu',kind,durationMs:Math.round((performance.now()-started)*100)/100,
          reason:usedGpu?'bounded-gpu':reason||gpuFailure||(kind==='curved'?'curved-cpu':computeMode==='cpu'?'selected-cpu':'small-frame'),
          gpuInitMs,cpuPath:calculated.cpuPath||null,cpuCacheHit:Boolean(calculated.cacheHit),cpuTiming:calculated.cpuTiming||null,stages:calculated.stages||null,packing:calculated.packing||null,cache:calculated.cache||null,tiles:calculated.gpuTiles||0,uploadedBytes:calculated.uploadedBytes||0,gpu:gpu?.stats()||lastGpuStats};
        calculated.calculation=lastCalculation;result=calculated;transfer=[calculated.pixels.buffer];
      }else{
      const sample = brickVolume ? brickSampler(geometry, brickVolume) : cpuSampler(geometry, frames);
      const pixels = new Float32Array(width * height);
      let deadline = performance.now() + 10;
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const column = kind === 'curved' ? p.columns[x] : p;
          const origin = column.origin, v = column.v, u = kind === 'curved' ? [0, 0, 0] : p.u;
          const normal = column.normalStep || [0, 0, 0];
          const ray = sample.prepareLine([
            origin[0] + x * u[0] + y * v[0], origin[1] + x * u[1] + y * v[1], origin[2] + x * u[2] + y * v[2],
          ], normal);
          let count = 0, sum = 0, max = -Infinity, min = Infinity;
          for (let s = 0; s < slab; s++) {
            const value = ray(s - (slab - 1) / 2);
            if (Number.isFinite(value)) { count++; sum += value; max = Math.max(max, value); min = Math.min(min, value); }
          }
          pixels[y * width + x] = count ? p.projection === 'max' ? max : p.projection === 'min' ? min : sum / count : NaN;
        }
        if (performance.now() > deadline) { await pause(); deadline = performance.now() + 10; }
      }
      result = { width, height, pixels }; transfer = [pixels.buffer];
      }
    } else if (kind === 'volume3d') {
      const version = ++volumeVersion, original = geometry.dimensions;
      // This optional display buffer is independent of the original MPR data.
      const limit = payload.maxBytes || 64 * 1024 ** 2;
      if (payload.original && original.reduce((n,d)=>n*d,2) > 2 * 1024 ** 3) throw Error('Исходная 3D-модель требует более 2 ГиБ дополнительного буфера. Выберите ограниченный бюджет 3D. Исходные MPR-срезы сохраняются.');
      let factor = 1;
      while (!payload.original && original.reduce((n, d) => n * Math.max(2, Math.ceil(d / factor)), 2) > limit) factor++;
      const dimensions = original.map(d => Math.max(2, Math.ceil(d / factor)));
      const strides = original.map((d, i) => (d - 1) / (dimensions[i] - 1));
      const values = new Int16Array(dimensions.reduce((n, d) => n * d, 1));
      const sample = brickVolume ? brickSampler(geometry, brickVolume) : cpuSampler(geometry, frames), m = geometry.indexToWorld;
      let at = 0;
      for (let z = 0; z < dimensions[2]; z++) {
        if (version !== volumeVersion) throw new DOMException('Cancelled', 'AbortError');
        const k = z * strides[2];
        for (let y = 0; y < dimensions[1]; y++) {
          const j = y * strides[1];
          for (let x = 0; x < dimensions[0]; x++) {
            const i = x * strides[0];
            const value = sample(m[0]*i+m[4]*j+m[8]*k+m[12], m[1]*i+m[5]*j+m[9]*k+m[13], m[2]*i+m[6]*j+m[10]*k+m[14]);
            values[at++] = Number.isFinite(value) ? Math.max(-32768, Math.min(32767, Math.round(value))) : -32768;
          }
        }
        scope.postMessage({ id, progress: Math.round((z + 1) * 100 / dimensions[2]) });
        await pause();
      }
      result = { values, dimensions, strides, factor }; transfer = [values.buffer];
    } else throw Error('Неизвестная операция');
    if(result?.calculation)result.calculation.messageTiming={receivedEpochMs,replyEpochMs:performance.timeOrigin+performance.now()};
    scope.postMessage({ id, result }, transfer);
  } catch (error) { scope.postMessage({ id, error: error.name === 'AbortError' ? 'cancelled' : error.message }); }
};
