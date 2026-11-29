import { installCpuViewportSafety } from './cpuViewportSafety';

function createMockStackViewportPrototype() {
  const calls: string[] = [];

  const proto: any = {
    setCameraCPU(cameraInterface: any) {
      // Mirrors Cornerstone3D StackViewport.setCameraCPU destructuring
      const { focalPoint, parallelScale, scale } = cameraInterface;
      calls.push(`setCameraCPU:${Boolean(focalPoint)}:${parallelScale ?? ''}:${scale ?? ''}`);
    },
    resetCameraCPU() {
      calls.push('resetCameraCPU');
      this.setCameraCPU({ focalPoint: [0, 0, 0], scale: 1 });
    },
    getCameraCPU() {
      if (!this._cpuFallbackEnabledElement?.metadata) {
        return {};
      }
      return {
        focalPoint: [10, 20, 0],
        scale: 1.5,
      };
    },
    setFitToCanvasCamera(camera: any) {
      this.fitToCanvasCamera = camera;
    },
    getDefaultImageData() {
      return undefined;
    },
    setDisplayArea(displayArea: any) {
      calls.push(`setDisplayArea:${displayArea?.type ?? 'FIT'}`);
      // Mirrors Cornerstone3D Viewport.setDisplayArea calling setCamera(this.fitToCanvasCamera)
      this.setCameraCPU(this.fitToCanvasCamera);
      if (displayArea.type === 'SCALE') {
        const imageData = this.getDefaultImageData();
        imageData.getSpacing();
      }
    },
  };

  return { proto, calls };
}

describe('installCpuViewportSafety', () => {
  it('prevents TypeError when setDisplayArea runs in CPU mode without fitToCanvasCamera', () => {
    const { proto, calls } = createMockStackViewportPrototype();
    installCpuViewportSafety(proto, () => true);

    const instance = Object.create(proto);
    instance._cpuFallbackEnabledElement = { viewport: {}, image: {}, metadata: undefined };

    expect(() => instance.setDisplayArea({ imageArea: [1, 1] })).not.toThrow();
    expect(calls).toEqual(['setDisplayArea:FIT']);
  });

  it('populates fitToCanvasCamera during resetCameraCPU when metadata exists', () => {
    const { proto } = createMockStackViewportPrototype();
    installCpuViewportSafety(proto, () => true);

    const instance = Object.create(proto);
    instance._cpuFallbackEnabledElement = { viewport: {}, image: {}, metadata: { spacing: [1, 1] } };

    instance.resetCameraCPU({ resetPan: true, resetZoom: true });

    expect(instance.fitToCanvasCamera).toEqual({ focalPoint: [10, 20, 0], scale: 1.5 });
  });

  it('lazily initializes fitToCanvasCamera on setDisplayArea when metadata exists', () => {
    const { proto, calls } = createMockStackViewportPrototype();
    installCpuViewportSafety(proto, () => true);

    const instance = Object.create(proto);
    instance._cpuFallbackEnabledElement = { viewport: {}, image: {}, metadata: { spacing: [1, 1] } };

    expect(() => instance.setDisplayArea({ imageArea: [1, 1] })).not.toThrow();
    expect(instance.fitToCanvasCamera).toEqual({ focalPoint: [10, 20, 0], scale: 1.5 });
    expect(calls).toEqual(['setDisplayArea:FIT', 'setCameraCPU:true::1.5']);
  });

  it('safely handles SCALE displayArea in CPU mode when no VTK imageData exists', () => {
    const { proto, calls } = createMockStackViewportPrototype();
    installCpuViewportSafety(proto, () => true);

    const instance = Object.create(proto);
    instance.options = {};
    instance._cpuFallbackEnabledElement = { viewport: {}, image: {}, metadata: { spacing: [1, 1] } };

    const displayArea = { type: 'SCALE', scale: 1, storeAsInitialCamera: true };
    expect(() => instance.setDisplayArea(displayArea)).not.toThrow();
    expect(instance.options.displayArea).toBe(displayArea);
    expect(calls).toEqual([]);
  });

  it('guards setCameraCPU against undefined, null, or missing fallback state', () => {
    const { proto, calls } = createMockStackViewportPrototype();
    installCpuViewportSafety(proto, () => true);

    const instance = Object.create(proto);
    instance._cpuFallbackEnabledElement = { viewport: {} };

    expect(() => instance.setCameraCPU(undefined)).not.toThrow();
    expect(() => instance.setCameraCPU(null)).not.toThrow();
    expect(() => instance.setCameraCPU({ scale: 2 })).not.toThrow();
    expect(() => instance.setCameraCPU({ focalPoint: [1, 2, 3] })).not.toThrow();
    expect(calls).toEqual([]);
  });

  it('is idempotent when called multiple times', () => {
    const { proto } = createMockStackViewportPrototype();
    installCpuViewportSafety(proto, () => true);
    const firstSetCamera = proto.setCameraCPU;
    const firstSetDisplayArea = proto.setDisplayArea;

    installCpuViewportSafety(proto, () => true);

    expect(proto.setCameraCPU).toBe(firstSetCamera);
    expect(proto.setDisplayArea).toBe(firstSetDisplayArea);
  });
});

