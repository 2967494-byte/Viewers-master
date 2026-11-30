import { Enums, getEnabledElement } from '@cornerstonejs/core';
import installCtrlWheelZoom from './ctrlWheelZoom';
import zoomMprViewport from './zoomMprViewport';

jest.mock('@cornerstonejs/core', () => ({
  Enums: { ViewportType: { ORTHOGRAPHIC: 'orthographic', STACK: 'stack', VOLUME_3D: 'volume3d' } },
  getEnabledElement: jest.fn(),
}));

jest.mock('./zoomMprViewport', () => ({
  __esModule: true,
  default: jest.fn(() => true),
}));

describe('installCtrlWheelZoom', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  const makeWheel = (init: WheelEventInit) => {
    const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, ...init });
    const stopImmediatePropagation = jest.spyOn(event, 'stopImmediatePropagation');
    const preventDefault = jest.spyOn(event, 'preventDefault');
    return { event, stopImmediatePropagation, preventDefault };
  };

  it('ignores regular wheel events without Ctrl or Meta', () => {
    const element = document.createElement('div');
    (getEnabledElement as jest.Mock).mockReturnValue({
      viewport: { type: Enums.ViewportType.ORTHOGRAPHIC },
    });
    const onActive = jest.fn();
    const cleanup = installCtrlWheelZoom(element, onActive);

    const { event, preventDefault, stopImmediatePropagation } = makeWheel({ deltaY: -100 });
    element.dispatchEvent(event);

    expect(preventDefault).not.toHaveBeenCalled();
    expect(stopImmediatePropagation).not.toHaveBeenCalled();
    expect(zoomMprViewport).not.toHaveBeenCalled();
    expect(onActive).not.toHaveBeenCalled();
    cleanup();
  });

  it('zooms in on Ctrl+wheel up and zooms out on Ctrl+wheel down around pointer world anchor', () => {
    const element = document.createElement('div');
    element.getBoundingClientRect = () => ({ left: 10, top: 20, width: 200, height: 200 } as DOMRect);
    const viewport = {
      type: Enums.ViewportType.ORTHOGRAPHIC,
      canvasToWorld: jest.fn(() => [1, 2, 3]),
      getCamera: jest.fn(() => ({ focalPoint: [0, 0, 0] })),
    };
    (getEnabledElement as jest.Mock).mockReturnValue({ viewport });
    const onActive = jest.fn();
    const cleanup = installCtrlWheelZoom(element, onActive);

    const up = makeWheel({ ctrlKey: true, deltaY: -120, clientX: 60, clientY: 80 });
    element.dispatchEvent(up.event);
    expect(up.preventDefault).toHaveBeenCalled();
    expect(up.stopImmediatePropagation).toHaveBeenCalled();
    expect(onActive).toHaveBeenCalledTimes(1);
    expect(viewport.canvasToWorld).toHaveBeenCalledWith([50, 60]);
    expect((zoomMprViewport as jest.Mock).mock.calls[0][0]).toBe(viewport);
    expect((zoomMprViewport as jest.Mock).mock.calls[0][1]).toBeGreaterThan(1);
    expect((zoomMprViewport as jest.Mock).mock.calls[0][2]).toEqual([1, 2, 3]);

    const down = makeWheel({ ctrlKey: true, deltaY: 120, clientX: 60, clientY: 80 });
    element.dispatchEvent(down.event);
    expect((zoomMprViewport as jest.Mock).mock.calls[1][1]).toBeLessThan(1);
    cleanup();
  });

  it('does not intercept VOLUME_3D viewports', () => {
    const element = document.createElement('div');
    (getEnabledElement as jest.Mock).mockReturnValue({
      viewport: { type: Enums.ViewportType.VOLUME_3D },
    });
    const cleanup = installCtrlWheelZoom(element);

    const { event, preventDefault, stopImmediatePropagation } = makeWheel({
      ctrlKey: true,
      deltaY: -100,
    });
    element.dispatchEvent(event);

    expect(preventDefault).not.toHaveBeenCalled();
    expect(stopImmediatePropagation).not.toHaveBeenCalled();
    expect(zoomMprViewport).not.toHaveBeenCalled();
    cleanup();
  });
});
