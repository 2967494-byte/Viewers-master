import DiagnosticControl from './DiagnosticControl';
import React, { useState, useEffect } from 'react';
export default function MemoryControl() {
  const [open, setOpen] = useState(false);
  const initial = Number(sessionStorage.getItem('orbital-cpu-budget-mib')) || 1536;
  const [budget, setBudget] = useState(initial);
  const [mode,setMode]=useState(sessionStorage.getItem('orbital-mpr-compute-v9')||'cpu');
  const [cacheEnabled,setCacheEnabled]=useState(sessionStorage.getItem('orbital-gpu-cache')!=='off');
  const [actual,setActual]=useState(''),[reason,setReason]=useState(''),[busy,setBusy]=useState(false);
  useEffect(()=>{
    const update=(e:any)=>{setActual(e.detail.mode.toUpperCase());setReason(e.detail.reason||'');};
    const progress=(e:any)=>{if(e.detail.type==='closed'){setActual('');setReason('');}};
    window.addEventListener('orbital:mpr-calculation',update);window.addEventListener('orbital:web-cpu-progress',progress);
    const last=(window as any).__orbitalWebCpu?.report?.().lastPlane;if(last)update({detail:last});
    return ()=>{window.removeEventListener('orbital:mpr-calculation',update);window.removeEventListener('orbital:web-cpu-progress',progress);};
  },[]);
  const change=async(value:string)=>{setBusy(true);try{const api=(window as any).__orbitalWebCpu;if(api)await api.setComputeMode(value);else sessionStorage.setItem('orbital-mpr-compute-v9',value);setMode(value);}finally{setBusy(false);}};
  const changeCache=async(enabled:boolean)=>{setBusy(true);try{const api=(window as any).__orbitalWebCpu;if(api)await api.setGpuCache(enabled);else sessionStorage.setItem('orbital-gpu-cache',enabled?'on':'off');setCacheEnabled(enabled);}finally{setBusy(false);}};
  return <div className="dental-tool-group">
    <button className="dental-header-tool" title={`CPU-расчёт · версия 9 · сейчас ${actual||'ожидание'}`} aria-label="Режим расчёта MPR" onClick={()=>setOpen(v=>!v)} style={{fontSize:12}}>{mode==='auto'?'Авто':'CPU'}</button>
    {open && <div className="dental-tool-menu" style={{right:0,left:'auto',minWidth:320,maxHeight:'calc(100vh - 150px)',overflowY:'auto'}}>
      <p style={{padding:10}}>CPU · версия 9. Срезы в исходном разрешении. Полная 3D-текстура для MPR не создаётся.</p>
      <DiagnosticControl/>
      <label style={{padding:10,display:'block'}}>Расчёт срезов
        <select aria-label="Расчёт срезов" disabled={busy} value={mode} onChange={e=>void change(e.target.value)} style={{display:'block',background:'#202630',color:'#fff',marginTop:8,padding:5}}>
          <option value="auto">Авто: GPU с резервным CPU</option><option value="cpu">Только CPU — сравнить отклик</option>
        </select>
      </label>
      <label style={{padding:10,display:'block'}}><input type="checkbox" aria-label="Кэш GPU" checked={cacheEnabled} disabled={busy} onChange={e=>void changeCache(e.target.checked)} /> Кэш GPU — до 48 МиБ</label>
      <p style={{padding:10,color:'#aeb8c6'}}>Кэш хранит исходные блоки для соседних положений. Его можно выключить для сравнения без повторной загрузки снимка. Рабочие текстуры MPR вместе с кэшем — до 64 МиБ; драйвер и череп используют дополнительную память.</p>
      <p style={{padding:10,color:'#aeb8c6'}}>GPU получает исходные 16-битные пиксели. Входные текстуры занимают 8 МиБ, плюс до 8 МиБ для выходного кадра; драйвер и 3D используют дополнительную память. Если ускорение недоступно, расчёт продолжится на CPU. Переключение не требует повторной загрузки.</p>
      {actual&&<p style={{padding:10}}>Последний MPR: {actual}{actual==='CPU'&&reason&&!['selected-cpu','small-frame'].includes(reason)?` · ${reason}`:''}</p>}
      <label style={{padding:10,display:'block'}}>Лимит вокселей для следующего открытия
        <select aria-label="Лимит памяти CPU" value={budget} onChange={e=>{const value=Number(e.target.value);sessionStorage.setItem('orbital-cpu-budget-mib',String(value));setBudget(value);}} style={{background:'#202630',color:'#fff',marginTop:8,padding:5}}>
          {[768,1024,1536,2048,3072].map(value=><option key={value} value={value}>{value} МиБ</option>)}
        </select>
      </label>
      <p style={{padding:10,color:'#aeb8c6'}}>Это лимит только исходных пикселей. Общая память браузера будет выше. Повышение лимита не уменьшает качество и может потребовать закрыть другие программы.</p>
    </div>}
  </div>;
}
