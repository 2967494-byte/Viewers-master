const ids=['mpr-coronal','mpr-sagittal','mpr-axial'];
const sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms));
const summary=(values:number[])=>{
  const a=values.filter(Number.isFinite).sort((x,y)=>x-y);
  return a.length?{count:a.length,medianMs:a[Math.floor(a.length/2)],p95Ms:a[Math.min(a.length-1,Math.floor(a.length*.95))]}:null;
};

/** Same completed-frame trajectory in both modes. Measures throughput/latency,
 * not FPS under unrestricted mouse input or system RAM/paging counters. */
export async function runIsolationComparison(api:any,signal:AbortSignal,onProgress:(s:string)=>void){
  const services=(window as any).services,engine=services?.cornerstoneViewportService?.getRenderingEngine();
  const views=ids.map(id=>engine?.getViewport(id));
  if(!api?.ready||views.some(v=>!v))throw Error('Сначала дождитесь открытия трёх срезов');
  if(document.body.classList.contains('manual-panorama-active'))throw Error('Закройте редактор панорамы перед тестом');
  if(api.diagnosticRunning)throw Error('Тест уже выполняется');
  const initial=api.report(),cameras=views.map(v=>JSON.parse(JSON.stringify(v.getCamera())));
  const cancelled=()=>{if(signal.aborted||!api.ready)throw new DOMException('Тест остановлен','AbortError');};
  const wait=async(test:()=>boolean,timeout=20000)=>{
    const start=performance.now();while(!test()){cancelled();if(performance.now()-start>timeout)throw Error('Истекло время ожидания кадра');await sleep(25);}
  };
  const ready=(single:boolean)=>(single?[views[1]]:views).every(v=>v.isSourcePlaneReady());
  const idle=()=>!api.getQueueState?.().running&&!api.getQueueState?.().pending&&api.inFlight===0;
  const m=api.manifest,steps=12,warmup=2;
  const vector=[0,1,2].map(k=>m.direction[k]*m.spacing[0]+.5*m.direction[3+k]*m.spacing[1]+.5*m.direction[6+k]*m.spacing[2]);
  const run:any={startedAt:new Date().toISOString(),sourceDimensions:m.dimensions,computeMode:'cpu',steps,warmup,
    trajectory:'translate-all-focal-points-v1',pollIntervalMs:25,order:initial.diagnosticRuns.length%2?['single','all']:['all','single'],phases:[],complete:false,
    notes:'12 completed-frame translations plus 2 warmup steps per phase; same world-space path. Previous pixels remain in paused panes. Browser cannot report Windows free RAM, CPU utilisation, hard faults or disk activity.'};
  api.diagnosticRunning=true;api.diagnosticRunRecord(run);
  try{
    await api.setComputeMode('cpu');
    for(const phase of run.order){
      const single=phase==='single';onProgress(single?'Подготовка одного окна…':'Подготовка всех окон…');
      await api.setIsolation(single);
      await wait(()=>ready(single)&&idle(),60000);
      const record:any={mode:phase,steps:[],calculations:[],suppressedStart:api.report().diagnosticSuppressed};
      run.phases.push(record);let beginning=api.nowMs();
      for(let i=0;i<steps+warmup;i++){
        cancelled();if(api.report().computeMode!=='cpu')throw Error('Режим расчёта изменён: тест остановлен');
        onProgress(`${single?'Одно окно':'Все окна'}: ${Math.max(0,i-warmup+1)} / ${steps}`);
        if(i===warmup)beginning=api.nowMs();
        const before=views.map(v=>v.getCurrentImageId()),start=performance.now(),offset=i-warmup-steps/2;
        views.forEach((v,index)=>v.setCamera({
          focalPoint:cameras[index].focalPoint.map((x,k)=>x+offset*vector[k]),
          position:cameras[index].position.map((x,k)=>x+offset*vector[k]),
        }));
        await wait(()=>ready(single)&&idle()&&(single?[1]:[0,1,2]).every(index=>views[index].getCurrentImageId()!==before[index]));
        if(i>=warmup)record.steps.push({index:i-warmup,completedFrameMs:performance.now()-start,atMs:api.nowMs()});
      }
      record.endedAtMs=api.nowMs();record.startedAtMs=beginning;
      record.calculations=api.report().performance.recentCalculations.filter(c=>c.atMs>=beginning&&c.atMs<=record.endedAtMs);
      record.completedFrames=summary(record.steps.map(s=>s.completedFrameMs));
      record.sagittalWorker=summary(record.calculations.filter(c=>c.viewportId==='mpr-sagittal').map(c=>c.workerMs));
      record.suppressed=api.report().diagnosticSuppressed-record.suppressedStart;
    }
    run.complete=true;onProgress('Тест завершён. Сохраните отчёт');
  }catch(error){run.error=error.name==='AbortError'?'cancelled':error.message;throw error;}
  finally{
    if(api.ready){
      await api.setIsolation(initial.isolatedSagittal).catch(()=>{});
      views.forEach((v,i)=>{try{v.setCamera(cameras[i]);}catch{}});
      await api.setComputeMode(initial.computeMode).catch(()=>{});
    }
    api.diagnosticRunning=false;api.diagnosticRunRecord(run,true);
  }
  return run;
}
