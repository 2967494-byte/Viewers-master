import { Enums, getEnabledElement } from '@cornerstonejs/core';
import zoomMprViewport from './zoomMprViewport';

/** Zoom 2D MPR viewports smoothly around the cursor on Ctrl/Meta + mouse wheel. */
export default function installCtrlWheelZoom(
  element: HTMLElement,
  onActive?: () => void
): () => void {
  const onWheel = (event: WheelEvent) => {
    if (!(event.ctrlKey || event.metaKey) || !event.deltaY) return;
    if ((event.target as Element)?.closest?.('button,input,select,textarea,a')) return;

    const enabled = getEnabledElement(element);
    const viewport = enabled?.viewport;
    if (!viewport || viewport.type === Enums.ViewportType.VOLUME_3D) return;

    event.preventDefault();
    event.stopImmediatePropagation();
    onActive?.();

    const rect = element.getBoundingClientRect();
    const canvasPoint: [number, number] = [event.clientX - rect.left, event.clientY - rect.top];
    const worldPoint = viewport.canvasToWorld?.(canvasPoint);
    const anchor =
      Array.isArray(worldPoint) && worldPoint.length === 3 && worldPoint.every(Number.isFinite)
        ? worldPoint
        : viewport.getCamera?.()?.focalPoint;

    const clamped = Math.max(-240, Math.min(240, event.deltaY));
    const factor = Math.exp(-clamped * 0.0022);
    zoomMprViewport(viewport, factor, anchor);
  };

  element.addEventListener('wheel', onWheel, { capture: true, passive: false });
  return () => {
    element.removeEventListener('wheel', onWheel, true);
  };
}
