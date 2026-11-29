'use strict';

// Runtime-neutral contract: native cache writer, GPU loader and plane service.
const TYPES = Object.freeze({uint8: 1, int8: 1, uint16: 2, int16: 2});
const fail = message => { throw new Error(`Prepared volume: ${message}`); };
const finite = (a, n) => Array.isArray(a) && a.length === n && a.every(Number.isFinite);
function validateManifest(m) {
  if (!m || m.schema !== 'orbital.scalar-volume' || m.version !== 1) fail('unsupported schema');
  if (!/^[a-f0-9]{64}$/.test(m.sourceIdentity || '')) fail('invalid source identity');
  if (!Array.isArray(m.dimensions) || m.dimensions.length !== 3 ||
      !m.dimensions.every(n => Number.isSafeInteger(n) && n > 0)) fail('invalid dimensions');
  if (!TYPES[m.scalarType] || m.byteOrder !== 'little-endian') fail('invalid scalar encoding');
  if (m.dataFile !== 'scalars.raw') fail('invalid data filename');
  const bytes = m.dimensions.reduce((a, b) => a * b, TYPES[m.scalarType]);
  if (!Number.isSafeInteger(bytes) || bytes !== m.byteLength) fail('invalid byte length');
  if (!/^[a-f0-9]{64}$/.test(m.sha256 || '')) fail('invalid checksum');
  if (!finite(m.origin, 3) || !finite(m.spacing, 3) || m.spacing.some(n => n <= 0) ||
      !finite(m.direction, 9) || m.coordinateSystem !== 'DICOM-LPS') fail('invalid geometry');
  const axes = [0, 3, 6].map(i => m.direction.slice(i, i + 3));
  for (let i = 0; i < 3; i++) {
    if (Math.abs(axes[i].reduce((s, v) => s + v * v, 0) - 1) > 1e-5) fail('non-unit direction');
    for (let j = 0; j < i; j++) if (Math.abs(axes[i].reduce((s, v, k) => s + v * axes[j][k], 0)) > 1e-5) fail('non-orthogonal direction');
  }
  if (!Array.isArray(m.frames) || m.frames.length !== m.dimensions[2]) fail('invalid frames');
  const frameBytes = m.dimensions[0] * m.dimensions[1] * TYPES[m.scalarType];
  for (let z = 0; z < m.frames.length; z++) {
    const f = m.frames[z];
    if (!f || f.offset !== z * frameBytes || !finite(f.position, 3) ||
        !Number.isFinite(f.slope) || f.slope === 0 || !Number.isFinite(f.intercept) ||
        !finite(f.range, 2) || f.range[0] > f.range[1] || typeof f.sopInstanceUID !== 'string') fail('invalid frame metadata');
    for (let k = 0; k < 3; k++) if (Math.abs(f.position[k] - (m.origin[k] + z * m.spacing[2] * axes[2][k])) > 0.01) fail('irregular slice geometry');
  }
  return m;
}

// Scaling is applied while filling the sole final GPU input buffer. Raw source
// values stay on disk; fractional/out-of-int16 values must not be truncated.
function renderEncoding(m) {
  validateManifest(m);
  let min = Infinity, max = -Infinity, integer = true;
  for (const f of m.frames) {
    const ends = f.range.map(v => v * f.slope + f.intercept);
    if(ends.some(v=>!Number.isFinite(v)||Math.abs(v)>3.402823466e38))fail('scaled values exceed float32 range');
    min = Math.min(min, ...ends); max = Math.max(max, ...ends);
    integer = integer && Number.isInteger(f.slope) && Number.isInteger(f.intercept);
  }
  return {type: integer && min >= -32768 && max <= 32767 ? 'Int16Array' : 'Float32Array', range: [min, max]};
}
module.exports = {TYPES, validateManifest, renderEncoding};
