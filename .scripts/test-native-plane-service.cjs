const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {openPlaneService}=require('../shared/volume/nativePlaneService.cjs');
const {openScalarVolume}=require('../shared/volume/nodeCache.cjs');
const {calculatePlaneTiles}=require('../shared/volume/planeTiles.cjs');
const executable=path.resolve(__dirname,'../tmp/shared-plane-native/planeWorker.exe');
const root=fs.mkdtempSync(path.resolve(__dirname,'../tmp/native-plane-test-'));
const manifest={schema:'orbital.scalar-volume',version:1,sourceIdentity:'a'.repeat(64),dataFile:'scalars.raw',scalarType:'int16',byteOrder:'little-endian',
  dimensions:[4,3,5],byteLength:4*3*5*2,coordinateSystem:'DICOM-LPS',origin:[10,20,30],spacing:[0.2,0.3,0.4],direction:[0,1,0,-1,0,0,0,0,1],frames:[]};
const raw=Buffer.alloc(manifest.byteLength);
for(let z=0;z<5;z++){
  for(let y=0;y<3;y++)for(let x=0;x<4;x++)raw.writeInt16LE(z*100+y*10+x,(z*12+y*4+x)*2);
  manifest.frames.push({offset:z*24,position:[10,20,30+z*.4],sopInstanceUID:String(z),slope:1,intercept:-1000,range:[z*100,z*100+23]});
}
manifest.sha256=crypto.createHash('sha256').update(raw).digest('hex');fs.writeFileSync(path.join(root,'scalars.raw'),raw);
function point(m,x,y,z){return m.origin.map((v,k)=>v+x*m.spacing[0]*m.direction[k]+y*m.spacing[1]*m.direction[3+k]+z*m.spacing[2]*m.direction[6+k]);}
function step(m,axis){return m.direction.slice(axis*3,axis*3+3).map(v=>v*m.spacing[axis]);}
async function main(){
  let service=await openPlaneService({executable,directory:root,manifest});
  try{
    const axial=await service.plane({width:4,height:3,origin:point(manifest,0,0,2),u:step(manifest,0),v:step(manifest,1)});
    assert.deepEqual(Array.from(axial.pixels),Array.from({length:12},(_,i)=>-800+Math.floor(i/4)*10+i%4));
    const coronal=await service.plane({width:4,height:5,origin:point(manifest,0,1,0),u:step(manifest,0),v:step(manifest,2)});
    assert.deepEqual(Array.from(coronal.pixels),Array.from({length:20},(_,i)=>-990+Math.floor(i/4)*100+i%4));
    const sagittal=await service.plane({width:3,height:5,origin:point(manifest,2,0,0),u:step(manifest,1),v:step(manifest,2)});
    assert.deepEqual(Array.from(sagittal.pixels),Array.from({length:15},(_,i)=>-998+Math.floor(i/3)*100+i%3*10));
    const center=point(manifest,1.5,1,1.5);
    const oblique=await service.plane({width:1,height:1,origin:center,u:step(manifest,0),v:step(manifest,1)});
    assert.equal(oblique.pixels[0],-838.5,'trilinear intensity at fractional patient coordinate');
    const slab=await service.plane({width:1,height:1,origin:point(manifest,1,1,2),u:step(manifest,0),v:step(manifest,1),normalStep:step(manifest,2),slab:3,projection:'max'});
    assert.equal(slab.pixels[0],-689,'MIP slab uses three full-resolution planes');
    const outside=await service.plane({width:1,height:1,origin:point(manifest,-5,0,0),u:step(manifest,0),v:step(manifest,1),background:-9999});
    assert.equal(outside.pixels[0],-9999);
    for(const projection of ['mean','max','min']){
      const input={width:4,height:5,origin:point(manifest,0,1,0),u:step(manifest,0),v:step(manifest,2),normalStep:step(manifest,1),slab:3,projection};
      const reference=await service.plane(input),progress=[];
      const tiled=await calculatePlaneTiles(input,p=>service.plane(p),{maxSamples:24,onProgress:(done,total)=>progress.push([done,total])});
      reference.pixels.forEach((p,i)=>assert(Math.abs(p-tiled.pixels[i])<.0001,'tiling must preserve all samples and projection values'));
      assert.deepEqual(progress,[[0,5],[2,5],[4,5],[5,5]]);
      let active=true,calls=0;
      assert.equal(await calculatePlaneTiles(input,async p=>{calls++;const result=await service.plane(p);active=false;return result;},{maxSamples:24,isCurrent:()=>active}),null);
      assert.equal(calls,1,'closing between tiles must stop remaining work');
    }
  }finally{await service.close();}
  await assert.rejects(service.plane({}),/closed/);
  const cacheRoot=path.resolve(__dirname,'../tmp/shared-volume-large'),fixture=JSON.parse(fs.readFileSync(path.join(cacheRoot,'fixture.json')));
  const volume=await openScalarVolume(cacheRoot,fixture.sourceIdentity);const before=Date.now();
  service=await openPlaneService({executable,directory:volume.directory,manifest:volume.manifest});
  const mappedMs=Date.now()-before,m=volume.manifest,times=[],memoryBefore=await service.stats();
  try{
    for(const axis of [2,1,0]){
      const dims=m.dimensions,other=[0,1,2].filter(i=>i!==axis),index=Math.floor(dims[axis]/2),ijk=[0,0,0];ijk[axis]=index;
      const started=Date.now();const plane=await service.plane({width:dims[other[0]],height:dims[other[1]],origin:point(m,...ijk),u:step(m,other[0]),v:step(m,other[1])});
      // Compare full output against independent source-file positional reads.
      const samples=[[0,0],[Math.floor(plane.width/2),Math.floor(plane.height/2)],[plane.width-1,plane.height-1]];
      for(const [x,y] of samples){const pos=[...ijk];pos[other[0]]=x;pos[other[1]]=y;const b=Buffer.alloc(2);await volume.readInto(b,((pos[2]*dims[1]+pos[1])*dims[0]+pos[0])*2);const f=m.frames[pos[2]];const stored=m.scalarType==='uint16'?b.readUInt16LE():b.readInt16LE();assert.equal(plane.pixels[y*plane.width+x],stored*f.slope+f.intercept);}
      times.push({axis,width:plane.width,height:plane.height,ms:Date.now()-started});
    }
    const report={pass:true,mappedMs,times,memoryBefore,memoryAfter:await service.stats(),machine:'development PC, warm cache; not the old laptop'};
    const thickInput={width:600,height:600,origin:point(m,0,0,300),u:step(m,0),v:step(m,1),normalStep:step(m,2),slab:200,projection:'max'};
    assert(thickInput.width*thickInput.height*thickInput.slab>64000000);
    let batches=0;const thickStarted=Date.now();
    const thick=await calculatePlaneTiles(thickInput,p=>{batches++;assert(p.width*p.height*p.slab<=8000000);return service.plane(p);});
    for(const [x,y] of [[0,0],[300,300],[599,599]]){
      let expected=-Infinity;
      for(let i=0;i<200;i++){
        const z=200.5+i,z0=Math.floor(z),bytes=Buffer.alloc(2),values=[];
        for(const layer of [z0,z0+1]){await volume.readInto(bytes,((layer*m.dimensions[1]+y)*m.dimensions[0]+x)*2);const f=m.frames[layer];values.push((m.scalarType==='uint16'?bytes.readUInt16LE():bytes.readInt16LE())*f.slope+f.intercept);}
        expected=Math.max(expected,(values[0]+values[1])/2);
      }
      assert(Math.abs(thick.pixels[y*600+x]-expected)<.01,'large tiled MIP must match original scalar samples');
    }
    report.thickSlab={samples:72000000,batches,ms:Date.now()-thickStarted};
    const inFlight=service.plane({width:512,height:512,origin:point(m,0,0,300),u:step(m,0),v:step(m,1),normalStep:step(m,2),slab:128});
    const cancelled=assert.rejects(inFlight,/exited/);await service.close();await cancelled;
    report.cancelledInFlight=true;
    fs.writeFileSync(path.join(cacheRoot,'native-plane-test.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));
  }finally{await service.close();await volume.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
