import { act, render, renderHook, screen } from '@testing-library/react';
import { createElement } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { DicomMetadataStore } from '@ohif/core';
import { imageLoader } from '@cornerstonejs/core';
import { s3FileService } from './S3FileService';
import { useS3Loader } from './useS3Loader';
import TokenViewer from '../routes/TokenViewer';
import { returnToPatientCard, setPatientReturnUrl } from '@ohif/core/src/constants/orbitalPatientReturn';

const mockNavigate = jest.fn();
const mockShow = jest.fn();
const mockHide = jest.fn();
jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'), useNavigate: () => mockNavigate,
}));
jest.mock('@ohif/core', () => ({ DicomMetadataStore: { addInstance: jest.fn() } }), { virtual: true });
jest.mock('@ohif/ui-next', () => ({ useModal: () => ({ show: mockShow, hide: mockHide }) }), { virtual: true });
jest.mock('@cornerstonejs/core', () => ({ imageLoader: { loadAndCacheImage: jest.fn(() => Promise.resolve({})) } }), { virtual: true });
jest.mock('../components/S3ProgressModal/S3ProgressModal', () => () => null);
jest.mock('./orbitalS3ImageLoader', () => ({ registerOrbitalS3ImageLoader: jest.fn() }));
jest.mock('./S3FileService', () => ({ s3FileService: {
  normalizePrefix: value => value, getMetadataIndex: jest.fn(), listAllObjects: jest.fn(),
  getJsonObject: jest.fn(), clearStudyAccess: jest.fn(), setStudyAccess: jest.fn(),
} }));

beforeEach(() => {
  jest.clearAllMocks();
  mockNavigate.mockReset();
  setPatientReturnUrl(null);
  (window as any).config = { s3: { compressedOnly: false } };
});

const studyIndex = {
  indexPrefix: 'hot/appt_1/',
  indexKey: 'index',
  instances: Array.from({ length: 3 }, (_, i) => ({
    _url: `Data/${i}.dcm`,
    '0020000D': { vr: 'UI', Value: ['1'] }, '0020000E': { vr: 'UI', Value: ['2'] },
    '00080018': { vr: 'UI', Value: [`3.${i}`] }, '00080060': { vr: 'CS', Value: ['CT'] },
    '00200013': { vr: 'IS', Value: [i] },
  })),
};

it('opens a tagged index without listing/indexing DICOM files, warms one middle slice and navigates', async () => {
  (s3FileService.getMetadataIndex as jest.Mock).mockResolvedValue(studyIndex);
  const { result } = renderHook(() => useS3Loader());
  await act(async () => { await result.current.loadFromS3('hot/appt_1/Data/', {
    patientReturnUrl: 'https://admin.orbital3d.ru/patients/visit/1',
  }); });
  const assign = jest.fn();
  expect(returnToPatientCard(assign)).toBe(true);
  expect(assign).toHaveBeenCalledWith('https://admin.orbital3d.ru/patients/visit/1');
  expect(s3FileService.listAllObjects).not.toHaveBeenCalled();
  expect(mockShow).not.toHaveBeenCalled();
  expect(DicomMetadataStore.addInstance).toHaveBeenCalledTimes(3);
  expect(imageLoader.loadAndCacheImage).toHaveBeenCalledTimes(1);
  expect(imageLoader.loadAndCacheImage).toHaveBeenCalledWith('orbitals3:hot%2Fappt_1%2FData%2F1.dcm');
  expect(mockNavigate).toHaveBeenCalledWith('/segmentation/dicomlocal?StudyInstanceUIDs=1', { replace: undefined });
  expect(result.current.progress.text).toContain('Индекс готов: 3');
});

it('goes back to the previous page without opening the old CRM launch URL', async () => {
  const { useNavigate } = jest.requireActual('react-router-dom');
  const resolve = jest.fn().mockResolvedValueOnce({ ok: true, json: async () => ({
    schemaVersion: 1, viewerAvailable: true, s3Prefix: 'hot/appt_1/', sourceVersion: 1,
    access: { expiresAt: new Date(Date.now() + 60000).toISOString(), resources: { index: 'https://example.test/index' } },
  }) }).mockResolvedValue({ ok: false, status: 410 });
  const originalFetch = global.fetch;
  global.fetch = resolve;
  (window as any).config.viewerIntegration = { resolveUrl: '/api/viewer/resolve/{token}' };
  (s3FileService.getMetadataIndex as jest.Mock).mockResolvedValue(studyIndex);
  const TestRoutes = () => {
    mockNavigate.mockImplementation(useNavigate());
    return createElement(Routes, null,
      createElement(Route, { path: '/previous', element: createElement('div', null, 'Previous page') }),
      createElement(Route, { path: '/v/:token', element: createElement(TokenViewer) }),
      createElement(Route, { path: '/segmentation/dicomlocal', element: createElement('div', null, 'Study viewer') })
    );
  };
  try {
    render(createElement(MemoryRouter, {
      initialEntries: ['/previous', '/v/expired-after-opening'],
      future: { v7_startTransition: true, v7_relativeSplatPath: true },
    }, createElement(TestRoutes)));
    await screen.findByText('Study viewer');
    act(() => mockNavigate(-1));
    await screen.findByText('Previous page');
    expect(resolve).toHaveBeenCalledTimes(1);
  } finally {
    global.fetch = originalFetch;
  }
});

it('ignores a completed index after its CRM launch has been left', async () => {
  const controller = new AbortController();
  let complete;
  (s3FileService.getMetadataIndex as jest.Mock).mockImplementationOnce(() => new Promise(resolve => {
    complete = resolve;
  }));
  const { result } = renderHook(() => useS3Loader());
  let loading;
  act(() => { loading = result.current.loadFromS3('hot/appt_1/', { signal: controller.signal }); });
  controller.abort();
  await act(async () => { complete(studyIndex); await loading; });
  expect(DicomMetadataStore.addInstance).not.toHaveBeenCalled();
  expect(imageLoader.loadAndCacheImage).not.toHaveBeenCalled();
  expect(mockNavigate).not.toHaveBeenCalled();
});

it('exposes index download progress through React before any navigation', async () => {
  let report;
  let complete;
  (s3FileService.getMetadataIndex as jest.Mock).mockImplementation((_, callback) => {
    report = callback;
    return new Promise(resolve => { complete = resolve; });
  });
  const { result } = renderHook(() => useS3Loader());
  let loading;
  act(() => { loading = result.current.loadFromS3('hot/appt_1/'); });
  act(() => report({ phase: 'download', loadedBytes: 1048576, totalBytes: 2097152 }));
  expect(result.current.progress.text).toContain('1.0 / 2.0 МБ');
  expect(result.current.loading).toBe(true);
  expect(mockNavigate).not.toHaveBeenCalled();
  (s3FileService.listAllObjects as jest.Mock).mockResolvedValue([]);
  await act(async () => { complete(null); await loading; });
});

it('does not start a slow scan after a network/index error', async () => {
  setPatientReturnUrl('https://admin.orbital3d.ru/patients/visit/999');
  (s3FileService.getMetadataIndex as jest.Mock).mockRejectedValue(new Error('CORS'));
  const { result } = renderHook(() => useS3Loader());
  await act(async () => { await result.current.loadFromS3('hot/appt_1/'); });
  expect(result.current.error).toBe('CORS');
  expect(result.current.loading).toBe(false);
  expect(s3FileService.listAllObjects).not.toHaveBeenCalled();
  expect(returnToPatientCard(jest.fn())).toBe(false);
});

it('never falls back to original metadata/listing when a compressed pointer is missing', async () => {
  (window as any).config = { s3: { compressedOnly: true } };
  (s3FileService.getJsonObject as jest.Mock).mockRejectedValue(Object.assign(new Error('missing'), { status: 404 }));
  const { result } = renderHook(() => useS3Loader());
  await act(async () => { await result.current.loadFromS3('hot/appt_1/Data/'); });
  expect(result.current.error).toContain('ещё не подготовлена');
  expect(s3FileService.getMetadataIndex).not.toHaveBeenCalled();
  expect(s3FileService.listAllObjects).not.toHaveBeenCalled();
  expect(DicomMetadataStore.addInstance).not.toHaveBeenCalled();
  expect(mockNavigate).not.toHaveBeenCalled();
});
