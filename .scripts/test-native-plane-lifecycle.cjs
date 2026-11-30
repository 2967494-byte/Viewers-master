const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const file=path.resolve(__dirname,'../extensions/cornerstone/src/utils/desktopNativePlanes.ts');
const code=require('@babel/core').transformSync(fs.readFileSync(file,'utf8'),{filename:file,configFile:false,babelrc:false,
  presets:[require.resolve('@babel/preset-typescript')],plugins:[require.resolve('@babel/plugin-transform-modules-commonjs')]}).code;
function setup(){
  const exports={},images=new Map(),events=[],gates=new Map();
  const body={classList:{add(){},remove(){}}},document=new EventTarget();document.body=body;
  const window={config:{desktopPreparedVolume:{enabled:true,backend:'planes'}},addEventListener(){}};
  const context={exports,AbortController,DOMException,URLSearchParams,Float32Array,Event,CustomEvent,document,window,location:{hostname:'127.0.0.1'},
    requestAnimationFrame:cb=>setTimeout(cb,0),cancelAnimationFrame:id=>clearTimeout(id),
    require:name=>{
      if(name==='@cornerstonejs/core')return {
        metaData:{get:(_type,id)=>({sopInstanceUID:id})},
        Enums:{ViewportType:{STACK:'stack'},ViewportStatus:{LOADING:'loading',PRE_RENDER:'preRender',RENDERED:'rendered'},Events:{CAMERA_MODIFIED:'cam',VOI_MODIFIED:'voi',IMAGE_RENDERED:'img'}},
        CONSTANTS:{RENDERING_DEFAULTS:{MINIMUM_SLAB_THICKNESS:0.1}},
        getEnabledElement:el=>el?.__enabled||null,
      };
      if(name==='@cornerstonejs/tools')return {ToolGroupManager:{getToolGroupForViewport:()=>null},annotation:{state:{getAnnotations:()=>[]}}};
      if(name.includes('nativeDentalRaster'))return {createNativeDentalRaster:()=>({})};
      if(name.includes('manifest.cjs'))return {validateManifest:m=>m};
      if(name.includes('cornerstonePlaneAdapter'))return {
        cachePreparedPlane:({imageId})=>{
          const image={imageId};images.set(imageId,image);return {image,dispose:()=>images.delete(imageId)};
        },
        planeDisplayProperties:p=>p,
      };
      return require(path.resolve(path.dirname(file),name));
    },
    fetch:async(url,options={})=>{
      const u=new URL(url,'http://127.0.0.1'),series=u.searchParams.get('seriesUID');
      if(u.pathname.endsWith('/manifest')){
        events.push('manifest:'+series);if(gates.has(series))await gates.get(series).promise;
        if(series==='9.9')return {ok:false,status:404};
        return {ok:true,status:200,json:async()=>({seriesInstanceUID:series,sourceIdentity:series,dimensions:[2,2,2],
          origin:[0,0,0],direction:[1,0,0,0,1,0,0,0,1],spacing:[1,1,1],frames:[{sopInstanceUID:'s1'},{sopInstanceUID:'s2'}]})};
      }
      if(options.method==='DELETE'){events.push('close:'+series);return {ok:true};}
      const input=JSON.parse(options.body);events.push('plane:'+series);
      return {ok:true,arrayBuffer:async()=>new Float32Array(input.width*input.height).buffer};
    }};
  vm.runInNewContext(code,context,{filename:file});
  const open=(series,viewportId='mpr-axial')=>exports.getDesktopNativeViewportData({viewportId,displaySet:{SeriesInstanceUID:series},imageIds:['s1','s2']});
  const gate=series=>{let resolve;const promise=new Promise(r=>resolve=r);gates.set(series,{promise});return resolve;};
  return {api:exports,window,images,events,open,gate};
}
(async()=>{
  const t=setup();
  await Promise.all(['mpr-axial','mpr-coronal','mpr-sagittal','mpr-3d'].map(id=>t.open('1.2.3',id)));
  assert.equal(t.events.filter(e=>e==='manifest:1.2.3').length,1);assert.equal(t.images.size,4);
  await t.open('1.2.4');assert.equal(t.images.size,1);
  assert.ok(t.events.indexOf('close:1.2.3')<t.events.indexOf('manifest:1.2.4'),'previous worker closes before a new series opens');
  await assert.rejects(t.open('9.9'),/реальных исследований/);
  assert.equal(t.images.size,0);assert.equal(t.window.__orbitalNativePlanes.ready,false);
  assert.match(t.api.getDesktopNativeState('mpr-axial').error,/реальных исследований/);
  await t.open('1.2.3');assert.equal(t.window.__orbitalNativePlanes.ready,true);
  await t.api.closeDesktopNativePlanes();assert.equal(t.images.size,0);assert.equal(t.window.__orbitalNativePlanes.closed,true);
  const race=setup(),release=race.gate('1.2.3');
  const old=race.open('1.2.3');const rejected=assert.rejects(old,e=>e.name==='AbortError');
  await new Promise(r=>setImmediate(r));
  await race.open('1.2.4');release();await rejected;
  assert.equal(race.images.size,1);assert.equal(race.window.__orbitalNativePlanes.ready,true);
  assert.equal(race.api.getDesktopNativeState('mpr-axial').error,null,'old failure cannot overwrite the new session');
  await race.api.closeDesktopNativePlanes();
  const pending=setup(),finish=pending.gate('1.2.3'),opening=pending.open('1.2.3');
  const stopped=assert.rejects(opening,e=>e.name==='AbortError');await new Promise(r=>setImmediate(r));
  await pending.api.closeDesktopNativePlanes();finish();await stopped;
  assert.equal(pending.images.size,0);assert.equal(pending.window.__orbitalNativePlanes.closed,true);

  // Premature bind before setStack must be ignored without poisoning camera or Canvas2D wrapper.
  const bindTest=setup();
  await bindTest.open('1.2.3','mpr-axial');
  await bindTest.open('1.2.3','mpr-coronal');
  let camInstalled=0,camRemoved=0;
  const makeEl=vp=>{
    const el=new EventTarget();
    el.clientWidth=400;el.clientHeight=400;
    el.__enabled={viewport:vp};
    return el;
  };
  const makeViewport=(id,useCPU,ready)=>{
    const vp={
      id,type:'stack',useCPURendering:useCPU,
      viewportStatus:ready?'rendered':'loading',
      _cpuFallbackEnabledElement:useCPU?(ready?{image:{imageId:'img'},metadata:{direction:[1,0,0,0,1,0,0,0,1]}}:{image:null,metadata:null}):undefined,
      getActor:()=>ready?{}:null,
      getCamera:()=>ready?{focalPoint:[0.5,0.5,0.5],position:[0.5,0.5,10],viewPlaneNormal:[0,0,-1],viewUp:[0,-1,0],parallelScale:10}:{focalPoint:[0,0,0],viewPlaneNormal:[0,0,0],viewUp:[0,0,0],parallelScale:0},
      setCamera:()=>{},worldToCanvas:()=>[0,0],canvasToWorld:()=>[0,0,0],
      getProperties:()=>({voiRange:{lower:-500,upper:1500}}),
      getRenderingEngine:()=>({id:'eng',renderViewportUsingCustomOrVtkPipeline:()=>{}}),
      getCurrentImageId:()=>[...bindTest.images.keys()].find(k=>k.includes(id)),
      render(){},
    };
    vp.element=makeEl(vp);
    return vp;
  };
  const servicesManager={services:{viewportGridService:{setActiveViewportId(){}}}};
  // 1) Premature Canvas2D call before metadata/image ready must do nothing
  const cpuVp=makeViewport('mpr-axial',true,false);
  bindTest.api.bindDesktopNativeViewport({viewportId:'mpr-axial',element:cpuVp.element,servicesManager});
  assert.equal(cpuVp.reapplySourceCamera,undefined);
  // Once setStack completes, bind installs CanvasPlaneCamera cleanly
  cpuVp.viewportStatus='rendered';
  cpuVp._cpuFallbackEnabledElement={image:{imageId:'img'},metadata:{direction:[1,0,0,0,1,0,0,0,1]}};
  cpuVp.getCamera=()=>({focalPoint:[0.5,0.5,0.5],position:[0.5,0.5,10],viewPlaneNormal:[0,0,-1],viewUp:[0,-1,0],parallelScale:10});
  const unbindCpu1=bindTest.api.bindDesktopNativeViewport({viewportId:'mpr-axial',element:cpuVp.element,servicesManager});
  assert.equal(typeof cpuVp.reapplySourceCamera,'function');
  // Recreated StackViewport instance must re-install CanvasPlaneCamera
  const cpuVp2=makeViewport('mpr-axial',true,true);
  bindTest.api.bindDesktopNativeViewport({viewportId:'mpr-axial',element:cpuVp2.element,servicesManager});
  assert.equal(typeof cpuVp2.reapplySourceCamera,'function');
  assert.equal(cpuVp.reapplySourceCamera,undefined);
  unbindCpu1();
  // 2) Premature WebGL2 call during LOADING must not lock invalid initialCamera
  const gpuVp=makeViewport('mpr-coronal',false,false);
  bindTest.api.bindDesktopNativeViewport({viewportId:'mpr-coronal',element:gpuVp.element,servicesManager});
  assert.equal(gpuVp.getSourceVolumeIdentity,undefined);
  gpuVp.viewportStatus='rendered';
  gpuVp.getActor=()=>({});
  gpuVp.getCamera=()=>({focalPoint:[0.5,0.5,0.5],position:[0.5,10,0.5],viewPlaneNormal:[0,-1,0],viewUp:[0,0,1],parallelScale:10});
  const unbindGpu=bindTest.api.bindDesktopNativeViewport({viewportId:'mpr-coronal',element:gpuVp.element,servicesManager});
  assert.equal(bindTest.api.getDesktopNativeState('mpr-coronal').hasImage,true);
  assert.equal(bindTest.api.getDesktopNativeState('mpr-coronal').ready,false); // awaitingRender until IMAGE_RENDERED
  gpuVp.element.dispatchEvent(new Event('img'));
  assert.equal(bindTest.api.getDesktopNativeState('mpr-coronal').ready,true);
  bindTest.api.installDesktopNativeCapabilities(gpuVp);
  assert.equal(typeof gpuVp.isSourcePlaneReady,'function');
  unbindGpu();
  await bindTest.api.closeDesktopNativePlanes();

  console.log('PASS: shared opening, serialized series replacement, unsupported-source cleanup, reopen, stale manifest and close during opening');
})().catch(error=>{console.error(error);process.exitCode=1;});
