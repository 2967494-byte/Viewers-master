'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {TYPES, validateManifest} = require('./manifest.cjs');
const {scalarFrame} = require('./scalarFrame.cjs');
const abort = signal => { if (signal?.aborted) throw Object.assign(new Error('Volume preparation cancelled'), {name: 'AbortError'}); };
const vector = (ds, tag, length) => {
  const values = (ds.string(tag) || '').split('\\').map(Number);
  if (values.length !== length || !values.every(Number.isFinite)) throw Error(`Invalid geometry tag ${tag}`);
  return values;
};
const dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0);
const cross = (a, b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
const near = (a, b, tolerance = 1e-5) => a.length === b.length && a.every((v, i) => Math.abs(v-b[i]) <= tolerance);

async function readHeader(file, parser) {
  const handle=await fs.promises.open(file,'r');
  try {
    const size=(await handle.stat()).size;
    for(const limit of [65536,524288,2097152]) {
      const bytes=Buffer.allocUnsafe(Math.min(size,limit));
      await readAll(handle,bytes,0);
      try{return parser.parseDicom(bytes,{untilTag:'x7fe00010'});}
      catch(error){if(bytes.length===size || limit===2097152)throw error;}
    }
  }finally{await handle.close();}
}

async function writeAll(handle, buffer, position) {
  let done = 0;
  while (done < buffer.length) {
    const {bytesWritten} = await handle.write(buffer, done, buffer.length-done, position+done);
    if (!bytesWritten) throw Error('Short volume write');
    done += bytesWritten;
  }
}
async function readAll(handle, buffer, position) {
  let done = 0;
  while (done < buffer.length) {
    const {bytesRead} = await handle.read(buffer, done, buffer.length-done, position+done);
    if (!bytesRead) throw Error('Truncated scalar volume');
    done += bytesRead;
  }
}

/** Build from already decoded single-frame DICOM; never allocate a full volume.
 * Regular monochrome 8/16-bit stacks only. Unsupported series fail explicitly.
 * Source inputs are read-only. A unique generation is published atomically.
 */
async function prepareScalarVolume({files, sourceIdentity, cacheRoot, parser, signal, onProgress = () => {}}) {
  if (!files?.length || !/^[a-f0-9]{64}$/.test(sourceIdentity)) throw Error('Invalid volume request');
  abort(signal);
  await fs.promises.mkdir(cacheRoot, {recursive: true});
  const generation = await fs.promises.mkdtemp(path.join(cacheRoot, 'volume-'));
  let output,pointer;
  try {
    const headers = [];
    for (const file of files) {
      abort(signal);
      // Read just one source file at a time. No retained dataset/pixel buffers.
      const ds = await readHeader(file,parser);
      if (!['1.2.840.10008.1.2','1.2.840.10008.1.2.1'].includes(ds.string('x00020010')) ||
          Number(ds.string('x00280008') || 1) !== 1 || ds.uint16('x00280002') !== 1 ||
          ds.string('x00280004') !== 'MONOCHROME2') throw Error('Expected prepared monochrome single-frame DICOM');
      const bits = ds.uint16('x00280100'), stored = ds.uint16('x00280101'), high = ds.uint16('x00280102'), signed = ds.uint16('x00280103');
      if (![8,16].includes(bits) || !Number.isInteger(stored) || stored < 1 || stored > bits || !Number.isInteger(high) || high < stored-1 || high >= bits || ![0,1].includes(signed)) throw Error('Invalid pixel encoding');
      const rows=ds.uint16('x00280010'), columns=ds.uint16('x00280011');
      if (!rows || !columns) throw Error('Invalid DICOM dimensions');
      const slope=Number(ds.string('x00281053') ?? 1), intercept=Number(ds.string('x00281052') ?? 0);
      if (!Number.isFinite(slope) || slope === 0 || !Number.isFinite(intercept)) throw Error('Invalid rescale');
      headers.push({file, rows, columns, bits, stored, high, signed, slope, intercept,
        orientation: vector(ds,'x00200037',6), position: vector(ds,'x00200032',3), spacing: vector(ds,'x00280030',2),
        sopInstanceUID: ds.string('x00080018'), seriesUID: ds.string('x0020000e'), frameUID: ds.string('x00200052') || '',
        thickness: Number(ds.string('x00180088') || ds.string('x00180050') || 1)});
    }
    const first=headers[0], row=first.orientation.slice(0,3), col=first.orientation.slice(3), normal=cross(row,col);
    for (const h of headers) {
      if (h.rows!==first.rows || h.columns!==first.columns || h.bits!==first.bits || h.signed!==first.signed ||
          h.seriesUID!==first.seriesUID || h.frameUID!==first.frameUID || !h.sopInstanceUID || !h.seriesUID ||
          !near(h.orientation,first.orientation) || !near(h.spacing,first.spacing)) throw Error('Mixed or inconsistent DICOM series');
      h.distance=dot(h.position,normal);
    }
    headers.sort((a,b)=>a.distance-b.distance);
    if (new Set(headers.map(h=>h.sopInstanceUID)).size!==headers.length) throw Error('Duplicate SOP instance');
    const origin=headers[0].position;
    const depthSpacing=headers.length>1 ? (headers.at(-1).distance-headers[0].distance)/(headers.length-1) : first.thickness;
    if (!(depthSpacing>0)) throw Error('Duplicate or invalid slice positions');
    for (let z=0;z<headers.length;z++) if (!near(headers[z].position,origin.map((v,k)=>v+normal[k]*depthSpacing*z),0.01)) throw Error('Irregular or tilted series requires dedicated geometry handling');
    const scalarType=(first.signed?'int':'uint')+first.bits;
    const frameBytes=first.rows*first.columns*TYPES[scalarType];
    output=await fs.promises.open(path.join(generation,'scalars.raw'),'wx');
    const hash=crypto.createHash('sha256'), frames=[];
    for (let z=0;z<headers.length;z++) {
      abort(signal);
      const h=headers[z], bytes=await fs.promises.readFile(h.file), ds=parser.parseDicom(bytes), pixel=ds.elements.x7fe00010;
      if (!pixel || pixel.encapsulatedPixelData || pixel.length<frameBytes || pixel.dataOffset+frameBytes>bytes.length) throw Error('Invalid pixel payload');
      const {raw,min,max}=scalarFrame(bytes,pixel.dataOffset,h.rows*h.columns,h);
      await writeAll(output,raw,z*frameBytes); hash.update(raw);
      frames.push({offset:z*frameBytes,position:h.position,sopInstanceUID:h.sopInstanceUID,slope:h.slope,intercept:h.intercept,range:[min,max]});
      onProgress(z+1,headers.length);
    }
    await output.sync();await output.close();output=null;
    abort(signal);
    const manifest=validateManifest({schema:'orbital.scalar-volume',version:1,sourceIdentity,
      dimensions:[first.columns,first.rows,headers.length],scalarType,byteOrder:'little-endian',
      dataFile:'scalars.raw',byteLength:frameBytes*headers.length,sha256:hash.digest('hex'),
      coordinateSystem:'DICOM-LPS',origin,spacing:[first.spacing[1],first.spacing[0],depthSpacing],direction:[...row,...col,...normal],
      seriesInstanceUID:first.seriesUID,frameOfReferenceUID:first.frameUID,frames});
    await fs.promises.writeFile(path.join(generation,'manifest.json'),JSON.stringify(manifest));
    // Generation is complete before the only visibility pointer is changed.
    pointer=path.join(cacheRoot,`current-${path.basename(generation)}.partial`);
    await fs.promises.writeFile(pointer,JSON.stringify({generation:path.basename(generation),sourceIdentity}));
    abort(signal);
    await fs.promises.rename(pointer,path.join(cacheRoot,'current.json'));
    return {directory:generation,manifest};
  } catch(error) {
    await output?.close().catch(()=>{});
    if(pointer)await fs.promises.unlink(pointer).catch(()=>{});
    // Only this function's unique generated descendant is removed.
    await fs.promises.rm(generation,{recursive:true,force:true});
    throw error;
  }
}

async function openScalarVolume(cacheRoot, sourceIdentity, {verifyHash=true}={}) {
  const pointer=JSON.parse(await fs.promises.readFile(path.join(cacheRoot,'current.json'),'utf8'));
  if(pointer.sourceIdentity!==sourceIdentity || !/^volume-[a-zA-Z0-9]+$/.test(pointer.generation)) throw Error('Stale or invalid prepared volume');
  const directory=path.join(cacheRoot,pointer.generation);
  const manifest=validateManifest(JSON.parse(await fs.promises.readFile(path.join(directory,'manifest.json'),'utf8')));
  if(manifest.sourceIdentity!==sourceIdentity) throw Error('Stale volume manifest');
  const handle=await fs.promises.open(path.join(directory,manifest.dataFile),'r');
  try {
    if((await handle.stat()).size!==manifest.byteLength)throw Error('Truncated scalar volume');
    if(verifyHash) {
      const hash=crypto.createHash('sha256'), scratch=Buffer.allocUnsafe(Math.min(4*1024*1024,manifest.byteLength));
      for(let offset=0;offset<manifest.byteLength;offset+=scratch.length) {
        const chunk=scratch.subarray(0,Math.min(scratch.length,manifest.byteLength-offset));
        await readAll(handle,chunk,offset);hash.update(chunk);
      }
      if(hash.digest('hex')!==manifest.sha256)throw Error('Scalar volume checksum mismatch');
    }
    return {manifest,directory,handle,async close(){await handle.close();},async readInto(target,offset=0){
      if(!Buffer.isBuffer(target) || !Number.isSafeInteger(offset) || offset<0 || offset+target.length>manifest.byteLength)throw Error('Invalid volume read');
      await readAll(handle,target,offset);
    }};
  }catch(error){await handle.close();throw error;}
}
module.exports={prepareScalarVolume,openScalarVolume,readPreparedHeader:readHeader};
