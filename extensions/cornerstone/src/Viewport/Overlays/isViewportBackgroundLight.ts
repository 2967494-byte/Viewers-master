import { utilities } from '@cornerstonejs/core';

/** Read viewport light-background flag directly from ViewportInfo without subscribing to volume rendering state. */
export default function isViewportBackgroundLight(
  cornerstoneViewportService: any,
  viewportId: string
): boolean {
  const backgroundColor = cornerstoneViewportService
    ?.getViewportInfo?.(viewportId)
    ?.getViewportOptions?.()?.background;
  return backgroundColor ? utilities.isEqual(backgroundColor, [1, 1, 1]) : false;
}
