import React, { useCallback, useEffect, useState } from 'react';
import { vec3 } from 'gl-matrix';
import StudyLoadingScreen from './StudyLoadingScreen';
import RasterView from '../panorama/RasterView';
import { panoramaNavigationTarget } from '../panorama/panoramaNavigation';
import type { Point3, Curve, Raster } from '../panorama/reconstruction';
import { useAxesVisibility, setAxesVisible } from '../lib/pilotStubs';
import { CpuWorkerClient } from './CpuWorkerClient';
import CpuViewport, { type CpuTool, type CpuMeasurement } from './CpuViewport';
import {
  IDENTITY_BASIS,
  clampWorld,
  planeAxes,
  transform,
  type Basis,
  type CpuSeries,
  type PlaneId,
} from './cpuGeometry';
import { cpuMemoryBudget, cpuSources, loadCpuStudy, type CpuProgress } from './cpuStudyLoader';
import './CpuViewer.css';

type Panorama = { raster: Raster; curve: Curve; up: Point3; warning: string };

export default function CpuViewer() {
  const [files, setFiles] = useState<File[] | null>(null);
  const [series, setSeries] = useState<CpuSeries | null>(null);
  const [worker, setWorker] = useState<CpuWorkerClient | null>(null);
  const [revision, setRevision] = useState(0);
  const [progress, setProgress] = useState<CpuProgress>({
    text: 'Подготовка CPU-режима…',
    percent: 0,
  });
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [point, setPoint] = useState<Point3>([0, 0, 0]);
  const [basis, setBasis] = useState<Basis>(IDENTITY_BASIS);
  const [windowing, setWindowing] = useState({ center: 1000, width: 3000 });
  const [active, setActive] = useState<PlaneId>('axial');
  const [focus, setFocus] = useState<PlaneId | 'panorama' | null>(null);
  const [navigating, setNavigating] = useState(false);
  const [tool, setTool] = useState<CpuTool>('crosshair');
  const [measurements, setMeasurements] = useState<CpuMeasurement[]>([]);
  const [thickness, setThickness] = useState(0);
  const [projection, setProjection] = useState<'mean' | 'mip'>('mean');
  const [archPoints, setArchPoints] = useState<Point3[]>([]);
  const [panorama, setPanorama] = useState<Panorama | null>(null);
  const [panoramaBusy, setPanoramaBusy] = useState(false);
  const [panoramaProgress, setPanoramaProgress] = useState(0);
  const [panoramaError, setPanoramaError] = useState('');
  const axes = useAxesVisibility();
  const budgetMiB = (cpuMemoryBudget((navigator as any).deviceMemory) / (1024 * 1024)).toFixed(0);
  const loading = Boolean(files) && !series && !error;

  const chooseFiles = (value: File[]) => {
    if (value.length) {
      setError('');
      setFiles(value);
    }
  };

  const resetToPicker = () => {
    setFiles(null);
    setSeries(null);
    setWorker(null);
    setError('');
    setLoaded(false);
    setPanorama(null);
    setProgress({ text: 'Подготовка CPU-режима…', percent: 0 });
  };

  const buildPanorama = useCallback(
    async (client: CpuWorkerClient, points: Point3[] = [], up: Point3 = [0, 0, 1]) => {
      setPanoramaBusy(true);
      setPanoramaError('');
      setPanoramaProgress(0);
      try {
        const result = await client.request<Panorama>('panorama', { points, up }, [], percent => {
          setPanoramaProgress(percent);
        });
        setPanorama(result);
      } catch (failure: any) {
        if (failure?.name !== 'AbortError') setPanoramaError(failure.message || String(failure));
      } finally {
        setPanoramaBusy(false);
      }
    },
    []
  );

  useEffect(() => {
    if (!files) return;
    const controller = new AbortController();
    let client: CpuWorkerClient;
    setSeries(null);
    setError('');
    setLoaded(false);
    setNotice('');
    setPanorama(null);
    setPanoramaError('');
    setPanoramaBusy(false);
    setMeasurements([]);
    setArchPoints([]);
    setBasis(IDENTITY_BASIS);
    setThickness(0);
    setFocus(null);

    const report = (value: CpuProgress) => {
      if (!controller.signal.aborted) setProgress(value);
    };

    const run = async () => {
      try {
        client = new CpuWorkerClient();
        setWorker(client);
        const items = await cpuSources(files, controller.signal, report);
        await loadCpuStudy(
          items,
          client,
          controller.signal,
          report,
          value => {
            if (controller.signal.aborted) return;
            setSeries(value);
            setWindowing(value.window);
            setPoint(
              transform(
                value.geometry.indexToWorld,
                value.geometry.dimensions.map((n, axis) =>
                  axis === 2 ? Math.floor(n / 2) : (n - 1) / 2
                )
              )
            );
          },
          () => {
            if (!controller.signal.aborted) setRevision(v => v + 1);
          }
        );
        if (!controller.signal.aborted) {
          setLoaded(true);
          void buildPanorama(client);
        }
      } catch (failure: any) {
        if (failure?.name !== 'AbortError' && !controller.signal.aborted) {
          setError(failure.message || 'Не удалось загрузить исследование.');
          setSeries(null);
          client?.close();
        }
      }
    };
    void run();
    return () => {
      controller.abort();
      client?.close();
    };
  }, [files, buildPanorama]);

  useEffect(() => {
    (window as any).__orbitalCpuPilot = {
      getWorkerStats: () => worker?.request('stats', {}),
      getPoint: () => point,
      isLoaded: () => loaded,
    };
    return () => {
      delete (window as any).__orbitalCpuPilot;
    };
  }, [worker, point, loaded]);

  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (
        event.key !== 'Enter' ||
        event.repeat ||
        event.defaultPrevented ||
        (event.target as HTMLElement)?.closest(
          'input, textarea, select, button, [contenteditable="true"]'
        )
      )
        return;
      event.preventDefault();
      setAxesVisible(!axes);
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [axes]);

  const rotate = (id: PlaneId, angle: number) => {
    const normal = planeAxes(id, basis).normal;
    const radians = (angle * Math.PI) / 180;
    setBasis(
      basis.map(vector => {
        const d = vec3.dot(vector, normal);
        const crossed = vec3.cross(vec3.create(), normal, vector);
        return vector.map(
          (v, i) =>
            v * Math.cos(radians) +
            crossed[i] * Math.sin(radians) +
            normal[i] * d * (1 - Math.cos(radians))
        ) as Point3;
      }) as Basis
    );
    setArchPoints([]);
  };

  const showStudy = Boolean(series && worker);

  return (
    <div className="orbital-cpu">
      <div className="cpu-pilot-banner">
        Пилот Canvas/CPU · без 3D и имплантов · не production · бюджет ~{budgetMiB} МиБ
      </div>
      {(loading || error) && (
        <StudyLoadingScreen progress={progress} error={error || null} onBack={resetToPicker} />
      )}
      <header className="cpu-topbar">
        <button type="button" className="cpu-brand" onClick={resetToPicker}>
          ORBITAL 3D · CPU Pilot
        </button>
        <span className="cpu-badge" title="Срезы считает процессор. WebGL 2 не используется.">
          CPU · без 3D-текстуры
        </span>
        {showStudy && (
          <nav aria-label="Инструменты">
            {(
              [
                ['crosshair', 'Оси'],
                ['pan', 'Перемещение'],
                ['window', 'Яркость / контраст'],
                ['length', 'Линейка'],
              ] as const
            ).map(([id, name]) => (
              <button
                key={id}
                type="button"
                aria-pressed={tool === id}
                onClick={() => setTool(id)}
              >
                {name}
              </button>
            ))}
            <button type="button" aria-pressed={axes} onClick={() => setAxesVisible(!axes)}>
              {axes ? 'Скрыть оси' : 'Показать оси'}
            </button>
            <button type="button" onClick={() => setMeasurements([])}>
              Очистить линейки
            </button>
            <button type="button" onClick={resetToPicker}>
              Другая папка
            </button>
          </nav>
        )}
      </header>
      <p className="cpu-info">
        Dental core: MPR + панорама + измерения. First paint от середины серии. Без WebGL volume.
      </p>
      {!showStudy && !loading && !error && (
        <main className="cpu-welcome">
          <h1>Canvas / CPU MPR Pilot</h1>
          <p>Выберите локальную папку или файлы DICOM. Production OHIF не используется.</p>
          <label className="cpu-primary">
            Выбрать DICOM-файлы
            <input
              type="file"
              multiple
              onChange={event => chooseFiles(Array.from(event.target.files || []))}
            />
          </label>
          <label>
            Открыть папку
            <input
              type="file"
              multiple
              {...({ webkitdirectory: '', directory: '' } as any)}
              onChange={event => chooseFiles(Array.from(event.target.files || []))}
            />
          </label>
        </main>
      )}
      {showStudy && (
        <>
          <div className="cpu-settings">
            <span>
              {series.name} · {progress.text}
            </span>
            <label>
              Центр{' '}
              <input
                type="number"
                value={Math.round(windowing.center)}
                onChange={event => {
                  const center = Number(event.target.value);
                  if (Number.isFinite(center)) setWindowing(value => ({ ...value, center }));
                }}
              />
            </label>
            <label>
              Ширина{' '}
              <input
                type="number"
                min="1"
                value={Math.round(windowing.width)}
                onChange={event => {
                  const width = Number(event.target.value);
                  if (Number.isFinite(width) && width >= 1)
                    setWindowing(value => ({ ...value, width }));
                }}
              />
            </label>
            <label>
              Слой{' '}
              <select
                disabled={!loaded}
                value={thickness}
                onChange={event => setThickness(Number(event.target.value))}
              >
                {[0, 1, 3, 5, 10, 20].map(value => (
                  <option key={value} value={value}>
                    {value ? `${value} мм` : 'Один срез'}
                  </option>
                ))}
              </select>
            </label>
            {thickness > 0 && (
              <select
                value={projection}
                onChange={event => setProjection(event.target.value as 'mean' | 'mip')}
              >
                <option value="mean">Среднее</option>
                <option value="mip">MIP</option>
              </select>
            )}
            <button
              type="button"
              onClick={() => {
                setBasis(IDENTITY_BASIS);
                setPoint(series.geometry.center);
                setWindowing(series.window);
                setArchPoints([]);
              }}
            >
              Сбросить плоскости
            </button>
          </div>
          {notice && (
            <p className="cpu-notice" role="alert">
              {notice}
            </p>
          )}
          <main className={`cpu-grid ${focus ? 'has-focus' : ''}`}>
            {(['coronal', 'sagittal', 'axial'] as const).map(id => (
              <div
                key={id}
                className={`cpu-cell ${focus === id ? 'is-focused' : ''}`}
                hidden={Boolean(focus && focus !== id)}
              >
                <CpuViewport
                  id={id}
                  geometry={series.geometry}
                  worker={worker}
                  revision={revision}
                  point={point}
                  onPoint={setPoint}
                  basis={basis}
                  window={windowing}
                  setWindow={setWindowing}
                  tool={tool}
                  axes={axes}
                  active={active === id}
                  onActive={() => setActive(id)}
                  onFocus={() => setFocus(value => (value === id ? null : id))}
                  thickness={thickness}
                  projection={projection}
                  navigating={navigating}
                  onNavigating={setNavigating}
                  measurements={measurements}
                  onMeasure={value => setMeasurements(items => [...items, value])}
                  archPoints={archPoints}
                  onArchPoint={value => setArchPoints(points => [...points, value])}
                  onRotate={rotate}
                  onError={setNotice}
                />
              </div>
            ))}
            <section
              className={`cpu-cell cpu-panorama ${focus === 'panorama' ? 'is-focused' : ''}`}
              hidden={Boolean(focus && focus !== 'panorama')}
            >
              <header>
                <strong>Автопанорама</strong>
                <span>{panoramaBusy ? `${panoramaProgress}%` : 'CPU'}</span>
                <button
                  type="button"
                  disabled={!loaded || panoramaBusy}
                  onClick={() => {
                    setTool('crosshair');
                    void buildPanorama(worker, archPoints, planeAxes('axial', basis).normal);
                  }}
                >
                  {archPoints.length >= 3 ? 'Построить по дуге' : 'Перестроить'}
                </button>
                <button
                  type="button"
                  disabled={!loaded}
                  aria-pressed={tool === 'arch'}
                  onClick={() => {
                    setTool(value => (value === 'arch' ? 'crosshair' : 'arch'));
                    setArchPoints([]);
                  }}
                >
                  Задать дугу
                </button>
                <button
                  type="button"
                  onClick={() => setFocus(value => (value === 'panorama' ? null : 'panorama'))}
                >
                  ⛶
                </button>
              </header>
              <div className="cpu-panorama-body">
                {panorama ? (
                  <RasterView
                    raster={panorama.raster}
                    invert={series.geometry.invert}
                    range={{
                      lower: windowing.center - windowing.width / 2,
                      upper: windowing.center + windowing.width / 2,
                    }}
                    orientation={['R', 'L']}
                    label="Панорама CPU"
                    dragToPosition
                    onPosition={(fraction, vertical) => {
                      setNavigating(true);
                      const target = panoramaNavigationTarget(panorama, fraction, vertical, {
                        dimensions: series.geometry.dimensions,
                        imageData: {
                          worldToIndex: p => transform(series.geometry.worldToIndex, p),
                        },
                      });
                      if (target) setPoint(clampWorld(series.geometry, target));
                      window.setTimeout(() => setNavigating(false), 120);
                    }}
                  />
                ) : (
                  <p className="cpu-placeholder">
                    {!loaded
                      ? 'Панорама появится после загрузки серии.'
                      : panoramaBusy
                        ? `Построение панорамы: ${panoramaProgress}%`
                        : 'Панорама пока не построена.'}
                  </p>
                )}
              </div>
              {(panoramaError || panorama?.warning || tool === 'arch') && (
                <p className="cpu-notice" role="status">
                  {tool === 'arch'
                    ? `Отметьте дугу на аксиальном срезе (минимум 3 точки). Сейчас: ${archPoints.length}.`
                    : panoramaError || panorama?.warning}
                </p>
              )}
            </section>
          </main>
          <footer className="cpu-status">
            <span>
              {loaded
                ? 'Серия загружена полностью'
                : 'Серия ещё загружается: незагруженные участки не отображаются'}
            </span>
            <span>Колесо — срезы · Enter — оси · без 3D/имплантов</span>
          </footer>
        </>
      )}
    </div>
  );
}
