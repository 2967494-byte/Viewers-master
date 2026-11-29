import React, { useEffect, useRef, useState } from 'react';
import * as core from '@cornerstonejs/core';
import { annotation, Enums as ToolEnums } from '@cornerstonejs/tools';
import vtkGenericRenderWindow from '@kitware/vtk.js/Rendering/Misc/GenericRenderWindow';
import vtkImageData from '@kitware/vtk.js/Common/DataModel/ImageData';
import vtkDataArray from '@kitware/vtk.js/Common/Core/DataArray';
import vtkVolume from '@kitware/vtk.js/Rendering/Core/Volume';
import vtkVolumeMapper from '@kitware/vtk.js/Rendering/Core/VolumeMapper';
import vtkColorTransferFunction from '@kitware/vtk.js/Rendering/Core/ColorTransferFunction';
import vtkPiecewiseFunction from '@kitware/vtk.js/Common/DataModel/PiecewiseFunction';
import vtkActor from '@kitware/vtk.js/Rendering/Core/Actor';
import vtkMapper from '@kitware/vtk.js/Rendering/Core/Mapper';
import vtkCylinderSource from '@kitware/vtk.js/Filters/Sources/CylinderSource';
import vtkPolyData from '@kitware/vtk.js/Common/DataModel/PolyData';
import vtkTubeFilter from '@kitware/vtk.js/Filters/General/TubeFilter';
import { implantMatrix } from '../../extensions/cornerstone/src/tools/implantGeometry';
import { dentalPath } from '../../extensions/cornerstone/src/tools/dentalGeometry';
import { getWebCpuBackend } from './cpuBackend';
import './full.css';

function downloadReport() {
  const report = (window as any).__orbitalWebCpu?.report?.() || { status: 'not-ready' };
  const url = URL.createObjectURL(new Blob([JSON.stringify({ ...report, userAgent: navigator.userAgent }, null, 2)], { type: 'application/json' }));
  const a = document.createElement('a'); a.href = url; a.download = 'orbital-web-cpu-diagnostics.json'; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** A separate optional WebGL scene. Closing it releases its scalar and texture copies. */
function Skull({ onClose }: { onClose: () => void }) {
  const host = useRef<HTMLDivElement>(null), scene = useRef<any>();
  const [budget, setBudget] = useState(64), [threshold, setThreshold] = useState(350);
  const [status, setStatus] = useState(''), [error, setError] = useState('');
  useEffect(() => {
    const backend = getWebCpuBackend(); if (!backend?.ready) { setError('Дождитесь полной загрузки исследования'); return; }
    let disposed = false, cleanup = () => {};
    setStatus('Подготовка 3D…'); setError('');
    void backend.request('volume3d', { maxBytes: budget * 1024 ** 2, original: budget === 2048 }, [], p => !disposed && setStatus(`Подготовка 3D: ${p}%`)).then(result => {
      if (disposed) return;
      const allocated: any[] = [];
      const own = <T,>(object: T): T => { allocated.push(object); return object; };
      cleanup = () => { scene.current = null; allocated.reverse().forEach(o => { try { o.delete?.(); } catch {} }); };
      try {
        const view = own(vtkGenericRenderWindow.newInstance({ background: [0, 0, 0] }));
        view.setContainer(host.current); view.resize();
        const image = own(vtkImageData.newInstance());
        image.setDimensions(...result.dimensions);
        image.setOrigin(...backend.manifest.origin);
        image.setSpacing(...backend.manifest.spacing.map((v, i) => v * result.strides[i]));
        image.setDirection(backend.manifest.direction);
        image.getPointData().setScalars(own(vtkDataArray.newInstance({ name: 'Density', values: result.values, numberOfComponents: 1 })));
        const mapper = own(vtkVolumeMapper.newInstance()); mapper.setInputData(image);
        mapper.setSampleDistance(Math.min(...image.getSpacing()) * 0.8);
        const volume = own(vtkVolume.newInstance()); volume.setMapper(mapper);
        const color = own(vtkColorTransferFunction.newInstance());
        color.addRGBPoint(-1000, 0, 0, 0); color.addRGBPoint(200, 0.45, 0.23, 0.1);
        color.addRGBPoint(800, 0.88, 0.67, 0.42); color.addRGBPoint(2000, 1, 0.96, 0.86); color.addRGBPoint(5000, 1, 1, 1);
        const opacity = own(vtkPiecewiseFunction.newInstance());
        volume.getProperty().setRGBTransferFunction(0, color); volume.getProperty().setScalarOpacity(0, opacity);
        volume.getProperty().setInterpolationTypeToLinear(); volume.getProperty().setShade(true);
        volume.getProperty().setAmbient(0.3); volume.getProperty().setDiffuse(0.7); volume.getProperty().setSpecular(0.2);
        const renderer = view.getRenderer(), renderWindow = view.getRenderWindow();
        renderer.addVolume(volume);
        const bounds = image.getBounds(), center = [0,1,2].map(i => (bounds[i*2]+bounds[i*2+1])/2);
        renderer.getActiveCamera().setPosition(center[0], center[1] - 600, center[2]);
        renderer.getActiveCamera().setFocalPoint(...center); renderer.getActiveCamera().setViewUp(0,0,1);
        renderer.resetCamera();
        const implantActors = new Map<string, any>();
        const canalActors = new Map<string, any>();
        const removeCanal = id => { const entry=canalActors.get(id);if(!entry)return;renderer.removeActor(entry.actor);entry.objects.forEach(o=>o.delete());canalActors.delete(id); };
        const syncImplants = () => {
          if (disposed) return;
          const source = (window as any).services?.cornerstoneViewportService?.getRenderingEngine()?.getViewport('mpr-axial');
          if (!source) return;
          const items = annotation.state.getAnnotations('DentalImplant', source.element) || [], live = new Set();
          for (const item of items) {
            if (item.metadata?.dentalVolumeId !== source.getSourceVolumeIdentity?.() || item.data?.visible === false || !annotation.visibility.isAnnotationVisible(item.annotationUID)) continue;
            const points = item.data?.handles?.points; if (points?.length !== 2) continue;
            live.add(item.annotationUID);
            let entry = implantActors.get(item.annotationUID);
            if (!entry) {
              const cylinder = vtkCylinderSource.newInstance({ radius: 0.5, height: 1, resolution: 36, capping: true });
              const mapping = vtkMapper.newInstance(); mapping.setInputConnection(cylinder.getOutputPort());
              const actor = vtkActor.newInstance(); actor.setMapper(mapping); actor.getProperty().setColor(1,0.85,0.1);
              renderer.addActor(actor); entry = { actor, mapping, cylinder }; implantActors.set(item.annotationUID, entry);
            }
            const matrix = implantMatrix(points[0], points[1], item.data.implant?.dimensions?.diameter || 4);
            if (matrix) entry.actor.setUserMatrix(matrix);
          }
          for (const [id, e] of implantActors) if (!live.has(id)) { renderer.removeActor(e.actor); e.actor.delete(); e.mapping.delete(); e.cylinder.delete(); implantActors.delete(id); }
          const canals=annotation.state.getAnnotations('DentalCanal',source.element)||[],liveCanals=new Set();
          for(const item of canals){
            if(item.metadata?.dentalSourceIdentity!==source.getSourceVolumeIdentity?.() || !annotation.visibility.isAnnotationVisible(item.annotationUID))continue;
            const path=dentalPath(item.data?.handles?.points||[],true);if(path.length<2)continue;
            const id=item.annotationUID,signature=JSON.stringify([path,item.data.radius]);liveCanals.add(id);
            if(canalActors.get(id)?.signature===signature)continue;removeCanal(id);
            const poly=vtkPolyData.newInstance();poly.getPoints().setData(Float32Array.from(path.flat()),3);poly.getLines().setData(Uint32Array.from([path.length,...path.map((_,i)=>i)]));
            const tube=vtkTubeFilter.newInstance({radius:item.data.radius||1,numberOfSides:16,capping:true});tube.setInputData(poly);
            const mapping=vtkMapper.newInstance();mapping.setInputConnection(tube.getOutputPort());mapping.setScalarVisibility(false);
            const actor=vtkActor.newInstance();actor.setMapper(mapping);actor.getProperty().setColor(1,.3,.25);renderer.addActor(actor);
            canalActors.set(id,{signature,actor,objects:[actor,mapping,tube,poly]});
          }
          for(const id of canalActors.keys())if(!liveCanals.has(id))removeCanal(id);
          if(host.current){host.current.dataset.implantCount=String(implantActors.size);host.current.dataset.canalCount=String(canalActors.size);}
          renderWindow.render();
        };
        const names = [ToolEnums.Events.ANNOTATION_ADDED, ToolEnums.Events.ANNOTATION_MODIFIED, ToolEnums.Events.ANNOTATION_REMOVED, ToolEnums.Events.ANNOTATION_VISIBILITY_CHANGE].filter(Boolean);
        names.forEach(name => core.eventTarget.addEventListener(name, syncImplants)); window.addEventListener('orbital:implant-updated', syncImplants);
        const resize = new ResizeObserver(() => { if (!disposed) view.resize(); }); resize.observe(host.current);
        const lost = (event: Event) => { event.preventDefault(); setError('3D остановлено: графический ресурс недоступен. Закройте 3D и продолжайте работу со срезами.'); };
        host.current.addEventListener('webglcontextlost', lost, true);
        const previous = cleanup;
        cleanup = () => {
          resize.disconnect(); names.forEach(name => core.eventTarget.removeEventListener(name, syncImplants)); window.removeEventListener('orbital:implant-updated', syncImplants);
          host.current?.removeEventListener('webglcontextlost', lost, true);
          for (const e of implantActors.values()) { renderer.removeActor(e.actor); e.actor.delete(); e.mapping.delete(); e.cylinder.delete(); }
          for(const id of [...canalActors.keys()])removeCanal(id);
          view.setContainer(null); previous();
        };
        scene.current = { opacity, renderWindow, mapper, image, renderer };
        backend.record('3d-ready', { displayBytes: result.values.byteLength, dimensions: result.dimensions, factor: result.factor });
        opacity.addPoint(-32768, 0); opacity.addPoint(349,0); opacity.addPoint(500,0.15); opacity.addPoint(2500,0.9);
        syncImplants(); setStatus(`3D ${result.dimensions.join('×')} · ${Math.round(result.values.byteLength / 1024 ** 2)} МиБ · MPR в исходном разрешении`);
      } catch (failure) { cleanup(); setError(failure.message || String(failure)); }
    }).catch(failure => { if (!disposed && failure.name !== 'AbortError') setError(failure.message); });
    return () => { disposed = true; void backend.request('cancel3d', {}).catch(() => {}); cleanup(); backend.record('3d-closed'); };
  }, [budget]);
  useEffect(() => {
    const s = scene.current; if (!s) return;
    s.opacity.removeAllPoints(); s.opacity.addPoint(-32768,0); s.opacity.addPoint(threshold,0); s.opacity.addPoint(threshold+150,0.15); s.opacity.addPoint(threshold+1500,0.9); s.renderWindow.render();
  }, [threshold, status]);
  return <div className="web-cpu-skull">
    <div className="web-cpu-skull-toolbar">
      <strong>3D</strong><select aria-label="Бюджет 3D" value={budget} onChange={e=>{const value=Number(e.target.value); if(value!==2048 || window.confirm('Исходная 3D-модель создаст дополнительную копию объёма в оперативной и видеопамяти. На компьютере с 4 ГБ памяти лучше оставить ограниченный бюджет 3D. Продолжить?'))setBudget(value);}}>
        <option value={32}>3D: до 32 МиБ</option><option value={64}>3D: до 64 МиБ</option><option value={128}>3D: до 128 МиБ</option><option value={2048}>3D: исходное разрешение (много памяти)</option>
      </select>
      <label>Порог <input aria-label="Порог кости" type="range" min="0" max="2500" value={threshold} onChange={e=>setThreshold(Number(e.target.value))}/></label>
      <button onClick={()=>{scene.current?.renderer.resetCamera(); scene.current?.renderWindow.render();}}>Вписать</button>
      <button onClick={onClose}>Панорама</button>
    </div>
    <div ref={host} className="web-cpu-skull-canvas" />
    <p role="status">{error || status}</p>
  </div>;
}

export default function WebCpuTools() {
  const [progress, setProgress] = useState<any>(null), [show, setShow] = useState(false), [editor, setEditor] = useState(false);
  const [isolated,setIsolated]=useState(false),[diagnostic,setDiagnostic]=useState(false);
  const [sourceOpen, setSourceOpen] = useState(()=>Boolean(getWebCpuBackend()?.ready));
  useEffect(() => {
    const changed = e => { if(e.detail.type==='isolation-mode'){setIsolated(e.detail.enabled);if(e.detail.enabled)setShow(false);}if(e.detail.type==='diagnostic-run-start'){setDiagnostic(true);setShow(false);}if(e.detail.type==='diagnostic-run-end')setDiagnostic(false);if(e.detail.type==='closed'){setIsolated(false);setDiagnostic(false);} if(['loading','ready','error','closed'].includes(e.detail.type))setProgress(e.detail); if(e.detail.type==='ready')setSourceOpen(true); if(e.detail.type==='loading'||e.detail.type==='closed'){setSourceOpen(false);setShow(false);} };
    const observe = new MutationObserver(() => setEditor(document.body.classList.contains('manual-panorama-active')));
    observe.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    window.addEventListener('orbital:web-cpu-progress', changed);
    return () => { window.removeEventListener('orbital:web-cpu-progress', changed); observe.disconnect(); };
  }, []);
  return <>
    {isolated&&<div className="web-cpu-isolation-banner">Диагностика: обновляется только сагиттальное окно. Остальные изображения приостановлены.</div>}
    {progress?.type === 'loading' && (progress.progressive ? <div className="web-cpu-loading web-cpu-loading-compact" role="status">
      <strong>Загрузка слоёв · {progress.loaded} / {progress.total} ({Math.round((progress.loaded / Math.max(1, progress.total)) * 100)}%)</strong>
      <progress max={progress.total} value={progress.loaded}/>
    </div> : <div className="web-cpu-loading" role="status">
      <strong>Подготовка исследования · CPU</strong>
      <progress max={progress.total} value={progress.loaded}/><span>{progress.loaded} / {progress.total}</span>
      <small>Исходное разрешение · без полной 3D-текстуры</small>
    </div>)}
    <div className="web-cpu-actions">
      <button onClick={downloadReport}>Отчёт</button>
      <button disabled={!sourceOpen||isolated||diagnostic} onClick={()=>setShow(v=>!v)}>{show ? 'Панорама' : 'Череп 3D'}</button>
    </div>
    {sourceOpen && (show || editor) && <Skull onClose={()=>setShow(false)} />}
  </>;
}
