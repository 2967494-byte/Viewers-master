'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const sourcePath = path.resolve(__dirname, '../pilots/web-canvas-full-20261121/interactiveResolution.ts');
const compiled = ts.transpileModule(fs.readFileSync(sourcePath, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;

const mod = { exports: {} };
vm.runInNewContext(compiled, { exports: mod.exports, module: mod });
const { isOrthogonalCamera, shouldUseInteractivePreview, makePreviewRequest } = mod.exports;

const manifest = {
  direction: [1, 0, 0, 0, 1, 0, 0, 0, 1],
};

test('isOrthogonalCamera identifies exact axis-aligned normals and rejects tilted normals', () => {
  assert.equal(isOrthogonalCamera(manifest, { viewPlaneNormal: [0, 0, 1] }), true);
  assert.equal(isOrthogonalCamera(manifest, { viewPlaneNormal: [1, 0, 0] }), true);
  assert.equal(isOrthogonalCamera(manifest, { viewPlaneNormal: [0, -1, 0] }), true);
  assert.equal(isOrthogonalCamera(manifest, { viewPlaneNormal: [0.1, 0, 0.994987] }), false);
});

const { createLatestPlaneQueue, createProgressivePlanePump } = require('../shared/volume/latestPlaneQueue.cjs');

test('shouldUseInteractivePreview gates cleanly by mode, orientation, slab, and force', () => {
  const base = {
    computeMode: 'cpu',
    diagnosticRunning: false,
    manifest,
    camera: { viewPlaneNormal: [0, 0, 1] },
    geometry: { width: 900, height: 750, origin: [0, 0, 0], u: [0.2, 0, 0], v: [0, 0.2, 0] },
    slab: 1,
    force: false,
    now: 1000,
    lastCameraAt: 500,
    busy: false,
  };

  // Orthogonal slab=1 and orthogonal thick slab always stay full resolution so direct brick kernels run.
  assert.equal(shouldUseInteractivePreview(base), false);
  assert.equal(shouldUseInteractivePreview({ ...base, slab: 32 }), false);
  assert.equal(shouldUseInteractivePreview({ ...base, slab: 86, force: true }), false);

  // Oblique single-slice triggers preview immediately on camera motion (even on first tick), unless force === true.
  const oblique = { ...base, camera: { viewPlaneNormal: [0.2, 0, 0.9798] } };
  assert.equal(shouldUseInteractivePreview(oblique), true);
  assert.equal(shouldUseInteractivePreview({ ...oblique, force: true }), false);

  // Oblique thick slab triggers preview unconditionally, even on first tick or setSlabThickness (force === true).
  assert.equal(shouldUseInteractivePreview({ ...oblique, slab: 86 }), true);
  assert.equal(shouldUseInteractivePreview({ ...oblique, slab: 86, force: true }), true);

  // Diagnostics, refine pass, background redraw, small planes, and GPU mode disable preview.
  assert.equal(shouldUseInteractivePreview({ ...oblique, slab: 86, diagnosticRunning: true }), false);
  assert.equal(shouldUseInteractivePreview({ ...oblique, slab: 86, force: 'refine' }), false);
  assert.equal(shouldUseInteractivePreview({ ...oblique, slab: 86, force: 'background' }), false);
  assert.equal(shouldUseInteractivePreview({ ...oblique, slab: 86, computeMode: 'gpu' }), false);
  assert.equal(
    shouldUseInteractivePreview({ ...oblique, slab: 86, geometry: { ...oblique.geometry, width: 64, height: 64 } }),
    false
  );
});

test('createLatestPlaneQueue.cancel cancels active or queued key cleanly and pump.active tracks running job', async () => {
  const cancelledKeys = [];
  let rejectActive = null;
  let calls = 0;
  const queue = createLatestPlaneQueue({
    maxKeys: 3,
    onCancel: key => cancelledKeys.push(key),
    calculate: input => {
      calls++;
      if (calls === 1) {
        return new Promise((_resolve, reject) => {
          rejectActive = reject;
        });
      }
      return Promise.resolve({ ok: input.tag });
    },
  });

  // Cancel while active: calls onCancel, settles active request as { stale: true } on AbortError, next request completes.
  const first = queue.request('mpr-coronal', { tag: 'first' });
  await new Promise(r => setImmediate(r));
  queue.cancel('mpr-coronal');
  assert.deepEqual(cancelledKeys, ['mpr-coronal']);
  const abortErr = new Error('Cancelled');
  abortErr.name = 'AbortError';
  rejectActive(abortErr);
  assert.deepEqual(await first, { stale: true });
  const second = await queue.request('mpr-coronal', { tag: 'second' });
  assert.deepEqual(second, { stale: false, value: { ok: 'second' } });

  // Cancel while queued behind another active key: resolves queued entry as { stale: true } without calling onCancel.
  cancelledKeys.length = 0;
  let resolveGate = null;
  let gateResolveCount = 0;
  const q2 = createLatestPlaneQueue({
    maxKeys: 3,
    onCancel: key => cancelledKeys.push(key),
    calculate: input => {
      gateResolveCount++;
      if (gateResolveCount === 1) return new Promise(resolve => { resolveGate = resolve; });
      return Promise.resolve({ ok: input.tag });
    },
  });
  const activeReq = q2.request('mpr-axial', { tag: 'a' });
  const queuedReq = q2.request('mpr-sagittal', { tag: 'b' });
  await new Promise(r => setImmediate(r));
  q2.cancel('mpr-sagittal');
  assert.deepEqual(cancelledKeys, []);
  assert.deepEqual(await queuedReq, { stale: true });
  resolveGate({ ok: 'a' });
  assert.deepEqual(await activeReq, { stale: false, value: { ok: 'a' } });

  // Progressive pipeline pump exposes pump.active only while calculating.
  let releaseCalc = null;
  let seenActiveWhileCalc = null;
  let finishedCalc = false;
  const pump = createProgressivePlanePump({
    pipeline: true,
    calculate: async input => {
      seenActiveWhileCalc = pump.active;
      await new Promise(resolve => { releaseCalc = resolve; });
      return { value: input.id };
    },
    publish: async () => {},
    onIdle: () => { finishedCalc = true; },
  });
  assert.equal(pump.active, null);
  const target = { id: 42, isRefine: true };
  pump.request(target);
  await new Promise(r => setImmediate(r));
  assert.equal(seenActiveWhileCalc, target);
  assert.equal(pump.active, target);
  releaseCalc();
  await new Promise(r => setTimeout(r, 10));
  assert.equal(pump.active, null);
  assert.equal(finishedCalc, true);
});

test('makePreviewRequest halves raster dimensions and doubles physical step', () => {
  const geometry = {
    width: 901,
    height: 750,
    origin: [10, 20, 30],
    u: [0.2, 0.01, 0],
    v: [0, 0, -0.2],
  };
  const shallow = makePreviewRequest(geometry, { ...geometry, slab: 4, normalStep: [0, 0.2, 0], viewportId: 'mpr-coronal' });
  assert.deepEqual(JSON.parse(JSON.stringify(shallow.renderGeometry)), {
    width: 451,
    height: 375,
    origin: [10, 20, 30],
    u: [0.4, 0.02, 0],
    v: [0, 0, -0.4],
  });
  assert.equal(shallow.previewInput.slab, 4);
  assert.equal(shallow.previewInput.__interactivePreview, true);

  const thick = makePreviewRequest(geometry, { ...geometry, slab: 42, normalStep: [0, 0.2, 0], viewportId: 'mpr-coronal' });
  assert.equal(thick.previewInput.slab, 21);
  assert.deepEqual(JSON.parse(JSON.stringify(thick.previewInput.normalStep)), [0, 0.4, 0]);
});
