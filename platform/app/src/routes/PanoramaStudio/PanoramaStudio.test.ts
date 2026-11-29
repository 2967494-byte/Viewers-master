jest.mock('@cornerstonejs/core', () => ({
  imageLoader: { registerImageLoader: jest.fn(), loadImage: jest.fn() },
}), { virtual: true });
jest.mock('@cornerstonejs/dicom-image-loader', () => ({
  wadouri: { fileManager: { add: jest.fn(), remove: jest.fn() }, loadImage: jest.fn() },
}), { virtual: true });
jest.mock('../../utils/S3FileService', () => ({
  s3FileService: { getObjectAsBlob: jest.fn(), getJsonObject: jest.fn() },
}));

import { buildVolumeFromSlices } from './volumeLoader';
import { resolvePanoramaEditorUrl } from './resolveUrlHelper';
import { normalizeCropRect, renderPanoramaPixels } from './exportPanoramaPng';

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
  });
});
