import { imageLoader } from '@cornerstonejs/core';
import dicomImageLoader from '@cornerstonejs/dicom-image-loader';
import { s3FileService } from './S3FileService';
import { ORBITAL_S3_SCHEME, parseS3ImageId } from './s3ImageId';
import { getViewerDiagnostics, recordViewerNetwork, recordViewerDecode } from '@ohif/core/src/constants/orbitalViewerDiagnostics';
import { createBoundedImageTasks } from './boundedImageTasks';
import { detachDecodedVolumeSource } from './decodedVolumeSource';
import { getOrbitalDecodeBudget, getOrbitalCpuDecodeBudget } from '@ohif/core/src/constants/orbitalDecodeBudget';
import { getCpuPreparationDiagnostics } from '@ohif/core/src/constants/orbitalCpuPreparation';

export { ORBITAL_S3_SCHEME, orbitalS3ImageId } from './s3ImageId';

type LocalFile = { users: number; localId?: string; pending?: Promise<string>; controller: AbortController; signals: Set<AbortSignal>; bytes?: number };
const localFiles = new Map<string, LocalFile>();
const imageBudget = () => getOrbitalDecodeBudget(undefined,
  typeof window === 'undefined' ? undefined : (window as any).config?.maxNumberOfWebWorkers);
const cpuBudget = () => getOrbitalCpuDecodeBudget(undefined,
  typeof window === 'undefined' ? undefined : (window as any).config?.maxNumberOfWebWorkers);
// Bound decoded files as well as transfers; retain headroom for UI and panorama.
const runImageTask = createBoundedImageTasks(() => imageBudget().pipelines);
// Hold the source File until its decoder slot is available; do not parse more
// DICOM datasets or enqueue more WASM work while the decoder is busy.
const runDecodeTask = createBoundedImageTasks(() => imageBudget().decoders);
const runCpuFetchTask = createBoundedImageTasks(() => cpuBudget().fetches);
const runCpuDecodeTask = createBoundedImageTasks(() => cpuBudget().decoders);
export function getOrbitalImageTaskStats() {
  return {
    budget: imageBudget(),
    cpuBudget: cpuBudget(),
    pipelines: runImageTask.getStats(),
    decoding: runDecodeTask.getStats(),
    cpuFetches: runCpuFetchTask.getStats(),
    cpuDecoding: runCpuDecodeTask.getStats(),
    activeRequests: activeRequests.size,
  };
}
const activeRequests = new Set<() => void>();
export function cancelOrbitalImageTasks() {
  [...activeRequests].forEach(cancel => cancel());
}
let registered = false;

function removeLocalFile(entry: LocalFile) {
  if (!entry.localId) return;
  dicomImageLoader.wadouri.fileManager.remove(Number(entry.localId.split(':')[1]));
  entry.localId = undefined;
}

async function ensureLocalImageId(key: string, entry: LocalFile): Promise<string> {
  const cached = entry.localId;
  if (cached) return cached;

  let pending = entry.pending;
  if (!pending) {
    pending = (async () => {
      const tracked = !!getViewerDiagnostics();
      const before = tracked ? performance.now() : 0;
      let blob: Blob;
      try {
        blob = await s3FileService.getObjectAsBlob(key, entry.controller.signal);
        if (entry.controller.signal.aborted) throw new DOMException('Cancelled', 'AbortError');
        if (tracked) recordViewerNetwork(blob.size, performance.now() - before, true);
      } catch (error) {
        if (tracked && error?.name !== 'AbortError' && !entry.controller.signal.aborted) {
          recordViewerNetwork(0, performance.now() - before, false);
        }
        throw error;
      }
      const filename = key.split('/').pop() || 's3.dcm';
      const file = new File([blob], filename, { type: 'application/dicom' });
      const localId = dicomImageLoader.wadouri.fileManager.add(file);
      entry.bytes = blob.size;
      entry.localId = localId;
      return localId;
    })().finally(() => {
      entry.pending = undefined;
      if (!entry.users) removeLocalFile(entry);
    });
    entry.pending = pending;
  }
  return pending;
}

function loadImage(imageId: string, options?: unknown) {
  const detail=(options as any)?.additionalDetails;
  const cpu=detail?.orbitalCpu ? getCpuPreparationDiagnostics():null;
  const cpuFrame=Number(detail?.cpuFrame)||0, pipelineQueued=performance.now();
  const { key, frame } = parseS3ImageId(imageId);
  const entry = localFiles.get(key) || { users: 0, controller: new AbortController(), signals: new Set<AbortSignal>() };
  localFiles.set(key, entry);
  entry.users++;
  const controller = new AbortController();
  entry.signals.add(controller.signal);
  let decoded: any;
  let released = false;
  let settled = false;
  let disposed = false;
  const release = () => {
    if (released) return;
    released = true;
    entry.signals.delete(controller.signal);
    decoded?.decache?.();
    if (--entry.users === 0) {
      if (localFiles.get(key) === entry) localFiles.delete(key);
      removeLocalFile(entry);
    }
  };
  const isCpu = Boolean(detail?.orbitalCpu);
  const executeDecode = async (localId: string, decodeQueued: number) => {
    cpu?.timing('decoderWaitMs', performance.now() - decodeQueued);
    cpu?.stage('decode', cpuFrame);
    const tracked = !!getViewerDiagnostics();
    const before = tracked || cpu ? performance.now() : 0;
    try {
      decoded = dicomImageLoader.wadouri.loadImage(
        frame ? `${localId}&frame=${frame}` : localId, options as any
      );
      const image = await (decoded?.promise || decoded);
      if (cpu) { cpu.timing('decodeMs', performance.now() - before); cpu.decoded++; }
      if (controller.signal.aborted) throw new DOMException('Cancelled', 'AbortError');
      // Cornerstone's cache, volume events and UI refer to the requested ID.
      // The private dicomfile ID is only a decoder implementation detail.
      image.imageId = imageId;
      detachDecodedVolumeSource(image, options, () => {
        release();
        decoded = undefined;
      });
      if (tracked) recordViewerDecode(performance.now() - before, true);
      return image;
    } catch (error) {
      if (cpu && error?.name !== 'AbortError') cpu.fail(error, 'decode');
      if (tracked && error?.name !== 'AbortError' && !controller.signal.aborted) {
        recordViewerDecode(performance.now() - before, false);
      }
      throw error;
    }
  };
  const fetchLocalId = async () => {
    cpu?.timing('pipelineWaitMs', performance.now() - pipelineQueued);
    cpu?.stage('fetch', cpuFrame);
    const fetchStarted = performance.now();
    const id = await ensureLocalImageId(key, entry);
    cpu?.timing('fetchMs', performance.now() - fetchStarted);
    if (cpu) cpu.fetchedBytes += entry.bytes || 0;
    return id;
  };
  const runCpu = async () => {
    const localId = await runCpuFetchTask(fetchLocalId, controller.signal);
    if (controller.signal.aborted) throw new DOMException('Cancelled', 'AbortError');
    const decodeQueued = performance.now();
    return runCpuDecodeTask(() => executeDecode(localId, decodeQueued), controller.signal);
  };
  const runStandard = () => runImageTask(async () => {
    const localId = await fetchLocalId();
    if (controller.signal.aborted) throw new DOMException('Cancelled', 'AbortError');
    const decodeQueued = performance.now();
    return runDecodeTask(() => executeDecode(localId, decodeQueued), controller.signal);
  }, controller.signal);
  const promise = (isCpu ? runCpu() : runStandard()).catch(error => {
    if(cpu&&error?.name!=='AbortError')cpu.fail(error,'fetch');
    disposed = true;
    throw error;
  }).finally(() => {
    activeRequests.delete(decache);
    settled = true;
    if (disposed) release();
  });
  const decache = () => {
    disposed = true;
    controller.abort();
    if ([...entry.signals].every(signal => signal.aborted)) {
      entry.controller.abort();
      // A new request must not attach to an already cancelled download.
      if (localFiles.get(key) === entry) localFiles.delete(key);
    }
    if (!settled) decoded?.cancelFn?.();
    if (settled) release();
  };
  activeRequests.add(decache);
  return { promise, decache, cancelFn: decache };
}

/** pixels via SDK GetObject — no presigned URLs required */
export function registerOrbitalS3ImageLoader(): void {
  if (registered) return;
  imageLoader.registerImageLoader(ORBITAL_S3_SCHEME, loadImage as any);
  // Read-only counters for local resource comparisons; no timers or reporting requests.
  (window as any).__orbitalImageTaskStats = getOrbitalImageTaskStats;
  window.addEventListener('orbital:release-study-resources', cancelOrbitalImageTasks);
  window.addEventListener('pagehide', cancelOrbitalImageTasks);
  registered = true;
  console.log('[orbital-s3] image loader registered');
}
