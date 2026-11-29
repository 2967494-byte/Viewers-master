import { StackViewport, getShouldUseCPURendering } from '@cornerstonejs/core';

const PATCH_FLAG = '__orbitalCpuViewportSafetyInstalled';

type CpuViewportLike = {
  _cpuFallbackEnabledElement?: {
    viewport?: unknown;
    image?: unknown;
    metadata?: unknown;
  };
  fitToCanvasCamera?: unknown;
  options?: {
    displayArea?: unknown;
  };
  getCameraCPU?: () => any;
  setCameraCPU?: (cameraInterface: any) => void;
  resetCameraCPU?: (options?: { resetPan?: boolean; resetZoom?: boolean }) => void;
  setFitToCanvasCamera?: (camera: any) => void;
  setDisplayArea?: (displayArea: any, suppressEvents?: boolean) => void;
  getDefaultImageData?: () => any;
};

/**
 * Guards Cornerstone3D StackViewport CPU fallback methods against uninitialized
 * camera / fitToCanvasCamera state (e.g. setDisplayArea calling
 * setCamera(this.fitToCanvasCamera) when resetCameraCPU never populated it).
 */
export function installCpuViewportSafety(
  targetPrototype: CpuViewportLike = StackViewport.prototype as unknown as CpuViewportLike,
  isCpuRendering: () => boolean = getShouldUseCPURendering
): void {
  if (!targetPrototype || (targetPrototype as any)[PATCH_FLAG]) {
    return;
  }

  const originalSetCameraCPU = targetPrototype.setCameraCPU;
  if (typeof originalSetCameraCPU === 'function') {
    targetPrototype.setCameraCPU = function safeSetCameraCPU(
      this: CpuViewportLike,
      cameraInterface: any
    ) {
      if (!cameraInterface || typeof cameraInterface !== 'object') {
        return;
      }
      const fallback = this._cpuFallbackEnabledElement;
      if (!fallback?.viewport) {
        return;
      }
      if ((cameraInterface.parallelScale || cameraInterface.scale) && !fallback.image) {
        return;
      }
      if (cameraInterface.focalPoint && !fallback.metadata) {
        return;
      }
      return originalSetCameraCPU.call(this, cameraInterface);
    };
  }

  const originalResetCameraCPU = targetPrototype.resetCameraCPU;
  if (typeof originalResetCameraCPU === 'function') {
    targetPrototype.resetCameraCPU = function safeResetCameraCPU(
      this: CpuViewportLike,
      options: { resetPan?: boolean; resetZoom?: boolean } = {}
    ) {
      const result = originalResetCameraCPU.call(this, options);
      const { resetPan = true, resetZoom = true } = options;
      if (resetPan && resetZoom && this._cpuFallbackEnabledElement?.metadata) {
        const camera = this.getCameraCPU?.();
        if (camera && Object.keys(camera).length > 0) {
          if (typeof this.setFitToCanvasCamera === 'function') {
            this.setFitToCanvasCamera(camera);
          } else {
            this.fitToCanvasCamera = camera;
          }
        }
      }
      return result;
    };
  }

  const originalSetDisplayArea = targetPrototype.setDisplayArea;
  if (typeof originalSetDisplayArea === 'function') {
    targetPrototype.setDisplayArea = function safeSetDisplayArea(
      this: CpuViewportLike,
      displayArea: any,
      suppressEvents = false
    ) {
      if (!displayArea) {
        return;
      }
      if (isCpuRendering()) {
        if (!this.fitToCanvasCamera && this._cpuFallbackEnabledElement?.metadata) {
          const camera = this.getCameraCPU?.();
          if (camera && Object.keys(camera).length > 0) {
            if (typeof this.setFitToCanvasCamera === 'function') {
              this.setFitToCanvasCamera(camera);
            } else {
              this.fitToCanvasCamera = camera;
            }
          }
        }
        if (displayArea.type === 'SCALE' && !this.getDefaultImageData?.()) {
          if (displayArea.storeAsInitialCamera && this.options) {
            this.options.displayArea = displayArea;
          }
          return;
        }
      }
      return originalSetDisplayArea.call(this, displayArea, suppressEvents);
    };
  }

  (targetPrototype as any)[PATCH_FLAG] = true;
}

