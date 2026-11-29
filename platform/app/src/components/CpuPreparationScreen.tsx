import React, {useEffect,useState} from 'react';
import {CPU_PREPARATION_EVENT,getCpuPreparationDiagnostics} from '@ohif/core/src/constants/orbitalCpuPreparation';
import './CpuPreparationScreen.css';
import {returnToPatientCard} from '@ohif/core/src/constants/orbitalPatientReturn';
const remaining=(seconds:number)=>seconds<60?`Осталось около ${Math.max(5,Math.ceil(seconds/5)*5)} сек`:`Осталось около ${Math.ceil(seconds/60)} мин`;
export default function CpuPreparationScreen({transition=false,showPreparingOverlay=true}:{transition?:boolean;showPreparingOverlay?:boolean}){
  const [progress,setProgress]=useState(()=>getCpuPreparationDiagnostics()?.ui());
  useEffect(()=>{const update=()=>setProgress(getCpuPreparationDiagnostics()?.ui());
    window.addEventListener(CPU_PREPARATION_EVENT,update);const timer=setInterval(update,1000);update();
    return ()=>{window.removeEventListener(CPU_PREPARATION_EVENT,update);clearInterval(timer);};},[]);
  if(!transition&&progress?.state==='error')return <div className="orbital-preparation" role="status"><div className="orbital-preparation-card">
    <div className="orbital-preparation-brand">ORBITAL 3D</div><h1 style={{marginTop:32}}>Не удалось подготовить исследование</h1>
    <p>Попробуйте открыть снимок заново. Если это повторится, обратитесь в поддержку.</p>
    <div className="orbital-preparation-buttons"><button onClick={()=>location.reload()}>Открыть заново</button><button onClick={()=>{if(!returnToPatientCard())location.assign('/');}}>Вернуться в кабинет</button></div>
  </div></div>;
  if(!transition&&(!showPreparingOverlay||progress?.state!=='preparing'))return null;
  const total=transition?0:progress?.total||0,loaded=transition?0:progress?.loaded||0;
  const percent=total?Math.min(100,Math.floor(100*loaded/total)):0;
  return <div className="orbital-preparation" role="status" aria-live="polite">
    <div className="orbital-preparation-card">
      <div className="orbital-preparation-brand">ORBITAL 3D</div>
      <div className="orbital-preparation-symbol" aria-hidden="true">◇</div>
      <h1>Подготовка исследования</h1>
      <p>Готовим снимок к просмотру</p>
      <div className="orbital-preparation-details"><span>{total?`${loaded} из ${total} срезов`:'Подготовка отображения'}</span><strong>{total?`${percent}%`:''}</strong></div>
      <div className={'orbital-preparation-track'+(!total?' orbital-preparation-indeterminate':'')} role="progressbar" aria-label="Подготовка исследования" aria-valuemin={0} aria-valuemax={100} aria-valuenow={total?percent:undefined}><i style={total?{width:percent+'%'}:undefined}/></div>
      <div className="orbital-preparation-eta">{!transition&&progress?.etaSeconds!=null?remaining(progress.etaSeconds):'Оцениваем оставшееся время…'}</div>
      <small>Исследование откроется автоматически</small>
    </div>
  </div>;
}
