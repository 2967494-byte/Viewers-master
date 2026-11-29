import { isLocalPreparedStudy, loadLocalPreparedStudy } from './localPreparedStudy';
const config = { desktopPreparedVolume: { enabled: true, backend: 'planes', localOriginal: true } };
const item = (url = 'series/000001.dcm', sop = '1.2.3') => ({ _url: url, '00080018': { Value: [sop] } });
it('requires loopback plus the explicit native original-source configuration', () => {
  expect(isLocalPreparedStudy(config, '127.0.0.1')).toBe(true);
  expect(isLocalPreparedStudy(config, 'admin.orbital3d.ru')).toBe(false);
  expect(isLocalPreparedStudy({}, '127.0.0.1')).toBe(false);
  expect(isLocalPreparedStudy({ desktopPreparedVolume: { ...config.desktopPreparedVolume, backend: 'gpu' } }, '127.0.0.1')).toBe(false);
});
it('allows the opt-in web brick experiment only on loopback', () => {
  const experiment = { desktopPreparedVolume: { ...config.desktopPreparedVolume, backend: 'web-bricks' } };
  expect(isLocalPreparedStudy(experiment, '127.0.0.1')).toBe(true);
  expect(isLocalPreparedStudy(experiment, 'admin.orbital3d.ru')).toBe(false);
  expect(isLocalPreparedStudy({ desktopPreparedVolume: { ...experiment.desktopPreparedVolume, enabled: false } }, '127.0.0.1')).toBe(false);
});
it('reads one scoped index without raw bucket listing or compressed-profile impersonation', async () => {
  const read = jest.fn(async () => [item()]);
  const result = await loadLocalPreparedStudy('hot/orbital/appt_local-123/', read);
  expect(read).toHaveBeenCalledWith('hot/orbital/appt_local-123/_viewer/local-original/ohif_metadata.json');
  expect(result.indexPrefix).toBe('hot/orbital/appt_local-123/_viewer/local-original/');
  expect(result.instances).toEqual([item()]);
});
it.each([[], [item('../raw.dcm')], [item('https://example.com/raw.dcm')], [item(), item()],
  [item(), item('series/000002.dcm')]].map(index => ({ index })))('rejects malformed or ambiguous indexes: $index', async ({ index }) => {
  await expect(loadLocalPreparedStudy('hot/orbital/appt_local-123/', async () => index)).rejects.toThrow();
});
