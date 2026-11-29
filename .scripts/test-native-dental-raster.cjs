const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const babel=require('@babel/core');
require.extensions['.ts']=(module,filename)=>module._compile(babel.transformSync(fs.readFileSync(filename,'utf8'),{
  filename,configFile:false,babelrc:false,presets:[require.resolve('@babel/preset-typescript')],
  plugins:[require.resolve('@babel/plugin-transform-modules-commonjs')],
}).code,filename);
const {buildCurve,createTrilinearSampler,reconstructPanorama,reconstructSection}=require('../extensions/cornerstone/src/components/ManualPanorama/reconstruction.ts');
const {createNativeDentalRaster}=require('../extensions/cornerstone/src/components/ManualPanorama/nativeDentalRaster.ts');
const {openPlaneService}=require('../shared/volume/nativePlaneService.cjs');
const root=fs.mkdtempSync(path.resolve(__dirname,'../tmp/native-dental-test-'));
const manifest={schema:'orbital.scalar-volume',version:1,sourceIdentity:'c'.repeat(64),dataFile:'scalars.raw',scalarType:'int16',byteOrder:'little-endian',
  dimensions:[61,71,51],byteLength:61*71*51*2,coordinateSystem:'DICOM-LPS',origin:[10,-15,22],spacing:[.7,.8,.9],direction:[0,1,0,-1,0,0,0,0,1],frames:[]};
const [nx,ny,nz]=manifest.dimensions,raw=Buffer.alloc(manifest.byteLength);
const stored=(x,y,z)=>-800+x*y+3*z;
for(let z=0;z<nz;z++){
  for(let y=0;y<ny;y++)for(let x=0;x<nx;x++)raw.writeInt16LE(stored(x,y,z),((z*ny+y)*nx+x)*2);
  manifest.frames.push({offset:z*nx*ny*2,position:[10,-15,22+z*.9],sopInstanceUID:String(z),slope:1+z*.01,intercept:-200+z,range:[-800,3553]});
}
manifest.sha256=crypto.createHash('sha256').update(raw).digest('hex');fs.writeFileSync(path.join(root,manifest.dataFile),raw);
const world=(x,y,z)=>manifest.origin.map((v,k)=>v+x*.7*manifest.direction[k]+y*.8*manifest.direction[3+k]+z*.9*manifest.direction[6+k]);
const matrix=[0,-1/.8,0,0,1/.7,0,0,0,0,0,1/.9,0,15/.7,10/.8,-22/.9,1];
const sample=createTrilinearSampler(manifest.dimensions,matrix,(x,y,z)=>stored(x,y,z)*manifest.frames[z].slope+manifest.frames[z].intercept);
function compare(a,b){
  assert.equal(a.width,b.width);assert.equal(a.height,b.height);assert.equal(a.widthMm,b.widthMm);assert.equal(a.heightMm,b.heightMm);assert.equal(a.topMm,b.topMm);
  let valid=0,empty=0,error=0;
  for(let i=0;i<a.pixels.length;i++){
    if(Number.isNaN(b.pixels[i])){assert.ok(Number.isNaN(a.pixels[i]),`expected empty pixel ${i}`);empty++;}
    else{assert.ok(Number.isFinite(a.pixels[i]),`missing pixel ${i}`);error=Math.max(error,Math.abs(a.pixels[i]-b.pixels[i]));valid++;}
  }
  assert.ok(valid>0);assert.ok(error<.0005,`max HU difference ${error}`);return {valid,empty,maxDifference:error};
}
(async()=>{
  const service=await openPlaneService({executable:path.resolve(__dirname,'../tmp/shared-plane-native/planeWorker.exe'),directory:root,manifest});
  const calls=[];const backend=createNativeDentalRaster(async input=>{calls.push({width:input.columns.length,height:input.height,slab:input.slab});return service.curvedRaster(input);});
  const report={pass:false,cases:[],machine:'development PC, synthetic scalar fixture; not the old laptop'};
  try{
    for(const up of [[0,0,1],[.2,0,Math.sqrt(.96)]])for(const mode of ['mean','mip']){
      const curve=buildCurve([world(2,0,25),world(30,30,25),world(59,1,25)]);
      const input={curve,up,thickness:20,heightMm:80,mode,signal:new AbortController().signal};
      const expected=await reconstructPanorama({...input,sample});const actual=await backend.panorama(input);
      report.cases.push({type:'panorama',mode,up,...compare(actual,expected)});
      for(const tilt of [-30,0,30]){
        const section={curve,up,heightMm:80,distance:curve.length*.4,tilt,signal:input.signal};
        report.cases.push({type:'section',tilt,up,...compare(await backend.section(section),reconstructSection({...section,sample}))});
      }
    }
    assert.ok(report.cases.some(c=>c.empty>0),'test covers incomplete slab and completely empty rays');
    const curve=buildCurve([world(0,0,25),world(30,20,25),world(60,0,25)]),signal=new AbortController();
    let batches=0;const cancellable=createNativeDentalRaster(async input=>{batches++;const result=await service.curvedRaster(input);signal.abort();return result;});
    await assert.rejects(cancellable.panorama({curve,up:[0,0,1],heightMm:80,thickness:20,mode:'mean',signal:signal.signal}),e=>e.name==='AbortError');
    assert.equal(batches,1,'cancel between chunks does not submit rest of panorama');
    await assert.rejects(service.curvedRaster({height:2,columns:[],slab:1}),/size/);
    await assert.rejects(service.curvedRaster({height:2,columns:[{origin:[NaN,0,0],v:[0,0,1],normalStep:[0,0,0]}]}),/geometry/);
    await assert.rejects(service.curvedRaster({height:4096,slab:512,columns:Array(32).fill({})}),/size/);
    assert.equal(await backend.section({curve,up:[0,0,1],heightMm:80,distance:-1,signal:new AbortController().signal}),null);
    const stats=await service.stats();assert.ok(stats.workingSetMiB>0,'worker survives rejected requests and cancellation');
    assert.ok(calls.every(c=>c.width<=32&&c.width*c.height*c.slab<=1000000));
    assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(root,manifest.dataFile))).digest('hex'),manifest.sha256);
    const inFlight=service.curvedRaster({height:4096,slab:128,columns:Array.from({length:120},()=>({
      origin:world(30,30,25),v:[0,0,.0001],normalStep:[.0001,0,0]}))});
    const interrupted=assert.rejects(inFlight,/exited/);await service.close();await interrupted;
    report.pass=true;report.batches=calls.length;report.cancelledBetweenBatches=true;report.stats=stats;
    report.cancelledInFlight=true;
    fs.writeFileSync(path.resolve(__dirname,'../tmp/native-dental-raster-test.json'),JSON.stringify(report,null,2));
    console.log(JSON.stringify(report));
  }finally{await service.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
