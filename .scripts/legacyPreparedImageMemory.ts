// Only the S3 image-backed volume loader in the isolated prepared-cache build.
// WADO-RS images likewise do not expose image.data; source files stay on disk.
export function releasePreparedImageSource(image: any, release: () => void): boolean {
  const data = image?.data;
  if (data?.string?.('x00020010') !== '1.2.840.10008.1.2.1' ||
      Number(data.string('x00280008') || 1) !== 1 || !image.getPixelData?.()) return false;
  // Finished decoding owns its pixel array. Do not retain a second full-volume
  // copy in the parsed uncompressed DICOM, Blob/file manager and dataset cache.
  const bytes = data.byteArray?.byteLength || 0;
  delete image.data;
  release();
  if (typeof window !== 'undefined') {
    const stats = (window as any).__legacyPreparedImageMemory ||= {releasedFiles:0,releasedSourceBytes:0};
    stats.releasedFiles++;
    stats.releasedSourceBytes += bytes;
  }
  return true;
}
