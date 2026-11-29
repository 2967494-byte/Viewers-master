import { imageLoader } from '@cornerstonejs/core';
import {
  createTrilinearSampler,
  cross,
  normalize,
  volumeWorldBounds,
  type Point3,
  type Sampler,
} from '@ohif/extension-cornerstone/panorama';
import { s3FileService } from '../../utils/S3FileService';
import { loadCompressedStudy } from '../../utils/s3CompressedStudy';
import { prepareS3Instances } from '../../utils/s3MetadataIndex';
import { registerOrbitalS3ImageLoader } from '../../utils/orbitalS3ImageLoader';

export type RawSliceInput = {
  imageId: string;
  rows: number;
  columns: number;
  pixelData: ArrayLike<number>;
  imagePositionPatient: [number, number, number];
  imageOrientationPatient?: number[];
  pixelSpacing?: number[];
  sliceThickness?: number;
  spacingBetweenSlices?: number;
  slope?: number;
  intercept?: number;
  preScaled?: boolean;
  windowCenter?: number;
  windowWidth?: number;
};

export type NormalizedSlice = {
  imageId: string;
  rows: number;
  columns: number;
  pixelData: ArrayLike<number>;
  ipp: [number, number, number];
  slope: number;
  intercept: number;
  preScaled: boolean;
  zAlongNormal: number;
};

export type LoadedPanoramaVolume = {
  dimensions: [number, number, number]; // [cols, rows, slices]
  spacing: [number, number, number]; // [colSpacing, rowSpacing, sliceSpacing]
  indexToWorld: number[]; // column-major 4x4
  worldToIndex: number[]; // column-major 4x4
  slices: NormalizedSlice[];
  sample: Sampler;
  bounds: [number, number, number, number, number, number];
  up: Point3;
  defaultVoiRange: { lower: number; upper: number };
  indexToWorldPoint: (p: [number, number, number]) => Point3;
  worldToIndexPoint: (p: Point3) => [number, number, number];
  slicePixelToWorld: (px: number, py: number, sliceIndex: number) => Point3;
  worldToSlicePixel: (p: Point3) => [number, number, number];
  sliceIndexForWorldZ: (z: number) => number;
};

function dot(a: Point3, b: Point3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function asVec3(raw: any, fallback: [number, number, number]): [number, number, number] {
  if (Array.isArray(raw) && raw.length >= 3) {
    const x = Number(raw[0]);
    const y = Number(raw[1]);
    const z = Number(raw[2]);
    if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) return [x, y, z];
  }
  return [...fallback];
}

function asFirstNumber(raw: any): number | undefined {
  if (Array.isArray(raw)) raw = raw[0];
  if (raw === null || raw === undefined || raw === '') return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? n : undefined;
}

function invertColumnMajor4x4(m: number[]): number[] {
  // Exact 3x3 linear part + translation inverse (bottom row is [0, 0, 0, 1])
  const a00 = m[0], a01 = m[4], a02 = m[8];
  const a10 = m[1], a11 = m[5], a12 = m[9];
  const a20 = m[2], a21 = m[6], a22 = m[10];
  const tx = m[12], ty = m[13], tz = m[14];

  const c00 = a11 * a22 - a12 * a21;
  const c01 = -(a10 * a22 - a12 * a20);
  const c02 = a10 * a21 - a11 * a20;

  const det = a00 * c00 + a01 * c01 + a02 * c02;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) {
    throw new Error('Вырожденная матрица геометрии DICOM-объёма');
  }
  const invDet = 1 / det;

  const b00 = c00 * invDet;
  const b01 = -(a01 * a22 - a02 * a21) * invDet;
  const b02 = (a01 * a12 - a02 * a11) * invDet;

  const b10 = c01 * invDet;
  const b11 = (a00 * a22 - a02 * a20) * invDet;
  const b12 = -(a00 * a12 - a02 * a10) * invDet;

  const b20 = c02 * invDet;
  const b21 = -(a00 * a21 - a01 * a20) * invDet;
  const b22 = (a00 * a11 - a01 * a10) * invDet;

  const itx = -(b00 * tx + b01 * ty + b02 * tz);
  const ity = -(b10 * tx + b11 * ty + b12 * tz);
  const itz = -(b20 * tx + b21 * ty + b22 * tz);

  return [
    b00, b10, b20, 0,
    b01, b11, b21, 0,
    b02, b12, b22, 0,
    itx, ity, itz, 1,
  ];
}

function mulMat4Vec(m: number[], p: [number, number, number]): Point3 {
  return [
    m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
    m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
    m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14],
  ];
}

function medianPositive(values: number[]): number | undefined {
  const pos = values.filter(v => Number.isFinite(v) && v > 1e-4).sort((a, b) => a - b);
  if (!pos.length) return undefined;
  return pos[Math.floor(pos.length / 2)];
}

/** Build a pure trilinear-sampled LPS volume from decoded DICOM slices. */
export function buildVolumeFromSlices(rawSlices: RawSliceInput[]): LoadedPanoramaVolume {
  if (!rawSlices.length) {
    throw new Error('В исследовании нет срезов для построения панорамы');
  }

  const ref = rawSlices[0];
  const iopRaw = Array.isArray(ref.imageOrientationPatient) && ref.imageOrientationPatient.length >= 6
    ? ref.imageOrientationPatient.map(Number)
    : [1, 0, 0, 0, 1, 0];
  const rowDir = normalize([
    Number.isFinite(iopRaw[0]) ? iopRaw[0] : 1,
    Number.isFinite(iopRaw[1]) ? iopRaw[1] : 0,
    Number.isFinite(iopRaw[2]) ? iopRaw[2] : 0,
  ]);
  const colDir = normalize([
    Number.isFinite(iopRaw[3]) ? iopRaw[3] : 0,
    Number.isFinite(iopRaw[4]) ? iopRaw[4] : 1,
    Number.isFinite(iopRaw[5]) ? iopRaw[5] : 0,
  ]);
  const sliceNormal = normalize(cross(rowDir, colDir));

  // PixelSpacing is [rowSpacing (vertical/colDir), colSpacing (horizontal/rowDir)].
  const ps = Array.isArray(ref.pixelSpacing) ? ref.pixelSpacing : [];
  const rowSpacing = Number(ps[0]) > 0 ? Number(ps[0]) : 1;
  const colSpacing = Number(ps[1]) > 0 ? Number(ps[1]) : rowSpacing;

  const slices: NormalizedSlice[] = rawSlices
    .map(s => {
      const ipp = asVec3(s.imagePositionPatient, [0, 0, 0]);
      return {
        imageId: s.imageId,
        rows: Number(s.rows),
        columns: Number(s.columns),
        pixelData: s.pixelData,
        ipp,
        slope: Number.isFinite(Number(s.slope)) ? Number(s.slope) : 1,
        intercept: Number.isFinite(Number(s.intercept)) ? Number(s.intercept) : 0,
        preScaled: Boolean(s.preScaled),
        zAlongNormal: dot(ipp, sliceNormal),
      };
    })
    .sort((a, b) => a.zAlongNormal - b.zAlongNormal);

  const deltas: number[] = [];
  for (let i = 1; i < slices.length; i++) {
    deltas.push(slices[i].zAlongNormal - slices[i - 1].zAlongNormal);
  }
  const sliceSpacing =
    medianPositive(deltas) ??
    (Number(ref.spacingBetweenSlices) > 0 ? Number(ref.spacingBetweenSlices) : undefined) ??
    (Number(ref.sliceThickness) > 0 ? Number(ref.sliceThickness) : undefined) ??
    rowSpacing;

  const firstIpp = slices[0].ipp;
  const lastIpp = slices[slices.length - 1].ipp;
  const kStep: Point3 =
    slices.length > 1
      ? [
          (lastIpp[0] - firstIpp[0]) / (slices.length - 1),
          (lastIpp[1] - firstIpp[1]) / (slices.length - 1),
          (lastIpp[2] - firstIpp[2]) / (slices.length - 1),
        ]
      : [
          sliceNormal[0] * sliceSpacing,
          sliceNormal[1] * sliceSpacing,
          sliceNormal[2] * sliceSpacing,
        ];

  const col0: Point3 = [rowDir[0] * colSpacing, rowDir[1] * colSpacing, rowDir[2] * colSpacing];
  const col1: Point3 = [colDir[0] * rowSpacing, colDir[1] * rowSpacing, colDir[2] * rowSpacing];

  const indexToWorld = [
    col0[0], col0[1], col0[2], 0,
    col1[0], col1[1], col1[2], 0,
    kStep[0], kStep[1], kStep[2], 0,
    firstIpp[0], firstIpp[1], firstIpp[2], 1,
  ];
  const worldToIndex = invertColumnMajor4x4(indexToWorld);

  const cols = slices[0].columns;
  const rows = slices[0].rows;
  const dimensions: [number, number, number] = [cols, rows, slices.length];

  const sample = createTrilinearSampler(dimensions, worldToIndex, (i, j, k) => {
    const sl = slices[k];
    const val = sl.pixelData[j * cols + i];
    return sl.preScaled ? val : val * sl.slope + sl.intercept;
  });

  const indexToWorldPoint = (p: [number, number, number]) => mulMat4Vec(indexToWorld, p);
  const worldToIndexPoint = (p: Point3) => mulMat4Vec(worldToIndex, p);
  const bounds = volumeWorldBounds(dimensions, p => indexToWorldPoint(p as [number, number, number]));

  const midRaw = rawSlices[Math.floor(rawSlices.length / 2)];
  const wc = asFirstNumber(midRaw?.windowCenter);
  const ww = asFirstNumber(midRaw?.windowWidth);
  const defaultVoiRange =
    wc !== undefined && ww !== undefined && ww > 10
      ? { lower: wc - ww / 2, upper: wc + ww / 2 }
      : { lower: -500, upper: 2500 };

  return {
    dimensions,
    spacing: [colSpacing, rowSpacing, sliceSpacing],
    indexToWorld,
    worldToIndex,
    slices,
    sample,
    bounds,
    up: [0, 0, 1],
    defaultVoiRange,
    indexToWorldPoint,
    worldToIndexPoint,
    slicePixelToWorld: (px, py, sliceIndex) => {
      const k = Math.max(0, Math.min(slices.length - 1, sliceIndex));
      return indexToWorldPoint([px, py, k]);
    },
    worldToSlicePixel: point => worldToIndexPoint(point),
    sliceIndexForWorldZ: z => {
      let bestIdx = 0;
      let bestDist = Infinity;
      for (let i = 0; i < slices.length; i++) {
        const d = Math.abs(slices[i].ipp[2] - z);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
      return bestIdx;
    },
  };
}

type FrameDescriptor = {
  imageId: string;
  rows: number;
  columns: number;
  ipp: [number, number, number];
  iop: number[];
  pixelSpacing: number[];
  sliceThickness?: number;
  spacingBetweenSlices?: number;
  slope?: number;
  intercept?: number;
  windowCenter?: number;
  windowWidth?: number;
};

function expandSeriesToFrames(instances: any[]): FrameDescriptor[] {
  const frames: FrameDescriptor[] = [];

  for (const ds of instances) {
    const shared = Array.isArray(ds.SharedFunctionalGroupsSequence)
      ? ds.SharedFunctionalGroupsSequence[0]
      : ds.SharedFunctionalGroupsSequence;
    const perFrame = Array.isArray(ds.PerFrameFunctionalGroupsSequence)
      ? ds.PerFrameFunctionalGroupsSequence
      : [];

    const sharedMeasures = Array.isArray(shared?.PixelMeasuresSequence)
      ? shared.PixelMeasuresSequence[0]
      : shared?.PixelMeasuresSequence;
    const sharedOrient = Array.isArray(shared?.PlaneOrientationSequence)
      ? shared.PlaneOrientationSequence[0]
      : shared?.PlaneOrientationSequence;
    const sharedPos = Array.isArray(shared?.PlanePositionSequence)
      ? shared.PlanePositionSequence[0]
      : shared?.PlanePositionSequence;
    const sharedTransform = Array.isArray(shared?.PixelValueTransformationSequence)
      ? shared.PixelValueTransformationSequence[0]
      : shared?.PixelValueTransformationSequence;

    const baseSpacing = ds.PixelSpacing || sharedMeasures?.PixelSpacing || [1, 1];
    const baseIop = ds.ImageOrientationPatient || sharedOrient?.ImageOrientationPatient || [1, 0, 0, 0, 1, 0];
    const baseThickness = asFirstNumber(ds.SliceThickness ?? sharedMeasures?.SliceThickness);
    const baseSbs = asFirstNumber(ds.SpacingBetweenSlices ?? sharedMeasures?.SpacingBetweenSlices);
    const baseSlope = asFirstNumber(ds.RescaleSlope ?? sharedTransform?.RescaleSlope);
    const baseIntercept = asFirstNumber(ds.RescaleIntercept ?? sharedTransform?.RescaleIntercept);
    const wc = asFirstNumber(ds.WindowCenter);
    const ww = asFirstNumber(ds.WindowWidth);

    const numFrames = Number(ds.NumberOfFrames || 1) || 1;
    if (numFrames > 1) {
      for (let f = 0; f < numFrames; f++) {
        const fg = perFrame[f] || {};
        const fPos = Array.isArray(fg.PlanePositionSequence)
          ? fg.PlanePositionSequence[0]
          : fg.PlanePositionSequence;
        const fOrient = Array.isArray(fg.PlaneOrientationSequence)
          ? fg.PlaneOrientationSequence[0]
          : fg.PlaneOrientationSequence;
        const fMeasures = Array.isArray(fg.PixelMeasuresSequence)
          ? fg.PixelMeasuresSequence[0]
          : fg.PixelMeasuresSequence;
        const fTransform = Array.isArray(fg.PixelValueTransformationSequence)
          ? fg.PixelValueTransformationSequence[0]
          : fg.PixelValueTransformationSequence;

        frames.push({
          imageId: `${ds.url}&frame=${f + 1}`,
          rows: Number(ds.Rows),
          columns: Number(ds.Columns),
          ipp: asVec3(fPos?.ImagePositionPatient || ds.ImagePositionPatient || sharedPos?.ImagePositionPatient, [0, 0, f]),
          iop: fOrient?.ImageOrientationPatient || baseIop,
          pixelSpacing: fMeasures?.PixelSpacing || baseSpacing,
          sliceThickness: asFirstNumber(fMeasures?.SliceThickness) ?? baseThickness,
          spacingBetweenSlices: asFirstNumber(fMeasures?.SpacingBetweenSlices) ?? baseSbs,
          slope: asFirstNumber(fTransform?.RescaleSlope) ?? baseSlope,
          intercept: asFirstNumber(fTransform?.RescaleIntercept) ?? baseIntercept,
          windowCenter: wc,
          windowWidth: ww,
        });
      }
    } else {
      frames.push({
        imageId: ds.url,
        rows: Number(ds.Rows),
        columns: Number(ds.Columns),
        ipp: asVec3(ds.ImagePositionPatient || sharedPos?.ImagePositionPatient, [0, 0, frames.length]),
        iop: baseIop,
        pixelSpacing: baseSpacing,
        sliceThickness: baseThickness,
        spacingBetweenSlices: baseSbs,
        slope: baseSlope,
        intercept: baseIntercept,
        windowCenter: wc,
        windowWidth: ww,
      });
    }
  }

  return frames;
}

export const DEFAULT_TRANSIENT_RETRY_DELAYS_MS = [300, 800, 1500] as const;

export function isRetryableLoadError(err: any): boolean {
  if (!err) return true;
  if (err.name === 'AbortError' || err.retryable === false) return false;
  const status = Number(err.status ?? err.statusCode ?? err.$metadata?.httpStatusCode);
  if (Number.isFinite(status) && status >= 400 && status < 500 && status !== 408 && status !== 429) {
    return false;
  }
  return true;
}

function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Cancelled', 'AbortError'));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Cancelled', 'AbortError'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export async function retryTransient<T>(
  fn: (attempt: number) => Promise<T>,
  {
    signal,
    delaysMs = DEFAULT_TRANSIENT_RETRY_DELAYS_MS,
  }: {
    signal?: AbortSignal;
    delaysMs?: readonly number[];
  } = {}
): Promise<T> {
  let attempt = 0;
  while (true) {
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    try {
      return await fn(attempt);
    } catch (err) {
      if (signal?.aborted || !isRetryableLoadError(err) || attempt >= delaysMs.length) {
        throw err;
      }
      await sleepAbortable(delaysMs[attempt], signal);
      attempt++;
    }
  }
}

export async function loadCompressedPanoramaVolume(
  s3Prefix: string,
  sourceVersion: string | number,
  {
    signal,
    onProgress = () => {},
  }: {
    signal?: AbortSignal;
    onProgress?: (text: string, percent: number) => void;
  } = {}
): Promise<LoadedPanoramaVolume> {
  registerOrbitalS3ImageLoader();
  onProgress('Чтение индекса сжатой серии…', 5);

  const metadataIndex = await loadCompressedStudy(
    s3Prefix,
    (key, prog) => {
      if (prog?.totalBytes) {
        const pct = Math.min(18, 5 + Math.round((prog.loadedBytes / prog.totalBytes) * 13));
        onProgress('Чтение метаданных исследования…', pct);
      }
      return retryTransient(() => s3FileService.getJsonObject(key, prog), { signal });
    },
    undefined,
    sourceVersion
  );

  if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
  const instances = prepareS3Instances(metadataIndex.instances, metadataIndex.indexPrefix);

  const bySeries = new Map<string, any[]>();
  for (const inst of instances) {
    const mod = String(inst.Modality || '').toUpperCase();
    if (mod && mod !== 'CT' && mod !== 'MR') continue;
    const list = bySeries.get(inst.SeriesInstanceUID) || [];
    list.push(inst);
    bySeries.set(inst.SeriesInstanceUID, list);
  }

  const allSeries = [...(bySeries.size ? bySeries.values() : [instances])];
  allSeries.sort(
    (a, b) =>
      b.reduce((acc, item) => acc + (Number(item.NumberOfFrames) || 1), 0) -
      a.reduce((acc, item) => acc + (Number(item.NumberOfFrames) || 1), 0)
  );
  const primarySeries = allSeries[0];
  if (!primarySeries?.length) {
    throw new Error('В сжатом исследовании не найдена подходящая 3D-серия');
  }

  const frameDescriptors = expandSeriesToFrames(primarySeries);
  const total = frameDescriptors.length;
  const decodedSlices = new Array<RawSliceInput>(total);
  const volumeTag = `pano-studio-${Date.now()}`;
  let done = 0;
  let nextIdx = 0;
  const workers = Math.min(8, Math.max(1, total));

  onProgress(`Загрузка и декодирование срезов (0 / ${total})…`, 20);

  await Promise.all(
    Array.from({ length: workers }, async () => {
      while (true) {
        if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
        const idx = nextIdx++;
        if (idx >= total) return;
        const fd = frameDescriptors[idx];
        const image: any = await retryTransient(
          async () => {
            const req = imageLoader.loadImage(fd.imageId, {
              additionalDetails: { volumeId: volumeTag },
            } as any);
            return await (req?.promise || req);
          },
          { signal }
        );
        if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');

        const pixelData = image.getPixelData?.();
        if (!pixelData) {
          throw new Error(`Не удалось декодировать срез ${idx + 1}`);
        }
        const preScaled = Boolean(image.preScale?.scaled);
        decodedSlices[idx] = {
          imageId: fd.imageId,
          rows: Number(image.rows || fd.rows),
          columns: Number(image.columns || fd.columns),
          pixelData,
          imagePositionPatient: fd.ipp,
          imageOrientationPatient: fd.iop,
          pixelSpacing: fd.pixelSpacing,
          sliceThickness: fd.sliceThickness,
          spacingBetweenSlices: fd.spacingBetweenSlices,
          slope: Number.isFinite(Number(image.slope)) ? Number(image.slope) : fd.slope,
          intercept: Number.isFinite(Number(image.intercept)) ? Number(image.intercept) : fd.intercept,
          preScaled,
          windowCenter: fd.windowCenter ?? asFirstNumber(image.windowCenter),
          windowWidth: fd.windowWidth ?? asFirstNumber(image.windowWidth),
        };
        done++;
        if (done === total || done % 8 === 0) {
          const pct = 20 + Math.round((done / total) * 76);
          onProgress(`Загрузка и декодирование срезов (${done} / ${total})…`, pct);
        }
      }
    })
  );

  onProgress('Подготовка 3D-геометрии…', 98);
  return buildVolumeFromSlices(decodedSlices);
}
