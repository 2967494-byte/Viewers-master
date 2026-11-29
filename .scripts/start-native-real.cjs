// Interactive real-study probe. Its cache/profile are separate from both the
// synthetic demo and the installed Windows application. No server deployment.
const {app,BrowserWindow,dialog,ipcMain}=require('electron');
const {Worker}=require('node:worker_threads');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const repo=path.resolve(__dirname,'..'),root=path.join(repo,'tmp/windows-shared-volume-ui');
const profile=path.join(root,'profiles','real-native-'+process.versions.electron);
const smoke=process.argv.includes('--smoke')||process.env.ORBITAL_REAL_SMOKE==='1';
const requested=process.env.ORBITAL_REAL_SOURCE||process.argv.slice(2).find(arg=>!arg.startsWith('--'));
fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);
process.env.ORBITAL_VOLUME_BACKEND='planes';process.env.ORBITAL_LOCAL_ORIGINAL='1';
let window,worker,server,stopping=false;
let switching=false;
let activeSource;
let smokeCancelNext=false;
const consoleErrors=[];
const cancellation=new SharedArrayBuffer(4),cancelFlag=new Int32Array(cancellation);
async function stop(){
  if(stopping)return;stopping=true;Atomics.store(cancelFlag,0,1);
  if(window&&!window.isDestroyed())window.destroy();
  if(worker){const active=worker;await Promise.race([new Promise(resolve=>active.once('exit',resolve)),new Promise(resolve=>setTimeout(resolve,3000))]);await active.terminate();}
  await server?.close();app.quit();
}
app.on('window-all-closed',()=>{void stop();});
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function openStudy(chosen){
  // Navigating away ends the old renderer session before native resources and
  // the old loopback server are closed. Never reuse its registry/worker for B.
  if(server){
    await window.webContents.executeJavaScript(`window.dispatchEvent(new Event('beforeunload'));`).catch(()=>{});
  }
  await window.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent('<!doctype html><html lang="ru"><meta charset="utf-8"><title>Подготовка снимка</title><body style="background:#141920;color:#dbe4f0;font:18px system-ui;display:grid;place-content:center;height:90vh"><h2>Подготовка исследования</h2><p id="phase">Проверяем DICOM…</p><progress id="progress" style="width:420px"></progress><p style="color:#93a2b6;font-size:14px">Для отмены закройте это окно. Исходные файлы сохраняются.</p></body></html>'));
  const previous=server;server=null;
  if(smoke)assert(await window.webContents.executeJavaScript(`window.orbitalNativeStudy.openFolder().then(()=>false,()=>true)`),'folder IPC must reject a non-loopback page');
  await previous?.close();
  Atomics.store(cancelFlag,0,0);
  const started=Date.now();
  const result=await new Promise((resolve,reject)=>{
    worker=new Worker(path.join(repo,'shared/volume/importWorker.cjs'),{workerData:{sourceDirectory:chosen,studiesRoot:path.join(profile,'Studies'),cancellation}});
    let completed=false;
    worker.on('message',message=>{
      if(message.error){reject(Error(message.error));return;}
      if(message.result){completed=true;resolve(message.result);return;}
      if(message.progress&&!window.isDestroyed()){
        const p=message.progress,label={checking:'Проверяем исходные файлы',indexing:'Подготавливаем метаданные',volume:'Подготавливаем объём'}[p.phase];
        void window.webContents.executeJavaScript(`document.getElementById('phase').textContent=${JSON.stringify(label+' · '+p.completed+' из '+p.total)};document.getElementById('progress').max=${Number(p.total)};document.getElementById('progress').value=${Number(p.completed)};`).catch(()=>{});
      }
    });
    worker.on('error',reject);worker.on('exit',code=>{if(!completed)reject(Error('Подготовка снимка остановлена ('+code+')'));});
  });
  const prepareMs=Date.now()-started;
  if(smoke)console.log(JSON.stringify({phase:'prepared',prepareMs,dimensions:result.dimensions,auxiliaryFiles:result.auxiliaryFiles||0,reused:result.reused}));
  await worker.terminate();worker=null;
  global.__orbitalPreparedStudies=new Map([[result.seriesInstanceUID,result]]);
  server=await require(path.join(root,'app/dist-electron/ohifServer.js')).startOhifLocalServer();
  if(smoke)console.log(JSON.stringify({phase:'server-ready'}));
  if(!smoke)window.maximize();
  const openStarted=Date.now(),requests={ranges:0,planes:0,curved:0,dicom:0};
  window.webContents.session.webRequest.onBeforeRequest((details,callback)=>{
    if(details.url.includes('/desktop-volume/v1/range?'))requests.ranges++;
    if(details.url.includes('/desktop-volume/v1/plane?'))requests.planes++;
    if(details.url.includes('/desktop-volume/v1/curved-raster?'))requests.curved++;
    if(/\.dcm(?:\?|$)/i.test(details.url))requests.dicom++;callback({});
  });
  await window.loadURL(server.baseUrl+'/v/'+result.studyId);
  if(smoke)console.log(JSON.stringify({phase:'viewer-document-loaded'}));
  activeSource=chosen;
  return {result,prepareMs,openStarted,requests};
}
app.whenReady().then(async()=>{
  if(smoke)fs.writeFileSync(path.join(root,'real-native-'+process.versions.electron+'.json'),JSON.stringify({pass:false,status:'preparing'}));
  const chosen=requested || (await dialog.showOpenDialog({title:'Выберите папку одной серии DICOM',properties:['openDirectory']})).filePaths[0];
  if(!chosen){app.quit();return;}
  window=new BrowserWindow({show:!smoke,width:1440,height:1000,title:'ORBITAL 3D — локальный тест реального снимка',
    webPreferences:{backgroundThrottling:false,nodeIntegration:false,contextIsolation:true,preload:path.join(__dirname,'native-study-preload.cjs')}});
  window.setMenuBarVisibility(false);
  if(smoke)window.webContents.on('console-message',(_event,level,message)=>{if(level>=3)consoleErrors.push(String(message).slice(0,1200));});
  ipcMain.handle('orbital-native-study:open-folder',async event=>{
    const frame=event.senderFrame;
    if(stopping||!server||event.sender!==window.webContents||frame!==window.webContents.mainFrame||
      new URL(frame.url).origin!==new URL(server.baseUrl).origin)throw Error('Недоступный источник запроса');
    if(switching)return {busy:true};
    switching=true;const previousSource=activeSource;
    try{
      let selection;
      if(smoke&&smokeCancelNext){smokeCancelNext=false;selection={filePaths:[]};}
      else selection=smoke&&process.env.ORBITAL_REAL_SWITCH_SOURCE
        ? {filePaths:[process.env.ORBITAL_REAL_SWITCH_SOURCE]}
        : await dialog.showOpenDialog(window,{title:'Выберите папку одной серии DICOM',properties:['openDirectory']});
      if(!selection.filePaths[0])return {cancelled:true};
      await openStudy(selection.filePaths[0]);return {opened:true};
    }catch(error){
      if(worker){await worker.terminate();worker=null;}
      if(!stopping&&previousSource){await openStudy(previousSource);if(!smoke)dialog.showErrorBox('Не удалось подготовить новое исследование',String(error.message||error));}
      return {error:String(error.message||error)};
    }finally{switching=false;}
  });
  const {result,prepareMs,openStarted,requests}=await openStudy(chosen);
  if(smoke){
    const deadline=Date.now()+30000;let state,lastDiagnostic=0;
    do{
      await wait(150);state=await window.webContents.executeJavaScript(`(()=>({ready:window.__orbitalNativePlanes?.ready,status:[...document.querySelectorAll('[data-native-viewport] [role="status"]')].map(e=>e.textContent),errors:[...[...document.querySelectorAll('[role="alert"]')].map(e=>e.textContent),document.getElementById('orbital-study-loader')?.shadowRoot?.querySelector('.study-loading-error')?.textContent].filter(Boolean),volumes:window.cornerstone?.cache.getVolumes().length}))()`);
      if(state.errors.length)throw Error(state.errors.join('\n'));
      if(Date.now()-lastDiagnostic>3000){
        lastDiagnostic=Date.now();
        const diagnostic=await window.webContents.executeJavaScript(`(()=>({path:location.pathname,domErrors:document.body.innerText.match(/(?:TypeError|ReferenceError|Error:)[^\\n]*/g),canvas:document.querySelectorAll('canvas').length,config:window.config?.desktopPreparedVolume}))()`);
        console.log(JSON.stringify({phase:'waiting',state,diagnostic,consoleErrors}));
      }
      if(state.ready&&state.status.length===3&&state.status.every(s=>/^\d+ \/ \d+$/.test(s)))break;
    }while(Date.now()<deadline);
    assert(state.ready&&state.status.length===3&&state.status.every(s=>/^\d+ \/ \d+$/.test(s)),JSON.stringify(state));
    await window.webContents.executeJavaScript('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))');
    const displays=await window.webContents.executeJavaScript(`(()=>{const e=window.services.cornerstoneViewportService.getRenderingEngine();return ['mpr-axial','mpr-coronal','mpr-sagittal'].map(id=>{const v=e.getViewport(id),c=v.getCanvas(),d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let nonBlack=0;for(let i=0;i<d.length;i+=4)if(d[i]||d[i+1]||d[i+2])nonBlack++;const p=v.getCamera().focalPoint,r=v.canvasToWorld(v.worldToCanvas(p));return {id,nonBlack,roundtrip:Math.hypot(...r.map((x,i)=>x-p[i]))};});})()`);
    console.log(JSON.stringify({phase:'display-check',displays}));
    assert(displays.every(d=>d.nonBlack>0&&d.roundtrip<.01));assert.equal(state.volumes,0);assert.equal(requests.ranges,0);
    const openMs=Date.now()-openStarted;
    const clicked=await window.webContents.executeJavaScript(`(()=>{
      window.__realErrors=[];window.addEventListener('error',e=>window.__realErrors.push(e.message));window.addEventListener('unhandledrejection',e=>window.__realErrors.push(String(e.reason)));
      const s=window.services,e=s.cornerstoneViewportService.getRenderingEngine(),v=e.getViewport('mpr-axial'),tool=s.toolGroupService.getToolGroupForViewport('mpr-axial').getToolInstance('Crosshairs');
      // Exercise a transient reset range during the following synchronized
      // plane replacement, rather than only the normal startup properties.
      for(const id of ['mpr-coronal','mpr-sagittal']){const other=e.getViewport(id),original=other.getProperties.bind(other);let once=true;
        other.getProperties=(...args)=>{const p=original(...args);if(once){once=false;return {...p,voiRange:null};}return p;};}
      const p=v.worldToCanvas(tool.toolCenter.map((n,i)=>n+(i===0?8:i===1?5:0))),r=v.element.getBoundingClientRect();
      const x=Math.round(r.left+p[0]),y=Math.round(r.top+p[1]),target=v.canvasToWorld([x-r.left,y-r.top]);
      v.element.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true,button:0,buttons:1,clientX:x,clientY:y}));document.dispatchEvent(new MouseEvent('mouseup',{bubbles:true,cancelable:true,button:0,buttons:0,clientX:x,clientY:y}));return target;
    })()`);
    await wait(1000);
    const interaction=await window.webContents.executeJavaScript(`(()=>{
      const s=window.services,engine=s.cornerstoneViewportService.getRenderingEngine(),v=engine.getViewport('mpr-axial'),tool=s.toolGroupService.getToolGroupForViewport('mpr-axial').getToolInstance('Crosshairs');
      const center=[...tool.toolCenter],before=v.getSourceLayerState().index;v.element.dispatchEvent(new WheelEvent('wheel',{deltaY:100,bubbles:true,cancelable:true}));return {center,before};
    })()`);
    assert(Math.hypot(...interaction.center.map((v,i)=>v-clicked[i]))<.01,'mouse click must synchronize the real study crosshair');
    await wait(700);
    const after=await window.webContents.executeJavaScript(`(()=>({index:window.services.cornerstoneViewportService.getRenderingEngine().getViewport('mpr-axial').getSourceLayerState().index,errors:[...window.__realErrors,...[...document.querySelectorAll('.desktop-native-error')].map(e=>e.textContent)]}))()`);
    assert.equal(after.index,interaction.before+1);assert.deepEqual(after.errors,[]);
    let autoPanorama;
    if(process.env.ORBITAL_REAL_AUTO_PANORAMA==='1'){
      const deadline=Date.now()+120000;let ready=false;
      do{
        await wait(200);
        const pane=await window.webContents.executeJavaScript(`(()=>({ready:!!document.querySelector('canvas[aria-label="Автопанорама исследования"]'),error:document.querySelector('.automatic-panorama-message[role="alert"]')?.textContent}))()`);
        if(pane.error)throw Error(pane.error);ready=pane.ready;
      }while(!ready&&Date.now()<deadline);
      assert(ready,'automatic native panorama must finish');
      await window.webContents.executeJavaScript('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))');
      const navigation=await window.webContents.executeJavaScript(`(()=>{
        const c=document.querySelector('canvas[aria-label="Автопанорама исследования"]'),r=c.getBoundingClientRect(),rgba=c.getContext('2d').getImageData(0,0,c.width,c.height).data;
        const tool=window.services.toolGroupService.getToolGroupForViewport('mpr-axial').getToolInstance('Crosshairs'),before=[...tool.toolCenter];
        const capture=c.setPointerCapture;c.setPointerCapture=()=>{};
        c.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,cancelable:true,isPrimary:true,pointerId:42,button:0,buttons:1,clientX:r.left+r.width*.65,clientY:r.top+r.height*.5}));
        c.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,cancelable:true,isPrimary:true,pointerId:42,button:0,buttons:0,clientX:r.left+r.width*.65,clientY:r.top+r.height*.5}));c.setPointerCapture=capture;
        return {width:c.width,height:c.height,visible:rgba.some((x,i)=>i%4!==3&&x>0),moved:Math.hypot(...tool.toolCenter.map((v,i)=>v-before[i])),skullButton:!!document.querySelector('[aria-label="Показать череп"]')};})()`);
      assert(navigation.visible&&navigation.moved>.01);assert.equal(navigation.skullButton,false);
      await wait(1000);
      const offsets=await window.webContents.executeJavaScript(`(()=>{const s=window.services,e=s.cornerstoneViewportService.getRenderingEngine(),tool=s.toolGroupService.getToolGroupForViewport('mpr-axial').getToolInstance('Crosshairs');return ['mpr-axial','mpr-coronal','mpr-sagittal'].map(id=>{const v=e.getViewport(id),p=window.cornerstone.metaData.get('imagePlaneModule',v.getCurrentImageId()),n=v.getCamera().viewPlaneNormal;return Math.abs(tool.toolCenter.reduce((sum,x,i)=>sum+(x-p.imagePositionPatient[i])*n[i],0));});})()`);
      assert(offsets.every(v=>v<.01),'all three slice pixels must follow the patient point chosen on the panorama');
      const beforeMarker=await window.webContents.executeJavaScript(`Number(document.querySelector('.automatic-panorama-pane [data-panorama-marker="horizontal"]').getAttribute('y1'))`);
      const curvedBefore=requests.curved;
      await window.webContents.executeJavaScript(`window.services.cornerstoneViewportService.getRenderingEngine().getViewport('mpr-axial').element.dispatchEvent(new WheelEvent('wheel',{deltaY:100,bubbles:true,cancelable:true}));`);
      await wait(1000);
      const afterMarker=await window.webContents.executeJavaScript(`Number(document.querySelector('.automatic-panorama-pane [data-panorama-marker="horizontal"]').getAttribute('y1'))`);
      assert(Math.abs(afterMarker-beforeMarker)>.01,'panorama height marker must follow axial scrolling');
      assert.equal(requests.curved,curvedBefore,'moving MPR axes must not rebuild the static panorama');
      await window.webContents.executeJavaScript(`document.querySelector('[aria-label="Открыть редактор автопанорамы"]').click();`);
      const editorDeadline=Date.now()+30000;let editorReady=false;
      do{await wait(150);editorReady=await window.webContents.executeJavaScript(`!!document.querySelector('.manual-panorama-image canvas.manual-raster')`);}while(!editorReady&&Date.now()<editorDeadline);
      assert(editorReady,'native automatic arch and raster must open in the existing editor');
      const editorErrors=await window.webContents.executeJavaScript(`window.__realErrors`);assert.deepEqual(editorErrors,[]);
      await window.webContents.executeJavaScript(`window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));`);
      autoPanorama={...navigation,planeOffsets:offsets,markerMoves:true,noRebuildOnScroll:true,editorOpens:true};
    }
    let thickSlab;
    if(process.env.ORBITAL_REAL_THICK_SLAB==='1'){
      const thickError=await window.webContents.executeJavaScript(`(()=>{try{const v=window.services.cornerstoneViewportService.getRenderingEngine().getViewport('mpr-coronal'),c=v.getCamera(),a=Math.PI/9,n=[Math.sin(a),-Math.cos(a),0],d=Math.hypot(...c.position.map((p,i)=>p-c.focalPoint[i]));v.setCamera({viewPlaneNormal:n,position:c.focalPoint.map((p,i)=>p+n[i]*d)});v.setBlendMode(window.cornerstone.Enums.BlendModes.MAXIMUM_INTENSITY_BLEND);v.setSlabThickness(40);return null;}catch(e){return String(e.stack||e);}})()`);
      assert.equal(thickError,null);
      const deadline=Date.now()+90000;let finished=false;
      do{await wait(150);finished=await window.webContents.executeJavaScript(`(()=>{const s=[...document.querySelectorAll('[data-native-viewport] [role="status"]')].map(e=>e.textContent);return s.length===3&&s.every(t=>{const parts=t.split(' / ');return parts.length===2&&parts.every(n=>Number.isFinite(Number(n))&&Number(n)>0);});})()`);}while(!finished&&Date.now()<deadline);
      assert(finished,'oblique thick-slab calculation must complete');
      thickSlab=await window.webContents.executeJavaScript(`(()=>{const v=window.services.cornerstoneViewportService.getRenderingEngine().getViewport('mpr-coronal'),c=v.getCanvas(),d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;return {thickness:v.getSlabThickness(),visible:d.some((x,i)=>i%4!==3&&x>0),errors:[...document.querySelectorAll('[role="alert"]')].map(e=>e.textContent)};})()`);
      assert.equal(thickSlab.thickness,40);assert(thickSlab.visible);assert.deepEqual(thickSlab.errors,[]);
    }
    const report={pass:true,electron:process.versions.electron,prepareMs,openMs,dimensions:result.dimensions,auxiliaryFiles:result.auxiliaryFiles||0,reused:result.reused,state,displays,
      interaction:{click:true,wheel:true,errors:after.errors},requests};
    if(thickSlab)report.thickSlab=thickSlab;
    if(autoPanorama)report.autoPanorama=autoPanorama;
    if(process.env.ORBITAL_REAL_SWITCH_SOURCE){
      report.switches=[];
      const nextSource=process.env.ORBITAL_REAL_SWITCH_SOURCE;
      for(const selected of [nextSource,chosen]){
        process.env.ORBITAL_REAL_SWITCH_SOURCE=selected;
        await window.webContents.executeJavaScript(`document.querySelector('[data-cy="return-to-work-list"]').click();`);
        const menuDeadline=Date.now()+10000;
        while(!await window.webContents.executeJavaScript(`!!document.querySelector('[data-testid="native-open-folder"]')`)){
          assert(Date.now()<menuDeadline,'native folder button must appear after returning to the menu');await wait(100);
        }
        const previousServer=server,oldOrigin=new URL(server.baseUrl).origin;
        smokeCancelNext=true;
        assert.deepEqual(await window.webContents.executeJavaScript(`window.orbitalNativeStudy.openFolder()`),{cancelled:true});
        assert.equal(server,previousServer,'cancelling the picker must retain the current server and study');
        await window.webContents.executeJavaScript(`document.querySelector('[data-testid="native-open-folder"]').click();`);
        const switchDeadline=Date.now()+120000;let status;
        do{
          await wait(150);
          try{status=await window.webContents.executeJavaScript(`(()=>({origin:location.origin,ready:window.__orbitalNativePlanes?.ready,status:[...document.querySelectorAll('[data-native-viewport] [role="status"]')].map(e=>e.textContent),errors:[...document.querySelectorAll('.desktop-native-error')].map(e=>e.textContent),volumes:window.cornerstone?.cache.getVolumes().length}))()`);}catch(_){continue;}
          if(status.origin!==oldOrigin&&status.ready&&status.status.length===3&&status.status.every(s=>/^\d+ \/ \d+$/.test(s)))break;
        }while(Date.now()<switchDeadline);
        assert(status?.ready&&status.origin!==oldOrigin&&status.status.length===3&&status.status.every(s=>/^\d+ \/ \d+$/.test(s)),JSON.stringify(status));
        assert.notEqual(server,previousServer);assert.equal(activeSource,selected);assert.equal(global.__orbitalPreparedStudies.size,1);
        assert.deepEqual(status.errors,[]);assert.equal(status.volumes,0);
        const selectedEntry=[...global.__orbitalPreparedStudies.values()][0];
        const selectedVolume=await require('../shared/volume/nodeCache.cjs').openScalarVolume(selectedEntry.cacheRoot,selectedEntry.sourceIdentity);
        try{
          await window.webContents.executeJavaScript('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))');
          const panes=await window.webContents.executeJavaScript(`(()=>{const engine=window.services.cornerstoneViewportService.getRenderingEngine();return ['mpr-axial','mpr-coronal','mpr-sagittal'].map(id=>{const v=engine.getViewport(id),c=v.getCanvas(),d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let visible=0;for(let i=0;i<d.length;i+=4)if(d[i]||d[i+1]||d[i+2])visible++;return {visible,identity:v.getSourceVolumeIdentity()};});})()`);
          assert(panes.every(p=>p.visible>0&&p.identity.includes(selectedEntry.sourceIdentity)),'all displayed panes must belong to the newly selected source');
          report.switches.push({dimensions:selectedVolume.manifest.dimensions,status:status.status,errors:status.errors,visiblePixels:panes.map(p=>p.visible),cancelledPickerPreservedStudy:true});
        }finally{await selectedVolume.close();}
      }
    }
    fs.writeFileSync(path.join(root,'real-native-'+process.versions.electron+'.json'),JSON.stringify(report,null,2));
    // Real patient images stay local; do not print names, metadata or screenshots.
    console.log(JSON.stringify(report));
    await window.webContents.executeJavaScript(`window.dispatchEvent(new Event('beforeunload'));`);
    await wait(200);await stop();
  }
}).catch(async error=>{
  if(smoke){fs.writeFileSync(path.join(root,'real-native-'+process.versions.electron+'.json'),JSON.stringify({pass:false,error:String(error)},null,2));console.error(error);console.error(JSON.stringify({rendererErrors:consoleErrors}));}
  else if(!stopping)dialog.showErrorBox('Локальный тест реального снимка',String(error.message||error));
  await stop();
});
