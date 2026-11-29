import {
  cross,
  curveFrame,
  movePointInArchPlane,
  normalize,
  subtract,
  type Curve,
  type Point3,
} from '@ohif/extension-cornerstone/panorama';

export type ArchHandles = {
  apex: Point3;
  leftEnd: Point3;
  rightEnd: Point3;
  leftWidth: Point3;
  rightWidth: Point3;
  rightDir: Point3;
  backDir: Point3;
  halfW: number;
  depth: number;
};

function dot(a: Point3, b: Point3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function addScaled(a: Point3, b: Point3, s: number): Point3 {
  return [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
}

function projectOrthogonal(v: Point3, axis: Point3): Point3 {
  const d = dot(v, axis);
  return [v[0] - axis[0] * d, v[1] - axis[1] * d, v[2] - axis[2] * d];
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function safeNormalize(v: Point3, fallback: Point3): Point3 {
  const len = Math.hypot(v[0], v[1], v[2]);
  if (!Number.isFinite(len) || len < 1e-6) return fallback;
  return [v[0] / len, v[1] / len, v[2] / len];
}

export function computeArchHandles(
  points: Point3[],
  curve: Curve | null,
  up: Point3
): ArchHandles | null {
  if (!points || points.length < 3) return null;
  const u = normalize(up);
  const leftEnd = points[0];
  const rightEnd = points[points.length - 1];
  const midIdx = Math.floor(points.length / 2);
  const fallbackApex: Point3 =
    points.length % 2 === 0
      ? [
          (points[midIdx - 1][0] + points[midIdx][0]) / 2,
          (points[midIdx - 1][1] + points[midIdx][1]) / 2,
          (points[midIdx - 1][2] + points[midIdx][2]) / 2,
        ]
      : points[midIdx];
  const apex = curve ? curveFrame(curve, curve.length / 2, u).point : fallbackApex;
  const leftWidth = curve
    ? curveFrame(curve, curve.length * 0.25, u).point
    : points[Math.floor(points.length * 0.25)];
  const rightWidth = curve
    ? curveFrame(curve, curve.length * 0.75, u).point
    : points[Math.floor(points.length * 0.75)];

  const endsSpan = projectOrthogonal(subtract(rightEnd, leftEnd), u);
  const rightDir = safeNormalize(endsSpan, [1, 0, 0]);

  const midEnds: Point3 = [
    (leftEnd[0] + rightEnd[0]) / 2,
    (leftEnd[1] + rightEnd[1]) / 2,
    (leftEnd[2] + rightEnd[2]) / 2,
  ];
  const backRaw = projectOrthogonal(projectOrthogonal(subtract(midEnds, apex), u), rightDir);
  const orthoFallback = safeNormalize(cross(u, rightDir), [0, 1, 0]);
  const backDir = safeNormalize(backRaw, orthoFallback);

  let halfW = 12;
  let depth = 12;
  for (const p of points) {
    const rel = subtract(p, apex);
    halfW = Math.max(halfW, Math.abs(dot(rel, rightDir)));
    depth = Math.max(depth, dot(rel, backDir));
  }

  return {
    apex,
    leftEnd,
    rightEnd,
    leftWidth,
    rightWidth,
    rightDir,
    backDir,
    halfW,
    depth,
  };
}

export function translateArch(
  originPoints: Point3[],
  startWorld: Point3,
  currentWorld: Point3,
  up: Point3
): Point3[] {
  return originPoints.map(pt => movePointInArchPlane(pt, startWorld, currentWorld, up));
}

function scaleArchAroundApex(
  originPoints: Point3[],
  handles: ArchHandles,
  up: Point3,
  scaleX: number,
  scaleY: number
): Point3[] {
  const { apex, rightDir, backDir } = handles;
  const uAxis = normalize(up);
  return originPoints.map(p => {
    const rel = subtract(p, apex);
    const u = dot(rel, rightDir);
    const v = dot(rel, backDir);
    const w = dot(rel, uAxis);
    return [
      apex[0] + rightDir[0] * (u * scaleX) + backDir[0] * (v * scaleY) + uAxis[0] * w,
      apex[1] + rightDir[1] * (u * scaleX) + backDir[1] * (v * scaleY) + uAxis[1] * w,
      apex[2] + rightDir[2] * (u * scaleX) + backDir[2] * (v * scaleY) + uAxis[2] * w,
    ];
  });
}

export function scaleArchWidth(
  originPoints: Point3[],
  handles: ArchHandles,
  side: -1 | 1,
  startWorld: Point3,
  currentWorld: Point3,
  up: Point3
): Point3[] {
  const delta = subtract(currentWorld, startWorld);
  const dWidth = dot(delta, handles.rightDir) * side;
  const scaleX = clamp((handles.halfW + dWidth) / handles.halfW, 0.45, 2.2);
  return scaleArchAroundApex(originPoints, handles, up, scaleX, 1);
}

export function scaleArchWidthAndDepth(
  originPoints: Point3[],
  handles: ArchHandles,
  side: -1 | 1,
  startWorld: Point3,
  currentWorld: Point3,
  up: Point3
): Point3[] {
  const delta = subtract(currentWorld, startWorld);
  const dWidth = dot(delta, handles.rightDir) * side;
  const dDepth = dot(delta, handles.backDir);
  const scaleX = clamp((handles.halfW + dWidth) / handles.halfW, 0.45, 2.2);
  const scaleY = clamp((handles.depth + dDepth) / handles.depth, 0.45, 2.2);
  return scaleArchAroundApex(originPoints, handles, up, scaleX, scaleY);
}

export function computeThicknessEnvelope(
  curve: Curve | null,
  up: Point3,
  thicknessMm: number,
  sampleCount = 48
): { outer: Point3[]; inner: Point3[] } {
  if (!curve || curve.length <= 0 || thicknessMm <= 0) {
    return { outer: [], inner: [] };
  }
  const count = Math.max(8, sampleCount);
  const half = thicknessMm / 2;
  const outer: Point3[] = [];
  const inner: Point3[] = [];
  for (let i = 0; i < count; i++) {
    const mm = (i / (count - 1)) * curve.length;
    const { point, normal } = curveFrame(curve, mm, up);
    outer.push(addScaled(point, normal, half));
    inner.push(addScaled(point, normal, -half));
  }
  return { outer, inner };
}

/**
 * Fit a clean, symmetric horseshoe arch (half-ellipse in the axial plane)
 * to raw detected/drawn points so cortical bumps never produce wavy side wings.
 * Defaults to 10 points so the anterior apex uses a symmetric 2-point pair
 * rather than a single sharp central vertex.
 */
export function fitSmoothHorseshoeArch(
  detectedPoints: Point3[],
  up: Point3,
  sampleCount = 10
): Point3[] {
  if (!detectedPoints || detectedPoints.length < 3) return detectedPoints;
  const u = normalize(up);
  const leftEnd = detectedPoints[0];
  const rightEnd = detectedPoints[detectedPoints.length - 1];
  const rightDir = safeNormalize(projectOrthogonal(subtract(rightEnd, leftEnd), u), [1, 0, 0]);

  const midEnds: Point3 = [
    (leftEnd[0] + rightEnd[0]) / 2,
    (leftEnd[1] + rightEnd[1]) / 2,
    (leftEnd[2] + rightEnd[2]) / 2,
  ];
  const midRaw = detectedPoints[Math.floor(detectedPoints.length / 2)];
  const orthoFallback = safeNormalize(cross(u, rightDir), [0, 1, 0]);
  const backDir = safeNormalize(
    projectOrthogonal(projectOrthogonal(subtract(midEnds, midRaw), u), rightDir),
    orthoFallback
  );

  const xs = detectedPoints.map(p => dot(subtract(p, midEnds), rightDir));
  const ys = detectedPoints.map(p => dot(subtract(p, midEnds), backDir));

  const yApex = Math.min(...ys);
  const yBack = Math.max(yApex + 20, (ys[0] + ys[ys.length - 1]) / 2);
  const depth = clamp(yBack - yApex, 20, 110);

  let antSum = 0;
  let antCount = 0;
  for (let i = 0; i < detectedPoints.length; i++) {
    if (ys[i] <= yApex + depth * 0.15) {
      antSum += xs[i];
      antCount++;
    }
  }
  const xCenter = antCount > 0 ? 0.5 * (antSum / antCount) : 0;

  let num = 0;
  let den = 0;
  for (let i = 0; i < detectedPoints.length; i++) {
    const v = clamp((ys[i] - yApex) / depth, 0, 1);
    const sinTheta = Math.sqrt(Math.max(0, 1 - (1 - v) * (1 - v)));
    num += Math.abs(xs[i] - xCenter) * sinTheta;
    den += sinTheta * sinTheta;
  }
  const fallbackHalfW = (Math.max(...xs) - Math.min(...xs)) / 2;
  const halfW = clamp(den > 1e-4 ? num / den : fallbackHalfW, 18, 85);

  const apexOrigin = addScaled(addScaled(midEnds, rightDir, xCenter), backDir, yApex);
  const count = Math.max(4, Math.round(sampleCount));

  const result: Point3[] = [];
  for (let i = 0; i < count; i++) {
    const theta = (i / (count - 1) - 0.5) * Math.PI;
    const x = halfW * Math.sin(theta);
    const y = depth * (1 - Math.cos(theta));
    result.push(addScaled(addScaled(apexOrigin, rightDir, x), backDir, y));
  }
  return result;
}

/**
 * Detect legacy auto-generated symmetric 9-point arches with a single central apex,
 * so loading them upgrades to a symmetric 10-point (dual-anterior-point) arch without
 * disturbing manually customized 9-point arches.
 */
export function isSymmetricSingleApexArch9(
  points: Point3[],
  up: Point3,
  toleranceMm = 0.75
): boolean {
  if (!points || points.length !== 9) return false;
  const u = normalize(up);
  const leftEnd = points[0];
  const rightEnd = points[8];
  const apex = points[4];
  const rightDir = safeNormalize(projectOrthogonal(subtract(rightEnd, leftEnd), u), [1, 0, 0]);
  const midEnds: Point3 = [
    (leftEnd[0] + rightEnd[0]) / 2,
    (leftEnd[1] + rightEnd[1]) / 2,
    (leftEnd[2] + rightEnd[2]) / 2,
  ];
  const orthoFallback = safeNormalize(cross(u, rightDir), [0, 1, 0]);
  const backDir = safeNormalize(
    projectOrthogonal(projectOrthogonal(subtract(midEnds, apex), u), rightDir),
    orthoFallback
  );

  const xs = points.map(p => dot(subtract(p, apex), rightDir));
  const ys = points.map(p => dot(subtract(p, apex), backDir));
  if (ys[0] <= 5) return false;

  for (let i = 0; i < 4; i++) {
    const mirror = 8 - i;
    if (Math.abs(ys[i] - ys[mirror]) > toleranceMm) return false;
    if (Math.abs(xs[i] + xs[mirror]) > toleranceMm) return false;
  }
  return true;
}
