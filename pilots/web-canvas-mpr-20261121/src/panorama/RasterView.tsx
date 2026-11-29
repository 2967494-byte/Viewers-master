import React, { useEffect, useRef } from 'react';
import type { Raster } from './reconstruction';
import { ORBITAL_OVERLAY_COLOR } from '../lib/pilotStubs';
import { panoramaRasterPosition } from './panoramaNavigation';

/** Simplified panorama canvas for the isolated pilot (no OHIF filter hooks). */
export default function RasterView({
  raster,
  range,
  orientation,
  onPosition,
  dragToPosition = false,
  label,
  invert = false,
}: {
  raster: Raster;
  range: { lower: number; upper: number };
  sharpness?: number;
  orientation?: [string, string];
  onPosition?: (fraction: number, vertical: number) => void;
  dragToPosition?: boolean;
  label?: string;
  invert?: boolean;
}) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !raster?.pixels) return;
    const width = raster.width;
    const height = raster.height;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const image = ctx.createImageData(width, height);
    const span = Math.max(1e-6, range.upper - range.lower);
    for (let i = 0, p = 0; i < raster.pixels.length; i++, p += 4) {
      let v = ((raster.pixels[i] - range.lower) / span) * 255;
      if (!Number.isFinite(v)) v = 0;
      v = Math.max(0, Math.min(255, v));
      if (invert) v = 255 - v;
      image.data[p] = image.data[p + 1] = image.data[p + 2] = v;
      image.data[p + 3] = 255;
    }
    ctx.putImageData(image, 0, 0);
  }, [raster, range.lower, range.upper, invert]);

  const emit = (event: React.PointerEvent) => {
    if (!onPosition || !ref.current) return;
    const rect = ref.current.getBoundingClientRect();
    const coords = panoramaRasterPosition(rect, raster, event.clientX, event.clientY, true);
    if (!coords) return;
    onPosition(coords[0], coords[1]);
  };

  return (
    <div style={{ position: 'relative', width: '100%', height: '100%', background: '#111' }}>
      <canvas
        ref={ref}
        aria-label={label || 'Панорама'}
        style={{
          width: '100%',
          height: '100%',
          objectFit: 'contain',
          cursor: dragToPosition ? 'crosshair' : 'default',
        }}
        onPointerDown={event => {
          if (!dragToPosition) return;
          (event.target as HTMLElement).setPointerCapture?.(event.pointerId);
          emit(event);
        }}
        onPointerMove={event => {
          if (!dragToPosition || event.buttons === 0) return;
          emit(event);
        }}
      />
      {orientation && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            pointerEvents: 'none',
            color: ORBITAL_OVERLAY_COLOR,
            fontSize: 12,
            fontFamily: 'monospace',
          }}
        >
          <span style={{ position: 'absolute', left: 8, top: '50%' }}>{orientation[0]}</span>
          <span style={{ position: 'absolute', right: 8, top: '50%' }}>{orientation[1]}</span>
        </div>
      )}
    </div>
  );
}
