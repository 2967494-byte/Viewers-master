import React, { useEffect, useRef, useState } from 'react';
import { cache, eventTarget, EVENTS as csEvents, Enums, getRenderingEngines } from '@cornerstonejs/core';
import { getViewerOpenTracker, MPR_TELEMETRY_IDS } from '@ohif/core/src/constants/orbitalOpenTelemetry';
import { CPU_PREPARATION_EVENT, getCpuPreparationDiagnostics } from '@ohif/core/src/constants/orbitalCpuPreparation';
import { useSystem } from '@ohif/core';
import './LoadingProgressBar.css';

/** Loading follows the viewport boundary and never consumes toolbar space. */
export default function LoadingProgressBar() {
  const { servicesManager } = useSystem();
  const root = useRef<HTMLDivElement>(null);
  const [state, setState] = useState({ percent: 0, visible: false, done: false, loaded: 0, total: 0, failed: 0, cpu: false });
  useEffect(() => {
    const { displaySetService, viewportGridService } = servicesManager.services;
    if (!displaySetService) return;
    let timer: ReturnType<typeof setTimeout>;
    let total = 0;
    let expected = new Set<string>();
    let seen = new Set<string>();
    let failed = new Set<string>();
    let identities = new Set<string>();
    let finished = false;
    let disposed = false;
    let cpuActive = false;
    const publish = (percent: number, done = false) => {
      if (disposed) return;
      clearTimeout(timer);
      finished = done;
      setState({ percent, done, visible: true, loaded: seen.size, total, failed: failed.size, cpu: false });
      if (getViewerOpenTracker()?.progress(seen.size, total, failed.size)) {
        // Confirm new full-volume frames in all three planes, not stale partial draws.
        getRenderingEngines().forEach(engine => {
          const ids = engine.getViewports().map(viewport => viewport.id).filter(id => MPR_TELEMETRY_IDS.includes(id));
          if (ids.length) engine.renderViewports(ids);
        });
      }
      if (done) timer = setTimeout(() => setState(s => ({ ...s, visible: false })), 2000);
    };
    const update = () => {
      if (!total || cpuActive) return;
      const loaded = seen.size;
      publish(Math.min(100, Math.floor((loaded * 100) / total)), loaded >= total);
    };
    const applyCpuState = (detail: any) => {
      if (!detail || disposed) return;
      const stateName = detail.state || (detail.type === 'loading' ? 'preparing' : detail.type);
      if (stateName === 'preparing') {
        const cpuTotal = Number(detail.total) || total;
        if (!cpuTotal) return;
        const cpuLoaded = Math.max(0, Math.min(cpuTotal, Number(detail.loaded) || 0));
        const percent = Math.min(99, Math.floor((cpuLoaded * 100) / cpuTotal));
        cpuActive = true;
        clearTimeout(timer);
        finished = false;
        setState({ percent, done: false, visible: true, loaded: cpuLoaded, total: cpuTotal, failed: 0, cpu: true });
      } else if (stateName === 'ready') {
        const cpuTotal = Number(detail.total) || Number(detail.loaded) || total;
        if (!cpuTotal) return;
        cpuActive = true;
        clearTimeout(timer);
        finished = true;
        setState({ percent: 100, done: true, visible: true, loaded: cpuTotal, total: cpuTotal, failed: 0, cpu: true });
        timer = setTimeout(() => setState(s => ({ ...s, visible: false })), 2000);
      } else if (['error', 'cancelled', 'closed'].includes(stateName)) {
        cpuActive = false;
        clearTimeout(timer);
        finished = false;
        setState({ percent: 0, visible: false, done: false, loaded: 0, total: 0, failed: 0, cpu: false });
      }
    };
    const refreshSets = () => {
      let sets =
        displaySetService.getActiveDisplaySets?.() ?? displaySetService.activeDisplaySets ?? [];
      const viewports = viewportGridService?.getState?.()?.viewports;
      if (viewports?.size) {
        const displayed = new Set([...viewports.values()].flatMap((viewport: any) => viewport.displaySetInstanceUIDs || []));
        sets = sets.filter(ds => displayed.has(ds.displaySetInstanceUID));
      }
      const nextIdentities = new Set<string>(
        sets.map(ds => ds.displaySetInstanceUID || ds.SeriesInstanceUID)
      );
      const nextExpectedList = sets.flatMap(
        ds => ds.imageIds || ds.images?.map(image => image.imageId).filter(Boolean) || []
      );
      const nextTotal = Math.max(
        nextExpectedList.length,
        sets.reduce((sum, ds) => sum + (ds.numImageFrames || ds.images?.length || 0), 0)
      );
      const sameIdentities =
        identities.size === nextIdentities.size &&
        [...nextIdentities].every(id => identities.has(id));
      if (
        sameIdentities &&
        nextTotal === total &&
        nextExpectedList.length === expected.size &&
        (nextExpectedList.length === 0 ||
          (expected.has(nextExpectedList[0]) &&
            expected.has(nextExpectedList[nextExpectedList.length - 1])))
      ) {
        return;
      }
      const changedStudy =
        identities.size &&
        nextIdentities.size &&
        ![...nextIdentities].some(id => identities.has(id));
      if (changedStudy) {
        seen = new Set();
        failed = new Set();
        finished = false;
        if (getCpuPreparationDiagnostics()?.ui()?.state !== 'preparing') cpuActive = false;
      }
      identities = nextIdentities;
      expected = new Set(nextExpectedList);
      seen = new Set([...seen].filter(id => expected.has(id)));
      failed = new Set([...failed].filter(id => expected.has(id)));
      total = Math.max(expected.size, nextTotal);
      expected.forEach(id => {
        if (cache.getImage(id)) seen.add(id);
      });
      if (!cpuActive) {
        if (total) update();
        else {
          clearTimeout(timer);
          setState({ percent: 0, visible: false, done: false, loaded: 0, total: 0, failed: 0, cpu: false });
        }
      }
    };
    const imageLoaded = event => {
      const id = event.detail?.image?.imageId;
      if (cpuActive || !id || seen.has(id) || !expected.has(id)) return;
      seen.add(id);
      failed.delete(id);
      if (!finished) update();
    };
    const volumeProgress = event => {
      if (cpuActive) return;
      if (finished && event.type !== csEvents.IMAGE_VOLUME_LOADING_COMPLETED) return;
      const volume = cache.getVolume(event.detail?.volumeId);
      const ids = volume?.imageIds || [];
      // Prepared desktop frames have local cache IDs but refer to the same
      // original display-set frames. Only this validated adapter may map them;
      // derived labelmaps must not complete their source study's progress.
      const sourceIds = volume?.additionalDetails?.desktopPreparedVolume === true &&
        volume.referencedImageIds?.length === ids.length ? volume.referencedImageIds : ids;
      if (ids.length && !expected.size) refreshSets();
      // A completion event also fires after failed frames. Only actual cached
      // pixels/full-resolution frames count; errors must never show green 100%.
      if (seen.size < total || failed.size > 0) {
        ids.forEach((id, i) => {
          const sourceId = sourceIds[i];
          if (!expected.has(sourceId)) return;
          if (cache.getImage(id) || volume?.cachedFrames?.[i] === Enums.ImageQualityStatus.FULL_RESOLUTION) {
            seen.add(sourceId);
            failed.delete(sourceId);
          }
        });
        if (sourceIds.some(id => expected.has(id))) update();
      }
      if (event.type === csEvents.IMAGE_VOLUME_LOADING_COMPLETED && failed.size) getViewerOpenTracker()?.fail('slice-load-failed');
    };
    const imageFailed = event => {
      const id = event.detail?.imageId;
      if (cpuActive || !expected.has(id) || seen.has(id)) return;
      failed.add(id);
      update();
    };
    const onCpuPreparation = (event: any) => applyCpuState(event?.detail ?? getCpuPreparationDiagnostics()?.ui());
    const onWebCpuProgress = (event: any) => {
      if (!getCpuPreparationDiagnostics() || event?.detail?.type === 'closed') applyCpuState(event?.detail);
    };
    const onReleaseStudy = () => {
      cpuActive = false;
      clearTimeout(timer);
      finished = false;
      setState({ percent: 0, visible: false, done: false, loaded: 0, total: 0, failed: 0, cpu: false });
    };
    refreshSets();
    const currentCpu = getCpuPreparationDiagnostics()?.ui();
    if (currentCpu && ['preparing', 'ready'].includes(currentCpu.state)) applyCpuState(currentCpu);
    const subscription = displaySetService.subscribe(
      displaySetService.EVENTS.DISPLAY_SETS_ADDED,
      refreshSets
    );
    const changed = displaySetService.EVENTS.ACTIVE_DISPLAY_SETS_CHANGED;
    const activeSubscription = changed ? displaySetService.subscribe(changed, refreshSets) : null;
    const gridSubscriptions = ['GRID_STATE_CHANGED', 'VIEWPORTS_READY', 'LAYOUT_CHANGED']
      .map(name => viewportGridService?.EVENTS?.[name])
      .filter(Boolean)
      .map(event => viewportGridService.subscribe(event, refreshSets));
    eventTarget.addEventListener(csEvents.IMAGE_LOADED, imageLoaded);
    eventTarget.addEventListener(csEvents.IMAGE_VOLUME_LOADING_COMPLETED, volumeProgress);
    if (csEvents.IMAGE_VOLUME_MODIFIED) eventTarget.addEventListener(csEvents.IMAGE_VOLUME_MODIFIED, volumeProgress);
    const failureEvents = [csEvents.IMAGE_LOAD_FAILED, csEvents.IMAGE_LOAD_ERROR].filter(Boolean);
    failureEvents.forEach(event => eventTarget.addEventListener(event, imageFailed));
    window.addEventListener(CPU_PREPARATION_EVENT, onCpuPreparation);
    window.addEventListener('orbital:web-cpu-progress', onWebCpuProgress);
    window.addEventListener('orbital:release-study-resources', onReleaseStudy);
    return () => {
      disposed = true;
      clearTimeout(timer);
      subscription.unsubscribe();
      activeSubscription?.unsubscribe();
      gridSubscriptions.forEach(subscription => subscription.unsubscribe());
      eventTarget.removeEventListener(csEvents.IMAGE_LOADED, imageLoaded);
      eventTarget.removeEventListener(csEvents.IMAGE_VOLUME_LOADING_COMPLETED, volumeProgress);
      if (csEvents.IMAGE_VOLUME_MODIFIED) eventTarget.removeEventListener(csEvents.IMAGE_VOLUME_MODIFIED, volumeProgress);
      failureEvents.forEach(event => eventTarget.removeEventListener(event, imageFailed));
      window.removeEventListener(CPU_PREPARATION_EVENT, onCpuPreparation);
      window.removeEventListener('orbital:web-cpu-progress', onWebCpuProgress);
      window.removeEventListener('orbital:release-study-resources', onReleaseStudy);
    };
  }, [servicesManager]);
  if (!state.visible) return null;
  return (
    <div
      ref={root}
      className={['orbital-load-boundary', state.done && 'is-done', state.cpu && 'is-cpu'].filter(Boolean).join(' ')}
      role="progressbar"
      aria-label={state.done ? 'Открытые серии загружены' : 'Загрузка открытых серий'}
      aria-valuetext={`Загружено ${state.loaded} из ${state.total} срезов${state.failed ? `, ошибок: ${state.failed}` : ''}`}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={state.percent}
    >
      <div className="orbital-load-track" />
      <div
        className="orbital-load-front"
        style={{ width: `${state.percent}%` }}
      >
        <div className="orbital-load-line" />
        <span className="orbital-load-dot" />
        <span
          className={['orbital-load-percent', state.percent < 8 && 'at-start']
            .filter(Boolean)
            .join(' ')}
        >
          {state.done ? '✓ 100%' : `${state.percent}%`} · {state.loaded}/{state.total}
          {state.failed > 0 && ` · ошибок: ${state.failed}`}
        </span>
      </div>
    </div>
  );
}
