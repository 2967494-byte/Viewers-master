const {app,BrowserWindow}=require('electron');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const repo=path.resolve(__dirname,'..'),root=path.join(repo,'tmp/windows-shared-volume-ui');
const profile=path.join(root,'profiles','native-rotation-'+process.versions.electron);
fs.mkdirSync(profile,{recursive:true});
if(!fs.existsSync(path.join(profile,'Studies')))fs.symlinkSync(path.join(repo,'tmp/windows-legacy-diagnostic-prepared-20261119/desktop-probe-v3-user-data/Studies'),path.join(profile,'Studies'),'junction');
app.setPath('userData',profile);process.env.ORBITAL_VOLUME_BACKEND='planes';
let release,gate=null;
const native=require('../shared/volume/nativePlaneService.cjs'),open=native.openPlaneService;
native.openPlaneService=async options=>{const service=await open(options),plane=service.plane.bind(service);service.plane=async input=>{if(gate)await gate;return plane(input);};return service;};
const wait=ms=>new Promise(r=>setTimeout(r,ms));
app.whenReady().then(async()=>{
  let window,server;const reportFile=path.join(root,'native-rotation-'+process.versions.electron+'.json');
  fs.writeFileSync(reportFile,JSON.stringify({pass:false,status:'running'}));
  const run=code=>window.webContents.executeJavaScript(code);
  const ready=`(()=>{const e=window.services?.cornerstoneViewportService?.getRenderingEngine();return ['mpr-axial','mpr-coronal','mpr-sagittal'].every(id=>e?.getViewport(id)?.isSourcePlaneReady?.());})()`;
  async function until(code,message){const end=Date.now()+30000;while(!await run(code)){assert(Date.now()<end,message);await wait(50);}}
  try{
    server=await require(path.join(root,'app/dist-electron/ohifServer.js')).startOhifLocalServer();
    window=new BrowserWindow({show:false,width:1440,height:1000,webPreferences:{backgroundThrottling:false}});
    await window.loadURL(server.baseUrl+'/v/legacy-desktop-fixture-123456789-a06-synthetic-16x16');
    await run(`window.__rotationErrors=[];window.addEventListener('error',e=>window.__rotationErrors.push(e.error?.stack||e.message));window.addEventListener('unhandledrejection',e=>window.__rotationErrors.push(String(e.reason)));`);
    await until(ready,'MPR ready');await wait(300);
    await run(`window.__rotationErrors=[];window.addEventListener('error',e=>window.__rotationErrors.push(e.message));window.addEventListener('unhandledrejection',e=>window.__rotationErrors.push(String(e.reason)));
      window.__rotationView=window.services.cornerstoneViewportService.getRenderingEngine().getViewport('mpr-axial');
      window.__rotationBase=JSON.parse(JSON.stringify(window.__rotationView.getCamera()));
      window.__rotationHash=()=>{const c=window.__rotationView.getCanvas(),d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let h=2166136261;for(let i=0;i<d.length;i+=4)h=Math.imul(h^d[i],16777619);return h>>>0;};
      window.__setRotation=a=>{const v=window.__rotationView,c=window.__rotationBase,n=[Math.sin(a),0,-Math.cos(a)],distance=Math.hypot(...c.position.map((p,i)=>p-c.focalPoint[i]));v.setCamera({viewPlaneNormal:n,viewUp:[0,-1,0],focalPoint:c.focalPoint,position:c.focalPoint.map((p,i)=>p+n[i]*distance)});v.render();};
      void 0;`);
    const before=await run('window.__rotationHash()');
    gate=new Promise(resolve=>{release=resolve;});
    await run('window.__setRotation(Math.PI/6)');await wait(200);
    const pending=await run(`({hash:window.__rotationHash(),ready:window.__rotationView.isSourcePlaneReady(),normal:window.__rotationView.getCamera().viewPlaneNormal})`);
    assert.equal(pending.ready,false);assert.equal(pending.hash,before,'old pixels must not rotate/foreshorten while reslice is held');
    assert(Math.abs(pending.normal[0]-.5)<1e-6,'navigation must retain latest target outside drawing: '+JSON.stringify(pending));
    gate=null;release();await until(ready,'rotation must finish');await wait(100);
    assert.notEqual(await run('window.__rotationHash()'),before,'new oblique result must replace the previous image');
    const animation=await run(`(async()=>{const v=window.__rotationView;let last=v.getCurrentImageId(),updates=0,ticks=0;const start=performance.now();while(performance.now()-start<1600){window.__setRotation(.2+Math.sin(ticks*.09)*.25);ticks++;if(v.getCurrentImageId()!==last){updates++;last=v.getCurrentImageId();}await new Promise(r=>setTimeout(r,16));}return {updates,ticks};})()`);
    assert(animation.updates>=3,'calculated oblique images must appear before continuous rotation ends');
    await until(ready,'final angle must settle');await wait(100);
    const alignment=await run(`(()=>{const v=window.__rotationView,p=window.cornerstone.metaData.get('imagePlaneModule',v.getCurrentImageId()),c=v.getCamera(),r=p.rowCosines,q=p.columnCosines,n=[r[2]*q[1]-r[1]*q[2],r[0]*q[2]-r[2]*q[0],r[1]*q[0]-r[0]*q[1]];return Math.abs(n.reduce((s,x,i)=>s+x*c.viewPlaneNormal[i],0));})()`);assert(Math.abs(alignment-1)<1e-5,'final calculated plane must align with final navigation target');
    const errors=await run('window.__rotationErrors');assert.deepEqual(errors,[]);
    fs.writeFileSync(reportFile,JSON.stringify({pass:true,electron:process.versions.electron,heldPixelsUnchanged:true,targetPreserved:true,animation,finalNormalError:Math.abs(alignment-1),errors},null,2));
  }catch(error){const diagnostic=await run(`({errors:window.__rotationErrors,body:document.body.innerText.slice(-1500),state:window.__orbitalNativePlanes})`).catch(()=>null);fs.writeFileSync(reportFile,JSON.stringify({pass:false,error:String(error),diagnostic},null,2));console.error(error);process.exitCode=1;}
  finally{gate=null;release?.();if(window&&!window.isDestroyed()){await run(`window.dispatchEvent(new Event('beforeunload'))`).catch(()=>{});await wait(100);window.destroy();}await server?.close();app.exit(process.exitCode||0);}
});
