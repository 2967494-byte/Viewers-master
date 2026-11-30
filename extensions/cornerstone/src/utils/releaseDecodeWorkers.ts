import { EVENTS, eventTarget, getWebWorkerManager } from '@cornerstonejs/core';

const DEFAULT_IDLE_RELEASE_MS = 5000;
let lifecycleInstalled = false;

/** Terminate idle Cornerstone dicomImageLoader WASM workers to release worker & WASM memory. */
export function releaseDecodeWorkers(workerManager: any = getWebWorkerManager()): boolean {
  const reg = workerManager?.workerRegistry?.dicomImageLoader;
  if (!reg || reg.processing) return false;
  if (Array.isArray(reg.loadCounters) && reg.loadCounters.some((c: number) => c > 0)) return false;
  if (!Array.isArray(reg.instances) || reg.instances.every((instance: unknown) => instance === null)) {
    return false;
  }
  workerManager.terminate('dicomImageLoader');
  return true;
}

/** Ensure dicomImageLoader worker instances exist before starting a new decode batch. */
export function ensureDecodeWorkers(
  minWorkers?: number,
  workerManager: any = getWebWorkerManager()
): boolean {
  const reg = workerManager?.workerRegistry?.dicomImageLoader;
  if (!reg?.workerFn || reg.processing) return false;
  if (Array.isArray(reg.loadCounters) && reg.loadCounters.some((c: number) => c > 0)) return false;
  const currentCount = Array.isArray(reg.instances) ? reg.instances.length : 0;
  const target = Math.max(currentCount || 1, Number(minWorkers) || 0);
  const hasTerminatedSlot = Array.isArray(reg.instances) && reg.instances.some((instance: unknown) => instance === null);
  if (hasTerminatedSlot || currentCount < target) {
    workerManager.registerWorker('dicomImageLoader', reg.workerFn, {
      maxWorkerInstances: target,
      overwrite: true,
    });
    return true;
  }
  return false;
}

/** Automatically release idle decode workers after volume loading finishes or study resources close. */
export function installDecodeWorkerLifecycle(idleMs = DEFAULT_IDLE_RELEASE_MS): () => void {
  if (lifecycleInstalled) return () => {};
  lifecycleInstalled = true;

  let timer: ReturnType<typeof setTimeout> | null = null;
  const cancelTimer = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const onVolumeCompleted = () => {
    cancelTimer();
    timer = setTimeout(() => {
      timer = null;
      releaseDecodeWorkers();
    }, idleMs);
  };

  const onVolumeLoaded = () => {
    cancelTimer();
    ensureDecodeWorkers();
  };

  const onReleaseStudy = () => {
    cancelTimer();
    releaseDecodeWorkers();
  };

  eventTarget.addEventListener(EVENTS.IMAGE_VOLUME_LOADING_COMPLETED, onVolumeCompleted);
  eventTarget.addEventListener(EVENTS.VOLUME_LOADED, onVolumeLoaded);
  if (typeof window !== 'undefined') {
    window.addEventListener('orbital:release-study-resources', onReleaseStudy);
  }

  return () => {
    cancelTimer();
    eventTarget.removeEventListener(EVENTS.IMAGE_VOLUME_LOADING_COMPLETED, onVolumeCompleted);
    eventTarget.removeEventListener(EVENTS.VOLUME_LOADED, onVolumeLoaded);
    if (typeof window !== 'undefined') {
      window.removeEventListener('orbital:release-study-resources', onReleaseStudy);
    }
    lifecycleInstalled = false;
  };
}
