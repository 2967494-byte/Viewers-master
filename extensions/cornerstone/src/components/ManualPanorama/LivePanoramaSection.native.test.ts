import React from 'react';
import { act, render } from '@testing-library/react';
import LivePanoramaSection from './LivePanoramaSection';

jest.mock('./RasterView', () => ({ __esModule: true,
  default: ({ raster }) => require('react').createElement('div', { 'data-testid': 'raster' }, raster.pixels[0]),
}));

describe('Asynchronous native section ownership', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => setTimeout(() => callback(0), 16) as any);
    jest.spyOn(window, 'cancelAnimationFrame').mockImplementation(id => clearTimeout(id));
  });
  afterEach(() => { jest.restoreAllMocks(); jest.useRealTimers(); });

  it('retains the latest physical section when an obsolete calculation finishes later', async () => {
    const pending = [];
    const nativeRaster = { section: jest.fn(input => new Promise(resolve => pending.push({ input, resolve }))) };
    const props = { curve: {} as any, up: [0, 0, 1], nativeRaster, sample: undefined, heightMm: 140,
      distance: 10, range: { lower: -500, upper: 2500 }, editing: false, label: 'Сечение' };
    const view = render(React.createElement(LivePanoramaSection, props));
    act(() => jest.advanceTimersByTime(16));
    view.rerender(React.createElement(LivePanoramaSection, { ...props, distance: 20, tilt: 15 }));
    act(() => jest.advanceTimersByTime(16));
    expect(pending[0].input.signal.aborted).toBe(true);
    expect(pending[1].input.tilt).toBe(15);
    await act(async () => pending[1].resolve({ pixels: new Float32Array([20]) }));
    expect(view.getByTestId('raster').textContent).toBe('20');
    await act(async () => pending[0].resolve({ pixels: new Float32Array([10]) }));
    expect(view.getByTestId('raster').textContent).toBe('20');
    view.unmount();
  });

  it('aborts a native calculation on unmount', async () => {
    let signal, finish;
    const nativeRaster = { section: jest.fn(input => { signal = input.signal; return new Promise(resolve => { finish = resolve; }); }) };
    const view = render(React.createElement(LivePanoramaSection, { curve: {} as any, up: [0, 0, 1],
      nativeRaster, sample: undefined, heightMm: 140, distance: 10, range: {}, editing: false, label: 'Сечение' }));
    act(() => jest.advanceTimersByTime(16));
    view.unmount();
    expect(signal.aborted).toBe(true);
    await act(async () => finish({ pixels: new Float32Array([1]) }));
  });
});
