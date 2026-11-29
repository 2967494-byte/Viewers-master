// Compatibility probe: full Windows 10+ desktop viewer on legacy Electron 22.
const { app, BrowserWindow, dialog } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(process.env.ORBITAL_LEGACY_STAGE || path.resolve(__dirname, '../tmp/windows-legacy-diagnostic-20261119'));
const diagnostic = root.includes('diagnostic');
const runLabel = process.env.ORBITAL_LEGACY_RUN_LABEL || 'desktop-probe';
const began = Date.now();
const timings = {};
const resources = [];
app.setPath('userData', path.join(root, 'desktop-probe-v3-user-data'));
if (!diagnostic) {
  app.commandLine.appendSwitch('use-gl', 'angle');
  app.commandLine.appendSwitch('use-angle', 'swiftshader');
}
app.on('child-process-gone',(_event,details)=>{
  if(details.type==='GPU'){console.error('FAIL: software graphics process exited',details.reason);app.exit(1);}
});
let win, server;
app.whenReady().then(async () => {
  timings.appReadyMs=Date.now()-began;
  const resourceTimer=setInterval(()=>resources.push({ms:Date.now()-began,processes:app.getAppMetrics().map(p=>({type:p.type,cpu:p.cpu.percentCPUUsage,workingSetKiB:p.memory.workingSetSize}))}),500);
  try {
    const diag=diagnostic ? require(path.join(root,'app/dist-electron/legacyNativeDiagnostics.js')) : null;
    diag?.startLegacyDiagnostics();
    const fixture = process.env.ORBITAL_LEGACY_FIXTURE || path.resolve(__dirname, '../tmp/doctor-mobile-integration-20261108/synthetic-study-a');
    const id = 'legacy-desktop-fixture-123456789';
    const { getStudyDir } = require(path.join(root,'app/dist-electron/studyManager.js'));
    const dir = getStudyDir(id);
    fs.mkdirSync(dir, {recursive:true});
    const pointer = JSON.parse(fs.readFileSync(path.join(fixture,'_viewer/representations.json'),'utf8').replace(/^\uFEFF/,''));
    // Use a fresh per-fixture directory to avoid mixing representation generations.
    const fixtureId = path.basename(fixture);
    const fullId = `${id}-${fixtureId}`;
    const fullDir = getStudyDir(fullId);
    fs.mkdirSync(fullDir,{recursive:true});
    if (!fs.existsSync(path.join(fullDir,'_viewer'))) fs.cpSync(path.join(fixture,'_viewer'),path.join(fullDir,'_viewer'),{recursive:true});
    const walk = dir => fs.readdirSync(dir,{withFileTypes:true}).flatMap(entry=>entry.isDirectory()?walk(path.join(dir,entry.name)):[path.join(dir,entry.name)]);
    const files = walk(path.join(fullDir,'_viewer')).map(p=>path.relative(fullDir,p).replaceAll('\\','/'));
    fs.writeFileSync(path.join(fullDir,'bundle.json'),JSON.stringify({ready:true,studyId:fullId,sourceVersion:pointer.sourceVersion,files}));
    if(process.env.ORBITAL_PREPARE_FIXTURE==='1') {
      const bundle=JSON.parse(fs.readFileSync(path.join(fullDir,'bundle.json')));
      const preparing=Date.now();
      await require(path.join(root,'app/dist-electron/legacyPreparedCache.js')).prepareLocalStudy(fullDir,bundle,()=>{});
      timings.preparationMs=Date.now()-preparing;
    }
    server = await require(path.join(root,'app/dist-electron/ohifServer.js')).startOhifLocalServer();
    if(process.env.ORBITAL_PREPARE_FIXTURE==='1') {
      const relative=files.find(file=>file.endsWith('.dcm'));
      const response=await new Promise((resolve,reject)=>require('node:http').get(`${server.origin}/orbital3d-hot-storage/hot/orbital/appt_${fullId}/${relative}`,res=>{const chunks=[];res.on('data',chunk=>chunks.push(chunk));res.on('end',()=>resolve({status:res.statusCode,buffer:Buffer.concat(chunks)}));}).on('error',reject));
      assert.equal(response.status,200);
      const parser=require('dicom-parser');
      assert.equal(parser.parseDicom(response.buffer).string('x00020010'),'1.2.840.10008.1.2.1','local server must actually serve the prepared frame');
    }
    win = new BrowserWindow({show:false,width:1360,height:900,webPreferences:{contextIsolation:true,nodeIntegration:false,backgroundThrottling:false,offscreen:true}});
    await win.loadURL('about:blank');
    // Test-only API counters, installed equally in baseline and candidate before any context is created.
    win.webContents.debugger.attach('1.3');
    await win.webContents.debugger.sendCommand('Page.enable');
    await win.webContents.debugger.sendCommand('Page.addScriptToEvaluateOnNewDocument',{source:`(() => {
      const counters = window.__legacyProbeGL = {};
      for (const name of ['texStorage3D','texImage3D','texSubImage3D','getError','deleteTexture']) {
        const proto = WebGL2RenderingContext.prototype, original = proto[name];
        if (!original) continue;
        proto[name] = function(...args) {
          const before = performance.now();
          try { return Reflect.apply(original, this, args); }
          finally { const item = counters[name] ||= {count:0,ms:0,maxMs:0}; const ms=performance.now()-before; item.count++; item.ms+=ms; item.maxMs=Math.max(item.maxMs,ms); }
        };
      }
    })()`});
    diag?.attachLegacyDiagnostics(win.webContents);
    win.webContents.on('console-message',(_e,level,message)=>console.log(`renderer ${level}: ${message}`));
    win.webContents.on('render-process-gone',(_e,details)=>console.log('PROCESS GONE',details));
    await win.loadURL(`${server.baseUrl}/v/${fullId}`);
    timings.documentMs=Date.now()-began;
    const deadline=Date.now()+180000;
    let state;
    do {
      await new Promise(resolve=>setTimeout(resolve,1000));
      state=await win.webContents.executeJavaScript(`JSON.stringify({ready:!!window.cornerstone,volumes:window.cornerstone?.cache.getVolumes().map(v=>({dimensions:v.dimensions,loaded:v.loadStatus?.loaded,sampling:v.orbitalDisplaySampling,texture:(()=>{const t=v.vtkOpenGLTexture?.get();return t?{width:t.width,height:t.height,depth:t.depth,format:t.internalFormat}:null})()})),text:document.body.innerText.slice(-1500),canvases:document.querySelectorAll('canvas').length})`);
      console.log(state);
      if(JSON.parse(state).volumes?.some(v=>v.loaded))break;
    }while(Date.now()<deadline);
    assert(JSON.parse(state).volumes?.some(v=>v.loaded),'Desktop viewer must load the study');
    timings.volumeLoadedMs=Date.now()-began;
    if(process.env.ORBITAL_PREPARE_FIXTURE==='1') {
      const frameFiles=files.filter(file=>file.endsWith('.dcm'));
      const checks=[frameFiles[0],frameFiles[Math.floor(frameFiles.length/2)],frameFiles.at(-1)];
      const observed=await win.webContents.executeJavaScript(`(() => {
        const core=window.cornerstone, ids=core.cache.getVolumes()[0].imageIds;
        return {released:window.__legacyPreparedImageMemory,frames:${JSON.stringify(checks)}.map(file=>{
          const id=ids.find(id=>decodeURIComponent(id).endsWith(file));
          const image=core.cache.getImage(id),pixels=image.getPixelData();
          return {scaled:!!image.preScale?.scaled,retainsRaw:!!image.data,values:[pixels[0],pixels[Math.floor(pixels.length/2)],pixels[pixels.length-1]]};
        })};
      })()`);
      assert.equal(observed.released.releasedFiles,750,'all temporary uncompressed source datasets must be released');
      const parser=require('dicom-parser'),prepared=require(path.join(root,'app/dist-electron/legacyPreparedCache.js'));
      const bundle=JSON.parse(fs.readFileSync(path.join(fullDir,'bundle.json')));
      for(let i=0;i<checks.length;i++) {
        const raw=fs.readFileSync(prepared.preparedStudyFile(fullDir,checks[i],bundle)),data=parser.parseDicom(raw);
        const length=data.uint16('x00280010')*data.uint16('x00280011'),start=data.elements.x7fe00010.dataOffset;
        const read=index=>data.uint16('x00280103')?raw.readInt16LE(start+index*2):raw.readUInt16LE(start+index*2);
        const slope=Number(data.string('x00281053')||1),intercept=Number(data.string('x00281052')||0);
        const expected=[0,Math.floor(length/2),length-1].map(index=>observed.frames[i].scaled?read(index)*slope+intercept:read(index));
        assert.deepEqual(observed.frames[i].values,expected,'loaded pixels preserve prepared stored values and rescale');
        assert.equal(observed.frames[i].retainsRaw,false);
      }
      const manager=require(path.join(root,'app/dist-electron/studyManager.js'));
      const deletionId='prepared-delete-test-123456789',deletionRoot=manager.getStudyDir(deletionId);
      fs.mkdirSync(path.join(deletionRoot,'_viewer'),{recursive:true});fs.mkdirSync(path.join(deletionRoot,'_prepared'),{recursive:true});
      fs.writeFileSync(path.join(deletionRoot,'_viewer/source.bin'),'compressed-test');fs.writeFileSync(path.join(deletionRoot,'_prepared/frame.bin'),'prepared-test');
      assert(manager.deleteLocalStudy(deletionId));assert(!fs.existsSync(deletionRoot),'delete removes both local copies');
      assert(fs.existsSync(fullDir),'delete does not affect other studies');
    }
    await new Promise(resolve=>setTimeout(resolve,2500));
    const gpu=await win.webContents.executeJavaScript(`(()=>{const g=document.createElement('canvas').getContext('webgl2');if(!g)return null;const e=g.getExtension('WEBGL_debug_renderer_info');return {renderer:e?g.getParameter(e.UNMASKED_RENDERER_WEBGL):'',max3D:g.getParameter(g.MAX_3D_TEXTURE_SIZE),norm16:!!g.getExtension('EXT_texture_norm16'),operations:window.__legacyProbeGL,uploadBatching:window.__legacyTextureTelemetry}})()`);
    timings.captureMs=Date.now()-began;
    fs.writeFileSync(path.join(root,runLabel+'.json'),JSON.stringify({electron:process.versions.electron,timings,resources,state:JSON.parse(state),gpu},null,2));
    assert(gpu?.renderer,'Probe must report its actual graphics renderer');
    if(!diagnostic)assert(/SwiftShader/.test(gpu.renderer),'Software baseline must use SwiftShader');
    fs.writeFileSync(path.join(root,runLabel+'.png'),(await win.webContents.capturePage()).toPNG());
    if (diagnostic) {
      const output=path.join(root,'exported-diagnostics-test.txt');
      if(fs.existsSync(output))fs.unlinkSync(output);
      const originalDialog=dialog.showSaveDialog;
      dialog.showSaveDialog=async()=>({canceled:false,filePath:output});
      try {
        win.webContents.emit('before-input-event',{preventDefault(){}},{type:'keyDown',key:'F8'});
        const until=Date.now()+3000;
        while(!fs.existsSync(output)&&Date.now()<until)await new Promise(resolve=>setTimeout(resolve,50));
        assert(fs.existsSync(output),'F8 must export the diagnostic journal');
        const log=fs.readFileSync(output,'utf8');
        assert(log.includes('process-resources'));
        assert(log.includes('"mode":"hardware-first"'));
        assert(!/Bearer |Authorization|SYNTHETIC,|NOT_FOR_CLINICAL_USE|downloadUrl/i.test(log),'Native journal must omit patient and access information');
      }finally{dialog.showSaveDialog=originalDialog;}
    }
  }catch(error){console.error(error);process.exitCode=1;}
  finally{clearInterval(resourceTimer);win?.destroy();await server?.close();app.exit(process.exitCode||0);}
});
