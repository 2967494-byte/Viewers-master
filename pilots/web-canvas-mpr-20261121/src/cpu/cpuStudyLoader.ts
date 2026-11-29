import { readDicomMetadataFromFile } from '../lib/readDicomMetadataFast.js';
import { selectCpuSeries, type CpuSeries, type Pixels } from './cpuGeometry';
import type { CpuWorkerClient } from './CpuWorkerClient';

export type CpuProgress = { text: string; percent: number; loaded?: number; total?: number };

type DicomImageLoader = typeof import('@cornerstonejs/dicom-image-loader').default;

let dicomImageLoader: DicomImageLoader | null = null;
let decoderReady = false;

const active = (signal: AbortSignal) => {
  if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
};

export function cpuMemoryBudget(deviceMemory?: number) {
  return (
    Math.min(1024, Math.max(256, Number.isFinite(deviceMemory) ? (deviceMemory * 1024) / 5 : 768)) *
    1024 ** 2
  );
}

async function ensureDecoder() {
  if (!dicomImageLoader) {
    const mod = await import('@cornerstonejs/dicom-image-loader');
    dicomImageLoader = (mod as any).default || mod;
  }
  if (!decoderReady) {
    dicomImageLoader.init({ maxWebWorkers: 2 });
    decoderReady = true;
  }
  return dicomImageLoader;
}

/** Local-folder pilot path only — no CRM/S3 token resolve. */
export async function cpuSources(
  files: File[] | null,
  signal: AbortSignal,
  report: (value: CpuProgress) => void
) {
  if (!files?.length) {
    throw new Error('Выберите DICOM-файлы или папку.');
  }
  const items = [];
  for (let i = 0; i < files.length; i++) {
    active(signal);
    if (/\.(json|png|jpe?g|txt|pdf)$/i.test(files[i].name)) continue;
    try {
      const { dataset } = await readDicomMetadataFromFile(files[i]);
      items.push({ dataset, source: files[i] });
    } catch {
      /* Non-DICOM companions are skipped. */
    }
    report({
      text: `Читаем метаданные: ${i + 1} / ${files.length}`,
      percent: 5 + ((i + 1) / files.length) * 10,
    });
  }
  active(signal);
  if (!items.length) throw new Error('В выбранных файлах не найдены DICOM-изображения.');
  return items;
}

export async function loadCpuStudy(
  items: Awaited<ReturnType<typeof cpuSources>>,
  worker: CpuWorkerClient,
  signal: AbortSignal,
  report: (value: CpuProgress) => void,
  onSeries: (series: CpuSeries) => void,
  onSlice: () => void
) {
  const budget = cpuMemoryBudget((navigator as any).deviceMemory);
  report({
    text: `Бюджет памяти CPU: ${(budget / (1024 * 1024)).toFixed(0)} МиБ`,
    percent: 14,
  });
  const series = selectCpuSeries(items, budget);
  report({ text: 'Инициализация декодера DICOM…', percent: 15 });
  const loader = await ensureDecoder();
  active(signal);
  await worker.request('init', { geometry: series.geometry, budget });
  onSeries(series);

  const middle = Math.floor(series.frames.length / 2);
  const ordered = series.frames
    .map((_frame, i) => i)
    .sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle));

  let loaded = 0;
  let pinned: { source: File; localId: string; index: number } | null = null;
  const release = () => {
    if (!pinned) return;
    loader.wadouri.dataSetCacheManager.unload(String(pinned.index));
    loader.wadouri.fileManager.remove(pinned.index);
    pinned = null;
  };

  try {
    for (const index of ordered) {
      active(signal);
      const frame = series.frames[index];
      if (pinned?.source !== frame.source) {
        release();
        const file = frame.source as File;
        const localId = loader.wadouri.fileManager.add(file);
        const fileIndex = Number(localId.split(':')[1]);
        pinned = { source: file, localId, index: fileIndex };
        await loader.wadouri.dataSetCacheManager.load(
          String(fileIndex),
          loader.wadouri.loadFileRequest,
          localId
        );
      }
      const decoded = loader.wadouri.loadImage(`${pinned.localId}&frame=${frame.frame + 1}`, {
        preScale: { enabled: false },
      });
      const image = await decoded.promise;
      active(signal);
      const source = image.getPixelData() as Pixels;
      if (source.length !== frame.rows * frame.columns) {
        throw new Error('Размер декодированного среза не совпадает с метаданными.');
      }
      const pixels = source.slice() as Pixels;
      await worker.request(
        'slice',
        { index, pixels, slope: frame.slope, intercept: frame.intercept },
        [pixels.buffer]
      );
      active(signal);
      loaded++;
      report({
        text: `Загружено ${loaded} / ${series.frames.length} срезов`,
        percent: 15 + (loaded / series.frames.length) * 85,
        loaded,
        total: series.frames.length,
      });
      if (loaded < 4 || loaded % 8 === 0 || loaded === series.frames.length) onSlice();
    }
  } finally {
    release();
  }
  return series;
}
