/** Limits temporary decoding work, never source dimensions or pixel values. */
export function getOrbitalDecodeBudget(
  device: { deviceMemory?: number; hardwareConcurrency?: number } =
    typeof navigator === 'undefined' ? {} : navigator,
  configuredWorkers?: number
) {
  const memory = Number(device.deviceMemory), threads = Number(device.hardwareConcurrency);
  const constrained = (memory > 0 && memory <= 4) || (threads > 0 && threads <= 4);
  const available = Number.isFinite(threads) && threads > 0 ? Math.max(1, Math.floor(threads) - 1) : 2;
  const configured = Number.isFinite(configuredWorkers) && configuredWorkers > 0
    ? Math.max(1, Math.floor(configuredWorkers)) : 2;
  const decoders = Math.min(constrained ? 1 : 2, available, configured);
  // Keep a small download look-ahead so network latency does not idle the decoder.
  return { decoders, pipelines: constrained ? 2 : 4, constrained };
}

/** CPU mode allocates no 3D GPU texture, so it can prefetch small compressed
 * slices (~80 KB each) and run 2 decoder workers on dual-core+ 4 GB devices
 * (3 on 6+ cores / 8+ GB) while background redraws are throttled. */
export function getOrbitalCpuDecodeBudget(
  device: { deviceMemory?: number; hardwareConcurrency?: number } =
    typeof navigator === 'undefined' ? {} : navigator,
  configuredWorkers?: number
) {
  const memory = Number(device.deviceMemory), threads = Number(device.hardwareConcurrency);
  const ultraLowMem = memory > 0 && memory <= 2;
  const singleCore = threads > 0 && threads < 2;
  const maxByHardware = ultraLowMem || singleCore
    ? 1
    : (Number.isNaN(memory) || memory <= 0 || memory >= 8) && threads >= 6
      ? 3
      : 2;
  const configured = Number.isFinite(configuredWorkers) && configuredWorkers > 0
    ? Math.max(1, Math.floor(configuredWorkers)) : maxByHardware;
  const decoders = Math.min(maxByHardware, configured);
  const fetches = ultraLowMem ? 3 : 6;
  return { decoders, fetches, pipelines: fetches, constrained: ultraLowMem };
}
