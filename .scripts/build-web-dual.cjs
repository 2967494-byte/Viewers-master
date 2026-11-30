const path=require('node:path'),fs=require('node:fs'),crypto=require('node:crypto');
const repo=path.resolve(__dirname,'..'),output=path.join(repo,'tmp/web-dual-release-20261122/dist');
const cpu=path.join(repo,'pilots/web-canvas-full-20261121');
(async()=>{
  process.env.NODE_ENV='production';process.env.PUBLIC_URL='/3dviewer/';process.env.APP_CONFIG='config/standalone.js';
  // Build the worker first so its URL is immutable, including for an old open
  // runtime whose lazy CPU fallback is used after a future deployment.
  const workerOut=path.join(repo,'tmp/web-dual-release-20261122/worker');
  const {build}=await import('../pilots/web-canvas-mpr-20261121/node_modules/vite/dist/node/index.js');
  await build({configFile:false,root:cpu,build:{outDir:workerOut,emptyOutDir:true,target:'es2020',lib:{entry:path.join(cpu,'cpu.worker.ts'),formats:['es'],fileName:()=> 'cpu-worker.js'},rollupOptions:{output:{inlineDynamicImports:true}}}});
  const bytes=fs.readFileSync(path.join(workerOut,'cpu-worker.js'));
  const workerName=`cpu-worker.${crypto.createHash('sha256').update(bytes).digest('hex').slice(0,20)}.js`;
  process.chdir(path.join(repo,'platform/app'));
  const webpack=require(path.join(repo,'node_modules/webpack')),CopyPlugin=require(path.join(repo,'node_modules/copy-webpack-plugin'));
  const config=require(path.join(repo,'platform/app/.webpack/webpack.pwa.js'))({}, {mode:'production'});
  const original=path.join(repo,'platform/app/dist');config.output.path=output;config.devtool=false;
  const cacheKey=crypto.createHash('sha256').update(workerName);
  for(const f of [__filename,path.join(__dirname,'dual-viewer-loader.cjs'),path.join(__dirname,'cpu-preparation-loop.txt'),path.join(cpu,'integration-loader.cjs')])cacheKey.update(fs.readFileSync(f));
  config.cache=config.cache&&typeof config.cache==='object'?{...config.cache,version:cacheKey.digest('hex').slice(0,16)}:false;
  config.plugins=config.plugins.filter(p=>p.constructor.name!=='InjectManifest').map(p=>p.constructor.name!=='CopyPlugin'?p:new CopyPlugin({patterns:p.patterns.map(pattern=>typeof pattern.to==='string'&&path.resolve(pattern.to).startsWith(original)?{...pattern,to:path.join(output,path.relative(original,path.resolve(pattern.to)))}:pattern)}));
  config.module.rules.unshift({test:/(GraphicsRecoveryBoundary\.tsx|App\.tsx|TokenViewer\.tsx|useS3Loader\.ts|adaptiveVolumeTexture\.ts|desktopNativePlanes\.ts|OHIFCornerstoneViewport\.tsx|ImplantEditor\.tsx|commandsModule\.ts|RenderingModeControl\.tsx|filesToStudies\.js|CornerstoneCacheService\.ts|cpuBackend\.ts|WebCpuTools\.tsx|viewerOpenTelemetry\.ts|isDisplaySetReconstructable\.js|decodeJPEG2000\.js|decodeHTJ2K\.js|decodeImageFrameWorker\.js|setPixelDataType\.js|createImage\.js)$/,enforce:'pre',use:[{loader:path.join(__dirname,'dual-viewer-loader.cjs'),options:{workerName}}]});
  const stats=await new Promise((resolve,reject)=>webpack(config,(e,s)=>e||s.hasErrors()?reject(e||Error(s.toString({all:false,errors:true}))):resolve(s)));
  for(const oldWorker of fs.readdirSync(output).filter(f=>/^cpu-worker\.[a-f0-9]+\.js$/.test(f)))fs.unlinkSync(path.join(output,oldWorker));
  fs.writeFileSync(path.join(output,workerName),bytes);
  if(!fs.readdirSync(output).some(f=>f.endsWith('.js')&&f!==workerName&&fs.readFileSync(path.join(output,f),'utf8').includes(workerName)))throw Error('Stale worker reference in webpack bundle: expected '+workerName);
  fs.writeFileSync(path.join(output,'init-service-worker.js'),'// Production dual viewer: no service-worker cache registration.\n');
  const main=fs.readFileSync(path.join(output,'index.html'),'utf8').match(/app\.bundle\.[a-f0-9]+\.js/)[0];
  fs.writeFileSync(path.join(output,'dual-build.json'),JSON.stringify({variant:'web-dual-gpu-cpu-v2',builtAt:new Date().toISOString(),defaultBackend:'gpu',fallbackBackend:'cpu',cpuFullVolumeTexture:false,sourceResolutionPreserved:true,worker:workerName,main},null,2));
  const inputs=new Map();
  const visit=modules=>{for(const m of modules||[]){const p=m.nameForCondition;if(p&&p.startsWith(repo+path.sep)&&!p.includes(path.sep+'node_modules'+path.sep)&&fs.statSync(p,{throwIfNoEntry:false})?.isFile())inputs.set(path.relative(repo,p).replaceAll('\\','/'),crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'));visit(m.modules);}};
  visit(stats.toJson({all:false,modules:true,nestedModules:true}).modules);
  for(const p of [__filename,path.join(__dirname,'dual-viewer-loader.cjs'),path.join(__dirname,'cpu-preparation-loop.txt'),path.join(cpu,'integration-loader.cjs')])inputs.set(path.relative(repo,p).replaceAll('\\','/'),crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'));
  fs.writeFileSync(path.join(repo,'tmp/web-dual-release-20261122/source-snapshot.json'),JSON.stringify(Object.fromEntries(inputs),null,2));
  console.log(stats.toString({all:false,hash:true,timings:true,errors:true,warnings:true}));
  console.log(JSON.stringify({output,main,workerName}));
})().catch(e=>{console.error(e);process.exitCode=1;});
