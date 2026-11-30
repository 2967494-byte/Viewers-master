import { metaData } from '@cornerstonejs/core';
import { getAutomaticGpuProfile } from '@ohif/core/src/constants/orbitalGpuProfile';
import { minimumDisplayBudget } from '@ohif/core/src/constants/orbitalRenderingPolicy';
import { isWebCpuMode, switchViewerBackend } from '@ohif/core/src/constants/orbitalViewerBackend';

/** Only a definite texture-size / existing quality-policy rejection can select
 * CPU before allocation. deviceMemory alone cannot predict successful opening. */
export function preflightWebVolume(imageIds: string[]) {
  if (!(window as any).config?.webCpuFallback || isWebCpuMode() || !imageIds.length) return false;
  const plane = metaData.get('imagePlaneModule', imageIds[0]);
  const pixel = metaData.get('imagePixelModule', imageIds[0]);
  if (!plane) return false;
  const dimensions = [plane.columns, plane.rows, imageIds.length];
  if (!dimensions.every(n => Number.isSafeInteger(n) && n > 0)) return false;
  const max = (window as any).config?.max3DTextureSize;
  const profile = getAutomaticGpuProfile();
  const reason = profile.reason;
  const budget = profile.budgetBytes;
  const bytesPerVoxel = (pixel?.bitsAllocated || 16) / 8;
  const sourceBytes = dimensions[0] * dimensions[1] * dimensions[2] * bytesPerVoxel;
  const minimum = minimumDisplayBudget(dimensions[0], dimensions[1], dimensions[2], bytesPerVoxel);
  // Soft desktop budgets may grow under the existing GPU policy; do not reject
  // them early. A genuine allocation error is still caught by the error hook.
  const hard = ['legacy-intel', 'software-webgl', 'mobile', 'low-memory', 'integrated-memory'].includes(reason);
  if ((max > 0 && dimensions.some(n => n > max)) || (hard && minimum > budget) || (reason === 'integrated-memory' && sourceBytes > budget)) {
    switchViewerBackend('cpu', 'volume-policy-preflight');
    return true;
  }
  return false;
}
