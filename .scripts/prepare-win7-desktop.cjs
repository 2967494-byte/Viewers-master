// Prepare a separate legacy build without modifying the Windows 10+ project.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const repo = path.resolve(__dirname, '..');
const source = path.resolve(process.argv.slice(2).find(arg=>!arg.startsWith('--')) || path.join(repo, '..', 'orbital_win_doc'));
const desktop = process.argv.includes('--desktop');
const diagnostic = desktop && !process.argv.includes('--software-experiment');
const preparedCache = process.argv.includes('--prepared-cache');
const uploadBatching = process.argv.includes('--upload-batching') || preparedCache;
if (uploadBatching && !diagnostic) throw new Error('--upload-batching requires --desktop');
if (process.argv.includes('--diagnostic') && !desktop) throw new Error('--diagnostic requires --desktop');
if (diagnostic && !desktop) throw new Error('--diagnostic requires --desktop');
const target = path.join(repo, 'tmp', preparedCache ? 'windows-legacy-diagnostic-prepared-20261119' : uploadBatching ? 'windows-legacy-diagnostic-upload-20261119' : diagnostic ? 'windows-legacy-diagnostic-20261119' : desktop ? 'windows-legacy-desktop-20261119' : 'windows-legacy-20261119', 'app');
if (fs.existsSync(target)) throw new Error(`Build directory already exists: ${target}`);
fs.mkdirSync(target, { recursive: true });
for (const name of ['electron', 'src', 'public', 'cpu-viewer', 'index.html', 'package.json', 'tsconfig.json', 'tsconfig.electron.json', 'vite.config.ts', 'electron-builder.win7.json']) {
  fs.cpSync(path.join(source, name), path.join(target, name), { recursive: true });
}
for (const name of ['node_modules', 'electron-win7-dist']) {
  fs.symlinkSync(path.join(source, name), path.join(target, name), 'junction');
}
function replace(file, from, to) {
  const filename = path.join(target, file);
  const value = fs.readFileSync(filename, 'utf8').replace(/\r\n/g, '\n');
  from = from.replace(/\r\n/g, '\n');
  if (!value.includes(from) || value.indexOf(from) !== value.lastIndexOf(from)) throw new Error(`Ambiguous patch: ${file}`);
  fs.writeFileSync(filename, value.replace(from, to));
}
function replaceBetween(file, start, end, replacement) {
  const filename = path.join(target, file);
  const value = fs.readFileSync(filename, 'utf8').replace(/\r\n/g, '\n');
  const a=value.indexOf(start),b=value.indexOf(end,a+start.length);
  if(a<0||b<0||value.lastIndexOf(start)!==a)throw new Error(`Ambiguous block: ${file}`);
  fs.writeFileSync(filename,value.slice(0,a)+replacement+value.slice(b));
}
fs.copyFileSync(path.join(__dirname, 'win7-study-bootstrap.ts'), path.join(target, 'electron', 'legacyStudyBootstrap.ts'));
const cpuHtml = path.join(target, 'cpu-viewer', 'index.html');
// Mobile primary-plane rules otherwise override the existing desktop grid.
fs.writeFileSync(cpuHtml, fs.readFileSync(cpuHtml, 'utf8').replaceAll(':not(.mode-implant)', ':not(.mode-implant):not(.mode-grid2x2)'));
replace('electron/main.ts', "import * as ElectronNamespace from 'electron';", "import * as ElectronNamespace from 'electron';\nimport { createLegacyStudyBootstrap } from './legacyStudyBootstrap';");
replace('electron/main.ts', 'const safePrefix = `hot/orbital/appt_${studyId}/`;', 'const bootstrap = createLegacyStudyBootstrap(access.body);');
replace('electron/main.ts', `window.OrbitalViewerBridge.receiveFromNative({
            type: 'openLocalStudy',
            payload: { studyPrefix: \${JSON.stringify(safePrefix)} }
          });`.replace(/\n/g, '\r\n'), '${bootstrap}');
if (desktop) {
  replace('electron/main.ts', "app.commandLine.appendSwitch('disable-gpu-shader-disk-cache');", "app.commandLine.appendSwitch('disable-gpu-shader-disk-cache');\napp.commandLine.appendSwitch('use-gl', 'angle');\napp.commandLine.appendSwitch('use-angle', 'swiftshader');");
  // 'gpu' is the historical route name for the full desktop UI. Its actual WebGL
  // backend is SwiftShader, running on CPU. Never substitute the mobile UI.
  replace('electron/main.ts', "forcedMode ?? policy.overrideMode ?? (policy.autoSwitchedToCpu ? 'cpu_software' : sys.recommendedRenderMode);", "'gpu' as RenderMode;");
  // Resource detection is still used for display; it must not silently select the mobile viewer.
  replace('electron/main.ts', 'const sys = await evaluateSystemResources();', 'await evaluateSystemResources();');
  replace('electron/ohifServer.ts', 'function resolveOhifDistDir(): string {\n  const candidates = [', "function resolveOhifDistDir(): string {\n  const candidates = [\n    path.join(__dirname, '../../viewer-dist'),");
  replaceBetween('electron/main.ts', "app.on('child-process-gone', (_event, details) => {", 'app.whenReady().then(() => {', `app.on('child-process-gone', (_event, details) => {
  if (details.type === 'GPU' && currentOpenStudyId) {
    closeEmbeddedViewer();
    mainWindow?.webContents.send('viewer:closed', 'Не удалось продолжить программную отрисовку. Закройте другие исследования и программы и откройте снимок повторно.');
  }
});

`);
  replaceBetween('electron/main.ts', '    const switchCurrentStudyToCpu = (reason: string) => {', "    viewerHandle.view.webContents.on('did-navigate-in-page'", `    const switchCurrentStudyToCpu = (reason: string) => {
      closeEmbeddedViewer();
      mainWindow?.webContents.send('viewer:closed', reason);
    };

`);
  const appFile=path.join(target,'src/App.tsx');
  let ui=fs.readFileSync(appFile,'utf8');
  const marker=ui.indexOf('Режим рендера на старте:');
  const controls=ui.indexOf("<div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>",marker);
  const controlsEnd=ui.indexOf('</div>',controls);
  if(marker<0||controls<0||controlsEnd<0)throw new Error('Legacy mode controls not found');
  ui=ui.slice(0,controls)+'<div style={{ fontSize: 13 }}>Полный настольный просмотрщик · программная отрисовка</div>'+ui.slice(controlsEnd+6);
  // Removing obsolete selectors must also remove their now-unused callback.
  fs.writeFileSync(appFile,ui);
  replace('src/App.tsx', '  const handleRenderModeChange = async (mode: RenderMode | null) => {\n    const updated = await window.orbitalDesktop.setRenderModeOverride(mode);\n    setSysProfile(updated);\n  };', '');
  replace('src/App.tsx', '  RenderMode,', '');
}
if (diagnostic) {
  fs.copyFileSync(path.join(__dirname,'legacyNativeDiagnostics.ts'),path.join(target,'electron/legacyNativeDiagnostics.ts'));
  replace('electron/main.ts', "import * as ElectronNamespace from 'electron';", "import * as ElectronNamespace from 'electron';\nimport { startLegacyDiagnostics, attachLegacyDiagnostics, legacyDiagnostic } from './legacyNativeDiagnostics';");
  replace('electron/main.ts', "app.commandLine.appendSwitch('use-gl', 'angle');\napp.commandLine.appendSwitch('use-angle', 'swiftshader');", '// Use normal hardware graphics; do not force the entire app onto software rendering.');
  replace('electron/main.ts', 'app.whenReady().then(() => {', 'app.whenReady().then(() => {\n  startLegacyDiagnostics();');
  replace('electron/main.ts', '  // Резервный показ, если рендерер не успел отправить app:ready', "  attachLegacyDiagnostics(mainWindow.webContents, 'cabinet');\n  // Резервный показ, если рендерер не успел отправить app:ready");
  replace('electron/main.ts', '    layoutViewerView();', "    attachLegacyDiagnostics(viewerHandle.view.webContents);\n    legacyDiagnostic('viewer-open');\n    layoutViewerView();");
  replace('electron/main.ts', '    const server = await startOhifLocalServer();', "    legacyDiagnostic('viewer-open-request');\n    const server = await startOhifLocalServer();");
  replace('electron/main.ts', '    await evaluateSystemResources();', '    // GPU information is collected in the background; it must not block opening a study.');
  replace('src/App.tsx', 'Полный настольный просмотрщик · программная отрисовка', 'Полный настольный просмотрщик · обычный графический режим');
}
// The legacy installer must stay on the legacy update feed even when tested on Windows 10.
replace('electron/autoUpdater.ts', "import os from 'node:os';", '');
replace('electron/autoUpdater.ts', "const major = Number(os.release().split('.')[0] || '10');\r\n  return Number.isFinite(major) && major < 10 ? 'win7' : 'win10';", "return 'win7';");
const pkgPath = path.join(target, 'package.json');
const pkg = JSON.parse(fs.readFileSync(pkgPath));
pkg.version = preparedCache ? '0.1.6' : uploadBatching ? '0.1.5' : diagnostic ? '0.1.4' : desktop ? '0.1.3' : '0.1.1';
pkg.description = 'ORBITAL 3D — Windows 7–8 legacy build';
fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2));
const configPath = path.join(target, 'electron-builder.win7.json');
const config = JSON.parse(fs.readFileSync(configPath));
config.extraResources[0].from = desktop ? path.join(target,'..','viewer-dist') : path.join(repo, 'platform', 'app', 'dist');
fs.writeFileSync(configPath, JSON.stringify(config, null, 2));
const hash = name => crypto.createHash('sha256').update(fs.readFileSync(path.join(source, name))).digest('hex');
fs.writeFileSync(path.join(target, '..', 'source-baseline.json'), JSON.stringify({ source, hashes: Object.fromEntries(['electron/main.ts', 'electron/autoUpdater.ts', 'package.json', 'cpu-viewer/viewer.bundle.js'].map(name => [name, hash(name)])) }, null, 2));
console.log(target);
if (preparedCache) require('./install-legacy-prepared-cache.cjs')(target);
