const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const study=process.argv[2]||'C:/Users/Matvey/Downloads/appt_69562_daf9b6db2ca3/УРМАНОВА Е О ОТКР РОТ/Data';
const base=process.env.CPU_TEST_URL||'http://127.0.0.1:5183/test/';
(async()=>{
 const browser=await chromium.launch({headless:true,args:process.platform==='win32'?['--use-angle=d3d11','--disable-vulkan']:[]});
 const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[];
 page.on('pageerror',e=>errors.push(e.stack));page.setDefaultTimeout(180000);
 try{
  await page.goto(base);await page.locator('input[type=file]').first().setInputFiles(fs.readdirSync(study).filter(f=>/\.dcm$/i.test(f)).map(f=>path.join(study,f)));
  await page.waitForFunction(()=>window.__orbitalWebCpu?.ready&&['mpr-coronal','mpr-sagittal','mpr-axial'].every(id=>window.services.cornerstoneViewportService.getRenderingEngine().getViewport(id)?.isSourcePlaneReady()),null,{timeout:180000});
  await page.waitForTimeout(3000);
  await page.getByRole('button',{name:'Режим расчёта MPR'}).click();
  await page.getByRole('checkbox',{name:'Только сагиттальное окно',exact:true}).click();
  await page.waitForFunction(()=>window.__orbitalWebCpu.report().isolatedSagittal&&window.__orbitalWebCpu.inFlight===0&&!window.__orbitalWebCpu.getQueueState().running);
  const freeze=await page.evaluate(async()=>{
   const api=window.__orbitalWebCpu,engine=window.services.cornerstoneViewportService.getRenderingEngine(),ids=['mpr-coronal','mpr-sagittal','mpr-axial'];
   const before=ids.map(id=>engine.getViewport(id).getCurrentImageId()),from=api.nowMs(),m=api.manifest;
   ids.forEach(id=>{const v=engine.getViewport(id),c=v.getCamera(),d=[0,1,2].map(k=>2*(m.direction[k]*m.spacing[0]+m.direction[3+k]*m.spacing[1]+m.direction[6+k]*m.spacing[2]));v.setCamera({focalPoint:c.focalPoint.map((x,k)=>x+d[k]),position:c.position.map((x,k)=>x+d[k])});});
   const start=performance.now();while(engine.getViewport('mpr-sagittal').getCurrentImageId()===before[1]||!engine.getViewport('mpr-sagittal').isSourcePlaneReady()){if(performance.now()-start>15000)throw Error('Sagittal did not update');await new Promise(r=>setTimeout(r,25));}
   await new Promise(r=>setTimeout(r,300));return {before,after:ids.map(id=>engine.getViewport(id).getCurrentImageId()),calculations:api.report().performance.recentCalculations.filter(c=>c.atMs>=from)};
  });
  assert.equal(freeze.after[0],freeze.before[0]);assert.equal(freeze.after[2],freeze.before[2]);assert.notEqual(freeze.after[1],freeze.before[1]);
  assert(freeze.calculations.length>0);assert(freeze.calculations.every(c=>c.viewportId==='mpr-sagittal'));
  // Curved callers wait outside the MPR queue, then resume on unpause.
  assert(await page.evaluate(async()=>{
   const api=window.__orbitalWebCpu;let released=false;const p=api.waitCurved().then(()=>released=true);
   await new Promise(r=>setTimeout(r,50));if(released)throw Error('Curved waiter did not pause');await api.setIsolation(false);await p;return released;
  }));
  await page.waitForFunction(()=>['mpr-coronal','mpr-sagittal','mpr-axial'].every(id=>window.services.cornerstoneViewportService.getRenderingEngine().getViewport(id).isSourcePlaneReady()));
  await page.getByRole('button',{name:'Сравнить одно и все окна',exact:true}).click();
  await page.waitForFunction(()=>{const r=window.__orbitalWebCpu?.report()?.diagnosticRuns?.at(-1);return r&&(r.complete||r.error);},null,{timeout:180000});
  await page.waitForFunction(()=>!window.__orbitalWebCpu.diagnosticRunning);
  const report=await page.evaluate(()=>window.__orbitalWebCpu.report()),run=report.diagnosticRuns.at(-1);
  assert.equal(run.complete,true,JSON.stringify(run));assert.equal(run.phases.length,2);
  for(const phase of run.phases){assert.equal(phase.steps.length,12);assert(phase.completedFrames.medianMs>0);assert(phase.sagittalWorker?.medianMs>0);}
  const single=run.phases.find(p=>p.mode==='single'),all=run.phases.find(p=>p.mode==='all');
  assert(single.calculations.length>0);assert(single.calculations.every(c=>c.viewportId==='mpr-sagittal'));
  for(const id of ['mpr-coronal','mpr-sagittal','mpr-axial'])assert(all.calculations.some(c=>c.viewportId===id));
  assert.equal(report.isolatedSagittal,false);assert.equal(report.computeMode,'cpu');assert.deepEqual(errors,[]);
  // Cancellation must restore normal updates, not leave the viewer paused.
  await page.getByRole('button',{name:'Сравнить одно и все окна',exact:true}).click();
  await page.getByRole('button',{name:'Остановить тест',exact:true}).click();
  await page.waitForFunction(()=>!window.__orbitalWebCpu.diagnosticRunning);
  const cancelled=await page.evaluate(()=>window.__orbitalWebCpu.report());
  assert.equal(cancelled.isolatedSagittal,false);assert.equal(cancelled.diagnosticRuns.at(-1).error,'cancelled');assert.deepEqual(errors,[]);
  await page.screenshot({path:path.resolve(__dirname,'../../tmp/cpu-v9-diagnostic-menu.png')});
  const output={pass:true,freeze,run,report,cancelled:cancelled.diagnosticRuns.at(-1),errors,indexSHA256:require('node:crypto').createHash('sha256').update(fs.readFileSync(path.join(__dirname,'dist/index.html'))).digest('hex')};
  fs.writeFileSync(path.resolve(__dirname,'../../tmp/cpu-v9-isolation-smoke.json'),JSON.stringify(output,null,2));console.log('PASS',JSON.stringify(run.phases.map(p=>({mode:p.mode,completedFrames:p.completedFrames,sagittalWorker:p.sagittalWorker}))));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
