/** Helpers for gating interactive 2x preview rasters on slow CPU paths. */

export function isOrthogonalCamera(manifest: any, camera: any): boolean {
  const normal = camera?.viewPlaneNormal;
  const dir = manifest?.direction;
  if (!Array.isArray(normal) || normal.length !== 3 || !Array.isArray(dir) || dir.length < 9) {
    return false;
  }
  const normLen = Math.hypot(normal[0], normal[1], normal[2]);
  if (!Number.isFinite(normLen) || normLen < 1e-8) return false;
  let maxDot = 0;
  for (let axis = 0; axis < 3; axis++) {
    const off = axis * 3;
    const d = Math.abs(
      (normal[0] * dir[off] + normal[1] * dir[off + 1] + normal[2] * dir[off + 2]) / normLen
    );
    if (d > maxDot) maxDot = d;
  }
  return maxDot >= 1 - 1e-4;
}

export function shouldUseInteractivePreview({
  computeMode,
  diagnosticRunning,
  manifest,
  camera,
  geometry,
  slab,
  force,
}: {
  computeMode: string;
  diagnosticRunning: boolean;
  manifest: any;
  camera: any;
  geometry: { width: number; height: number };
  slab: number;
  force: boolean | string;
  now?: number;
  lastCameraAt?: number;
  busy?: boolean;
}): boolean {
  if (computeMode !== 'cpu' || diagnosticRunning) return false;
  if (force === 'background' || force === 'refine') return false;
  if (!geometry || geometry.width < 128 || geometry.height < 128) return false;
  if (isOrthogonalCamera(manifest, camera)) return false;
  if (slab > 1) return true;
  if (force === true) return false;
  return true;
}

export function makePreviewRequest(geometry: any, input: any) {
  const renderGeometry = {
    width: Math.max(2, Math.ceil(geometry.width / 2)),
    height: Math.max(2, Math.ceil(geometry.height / 2)),
    origin: geometry.origin,
    u: geometry.u.map((c: number) => c * 2),
    v: geometry.v.map((c: number) => c * 2),
  };
  const slab = input.slab || 1;
  const slabPatch =
    slab > 8
      ? {
          slab: Math.max(2, Math.ceil(slab / 2)),
          normalStep: input.normalStep.map((c: number) => c * 2),
        }
      : {};
  const previewInput = {
    ...input,
    ...renderGeometry,
    ...slabPatch,
    __interactivePreview: true,
  };
  return { renderGeometry, previewInput };
}
