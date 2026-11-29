// Run with the legacy Electron 22 executable and an isolated user-data directory.
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const root = path.resolve(__dirname, '..', 'tmp/windows-legacy-20261119');
const { createLegacyStudyBootstrap } = require(path.join(root, 'app/dist-electron/legacyStudyBootstrap.js'));
app.setPath('userData', path.join(root, 'test-user-data'));
app.disableHardwareAcceleration();
const requests = [];
const prefix = 'hot/orbital/appt_regression/';
const server = http.createServer((req, res) => {
  requests.push(req.url);
  if (req.url.startsWith('/studies/hot/orbital/appt_full/')) {
    const fixtureRoot = path.resolve(__dirname, '../tmp/doctor-mobile-integration-20261108/synthetic-study-a');
    const fixture = path.join(fixtureRoot, req.url.slice('/studies/hot/orbital/appt_full/'.length));
    if (!fixture.startsWith(fixtureRoot + path.sep) || !fs.existsSync(fixture)) { res.writeHead(404); return res.end(); }
    res.setHeader('Content-Type', fixture.endsWith('.json') ? 'application/json' : 'application/octet-stream');
    return fs.createReadStream(fixture).pipe(res);
  }
  if (req.url === `/studies/${prefix}_viewer/representations.json`) {
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify({ schemaVersion: 1, sourceVersion: 'actual-source-42', expiresAt: '2100-01-01T00:00:00Z', defaultRepresentationId: 'jpeg2000-20x', representations: [{id:'jpeg2000-20x', status:'ready', manifest:'actual-source-42/jpeg2000-20x/gen/manifest.json'}] }));
  }
  if (req.url.endsWith('/manifest.json')) {
    res.setHeader('Content-Type', 'application/json');
    // Stop before decoding: reaching this URL proves the source-version check passed.
    return res.end(JSON.stringify({schemaVersion: 0}));
  }
  const pathname = req.url.split('?')[0];
  const file = path.join(root, 'app/cpu-viewer', pathname === '/' ? 'index.html' : pathname.slice(1));
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end(); }
  res.setHeader('Content-Type', file.endsWith('.js') ? 'application/javascript' : file.endsWith('.html') ? 'text/html' : 'application/octet-stream');
  fs.createReadStream(file).pipe(res);
});
let win;
app.whenReady().then(async () => {
  try {
    for (const value of [undefined, null, '', NaN]) assert.throws(() => createLegacyStudyBootstrap({s3Prefix: prefix, sourceVersion:value}));
    assert.throws(() => createLegacyStudyBootstrap({s3Prefix:'../bad/', sourceVersion:42}));
    const numericScript = createLegacyStudyBootstrap({s3Prefix:prefix, sourceVersion:42});
    assert(numericScript.includes('"sourceVersion":"42"'));
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    win = new BrowserWindow({show:false, width:1200,height:800,webPreferences:{contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}});
    win.webContents.on('console-message', (_event, level, message) => console.log(`renderer ${level}: ${message}`));
    await win.loadURL(`http://127.0.0.1:${server.address().port}/`);
    await win.webContents.executeJavaScript(`window.testMessages=[];window.webkit={messageHandlers:{orbitalViewer:{postMessage:message=>window.testMessages.push(message)}}};void 0`);
    await win.webContents.executeJavaScript(`window.OrbitalViewerBridge.receiveFromNative({type:'openLocalStudy',payload:{studyPrefix:${JSON.stringify(prefix)}}})`);
    await new Promise(resolve => setTimeout(resolve, 300));
    assert(!requests.some(url => url.endsWith('/manifest.json')), 'Baseline must reject the sample source version');
    requests.length = 0;
    await win.webContents.executeJavaScript(createLegacyStudyBootstrap({s3Prefix:prefix,sourceVersion:'actual-source-42'}));
    await new Promise(resolve => setTimeout(resolve, 300));
    assert(requests.some(url => url.endsWith('/actual-source-42/jpeg2000-20x/gen/manifest.json')), 'Fixed bridge must reach the real manifest');
    const ui = await win.webContents.executeJavaScript(`({state:window.OrbitalViewerBridge.getState(),panels:['coronal','sagittal','axial','panorama'].map(id=>{const r=document.getElementById('panel-'+id).getBoundingClientRect();return {id,x:r.x,y:r.y,w:r.width,h:r.height}})})`);
    assert.equal(ui.state.sourceVersion,'actual-source-42');
    assert.equal(ui.state.activeLayout,'grid2x2');
    assert(ui.panels.every(p => p.w > 400 && p.h > 200));
    assert.equal(ui.panels[0].y,ui.panels[1].y);
    assert.equal(ui.panels[2].y,ui.panels[3].y);
    assert(ui.panels[2].y>ui.panels[0].y);
    await win.webContents.executeJavaScript(createLegacyStudyBootstrap({s3Prefix:'hot/orbital/appt_full/',sourceVersion:'demo-source-a-1'}));
    let loaded;
    const deadline = Date.now() + 20000;
    while (Date.now() < deadline) {
      loaded = await win.webContents.executeJavaScript('window.OrbitalViewerBridge.getState()');
      if (await win.webContents.executeJavaScript("window.testMessages.some(message=>message.type==='studyLoaded')")) break;
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    assert.equal(loaded.volumeVerifiedForMpr,true,'Synthetic compressed study must decode and render');
    assert.equal(loaded.metrics.decodedSlices,36);
    assert(await win.webContents.executeJavaScript("window.testMessages.some(message=>message.type==='studyLoaded')"));
    await new Promise(resolve => setTimeout(resolve, 500));
    const rendered = await win.webContents.executeJavaScript(`['axial','coronal','sagittal','panorama'].map(id=>{const c=document.getElementById('canvas-'+id),d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let gray=0;for(let i=0;i<d.length;i+=4)if(d[i]>5&&d[i]===d[i+1]&&d[i]===d[i+2])gray++;return {id,gray}})`);
    const panoPng = await win.webContents.executeJavaScript("document.getElementById('canvas-panorama').toDataURL().split(',')[1]");
    fs.writeFileSync(path.join(root,'panorama-preview.png'),Buffer.from(panoPng,'base64'));
    assert(rendered.every(panel=>panel.gray>100),`Each canvas must contain grayscale image content: ${JSON.stringify(rendered)}`);
    const axialPng = await win.webContents.executeJavaScript("document.getElementById('canvas-axial').toDataURL().split(',')[1]");
    fs.writeFileSync(path.join(root,'axial-preview.png'),Buffer.from(axialPng,'base64'));
    fs.writeFileSync(path.join(root,'synthetic-preview.png'),(await win.webContents.capturePage()).toPNG());
    fs.writeFileSync(path.join(root,'bootstrap-tests.json'),JSON.stringify({electron:process.versions.electron,passed:true,requests,panels:ui.panels,rendered,metrics:loaded.metrics},null,2));
    console.log('PASS: legacy Electron bridge, version validation, baseline reproduction, manifest handoff, 2x2 geometry, 36 decoded slices');
  } catch (error) { console.error(error); process.exitCode=1; }
  finally {win?.destroy();server.close();app.exit(process.exitCode || 0);}
});

