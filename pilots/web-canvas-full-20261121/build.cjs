const path = require('node:path'), fs = require('node:fs');
const repo = path.resolve(__dirname, '../..'), output = path.join(__dirname, 'dist');
process.env.NODE_ENV = 'production'; process.env.PUBLIC_URL = '/test/'; process.env.APP_CONFIG = 'config/standalone.js';
process.chdir(path.join(repo, 'platform/app'));
const webpack = require(path.join(repo, 'node_modules/webpack'));
const CopyPlugin = require(path.join(repo, 'node_modules/copy-webpack-plugin'));
const config = require(path.join(repo, 'platform/app/.webpack/webpack.pwa.js'))({}, { mode:'production' });
const original = path.join(repo,'platform/app/dist');
config.output.path = output; config.devtool = false;
config.optimization = { ...config.optimization, minimize: process.env.CPU_TEST_FAST !== '1' };
config.plugins = config.plugins.filter(p => p.constructor.name !== 'InjectManifest').map(p => p.constructor.name !== 'CopyPlugin' ? p : new CopyPlugin({patterns:p.patterns.map(pattern => typeof pattern.to === 'string' && path.resolve(pattern.to).startsWith(original) ? { ...pattern, to: path.join(output, path.relative(original,path.resolve(pattern.to))) } : pattern)}));
config.module.rules.unshift({test:/(desktopNativePlanes\.ts|OHIFCornerstoneViewport\.tsx|ImplantEditor\.tsx|commandsModule\.ts|RenderingModeControl\.tsx|filesToStudies\.js|decodeJPEG2000\.js|decodeHTJ2K\.js|decodeImageFrameWorker\.js|setPixelDataType\.js|createImage\.js)$/, enforce:'pre', use:[{loader:path.join(__dirname,'integration-loader.cjs')}]});
webpack(config, async (error, stats) => {
  if(error || stats.hasErrors()) { console.error(error || stats.toString({all:false, errors:true})); process.exitCode = 1; return; }
  console.log(stats.toString({all:false, hash:true, timings:true, errors:true, warnings:true}));
  let appConfig = fs.readFileSync(path.join(repo, 'platform/app/public/config/standalone.js'), 'utf8');
  appConfig += `\nObject.assign(window.config, {routerBasename:'/test/', hideCloudStorage:true, disableTokenViewer:true, maxNumberOfWebWorkers:((navigator.deviceMemory||4)<=4||(navigator.hardwareConcurrency||2)<=4)?1:Math.min(4,Math.max(2,Math.floor((navigator.hardwareConcurrency||4)/2))), desktopPreparedVolume:{enabled:true,backend:'web-cpu'}, showWarningMessageForCrossOrigin:false});\n`;
  fs.writeFileSync(path.join(output, 'app-config.js'), appConfig);
  fs.copyFileSync(path.join(__dirname,'launch-options.js'),path.join(output,'launch-options.js'));
  // This test must not unregister service workers belonging to other enikey pages.
  fs.writeFileSync(path.join(output,'init-service-worker.js'),'// Isolated test: no service-worker registration or removal.\n');
  const htmlPath=path.join(output,'index.html');
  fs.writeFileSync(htmlPath,fs.readFileSync(htmlPath,'utf8').replace('</head>','<script src="/test/launch-options.js" defer></script></head>'));
  // CPU kernel has its own small bundle; no production file is changed.
  const { build } = await import('../web-canvas-mpr-20261121/node_modules/vite/dist/node/index.js');
  await build({ configFile:false, root:__dirname, build:{ outDir:output, emptyOutDir:false, target:'es2020', lib:{entry:path.join(__dirname,'cpu.worker.ts'), formats:['es'], fileName:()=> 'cpu-worker.js'}, rollupOptions:{output:{inlineDynamicImports:true}} }});
  fs.writeFileSync(path.join(output,'test-build.json'),JSON.stringify({variant:'full-interface-cpu-isolation-v9', diagnosticBuild:'cpu-isolation-v9', builtAt:new Date().toISOString(), originalMpr:true, defaultComputeMode:'cpu', exactOrthogonalCpu:true, mprFullVolumeTexture:false, gpuInputBricks:2, gpuBrickEdge:128, gpuInputFormat:'R16UI', gpuTileTarget:120, gpuCacheLimitMiB:48, optional3dAllocatesOwnTexture:true},null,2));
});
