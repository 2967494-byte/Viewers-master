import { BaseTool } from '@cornerstonejs/tools';
import { Enums, getEnabledElement, triggerEvent, utilities } from '@cornerstonejs/core';

const MIN_WINDOW_WIDTH = 10;
const MAX_WINDOW_WIDTH = 16000;
const MIN_WINDOW_CENTER = -4096;
const MAX_WINDOW_CENTER = 16384;
const CONTRAST_SENSITIVITY = 0.0045;

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

function applyViewportVoi(
  viewport: any,
  voiRange: { lower: number; upper: number },
  suppressEvents: boolean
) {
  if (typeof viewport.getVolumeId === 'function') {
    viewport.setProperties({ voiRange }, undefined, suppressEvents);
  } else {
    viewport.setProperties({ voiRange }, suppressEvents);
  }
}

interface ActiveDragState {
  element: HTMLElement;
  viewport: any;
  windowWidth: number;
  windowCenter: number;
  voiLutFunction: any;
  centerSensitivity: number;
  pendingDx: number;
  pendingDy: number;
  rafId: number;
  dirty: boolean;
  cleanupListeners: () => void;
}

/**
 * Lightweight Ez3D-i style right-button Window/Level tool:
 * - Horizontal drag (left -> right): brighter (decreases windowCenter)
 * - Vertical drag (top -> bottom): higher contrast (narrows windowWidth exponentially)
 * Updates only the active viewport at display refresh rate during drag,
 * then commits a single VOI_MODIFIED event on release to sync sibling MPR viewports.
 */
class DentalWindowLevelTool extends BaseTool {
  static toolName = 'DentalWindowLevel';
  private _drag: ActiveDragState | null = null;
  private _huds = new WeakMap<HTMLElement, HTMLDivElement>();

  constructor(
    toolProps = {},
    defaultToolProps = {
      supportedInteractionTypes: ['Mouse'],
    }
  ) {
    super(toolProps, defaultToolProps);
  }

  mouseDragCallback(evt: any) {
    const { element, deltaPoints } = evt?.detail || {};
    if (!element || !deltaPoints?.canvas) return;

    const enabledElement = getEnabledElement(element);
    const viewport = enabledElement?.viewport;
    if (!viewport || viewport.type === Enums.ViewportType.VOLUME_3D) return;

    if (!this._drag || this._drag.element !== element) {
      if (this._drag) {
        this._commitDrag();
      }
      const properties = viewport.getProperties?.();
      const voiRange = properties?.voiRange;
      if (!voiRange || !Number.isFinite(voiRange.lower) || !Number.isFinite(voiRange.upper)) {
        return;
      }
      const wl = utilities.windowLevel.toWindowLevel(voiRange.lower, voiRange.upper);
      const startWidth = clamp(
        Number.isFinite(wl?.windowWidth) ? wl.windowWidth : voiRange.upper - voiRange.lower,
        MIN_WINDOW_WIDTH,
        MAX_WINDOW_WIDTH
      );
      const startCenter = clamp(
        Number.isFinite(wl?.windowCenter) ? wl.windowCenter : (voiRange.lower + voiRange.upper) / 2,
        MIN_WINDOW_CENTER,
        MAX_WINDOW_CENTER
      );
      const centerSensitivity = Math.max(1, Math.min(12, startWidth / 350));

      const onRelease = () => this._commitDrag();
      if (typeof window !== 'undefined') {
        window.addEventListener('pointerup', onRelease, true);
        window.addEventListener('mouseup', onRelease, true);
        window.addEventListener('blur', onRelease, true);
      }

      this._drag = {
        element,
        viewport,
        windowWidth: startWidth,
        windowCenter: startCenter,
        voiLutFunction: properties?.VOILUTFunction,
        centerSensitivity,
        pendingDx: 0,
        pendingDy: 0,
        rafId: 0,
        dirty: false,
        cleanupListeners: () => {
          if (typeof window !== 'undefined') {
            window.removeEventListener('pointerup', onRelease, true);
            window.removeEventListener('mouseup', onRelease, true);
            window.removeEventListener('blur', onRelease, true);
          }
        },
      };
    }

    this._drag.pendingDx += deltaPoints.canvas[0] || 0;
    this._drag.pendingDy += deltaPoints.canvas[1] || 0;

    if (!this._drag.rafId) {
      this._drag.rafId = requestAnimationFrame(() => this._flushActive());
    }
  }

  mouseUpCallback() {
    this._commitDrag();
  }

  private _flushActive() {
    const drag = this._drag;
    if (!drag) return;
    drag.rafId = 0;

    const dx = drag.pendingDx;
    const dy = drag.pendingDy;
    if (!dx && !dy) return;

    drag.pendingDx = 0;
    drag.pendingDy = 0;

    drag.windowCenter = clamp(
      drag.windowCenter - dx * drag.centerSensitivity,
      MIN_WINDOW_CENTER,
      MAX_WINDOW_CENTER
    );
    drag.windowWidth = clamp(
      drag.windowWidth * Math.exp(-dy * CONTRAST_SENSITIVITY),
      MIN_WINDOW_WIDTH,
      MAX_WINDOW_WIDTH
    );
    drag.dirty = true;

    const voiRange = utilities.windowLevel.toLowHighRange(
      drag.windowWidth,
      drag.windowCenter,
      drag.voiLutFunction
    );
    if (
      !voiRange ||
      !Number.isFinite(voiRange.lower) ||
      !Number.isFinite(voiRange.upper) ||
      voiRange.lower >= voiRange.upper
    ) {
      return;
    }

    applyViewportVoi(drag.viewport, voiRange, true);
    drag.viewport.render?.();
    this._showHud(drag.element, drag.windowCenter, drag.windowWidth);
  }

  private _commitDrag() {
    const drag = this._drag;
    if (!drag) return;

    drag.cleanupListeners();
    if (drag.rafId) {
      cancelAnimationFrame(drag.rafId);
      drag.rafId = 0;
    }
    if (drag.pendingDx || drag.pendingDy) {
      this._flushActive();
    }
    this._hideHud(drag.element);

    const { element, viewport, dirty, windowWidth, windowCenter, voiLutFunction } = drag;
    this._drag = null;

    if (!dirty) return;
    const finalRange = utilities.windowLevel.toLowHighRange(
      windowWidth,
      windowCenter,
      voiLutFunction
    );
    if (
      !finalRange ||
      !Number.isFinite(finalRange.lower) ||
      !Number.isFinite(finalRange.upper) ||
      finalRange.lower >= finalRange.upper
    ) {
      return;
    }

    triggerEvent(element, Enums.Events.VOI_MODIFIED, {
      viewportId: viewport.id,
      range: finalRange,
      volumeId: viewport.getVolumeId?.(),
      VOILUTFunction: voiLutFunction,
    });
  }

  private _showHud(element: HTMLElement, windowCenter: number, windowWidth: number) {
    const parent = element.parentElement;
    if (!parent) return;
    let hud = this._huds.get(element);
    if (!hud) {
      hud = document.createElement('div');
      hud.className = 'dental-wl-hud';
      Object.assign(hud.style, {
        position: 'absolute',
        bottom: '10px',
        left: '10px',
        pointerEvents: 'none',
        zIndex: '20',
        background: 'rgba(16, 20, 26, 0.84)',
        color: '#e2e8f0',
        border: '1px solid rgba(255, 255, 255, 0.14)',
        borderRadius: '4px',
        padding: '3px 8px',
        fontSize: '11px',
        fontVariantNumeric: 'tabular-nums',
      });
      parent.appendChild(hud);
      this._huds.set(element, hud);
    }
    hud.textContent = `WL ${Math.round(windowCenter)} · WW ${Math.round(windowWidth)}`;
    hud.style.display = 'block';
  }

  private _hideHud(element: HTMLElement) {
    const hud = this._huds.get(element);
    if (hud) {
      hud.style.display = 'none';
    }
  }
}

export default DentalWindowLevelTool;
