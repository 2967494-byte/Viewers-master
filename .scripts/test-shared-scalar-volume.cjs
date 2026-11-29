'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const parser=require('dicom-parser'),dcmjs=require('dcmjs');
const {prepareScalarVolume,openScalarVolume}=require('../shared/volume/nodeCache.cjs');
const {validateManifest,renderEncoding}=require('../shared/volume/manifest.cjs');
const root=fs.mkdtempSync(path.resolve(__dirname,'../tmp/shared-scalar-test-'));
const identity=crypto.createHash('sha256').update('synthetic-v1').digest('hex');
function dicom(z,{position=[10,20,30+z*0.4],slope=1,intercept=-1000}={}) {
  const value=[-2048,-10,0,10,1024,2047].map(v=>v+z);
  // Avoid overflowing 12-bit signed data on later frames.
  value[5]=2000+z;
  const pixels=Buffer.alloc(value.length*2);value.forEach((v,i)=>pixels.writeUInt16LE(v&4095,i*2));
  const writer=new dcmjs.data.DicomDict({'00020010':{vr:'UI',Value:['1.2.840.10008.1.2.1']}});
  const set=(tag,vr,v)=>writer.dict[tag]={vr,Value:Array.isArray(v)?v:[v]};
  set('00080016','UI','1.2.840.10008.5.1.4.1.1.2');set('00080018','UI',`1.2.826.0.1.3680043.10.999.${z+1}`);
  set('0020000E','UI','1.2.826.0.1.3680043.10.999');set('00200052','UI','1.2.826.0.1.3680043.10.998');
  set('00280010','US',2);set('00280011','US',3);set('00280002','US',1);set('00280004','CS','MONOCHROME2');
  set('00280100','US',16);set('00280101','US',12);set('00280102','US',11);set('00280103','US',1);
  set('00200037','DS',[0,1,0,-1,0,0]);set('00200032','DS',position);set('00280030','DS',[0.3,0.2]);
  set('00281053','DS',slope);set('00281052','DS',intercept);
  set('7FE00010','OW',pixels.buffer.slice(pixels.byteOffset,pixels.byteOffset+pixels.byteLength));
  const file=path.join(root,`frame-${z}-${slope}.dcm`);fs.writeFileSync(file,Buffer.from(writer.write()));
  return {file,value};
}
async function main(){
  const frames=[0,1,2,3].map(z=>dicom(z)),files=frames.map(f=>f.file).reverse();
  const before=files.map(f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex'));
  const cacheRoot=path.join(root,'cache');
  const built=await prepareScalarVolume({files,sourceIdentity:identity,cacheRoot,parser});
  assert.deepEqual(built.manifest.dimensions,[3,2,4]);assert.deepEqual(built.manifest.spacing.slice(0,2),[0.2,0.3]);
  assert.deepEqual(built.manifest.origin,[10,20,30]);assert.equal(built.manifest.scalarType,'int16');
  const opened=await openScalarVolume(cacheRoot,identity),raw=Buffer.alloc(opened.manifest.byteLength);
  await opened.readInto(raw);
  assert.deepEqual(Array.from({length:raw.length/2},(_,i)=>raw.readInt16LE(i*2)),frames.flatMap(f=>f.value),'signed 12-bit stored values survive, sorted by patient position');
  assert.deepEqual(renderEncoding(opened.manifest),{type:'Int16Array',range:[-3048,1003]});
  await opened.close();
  assert.deepEqual(files.map(f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')),before,'source files stay unchanged');
  await assert.rejects(openScalarVolume(cacheRoot,'b'.repeat(64)),/Stale/);
  const pointer=fs.readFileSync(path.join(cacheRoot,'current.json'),'utf8');
  const controller=new AbortController();
  await assert.rejects(prepareScalarVolume({files,sourceIdentity:'c'.repeat(64),cacheRoot,parser,signal:controller.signal,onProgress(){controller.abort();}}),/cancelled/);
  assert.equal(fs.readFileSync(path.join(cacheRoot,'current.json'),'utf8'),pointer,'cancel cannot replace valid generation');
  const irregular=dicom(4,{position:[10,20,35]});
  await assert.rejects(prepareScalarVolume({files:[frames[0].file,frames[1].file,irregular.file],sourceIdentity:identity,cacheRoot,parser}),/Irregular/);
  await assert.rejects(prepareScalarVolume({files:[frames[0].file,frames[0].file],sourceIdentity:identity,cacheRoot,parser}),/Duplicate/);
  const fractional=dicom(0,{slope:0.5,intercept:0.25});
  const second=await prepareScalarVolume({files:[fractional.file],sourceIdentity:identity,cacheRoot:path.join(root,'fractional'),parser});
  assert.equal(renderEncoding(second.manifest).type,'Float32Array','fractional rescale must not be quantized to int16');
  assert.throws(()=>validateManifest({...built.manifest,byteLength:1}),/byte length/);
  assert.throws(()=>validateManifest({...built.manifest,dataFile:'../escape.raw'}),/filename/);
  const handle=await fs.promises.open(path.join(built.directory,'scalars.raw'),'r+');await handle.write(Buffer.from([123]),0,1,0);await handle.close();
  await assert.rejects(openScalarVolume(cacheRoot,identity),/checksum/);
  console.log(JSON.stringify({pass:true,root,checks:['signed pixels','physical sort','orientation/spacing','source unchanged','stale version','atomic cancellation','irregular rejection','duplicates','fractional rescale','corruption']}));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
