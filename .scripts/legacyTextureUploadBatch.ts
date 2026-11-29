// Included only by the isolated Windows 7–8 build-time loader.
type Batch = { checks: (() => void)[]; errors: Map<object, number> };
let active: Batch | undefined;
let checking: Batch | undefined;
const telemetry = {
  allocations: 0, allocationMs: 0, allocationMaxMs: 0,
  uploads: 0, uploadMs: 0, uploadMaxMs: 0,
  batches: 0, batchMs: 0, batchMaxMs: 0,
  errorChecks: 0, errorCheckMs: 0, errorCheckMaxMs: 0,
  read: { count: 0, failures: 0, ms: 0, maxMs: 0, active: 0, peakActive: 0 },
  decode: { count: 0, failures: 0, ms: 0, maxMs: 0, active: 0, peakActive: 0 },
};
if (typeof window !== 'undefined') (window as any).__legacyTextureTelemetry = telemetry;

export async function measureLegacyPreparation<T>(kind: 'read' | 'decode', operation: () => Promise<T>): Promise<T> {
  const stats = telemetry[kind];
  const start = performance.now();
  stats.active++;
  stats.peakActive = Math.max(stats.peakActive, stats.active);
  try { return await operation(); }
  catch (error) { stats.failures++; throw error; }
  finally {
    const ms = performance.now() - start;
    stats.active--;
    stats.count++;
    stats.ms += ms;
    stats.maxMs = Math.max(stats.maxMs, ms);
  }
}

export function measureLegacyTexture<T>(kind: 'allocation' | 'upload', operation: () => T): T {
  const start = performance.now();
  try { return operation(); }
  finally {
    const ms = performance.now() - start;
    telemetry[kind === 'allocation' ? 'allocations' : 'uploads']++;
    telemetry[`${kind}Ms`] += ms;
    telemetry[`${kind}MaxMs`] = Math.max(telemetry[`${kind}MaxMs`], ms);
  }
}

export function checkLegacyUpload(check: () => void): void {
  if (active) active.checks.push(check);
  else check();
}

export function legacyUploadError(gl: any): number {
  if (checking?.errors.has(gl)) return checking.errors.get(gl)!;
  const start = performance.now();
  const code = typeof gl.getError === 'function' ? gl.getError() : 0;
  const ms = performance.now() - start;
  telemetry.errorChecks++;
  telemetry.errorCheckMs += ms;
  telemetry.errorCheckMaxMs = Math.max(telemetry.errorCheckMaxMs, ms);
  checking?.errors.set(gl, code);
  return code;
}

export function legacyTextureBatch<T>(operation: () => T): T {
  if (active) return operation();
  const batch: Batch = { checks: [], errors: new Map() };
  const start = performance.now();
  active = batch;
  try { return operation(); }
  finally {
    active = undefined;
    const previous = checking;
    checking = batch;
    try {
      // Inspect errors after all uploads, never before the last submitted layer.
      for (const check of batch.checks) check();
    } finally {
      checking = previous;
      batch.checks.length = 0;
      const ms = performance.now() - start;
      telemetry.batches++;
      telemetry.batchMs += ms;
      telemetry.batchMaxMs = Math.max(telemetry.batchMaxMs, ms);
    }
  }
}
