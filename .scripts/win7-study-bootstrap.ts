// Included only in the isolated Windows 7–8 build.
export function createLegacyStudyBootstrap(access: unknown): string {
  const value = access as { s3Prefix?: unknown; sourceVersion?: unknown } | null;
  if (!value || typeof value.s3Prefix !== 'string' || !/^hot\/(?:[\w-]+\/)*appt_[\w-]+\/$/.test(value.s3Prefix)) {
    throw new Error('Сервер не передал путь исследования.');
  }
  if ((typeof value.sourceVersion !== 'string' && typeof value.sourceVersion !== 'number') ||
      String(value.sourceVersion).trim() === '' ||
      (typeof value.sourceVersion === 'number' && !Number.isFinite(value.sourceVersion))) {
    throw new Error('Сервер не передал версию исследования. Откройте исследование повторно.');
  }
  const payload = { studyPrefix: value.s3Prefix, sourceVersion: String(value.sourceVersion) };
  return `
    window.OrbitalViewerBridge.receiveFromNative({type: 'setMprLayout', payload: {layout: 'grid2x2'}});
    window.OrbitalViewerBridge.receiveFromNative({type: 'openLocalStudy', payload: ${JSON.stringify(payload)}});
  `;
}
