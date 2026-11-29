import { curveFrame, sectionFrame, trimEmptyRasterRows, Curve, Point3, Raster } from './reconstruction';
import { detectDentalArch, volumeWorldBounds } from './automaticArch';

type Column = { origin: Point3; v: Point3; normalStep: Point3 };
export type CurvedRasterRequest = { columns: Column[]; height: number; slab: number; projection: 'mean' | 'max' };
type Calculate = (input: CurvedRasterRequest) => Promise<{ width: number; height: number; pixels: Float32Array }>;
const cancelled = (signal: AbortSignal) => {
  if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
};
const vector = (a: Point3, scale: number): Point3 => a.map(v => v * scale) as Point3;
const translated = (a: Point3, b: Point3, scale: number): Point3 => a.map((v, i) => v + b[i] * scale) as Point3;

/** Shares the established arch/tilt geometry and raster grids with the GPU UI.
 * Only bounded result rasters cross the process boundary; no scalar copy enters JS.
 * Short column batches leave room for queued MPR work and cancellation.
 */
export function createNativeDentalRaster(calculate: Calculate, onPanoramaGeometry?: (input: CurvedRasterRequest) => void) {
  async function render(columns: Column[], height: number, slab: number, projection: 'mean' | 'max',
    signal: AbortSignal, onProgress = (_percent: number) => {}) {
    cancelled(signal);
    const width = columns.length;
    if (!Number.isInteger(height) || height < 2 || height > 4096 || width < 1 || width > 4096 ||
        !Number.isInteger(slab) || slab < 1 || slab > 512) throw Error('Некорректный размер панорамы');
    const pixels = new Float32Array(width * height);
    // <= one million samples per job, even for a thick slab.
    const batch = Math.max(1, Math.min(32, Math.floor(1000000 / (height * slab))));
    for (let x = 0; x < width; x += batch) {
      cancelled(signal);
      const count = Math.min(batch, width - x);
      const result = await calculate({ columns: columns.slice(x, x + count), height, slab, projection });
      cancelled(signal);
      if (result.width !== count || result.height !== height || result.pixels.length !== count * height)
        throw Error('Неполные данные панорамы');
      for (let y = 0; y < height; y++) pixels.set(result.pixels.subarray(y * count, (y + 1) * count), y * width + x);
      onProgress(Math.round((x + count) * 100 / width));
      cancelled(signal);
    }
    return { width, height, pixels };
  }
  const backend = {
    async detectArch({ manifest, signal, onProgress }: { manifest: any; signal: AbortSignal; onProgress?: (percent: number) => void }) {
      const bounds = volumeWorldBounds(manifest.dimensions, p => manifest.origin.map((v, k) =>
        v + p.reduce((sum, n, axis) => sum + n * manifest.spacing[axis] * manifest.direction[axis * 3 + k], 0)));
      return detectDentalArch({ bounds, signal, onProgress,
        readPlane: async ({ xmin, ymin, z, spacing, width, height }) => {
          cancelled(signal);
          const result = await calculate({ columns: Array.from({ length: width }, (_, x) => ({
            origin: [xmin + x * spacing, ymin, z] as Point3, v: [0, spacing, 0] as Point3, normalStep: [0, 0, 2] as Point3,
          })), height, slab: 3, projection: 'max' });
          cancelled(signal);
          if (result.width !== width || result.height !== height || result.pixels.length !== width * height) throw Error('Неполные данные поиска дуги');
          return result.pixels;
        },
      });
    },
    async panorama({ curve, up, thickness, heightMm, mode, signal, onProgress }: {
      curve: Curve; up: Point3; thickness: number; heightMm: number; mode: 'mean' | 'mip';
      signal: AbortSignal; onProgress?: (percent: number) => void;
    }): Promise<Raster> {
      if (!Number.isFinite(thickness) || thickness < 0 || !Number.isFinite(heightMm) || heightMm <= 0 ||
          !['mean', 'mip'].includes(mode)) throw Error('Некорректные параметры панорамы');
      const width = Math.min(1000, Math.max(64, Math.ceil(curve.length / 0.35)));
      const height = Math.min(450, Math.ceil(heightMm / 0.35));
      const slab = Math.min(41, Math.max(3, Math.ceil(thickness / 0.35) + 1));
      const columns = Array.from({ length: width }, (_, x) => {
        const { point, normal } = curveFrame(curve, x * curve.length / (width - 1), up);
        return { origin: translated(point, up, heightMm / 2), v: vector(up, -heightMm / (height - 1)),
          normalStep: vector(normal, thickness / (slab - 1)) };
      });
      const raster = await render(columns, height, slab, mode === 'mip' ? 'max' : 'mean', signal, onProgress);
      cancelled(signal);
      onPanoramaGeometry?.({ columns, height, slab, projection: mode === 'mip' ? 'max' : 'mean' });
      return trimEmptyRasterRows({ ...raster, widthMm: curve.length, heightMm });
    },
    async section({ curve, up, distance, heightMm, tilt = 0, signal }: {
      curve: Curve; up: Point3; distance: number; heightMm: number; tilt?: number; signal: AbortSignal;
    }): Promise<Raster | null> {
      cancelled(signal);
      if (!Number.isFinite(distance) || distance < 0 || distance > curve.length) return null;
      if (!Number.isFinite(heightMm) || heightMm <= 0 || !Number.isFinite(tilt)) throw Error('Некорректные параметры сечения');
      const widthMm = 60, width = Math.ceil(widthMm / 0.5) + 1, height = Math.ceil(heightMm / 0.5) + 1;
      const { point, normal, vertical } = sectionFrame(curve, distance, up, tilt);
      const columns = Array.from({ length: width }, (_, x) => ({
        origin: translated(translated(point, normal, (x / (width - 1) - 0.5) * widthMm), vertical, heightMm / 2),
        v: vector(vertical, -heightMm / (height - 1)), normalStep: [0, 0, 0] as Point3,
      }));
      return { ...await render(columns, height, 1, 'mean', signal), widthMm, heightMm };
    },
    async sections({ curve, up, center, step, heightMm, signal }: {
      curve: Curve; up: Point3; center: number; step: number; heightMm: number; signal: AbortSignal;
    }) {
      const result = [];
      for (let index = -4; index <= 4; index++) {
        cancelled(signal);
        const distance = center + index * step;
        result.push({ distance, raster: await backend.section({ curve, up, distance, heightMm, signal }) });
      }
      return result;
    },
  };
  return backend;
}
