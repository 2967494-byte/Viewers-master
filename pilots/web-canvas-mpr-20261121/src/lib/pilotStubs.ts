import { useSyncExternalStore } from 'react';

/** Minimal stubs so the dental-core pilot does not import OHIF app shell. */

export const ORBITAL_MPR_COLORS = {
  axial: '#00c800',
  sagittal: '#e88000',
  coronal: '#e0df00',
} as const;

export const ORBITAL_OVERLAY_COLOR = '#b4beca';

let axesVisible = true;
const listeners = new Set<() => void>();

export function setAxesVisible(value: boolean) {
  axesVisible = Boolean(value);
  listeners.forEach(listener => listener());
}

export function useAxesVisibility() {
  return useSyncExternalStore(
    onStore => {
      listeners.add(onStore);
      return () => listeners.delete(onStore);
    },
    () => axesVisible,
    () => true
  );
}

export function useRasterImageFilter() {
  return 'none';
}

export function filterImagePixels(pixels: Uint8ClampedArray) {
  return pixels;
}
