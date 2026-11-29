import { compressedStudyRoot } from './s3CompressedStudy';

/** Main-process opt-in only; public web configuration and URL flags cannot
 * activate local original-series access. All reads still use exact-object grants. */
export function isLocalPreparedStudy(config, hostname: string) {
  return ['127.0.0.1', 'localhost', '[::1]'].includes(hostname) &&
    config?.desktopPreparedVolume?.enabled === true && ['planes', 'web-bricks'].includes(config.desktopPreparedVolume.backend) &&
    config.desktopPreparedVolume.localOriginal === true;
}
export async function loadLocalPreparedStudy(prefix: string, readJson) {
  const root = compressedStudyRoot(prefix) + '_viewer/local-original/';
  const indexKey = root + 'ohif_metadata.json';
  const instances = await readJson(indexKey);
  if (!Array.isArray(instances) || !instances.length) throw Error('Локальный индекс исследования пуст');
  const paths = new Set(), sops = new Set();
  for (const item of instances) {
    const sop = item?.['00080018']?.Value?.[0];
    if (!/^series\/\d+\.dcm$/.test(item?._url) || !sop || paths.has(item._url) || sops.has(sop))
      throw Error('Некорректный локальный индекс исследования');
    paths.add(item._url); sops.add(sop);
  }
  return { instances, indexPrefix: root, indexKey };
}
