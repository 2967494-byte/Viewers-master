export type BrickPixels = Int16Array | Uint16Array | Int8Array | Uint8Array;

export function isBrickablePixels(px: any): px is BrickPixels {
  return (
    px instanceof Int16Array ||
    px instanceof Uint16Array ||
    px instanceof Int8Array ||
    px instanceof Uint8Array
  );
}

/**
 * 8x16x16 voxel bricks (2048 Int16/Uint16 voxels = exact 4 KiB OS page per brick).
 * Arranged as Z-slabs of 16 slices for lazy allocation and cache/TLB locality
 * across axial, coronal, sagittal, and oblique planes.
 */
export class BrickVolume {
  readonly nx: number;
  readonly ny: number;
  readonly nz: number;
  readonly bxN: number;
  readonly byN: number;
  readonly bzN: number;
  readonly slabLength: number;
  readonly slabs: Array<Int16Array | Uint16Array | null>;
  readonly loaded: Uint8Array;
  readonly slopes: Float64Array;
  readonly intercepts: Float64Array;
  signed: boolean;
  loadedCount = 0;
  allFiniteRescale = false;
  minRaw = Infinity;
  maxRaw = -Infinity;
  uniformRescale = false;
  uniformSlope = 1;
  uniformIntercept = 0;

  constructor(dimensions: number[], signed = true) {
    this.nx = dimensions[0];
    this.ny = dimensions[1];
    this.nz = dimensions[2];
    this.bxN = (this.nx + 7) >> 3;
    this.byN = (this.ny + 15) >> 4;
    this.bzN = (this.nz + 15) >> 4;
    this.slabLength = (this.bxN * this.byN) << 11;
    this.slabs = new Array(this.bzN).fill(null);
    this.loaded = new Uint8Array(this.nz);
    this.slopes = new Float64Array(this.nz).fill(1);
    this.intercepts = new Float64Array(this.nz).fill(0);
    this.signed = signed;
  }

  ensureCompatible(lo: number, hi: number): boolean {
    if (this.signed) {
      if (lo >= -32768 && hi <= 32767) return true;
      if (lo >= 0 && hi <= 65535 && this.minRaw >= 0) {
        this.signed = false;
        for (let bz = 0; bz < this.bzN; bz++) {
          const s = this.slabs[bz];
          if (s) this.slabs[bz] = new Uint16Array(s.buffer);
        }
        return true;
      }
      return false;
    }
    if (lo >= 0 && hi <= 65535) return true;
    if (lo >= -32768 && hi <= 32767 && this.maxRaw <= 32767) {
      this.signed = true;
      for (let bz = 0; bz < this.bzN; bz++) {
        const s = this.slabs[bz];
        if (s) this.slabs[bz] = new Int16Array(s.buffer);
      }
      return true;
    }
    return false;
  }

  private updateUniformRescale() {
    let first = false;
    let uniform = true;
    let allFinite = true;
    let slope = 1;
    let intercept = 0;
    for (let z = 0; z < this.nz; z++) {
      if (!this.loaded[z]) continue;
      const s = this.slopes[z];
      const b = this.intercepts[z];
      if (!Number.isFinite(s) || !Number.isFinite(b)) {
        allFinite = false;
        uniform = false;
        break;
      }
      if (!first) {
        first = true;
        slope = s;
        intercept = b;
      } else if (s !== slope || b !== intercept) {
        uniform = false;
      }
    }
    this.allFiniteRescale = first && allFinite;
    this.uniformRescale = first && allFinite && uniform;
    this.uniformSlope = slope;
    this.uniformIntercept = intercept;
  }

  setSlice(z: number, pixels: ArrayLike<number>, slope: number, intercept: number, lo: number, hi: number) {
    const bz = z >> 4;
    let slab = this.slabs[bz];
    if (!slab) {
      slab = this.signed ? new Int16Array(this.slabLength) : new Uint16Array(this.slabLength);
      this.slabs[bz] = slab;
    }
    const nx = this.nx;
    const ny = this.ny;
    const bxN = this.bxN;
    const lzOff = (z & 15) << 7;
    const fullBx = nx >> 3;
    const remX = nx & 7;
    for (let y = 0; y < ny; y++) {
      const byBrickRow = (y >> 4) * bxN;
      const rowOff = lzOff | ((y & 15) << 3);
      let brickBase = (byBrickRow << 11) | rowOff;
      let src = y * nx;
      for (let bx = 0; bx < fullBx; bx++, brickBase += 2048, src += 8) {
        slab[brickBase] = pixels[src];
        slab[brickBase + 1] = pixels[src + 1];
        slab[brickBase + 2] = pixels[src + 2];
        slab[brickBase + 3] = pixels[src + 3];
        slab[brickBase + 4] = pixels[src + 4];
        slab[brickBase + 5] = pixels[src + 5];
        slab[brickBase + 6] = pixels[src + 6];
        slab[brickBase + 7] = pixels[src + 7];
      }
      if (remX) {
        for (let lx = 0; lx < remX; lx++) {
          slab[brickBase + lx] = pixels[src + lx];
        }
      }
    }
    if (!this.loaded[z]) {
      this.loaded[z] = 1;
      this.loadedCount++;
    }
    this.slopes[z] = slope;
    this.intercepts[z] = intercept;
    if (lo < this.minRaw) this.minRaw = lo;
    if (hi > this.maxRaw) this.maxRaw = hi;
    this.updateUniformRescale();
  }

  getVoxel(x: number, y: number, z: number): number {
    return this.slabs[z >> 4]![
      (((y >> 4) * this.bxN + (x >> 3)) << 11) | ((z & 15) << 7) | ((y & 15) << 3) | (x & 7)
    ];
  }

  unbrickToFrames(frames: any[]) {
    const nx = this.nx;
    const ny = this.ny;
    const nz = this.nz;
    const bxN = this.bxN;
    const fullBx = nx >> 3;
    const remX = nx & 7;
    for (let z = 0; z < nz; z++) {
      if (!this.loaded[z]) continue;
      const slab = this.slabs[z >> 4];
      if (!slab) continue;
      const out = this.signed ? new Int16Array(nx * ny) : new Uint16Array(nx * ny);
      const lzOff = (z & 15) << 7;
      for (let y = 0; y < ny; y++) {
        const byBrickRow = (y >> 4) * bxN;
        const rowOff = lzOff | ((y & 15) << 3);
        let brickBase = (byBrickRow << 11) | rowOff;
        let dst = y * nx;
        for (let bx = 0; bx < fullBx; bx++, brickBase += 2048, dst += 8) {
          out[dst] = slab[brickBase];
          out[dst + 1] = slab[brickBase + 1];
          out[dst + 2] = slab[brickBase + 2];
          out[dst + 3] = slab[brickBase + 3];
          out[dst + 4] = slab[brickBase + 4];
          out[dst + 5] = slab[brickBase + 5];
          out[dst + 6] = slab[brickBase + 6];
          out[dst + 7] = slab[brickBase + 7];
        }
        if (remX) {
          for (let lx = 0; lx < remX; lx++) {
            out[dst + lx] = slab[brickBase + lx];
          }
        }
      }
      frames[z] = {
        pixels: out,
        slope: this.slopes[z],
        intercept: this.intercepts[z],
        byteLength: frames[z]?.byteLength ?? out.byteLength,
      };
    }
    for (let bz = 0; bz < this.bzN; bz++) this.slabs[bz] = null;
  }

  copyBox(
    origin: number[],
    size: number[],
    staging: Float32Array | Uint16Array,
    scaling: Float32Array,
    integer = false
  ): number {
    const [bx, by, bz] = origin;
    const [wx, wy, wz] = size;
    const bxN = this.bxN;
    const scaleStride = integer ? 4 : 2;
    const xEnd = bx + wx;
    let at = 0;
    for (let z = 0; z < wz; z++) {
      const gz = bz + z;
      if (!this.loaded[gz]) throw new RangeError('Часть исходных срезов ещё не загружена');
      const slab = this.slabs[gz >> 4]!;
      const lzOff = (gz & 15) << 7;
      for (let y = 0; y < wy; y++) {
        const gy = by + y;
        const byIdx = (gy >> 4) * bxN;
        const yOff = lzOff | ((gy & 15) << 3);
        let gx = bx;
        while (gx < xEnd) {
          const lx = gx & 7;
          const chunkEnd = Math.min(xEnd, (gx & ~7) + 8);
          const count = chunkEnd - gx;
          const base = ((byIdx + (gx >> 3)) << 11) | yOff | lx;
          if (count === 8) {
            staging[at] = slab[base];
            staging[at + 1] = slab[base + 1];
            staging[at + 2] = slab[base + 2];
            staging[at + 3] = slab[base + 3];
            staging[at + 4] = slab[base + 4];
            staging[at + 5] = slab[base + 5];
            staging[at + 6] = slab[base + 6];
            staging[at + 7] = slab[base + 7];
            at += 8;
          } else {
            for (let k = 0; k < count; k++) staging[at++] = slab[base + k];
          }
          gx = chunkEnd;
        }
      }
      scaling[z * scaleStride] = this.slopes[gz];
      scaling[z * scaleStride + 1] = this.intercepts[gz];
      if (integer) {
        scaling[z * 4 + 2] = this.signed ? 1 : 0;
        scaling[z * 4 + 3] = 0;
      }
    }
    return at;
  }
}

export function brickSampler(geometry: any, bv: BrickVolume) {
  const [nx, ny, nz] = geometry.dimensions;
  const m = geometry.worldToIndex;
  const bxN = bv.bxN;
  const slabs = bv.slabs;
  const loaded = bv.loaded;
  const slopes = bv.slopes;
  const intercepts = bv.intercepts;
  const sampleIndex = (x: number, y: number, z: number) => {
    if (
      x < -1e-4 ||
      y < -1e-4 ||
      z < -1e-4 ||
      x > nx - 1 + 1e-4 ||
      y > ny - 1 + 1e-4 ||
      z > nz - 1 + 1e-4
    ) {
      return NaN;
    }
    const snap = (v: number) => (Math.abs(v - Math.round(v)) < 1e-4 ? Math.round(v) : v);
    x = Math.max(0, Math.min(nx - 1, snap(x)));
    y = Math.max(0, Math.min(ny - 1, snap(y)));
    z = Math.max(0, Math.min(nz - 1, snap(z)));
    const i = Math.floor(x);
    const j = Math.floor(y);
    const k = Math.floor(z);
    const fx = x - i;
    const fy = y - j;
    const fz = z - k;
    let value = 0;
    for (let dz = 0; dz < 2; dz++) {
      const wz = dz ? fz : 1 - fz;
      if (wz < 1e-10) continue;
      const zi = Math.min(k + dz, nz - 1);
      if (!loaded[zi]) return NaN;
      const slab = slabs[zi >> 4];
      if (!slab) return NaN;
      const lzOff = (zi & 15) << 7;
      const slope = slopes[zi];
      const intercept = intercepts[zi];
      for (let dy = 0; dy < 2; dy++) {
        const yi = Math.min(j + dy, ny - 1);
        const byRow = (yi >> 4) * bxN;
        const yOff = lzOff | ((yi & 15) << 3);
        for (let dx = 0; dx < 2; dx++) {
          const weight = wz * (dy ? fy : 1 - fy) * (dx ? fx : 1 - fx);
          if (weight < 1e-10) continue;
          const xi = Math.min(i + dx, nx - 1);
          const v = slab[((byRow + (xi >> 3)) << 11) | yOff | (xi & 7)];
          value += (v * slope + intercept) * weight;
        }
      }
    }
    return value;
  };
  const index = (p: number[], w: number): [number, number, number] => [
    m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12] * w,
    m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13] * w,
    m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14] * w,
  ];
  const sample: any = (x: number, y: number, z: number) => sampleIndex(...index([x, y, z], 1));
  sample.prepareLine = (origin: number[], direction: number[]) => {
    const a = index(origin, 1);
    const b = index(direction, 0);
    return (mm: number) => sampleIndex(a[0] + b[0] * mm, a[1] + b[1] * mm, a[2] + b[2] * mm);
  };
  return sample;
}

