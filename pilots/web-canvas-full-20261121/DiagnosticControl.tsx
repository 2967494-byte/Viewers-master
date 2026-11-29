import React,{useEffect,useRef,useState} from 'react';
import { runIsolationComparison } from './diagnosticRun';

export default function DiagnosticControl(){
  const [single,setSingle]=useState(Boolean((window as any).__orbitalWebCpu?.report?.().isolatedSagittal)),[running,setRunning]=useState(false),[status,setStatus]=useState('');
  const cancel=useRef<AbortController>();
  useEffect(()=>{
    const changed=(e:any)=>{if(e.detail.type==='isolation-mode')setSingle(e.detail.enabled);if(e.detail.type==='closed')setSingle(false);};
    window.addEventListener('orbital:web-cpu-progress',changed);
    return ()=>{cancel.current?.abort();window.removeEventListener('orbital:web-cpu-progress',changed);};
  },[]);
  const isolate=async(enabled:boolean)=>{
    try{const api=(window as any).__orbitalWebCpu;if(!api?.ready)throw Error('Сначала откройте исследование');
      await api.setComputeMode('cpu');await api.setIsolation(enabled);setSingle(enabled);setStatus(enabled?'Остальные изображения приостановлены':'Все окна включены');
    }catch(e){setStatus(e.message);}
  };
  const run=async()=>{
    setRunning(true);cancel.current=new AbortController();
    try{await runIsolationComparison((window as any).__orbitalWebCpu,cancel.current.signal,setStatus);}
    catch(e){setStatus(e.name==='AbortError'?'Тест остановлен':e.message);}finally{setRunning(false);}
  };
  return <div style={{padding:10,borderTop:'1px solid #49505a'}}>
    <strong>Диагностика · версия 9</strong>
    <label style={{display:'block',marginTop:10}}><input aria-label="Только сагиттальное окно" type="checkbox" checked={single} disabled={running} onChange={e=>void isolate(e.target.checked)}/> Только сагиттальное окно</label>
    <p style={{color:'#aeb8c6'}}>Другие срезы и панорама сохраняют последний кадр и не пересчитываются. После выключения режим восстанавливается.</p>
    <button onClick={()=>void run()} disabled={running}>Сравнить одно и все окна</button>
    {running&&<button onClick={()=>cancel.current?.abort()}>Остановить тест</button>}
    <p role="status">{status}</p>
    <p style={{color:'#aeb8c6'}}>Тест сам перемещает срезы. Не двигайте оси до завершения, затем сохраните «Отчёт».</p>
  </div>;
}
