import DentalWindowLevelTool from './DentalWindowLevelTool';
import { Enums, getEnabledElement, triggerEvent, utilities } from '@cornerstonejs/core';

jest.mock('@cornerstonejs/tools', () => ({
  BaseTool: class {
    configuration: any;
    constructor(props = {}, defaults = {}) {
      this.configuration = { ...(defaults as any).configuration, ...(props as any).configuration };
    }
  },
}));

jest.mock('@cornerstonejs/core', () => ({
  Enums: {
    Events: { VOI_MODIFIED: 'VOI_MODIFIED' },
    ViewportType: { ORTHOGRAPHIC: 'orthographic', STACK: 'stack', VOLUME_3D: 'volume3d' },
  },
  getEnabledElement: jest.fn(),
  triggerEvent: jest.fn(),
  utilities: {
    windowLevel: {
      toWindowLevel: (lower: number, upper: number) => ({
        windowWidth: upper - lower + 1,
        windowCenter: (lower + upper + 1) / 2,
      }),
      toLowHighRange: (windowWidth: number, windowCenter: number) => ({
        lower: windowCenter - 0.5 - (windowWidth - 1) / 2,
        upper: windowCenter - 0.5 + (windowWidth - 1) / 2,
      }),
    },
  },
}));

describe('DentalWindowLevelTool (Ez3D-i RMB behavior)', () => {
  let rafQueue: FrameRequestCallback[];
  let origRaf: typeof globalThis.requestAnimationFrame;
  let origCancelRaf: typeof globalThis.cancelAnimationFrame;

  beforeEach(() => {
    jest.clearAllMocks();
    rafQueue = [];
    origRaf = globalThis.requestAnimationFrame;
    origCancelRaf = globalThis.cancelAnimationFrame;
    globalThis.requestAnimationFrame = jest.fn(cb => {
      rafQueue.push(cb);
      return rafQueue.length;
    }) as any;
    globalThis.cancelAnimationFrame = jest.fn();
  });

  afterEach(() => {
    globalThis.requestAnimationFrame = origRaf;
    globalThis.cancelAnimationFrame = origCancelRaf;
  });

  const flushRaf = () => {
    const callbacks = rafQueue.splice(0);
    callbacks.forEach(cb => cb(performance.now()));
  };

  const makeDragEvent = (element: HTMLElement, dx: number, dy: number) => ({
    detail: {
      element,
      deltaPoints: { canvas: [dx, dy] },
    },
  });

  const setupViewport = (type = Enums.ViewportType.ORTHOGRAPHIC, volumeId = 'vol-1') => {
    const wrapper = document.createElement('div');
    const element = document.createElement('div');
    wrapper.appendChild(element);
    const initialRange = utilities.windowLevel.toLowHighRange(2800, 700);
    const viewport: any = {
      id: 'mpr-axial',
      type,
      getProperties: jest.fn(() => ({ voiRange: initialRange, VOILUTFunction: 'LINEAR' })),
      setProperties: jest.fn(),
      render: jest.fn(),
    };
    if (type === Enums.ViewportType.ORTHOGRAPHIC) {
      viewport.getVolumeId = () => volumeId;
    }
    (getEnabledElement as jest.Mock).mockReturnValue({ viewport });
    return { element, wrapper, viewport };
  };

  it('maps horizontal drag to brightness (right=brighter/lower WC, left=darker) and vertical to contrast (down=narrower WW, up=wider)', () => {
    const tool = new DentalWindowLevelTool();
    const { element, viewport } = setupViewport();

    // Right drag -> brighter (lower windowCenter)
    tool.mouseDragCallback(makeDragEvent(element, 20, 0));
    flushRaf();
    let range = viewport.setProperties.mock.calls[0][0].voiRange;
    let wl = utilities.windowLevel.toWindowLevel(range.lower, range.upper);
    expect(wl.windowCenter).toBeLessThan(700);
    expect(wl.windowWidth).toBeCloseTo(2800, 4);

    // Left drag -> darker (higher windowCenter)
    tool.mouseDragCallback(makeDragEvent(element, -40, 0));
    flushRaf();
    range = viewport.setProperties.mock.calls[1][0].voiRange;
    wl = utilities.windowLevel.toWindowLevel(range.lower, range.upper);
    expect(wl.windowCenter).toBeGreaterThan(700);

    // Down drag -> higher contrast (narrower windowWidth)
    tool.mouseDragCallback(makeDragEvent(element, 0, 50));
    flushRaf();
    range = viewport.setProperties.mock.calls[2][0].voiRange;
    wl = utilities.windowLevel.toWindowLevel(range.lower, range.upper);
    expect(wl.windowWidth).toBeLessThan(2800);

    // Up drag -> lower contrast (wider windowWidth)
    tool.mouseDragCallback(makeDragEvent(element, 0, -120));
    flushRaf();
    range = viewport.setProperties.mock.calls[3][0].voiRange;
    wl = utilities.windowLevel.toWindowLevel(range.lower, range.upper);
    expect(wl.windowWidth).toBeGreaterThan(2800);

    window.dispatchEvent(new MouseEvent('mouseup'));
  });

  it('clamps extreme drags safely', () => {
    const tool = new DentalWindowLevelTool();
    const { element, viewport } = setupViewport();

    tool.mouseDragCallback(makeDragEvent(element, 100000, 100000));
    flushRaf();
    const range = viewport.setProperties.mock.calls[0][0].voiRange;
    const wl = utilities.windowLevel.toWindowLevel(range.lower, range.upper);
    expect(wl.windowWidth).toBeGreaterThanOrEqual(10);
    expect(Number.isFinite(wl.windowCenter)).toBe(true);
    window.dispatchEvent(new MouseEvent('mouseup'));
  });

  it('coalesces multiple drag moves into 1 rAF render, suppresses VOI_MODIFIED during drag, and commits once on release', () => {
    const tool = new DentalWindowLevelTool();
    const { element, wrapper, viewport } = setupViewport();

    tool.mouseDragCallback(makeDragEvent(element, 5, 2));
    tool.mouseDragCallback(makeDragEvent(element, 5, 2));
    tool.mouseDragCallback(makeDragEvent(element, 5, 2));
    expect(globalThis.requestAnimationFrame).toHaveBeenCalledTimes(1);
    expect(viewport.setProperties).not.toHaveBeenCalled();

    flushRaf();
    expect(viewport.setProperties).toHaveBeenCalledTimes(1);
    expect(viewport.setProperties).toHaveBeenCalledWith(
      { voiRange: expect.objectContaining({ lower: expect.any(Number), upper: expect.any(Number) }) },
      undefined,
      true
    );
    expect(viewport.render).toHaveBeenCalledTimes(1);
    expect(triggerEvent).not.toHaveBeenCalled();
    expect(wrapper.querySelector('.dental-wl-hud')?.textContent).toContain('WL');

    window.dispatchEvent(new Event('pointerup'));
    expect(triggerEvent).toHaveBeenCalledTimes(1);
    expect(triggerEvent).toHaveBeenCalledWith(
      element,
      Enums.Events.VOI_MODIFIED,
      expect.objectContaining({
        viewportId: 'mpr-axial',
        volumeId: 'vol-1',
        range: expect.objectContaining({ lower: expect.any(Number), upper: expect.any(Number) }),
      })
    );
    expect((wrapper.querySelector('.dental-wl-hud') as HTMLElement)?.style.display).toBe('none');
  });

  it('uses 2-argument setProperties(props, suppressEvents) for StackViewport (web-cpu)', () => {
    const tool = new DentalWindowLevelTool();
    const { element, viewport } = setupViewport(Enums.ViewportType.STACK);

    tool.mouseDragCallback(makeDragEvent(element, 10, -10));
    flushRaf();
    expect(viewport.setProperties).toHaveBeenCalledWith(
      { voiRange: expect.objectContaining({ lower: expect.any(Number), upper: expect.any(Number) }) },
      true
    );
    window.dispatchEvent(new MouseEvent('mouseup'));
    expect(triggerEvent).toHaveBeenCalledTimes(1);
  });

  it('ignores VOLUME_3D viewports', () => {
    const tool = new DentalWindowLevelTool();
    const { element, viewport } = setupViewport(Enums.ViewportType.VOLUME_3D);

    tool.mouseDragCallback(makeDragEvent(element, 20, 20));
    flushRaf();
    expect(viewport.setProperties).not.toHaveBeenCalled();
    expect(triggerEvent).not.toHaveBeenCalled();
  });
});
