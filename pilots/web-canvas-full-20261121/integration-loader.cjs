const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const imp = name => JSON.stringify(path.join(__dirname, name).replaceAll('\\', '/'));
const replace = (source, before, after) => {
  if (!source.includes(before)) throw Error('CPU integration anchor missing: ' + before.slice(0,100));
  return source.replace(before, after);
};
module.exports = function(source) {
  const file = this.resourcePath.replaceAll('\\', '/');
  if (file.endsWith('/desktopNativePlanes.ts')) {
    source = `import { openWebCpuBackend } from ${imp('cpuBackend.ts')};\nimport { shouldUseInteractivePreview, makePreviewRequest } from ${imp('interactiveResolution.ts')};\n` + source;
    source += `\nwindow.addEventListener('orbital:mpr-compute-changed', () => { for (const record of session?.records.values() || []) record.requestUpdate?.(true); });\n`;
    source = replace(source, "['planes', 'web-bricks'].includes(config.backend)", "['planes', 'web-bricks', 'web-cpu'].includes(config.backend)");
    source = replace(source, "['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname)", "(config.backend === 'web-cpu' || ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname))");
    const begin = source.indexOf('    const response = await fetch(`${endpoint}/manifest?');
    const end = source.indexOf('    check();', begin);
    if (begin < 0 || end < 0) throw Error('Manifest anchor missing');
    // Replace the whole manifest fetch/validation, leaving the SOP identity guard.
    const final = source.indexOf('    const sourceSops', end);
    if (final < 0) throw Error('Manifest end missing');
    source = source.slice(0, begin) + `    const cpu = await openWebCpuBackend(imageIds, displaySet, abort.signal);\n    const manifest = cpu.manifest;\n    check();\n` + source.slice(final);
    source = replace(source, 'const current: any = { manifest,', 'const current: any = { cpu, manifest,');
    source = replace(source, '    const result = await current.queue.request(key, { ...geometry, curved: true });', `    let result;
    for(;;){
      await current.cpu?.waitCurved();
      try{result=await current.queue.request(key,{...geometry,curved:true});break;}
      catch(error){if(error.name==='AbortError'&&current.cpu?.isIsolation()&&!current.closed)continue;throw error;}
    }`);
    source = replace(source, '      maxKeys: 5,', '      maxKeys: 5, onCancel: key => current.cpu?.cancelViewport?.(key), roundRobin: Boolean(current.cpu),');
    source = replace(source, '  const pump = createProgressivePlanePump({', '  const pump = createProgressivePlanePump({\n    pipeline: Boolean(current.cpu),');
    source = replace(source, '      pump.request({ geometry, input, camera, version });', `      if (current.cpu) {
        if (force === 'background' && pump.busy) return;
        if (!current.cpu.ready && viewportId === 'mpr-axial') current.cpu.prioritizeSlice?.(record.index);
        clearTimeout(record.refineTimer); record.refineTimer = 0;
        const now = performance.now();
        const interactive = shouldUseInteractivePreview({
          computeMode: current.cpu.getComputeMode?.() || 'cpu',
          diagnosticRunning: Boolean(current.cpu.diagnosticRunning),
          manifest: current.manifest,
          camera,
          geometry,
          slab,
          force,
          now,
          lastCameraAt: record.lastCameraAt || 0,
          busy: pump.busy,
        });
        if (force !== 'background' && force !== 'refine') record.lastCameraAt = now;
        const preview = interactive ? makePreviewRequest(geometry, input) : null;
        const renderGeometry = preview ? preview.renderGeometry : geometry;
        const reqInput = preview ? preview.previewInput : input;
        const multiBand = (renderGeometry.width * renderGeometry.height * (reqInput.slab || 1)) > 8000000;
        const activeTarget = pump.active;
        const cancelActive = force !== 'background' && Boolean(activeTarget && (activeTarget.isRefine || activeTarget.multiBand));
        if (cancelActive) {
          record.webVersion = (record.webVersion || 0) + 1;
          current.queue.cancel?.(viewportId);
        } else if (record.webVersion === undefined) {
          record.webVersion = 0;
        }
        const cpuVersion = record.webVersion;
        const target = { geometry, renderGeometry, input: reqInput, camera, version: cpuVersion, partial: interactive, isRefine: force === 'refine', multiBand };
        if (force === true || force === 'background' || force === 'refine' || cancelActive || !pump.busy) {
          if (record.cpuFrame) { cancelAnimationFrame(record.cpuFrame); record.cpuFrame = 0; record.cpuPendingTarget = null; }
          pump.request(target);
        } else {
          record.cpuPendingTarget = target;
          if (!record.cpuFrame) {
            record.cpuFrame = requestAnimationFrame(() => {
              record.cpuFrame = 0;
              const nextTarget = record.cpuPendingTarget;
              record.cpuPendingTarget = null;
              if (nextTarget && !current.closed && record.viewport === viewport && record.requestUpdate === onCamera) pump.request(nextTarget);
            });
          }
        }
      } else pump.request({ geometry, input, camera, version });`);
    source = replace(source, 'cancelAnimationFrame(record.previewFrame); record.previewFrame = 0;', 'cancelAnimationFrame(record.previewFrame); record.previewFrame = 0; cancelAnimationFrame(record.cpuFrame); record.cpuFrame = 0; record.cpuPendingTarget = null; clearTimeout(record.refineTimer); record.refineTimer = 0;');
    source = replace(source, '        const result = await current.queue.request(viewportId, { ...geometry, viewportId });', '        record.initialLoaded = current.cpu?.loadedSlices || 0;\n        const result = await current.queue.request(viewportId, { ...geometry, viewportId });');
    source = replace(source, '  notify();\n  viewport.render();\n  return unbind;', '  notify();\n  viewport.render();\n  if (current.cpu && (current.cpu.loadedSlices > (record.initialLoaded || 0) || (current.cpu.ready && (record.initialLoaded || 0) < current.manifest.frames.length))) onCamera(true);\n  return unbind;');
    source = replace(source, '    session = current;', `    if(current.cpu){
      current.cpu.getQueueState=()=>current.queue.state;
      const onSlicesUpdated=(ev)=>{
        if(current.closed||session!==current)return;
        const complete=Boolean(ev?.detail?.complete);
        if(!complete&&current.cpu.userInFlight>0)return;
        for(const rec of current.records.values()){
          if(!rec.viewport||!rec.requestUpdate)continue;
          if(!complete&&rec.id==='mpr-axial'&&current.cpu.hasSlice?.(rec.index))continue;
          if(!rec.applying&&!rec.presenting)rec.requestUpdate(complete?true:'background');
          else if(complete)setTimeout(()=>{if(!current.closed&&session===current&&rec.viewport&&rec.requestUpdate)rec.requestUpdate(true);},0);
        }
      };
      window.addEventListener('orbital:web-cpu-slices-updated',onSlicesUpdated);
      current.unbindCpuSlices=()=>window.removeEventListener('orbital:web-cpu-slices-updated',onSlicesUpdated);
    }
    session = current;`);
    source = replace(source, '    if (record.applying || record.presenting || current.closed) return;', "    if (current.cpu && !current.cpu.allowsViewport(viewportId)) return;\n    if (record.applying || record.presenting || current.closed) return;");
    source = replace(source, '    if (result.stale || current.closed || record.viewport !== viewport ||', '    if ((current.cpu && !current.cpu.allowsViewport(viewportId)) || result.stale || current.closed || record.viewport !== viewport ||');
    source = replace(source, 'if (force !== true && samePlane(', "if (force !== true && force !== 'background' && force !== 'refine' && samePlane(");
    source = replace(source, '      record.requested = geometry; record.pending = true;', `      if (force === 'background') input.__backgroundRedraw = true;
      if (current.cpu) input.__diagnostic = current.cpu.recordRequest(viewportId);
      record.requested = geometry; record.pending = true;`);
    source = replace(source, 'const publish = async ({ geometry, camera, version = undefined }, result) => {', 'const publish = async ({ geometry, renderGeometry = geometry, camera, input, version = undefined, partial = false }, result) => {');
    source = replace(source, '    const properties = rememberPresentation(), old = record.resource;', `    const diagnosticStart=performance.now();
    const properties = rememberPresentation(), old = record.resource;`);
    source = replace(source, '    const replacement = cachePlane(current, record, geometry, result.value);', '    const rasterGeometry = renderGeometry || geometry;\n    const replacement = cachePlane(current, record, rasterGeometry, result.value);');
    source = replace(source, '      record.partial = !!result.value.partial; record.awaitingRender = true;', '      record.partial = Boolean(partial || result.value.partial); record.awaitingRender = true;');
    source = replace(source, '      old.dispose(); viewport.render();', `      if (current.cpu) record.diagnosticRender = { requestId:input?.__diagnostic?.id||null, viewportId, publicationStartedAt:diagnosticStart, requestedAt:input?.__diagnostic?.requestedAt };
      old.dispose(); viewport.render();`);
    source = replace(source, "const { cachePreparedPlane, planeDisplayProperties } = require('../../../../shared/volume/cornerstonePlaneAdapter.cjs');", "const { cachePreparedPlane, planeDisplayProperties, replacePreparedPlaneInPlace } = require('../../../../shared/volume/cornerstonePlaneAdapter.cjs');");
    source = replace(source, '    viewport.setDefaultProperties?.(properties);\n    try {\n      await viewport.setStack([replacement.image.imageId]);\n      if (current.closed) throw new DOMException(\'Cancelled\', \'AbortError\');\n      viewport.setProperties(properties);\n      viewport.setCamera(cameraNow);', `    let updatedInPlace = false;
    try {
      updatedInPlace = Boolean(current.cpu) && replacePreparedPlaneInPlace({
        core, viewport, image: replacement.image, origin: rasterGeometry.origin, u: rasterGeometry.u, v: rasterGeometry.v, previousImage: old?.image, properties,
      });
      if (!updatedInPlace) {
        viewport.setDefaultProperties?.(properties);
        await viewport.setStack([replacement.image.imageId]);
        if (current.closed) throw new DOMException('Cancelled', 'AbortError');
        viewport.setProperties(properties);
        viewport.setCamera(cameraNow);
      }`);
    source = replace(source, '    const crosshairs = group?.getToolInstance(\'Crosshairs\');', `    if (current.cpu) current.cpu.recordPresentation({stage:'publish',inPlace:updatedInPlace,requestId:input?.__diagnostic?.id||null,viewportId,publishMs:performance.now()-diagnosticStart,requestToPublishMs:input?.__diagnostic?performance.now()-input.__diagnostic.requestedAt:null});
    if (current.cpu && partial && !current.closed && record.viewport === viewport && record.requestUpdate === onCamera) {
      const scheduleRefine = () => {
        clearTimeout(record.refineTimer);
        record.refineTimer = setTimeout(() => {
          record.refineTimer = 0;
          if (current.closed || record.viewport !== viewport || record.requestUpdate !== onCamera || record.cpuPendingTarget || !samePlane(record.requested, geometry)) return;
          if (record.applying || record.presenting) { scheduleRefine(); return; }
          onCamera('refine');
        }, 150);
      };
      scheduleRefine();
    }
    const crosshairs = group?.getToolInstance('Crosshairs');`);
    source = replace(source, '      record.awaitingRender = false; notify();', `      if(current.cpu && record.diagnosticRender){const d=record.diagnosticRender;current.cpu.recordPresentation({stage:'render-event',requestId:d.requestId,viewportId,publicationToRenderEventMs:performance.now()-d.publicationStartedAt,requestToRenderEventMs:d.requestedAt?performance.now()-d.requestedAt:null});record.diagnosticRender=null;}
      record.awaitingRender = false; notify();`);
    source = replace(source, "VOILUTFunction: 'LINEAR' };", "VOILUTFunction: 'LINEAR', invert: cpu.geometry.invert };");
    source = replace(source, 'if (current.webBricks) return current.webBricks.calculate(geometry);', 'if (current.cpu) return current.cpu.calculate(geometry);\n        if (current.webBricks) return current.webBricks.calculate(geometry);');
    source = replace(source, 'if (current.webBricks) { current.webBricks.close(); return; }', 'if (current.cpu) { current.cpu.close(); return; }\n        if (current.webBricks) { current.webBricks.close(); return; }');
    source = replace(source, 'const imageSlot = current.webBricks ? sequence % 8 : sequence;', 'const imageSlot = (current.webBricks || current.cpu) ? sequence % 8 : sequence;');
    source = replace(source, '    for (const record of current.records.values()) {', `    current.unbindCpuSlices?.();
    const sourceIdentity = \`\${current.manifest.seriesInstanceUID}:\${current.manifest.sourceIdentity}:\${current.manifest.frameOfReferenceUID || ''}\`;
    for (const item of annotation.state.getAllAnnotations()) if (item.metadata?.dentalVolumeId === sourceIdentity) annotation.state.removeAnnotation(item.annotationUID);
    for (const record of current.records.values()) {`);
    source = replace(source, "const existing = current.webBricks && annotation.state", "const existing = (current.webBricks || current.cpu) && annotation.state");
    // Always retain the previous image while a new exact raster is being prepared.
    source = replace(source, 'if (current.webBricks) viewport.fillWithBackgroundColor', 'if (current.webBricks || current.cpu) viewport.fillWithBackgroundColor');
    return source;
  }
  if (file.endsWith('/OHIFCornerstoneViewport.tsx')) {
    source = `import WebCpuTools from ${imp('WebCpuTools.tsx')};\n` + source;
    source = replace(source, '!nativePlanes && MPR_VIEWPORT_IDS.includes(viewportId)', 'MPR_VIEWPORT_IDS.includes(viewportId)');
    source = replace(source, "{viewportId === 'mpr-3d' && <AutomaticPanoramaPane", "{viewportId === 'mpr-3d' && <WebCpuTools />}\n          {viewportId === 'mpr-3d' && <AutomaticPanoramaPane");
    return source;
  }
  if (file.endsWith('/ImplantEditor.tsx')) return source.replaceAll('viewport?.getVolumeId?.()', '(viewport?.getVolumeId?.() || viewport?.getSourceVolumeIdentity?.())');
  if (file.endsWith('/commandsModule.ts')) return source.replaceAll('viewport.getVolumeId?.()', '(viewport.getVolumeId?.() || viewport.getSourceVolumeIdentity?.())');
  if (file.endsWith('/RenderingModeControl.tsx')) return `export {default} from ${imp('MemoryControl.tsx')};`;
  if (file.endsWith('/filesToStudies.js')) return source.replace('METADATA_PARSE_CONCURRENCY = 32', 'METADATA_PARSE_CONCURRENCY = (typeof navigator !== "undefined" && ((navigator.deviceMemory || 4) <= 4 || (navigator.hardwareConcurrency || 2) <= 4)) ? 4 : 12');
  if (file.endsWith('/@cornerstonejs/dicom-image-loader/dist/esm/shared/decoders/decodeJPEG2000.js')) {
    return replace(source, '    const imageFrame = new Uint8Array(decodedBufferInWASM.length);\n    imageFrame.set(decodedBufferInWASM);\n', '');
  }
  if (file.endsWith('/@cornerstonejs/dicom-image-loader/dist/esm/decodeImageFrameWorker.js')) {
    source = replace(source, "import { expose } from 'comlink';", "import { expose, transfer } from 'comlink';");
    return replace(source, '    callbackFn?.(postProcessed);\n    return postProcessed;', `    callbackFn?.(postProcessed);
    const pd = postProcessed?.pixelData;
    if (!callbackFn && !options?.targetBuffer?.arrayBuffer && pd && pd.buffer instanceof ArrayBuffer && pd.buffer !== pixelData?.buffer && pd.byteOffset === 0 && pd.byteLength === pd.buffer.byteLength) {
        return transfer(postProcessed, [pd.buffer]);
    }
    return postProcessed;`);
  }
  if (file.endsWith('/@cornerstonejs/dicom-image-loader/dist/esm/imageLoader/setPixelDataType.js')) {
    return replace(source, '        const typedArray = new TypedArray(imageFrame.pixelData);\n        imageFrame.pixelData = typedArray;', `        const pd = imageFrame.pixelData;
        if (!(pd instanceof TypedArray) || !(pd.buffer instanceof ArrayBuffer) || pd.byteOffset !== 0 || pd.byteLength !== pd.buffer.byteLength) {
            imageFrame.pixelData = new TypedArray(pd);
        }`);
  }
  if (file.endsWith('/@cornerstonejs/dicom-image-loader/dist/esm/imageLoader/createImage.js')) {
    source = replace(source,
      "    const canvas = document.createElement('canvas');\n    const imageFrame = getImageFrame(imageId);",
      "    const imageFrame = getImageFrame(imageId);\n    const needsCanvas = isColorImageFn(imageFrame.photometricInterpretation) || (transferSyntax === '1.2.840.10008.1.2.4.50' && imageFrame.bitsAllocated === 8 && (imageFrame.samplesPerPixel === 3 || imageFrame.samplesPerPixel === 4));\n    let canvas = needsCanvas ? document.createElement('canvas') : undefined;");
    source = replace(source,
      "                const typedArray = arrayBuffer\n                    ? new TypedArrayConstructor(arrayBuffer, offset, length)\n                    : new TypedArrayConstructor(imageFrame.pixelData);",
      "                const pd = imageFrame.pixelData;\n                const typedArray = arrayBuffer\n                    ? new TypedArrayConstructor(arrayBuffer, offset, length)\n                    : (pd instanceof TypedArrayConstructor && pd.buffer instanceof ArrayBuffer && pd.byteOffset === 0 && pd.byteLength === pd.buffer.byteLength)\n                        ? pd\n                        : new TypedArrayConstructor(pd);");
    return replace(source,
      "                if (isColorConversionRequired(imageFrame)) {\n                    canvas.height = imageFrame.rows;",
      "                if (isColorConversionRequired(imageFrame)) {\n                    canvas ||= document.createElement('canvas');\n                    canvas.height = imageFrame.rows;");
  }
  if (file.endsWith('/@cornerstonejs/dicom-image-loader/dist/esm/shared/decoders/decodeHTJ2K.js')) {
    source = replace(source,
      "    const decoder = new local.codec.HTJ2KDecoder();\n",
      "    const decoder = new local.codec.HTJ2KDecoder();\n    try {\n");
    source = replace(source,
      "    const imageFrame = new Uint8Array(decodedBufferInWASM.length);\n    imageFrame.set(decodedBufferInWASM);\n",
      "");
    return replace(source,
      "        ...encodedImageInfo,\n    };\n}",
      "        ...encodedImageInfo,\n    };\n    } finally {\n        decoder.delete();\n    }\n}");
  }
  return source;
};
