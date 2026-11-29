// Exercise the actual installed Cornerstone GPU path, not a mocked volume API.
const {app,BrowserWindow}=require('electron');
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');
const {openScalarVolume}=require('../shared/volume/nodeCache.cjs');
const {openPlaneService}=require('../shared/volume/nativePlaneService.cjs');
const stage=path.resolve(__dirname,'../tmp/windows-legacy-diagnostic-shutdown-20261119');
const cacheRoot=process.env.ORBITAL_VOLUME_CACHE||path.resolve(__dirname,'../tmp/shared-volume-small');
const fixture=JSON.parse(fs.readFileSync(path.join(cacheRoot,'fixture.json')));
const backend=process.env.ORBITAL_VOLUME_BACKEND==='planes'?'planes':'gpu';
app.setPath('userData',path.join(cacheRoot,`electron-${process.versions.electron}-profile`));
app.whenReady().then(async()=>{
  const reportFile=path.join(cacheRoot,`${backend}-test-${process.versions.electron}.json`);
  fs.writeFileSync(reportFile,JSON.stringify({pass:false,status:'running'}));
  let window,viewerServer,rangeServer,opened,planeService;
  const started=Date.now(),requests=[];
  const resources={samples:0,peakWorkingSetMiB:0,peakGpuWorkingSetMiB:0};
  const sampler=setInterval(()=>{const metrics=app.getAppMetrics();resources.samples++;
    resources.peakWorkingSetMiB=Math.max(resources.peakWorkingSetMiB,metrics.reduce((sum,p)=>sum+p.memory.workingSetSize/1024,0));
    resources.peakGpuWorkingSetMiB=Math.max(resources.peakGpuWorkingSetMiB,...metrics.filter(p=>p.type==='GPU').map(p=>p.memory.workingSetSize/1024));
  },150);
  try {
    opened=await openScalarVolume(cacheRoot,fixture.sourceIdentity);
    if(backend==='planes')planeService=await openPlaneService({executable:path.resolve(__dirname,'../tmp/shared-plane-native/planeWorker.exe'),directory:opened.directory,manifest:opened.manifest});
    viewerServer=await require(path.join(stage,'app/dist-electron/ohifServer.js')).startOhifLocalServer();
    rangeServer=http.createServer(async(req,res)=>{
      res.setHeader('Access-Control-Allow-Origin',new URL(viewerServer.baseUrl).origin);
      const url=new URL(req.url,'http://localhost');
      if(planeService&&url.pathname==='/plane'){
        const axis=Number(url.searchParams.get('axis'));
        if(![0,1,2].includes(axis)){res.writeHead(400).end();return;}
        const m=opened.manifest,other=[0,1,2].filter(i=>i!==axis),ijk=[0,0,0];ijk[axis]=Math.floor(m.dimensions[axis]/2);
        const origin=m.origin.map((value,k)=>value+ijk[axis]*m.spacing[axis]*m.direction[axis*3+k]);
        const step=i=>m.direction.slice(i*3,i*3+3).map(v=>v*m.spacing[i]);
        try{const result=await planeService.plane({width:m.dimensions[other[0]],height:m.dimensions[other[1]],origin,u:step(other[0]),v:step(other[1])});
          const bytes=Buffer.from(result.pixels.buffer);requests.push(bytes.length);res.setHeader('Content-Length',bytes.length);res.end(bytes);
        }catch(error){res.writeHead(500).end(String(error));}return;
      }
      const offset=Number(url.searchParams.get('offset')),length=Number(url.searchParams.get('length'));
      if(url.pathname!=='/range'||!Number.isSafeInteger(offset)||!Number.isSafeInteger(length)||offset<0||length<1||length>4*1024*1024||offset+length>opened.manifest.byteLength){res.writeHead(400).end();return;}
      try{const bytes=Buffer.allocUnsafe(length);await opened.readInto(bytes,offset);requests.push(length);res.setHeader('Content-Length',length);res.end(bytes);}
      catch(error){res.destroy(error);}
    });
    await new Promise(resolve=>rangeServer.listen(0,'127.0.0.1',resolve));
    const port=rangeServer.address().port;
    window=new BrowserWindow({show:false,width:1200,height:700,webPreferences:{backgroundThrottling:false}});
    window.webContents.on('console-message',(_event,...args)=>{if(Number(args[0])>=2)console.error('renderer:',String(args[1]).slice(0,1200));});
    await window.loadURL(viewerServer.baseUrl+'/');
    const deadline=Date.now()+60000;
    // The module exposes window.cornerstone before extension init configures
    // texture support and tools. Do not race that initialization in fast fixtures.
    while(!(await window.webContents.executeJavaScript("!!window.services && window.cornerstone?.volumeLoader.getVolumeLoaderSchemes().includes('cornerstoneStreamingImageVolume')"))){
      if(Date.now()>deadline)throw Error('Cornerstone initialization timed out');
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    await window.webContents.executeJavaScript("window.__probeErrors=[];window.addEventListener('error',e=>window.__probeErrors.push(e.error?.stack||e.message));");
    const contract=fs.readFileSync(path.resolve(__dirname,'../shared/volume/manifest.cjs'),'utf8');
    const adapter=fs.readFileSync(path.resolve(__dirname,'../shared/volume/cornerstoneAdapter.cjs'),'utf8');
    const planeAdapter=fs.readFileSync(path.resolve(__dirname,'../shared/volume/cornerstonePlaneAdapter.cjs'),'utf8');
    const script=backend==='planes'?`(async()=>{
      const planeAdapter=(()=>{const module={exports:{}};${planeAdapter};return module.exports;})();
      const core=window.cornerstone,m=${JSON.stringify(opened.manifest)},engine=new core.RenderingEngine('plane-service-test');
      const start=performance.now(),ids=['plane-a','plane-c','plane-s'],planes=[];document.body.innerHTML='';
      engine.setViewports(ids.map((viewportId,i)=>{const element=document.createElement('div');element.style.cssText='position:absolute;top:0;left:'+i*390+'px;width:380px;height:600px';document.body.appendChild(element);return {viewportId,element,type:core.Enums.ViewportType.STACK};}));
      for(let i=0;i<3;i++){
        const axis=[2,1,0][i],other=[0,1,2].filter(a=>a!==axis),index=Math.floor(m.dimensions[axis]/2);
        const response=await fetch('http://127.0.0.1:${port}/plane?axis='+axis);if(!response.ok)throw Error('Native plane failed');
        const pixels=new Float32Array(await response.arrayBuffer()),imageId='native-plane:'+i;
        const origin=m.origin.map((v,k)=>v+index*m.spacing[axis]*m.direction[axis*3+k]);
        const step=a=>m.direction.slice(a*3,a*3+3).map(value=>value*m.spacing[a]);
        const cached=planeAdapter.cachePreparedPlane({core,imageId,plane:{width:m.dimensions[other[0]],height:m.dimensions[other[1]],pixels},origin,u:step(other[0]),v:step(other[1]),frameOfReferenceUID:m.frameOfReferenceUID});
        planes.push(cached);const image=cached.image;
        await engine.getViewport(ids[i]).setStack([imageId]);
        engine.getViewport(ids[i]).setProperties({voiRange:{lower:image.minPixelValue,upper:Math.max(image.minPixelValue+1,image.maxPixelValue)}});
      }
      engine.render();await new Promise(resolve=>setTimeout(resolve,600));
      const displays=ids.map(id=>{const canvas=engine.getViewport(id).getCanvas(),rgba=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;let nonBlack=0;for(let i=0;i<rgba.length;i+=4)if(rgba[i]||rgba[i+1]||rgba[i+2])nonBlack++;return {id,nonBlack};});
      const cacheBytes=core.cache.getCacheSize(),volumeCount=core.cache.getVolumes().length;
      engine.destroy();for(const plane of planes)plane.dispose();
      if(volumeCount!==0||core.cache.getCacheSize()!==0||displays.some(d=>!d.nonBlack))throw Error('Native plane display/cache test failed '+JSON.stringify({volumeCount,final:core.cache.getCacheSize(),displays}));
      return {loadedAndDisplayedMs:performance.now()-start,cacheBytes,volumeCount,finalCache:core.cache.getCacheSize(),displays};
    })()`:`(async()=>{
      const contract=(()=>{const module={exports:{}};${contract};return module.exports;})();
      const adapter=(()=>{const module={exports:{}},require=()=>contract;${adapter};return module.exports;})();
      const core=window.cornerstone,manifest=${JSON.stringify(opened.manifest)};
      core.cache.setMaxCacheSize(Math.max(core.cache.getMaxCacheSize(),manifest.byteLength*3));
      const tiny={...manifest,dimensions:[1,1,1],byteLength:2,scalarType:'int16',frames:[{...manifest.frames[0],offset:0,slope:0.5,intercept:0.25,range:[-10,-10]}]};
      const fractional=await adapter.loadPreparedVolume({core,volumeId:'prepared:fractional',manifest:tiny,readRange:async()=>new Uint8Array([246,255])});
      if(fractional.scalarData[0]!==-4.75||fractional.encoding.type!=='Float32Array')throw Error('Fractional intensity changed');
      fractional.dispose();
      const controller=new AbortController();let cancelled=false;
      try{await adapter.loadPreparedVolume({core,volumeId:'prepared:cancelled',manifest:tiny,signal:controller.signal,readRange:async()=>new Uint8Array([246,255]),onProgress:()=>controller.abort()});}
      catch(error){if(error.name!=='AbortError')throw error;cancelled=true;}
      if(!cancelled||core.cache.getVolume('prepared:cancelled'))throw Error('Cancellation published a volume');
      const initial=core.cache.getCacheSize(),start=performance.now();
      const result=await adapter.loadPreparedVolume({core,volumeId:'prepared:shared-test',manifest,
        readRange:async(offset,length,signal)=>{const response=await fetch('http://127.0.0.1:${port}/range?offset='+offset+'&length='+length,{signal});if(!response.ok)throw Error('Range rejected');return new Uint8Array(await response.arrayBuffer());}});
      const loadedMs=performance.now()-start,volume=result.volume;
      const shared=volume.imageIds.every(id=>core.cache.getImage(id).getPixelData().buffer===result.scalarData.buffer);
      if(!shared)throw Error('Pixel buffers were duplicated by adapter');
      const positions=volume.imageIds.every((id,z)=>JSON.stringify(core.metaData.get('imagePlaneModule',id).imagePositionPatient)===JSON.stringify(manifest.frames[z].position));
      if(!positions)throw Error('Frame coordinates changed');
      document.body.innerHTML='';
      const engine=new core.RenderingEngine('shared-volume-test'),ids=['a','c','s'];
      const orientations=[core.Enums.OrientationAxis.AXIAL,core.Enums.OrientationAxis.CORONAL,core.Enums.OrientationAxis.SAGITTAL];
      const inputs=ids.map((viewportId,i)=>{const element=document.createElement('div');element.style.cssText='position:absolute;top:0;left:'+i*390+'px;width:380px;height:600px';
        // These probe viewports intentionally have no OHIF ToolGroup/controller.
        // Keep their reset events from invoking the application's crosshair command.
        element.addEventListener(core.Enums.Events.CAMERA_RESET,e=>e.stopImmediatePropagation(),true);
        document.body.appendChild(element);return {viewportId,element,type:core.Enums.ViewportType.ORTHOGRAPHIC,defaultOptions:{orientation:orientations[i]}};});
      engine.setViewports(inputs);
      await core.setVolumesForViewports(engine,[{volumeId:volume.volumeId}],ids);
      engine.render();await new Promise(resolve=>setTimeout(resolve,600));
      const displays=ids.map(id=>{const v=engine.getViewport(id),canvas=v.getCanvas(),ctx=canvas.getContext('2d'),rgba=ctx.getImageData(0,0,canvas.width,canvas.height).data;let nonBlack=0;for(let i=0;i<rgba.length;i+=4)if(rgba[i]||rgba[i+1]||rgba[i+2])nonBlack++;return {id,width:canvas.width,height:canvas.height,nonBlack,camera:manifest.dimensions[2]<4?v.getCamera():undefined};});
      engine.destroy();await new Promise(resolve=>setTimeout(resolve,100));result.dispose();
      const final=core.cache.getCacheSize();
      if(final!==initial)throw Error('Pixel cache not released: '+initial+' -> '+final);
      if(displays.some(d=>!d.nonBlack))throw Error('Empty rendered plane '+JSON.stringify({displays,errors:window.__probeErrors}));
      await new Promise(resolve=>setTimeout(resolve,100));
      if(window.__probeErrors.length)throw Error(JSON.stringify(window.__probeErrors));
      return {loadedMs,shared,positions,cancelled,fractional:true,initialCache:initial,finalCache:final,displays,renderType:result.encoding.type,errors:window.__probeErrors};
    })()`;
    const result=await window.webContents.executeJavaScript(script);
    assert(requests.length>0);assert(Math.max(...requests)<=4*1024*1024);
    const nativeResources=await planeService?.stats();
    const report={pass:true,backend,electron:process.versions.electron,chromium:process.versions.chrome,totalMs:Date.now()-started,dimensions:opened.manifest.dimensions,requests:requests.length,maxRange:Math.max(...requests),resources,nativeResources,...result};
    fs.writeFileSync(path.join(cacheRoot,`${backend}-test-${process.versions.electron}.json`),JSON.stringify(report,null,2));
    console.log(JSON.stringify(report));
  }catch(error){fs.writeFileSync(reportFile,JSON.stringify({pass:false,error:String(error),backend,electron:process.versions.electron},null,2));console.error(error);process.exitCode=1;}
  finally{clearInterval(sampler);window?.destroy();await viewerServer?.close();if(rangeServer)await new Promise(resolve=>rangeServer.close(resolve));await planeService?.close();await opened?.close();app.exit(process.exitCode||0);}
});
