import { metaData } from '@cornerstonejs/core';
import { initializeAutomaticGpuProfile } from '@ohif/core/src/constants/orbitalGpuProfile';
import { configureViewerBackend, getViewerBackend, switchViewerBackend } from '@ohif/core/src/constants/orbitalViewerBackend';
import { preflightWebVolume } from './webCpuPreflight';

jest.mock('@cornerstonejs/core', () => ({
  metaData: { get: jest.fn() },
}));

jest.mock('@ohif/core/src/constants/orbitalViewerBackend', () => {
  const actual = jest.requireActual('@ohif/core/src/constants/orbitalViewerBackend');
  return {
    ...actual,
    switchViewerBackend: jest.fn(() => true),
  };
});

const UHD_8GB = {
  renderer: 'ANGLE (Intel, Intel(R) UHD Graphics (0x00004626) Direct3D11 vs_5_0 ps_5_0, D3D11)',
  deviceMemory: 8,
  max3DTextureSize: 2048,
};

function setupGeometry(cols: number, rows: number, slices: number) {
  (metaData.get as jest.Mock).mockImplementation((type: string) => {
    if (type === 'imagePlaneModule') return { columns: cols, rows };
    if (type === 'imagePixelModule') return { bitsAllocated: 16 };
    return undefined;
  });
  return Array.from({ length: slices }, (_, i) => `orbitals3:s${i}`);
}

describe('preflightWebVolume for integrated-memory devices', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (window as any).config = { webCpuFallback: true, max3DTextureSize: 2048 };
    configureViewerBackend((window as any).config, { supported: true });
    initializeAutomaticGpuProfile(UHD_8GB);
  });

  afterEach(() => {
    initializeAutomaticGpuProfile({});
  });

  it('keeps small <=256 MiB study (400x400x300) on GPU for 8 GB Intel UHD', () => {
    const ids = setupGeometry(400, 400, 300);
    expect(preflightWebVolume(ids)).toBe(false);
    expect(switchViewerBackend).not.toHaveBeenCalled();
    expect(getViewerBackend()).toBe('gpu');
  });

  it.each([
    [600, 600, 550],
    [750, 750, 626],
  ])('switches %ix%ix%i (>256 MiB) to web-cpu before GPU texture allocation on 8 GB Intel UHD', (c, r, s) => {
    const ids = setupGeometry(c, r, s);
    expect(preflightWebVolume(ids)).toBe(true);
    expect(switchViewerBackend).toHaveBeenCalledWith('cpu', 'volume-policy-preflight');
  });

  it('keeps 750x750x626 on GPU for discrete 8 GB NVIDIA GPU and 16 GB Intel UHD', () => {
    const ids = setupGeometry(750, 750, 626);
    initializeAutomaticGpuProfile({
      renderer: 'ANGLE (NVIDIA, NVIDIA GeForce GTX 750 Ti Direct3D11)',
      deviceMemory: 8,
      max3DTextureSize: 2048,
    });
    expect(preflightWebVolume(ids)).toBe(false);
    expect(switchViewerBackend).not.toHaveBeenCalled();

    initializeAutomaticGpuProfile({ ...UHD_8GB, deviceMemory: 16 });
    expect(preflightWebVolume(ids)).toBe(false);
    expect(switchViewerBackend).not.toHaveBeenCalled();
  });
});
