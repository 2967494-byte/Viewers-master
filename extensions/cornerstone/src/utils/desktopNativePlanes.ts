import * as core from '@cornerstonejs/core';
import { ToolGroupManager, annotation } from '@cornerstonejs/tools';
import { createNativeDentalRaster } from '../components/ManualPanorama/nativeDentalRaster';
const { validateManifest } = require('../../../../shared/volume/manifest.cjs');
const { cachePreparedPlane, planeDisplayProperties } = require('../../../../shared/volume/cornerstonePlaneAdapter.cjs');
const { createLatestPlaneQueue, createProgressivePlanePump } = require('../../../../shared/volume/latestPlaneQueue.cjs');
const { calculatePlaneTiles } = require('../../../../shared/volume/planeTiles.cjs');
const { registerPlanePresentation, copyCamera } = require('../../../../shared/volume/planePresentation.cjs');
const { installCanvasPlaneCamera } = require('../../../../shared/volume/canvasPlaneCamera.cjs');
const { axisForId, initialPlane, cameraPlane, samePlane, dot } = require('../../../../shared/volume/planeNavigation.cjs');

const endpoint = '/3dviewer/desktop-volume/v1';
const stateEvent = 'orbital:native-plane-state';
let sessionPromise, session, sessionError, nextSession = 0, listening = false;
let sessionSeries, sessionEpoch = 0, openingAbort, closing = Promise.resolve();

export function isDesktopNativePlanes() {
  const config = (window as any).config?.desktopPreparedVolume;
  return config?.enabled === true && ['planes', 'web-bricks'].includes(config.backend) &&
    ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname);
}
const notify = () => document.dispatchEvent(new Event(stateEvent));
const planeFor = (manifest, camera, thickness = undefined) => cameraPlane(manifest, camera, thickness ? { slabThickness: thickness } : undefined);
const params = m => new URLSearchParams({ seriesUID: m.seriesInstanceUID, identity: m.sourceIdentity });
const isVec3 = v => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);
const isValidCamera = c => Boolean(c && isVec3(c.focalPoint) && isVec3(c.viewPlaneNormal) && isVec3(c.viewUp) &&
  Math.hypot(...c.viewPlaneNormal) > 1e-8 && Math.hypot(...c.viewUp) > 1e-8 &&
  Number.isFinite(c.parallelScale) && c.parallelScale > 0);
const isViewportStackReady = viewport => {
  if (!viewport || viewport.type !== core.Enums.ViewportType.STACK) return false;
  if (viewport.useCPURendering) {
    if (viewport._cpuFallbackEnabledElement) {
      return Boolean(viewport._cpuFallbackEnabledElement.image && viewport._cpuFallbackEnabledElement.metadata);
    }
    return isValidCamera(viewport.getCamera?.());
  }
  if (core.Enums?.ViewportStatus?.LOADING && viewport.viewportStatus === core.Enums.ViewportStatus.LOADING) return false;
  if (typeof viewport.getActor === 'function' && !viewport.getActor(viewport.id) && !viewport._imageData) return false;
  return true;
};
export function getDesktopNativeState(viewportId) {
  const record = session?.records.get(viewportId);
  return record ? { index: record.index, total: session.manifest.dimensions[record.axis],
    pending: record.pending || record.partial || record.awaitingRender, partial: !!record.partial, progress: record.progress, error: record.error,
    hasImage: !!record.viewport && !!record.resource, ready: !!record.viewport && !record.pending && !record.partial && !record.awaitingRender } :
    sessionError ? { index: 0, total: 0, pending: false, error: sessionError, ready: false } : null;
}
export function subscribeDesktopNativeState(callback) {
  document.addEventListener(stateEvent, callback);
  return () => document.removeEventListener(stateEvent, callback);
}

/** Async raster capability for the existing dental editor. Deliberately does
 * not expose a fake scalar sampler or create a cache volume in the renderer. */
export function getDesktopNativeDentalRaster() {
  const current = session;
  if (!isDesktopNativePlanes() || !current || current.closed) return null;
  if (!current.dentalRaster) current.dentalRaster = createNativeDentalRaster(async geometry => {
    const key = geometry.slab === 1 ? 'dental-section' : 'dental-panorama';
    const result = await current.queue.request(key, { ...geometry, curved: true });
    if (result.stale || current.closed) throw new DOMException('Cancelled', 'AbortError');
    return result.value;
  }, geometry => current.webBricks?.setArchCorridor(geometry));
  return { manifest: current.manifest, raster: current.dentalRaster };
}
/** Restore the study's initial orthogonal views, rather than fitting the latest oblique raster. */
export function resetDesktopNativePlanes() {
  const current = session;
  if (!isDesktopNativePlanes() || !current || current.closed) return false;
  const records = [...current.records.values()].filter(r => r.viewport && r.initialCamera);
  if (!records.length) return false;
  for (const record of records) record.applying = true;
  try {
    for (const record of records) {
      record.viewport.setCamera(copyCamera(record.initialCamera));
      record.thickness = Math.min(...current.manifest.spacing);
      record.projection = 'mean';
    }
  } finally { for (const record of records) record.applying = false; }
  const viewport = records[0].viewport;
  ToolGroupManager.getToolGroupForViewport(viewport.id, viewport.getRenderingEngine().id)
    ?.getToolInstance('Crosshairs')?.computeToolCenter();
  for (const record of records) { record.requestUpdate?.(true); record.viewport.render(); }
  return true;
}
export function suppressDesktopNativeCamera(viewportId) {
  const record = session?.records.get(viewportId);
  return !record?.viewport || record.applying || record.presenting;
}
// Explicit plane capabilities required by the existing Crosshairs tool. These
// calculate slabs in the worker; they never create a dummy 3D volume/texture.
export function installDesktopNativeCapabilities(viewport) {
  const current = session, record = current?.records.get(viewport.id);
  if (!record) return;
  const m = current.manifest;
  viewport.getSourceVolumeIdentity = () => !current.closed && session === current && record.viewport === viewport
    ? `${m.seriesInstanceUID}:${m.sourceIdentity}:${m.frameOfReferenceUID || ''}` : null;
  viewport.isSourcePlaneReady = () => !current.closed && session === current && record.viewport === viewport &&
    !record.pending && !record.partial && !record.awaitingRender && !record.applying && !record.error &&
    samePlane(record.geometry, planeFor(m, viewport.getCamera(), record.thickness));
  viewport.isMeasurementInputReady = () => {
    if (!viewport.isSourcePlaneReady()) return false;
    const input = record.measurementInput;
    if (!input) return true;
    const camera = viewport.getCamera(), rect = viewport.element.getBoundingClientRect();
    return input.ready && input.imageId === record.resource.image.imageId &&
      ['focalPoint', 'position', 'viewPlaneNormal', 'viewUp'].every(key =>
        camera[key].every((v, i) => Math.abs(v - input.camera[key][i]) < 1e-6)) &&
      Math.abs(camera.parallelScale - input.camera.parallelScale) < 1e-6 &&
      ['left','top','width','height'].every(key => Math.abs(rect[key] - input.rect[key]) < .01);
  };
  viewport.getNavigationBounds = () => ({ dimensions: m.dimensions,
    imageData: { worldToIndex: point => [0, 1, 2].map(axis => dot(point.map((v, k) => v - m.origin[k]), m.direction.slice(axis * 3, axis * 3 + 3)) / m.spacing[axis]) } });
  viewport.getSourceLayerState = () => ({ index: record.index, count: m.dimensions[record.axis] });
  viewport.scrollSourceLayers = (index: number) => scrollDesktopNativePlane(viewport.id, index);
  const minimum = core.CONSTANTS.RENDERING_DEFAULTS.MINIMUM_SLAB_THICKNESS;
  viewport.getSlabThickness = () => record.thickness ?? minimum;
  viewport.setSlabThickness = value => {
    if (!Number.isFinite(value) || value <= 0 || value > 100) throw Error('Некорректная толщина слоя');
    record.thickness = value; void record.requestUpdate?.(true);
  };
  viewport.resetSlabThickness = () => { record.thickness = minimum; void record.requestUpdate?.(true); };
  viewport.setBlendMode = (mode, _actors, immediate = false) => {
    record.projection = mode === core.Enums.BlendModes.MAXIMUM_INTENSITY_BLEND ? 'max' :
      mode === core.Enums.BlendModes.MINIMUM_INTENSITY_BLEND ? 'min' : 'mean';
    if (immediate) void record.requestUpdate?.(true);
  };
}
export async function closeDesktopNativePlanes() {
  const epoch = ++sessionEpoch;
  openingAbort?.abort(); openingAbort = null;
  const current = session;
  session = null; sessionPromise = null; sessionSeries = null;
  sessionError = null;
  notify();
  if (current) {
    current.closed = true;
    current.abort.abort();
    document.dispatchEvent(new CustomEvent('orbital:native-source-closed', { detail: {
      identity: `${current.manifest.seriesInstanceUID}:${current.manifest.sourceIdentity}:${current.manifest.frameOfReferenceUID || ''}`,
    } }));
    for (const record of current.records.values()) {
      const element = record.viewport?.element;
      if (element) for (const item of annotation.state.getAnnotations('Crosshairs', element) || []) {
        if (item.data?.viewportId === record.id) annotation.state.removeAnnotation(item.annotationUID);
      }
      record.unbind?.(); record.unbindCpuCamera?.(); record.unbindCpuCamera = null; record.cpuCameraViewport = null; record.resource?.dispose();
    }
    current.placeholder?.dispose();
    closing = closing.catch(() => {}).then(() => current.queue.close());
  }
  await closing;
  if (epoch !== sessionEpoch) return;
  (window as any).__orbitalNativePlanes = { ready: false, closed: true, backend: 'planes' };
  document.body.classList.remove('native-plane-mode');
  notify();
}

async function ensureSession(displaySet, imageIds) {
  const series = displaySet.SeriesInstanceUID;
  if (sessionPromise && sessionSeries === series) return sessionPromise;
  if (sessionPromise || session) void closeDesktopNativePlanes();
  const epoch = ++sessionEpoch, abort = new AbortController(), waitForClose = closing;
  openingAbort = abort; sessionSeries = series;
  const check = () => { if (abort.signal.aborted || epoch !== sessionEpoch) throw new DOMException('Cancelled', 'AbortError'); };
  sessionError = null;
  sessionPromise = (async () => {
    await waitForClose; check();
    const response = await fetch(`${endpoint}/manifest?seriesUID=${encodeURIComponent(series)}`, { signal: abort.signal });
    check();
    if (response.status === 404) throw Error(((window as any).config?.desktopPreparedVolume?.localOriginal || (window as any).config?.desktopPreparedVolume?.downloadedStudy)
      ? 'Эта серия ещё не подготовлена для нового расчёта. Откройте папку DICOM через запуск реального снимка.'
      : 'В этой локальной тестовой сборке доступен только подготовленный искусственный объём. Загрузка реальных исследований в новый режим ещё не подключена.');
    if (!response.ok) throw Error('Подготовленный объём для расчёта срезов недоступен');
    const manifest = validateManifest(await response.json());
    check();
    const sourceSops = new Set(imageIds.map(id => core.metaData.get('sopCommonModule', id)?.sopInstanceUID));
    const preparedSops = new Set(manifest.frames.map(frame => frame.sopInstanceUID));
    if (manifest.seriesInstanceUID !== displaySet.SeriesInstanceUID || sourceSops.has(undefined) ||
        sourceSops.size !== imageIds.length || preparedSops.size !== imageIds.length ||
        manifest.frames.length !== imageIds.length || manifest.frames.some(frame => !sourceSops.has(frame.sopInstanceUID))) {
      throw Error('Подготовленный объём не соответствует выбранной серии');
    }
    const current: any = { manifest, records: new Map(), id: ++nextSession, abort, closed: false };
    const voi = core.metaData.get('voiLutModule', imageIds[0]) || {};
    const first = value => Number(Array.isArray(value) ? value[0] : value);
    const width = first(voi.windowWidth) > 0 ? first(voi.windowWidth) : 3000;
    const center = Number.isFinite(first(voi.windowCenter)) ? first(voi.windowCenter) : 500;
    current.presentationDefaults = { voiRange: { lower: center - .5 - (width - 1) / 2,
      upper: center - .5 + (width - 1) / 2 }, VOILUTFunction: 'LINEAR' };
    // Local experiment only: keep the existing tools/geometry bridge while
    // calculating bounded rasters in the browser's brick cache, not native code.
    if ((window as any).config?.desktopPreparedVolume?.backend === 'web-bricks') {
      const moduleUrl = '/experimental-mpr/native-client.mjs';
      const { createWebBrickedBackend } = await import(/* webpackIgnore: true */ moduleUrl);
      check();
      current.webBricks = await createWebBrickedBackend(manifest);
      if (abort.signal.aborted || epoch !== sessionEpoch) { current.webBricks.close(); check(); }
    }
    current.queue = createLatestPlaneQueue({
      maxKeys: 5,
      priority: key => current.webBricks && key.startsWith('mpr-') ? 10 : 0,
      calculate: async geometry => {
        if (current.webBricks) return current.webBricks.calculate(geometry);
        const { curved, ...input } = geometry;
        const response = await fetch(`${endpoint}/${curved ? 'curved-raster' : 'plane'}?${params(manifest)}`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input), signal: current.abort.signal,
        });
        if (!response.ok) throw Error('Не удалось рассчитать срез');
        const bytes = await response.arrayBuffer();
        const width = curved ? geometry.columns.length : geometry.width;
        if (bytes.byteLength !== width * geometry.height * 4) throw Error('Неполные данные среза');
        return { width, height: geometry.height, pixels: new Float32Array(bytes) };
      },
      close: async () => {
        if (current.webBricks) { current.webBricks.close(); return; }
        await fetch(`${endpoint}/planes?${params(manifest)}`, { method: 'DELETE', keepalive: true }).catch(() => {});
      },
    });
    session = current;
    document.body.classList.add('native-plane-mode');
    if (!listening) {
      window.addEventListener('beforeunload', () => { void closeDesktopNativePlanes(); });
      window.addEventListener('orbital:release-study-resources', () => { void closeDesktopNativePlanes(); });
      listening = true;
    }
    (window as any).__orbitalNativePlanes = { ready: true, frames: manifest.frames.length, backend: 'planes' };
    return current;
  })();
  try { return await sessionPromise; } catch (error) {
    if (epoch === sessionEpoch) {
      sessionPromise = null; sessionError = String(error.message || error);
      (window as any).__orbitalNativePlanes = { ready: false, closed: false, error: sessionError, backend: 'planes' };
      document.body.classList.add('native-plane-mode'); notify();
    }
    throw error;
  }
}

function cachePlane(current, record, geometry, plane) {
  // Recycle a small ring after the previous cached image is disposed: generic
  // metadata has no per-image delete API and must not grow at pointer cadence.
  const sequence = ++record.sequence;
  const imageSlot = current.webBricks ? sequence % 8 : sequence;
  const resource = cachePreparedPlane({ core, imageId: `native-plane:${current.id}:${record.id}:${imageSlot}`,
    plane, ...geometry, frameOfReferenceUID: current.manifest.frameOfReferenceUID });
  const presentation = record.presentation || current.presentationDefaults;
  const range = presentation?.voiRange;
  if (range) {
    const exact = presentation.VOILUTFunction === 'LINEAR_EXACT';
    resource.image.windowWidth = range.upper - range.lower + (exact ? 0 : 1);
    resource.image.windowCenter = (range.lower + range.upper + (exact ? 0 : 1)) / 2;
    resource.image.voiLUTFunction = presentation.VOILUTFunction || 'LINEAR';
  }
  resource.image.webBrickPartial = !!plane.partial;
  return resource;
}
export async function getDesktopNativeViewportData({ viewportId, displaySet, imageIds }) {
  if (!isDesktopNativePlanes() || !['mpr-axial', 'mpr-coronal', 'mpr-sagittal', 'mpr-3d'].includes(viewportId)) return null;
  const current = await ensureSession(displaySet, imageIds);
  let imageId;
  if (viewportId === 'mpr-3d') {
    // This milestone connects MPR only. Never allocate a hidden full 3D volume.
    if (!current.placeholder) current.placeholder = cachePreparedPlane({ core, imageId: `native-plane:${current.id}:placeholder`,
      plane: { width: 1, height: 1, pixels: new Float32Array([0]) }, origin: current.manifest.origin,
      u: [1, 0, 0], v: [0, 1, 0], frameOfReferenceUID: current.manifest.frameOfReferenceUID });
    imageId = current.placeholder.image.imageId;
  } else {
    let record = current.records.get(viewportId);
    if (!record) {
      record = { id: viewportId, axis: axisForId[viewportId], sequence: 0, pending: true, error: null };
      record.index = Math.floor((current.manifest.dimensions[record.axis] - 1) / 2);
      current.records.set(viewportId, record);
      record.initial = (async () => {
        const geometry = initialPlane(current.manifest, viewportId, record.index);
        const result = await current.queue.request(viewportId, { ...geometry, viewportId });
        if (result.stale || current.closed) throw Error('Открытие среза отменено');
        record.resource = cachePlane(current, record, geometry, result.value);
        record.geometry = geometry; record.pending = false;
      })().catch(error => { record.pending = false; record.error = String(error.message || error); notify(); throw error; });
    }
    await record.initial;
    imageId = record.resource.image.imageId;
  }
  return { viewportType: core.Enums.ViewportType.STACK, desktopNative: true,
    data: [{ StudyInstanceUID: displaySet.StudyInstanceUID, displaySetInstanceUID: displaySet.displaySetInstanceUID,
      imageIds: [imageId], initialImageIndex: 0 }] };
}

export function scrollDesktopNativePlane(viewportId, index) {
  const current = session, record = current?.records.get(viewportId);
  if (!record?.viewport || current.closed) return;
  const m = current.manifest, next = Math.max(0, Math.min(m.dimensions[record.axis] - 1, Math.round(index)));
  const camera = record.viewport.getCamera(), axis = m.direction.slice(record.axis * 3, record.axis * 3 + 3);
  const coordinate = dot(camera.focalPoint.map((v, k) => v - m.origin[k]), axis) / m.spacing[record.axis];
  const delta = axis.map(v => v * (next - coordinate) * m.spacing[record.axis]);
  record.viewport.setCamera({ focalPoint: camera.focalPoint.map((v, k) => v + delta[k]), position: camera.position.map((v, k) => v + delta[k]) });
}

export function bindDesktopNativeViewport({ viewportId, element, servicesManager }) {
  const current = session, record = current?.records.get(viewportId);
  if (!record || !element || current.closed) return () => {};
  const viewport = core.getEnabledElement(element)?.viewport;
  if (!isViewportStackReady(viewport)) return () => {};
  record.unbind?.(); record.viewport = viewport;
  if (record.cpuCameraViewport && record.cpuCameraViewport !== viewport) {
    record.unbindCpuCamera?.();
    record.unbindCpuCamera = null;
    record.cpuCameraViewport = null;
  }
  // Initial setStack must have supplied image metadata before the 3D Canvas
  // navigation adapter can derive its first camera.
  if (viewport.useCPURendering && !record.unbindCpuCamera) {
    const unbindCpu = installCanvasPlaneCamera(viewport);
    if (unbindCpu) {
      record.unbindCpuCamera = unbindCpu;
      record.cpuCameraViewport = viewport;
    }
  }
  const currentCamera = copyCamera(viewport.getCamera());
  if (!isValidCamera(currentCamera)) return () => {};
  record.awaitingRender = true;
  record.displayCamera = currentCamera;
  if (!isValidCamera(record.initialCamera)) record.initialCamera = copyCamera(currentCamera);
  record.presentation = planeDisplayProperties(viewport.getProperties(), record.resource.image);
  const unbindPresentation = registerPlanePresentation(viewport.getRenderingEngine(), viewport, {
    getCamera: () => !current.closed && record.viewport === viewport &&
      !samePlane(record.geometry, planeFor(current.manifest, viewport.getCamera(), record.thickness)) ? record.displayCamera : null,
    applying: value => { record.presenting = value; },
  });
  const group = ToolGroupManager.getToolGroupForViewport(viewportId, viewport.getRenderingEngine().id);
  const failed = error => {
    if (error.name === 'AbortError') return;
    if (!current.closed) { record.pending = false; record.requested = null; record.error = String(error.message || error); notify(); }
  };
  const rememberPresentation = () => {
    const properties = viewport.getProperties(), range = properties.voiRange;
    if (range && Number.isFinite(range.lower) && Number.isFinite(range.upper) && range.upper > range.lower)
      record.presentation = planeDisplayProperties(properties, record.resource.image);
    return record.presentation;
  };
  const onVoi = event => {
    // Cached-plane replacement emits a temporary automatic VOI event.
    // It must not propagate through the normal cross-viewport VOI synchronizer.
    if (record.applying) { event.stopImmediatePropagation(); return; }
    rememberPresentation();
  };
  const publish = async ({ geometry, camera, version = undefined }, result) => {
    if (result.stale || current.closed || record.viewport !== viewport ||
        (version !== undefined && version !== record.webVersion)) return;
    const properties = rememberPresentation(), old = record.resource;
    const replacement = cachePlane(current, record, geometry, result.value);
    const cameraNow = copyCamera(viewport.getCamera());
    record.applying = true;
    // setStack resets VOI and clears the canvas before loading even a cached
    // local image. Keep one fixed window and retain pixels during this replace.
    const fill = viewport.fillWithBackgroundColor;
    if (current.webBricks) viewport.fillWithBackgroundColor = () => {};
    viewport.setDefaultProperties?.(properties);
    try {
      await viewport.setStack([replacement.image.imageId]);
      if (current.closed) throw new DOMException('Cancelled', 'AbortError');
      viewport.setProperties(properties);
      viewport.setCamera(cameraNow);
      record.resource = replacement; record.geometry = geometry; record.displayCamera = camera;
      record.partial = !!result.value.partial; record.awaitingRender = true;
      old.dispose(); viewport.render();
    } catch (error) { replacement.dispose(); throw error; }
    finally { viewport.fillWithBackgroundColor = fill; record.applying = false; }
    const crosshairs = group?.getToolInstance('Crosshairs');
    const existing = current.webBricks && annotation.state.getAnnotations('Crosshairs', viewport.element)
      ?.find(a => a.data.viewportId === viewportId);
    if (existing) {
      // Replacing an annotation at every partial frame discards the active
      // rotation/drag gesture. Refresh only its camera baseline.
      const pose = viewport.getCamera();
      existing.metadata.cameraPosition = [...pose.position];
      existing.metadata.cameraFocalPoint = [...pose.focalPoint];
    } else crosshairs?.initializeViewport({ viewportId, renderingEngineId: viewport.getRenderingEngine().id });
    if (current.webBricks) document.dispatchEvent(new CustomEvent('orbital:web-brick-frame', { detail: {
      viewportId, partial: record.partial, missingPixels: result.value.missingPixels || 0,
      version, voiRange: { ...properties.voiRange },
    } }));
    notify();
  };
  const publishWeb = (target, value) => {
    const task = (record.publication || Promise.resolve()).catch(() => {}).then(() => publish(target, { stale: false, value }));
    record.publication = task;
    return task;
  };
  const pump = createProgressivePlanePump({
    isCurrent: () => !current.closed && record.viewport === viewport && record.requestUpdate === onCamera,
    calculate: async ({ input, version }) => {
      const value = await calculatePlaneTiles(input, async tile => {
        const result = await current.queue.request(viewportId, tile);
        if (result.stale) throw new DOMException('Cancelled', 'AbortError');
        return result.value;
      }, {
        isCurrent: () => !current.closed && record.viewport === viewport && record.requestUpdate === onCamera &&
          (version === undefined || version === record.webVersion),
        onProgress: (done, total) => { record.progress = total ? Math.round(done * 100 / total) : 0; notify(); },
      });
      return value ? { stale: false, value } : { stale: true };
    },
    publish,
    onError: failed,
    onIdle: () => { if (!record.webActive) { record.pending = false; record.progress = null; notify(); } },
  });
  const onCamera = (force = false) => {
    if (record.applying || record.presenting || current.closed) return;
    try {
      const camera = copyCamera(viewport.getCamera()), geometry = planeFor(current.manifest, camera, record.thickness);
      const m = current.manifest, axis = m.direction.slice(record.axis * 3, record.axis * 3 + 3);
      record.index = Math.max(0, Math.min(m.dimensions[record.axis] - 1,
        Math.round(dot(camera.focalPoint.map((v, k) => v - m.origin[k]), axis) / m.spacing[record.axis])));
      if (force !== true && samePlane(record.requested || record.geometry, geometry)) { notify(); return; }
      const step = Math.min(...m.spacing), slab = Math.max(1, Math.round((record.thickness || step) / step));
      if (slab > 512) throw Error('Эта толщина слоя пока не поддерживается в тестовом режиме');
      const input: any = { ...geometry, viewportId, slab, projection: record.projection || 'mean', normalStep: camera.viewPlaneNormal.map(v => v * step) };
      record.requested = geometry; record.pending = true; record.error = null; notify();
      let version;
      if (current.webBricks) {
        record.webAbort?.abort(); record.webAbort = new AbortController();
        version = record.webVersion = (record.webVersion || 0) + 1;
        input.signal = record.webAbort.signal;
      }
      if (current.webBricks && geometry.width * geometry.height * slab <= 64000000) {
        record.webActive = true;
        rememberPresentation();
        const target = { geometry, input, camera, version };
        record.webTarget = target;
        // Coalesce pointer events, but draw the latest requested plane from
        // already resident blocks before waiting for any network request.
        if (!record.previewFrame) record.previewFrame = requestAnimationFrame(() => {
          record.previewFrame = 0;
          const latest = record.webTarget;
          if (current.closed || !latest) return;
          const request = { ...latest.input, previewRange: record.presentation.voiRange, signal: record.webAbort.signal };
          try { void publishWeb(latest, current.webBricks.preview(request)).catch(failed); }
          catch (error) { failed(error); return; }
          void current.queue.request(viewportId, { ...request, onPartial: frame => {
            if (latest.version !== record.webVersion) return;
            record.progress = frame.progress;
            return publishWeb(latest, frame);
          } }).then(async result => {
            if (!result.stale && latest.version === record.webVersion) await publishWeb(latest, result.value);
          }).catch(error => {
            if (latest.version === record.webVersion && error.name !== 'AbortError') failed(error);
          }).finally(() => {
            if (latest.version === record.webVersion && !current.closed) { record.webActive = false; record.pending = false; record.progress = null; notify(); }
          });
        });
        return;
      }
      pump.request({ geometry, input, camera, version });
    } catch (error) { failed(error); }
  };
  record.requestUpdate = onCamera;
  const onDraw = () => {
    if (record.awaitingRender && !record.applying && viewport.getCurrentImageId() === record.resource.image.imageId) {
      record.awaitingRender = false; notify();
    }
  };
  const onWheel = event => {
    if (event.ctrlKey || event.metaKey) return;
    event.preventDefault(); event.stopImmediatePropagation();
    servicesManager.services.viewportGridService.setActiveViewportId(viewportId);
    scrollDesktopNativePlane(viewportId, record.index + Math.sign(event.deltaY));
  };
  const onMeasurementDown = event => {
    if (event.button !== 0) return;
    const name = group?.getActivePrimaryMouseButtonTool();
    if (!name?.startsWith('Dental') || name === 'DentalMagnify') { record.measurementInput = null; return; }
    const rect = element.getBoundingClientRect();
    record.measurementInput = { ready: viewport.isSourcePlaneReady(), imageId: record.resource.image.imageId,
      camera: copyCamera(viewport.getCamera()), rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height } };
    if (!record.measurementInput.ready) { event.preventDefault(); event.stopImmediatePropagation(); }
  };
  element.addEventListener(core.Enums.Events.CAMERA_MODIFIED, onCamera);
  element.addEventListener(core.Enums.Events.VOI_MODIFIED, onVoi, true);
  element.addEventListener(core.Enums.Events.IMAGE_RENDERED, onDraw);
  element.addEventListener('wheel', onWheel, { capture: true, passive: false });
  element.addEventListener('mousedown', onMeasurementDown, true);
  const unbind = () => { cancelAnimationFrame(record.previewFrame); record.previewFrame = 0; record.webAbort?.abort(); unbindPresentation(); element.removeEventListener(core.Enums.Events.CAMERA_MODIFIED, onCamera); element.removeEventListener(core.Enums.Events.VOI_MODIFIED, onVoi, true); element.removeEventListener(core.Enums.Events.IMAGE_RENDERED, onDraw); element.removeEventListener('wheel', onWheel, true); element.removeEventListener('mousedown', onMeasurementDown, true); if (record.viewport === viewport) { record.viewport = null; record.requestUpdate = null; record.measurementInput = null; } };
  record.unbind = unbind;
  if ([...current.records.values()].filter((r: any) => r.viewport).length === 3) group?.getToolInstance('Crosshairs')?.computeToolCenter();
  notify();
  viewport.render();
  return unbind;
}
