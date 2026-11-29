import type { WebContents } from 'electron';
import { legacyDiagnostic } from './legacyNativeDiagnostics';

/** Terminal teardown: a closed viewer is never reused by another study. */
export async function shutdownLegacyViewer(wc: WebContents): Promise<void> {
  if (wc.isDestroyed()) return;
  const started=Date.now();
  legacyDiagnostic('viewer-close-start');
  const cleanup=wc.executeJavaScript(`(() => {
    const core=window.cornerstone;
    if (!core) return {ready:false};
    const safely=fn=>{try{fn();}catch{}};
    const before=core.cache?.getCacheSize?.();
    core.cache?.getVolumes?.().forEach(volume=>safely(()=>volume.cancelLoading?.()));
    safely(()=>core.imageLoadPoolManager?.destroy?.());
    safely(()=>core.imageRetrievalPoolManager?.destroy?.());
    safely(()=>core.getWebWorkerManager?.().terminate('dicomImageLoader'));
    safely(()=>core.getWebWorkerManager?.().terminate('compute'));
    core.getRenderingEngines?.().forEach(engine=>safely(()=>engine.destroy()));
    safely(()=>core.cache?.purgeCache?.());
    return {ready:true,cacheBefore:before,cacheAfter:core.cache?.getCacheSize?.()};
  })()`).then(stats=>({status:'completed',...stats}),()=>({status:'failed'}));
  let timer:ReturnType<typeof setTimeout>|undefined;
  const result=await Promise.race([cleanup,new Promise<{status:string}>(resolve=>{timer=setTimeout(()=>resolve({status:'timed-out'}),1000);})]);
  if(timer)clearTimeout(timer);
  legacyDiagnostic('viewer-close-cleanup',result);
  if(!wc.isDestroyed()) {
    let destroyTimer:ReturnType<typeof setTimeout>|undefined;
    const destroyed=new Promise<void>((resolve,reject)=>{
      wc.once('destroyed',()=>resolve());
      destroyTimer=setTimeout(()=>reject(Error('Не удалось завершить предыдущий просмотрщик')),3000);
    });
    wc.stop();
    // Unlike close(), destroy() cannot be vetoed by beforeunload or wait on a
    // renderer that is stalled in its graphics driver. Electron 22 supports it.
    const target=wc as unknown as {destroy:()=>void};
    try {target.destroy();await destroyed;}
    finally {if(destroyTimer)clearTimeout(destroyTimer);}
  }
  if(!wc.isDestroyed())throw Error('Не удалось завершить предыдущий просмотрщик');
  legacyDiagnostic('viewer-close-complete',{durationMs:Date.now()-started,destroyed:true});
}
