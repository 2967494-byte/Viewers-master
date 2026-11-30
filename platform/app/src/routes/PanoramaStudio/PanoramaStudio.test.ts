jest.mock('@cornerstonejs/core', () => ({
  imageLoader: { registerImageLoader: jest.fn(), loadImage: jest.fn() },
}), { virtual: true });
jest.mock('@cornerstonejs/dicom-image-loader', () => ({
  wadouri: { fileManager: { add: jest.fn(), remove: jest.fn() }, loadImage: jest.fn() },
}), { virtual: true });
jest.mock('../../utils/S3FileService', () => ({
  s3FileService: { getObjectAsBlob: jest.fn(), getJsonObject: jest.fn() },
}));

import { buildCurve, type Point3 } from '@ohif/extension-cornerstone/panorama';
import { buildVolumeFromSlices, retryTransient } from './volumeLoader';
import { isManualPanoramaRequested, resolvePanoramaEditorUrl } from './resolveUrlHelper';
import { computeExportDimensions, normalizeCropRect, renderPanoramaPixels } from './exportPanoramaPng';
import {
  computeArchHandles,
  computeThicknessEnvelope,
  fitSmoothHorseshoeArch,
  isSymmetricSingleApexArch9,
  scaleArchWidth,
  scaleArchWidthAndDepth,
  translateArch,
} from './archManipulator';

describe('PanoramaStudio helpers', () => {
  test('resolvePanoramaEditorUrl prioritizes explicit panoResolveUrl, then derives from resolveUrl', () => {
    expect(
      resolvePanoramaEditorUrl(
        {
          viewerIntegration: {
            panoResolveUrl: 'https://custom.local/pano/resolve/{token}',
            resolveUrl: 'https://admin.orbital3d.ru/api/viewer/resolve/{token}',
          },
        },
        'abc 123'
      )
    ).toBe('https://custom.local/pano/resolve/abc%20123');

    expect(
      resolvePanoramaEditorUrl(
        {
          viewerIntegration: {
            resolveUrl: 'https://admin.orbital3d.ru/api/viewer/resolve/{token}',
          },
        },
        'tok-1'
      )
    ).toBe('https://admin.orbital3d.ru/panorama/editor/resolve/tok-1');

    expect(resolvePanoramaEditorUrl({}, 'tok-2')).toBe('/panorama/editor/resolve/tok-2');

    expect(isManualPanoramaRequested('?manual=1')).toBe(true);
    expect(isManualPanoramaRequested('?foo=bar&manual=1')).toBe(true);
    expect(isManualPanoramaRequested('?manual=0')).toBe(false);
    expect(isManualPanoramaRequested('')).toBe(false);
  });

  test('buildVolumeFromSlices handles reversed Z slice order and slope/intercept HU scaling', () => {
    // Slices intentionally supplied in reverse order (z=20, 10, 0)
    const rawSlices = [20, 10, 0].map((z, idx) => ({
      imageId: `slice-${idx}`,
      rows: 4,
      columns: 4,
      pixelData: new Int16Array(16).fill(1500 + z),
      imagePositionPatient: [0, 0, z] as [number, number, number],
      imageOrientationPatient: [1, 0, 0, 0, 1, 0],
      pixelSpacing: [0.5, 0.5],
      slope: 1,
      intercept: -1000,
    }));

    const vol = buildVolumeFromSlices(rawSlices);
    expect(vol.dimensions).toEqual([4, 4, 3]);
    expect(vol.spacing).toEqual([0.5, 0.5, 10]);
    expect(vol.slices.map(s => s.ipp[2])).toEqual([0, 10, 20]);

    // Check HU sampling (1510 - 1000 = 510 at z=10)
    const huMid = vol.sample(0, 0, 10);
    expect(huMid).toBeCloseTo(510, 3);

    // Check roundtrip slicePixelToWorld / worldToSlicePixel
    const wp = vol.slicePixelToWorld(2, 3, 1);
    expect(wp).toEqual([1, 1.5, 10]);
    expect(vol.worldToSlicePixel(wp)).toEqual([2, 3, 1]);
    expect(vol.sliceIndexForWorldZ(19)).toBe(2);
    // Oblique / tilted slice orientation preserves orthogonal worldToIndex roundtrip
    const c = Math.SQRT1_2;
    const obliqueVol = buildVolumeFromSlices([0, 1].map((z, idx) => ({
      imageId: `obl-${idx}`,
      rows: 4,
      columns: 4,
      pixelData: new Int16Array(16).fill(800),
      imagePositionPatient: [10, 20, z * 5] as [number, number, number],
      imageOrientationPatient: [c, c, 0, -c, c, 0],
      pixelSpacing: [0.4, 0.4],
      preScaled: true,
    })));
    const pWorld = obliqueVol.slicePixelToWorld(2, 1, 1);
    const pBack = obliqueVol.worldToSlicePixel(pWorld);
    expect(pBack[0]).toBeCloseTo(2, 4);
    expect(pBack[1]).toBeCloseTo(1, 4);
    expect(pBack[2]).toBeCloseTo(1, 4);
    expect(obliqueVol.sample(pWorld[0], pWorld[1], pWorld[2])).toBeCloseTo(800, 3);
  });

  test('renderPanoramaPixels applies W/L mapping and normalizeCropRect clamps bounds', () => {
    const raster = {
      width: 4,
      height: 1,
      pixels: new Float32Array([-500, 1000, 2500, NaN]),
      widthMm: 40,
      heightMm: 10,
    };
    const px = renderPanoramaPixels(raster, { lower: -500, upper: 2500 }, 1);
    expect(Array.from(px)).toEqual([0, 128, 255, 0]);

    const clamped = normalizeCropRect({ x: 0.8, y: 0.2, w: 0.5, h: 0.5 });
    expect(clamped).not.toBeNull();
    expect(clamped!.x).toBeCloseTo(0.8, 5);
    expect(clamped!.y).toBeCloseTo(0.2, 5);
    expect(clamped!.w).toBeCloseTo(0.2, 5);
    expect(clamped!.h).toBeCloseTo(0.5, 5);
    expect(normalizeCropRect({ x: 0.1, y: 0.1, w: 0.005, h: 0.5 })).toBeNull();

    // Upscale narrow exports so delivery watermark renders with full ORBITAL 3D footer proportions
    expect(computeExportDimensions(560, 343)).toEqual({ width: 1400, height: 858 });
    expect(computeExportDimensions(1600, 900)).toEqual({ width: 1600, height: 900 });
    expect(computeExportDimensions(100, 300)).toEqual({ width: 933, height: 2800 });
  });

  test('archManipulator translates, scales width/depth around apex, and computes corridor envelope', () => {
    const up: Point3 = [0, 0, 1];
    const pts: Point3[] = [
      [-30, 40, 5],
      [-20, 15, 5],
      [0, 0, 5],
      [20, 15, 5],
      [30, 40, 5],
    ];
    const curve = buildCurve(pts);
    const handles = computeArchHandles(pts, curve, up);
    expect(handles).not.toBeNull();
    expect(handles!.apex[0]).toBeCloseTo(0, 3);
    expect(handles!.apex[1]).toBeCloseTo(0, 3);
    expect(handles!.leftEnd).toEqual([-30, 40, 5]);
    expect(handles!.rightEnd).toEqual([30, 40, 5]);
    expect(handles!.halfW).toBeCloseTo(30, 3);
    expect(handles!.depth).toBeCloseTo(40, 3);

    // Whole arch translation ignores Z component of drag delta
    const moved = translateArch(pts, [0, 0, 5], [10, -5, 25], up);
    expect(moved[0]).toEqual([-20, 35, 5]);
    expect(moved[2]).toEqual([10, -5, 5]);

    // Scale width by dragging right width handle outward (+15mm along +X)
    const widened = scaleArchWidth(pts, handles!, 1, [20, 15, 5], [35, 15, 5], up);
    // Apex stays anchored; ends widen by 1.5x -> ±45mm, keeping Y=40
    expect(widened[2][0]).toBeCloseTo(0, 3);
    expect(widened[0][0]).toBeCloseTo(-45, 3);
    expect(widened[4][0]).toBeCloseTo(45, 3);
    expect(widened[4][1]).toBeCloseTo(40, 3);

    // Scale width & depth by dragging left end outward (-15mm along X) and deeper (+20mm along Y)
    const stretched = scaleArchWidthAndDepth(pts, handles!, -1, [-30, 40, 5], [-45, 60, 5], up);
    expect(stretched[2][0]).toBeCloseTo(0, 3);
    expect(stretched[2][1]).toBeCloseTo(0, 3);
    expect(stretched[2][2]).toBeCloseTo(5, 3);
    expect(stretched[0][0]).toBeCloseTo(-45, 3);
    expect(stretched[0][1]).toBeCloseTo(60, 3);
    expect(stretched[4][0]).toBeCloseTo(45, 3);
    expect(stretched[4][1]).toBeCloseTo(60, 3);

    // Thickness corridor produces outer/inner polylines offset by +/- thickness/2
    const env = computeThicknessEnvelope(curve, up, 20, 12);
    expect(env.outer).toHaveLength(12);
    expect(env.inner).toHaveLength(12);
    const sep = Math.hypot(
      env.outer[0][0] - env.inner[0][0],
      env.outer[0][1] - env.inner[0][1],
      env.outer[0][2] - env.inner[0][2]
    );
    expect(sep).toBeCloseTo(20, 2);
  });

  test('fitSmoothHorseshoeArch turns wavy/jagged points into a clean symmetric U-arch', () => {
    const up: Point3 = [0, 0, 1];
    // Raw jagged arch mimicking cortical bumps along the wings (halfW~35, depth~50 at z=51.9)
    const jagged: Point3[] = [];
    for (let i = 0; i < 15; i++) {
      const th = (i / 14 - 0.5) * Math.PI;
      const wobble = (i % 2 === 0 ? 1 : -1) * (Math.abs(th) > 0.3 ? 4.5 : 0.8);
      jagged.push([35 * Math.sin(th) + wobble, 50 * (1 - Math.cos(th)), 51.9]);
    }

    const smooth = fitSmoothHorseshoeArch(jagged, up);
    expect(smooth).toHaveLength(10);
    // Planar Z preserved
    for (const pt of smooth) {
      expect(pt[2]).toBeCloseTo(51.9, 4);
    }
    // Preserves R->L order, symmetric 2-point anterior apex (indices 4 & 5), and full mirror symmetry
    const midX = 0.5 * (smooth[4][0] + smooth[5][0]);
    expect(smooth[0][0]).toBeLessThan(smooth[9][0]);
    expect(smooth[4][0]).toBeLessThan(smooth[5][0]);
    expect(smooth[4][1]).toBeCloseTo(smooth[5][1], 4);
    for (let i = 0; i < 5; i++) {
      const mirror = 9 - i;
      expect(smooth[i][1]).toBeCloseTo(smooth[mirror][1], 4);
      expect(smooth[i][0] - midX).toBeCloseTo(-(smooth[mirror][0] - midX), 4);
    }
    // Detects legacy symmetric 9-point arches for seamless upgrade without altering asymmetric or 10-pt arches
    const legacy9 = fitSmoothHorseshoeArch(jagged, up, 9);
    expect(legacy9).toHaveLength(9);
    expect(isSymmetricSingleApexArch9(legacy9, up)).toBe(true);
    expect(isSymmetricSingleApexArch9(smooth, up)).toBe(false);
    const custom9 = legacy9.map((p, idx) => (idx === 2 ? [p[0] + 6, p[1], p[2]] : p)) as Point3[];
    expect(isSymmetricSingleApexArch9(custom9, up)).toBe(false);

    // Curve builds cleanly without self-intersections or cusps
    const c = buildCurve(smooth);
    expect(c.length).toBeGreaterThan(100);
  });

  test('retryTransient retries network failures and stops immediately on 4xx/AbortError', async () => {
    let attempts = 0;
    const ok = await retryTransient(
      async () => {
        attempts++;
        if (attempts < 3) throw new TypeError('Failed to fetch');
        return 'recovered';
      },
      { delaysMs: [1, 1, 1] }
    );
    expect(ok).toBe('recovered');
    expect(attempts).toBe(3);

    let err403Count = 0;
    await expect(
      retryTransient(
        async () => {
          err403Count++;
          const err: any = new Error('Forbidden');
          err.status = 403;
          throw err;
        },
        { delaysMs: [1, 1] }
      )
    ).rejects.toThrow('Forbidden');
    expect(err403Count).toBe(1);

    let abortCount = 0;
    const ctrl = new AbortController();
    ctrl.abort();
    await expect(
      retryTransient(
        async () => {
          abortCount++;
          return 'never';
        },
        { signal: ctrl.signal, delaysMs: [1, 1] }
      )
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(abortCount).toBe(0);
  });
});
