import { app, dialog, type WebContents } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const started = Date.now();
const MiB = 1024 * 1024;
let logPath = '';
let queue = Promise.resolve();
let bytes = 0;
const limit = 512 * 1024;

export function legacyDiagnostic(event: string, data: unknown = {}) {
  if (!logPath || bytes >= limit) return;
  const line = JSON.stringify({ ms: Date.now() - started, event, data }) + '\n';
  bytes += Buffer.byteLength(line);
  queue = queue.then(() => fs.promises.appendFile(logPath, line)).catch(() => {});
}

export function startLegacyDiagnostics() {
  const dir = path.join(app.getPath('userData'), 'diagnostics');
  logPath = path.join(dir, 'legacy-latest.jsonl');
  queue = fs.promises.mkdir(dir, {recursive:true}).then(async () => {
    await fs.promises.rename(logPath, path.join(dir, 'legacy-previous.jsonl')).catch(() => {});
    await fs.promises.writeFile(logPath, '');
  }).catch(() => {});
  legacyDiagnostic('startup', {
    version: app.getVersion(), electron: process.versions.electron, chromium: process.versions.chrome,
    os: os.release(), cpu: os.cpus()[0]?.model, cores: os.cpus().length,
    totalRamMiB: Math.round(os.totalmem() / MiB), mode: 'hardware-first', features: app.getGPUFeatureStatus(),
  });
  const timer = setInterval(() => {
    legacyDiagnostic('process-resources', {
      systemFreeRamMiB: Math.round(os.freemem() / MiB),
      processes: app.getAppMetrics().map(p => ({ type: p.type, cpuPercent: p.cpu.percentCPUUsage, workingSetKiB: p.memory.workingSetSize, peakWorkingSetKiB: p.memory.peakWorkingSetSize })),
    });
  }, 2000);
  timer.unref();
  app.on('before-quit', () => clearInterval(timer));
}

export function attachLegacyDiagnostics(wc: WebContents, role = 'viewer') {
  let busy = false;
  let requestedAt = 0;
  const poll = async () => {
    if (wc.isDestroyed()) return;
    if (busy) {
      legacyDiagnostic('renderer-busy', {role, pendingMs: Date.now() - requestedAt});
      return;
    }
    busy = true;
    requestedAt = Date.now();
    try {
      const stats = await wc.executeJavaScript(`(() => {
        const core = window.cornerstone;
        const gl = core?.getRenderingEngines?.()[0]?.contextPool?.getAllContexts?.()[0]?.getOpenGLRenderWindow?.()?.getContext?.();
        if (gl && !window.__legacyNativeGpu) {
          const debug = gl.getExtension('WEBGL_debug_renderer_info');
          window.__legacyNativeGpu = {
            renderer: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
            max3DTextureSize: gl.getParameter(gl.MAX_3D_TEXTURE_SIZE),
            norm16: Boolean(gl.getExtension('EXT_texture_norm16')),
          };
        }
        if (!window.__legacyNativeDrawListener) {
          window.__legacyNativeDrawListener = true;
          window.__legacyNativeDrawCount = 0;
          document.addEventListener('CORNERSTONE_IMAGE_RENDERED', () => {
            window.__legacyNativeDrawCount++;
            if (!window.__legacyNativeFirstDraw) window.__legacyNativeFirstDraw = performance.now();
          }, true);
        }
        return {
          ready: Boolean(core), draws: window.__legacyNativeDrawCount,
          firstDrawAtMs: window.__legacyNativeFirstDraw,
          heapBytes: performance.memory?.usedJSHeapSize,
          cacheBytes: core?.cache.getCacheSize(),
          textureOperations: window.__legacyTextureTelemetry,
          preparedImageMemory: window.__legacyPreparedImageMemory,
          graphics: window.__legacyNativeGpu,
          volumes: core?.cache.getVolumes().map(v => ({
            dimensions: v.dimensions, loaded: v.loadStatus?.loaded,
            loading: v.loadStatus?.loading, framesLoaded: v.framesLoaded,
            totalFrames: v.totalNumFrames, sampling: v.orbitalDisplaySampling,
          })),
        };
      })()`);
      legacyDiagnostic('viewer-progress', {role, pollMs: Date.now() - requestedAt, ...stats});
    } catch {
      legacyDiagnostic('renderer-poll-failed', {pollMs: Date.now() - requestedAt});
    } finally { busy = false; }
  };
  const timer = setInterval(poll, 2000);
  timer.unref();
  wc.on('destroyed', () => { clearInterval(timer); legacyDiagnostic('window-destroyed'); });
  wc.on('did-finish-load', () => { legacyDiagnostic('document-ready'); void poll(); });
  wc.on('render-process-gone', (_event, details) => legacyDiagnostic('renderer-gone', {reason: details.reason}));
  wc.on('did-fail-load', (_event, code) => legacyDiagnostic('document-failed', {code}));
  wc.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || input.key !== 'F8') return;
    event.preventDefault();
    void exportDiagnostics();
  });
}

async function exportDiagnostics() {
  const result = await dialog.showSaveDialog({
    title: 'Сохранить диагностику просмотрщика',
    defaultPath: path.join(app.getPath('downloads'), 'orbital-diagnostics.txt'),
    filters: [{name:'Диагностика',extensions:['txt']}],
  });
  if (!result.canceled && result.filePath && logPath) {
    await queue;
    try {
      await fs.promises.copyFile(logPath, result.filePath);
    } catch {
      await dialog.showMessageBox({type:'error',title:'Диагностика',message:'Не удалось сохранить файл. Выберите другую папку.'});
    }
  }
}
