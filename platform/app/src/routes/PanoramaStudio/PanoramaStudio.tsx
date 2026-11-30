import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import {
  buildCurve,
  curveFrame,
  detectDentalArch,
  distance,
  movePointInArchPlane,
  reconstructPanorama,
  reconstructSingleSection,
  type Point3,
  type Raster,
} from '@ohif/extension-cornerstone/panorama';
import { s3FileService } from '../../utils/S3FileService';
import { validateViewerLaunch } from '../../utils/viewerLaunch';
import StudyLoadingScreen from '../../components/StudyLoadingScreen/StudyLoadingScreen';
import {
  loadCompressedPanoramaVolume,
  retryTransient,
  type LoadedPanoramaVolume,
} from './volumeLoader';
import {
  exportCleanPanoramaPng,
  normalizeCropRect,
  renderPanoramaPixels,
  type PanoramaCropRect,
  type VoiRange,
} from './exportPanoramaPng';
import { isManualPanoramaRequested, resolvePanoramaEditorUrl } from './resolveUrlHelper';
import {
  computeArchHandles,
  computeThicknessEnvelope,
  fitSmoothHorseshoeArch,
  isSymmetricSingleApexArch9,
  scaleArchWidth,
  scaleArchWidthAndDepth,
  translateArch,
} from './archManipulator';
import './PanoramaStudio.css';

type EditorMetadata = {
  studyId: number;
  patientName: string;
  studyDate: string;
  saveUrl: string;
  returnUrl: string;
  csrfToken: string;
  savedParams?: Record<string, any>;
};

type CanvasBox = {
  width: number;
  height: number;
  left: number;
  top: number;
  scale: number;
};

function isValidArchPoints(raw: unknown): raw is Point3[] {
  return (
    Array.isArray(raw) &&
    raw.length >= 3 &&
    raw.every(
      p =>
        Array.isArray(p) &&
        p.length >= 3 &&
        Number.isFinite(Number(p[0])) &&
        Number.isFinite(Number(p[1])) &&
        Number.isFinite(Number(p[2]))
    )
  );
}

function drawGrayscaleToCanvas(
  canvas: HTMLCanvasElement,
  pixels: Uint8ClampedArray,
  srcWidth: number,
  srcHeight: number,
  zoom = 1
): CanvasBox | null {
  const rect = canvas.getBoundingClientRect();
  const viewW = rect.width;
  const viewH = rect.height;
  if (!viewW || !viewH || !srcWidth || !srcHeight) return null;

  const dpr = window.devicePixelRatio || 1;
  const targetW = Math.max(1, Math.round(viewW * dpr));
  const targetH = Math.max(1, Math.round(viewH * dpr));
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }

  const off = document.createElement('canvas');
  off.width = srcWidth;
  off.height = srcHeight;
  const offCtx = off.getContext('2d');
  if (!offCtx) return null;
  const imgData = offCtx.createImageData(srcWidth, srcHeight);
  for (let i = 0; i < pixels.length; i++) {
    const v = pixels[i];
    const idx = i * 4;
    imgData.data[idx] = v;
    imgData.data[idx + 1] = v;
    imgData.data[idx + 2] = v;
    imgData.data[idx + 3] = 255;
  }
  offCtx.putImageData(imgData, 0, 0);

  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, viewW, viewH);

  const scale = Math.min(viewW / srcWidth, viewH / srcHeight) * zoom;
  const drawW = srcWidth * scale;
  const drawH = srcHeight * scale;
  const left = (viewW - drawW) / 2;
  const top = (viewH - drawH) / 2;

  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(off, left, top, drawW, drawH);

  return { width: viewW, height: viewH, left, top, scale };
}

const PanoramaStudio: React.FC = () => {
  const { token } = useParams<{ token: string }>();
  const config = (window as any).config || {};

  const [loadState, setLoadState] = useState<{ text: string; percent: number; error: string | null }>({
    text: 'Проверяем доступ к исследованию…',
    percent: 0,
    error: null,
  });
  const [accessGranted, setAccessGranted] = useState(false);
  const [archReady, setArchReady] = useState(false);
  const [initialPanoDone, setInitialPanoDone] = useState(false);
  const [volume, setVolume] = useState<LoadedPanoramaVolume | null>(null);
  const [editorMeta, setEditorMeta] = useState<EditorMetadata | null>(null);

  const [points, setPoints] = useState<Point3[]>([]);
  const [drawingMode, setDrawingMode] = useState(false);
  const [drawingBackup, setDrawingBackup] = useState<{
    points: Point3[];
    coverageWarning: string;
  } | null>(null);
  const [archEditMode, setArchEditMode] = useState<'whole' | 'points'>('whole');
  const [editingPoint, setEditingPoint] = useState(false);
  const [coverageWarning, setCoverageWarning] = useState('');

  const [sliceIndex, setSliceIndex] = useState(0);
  const [axialZoom, setAxialZoom] = useState(1.1);
  const [centerMm, setCenterMm] = useState(0);

  const [thickness, setThickness] = useState(20);
  const [heightMm, setHeightMm] = useState(100);
  const [mipBlend, setMipBlend] = useState(0.05);
  const [sharpness, setSharpness] = useState(7);
  const [range, setRange] = useState<VoiRange>({ lower: -500, upper: 2500 });

  const [panorama, setPanorama] = useState<Raster | null>(null);
  const [panoProgress, setPanoProgress] = useState(0);
  const [panoBusy, setPanoBusy] = useState(false);
  const [sectionRaster, setSectionRaster] = useState<Raster | null>(null);
  const [rebuildNonce, setRebuildNonce] = useState(0);
  const [archBusy, setArchBusy] = useState(false);

  const [cropMode, setCropMode] = useState(false);
  const [cropRect, setCropRect] = useState<PanoramaCropRect | null>(null);
  const [cropDragStart, setCropDragStart] = useState<[number, number] | null>(null);

  const [saving, setSaving] = useState(false);
  const [saveToast, setSaveToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const axialCanvasRef = useRef<HTMLCanvasElement>(null);
  const axialSvgRef = useRef<SVGSVGElement>(null);
  const sectionCanvasRef = useRef<HTMLCanvasElement>(null);
  const panoCanvasRef = useRef<HTMLCanvasElement>(null);
  const [axialBox, setAxialBox] = useState<CanvasBox | null>(null);
  const [panoBox, setPanoBox] = useState<CanvasBox | null>(null);
  const panoGeneration = useRef(0);
  const sectionGeneration = useRef(0);
  const draggingRef = useRef<{
    pointerId: number;
    move: (e: PointerEvent) => void;
    finish: () => void;
  } | null>(null);

  const curve = useMemo(() => {
    try {
      return buildCurve(points, { preview: drawingMode });
    } catch {
      return null;
    }
  }, [points, drawingMode]);

  // 1. Resolve token -> load compressed volume -> initialize arch
  useEffect(() => {
    const controller = new AbortController();
    s3FileService.clearStudyAccess();
    setVolume(null);
    setAccessGranted(false);
    setArchReady(false);
    setInitialPanoDone(false);
    setDrawingBackup(null);
    setLoadState({ text: 'Проверяем доступ к исследованию…', percent: 0, error: null });

    const run = async () => {
      try {
        if (!token) throw new Error('Не указан токен редактора панорам.');
        const url = resolvePanoramaEditorUrl(config, token);
        const payload = await retryTransient(
          async () => {
            const resp = await fetch(url, {
              credentials: 'include',
              signal: controller.signal,
              referrerPolicy: 'no-referrer',
              cache: 'no-store',
              headers: { Accept: 'application/json' },
            });
            if (!resp.ok) {
              let serverMsg = '';
              try {
                serverMsg = (await resp.json())?.message || '';
              } catch {
                // ignore
              }
              const httpErr: any = new Error(serverMsg || `Ошибка доступа к исследованию (${resp.status}).`);
              httpErr.status = resp.status;
              httpErr.retryable = resp.status >= 500 || resp.status === 408 || resp.status === 429;
              throw httpErr;
            }
            return resp.json();
          },
          { signal: controller.signal }
        );
        const launch = validateViewerLaunch(payload);
        if (controller.signal.aborted) return;

        const ed: EditorMetadata = payload.editor;
        if (!ed || !ed.saveUrl) throw new Error('В ответе сервера отсутствуют метаданные редактора.');
        setEditorMeta(ed);
        setAccessGranted(true);
        setLoadState({ text: 'Подготовка к загрузке срезов…', percent: 5, error: null });

        s3FileService.setStudyAccess(launch.s3Prefix, launch.access.resources, launch.access.expiresAt);
        const loadedVol = await loadCompressedPanoramaVolume(launch.s3Prefix, launch.sourceVersion, {
          signal: controller.signal,
          onProgress: (text, percent) => {
            if (!controller.signal.aborted) {
              setLoadState({ text, percent: Math.min(85, Math.round(percent * 0.85)), error: null });
            }
          },
        });
        if (controller.signal.aborted) return;

        const saved = ed.savedParams || {};
        const isV2 = saved.verticalAnchor === 'bottom' || saved.editor_engine === 'orbital3d-browser-v2';

        if (typeof saved.thickness === 'number' && saved.thickness >= 1 && saved.thickness <= 30) {
          setThickness(saved.thickness);
        }
        if (isV2 && typeof saved.heightMm === 'number' && [60, 80, 100, 120, 140, 160].includes(saved.heightMm)) {
          setHeightMm(saved.heightMm);
        }
        if (typeof saved.mipBlend === 'number') {
          setMipBlend(Math.max(0, Math.min(1, saved.mipBlend)));
        }
        if (typeof saved.sharpness === 'number') {
          setSharpness(Math.max(1, Math.min(10, saved.sharpness)));
        }
        if (Number.isFinite(Number(saved.lower)) && Number.isFinite(Number(saved.upper)) && Number(saved.upper) > Number(saved.lower)) {
          setRange({ lower: Number(saved.lower), upper: Number(saved.upper) });
        } else {
          setRange(loadedVol.defaultVoiRange);
        }
        const restoredCrop = normalizeCropRect(saved.crop);
        if (restoredCrop) setCropRect(restoredCrop);

        if (isValidArchPoints(saved.arch_points_3d)) {
          const rawPts = saved.arch_points_3d.map(p => [Number(p[0]), Number(p[1]), Number(p[2])] as Point3);
          const pts =
            !isV2 || isSymmetricSingleApexArch9(rawPts, loadedVol.up)
              ? fitSmoothHorseshoeArch(rawPts, loadedVol.up, 10)
              : rawPts;
          setPoints(pts);
          const zTarget = Number.isFinite(Number(saved.sliceZ)) ? Number(saved.sliceZ) : pts[Math.floor(pts.length / 2)][2];
          setSliceIndex(loadedVol.sliceIndexForWorldZ(zTarget));
          try {
            const c = buildCurve(pts);
            setCenterMm(c.length / 2);
          } catch {
            setCenterMm(0);
          }
          setVolume(loadedVol);
          setArchReady(true);
          setLoadState({ text: 'Построение панорамы… 0%', percent: 93, error: null });
          return;
        }

        if (typeof window !== 'undefined' && isManualPanoramaRequested(window.location.search)) {
          setVolume(loadedVol);
          setSliceIndex(Math.floor(loadedVol.dimensions[2] / 2));
          setArchEditMode('points');
          setDrawingMode(true);
          setCoverageWarning('Ручной режим: кликните точки вдоль зубного ряда на аксиальном срезе (минимум 3) и нажмите «Готово».');
          setArchReady(true);
          setInitialPanoDone(true);
          return;
        }

        // No saved arch yet — detect jaw arch automatically
        setLoadState({ text: 'Автопоиск зубной дуги…', percent: 85, error: null });
        setVolume(loadedVol);
        setSliceIndex(Math.floor(loadedVol.dimensions[2] / 2));
        try {
          const arch = await detectDentalArch({
            sample: loadedVol.sample,
            bounds: loadedVol.bounds,
            signal: controller.signal,
            onProgress: pct => {
              if (!controller.signal.aborted) {
                setLoadState({
                  text: `Автопоиск зубной дуги… ${pct}%`,
                  percent: 85 + Math.round(pct * 0.08),
                  error: null,
                });
              }
            },
          });
          if (controller.signal.aborted) return;
          const smoothPts = fitSmoothHorseshoeArch(arch.points, loadedVol.up, 10);
          setPoints(smoothPts);
          setCoverageWarning(arch.coverageWarning || '');
          setSliceIndex(loadedVol.sliceIndexForWorldZ(arch.sliceZ));
          const c = buildCurve(smoothPts);
          setCenterMm(c.length / 2);
          setArchReady(true);
          setLoadState({ text: 'Построение панорамы… 0%', percent: 93, error: null });
        } catch (archErr: any) {
          if (controller.signal.aborted || archErr?.name === 'AbortError') return;
          setArchEditMode('points');
          setDrawingMode(true);
          setCoverageWarning(archErr?.message || 'Автодуга не найдена — поставьте точки вручную.');
          setArchReady(true);
          setInitialPanoDone(true);
        }
      } catch (err: any) {
        if (controller.signal.aborted || err?.name === 'AbortError') return;
        setLoadState({
          text: '',
          percent: 0,
          error: err?.message || 'Не удалось загрузить исследование.',
        });
      }
    };

    void run();
    return () => controller.abort();
  }, [token]);

  // 2. Render axial canvas
  const redrawAxial = useCallback(() => {
    const canvas = axialCanvasRef.current;
    if (!canvas || !volume) return;
    const sl = volume.slices[sliceIndex];
    if (!sl) return;
    const total = sl.rows * sl.columns;
    const out = new Uint8ClampedArray(total);
    const scale = 255 / Math.max(1, range.upper - range.lower);
    for (let i = 0; i < total; i++) {
      const raw = sl.pixelData[i];
      const hu = sl.preScaled ? raw : raw * sl.slope + sl.intercept;
      out[i] = (hu - range.lower) * scale;
    }
    const box = drawGrayscaleToCanvas(canvas, out, sl.columns, sl.rows, axialZoom);
    if (box) setAxialBox(box);
  }, [volume, sliceIndex, range, axialZoom]);

  useEffect(() => {
    redrawAxial();
    const canvas = axialCanvasRef.current;
    if (!canvas) return;
    const obs = new ResizeObserver(() => redrawAxial());
    obs.observe(canvas);
    return () => obs.disconnect();
  }, [redrawAxial]);

  // 3. Reconstruct panorama raster when geometry / layer thickness / height / blend change
  useEffect(() => {
    if (!volume || !curve || drawingMode || editingPoint) return;
    const controller = new AbortController();
    const attempt = ++panoGeneration.current;
    const curArchZ = curve.points[0]?.[2] ?? points[0]?.[2] ?? volume.bounds[4];
    const bottomOffsetMm = volume.bounds[4] - curArchZ;
    setPanoBusy(true);
    setPanoProgress(0);

    const timer = setTimeout(() => {
      reconstructPanorama({
        curve,
        up: volume.up,
        sample: volume.sample,
        thickness,
        heightMm,
        bottomOffsetMm,
        maxHeight: 520,
        mipBlend,
        signal: controller.signal,
        onProgress: pct => {
          if (!controller.signal.aborted && panoGeneration.current === attempt) {
            setPanoProgress(pct);
          }
        },
      })
        .then(result => {
          if (!controller.signal.aborted && panoGeneration.current === attempt) {
            setPanorama(result);
            setPanoBusy(false);
            setInitialPanoDone(true);
          }
        })
        .catch(err => {
          if (!controller.signal.aborted && err?.name !== 'AbortError' && panoGeneration.current === attempt) {
            setPanoBusy(false);
            setInitialPanoDone(true);
            setSaveToast({ kind: 'err', text: err?.message || 'Ошибка построения панорамы' });
          }
        });
    }, 120);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [volume, curve, points, drawingMode, editingPoint, thickness, heightMm, mipBlend, rebuildNonce]);

  // 4. Reconstruct single cross-section at centerMm
  useEffect(() => {
    if (!volume || !curve || drawingMode || editingPoint) return;
    const controller = new AbortController();
    const attempt = ++sectionGeneration.current;
    const clampedCenter = Math.max(0, Math.min(curve.length, centerMm));
    const curArchZ = curve.points[0]?.[2] ?? points[0]?.[2] ?? volume.bounds[4];
    const bottomOffsetMm = volume.bounds[4] - curArchZ;

    const timer = setTimeout(() => {
      reconstructSingleSection({
        curve,
        up: volume.up,
        sample: volume.sample,
        distanceMm: clampedCenter,
        heightMm,
        bottomOffsetMm,
        widthMm: 60,
        signal: controller.signal,
      })
        .then(res => {
          if (!controller.signal.aborted && sectionGeneration.current === attempt) {
            setSectionRaster(res);
          }
        })
        .catch(() => {});
    }, 50);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [volume, curve, points, drawingMode, editingPoint, centerMm, heightMm]);

  // 5. Render cross-section canvas (display-only)
  const redrawSection = useCallback(() => {
    const canvas = sectionCanvasRef.current;
    if (!canvas || !sectionRaster) return;
    const px = renderPanoramaPixels(sectionRaster, range, 1);
    drawGrayscaleToCanvas(canvas, px, sectionRaster.width, sectionRaster.height, 1);
  }, [sectionRaster, range]);

  useEffect(() => {
    redrawSection();
    const canvas = sectionCanvasRef.current;
    if (!canvas) return;
    const obs = new ResizeObserver(() => redrawSection());
    obs.observe(canvas);
    return () => obs.disconnect();
  }, [redrawSection]);

  // 6. Render panorama canvas + measure box for SVG overlays
  const redrawPanorama = useCallback(() => {
    const canvas = panoCanvasRef.current;
    if (!canvas || !panorama) return;
    const px = renderPanoramaPixels(panorama, range, sharpness);
    const box = drawGrayscaleToCanvas(canvas, px, panorama.width, panorama.height, 1);
    if (box) setPanoBox(box);
  }, [panorama, range, sharpness]);

  useEffect(() => {
    redrawPanorama();
    const canvas = panoCanvasRef.current;
    if (!canvas) return;
    const obs = new ResizeObserver(() => redrawPanorama());
    obs.observe(canvas);
    return () => obs.disconnect();
  }, [redrawPanorama]);

  // Window pointer drag tracking for arch control points
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (!draggingRef.current || e.pointerId !== draggingRef.current.pointerId) return;
      e.preventDefault();
      draggingRef.current.move(e);
    };
    const onEnd = (e?: PointerEvent) => {
      const d = draggingRef.current;
      if (!d || (e && e.pointerId !== d.pointerId)) return;
      draggingRef.current = null;
      d.finish();
    };
    window.addEventListener('pointermove', onMove, { capture: true, passive: false });
    window.addEventListener('pointerup', onEnd, true);
    window.addEventListener('pointercancel', onEnd, true);
    return () => {
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('pointerup', onEnd, true);
      window.removeEventListener('pointercancel', onEnd, true);
    };
  }, []);

  const projectWorldToSvg = useCallback(
    (point: Point3): [number, number] | null => {
      if (!volume || !axialBox) return null;
      const [px, py] = volume.worldToSlicePixel(point);
      return [axialBox.left + px * axialBox.scale, axialBox.top + py * axialBox.scale];
    },
    [volume, axialBox]
  );

  const svgClientToWorld = useCallback(
    (clientX: number, clientY: number): Point3 | null => {
      if (!volume || !axialBox || !axialSvgRef.current) return null;
      const rect = axialSvgRef.current.getBoundingClientRect();
      const px = (clientX - rect.left - axialBox.left) / axialBox.scale;
      const py = (clientY - rect.top - axialBox.top) / axialBox.scale;
      return volume.slicePixelToWorld(px, py, sliceIndex);
    },
    [volume, axialBox, sliceIndex]
  );

  const cancelManualDrawing = useCallback(() => {
    if (drawingBackup) {
      setPoints(drawingBackup.points);
      setCoverageWarning(drawingBackup.coverageWarning);
      setDrawingBackup(null);
      setDrawingMode(false);
    } else if (points.length < 3) {
      setPoints([]);
      setDrawingMode(true);
    } else {
      setDrawingMode(false);
    }
  }, [drawingBackup, points.length]);

  useEffect(() => {
    if (!drawingMode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        cancelManualDrawing();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [drawingMode, cancelManualDrawing]);

  const runAutoArch = async () => {
    if (!volume || archBusy) return;
    setArchBusy(true);
    setDrawingMode(false);
    setDrawingBackup(null);
    setSaveToast(null);
    const controller = new AbortController();
    try {
      const arch = await detectDentalArch({
        sample: volume.sample,
        bounds: volume.bounds,
        signal: controller.signal,
      });
      const smoothPts = fitSmoothHorseshoeArch(arch.points, volume.up, 10);
      setPoints(smoothPts);
      setCoverageWarning(arch.coverageWarning || '');
      setSliceIndex(volume.sliceIndexForWorldZ(arch.sliceZ));
      const c = buildCurve(smoothPts);
      setCenterMm(c.length / 2);
      setRebuildNonce(n => n + 1);
    } catch (err: any) {
      setDrawingMode(true);
      setCoverageWarning(err?.message || 'Автоподбор не удался — разметьте дугу вручную.');
    } finally {
      setArchBusy(false);
    }
  };

  const handleSave = async (closeAfter: boolean) => {
    if (!panorama || !editorMeta || saving) return;
    setSaving(true);
    setSaveToast(null);
    try {
      const pngDataUrl = exportCleanPanoramaPng(panorama, range, sharpness, cropRect);
      const currentSliceZ = volume?.slices[sliceIndex]?.ipp[2] ?? points[0]?.[2] ?? 0;

      const resp = await fetch(editorMeta.saveUrl, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRFToken': editorMeta.csrfToken || '',
        },
        body: JSON.stringify({
          image_data: pngDataUrl,
          thickness,
          heightMm,
          verticalAnchor: 'bottom',
          editor_engine: 'orbital3d-browser-v2',
          mipBlend,
          sharpness,
          lower: range.lower,
          upper: range.upper,
          arch_points_3d: points,
          crop: cropRect,
          sliceZ: currentSliceZ,
        }),
      });
      const result = await resp.json().catch(() => ({}));
      if (!resp.ok || !result?.success) {
        throw new Error(result?.error || `Ошибка сохранения (${resp.status})`);
      }

      setSaveToast({ kind: 'ok', text: 'Панорама сохранена' });
      if (closeAfter) {
        window.close();
        setTimeout(() => {
          if (editorMeta.returnUrl) {
            window.location.href = editorMeta.returnUrl;
          }
        }, 200);
      }
    } catch (err: any) {
      setSaveToast({ kind: 'err', text: err?.message || 'Ошибка сохранения панорамы' });
    } finally {
      setSaving(false);
    }
  };

  const currentSliceZ = volume?.slices[sliceIndex]?.ipp[2] ?? 0;
  const archBaseZ = points[0]?.[2] ?? currentSliceZ;
  const zOffsetMm = currentSliceZ - archBaseZ;
  const sliceLineFraction =
    panorama && panorama.heightMm > 0
      ? ((panorama.topMm ?? panorama.heightMm / 2) - zOffsetMm) / panorama.heightMm
      : undefined;
  const sectionFraction = curve && curve.length > 0 ? centerMm / curve.length : undefined;

  const projectedPath = useMemo(() => {
    const src = curve?.points || points;
    return src.map(projectWorldToSvg).filter(Boolean) as [number, number][];
  }, [curve, points, projectWorldToSvg]);

  const thicknessEnvelope = useMemo(() => {
    if (!volume || !curve || drawingMode) return { outer: [] as [number, number][], inner: [] as [number, number][] };
    const env = computeThicknessEnvelope(curve, volume.up, thickness, 48);
    return {
      outer: env.outer.map(projectWorldToSvg).filter(Boolean) as [number, number][],
      inner: env.inner.map(projectWorldToSvg).filter(Boolean) as [number, number][],
    };
  }, [volume, curve, drawingMode, thickness, projectWorldToSvg]);

  const archHandles = useMemo(() => {
    if (!volume || drawingMode || archEditMode !== 'whole') return null;
    return computeArchHandles(points, curve, volume.up);
  }, [volume, drawingMode, archEditMode, points, curve]);

  const beginArchDrag = useCallback(
    (ev: React.PointerEvent<Element>, computeNext: (startWorld: Point3, curWorld: Point3) => Point3[]) => {
      if (ev.button !== 0 || !volume) return;
      ev.preventDefault();
      ev.stopPropagation();
      const start = svgClientToWorld(ev.clientX, ev.clientY);
      if (!start) return;
      const capturedEl = ev.currentTarget as Element & {
        setPointerCapture?: (id: number) => void;
        releasePointerCapture?: (id: number) => void;
        hasPointerCapture?: (id: number) => boolean;
      };
      try {
        capturedEl.setPointerCapture?.(ev.pointerId);
      } catch {
        // ignore if unsupported in synthetic events
      }
      setEditingPoint(true);
      draggingRef.current = {
        pointerId: ev.pointerId,
        move: mv => {
          const cur = svgClientToWorld(mv.clientX, mv.clientY);
          if (!cur) return;
          setPoints(computeNext(start, cur));
        },
        finish: () => {
          try {
            if (capturedEl.hasPointerCapture?.(ev.pointerId)) {
              capturedEl.releasePointerCapture?.(ev.pointerId);
            }
          } catch {
            // ignore
          }
          setEditingPoint(false);
        },
      };
    },
    [volume, svgClientToWorld]
  );

  const sectionLineEnds = useMemo(() => {
    if (!curve || !volume || drawingMode) return null;
    const { point, normal } = curveFrame(curve, Math.max(0, Math.min(curve.length, centerMm)), volume.up);
    const a = projectWorldToSvg([
      point[0] - normal[0] * 18,
      point[1] - normal[1] * 18,
      point[2] - normal[2] * 18,
    ]);
    const b = projectWorldToSvg([
      point[0] + normal[0] * 18,
      point[1] + normal[1] * 18,
      point[2] + normal[2] * 18,
    ]);
    return a && b ? { a, b } : null;
  }, [curve, volume, centerMm, drawingMode, projectWorldToSvg]);

  return (
    <div className="pano-studio">
      <header className="pano-studio-header">
        <div className="pano-studio-brand">
          <div className="pano-studio-brand-title">ORBITAL 3D · Панорамная студия</div>
          <div className="pano-studio-brand-sub">Браузерная реконструкция сжатого объёма</div>
        </div>

        <div className="pano-studio-patient">
          <span className="pano-studio-patient-name">
            {editorMeta?.patientName || 'Загрузка исследования…'}
          </span>
          {editorMeta?.studyDate && (
            <span className="pano-studio-patient-date">от {editorMeta.studyDate}</span>
          )}
        </div>

        {saveToast && (
          <span
            className={`pano-studio-status ${
              saveToast.kind === 'ok' ? 'pano-studio-status--ok' : 'pano-studio-status--err'
            }`}
          >
            {saveToast.text}
          </span>
        )}

        <div className="pano-studio-actions">
          {editorMeta?.returnUrl && (
            <button
              type="button"
              className="pano-studio-btn"
              onClick={() => {
                window.location.href = editorMeta.returnUrl;
              }}
            >
              ← К пациенту
            </button>
          )}
          <button
            type="button"
            className="pano-studio-btn pano-studio-btn--primary"
            disabled={!panorama || saving}
            onClick={() => void handleSave(false)}
          >
            {saving ? 'Сохранение…' : 'Сохранить результат'}
          </button>
          <button
            type="button"
            className="pano-studio-btn"
            disabled={!panorama || saving}
            onClick={() => void handleSave(true)}
            title="Сохранить панораму и вернуться в карточку"
          >
            Сохранить + закрыть
          </button>
        </div>
      </header>

      <main className="pano-studio-main">
        {/* Column 1: Axial view + Arch editor */}
        <section className="pano-studio-vp">
          <div className="pano-studio-vp-header">
            <span>Аксиальный вид</span>
            <span className="pano-studio-vp-meta">
              {drawingMode
                ? 'Клик — точка, «Готово» — построить, Esc — отмена'
                : archEditMode === 'whole'
                  ? 'Тяните дугу / ручки · колесо — Z'
                  : 'Перетащите точки дуги · колесо — Z'}
            </span>
          </div>
          {coverageWarning && <div className="pano-studio-warning">{coverageWarning}</div>}
          <div
            className="pano-studio-canvas-wrap"
            onWheel={e => {
              if (!volume) return;
              if (e.cancelable) e.preventDefault();
              setSliceIndex(idx => Math.max(0, Math.min(volume.slices.length - 1, idx + Math.sign(e.deltaY))));
            }}
          >
            <canvas ref={axialCanvasRef} />
            {axialBox && (
              <svg
                ref={axialSvgRef}
                className="pano-studio-svg"
                viewBox={`0 0 ${axialBox.width} ${axialBox.height}`}
                style={{ cursor: drawingMode ? 'crosshair' : 'default' }}
                onClick={e => {
                  if (!drawingMode || e.button !== 0 || e.detail > 1) return;
                  const wp = svgClientToWorld(e.clientX, e.clientY);
                  if (!wp) return;
                  setPoints(prev =>
                    !prev.length || distance(prev[prev.length - 1], wp) > 0.5 ? [...prev, wp] : prev
                  );
                }}
                onDoubleClick={e => {
                  if (drawingMode && points.length >= 3) {
                    e.preventDefault();
                    setDrawingBackup(null);
                    setArchEditMode('points');
                    setCoverageWarning('');
                    setDrawingMode(false);
                  }
                }}
              >
                {thicknessEnvelope.outer.length > 1 && (
                  <polyline
                    points={thicknessEnvelope.outer.map(p => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ')}
                    fill="none"
                    stroke="rgba(56, 217, 255, 0.35)"
                    strokeWidth="1.2"
                    strokeDasharray="4 3"
                    pointerEvents="none"
                  />
                )}
                {thicknessEnvelope.inner.length > 1 && (
                  <polyline
                    points={thicknessEnvelope.inner.map(p => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ')}
                    fill="none"
                    stroke="rgba(56, 217, 255, 0.35)"
                    strokeWidth="1.2"
                    strokeDasharray="4 3"
                    pointerEvents="none"
                  />
                )}
                {sectionLineEnds && (
                  <line
                    x1={sectionLineEnds.a[0]}
                    y1={sectionLineEnds.a[1]}
                    x2={sectionLineEnds.b[0]}
                    y2={sectionLineEnds.b[1]}
                    stroke="#fb923c"
                    strokeWidth="2"
                  />
                )}
                {projectedPath.length > 1 && (
                  <polyline
                    points={projectedPath.map(p => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ')}
                    fill="none"
                    stroke="#38d9ff"
                    strokeWidth="2.2"
                    pointerEvents="none"
                  />
                )}
                {!drawingMode && archEditMode === 'whole' && projectedPath.length > 1 && volume && (
                  <polyline
                    points={projectedPath.map(p => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ')}
                    fill="none"
                    stroke="transparent"
                    strokeWidth="14"
                    style={{ cursor: 'move' }}
                    onClick={ev => ev.stopPropagation()}
                    onPointerDown={ev => {
                      const origPts = points.map(p => [...p] as Point3);
                      beginArchDrag(ev, (start, cur) => translateArch(origPts, start, cur, volume.up));
                    }}
                  />
                )}
                {archHandles && volume && (() => {
                  const pApex = projectWorldToSvg(archHandles.apex);
                  const pLeftEnd = projectWorldToSvg(archHandles.leftEnd);
                  const pRightEnd = projectWorldToSvg(archHandles.rightEnd);
                  const pLeftWidth = projectWorldToSvg(archHandles.leftWidth);
                  const pRightWidth = projectWorldToSvg(archHandles.rightWidth);
                  const origPts = points.map(p => [...p] as Point3);
                  const snapHandles = archHandles;
                  return (
                    <>
                      {([
                        [pLeftWidth, -1 as const],
                        [pRightWidth, 1 as const],
                      ] as const).map(
                        ([pos, side], idx) =>
                          pos && (
                            <g
                              key={`width-${idx}`}
                              style={{ cursor: 'ew-resize' }}
                              onClick={ev => ev.stopPropagation()}
                              onPointerDown={ev =>
                                beginArchDrag(ev, (start, cur) =>
                                  scaleArchWidth(origPts, snapHandles, side, start, cur, volume.up)
                                )
                              }
                            >
                              <circle
                                cx={pos[0]}
                                cy={pos[1]}
                                r="8"
                                fill="#f97316"
                                stroke="#ffffff"
                                strokeWidth="2"
                              >
                                <title>Изменить ширину дуги</title>
                              </circle>
                              <text
                                x={pos[0]}
                                y={pos[1] + 0.5}
                                fill="#ffffff"
                                fontSize="10"
                                fontWeight="700"
                                textAnchor="middle"
                                dominantBaseline="central"
                                pointerEvents="none"
                              >
                                ↔
                              </text>
                            </g>
                          )
                      )}
                      {([
                        [pLeftEnd, -1 as const],
                        [pRightEnd, 1 as const],
                      ] as const).map(
                        ([pos, side], idx) =>
                          pos && (
                            <g
                              key={`end-${idx}`}
                              style={{ cursor: 'nwse-resize' }}
                              onClick={ev => ev.stopPropagation()}
                              onPointerDown={ev =>
                                beginArchDrag(ev, (start, cur) =>
                                  scaleArchWidthAndDepth(
                                    origPts,
                                    snapHandles,
                                    side,
                                    start,
                                    cur,
                                    volume.up
                                  )
                                )
                              }
                            >
                              <circle
                                cx={pos[0]}
                                cy={pos[1]}
                                r="8"
                                fill="#d946ef"
                                stroke="#ffffff"
                                strokeWidth="2.2"
                              >
                                <title>Изменить ширину и глубину дуги</title>
                              </circle>
                              <circle
                                cx={pos[0]}
                                cy={pos[1]}
                                r="2.5"
                                fill="#ffffff"
                                pointerEvents="none"
                              />
                            </g>
                          )
                      )}
                      {pApex && (
                        <circle
                          cx={pApex[0]}
                          cy={pApex[1]}
                          r="9"
                          fill="#ef4444"
                          stroke="#ffffff"
                          strokeWidth="2.2"
                          style={{ cursor: 'move' }}
                          onClick={ev => ev.stopPropagation()}
                          onPointerDown={ev =>
                            beginArchDrag(ev, (start, cur) =>
                              translateArch(origPts, start, cur, volume.up)
                            )
                          }
                        >
                          <title>Переместить всю дугу</title>
                        </circle>
                      )}
                    </>
                  );
                })()}
                {(drawingMode || archEditMode === 'points') &&
                  points.map((pt, idx) => {
                    const pos = projectWorldToSvg(pt);
                    if (!pos) return null;
                    return (
                      <circle
                        key={idx}
                        cx={pos[0]}
                        cy={pos[1]}
                        r="6"
                        fill="#0f172a"
                        stroke="#67e8f9"
                        strokeWidth="2"
                        style={{ cursor: 'grab' }}
                        onClick={ev => ev.stopPropagation()}
                        onPointerDown={ev => {
                          if (!volume) return;
                          const orig = [...pt] as Point3;
                          const origPts = points.map(p => [...p] as Point3);
                          beginArchDrag(ev, (start, cur) => {
                            const nextPt = movePointInArchPlane(orig, start, cur, volume.up);
                            return origPts.map((item, i) => (i === idx ? nextPt : item));
                          });
                        }}
                      />
                    );
                  })}
              </svg>
            )}

            <div className="pano-studio-z-badge">
              Срез: {sliceIndex + 1} / {volume?.dimensions[2] || 0} ({currentSliceZ.toFixed(1)} мм)
            </div>

            <div className="pano-studio-float-controls">
              <button
                type="button"
                className="pano-studio-icon-btn"
                title="Приблизить"
                onClick={() => setAxialZoom(z => Math.min(3.0, Number((z + 0.15).toFixed(2))))}
              >
                +
              </button>
              <button
                type="button"
                className="pano-studio-icon-btn"
                title="Отдалить"
                onClick={() => setAxialZoom(z => Math.max(0.7, Number((z - 0.15).toFixed(2))))}
              >
                −
              </button>
            </div>
          </div>

          <div className="pano-studio-footer">
            {drawingMode ? (
              <>
                <button
                  type="button"
                  className="pano-studio-btn"
                  onClick={cancelManualDrawing}
                  title="Вернуться к предыдущей дуге (Esc)"
                >
                  Отмена
                </button>
                <button
                  type="button"
                  className="pano-studio-btn"
                  disabled={!points.length}
                  onClick={() => setPoints(prev => prev.slice(0, -1))}
                >
                  Убрать точку
                </button>
                <button
                  type="button"
                  className="pano-studio-btn pano-studio-btn--purple"
                  disabled={points.length < 3}
                  onClick={() => {
                    setDrawingBackup(null);
                    setArchEditMode('points');
                    setCoverageWarning('');
                    setDrawingMode(false);
                  }}
                >
                  Готово ({points.length})
                </button>
              </>
            ) : (
              <>
                <div className="pano-studio-segmented" role="group" aria-label="Режим правки дуги">
                  <button
                    type="button"
                    className={`pano-studio-seg-btn ${archEditMode === 'whole' ? 'active' : ''}`}
                    onClick={() => setArchEditMode('whole')}
                  >
                    Цельная дуга
                  </button>
                  <button
                    type="button"
                    className={`pano-studio-seg-btn ${archEditMode === 'points' ? 'active' : ''}`}
                    onClick={() => setArchEditMode('points')}
                  >
                    По точкам
                  </button>
                </div>
                <button
                  type="button"
                  className="pano-studio-btn"
                  disabled={!volume || archBusy}
                  onClick={() => void runAutoArch()}
                >
                  {archBusy ? 'Поиск…' : 'Автоподбор дуги'}
                </button>
                <button
                  type="button"
                  className="pano-studio-btn"
                  disabled={!volume}
                  onClick={() => {
                    setDrawingBackup({
                      points: points.map(p => [...p] as Point3),
                      coverageWarning,
                    });
                    setPoints([]);
                    setCoverageWarning('');
                    setDrawingMode(true);
                  }}
                >
                  Нарисовать вручную
                </button>
              </>
            )}
          </div>
        </section>

        {/* Column 2: Cross-section view */}
        <section className="pano-studio-vp">
          <div className="pano-studio-vp-header">
            <span>Поперечный срез</span>
            <span className="pano-studio-vp-meta">{centerMm.toFixed(1)} мм</span>
          </div>
          <div
            className="pano-studio-canvas-wrap"
            onWheel={e => {
              if (!curve) return;
              if (e.cancelable) e.preventDefault();
              setCenterMm(v => Math.max(0, Math.min(curve.length, v + Math.sign(e.deltaY) * 1.5)));
            }}
          >
            <canvas ref={sectionCanvasRef} />
            <div className="pano-studio-z-badge">Колесо — сдвиг по дуге</div>
          </div>
        </section>

        {/* Column 3: Panorama reconstruction + controls */}
        <section className="pano-studio-vp">
          <div className="pano-studio-vp-header">
            <span>Панорамный вид</span>
            <span className="pano-studio-vp-meta">
              {curve ? `${curve.length.toFixed(1)} мм · слой ${thickness} мм` : 'Ожидание дуги'}
            </span>
          </div>

          <div className="pano-studio-canvas-wrap">
            <canvas ref={panoCanvasRef} />

            {/* Top floating bar: Sharpness, Height, Crop, Rebuild */}
            <div className="pano-studio-top-strip">
              <div className="pano-studio-top-group">
                <span style={{ fontSize: 11, color: '#cbd5e1', fontWeight: 600 }}>РЕЗКОСТЬ</span>
                <input
                  type="range"
                  className="pano-studio-inline-range"
                  style={{ width: 96 }}
                  min="1"
                  max="10"
                  step="0.25"
                  value={sharpness}
                  onChange={e => setSharpness(Number(e.target.value))}
                />
                <span className="pano-studio-val-badge">{sharpness.toFixed(1)}×</span>
              </div>

              <div className="pano-studio-top-group">
                <label style={{ fontSize: 11, color: '#cbd5e1', display: 'flex', alignItems: 'center', gap: 6 }}>
                  Высота
                  <select
                    className="pano-studio-select"
                    value={heightMm}
                    onChange={e => setHeightMm(Number(e.target.value))}
                  >
                    {[80, 100, 120, 140, 160].map(v => (
                      <option key={v} value={v}>
                        {v} мм
                      </option>
                    ))}
                  </select>
                </label>

                <button
                  type="button"
                  className={`pano-studio-btn ${cropMode ? 'pano-studio-btn--active' : ''}`}
                  onClick={() => setCropMode(m => !m)}
                >
                  {cropMode ? 'Кроп: вкл' : 'Кроп'}
                </button>
                {cropRect && (
                  <button
                    type="button"
                    className="pano-studio-btn"
                    onClick={() => setCropRect(null)}
                    title="Сбросить рамку кропа"
                  >
                    ✕ Сброс кропа
                  </button>
                )}
                <button
                  type="button"
                  className="pano-studio-btn pano-studio-btn--purple"
                  disabled={!curve}
                  onClick={() => setRebuildNonce(n => n + 1)}
                >
                  Обновить
                </button>
              </div>
            </div>

            {/* Interactive SVG overlay (crosshairs, scale ruler, R/L, crop selection — display only) */}
            {panoBox && panorama && (
              <svg
                className="pano-studio-svg"
                viewBox={`0 0 ${panoBox.width} ${panoBox.height}`}
                style={{ cursor: cropMode ? 'crosshair' : 'pointer' }}
                onPointerDown={e => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  const drawW = panorama.width * panoBox.scale;
                  const drawH = panorama.height * panoBox.scale;
                  const fx = (e.clientX - rect.left - panoBox.left) / Math.max(1, drawW);
                  const fy = (e.clientY - rect.top - panoBox.top) / Math.max(1, drawH);
                  if (fx < 0 || fx > 1 || fy < 0 || fy > 1) return;

                  if (cropMode) {
                    e.currentTarget.setPointerCapture?.(e.pointerId);
                    setCropDragStart([fx, fy]);
                    setCropRect({ x: fx, y: fy, w: 0.01, h: 0.01 });
                    return;
                  }

                  if (curve) {
                    setCenterMm(fx * curve.length);
                  }
                  if (volume) {
                    const worldZ =
                      archBaseZ + ((panorama.topMm ?? panorama.heightMm / 2) - fy * panorama.heightMm);
                    setSliceIndex(volume.sliceIndexForWorldZ(worldZ));
                  }
                }}
                onPointerMove={e => {
                  if (!cropMode || !cropDragStart) return;
                  const rect = e.currentTarget.getBoundingClientRect();
                  const drawW = panorama.width * panoBox.scale;
                  const drawH = panorama.height * panoBox.scale;
                  const fx = Math.max(0, Math.min(1, (e.clientX - rect.left - panoBox.left) / Math.max(1, drawW)));
                  const fy = Math.max(0, Math.min(1, (e.clientY - rect.top - panoBox.top) / Math.max(1, drawH)));
                  setCropRect({
                    x: Math.min(cropDragStart[0], fx),
                    y: Math.min(cropDragStart[1], fy),
                    w: Math.abs(fx - cropDragStart[0]),
                    h: Math.abs(fy - cropDragStart[1]),
                  });
                }}
                onPointerUp={() => {
                  if (cropDragStart) {
                    setCropDragStart(null);
                    setCropRect(prev => normalizeCropRect(prev));
                  }
                }}
              >
                {/* Section vertical marker */}
                {sectionFraction !== undefined && (
                  <line
                    x1={panoBox.left + sectionFraction * panorama.width * panoBox.scale}
                    x2={panoBox.left + sectionFraction * panorama.width * panoBox.scale}
                    y1={panoBox.top}
                    y2={panoBox.top + panorama.height * panoBox.scale}
                    stroke="#fbbf24"
                    strokeWidth="1.25"
                  />
                )}
                {/* Axial slice horizontal marker */}
                {sliceLineFraction !== undefined && sliceLineFraction >= 0 && sliceLineFraction <= 1 && (
                  <line
                    x1={panoBox.left}
                    x2={panoBox.left + panorama.width * panoBox.scale}
                    y1={panoBox.top + sliceLineFraction * panorama.height * panoBox.scale}
                    y2={panoBox.top + sliceLineFraction * panorama.height * panoBox.scale}
                    stroke="#22c55e"
                    strokeWidth="1.25"
                  />
                )}
                {/* R / L and 20mm display-only hints */}
                <text
                  x={panoBox.left + 10}
                  y={panoBox.top + panorama.height * panoBox.scale - 12}
                  fill="#fbbf24"
                  fontSize="12"
                  fontWeight="600"
                >
                  R
                </text>
                <text
                  x={panoBox.left + panorama.width * panoBox.scale - 18}
                  y={panoBox.top + panorama.height * panoBox.scale - 12}
                  fill="#fbbf24"
                  fontSize="12"
                  fontWeight="600"
                >
                  L
                </text>
                {/* Crop rectangle preview */}
                {cropRect && (
                  <rect
                    x={panoBox.left + cropRect.x * panorama.width * panoBox.scale}
                    y={panoBox.top + cropRect.y * panorama.height * panoBox.scale}
                    width={cropRect.w * panorama.width * panoBox.scale}
                    height={cropRect.h * panorama.height * panoBox.scale}
                    fill="rgba(34, 197, 94, 0.12)"
                    stroke="#22c55e"
                    strokeWidth="2"
                    strokeDasharray="6 4"
                  />
                )}
              </svg>
            )}

            {panoBusy && (
              <div className="pano-studio-busy">
                <span>Построение панорамы… {panoProgress}%</span>
              </div>
            )}
          </div>

          <div className="pano-studio-tune-strip">
            <div className="pano-studio-slider-item">
              <div className="pano-studio-slider-head">
                <label>Яркость</label>
                <span className="pano-studio-val-badge">{Math.round((range.lower + range.upper) / 2)}</span>
              </div>
              <input
                type="range"
                min="-1000"
                max="4000"
                step="25"
                value={(range.lower + range.upper) / 2}
                onChange={e => {
                  const mid = Number(e.target.value);
                  const w = range.upper - range.lower;
                  setRange({ lower: mid - w / 2, upper: mid + w / 2 });
                }}
              />
            </div>

            <div className="pano-studio-slider-item">
              <div className="pano-studio-slider-head">
                <label>Контраст</label>
                <span className="pano-studio-val-badge">{Math.round(range.upper - range.lower)}</span>
              </div>
              <input
                type="range"
                min="300"
                max="8000"
                step="50"
                value={range.upper - range.lower}
                onChange={e => {
                  const w = Number(e.target.value);
                  const mid = (range.lower + range.upper) / 2;
                  setRange({ lower: mid - w / 2, upper: mid + w / 2 });
                }}
              />
            </div>

            <div className="pano-studio-slider-item">
              <div className="pano-studio-slider-head">
                <label>Толщина слоя</label>
                <span className="pano-studio-val-badge">{thickness} мм</span>
              </div>
              <input
                type="range"
                min="1"
                max="30"
                step="1"
                value={thickness}
                onChange={e => setThickness(Number(e.target.value))}
              />
            </div>

            <div className="pano-studio-slider-item">
              <div className="pano-studio-slider-head">
                <label>MIP</label>
                <span className="pano-studio-val-badge">{Math.round(mipBlend * 100)}%</span>
              </div>
              <input
                type="range"
                min="0"
                max="100"
                step="5"
                value={Math.round(mipBlend * 100)}
                onChange={e => setMipBlend(Number(e.target.value) / 100)}
              />
            </div>
          </div>
        </section>
      </main>

      {(!volume || !archReady || (!initialPanoDone && !drawingMode) || Boolean(loadState.error)) && (
        <StudyLoadingScreen
          accessGranted={accessGranted}
          progress={
            volume && archReady && !initialPanoDone && !drawingMode && !loadState.error
              ? {
                  text: `Построение панорамы… ${panoProgress}%`,
                  percent: 93 + Math.round(panoProgress * 0.07),
                }
              : {
                  text: loadState.text,
                  percent: loadState.percent,
                }
          }
          error={loadState.error}
          errorTitle="Не удалось открыть редактор панорамы"
          backLabel="Вернуться в карточку пациента"
          onBack={() => {
            if (editorMeta?.returnUrl) {
              window.location.href = editorMeta.returnUrl;
            } else {
              window.history.back();
            }
          }}
        />
      )}
    </div>
  );
};

export default PanoramaStudio;
