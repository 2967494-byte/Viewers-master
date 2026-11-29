import type { BrickVolume } from './brickVolume';

export type IndexVector = [number, number, number];
const yieldResolvers: Array<() => void> = [];
const yieldChannel = typeof MessageChannel !== 'undefined' ? new MessageChannel() : null;
if (yieldChannel) {
  yieldChannel.port1.onmessage = () => {
    const next = yieldResolvers.shift();
    if (next) next();
  };
}
export function yieldNow(): Promise<void> {
  if (!yieldChannel) return new Promise(resolve => setTimeout(resolve, 0));
  return new Promise(resolve => {
    yieldResolvers.push(resolve);
    yieldChannel.port2.postMessage(0);
  });
}
export function toIndex(geometry: any, p: number[], point = true): IndexVector {
  const m = geometry.worldToIndex, w = point ? 1 : 0;
  return [m[0]*p[0]+m[4]*p[1]+m[8]*p[2]+m[12]*w,
    m[1]*p[0]+m[5]*p[1]+m[9]*p[2]+m[13]*w,
    m[2]*p[0]+m[6]*p[1]+m[10]*p[2]+m[14]*w];
}
export function indexPlane(geometry: any, p: any) {
  return { origin:toIndex(geometry,p.origin), u:toIndex(geometry,p.u||[0,0,0],false),
    v:toIndex(geometry,p.v,false), normal:toIndex(geometry,p.normalStep||[0,0,0],false) };
}

/** Same physical trilinear interpolation, without per-pixel arrays or closures. */
export function indexSampler(dimensions: number[], frames: any[]) {
  const [nx,ny,nz] = dimensions;
  const inFrame = (f:any, i:number,j:number, fx:number,fy:number) => {
    if(!f)return NaN;
    const p=f.pixels, a=j*nx+i, b=Math.min(j+1,ny-1)*nx+i, next=i+1<nx?1:0;
    let low=p[a];
    if(fx>1e-10)low=low*(1-fx)+p[a+next]*fx;
    if(fy>1e-10){let high=p[b];if(fx>1e-10)high=high*(1-fx)+p[b+next]*fx;low=low*(1-fy)+high*fy;}
    return low*f.slope+f.intercept;
  };
  return (x:number,y:number,z:number) => {
    if(x < -1e-4 || y < -1e-4 || z < -1e-4 || x>nx-1+1e-4 || y>ny-1+1e-4 || z>nz-1+1e-4)return NaN;
    const rx=Math.round(x), ry=Math.round(y), rz=Math.round(z);
    x=Math.max(0,Math.min(nx-1,Math.abs(x-rx)<1e-4?rx:x));
    y=Math.max(0,Math.min(ny-1,Math.abs(y-ry)<1e-4?ry:y));
    z=Math.max(0,Math.min(nz-1,Math.abs(z-rz)<1e-4?rz:z));
    const i=Math.floor(x),j=Math.floor(y),k=Math.floor(z), fx=x-i,fy=y-j,fz=z-k;
    const a=inFrame(frames[k],i,j,fx,fy);
    if(fz<1e-10)return a;
    return a*(1-fz)+inFrame(frames[Math.min(k+1,nz-1)],i,j,fx,fy)*fz;
  };
}

export type FrameTable = {
  dimensions: number[];
  framePixels: any[];
  frameSlopes: Float64Array;
  frameIntercepts: Float64Array;
  uniformRescale: boolean;
  uniformSlope: number;
  uniformIntercept: number;
  allInteger: boolean;
};

export function buildFrameTable(dimensions: number[], frames: any[]): FrameTable {
  const nz = dimensions[2];
  const framePixels = new Array(nz);
  const frameSlopes = new Float64Array(nz);
  const frameIntercepts = new Float64Array(nz);
  let uniformRescale = true, firstFound = false, uniformSlope = 1, uniformIntercept = 0, allInteger = true;
  for (let k = 0; k < nz; k++) {
    const f = frames[k];
    if (f) {
      framePixels[k] = f.pixels;
      frameSlopes[k] = f.slope;
      frameIntercepts[k] = f.intercept;
      if (!firstFound) {
        firstFound = true;
        uniformSlope = f.slope;
        uniformIntercept = f.intercept;
        if (!Number.isFinite(uniformSlope) || !Number.isFinite(uniformIntercept)) uniformRescale = false;
      } else if (f.slope !== uniformSlope || f.intercept !== uniformIntercept) {
        uniformRescale = false;
      }
      if (f.pixels instanceof Float32Array || f.pixels instanceof Float64Array) allInteger = false;
    } else {
      framePixels[k] = null;
      frameSlopes[k] = 1;
      frameIntercepts[k] = 0;
    }
  }
  return { dimensions, framePixels, frameSlopes, frameIntercepts, uniformRescale: firstFound && uniformRescale, uniformSlope, uniformIntercept, allInteger };
}

export async function renderIndexedPlane(geometry:any, frames:any[], p:any, curved=false, isCancelled:()=>boolean=()=>false, table?:FrameTable, brickVolume:BrickVolume|null=null) {
  const width=curved?p.columns.length:p.width, height=p.height, slab=p.slab||1;
  const t = brickVolume ? null : (table || buildFrameTable(geometry.dimensions, frames));
  const framePixels = t?.framePixels as any[];
  const frameSlopes = brickVolume ? brickVolume.slopes : t!.frameSlopes;
  const frameIntercepts = brickVolume ? brickVolume.intercepts : t!.frameIntercepts;
  const uniformRescale = brickVolume ? brickVolume.uniformRescale : t!.uniformRescale;
  const uniformSlope = brickVolume ? brickVolume.uniformSlope : t!.uniformSlope;
  const uniformIntercept = brickVolume ? brickVolume.uniformIntercept : t!.uniformIntercept;
  const allInteger = brickVolume ? true : t!.allInteger;
  const [nx,ny,nz] = geometry.dimensions;
  const maxX = nx - 1, maxY = ny - 1, maxZ = nz - 1;
  const lo = -1e-4, hiX = maxX + 1e-4, hiY = maxY + 1e-4, hiZ = maxZ + 1e-4;
  const pixels=new Float32Array(width*height);
  let deadline=performance.now()+5,activeMs=0,yieldMs=0,segment=performance.now();

  if (!curved && slab === 1) {
    const plane = indexPlane(geometry, p);
    const ox = plane.origin[0], oy = plane.origin[1], oz = plane.origin[2];
    const ux = plane.u[0], uy = plane.u[1], uz = plane.u[2];
    const vx = plane.v[0], vy = plane.v[1], vz = plane.v[2];
    const epsU = 1e-12;
    if (brickVolume) {
      const bandStart = new Int32Array(16), bandEnd = new Int32Array(16);
      for (let ty = 0; ty < height; ty += 16) {
        const tyEnd = Math.min(height, ty + 16), rows = tyEnd - ty;
        let xMin = width, xMax = -1;
        for (let r = 0; r < rows; r++) {
          const y = ty + r, rowOff = y * width;
          const bx = ox + y * vx, by = oy + y * vy, bz = oz + y * vz;
          let tMin = 0, tMax = width - 1;
          if (ux > epsU || ux < -epsU) {
            const a = (lo - bx) / ux, b = (hiX - bx) / ux;
            if (ux > 0) { if (a > tMin) tMin = a; if (b < tMax) tMax = b; }
            else { if (b > tMin) tMin = b; if (a < tMax) tMax = a; }
          } else if ((bx < lo && bx + (width - 1) * ux < lo) || (bx > hiX && bx + (width - 1) * ux > hiX)) {
            tMin = 1; tMax = -1;
          }
          if (uy > epsU || uy < -epsU) {
            const a = (lo - by) / uy, b = (hiY - by) / uy;
            if (uy > 0) { if (a > tMin) tMin = a; if (b < tMax) tMax = b; }
            else { if (b > tMin) tMin = b; if (a < tMax) tMax = a; }
          } else if ((by < lo && by + (width - 1) * uy < lo) || (by > hiY && by + (width - 1) * uy > hiY)) {
            tMin = 1; tMax = -1;
          }
          if (uz > epsU || uz < -epsU) {
            const a = (lo - bz) / uz, b = (hiZ - bz) / uz;
            if (uz > 0) { if (a > tMin) tMin = a; if (b < tMax) tMax = b; }
            else { if (b > tMin) tMin = b; if (a < tMax) tMax = a; }
          } else if ((bz < lo && bz + (width - 1) * uz < lo) || (bz > hiZ && bz + (width - 1) * uz > hiZ)) {
            tMin = 1; tMax = -1;
          }
          if (tMin > tMax + 2) {
            pixels.fill(NaN, rowOff, rowOff + width);
            bandStart[r] = 1; bandEnd[r] = -1;
          } else {
            const xStart = Math.max(0, Math.floor(tMin) - 1);
            const xEnd = Math.min(width - 1, Math.ceil(tMax) + 1);
            if (xStart > xEnd) {
              pixels.fill(NaN, rowOff, rowOff + width);
              bandStart[r] = 1; bandEnd[r] = -1;
            } else {
              if (xStart > 0) pixels.fill(NaN, rowOff, rowOff + xStart);
              if (xEnd < width - 1) pixels.fill(NaN, rowOff + xEnd + 1, rowOff + width);
              bandStart[r] = xStart; bandEnd[r] = xEnd;
              if (xStart < xMin) xMin = xStart;
              if (xEnd > xMax) xMax = xEnd;
            }
          }
        }
        if (xMin <= xMax) {
          fillIndexedBrickBand(brickVolume, nx, ny, nz, maxX, maxY, maxZ, lo, hiX, hiY, hiZ, width, ty, tyEnd, xMin, xMax, ox, oy, oz, ux, uy, uz, vx, vy, vz, bandStart, bandEnd, pixels);
        }
        if (performance.now() > deadline) {
          const now = performance.now(); activeMs += now - segment;
          await yieldNow();
          if (isCancelled()) throw new DOMException('Cancelled', 'AbortError');
          segment = performance.now(); yieldMs += segment - now; deadline = segment + 5;
        }
      }
      activeMs += performance.now() - segment;
      return { width, height, pixels, cpuPath: 'trilinear', cpuTiming: { activeMs, yieldMs } };
    }
    for (let y = 0; y < height; y++) {
      const rowOff = y * width;
      const bx = ox + y * vx, by = oy + y * vy, bz = oz + y * vz;
      let tMin = 0, tMax = width - 1;
      if (ux > epsU || ux < -epsU) {
        const a = (lo - bx) / ux, b = (hiX - bx) / ux;
        if (ux > 0) { if (a > tMin) tMin = a; if (b < tMax) tMax = b; }
        else { if (b > tMin) tMin = b; if (a < tMax) tMax = a; }
      } else if ((bx < lo && bx + (width - 1) * ux < lo) || (bx > hiX && bx + (width - 1) * ux > hiX)) {
        tMin = 1; tMax = -1;
      }
      if (uy > epsU || uy < -epsU) {
        const a = (lo - by) / uy, b = (hiY - by) / uy;
        if (uy > 0) { if (a > tMin) tMin = a; if (b < tMax) tMax = b; }
        else { if (b > tMin) tMin = b; if (a < tMax) tMax = a; }
      } else if ((by < lo && by + (width - 1) * uy < lo) || (by > hiY && by + (width - 1) * uy > hiY)) {
        tMin = 1; tMax = -1;
      }
      if (uz > epsU || uz < -epsU) {
        const a = (lo - bz) / uz, b = (hiZ - bz) / uz;
        if (uz > 0) { if (a > tMin) tMin = a; if (b < tMax) tMax = b; }
        else { if (b > tMin) tMin = b; if (a < tMax) tMax = a; }
      } else if ((bz < lo && bz + (width - 1) * uz < lo) || (bz > hiZ && bz + (width - 1) * uz > hiZ)) {
        tMin = 1; tMax = -1;
      }
      if (tMin > tMax + 2) {
        pixels.fill(NaN, rowOff, rowOff + width);
      } else {
        const xStart = Math.max(0, Math.floor(tMin) - 1);
        const xEnd = Math.min(width - 1, Math.ceil(tMax) + 1);
        if (xStart > xEnd) {
          pixels.fill(NaN, rowOff, rowOff + width);
        } else {
          if (xStart > 0) pixels.fill(NaN, rowOff, rowOff + xStart);
          if (xEnd < width - 1) pixels.fill(NaN, rowOff + xEnd + 1, rowOff + width);
          let ix = bx + xStart * ux, iy = by + xStart * uy, iz = bz + xStart * uz;
          for (let x = xStart; x <= xEnd; x++, ix += ux, iy += uy, iz += uz) {
            if (ix < lo || iy < lo || iz < lo || ix > hiX || iy > hiY || iz > hiZ) { pixels[rowOff + x] = NaN; continue; }
            let sx = ix;
            if (sx <= 0) sx = 0; else if (sx >= maxX) sx = maxX; else { const rx = (sx + 0.5) | 0, d = sx - rx; if (d > -1e-4 && d < 1e-4) sx = rx; }
            let sy = iy;
            if (sy <= 0) sy = 0; else if (sy >= maxY) sy = maxY; else { const ry = (sy + 0.5) | 0, d = sy - ry; if (d > -1e-4 && d < 1e-4) sy = ry; }
            let sz = iz;
            if (sz <= 0) sz = 0; else if (sz >= maxZ) sz = maxZ; else { const rz = (sz + 0.5) | 0, d = sz - rz; if (d > -1e-4 && d < 1e-4) sz = rz; }
            const i = sx | 0, j = sy | 0, k = sz | 0;
            const p0 = framePixels[k];
            if (!p0) { pixels[rowOff + x] = NaN; continue; }
            const fx = sx - i, fy = sy - j, fz = sz - k;
            const aIdx = j * nx + i, bIdx = (j + 1 < ny ? j + 1 : maxY) * nx + i, nextX = i + 1 < nx ? 1 : 0;
            const hasFx = fx > 1e-10, hasFy = fy > 1e-10;
            let lo0 = p0[aIdx];
            if (hasFx) lo0 = lo0 * (1 - fx) + p0[aIdx + nextX] * fx;
            if (hasFy) {
              let hi0 = p0[bIdx];
              if (hasFx) hi0 = hi0 * (1 - fx) + p0[bIdx + nextX] * fx;
              lo0 = lo0 * (1 - fy) + hi0 * fy;
            }
            if (fz < 1e-10) {
              const val = lo0 * frameSlopes[k] + frameIntercepts[k];
              pixels[rowOff + x] = allInteger ? val : (Number.isFinite(val) ? val : NaN);
            } else {
              const k1 = k + 1 < nz ? k + 1 : maxZ, p1 = framePixels[k1];
              if (!p1) { pixels[rowOff + x] = NaN; continue; }
              let lo1 = p1[aIdx];
              if (hasFx) lo1 = lo1 * (1 - fx) + p1[aIdx + nextX] * fx;
              if (hasFy) {
                let hi1 = p1[bIdx];
                if (hasFx) hi1 = hi1 * (1 - fx) + p1[bIdx + nextX] * fx;
                lo1 = lo1 * (1 - fy) + hi1 * fy;
              }
              const val = uniformRescale
                ? (lo0 * (1 - fz) + lo1 * fz) * uniformSlope + uniformIntercept
                : (lo0 * frameSlopes[k] + frameIntercepts[k]) * (1 - fz) + (lo1 * frameSlopes[k1] + frameIntercepts[k1]) * fz;
              pixels[rowOff + x] = allInteger ? val : (Number.isFinite(val) ? val : NaN);
            }
          }
        }
      }
      if (performance.now() > deadline) {
        const now = performance.now(); activeMs += now - segment;
        await yieldNow();
        if (isCancelled()) throw new DOMException('Cancelled', 'AbortError');
        segment = performance.now(); yieldMs += segment - now; deadline = segment + 5;
      }
    }
    activeMs += performance.now() - segment;
    return { width, height, pixels, cpuPath: 'trilinear', cpuTiming: { activeMs, yieldMs } };
  }

  const bvSlabs = brickVolume?.slabs, bvLoaded = brickVolume?.loaded, bvBxN = brickVolume?.bxN || 0;
  const sampleAt = (x: number, y: number, z: number) => {
    if (x < lo || y < lo || z < lo || x > hiX || y > hiY || z > hiZ) return NaN;
    let sx = x;
    if (sx <= 0) sx = 0; else if (sx >= maxX) sx = maxX; else { const rx = (sx + 0.5) | 0, d = sx - rx; if (d > -1e-4 && d < 1e-4) sx = rx; }
    let sy = y;
    if (sy <= 0) sy = 0; else if (sy >= maxY) sy = maxY; else { const ry = (sy + 0.5) | 0, d = sy - ry; if (d > -1e-4 && d < 1e-4) sy = ry; }
    let sz = z;
    if (sz <= 0) sz = 0; else if (sz >= maxZ) sz = maxZ; else { const rz = (sz + 0.5) | 0, d = sz - rz; if (d > -1e-4 && d < 1e-4) sz = rz; }
    const i = sx | 0, j = sy | 0, k = sz | 0;
    const fx = sx - i, fy = sy - j, fz = sz - k;
    const hasFx = fx > 1e-10, hasFy = fy > 1e-10;
    if (brickVolume) {
      if (!bvLoaded![k]) return NaN;
      const hasFz = fz >= 1e-10;
      const k1 = hasFz ? (k + 1 < nz ? k + 1 : maxZ) : k;
      if (hasFz && !bvLoaded![k1]) return NaN;
      const lx = i & 7, ly = j & 15, lz = k & 15;
      const slab0 = bvSlabs![k >> 4]!;
      if (lx < 7 && ly < 15 && lz < 15 && i < maxX && j < maxY && k < maxZ) {
        const p0 = (((j >> 4) * bvBxN + (i >> 3)) << 11) | (lz << 7) | (ly << 3) | lx;
        let lo0 = slab0[p0];
        if (hasFx) lo0 = lo0 * (1 - fx) + slab0[p0 + 1] * fx;
        if (hasFy) {
          let hi0 = slab0[p0 + 8];
          if (hasFx) hi0 = hi0 * (1 - fx) + slab0[p0 + 9] * fx;
          lo0 = lo0 * (1 - fy) + hi0 * fy;
        }
        if (!hasFz) return lo0 * frameSlopes[k] + frameIntercepts[k];
        let lo1 = slab0[p0 + 128];
        if (hasFx) lo1 = lo1 * (1 - fx) + slab0[p0 + 129] * fx;
        if (hasFy) {
          let hi1 = slab0[p0 + 136];
          if (hasFx) hi1 = hi1 * (1 - fx) + slab0[p0 + 137] * fx;
          lo1 = lo1 * (1 - fy) + hi1 * fy;
        }
        return uniformRescale
          ? (lo0 * (1 - fz) + lo1 * fz) * uniformSlope + uniformIntercept
          : (lo0 * frameSlopes[k] + frameIntercepts[k]) * (1 - fz) + (lo1 * frameSlopes[k1] + frameIntercepts[k1]) * fz;
      }
      const i1 = i + 1 < nx ? i + 1 : maxX, j1 = j + 1 < ny ? j + 1 : maxY;
      const bx0 = i >> 3, bx1 = i1 >> 3, lx1 = i1 & 7;
      const by0 = (j >> 4) * bvBxN, by1 = (j1 >> 4) * bvBxN, ly0 = ly << 3, ly1 = (j1 & 15) << 3;
      const r00 = ((by0 + bx0) << 11) | ly0 | lx;
      const r10 = hasFx ? (((by0 + bx1) << 11) | ly0 | lx1) : 0;
      const r01 = hasFy ? (((by1 + bx0) << 11) | ly1 | lx) : 0;
      const r11 = (hasFx && hasFy) ? (((by1 + bx1) << 11) | ly1 | lx1) : 0;
      const lz0 = lz << 7;
      let lo0 = slab0[r00 | lz0];
      if (hasFx) lo0 = lo0 * (1 - fx) + slab0[r10 | lz0] * fx;
      if (hasFy) {
        let hi0 = slab0[r01 | lz0];
        if (hasFx) hi0 = hi0 * (1 - fx) + slab0[r11 | lz0] * fx;
        lo0 = lo0 * (1 - fy) + hi0 * fy;
      }
      if (!hasFz) return lo0 * frameSlopes[k] + frameIntercepts[k];
      const slab1 = bvSlabs![k1 >> 4]!, lz1 = (k1 & 15) << 7;
      let lo1 = slab1[r00 | lz1];
      if (hasFx) lo1 = lo1 * (1 - fx) + slab1[r10 | lz1] * fx;
      if (hasFy) {
        let hi1 = slab1[r01 | lz1];
        if (hasFx) hi1 = hi1 * (1 - fx) + slab1[r11 | lz1] * fx;
        lo1 = lo1 * (1 - fy) + hi1 * fy;
      }
      return uniformRescale
        ? (lo0 * (1 - fz) + lo1 * fz) * uniformSlope + uniformIntercept
        : (lo0 * frameSlopes[k] + frameIntercepts[k]) * (1 - fz) + (lo1 * frameSlopes[k1] + frameIntercepts[k1]) * fz;
    }
    const p0 = framePixels[k];
    if (!p0) return NaN;
    const aIdx = j * nx + i, bIdx = (j + 1 < ny ? j + 1 : maxY) * nx + i, nextX = i + 1 < nx ? 1 : 0;
    let lo0 = p0[aIdx];
    if (hasFx) lo0 = lo0 * (1 - fx) + p0[aIdx + nextX] * fx;
    if (hasFy) {
      let hi0 = p0[bIdx];
      if (hasFx) hi0 = hi0 * (1 - fx) + p0[bIdx + nextX] * fx;
      lo0 = lo0 * (1 - fy) + hi0 * fy;
    }
    if (fz < 1e-10) return lo0 * frameSlopes[k] + frameIntercepts[k];
    const k1 = k + 1 < nz ? k + 1 : maxZ, p1 = framePixels[k1];
    if (!p1) return NaN;
    let lo1 = p1[aIdx];
    if (hasFx) lo1 = lo1 * (1 - fx) + p1[aIdx + nextX] * fx;
    if (hasFy) {
      let hi1 = p1[bIdx];
      if (hasFx) hi1 = hi1 * (1 - fx) + p1[bIdx + nextX] * fx;
      lo1 = lo1 * (1 - fy) + hi1 * fy;
    }
    return uniformRescale
      ? (lo0 * (1 - fz) + lo1 * fz) * uniformSlope + uniformIntercept
      : (lo0 * frameSlopes[k] + frameIntercepts[k]) * (1 - fz) + (lo1 * frameSlopes[k1] + frameIntercepts[k1]) * fz;
  };
  const plane=curved?null:indexPlane(geometry,p);
  const columns=curved?p.columns.map(c=>indexPlane(geometry,c)):null;
  const half=(slab-1)/2, isMax=p.projection==='max', isMin=p.projection==='min';
  for(let y=0;y<height;y++){
    const rowOff=y*width;
    for(let x=0;x<width;x++){
      const a=curved?columns[x]:plane, at=curved?0:x;
      const ix=a.origin[0]+at*a.u[0]+y*a.v[0],iy=a.origin[1]+at*a.u[1]+y*a.v[1],iz=a.origin[2]+at*a.u[2]+y*a.v[2];
      if(slab===1){const value=sampleAt(ix,iy,iz);pixels[rowOff+x]=allInteger||Number.isFinite(value)?value:NaN;continue;}
      let count=0,sum=0,max=-Infinity,min=Infinity;
      const nxStep=a.normal[0],nyStep=a.normal[1],nzStep=a.normal[2];
      for(let s=0;s<slab;s++){
        const d=s-half, value=sampleAt(ix+d*nxStep,iy+d*nyStep,iz+d*nzStep);
        if(Number.isFinite(value)){count++;sum+=value;if(value>max)max=value;if(value<min)min=value;}
      }
      pixels[rowOff+x]=count?(isMax?max:isMin?min:sum/count):NaN;
    }
    if(performance.now()>deadline){
      const now=performance.now();activeMs+=now-segment;
      await yieldNow();
      if(isCancelled())throw new DOMException('Cancelled','AbortError');
      segment=performance.now();yieldMs+=segment-now;deadline=segment+5;
    }
  }
  activeMs+=performance.now()-segment;
  return {width,height,pixels,cpuPath:curved?'curved-trilinear':'trilinear',cpuTiming:{activeMs,yieldMs}};
}

function fillIndexedBrickBand(
  bv: BrickVolume, nx: number, ny: number, nz: number, maxX: number, maxY: number, maxZ: number,
  lo: number, hiX: number, hiY: number, hiZ: number, width: number,
  ty: number, tyEnd: number, xMin: number, xMax: number,
  ox: number, oy: number, oz: number, ux: number, uy: number, uz: number, vx: number, vy: number, vz: number,
  bandStart: Int32Array, bandEnd: Int32Array, pixels: Float32Array
) {
  const slabs = bv.slabs, loaded = bv.loaded, slopes = bv.slopes, intercepts = bv.intercepts;
  const bxN = bv.bxN, uniformRescale = bv.uniformRescale, uniformSlope = bv.uniformSlope, uniformIntercept = bv.uniformIntercept;
  const allLoaded = bv.loadedCount === nz && bv.allFiniteRescale;
  const dy = tyEnd - 1 - ty;
  for (let tx = xMin; tx <= xMax; tx += 16) {
    const txEnd = Math.min(xMax, tx + 15);
    if (allLoaded) {
      const dx = txEnd - tx;
      const c0x = ox + ty * vx + tx * ux, c0y = oy + ty * vy + tx * uy, c0z = oz + ty * vz + tx * uz;
      const mnX = c0x + (ux < 0 ? dx * ux : 0) + (vx < 0 ? dy * vx : 0);
      const mxX = c0x + (ux > 0 ? dx * ux : 0) + (vx > 0 ? dy * vx : 0);
      const mnY = c0y + (uy < 0 ? dx * uy : 0) + (vy < 0 ? dy * vy : 0);
      const mxY = c0y + (uy > 0 ? dx * uy : 0) + (vy > 0 ? dy * vy : 0);
      const mnZ = c0z + (uz < 0 ? dx * uz : 0) + (vz < 0 ? dy * vz : 0);
      const mxZ = c0z + (uz > 0 ? dx * uz : 0) + (vz > 0 ? dy * vz : 0);
      if (mnX >= 2e-4 && mxX <= maxX - 2e-4 && mnY >= 2e-4 && mxY <= maxY - 2e-4 && mnZ >= 2e-4 && mxZ <= maxZ - 2e-4) {
        if (uniformRescale) {
          fillInteriorBrickTileUniform(slabs, bxN, uniformSlope, uniformIntercept, width, ty, tyEnd, tx, txEnd, ox, oy, oz, ux, uy, uz, vx, vy, vz, pixels);
        } else {
          fillInteriorBrickTilePerSlice(slabs, slopes, intercepts, bxN, width, ty, tyEnd, tx, txEnd, ox, oy, oz, ux, uy, uz, vx, vy, vz, pixels);
        }
        continue;
      }
    }
    for (let y = ty; y < tyEnd; y++) {
      const r = y - ty;
      const xStart = Math.max(tx, bandStart[r]);
      const xEnd = Math.min(txEnd, bandEnd[r]);
      if (xStart > xEnd) continue;
      const rowOff = y * width;
      let ix = ox + y * vx + xStart * ux;
      let iy = oy + y * vy + xStart * uy;
      let iz = oz + y * vz + xStart * uz;
      for (let x = xStart; x <= xEnd; x++, ix += ux, iy += uy, iz += uz) {
        if (ix < lo || iy < lo || iz < lo || ix > hiX || iy > hiY || iz > hiZ) { pixels[rowOff + x] = NaN; continue; }
        let sx = ix;
        if (sx <= 0) sx = 0; else if (sx >= maxX) sx = maxX; else { const rx = (sx + 0.5) | 0, d = sx - rx; if (d > -1e-4 && d < 1e-4) sx = rx; }
        let sy = iy;
        if (sy <= 0) sy = 0; else if (sy >= maxY) sy = maxY; else { const ry = (sy + 0.5) | 0, d = sy - ry; if (d > -1e-4 && d < 1e-4) sy = ry; }
        let sz = iz;
        if (sz <= 0) sz = 0; else if (sz >= maxZ) sz = maxZ; else { const rz = (sz + 0.5) | 0, d = sz - rz; if (d > -1e-4 && d < 1e-4) sz = rz; }
        const i = sx | 0, j = sy | 0, k = sz | 0;
        if (!loaded[k]) { pixels[rowOff + x] = NaN; continue; }
        const fx = sx - i, fy = sy - j, fz = sz - k;
        const hasFx = fx > 1e-10, hasFy = fy > 1e-10, hasFz = fz >= 1e-10;
        const k1 = hasFz ? (k + 1 < nz ? k + 1 : maxZ) : k;
        if (hasFz && !loaded[k1]) { pixels[rowOff + x] = NaN; continue; }
        const lx = i & 7, ly = j & 15, lz = k & 15;
        const slab0 = slabs[k >> 4]!;
        if (lx < 7 && ly < 15 && lz < 15 && i < maxX && j < maxY && k < maxZ) {
          const p0 = (((j >> 4) * bxN + (i >> 3)) << 11) | (lz << 7) | (ly << 3) | lx;
          let lo0 = slab0[p0];
          if (hasFx) lo0 = lo0 * (1 - fx) + slab0[p0 + 1] * fx;
          if (hasFy) {
            let hi0 = slab0[p0 + 8];
            if (hasFx) hi0 = hi0 * (1 - fx) + slab0[p0 + 9] * fx;
            lo0 = lo0 * (1 - fy) + hi0 * fy;
          }
          if (!hasFz) {
            const val = lo0 * slopes[k] + intercepts[k];
            pixels[rowOff + x] = Number.isFinite(val) ? val : NaN;
          } else {
            let lo1 = slab0[p0 + 128];
            if (hasFx) lo1 = lo1 * (1 - fx) + slab0[p0 + 129] * fx;
            if (hasFy) {
              let hi1 = slab0[p0 + 136];
              if (hasFx) hi1 = hi1 * (1 - fx) + slab0[p0 + 137] * fx;
              lo1 = lo1 * (1 - fy) + hi1 * fy;
            }
            const val = uniformRescale
              ? (lo0 * (1 - fz) + lo1 * fz) * uniformSlope + uniformIntercept
              : (lo0 * slopes[k] + intercepts[k]) * (1 - fz) + (lo1 * slopes[k1] + intercepts[k1]) * fz;
            pixels[rowOff + x] = Number.isFinite(val) ? val : NaN;
          }
        } else {
          const i1 = i + 1 < nx ? i + 1 : maxX, j1 = j + 1 < ny ? j + 1 : maxY;
          const bx0 = i >> 3, bx1 = i1 >> 3, lx1 = i1 & 7;
          const by0 = (j >> 4) * bxN, by1 = (j1 >> 4) * bxN, ly0 = ly << 3, ly1 = (j1 & 15) << 3;
          const r00 = ((by0 + bx0) << 11) | ly0 | lx;
          const r10 = hasFx ? (((by0 + bx1) << 11) | ly0 | lx1) : 0;
          const r01 = hasFy ? (((by1 + bx0) << 11) | ly1 | lx) : 0;
          const r11 = (hasFx && hasFy) ? (((by1 + bx1) << 11) | ly1 | lx1) : 0;
          const lz0 = lz << 7;
          let lo0 = slab0[r00 | lz0];
          if (hasFx) lo0 = lo0 * (1 - fx) + slab0[r10 | lz0] * fx;
          if (hasFy) {
            let hi0 = slab0[r01 | lz0];
            if (hasFx) hi0 = hi0 * (1 - fx) + slab0[r11 | lz0] * fx;
            lo0 = lo0 * (1 - fy) + hi0 * fy;
          }
          if (!hasFz) {
            const val = lo0 * slopes[k] + intercepts[k];
            pixels[rowOff + x] = Number.isFinite(val) ? val : NaN;
          } else {
            const slab1 = slabs[k1 >> 4]!, lz1 = (k1 & 15) << 7;
            let lo1 = slab1[r00 | lz1];
            if (hasFx) lo1 = lo1 * (1 - fx) + slab1[r10 | lz1] * fx;
            if (hasFy) {
              let hi1 = slab1[r01 | lz1];
              if (hasFx) hi1 = hi1 * (1 - fx) + slab1[r11 | lz1] * fx;
              lo1 = lo1 * (1 - fy) + hi1 * fy;
            }
            const val = uniformRescale
              ? (lo0 * (1 - fz) + lo1 * fz) * uniformSlope + uniformIntercept
              : (lo0 * slopes[k] + intercepts[k]) * (1 - fz) + (lo1 * slopes[k1] + intercepts[k1]) * fz;
            pixels[rowOff + x] = Number.isFinite(val) ? val : NaN;
          }
        }
      }
    }
  }
}

function fillInteriorBrickTileUniform(
  slabs: Array<Int16Array | Uint16Array | null>, bxN: number, uS: number, uB: number, width: number,
  ty: number, tyEnd: number, tx: number, txEnd: number,
  ox: number, oy: number, oz: number, ux: number, uy: number, uz: number, vx: number, vy: number, vz: number,
  pixels: Float32Array
) {
  for (let y = ty; y < tyEnd; y++) {
    const rowOff = y * width;
    let ix = ox + y * vx + tx * ux;
    let iy = oy + y * vy + tx * uy;
    let iz = oz + y * vz + tx * uz;
    for (let x = tx; x <= txEnd; x++, ix += ux, iy += uy, iz += uz) {
      let sx = ix, sy = iy, sz = iz;
      const rx = (sx + 0.5) | 0; if (Math.abs(sx - rx) < 1e-4) sx = rx;
      const ry = (sy + 0.5) | 0; if (Math.abs(sy - ry) < 1e-4) sy = ry;
      const rz = (sz + 0.5) | 0; if (Math.abs(sz - rz) < 1e-4) sz = rz;
      const i = sx | 0, j = sy | 0, k = sz | 0;
      const fx = sx - i, fy = sy - j, fz = sz - k;
      const lx = i & 7, ly = j & 15, lz = k & 15;
      const slab0 = slabs[k >> 4]!;
      if (lx < 7 && ly < 15 && lz < 15) {
        const p = (((j >> 4) * bxN + (i >> 3)) << 11) | (lz << 7) | (ly << 3) | lx;
        const l0 = slab0[p] + (slab0[p + 1] - slab0[p]) * fx;
        const h0 = slab0[p + 8] + (slab0[p + 9] - slab0[p + 8]) * fx;
        const z0 = l0 + (h0 - l0) * fy;
        const l1 = slab0[p + 128] + (slab0[p + 129] - slab0[p + 128]) * fx;
        const h1 = slab0[p + 136] + (slab0[p + 137] - slab0[p + 136]) * fx;
        const z1 = l1 + (h1 - l1) * fy;
        pixels[rowOff + x] = (z0 + (z1 - z0) * fz) * uS + uB;
      } else {
        const i1 = i + 1, j1 = j + 1, k1 = k + 1;
        const bx0 = i >> 3, bx1 = i1 >> 3, lx1 = i1 & 7;
        const by0 = (j >> 4) * bxN, by1 = (j1 >> 4) * bxN, ly0 = ly << 3, ly1 = (j1 & 15) << 3;
        const r00 = ((by0 + bx0) << 11) | ly0 | lx;
        const r10 = ((by0 + bx1) << 11) | ly0 | lx1;
        const r01 = ((by1 + bx0) << 11) | ly1 | lx;
        const r11 = ((by1 + bx1) << 11) | ly1 | lx1;
        const lz0 = lz << 7;
        const l0 = slab0[r00 | lz0] + (slab0[r10 | lz0] - slab0[r00 | lz0]) * fx;
        const h0 = slab0[r01 | lz0] + (slab0[r11 | lz0] - slab0[r01 | lz0]) * fx;
        const z0 = l0 + (h0 - l0) * fy;
        const slab1 = slabs[k1 >> 4]!, lz1 = (k1 & 15) << 7;
        const l1 = slab1[r00 | lz1] + (slab1[r10 | lz1] - slab1[r00 | lz1]) * fx;
        const h1 = slab1[r01 | lz1] + (slab1[r11 | lz1] - slab1[r01 | lz1]) * fx;
        const z1 = l1 + (h1 - l1) * fy;
        pixels[rowOff + x] = (z0 + (z1 - z0) * fz) * uS + uB;
      }
    }
  }
}

function fillInteriorBrickTilePerSlice(
  slabs: Array<Int16Array | Uint16Array | null>, slopes: Float64Array, intercepts: Float64Array, bxN: number, width: number,
  ty: number, tyEnd: number, tx: number, txEnd: number,
  ox: number, oy: number, oz: number, ux: number, uy: number, uz: number, vx: number, vy: number, vz: number,
  pixels: Float32Array
) {
  for (let y = ty; y < tyEnd; y++) {
    const rowOff = y * width;
    let ix = ox + y * vx + tx * ux;
    let iy = oy + y * vy + tx * uy;
    let iz = oz + y * vz + tx * uz;
    for (let x = tx; x <= txEnd; x++, ix += ux, iy += uy, iz += uz) {
      let sx = ix, sy = iy, sz = iz;
      const rx = (sx + 0.5) | 0; if (Math.abs(sx - rx) < 1e-4) sx = rx;
      const ry = (sy + 0.5) | 0; if (Math.abs(sy - ry) < 1e-4) sy = ry;
      const rz = (sz + 0.5) | 0; if (Math.abs(sz - rz) < 1e-4) sz = rz;
      const i = sx | 0, j = sy | 0, k = sz | 0;
      const fx = sx - i, fy = sy - j, fz = sz - k;
      const lx = i & 7, ly = j & 15, lz = k & 15;
      const slab0 = slabs[k >> 4]!;
      const k1 = k + 1;
      if (lx < 7 && ly < 15 && lz < 15) {
        const p = (((j >> 4) * bxN + (i >> 3)) << 11) | (lz << 7) | (ly << 3) | lx;
        const l0 = slab0[p] + (slab0[p + 1] - slab0[p]) * fx;
        const h0 = slab0[p + 8] + (slab0[p + 9] - slab0[p + 8]) * fx;
        const z0 = l0 + (h0 - l0) * fy;
        const l1 = slab0[p + 128] + (slab0[p + 129] - slab0[p + 128]) * fx;
        const h1 = slab0[p + 136] + (slab0[p + 137] - slab0[p + 136]) * fx;
        const z1 = l1 + (h1 - l1) * fy;
        pixels[rowOff + x] = (z0 * slopes[k] + intercepts[k]) * (1 - fz) + (z1 * slopes[k1] + intercepts[k1]) * fz;
      } else {
        const i1 = i + 1, j1 = j + 1;
        const bx0 = i >> 3, bx1 = i1 >> 3, lx1 = i1 & 7;
        const by0 = (j >> 4) * bxN, by1 = (j1 >> 4) * bxN, ly0 = ly << 3, ly1 = (j1 & 15) << 3;
        const r00 = ((by0 + bx0) << 11) | ly0 | lx;
        const r10 = ((by0 + bx1) << 11) | ly0 | lx1;
        const r01 = ((by1 + bx0) << 11) | ly1 | lx;
        const r11 = ((by1 + bx1) << 11) | ly1 | lx1;
        const lz0 = lz << 7;
        const l0 = slab0[r00 | lz0] + (slab0[r10 | lz0] - slab0[r00 | lz0]) * fx;
        const h0 = slab0[r01 | lz0] + (slab0[r11 | lz0] - slab0[r01 | lz0]) * fx;
        const z0 = l0 + (h0 - l0) * fy;
        const slab1 = slabs[k1 >> 4]!, lz1 = (k1 & 15) << 7;
        const l1 = slab1[r00 | lz1] + (slab1[r10 | lz1] - slab1[r00 | lz1]) * fx;
        const h1 = slab1[r01 | lz1] + (slab1[r11 | lz1] - slab1[r01 | lz1]) * fx;
        const z1 = l1 + (h1 - l1) * fy;
        pixels[rowOff + x] = (z0 * slopes[k] + intercepts[k]) * (1 - fz) + (z1 * slopes[k1] + intercepts[k1]) * fz;
      }
    }
  }
}
