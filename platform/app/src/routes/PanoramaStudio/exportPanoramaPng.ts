import { applySharpness, createSharpeningDetail, type Raster } from '@ohif/extension-cornerstone/panorama';

export type PanoramaCropRect = {
  x: number;
  y: number;
  w: number;
  h: number;
};

export type VoiRange = {
  lower: number;
  upper: number;
};

/** Render float raster pixels into 8-bit grayscale array with W/L and optional sharpening. */
export function renderPanoramaPixels(
  raster: Raster,
  range: VoiRange,
  sharpness = 1
): Uint8ClampedArray {
  const grayscale = new Uint8ClampedArray(raster.pixels.length);
  const span = Math.max(1, range.upper - range.lower);
  const scale = 255 / span;
  for (let i = 0; i < grayscale.length; i++) {
    const val = raster.pixels[i];
    grayscale[i] = Number.isFinite(val) ? (val - range.lower) * scale : 0;
  }
  if (sharpness > 1) {
    const detail = createSharpeningDetail(grayscale, raster.width, raster.height);
    return applySharpness(grayscale, detail, sharpness);
  }
  return grayscale;
}

export function normalizeCropRect(crop?: PanoramaCropRect | null): PanoramaCropRect | null {
  if (!crop) return null;
  const x0 = Math.max(0, Math.min(1, Number(crop.x) || 0));
  const y0 = Math.max(0, Math.min(1, Number(crop.y) || 0));
  const x1 = Math.max(x0, Math.min(1, x0 + (Number(crop.w) || 0)));
  const y1 = Math.max(y0, Math.min(1, y0 + (Number(crop.h) || 0)));
  const w = x1 - x0;
  const h = y1 - y0;
  if (w < 0.02 || h < 0.02) return null;
  return { x: x0, y: y0, w, h };
}

export function computeExportDimensions(
  srcWidth: number,
  srcHeight: number,
  minWidth = 1400,
  maxDim = 2800
): { width: number; height: number } {
  const sw = Math.max(1, Math.round(srcWidth));
  const sh = Math.max(1, Math.round(srcHeight));
  if (sw >= minWidth) {
    return { width: sw, height: sh };
  }
  const scale = Math.min(minWidth / sw, maxDim / Math.max(sw, sh));
  if (!Number.isFinite(scale) || scale <= 1) {
    return { width: sw, height: sh };
  }
  return {
    width: Math.max(1, Math.round(sw * scale)),
    height: Math.max(1, Math.round(sh * scale)),
  };
}

/**
 * Render clean grayscale panorama PNG (no rulers, labels, or crosshairs) applying optional crop
 * and high-resolution upscaling so the delivery footer renders at consistent proportions.
 */
export function exportCleanPanoramaPng(
  raster: Raster,
  range: VoiRange,
  sharpness = 1,
  crop?: PanoramaCropRect | null,
  minExportWidth = 1400
): string {
  const { width, height } = raster;
  const displayPixels = renderPanoramaPixels(raster, range, sharpness);

  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = width;
  srcCanvas.height = height;
  const srcCtx = srcCanvas.getContext('2d');
  if (!srcCtx) throw new Error('Не удалось инициализировать 2D-контекст для сохранения PNG');

  const imgData = srcCtx.createImageData(width, height);
  for (let i = 0; i < displayPixels.length; i++) {
    const v = displayPixels[i];
    const base = i * 4;
    imgData.data[base] = v;
    imgData.data[base + 1] = v;
    imgData.data[base + 2] = v;
    imgData.data[base + 3] = 255;
  }
  srcCtx.putImageData(imgData, 0, 0);

  const validCrop = normalizeCropRect(crop);
  const sx = validCrop ? Math.max(0, Math.min(width - 1, Math.round(validCrop.x * width))) : 0;
  const sy = validCrop ? Math.max(0, Math.min(height - 1, Math.round(validCrop.y * height))) : 0;
  const sw = validCrop ? Math.max(1, Math.min(width - sx, Math.round(validCrop.w * width))) : width;
  const sh = validCrop ? Math.max(1, Math.min(height - sy, Math.round(validCrop.h * height))) : height;

  const { width: outW, height: outH } = computeExportDimensions(sw, sh, minExportWidth);
  if (!validCrop && outW === width && outH === height) {
    return srcCanvas.toDataURL('image/png');
  }

  const outCanvas = document.createElement('canvas');
  outCanvas.width = outW;
  outCanvas.height = outH;
  const outCtx = outCanvas.getContext('2d');
  if (!outCtx) throw new Error('Не удалось создать холст кропа для сохранения PNG');
  outCtx.imageSmoothingEnabled = true;
  outCtx.imageSmoothingQuality = 'high';
  outCtx.drawImage(srcCanvas, sx, sy, sw, sh, 0, 0, outW, outH);
  return outCanvas.toDataURL('image/png');
}
