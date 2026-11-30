import React, { useEffect, useState } from 'react';
import { ImageScrollbar } from '@ohif/ui-next';
import { bindDesktopNativeViewport, getDesktopNativeState, scrollDesktopNativePlane, subscribeDesktopNativeState } from '../../utils/desktopNativePlanes';
import CustomizableViewportOverlay from './CustomizableViewportOverlay';
import ViewportOrientationMarkers from './ViewportOrientationMarkers';
import installViewportImageFilter from '../../utils/viewportImageFilter';
import installCrosshairSlabControls from '../../utils/crosshairSlabControls';
import installCtrlWheelZoom from '../../utils/ctrlWheelZoom';
import './DesktopNativePlaneOverlay.css';

export default function DesktopNativePlaneOverlay({ viewportId, element, servicesManager, scrollbarHeight }) {
  const [state, setState] = useState(() => getDesktopNativeState(viewportId)), [data, setData] = useState(null);
  useEffect(() => {
    if (!element) return;
    const service = servicesManager.services.cornerstoneViewportService;
    let unbind, removeFilter, removeSlab, removeCtrlZoom;
    const changed = event => {
      if (event && event.viewportId !== viewportId) return;
      const viewportData = service.getViewportInfo(viewportId)?.getViewportData();
      if (!viewportData?.desktopNative) return;
      if (!event && viewportData.desktopNativeReady === false) return;
      setData(viewportData);
      unbind?.(); removeFilter?.(); removeSlab?.(); removeCtrlZoom?.();
      removeCtrlZoom = installCtrlWheelZoom(element, () => {
        servicesManager.services.viewportGridService?.setActiveViewportId?.(viewportId);
      });
      removeSlab = installCrosshairSlabControls(element, () => {
        const group = servicesManager.services.toolGroupService.getToolGroupForViewport(viewportId);
        return group?.getActivePrimaryMouseButtonTool() === 'Crosshairs' ? group.getToolInstance('Crosshairs') : undefined;
      });
      unbind = bindDesktopNativeViewport({ viewportId, element, servicesManager });
      removeFilter = installViewportImageFilter(element);
    };
    const subscription = service.subscribe(service.EVENTS.VIEWPORT_DATA_CHANGED, changed);
    const unsubscribe = subscribeDesktopNativeState(() => setState(getDesktopNativeState(viewportId)));
    setState(getDesktopNativeState(viewportId));
    changed(null);
    return () => { subscription.unsubscribe(); unsubscribe(); unbind?.(); removeFilter?.(); removeSlab?.(); removeCtrlZoom?.(); };
  }, [viewportId, element, servicesManager]);
  if (state?.error && !state.hasImage) return <div className="desktop-native-error" role="alert">{state.error}</div>;
  if (viewportId === 'mpr-3d') return null;
  if (!element) return null;
  const imageSliceData = { imageIndex: 0, numberOfSlices: 1 };
  return <div className="noselect desktop-native-overlay" data-native-viewport={viewportId}>
    <CustomizableViewportOverlay imageSliceData={imageSliceData} viewportData={data} viewportId={viewportId} servicesManager={servicesManager} element={element} />
    <ViewportOrientationMarkers imageSliceData={imageSliceData} viewportData={data} viewportId={viewportId} servicesManager={servicesManager} element={element} />
    {state && <ImageScrollbar max={state.total - 1} value={state.index} height={scrollbarHeight}
      onChange={index => scrollDesktopNativePlane(viewportId, index)} />}
    <div className="desktop-native-status" role="status">
      {state?.error ? 'Показан предыдущий срез' : (state?.pending ? `Построение среза…${state.progress > 0 ? ` ${state.progress}%` : ''}` : state ? `${state.index + 1} / ${state.total}` : 'Подготовка данных…')}
    </div>
    {state?.error && <div className="desktop-native-warning" role="alert">Не удалось обновить срез: {state.error}. Показан предыдущий срез.</div>}
    {!state && <div className="desktop-native-placeholder">Подготовка исследования…</div>}
  </div>;
}
