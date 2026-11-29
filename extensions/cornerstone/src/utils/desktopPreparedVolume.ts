import * as cornerstone from '@cornerstonejs/core';

// No native dependency in the browser bundle. Enabled only by a local desktop
// server's experimental config, never by a URL flag or user-supplied endpoint.
const { loadPreparedVolume } = require('../../../../shared/volume/cornerstoneAdapter.cjs');
const pending = new Map<string, Promise<any>>();
const active = new Map<string, { dispose: () => void }>();
const controllers = new Set<AbortController>();
let listening = false;

export function disposeDesktopPreparedVolumes() {
  controllers.forEach(controller => controller.abort());
  for (const resource of active.values()) resource.dispose();
  active.clear();
}

export async function getDesktopPreparedVolume({ volumeId, imageIds, displaySet }) {
  const config = (window as any).config?.desktopPreparedVolume;
  if (config?.enabled !== true || !['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname)) {
    return null;
  }
  const cached = cornerstone.cache.getVolume(volumeId);
  if (cached) return cached;
  if (pending.has(volumeId)) return pending.get(volumeId);
  active.get(volumeId)?.dispose();
  active.delete(volumeId);
  if (!listening) {
    window.addEventListener('beforeunload', disposeDesktopPreparedVolumes);
    listening = true;
  }
  const controller = new AbortController();
  controllers.add(controller);
  const task = (async () => {
    const seriesUID = displaySet.SeriesInstanceUID || cornerstone.metaData.get('generalSeriesModule', imageIds[0])?.seriesInstanceUID;
    if (!seriesUID) throw new Error('Не определена серия подготовленного объёма');
    const endpoint = '/3dviewer/desktop-volume/v1';
    const response = await fetch(`${endpoint}/manifest?seriesUID=${encodeURIComponent(seriesUID)}`, { signal: controller.signal });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error('Не удалось прочитать подготовленный объём');
    const manifest = await response.json();
    const bySop = new Map<string, string>();
    for (const id of imageIds) {
      const metadata = cornerstone.metaData.get('sopCommonModule', id);
      const sop = metadata?.sopInstanceUID;
      if (!sop || bySop.has(sop)) throw new Error('Неоднозначные исходные кадры подготовленного объёма');
      bySop.set(sop, id);
    }
    const ordered = manifest.frames.map(frame => bySop.get(frame.sopInstanceUID));
    if (manifest.seriesInstanceUID !== seriesUID || ordered.length !== imageIds.length || ordered.some(id => !id)) {
      throw new Error('Подготовленный объём не соответствует выбранной серии');
    }
    const result = await loadPreparedVolume({
      core: cornerstone, volumeId, manifest, sourceImageIds: ordered, signal: controller.signal,
      readRange: async (offset, length, signal) => {
        const params = new URLSearchParams({ seriesUID, identity: manifest.sourceIdentity, offset: String(offset), length: String(length) });
        const range = await fetch(`${endpoint}/range?${params}`, { signal });
        if (!range.ok) throw new Error('Ошибка чтения данных подготовленного объёма');
        return new Uint8Array(await range.arrayBuffer());
      },
    });
    active.set(volumeId, result);
    (window as any).__orbitalPreparedVolume = { backend: 'gpu', ready: true, frames: manifest.frames.length };
    cornerstone.triggerEvent(cornerstone.eventTarget, cornerstone.Enums.Events.IMAGE_VOLUME_LOADING_COMPLETED, {
      volumeId, FrameOfReferenceUID: manifest.frameOfReferenceUID,
    });
    return result.volume;
  })();
  pending.set(volumeId, task);
  try { return await task; }
  finally { pending.delete(volumeId); controllers.delete(controller); }
}
