const {chromium}=require('playwright'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..'),base='http://127.0.0.1:5185/3dviewer/';
const defaultStudy=path.join(root,'tmp/windows10-fast-unpack-20261120/test-profile/Studies/legacy-desktop-fixture-123456789-a06-synthetic-16x16/_viewer/a06-synthetic-16x16-v1/jpeg2000-20x/a06-generation/series');
const study=fs.existsSync(defaultStudy)?defaultStudy:path.resolve(process.env.DUAL_TEST_FIXTURE||'/tmp/orbital-web-dual-synth-fixture');
const files=fs.readdirSync(study).filter(n=>n.endsWith('.dcm')).slice(0,12).map(n=>path.join(study,n));
const key='orbital:web-viewer-backend:v1';
(async()=>{
 const browser=await chromium.launch({headless:true,args:process.platform==='darwin'?['--use-gl=angle','--use-angle=metal']:['--use-angle=d3d11','--disable-vulkan']});
 const results=[];
 try{for(const mode of ['gpu','cpu','canvas']){
  const context=await browser.newContext({viewport:{width:1440,height:1000}}),page=await context.newPage(),errors=[];
  page.setDefaultTimeout(90000);page.on('pageerror',e=>{errors.push(e.message);console.log('ERROR',mode,e.message);});
  page.on('console',m=>{if(m.type()==='error')console.log('CONSOLE',mode,m.text().slice(0,350));});
  await context.addInitScript(({mode,key})=>{
    if(!localStorage.getItem(key))localStorage.setItem(key,mode==='gpu'?'gpu':'cpu');
    if(mode==='canvas'){
      const original=HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext=function(type,...args){return /^webgl/.test(type)?null:original.call(this,type,...args);};
    }
  },{mode,key});
  await page.goto(base+(mode==='gpu'?'':'?viewerBackend=cpu'));await page.locator('input[type=file]').first().setInputFiles(files);
  if(mode==='gpu'){
   await page.waitForFunction(()=>window.services?.cornerstoneViewportService.getRenderingEngine()?.getViewport('mpr-axial')?.getVolumeId?.());
   await page.waitForTimeout(4000);
   assert.equal(await page.evaluate(()=>window.__orbitalWebCpu),undefined);
   assert(await page.evaluate(()=>window.cornerstone.cache.getVolumes().length)>0);
   // The real application error signal triggers one fallback navigation; the
   // underlying allocation/context cases feed this same production signal.
   await page.getByRole('button',{name:/Режим графики:/}).click();
   await Promise.all([page.waitForURL(base+'?viewerBackend=cpu'),page.getByRole('menuitem',{name:'Расчёт CPU · совместимость'}).click()]);
   await page.locator('input[type=file]').first().waitFor({state:'attached'});
   assert.equal(new URL(page.url()).searchParams.get('viewerBackend'),'cpu');
   await page.locator('input[type=file]').first().setInputFiles(files);
  }
  try {await page.waitForFunction(()=>window.__orbitalWebCpu?.ready);} catch(error) {
    console.log('FAILED STATE',mode,await page.evaluate(()=>({body:document.body.innerText,native:window.__orbitalNativePlanes,last:window.__orbitalLastCpuReport,config:window.config.desktopPreparedVolume})));
    await page.screenshot({path:path.join(root,`tmp/web-dual-release-20261122/${mode}-failure.png`)});throw error;
  }
  await page.waitForFunction(()=>['mpr-axial','mpr-coronal','mpr-sagittal'].every(id=>window.services.cornerstoneViewportService.getRenderingEngine()?.getViewport(id)?.isSourcePlaneReady?.()));
  const state=await page.evaluate(async()=>({stats:await window.__orbitalWebCpu.stats(),volumes:window.cornerstone.cache.getVolumes().length,cache:window.cornerstone.cache.getCacheSize(),displayCpu:window.services.cornerstoneViewportService.getRenderingEngine().getViewport('mpr-axial').useCPURendering,report:window.__orbitalWebCpu.report()}));
  assert.equal(state.stats.frames,files.length);assert.equal(state.volumes,0);assert.equal(state.stats.computeMode,'cpu');assert.equal(state.stats.gpu,null);
  assert.equal(state.displayCpu,mode==='canvas');
  assert.equal(await page.getByRole('button',{name:'Сравнить одно и все окна'}).count(),0);
  await page.screenshot({path:path.join(root,`tmp/web-dual-release-20261122/${mode}.png`)});
  await page.evaluate(()=>window.dispatchEvent(new Event('orbital:release-study-resources')));
  await page.waitForFunction(()=>window.__orbitalNativePlanes?.closed);
  assert.equal(await page.evaluate(()=>window.__orbitalWebCpu),undefined);
  assert.deepEqual(errors,[]);
  results.push({mode,frames:state.stats.frames,sourceBytes:state.stats.bytes,volumes:state.volumes,displayCpu:state.displayCpu,cacheBytes:state.cache,errors});
  console.log('PASS',mode,results.at(-1));await context.close();
 }}finally{await browser.close();}
 fs.writeFileSync(path.join(root,'tmp/web-dual-release-20261122/smoke.json'),JSON.stringify({pass:true,indexSHA256:require('node:crypto').createHash('sha256').update(fs.readFileSync(path.join(root,'tmp/web-dual-release-20261122/dist/index.html'))).digest('hex'),results},null,2));
})().catch(e=>{console.error(e);process.exitCode=1;});
