'use strict';
const {validateManifest,renderEncoding,TYPES}=require('./manifest.cjs');
const constructors={Int16Array,Float32Array};
function checkAbort(signal) {
  if(signal?.aborted)throw Object.assign(new Error('Prepared volume load cancelled'),{name:'AbortError'});
}

/** No Node dependency: readRange returns at most chunkBytes, never a full Blob.
 * The same adapter works with both desktop Chromium generations.
 * This experimental entry point is not registered in production routing.
 */
async function loadPreparedVolume({core,volumeId,manifest,readRange,sourceImageIds,signal,onProgress=()=>{},chunkBytes=4*1024*1024}) {
  validateManifest(manifest);
  if(sourceImageIds&&sourceImageIds.length!==manifest.frames.length)throw Error('Source image count does not match prepared volume');
  if(core.cache.getVolume(volumeId))throw Error('Volume ID already exists');
  if(!Number.isSafeInteger(chunkBytes)||chunkBytes<2||chunkBytes>16*1024*1024)throw Error('Invalid chunk size');
  checkAbort(signal);
  const encoding=renderEncoding(manifest),count=manifest.dimensions.reduce((a,b)=>a*b,1);
  if(!core.cache.isCacheable(count*constructors[encoding.type].BYTES_PER_ELEMENT))throw Error('Prepared volume exceeds pixel cache budget');
  const scalarData=new constructors[encoding.type](count);
  const width=TYPES[manifest.scalarType],perFrame=manifest.dimensions[0]*manifest.dimensions[1];
  const chunkSize=Math.floor(chunkBytes/width)*width;
  for(let offset=0;offset<manifest.byteLength;offset+=chunkSize) {
    checkAbort(signal);
    const length=Math.min(chunkSize,manifest.byteLength-offset);
    const bytes=await readRange(offset,length,signal);
    checkAbort(signal);
    if(!(bytes instanceof Uint8Array)||bytes.byteLength!==length)throw Error('Short scalar range');
    const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
    for(let n=0;n<length/width;n++) {
      const i=offset/width+n,f=manifest.frames[Math.floor(i/perFrame)];
      const raw=manifest.scalarType==='int16'?view.getInt16(n*2,true):manifest.scalarType==='uint16'?view.getUint16(n*2,true):manifest.scalarType==='int8'?view.getInt8(n):view.getUint8(n);
      scalarData[i]=raw*f.slope+f.intercept;
    }
    onProgress(offset+length,manifest.byteLength);
  }
  checkAbort(signal);
  const imageIds=Array.from({length:manifest.dimensions[2]},(_,i)=>`${volumeId}_slice_${i}`);
  const cleanup=()=>{
    if(core.cache.getVolume(volumeId))core.cache.removeVolumeLoadObject(volumeId);
    for(const id of imageIds) {
      if(core.cache.getImage(id))core.cache.removeImageLoadObject(id);
      core.utilities?.genericMetadataProvider?.remove?.(id);
    }
  };
  try {
    const volume=core.volumeLoader.createLocalVolume(volumeId,{
      scalarData,dimensions:manifest.dimensions,spacing:manifest.spacing,origin:manifest.origin,direction:manifest.direction,
      metadata:{Modality:'CT',PhotometricInterpretation:'MONOCHROME2',FrameOfReferenceUID:manifest.frameOfReferenceUID,
        ImageOrientationPatient:manifest.direction.slice(0,6),Rows:manifest.dimensions[1],Columns:manifest.dimensions[0],
        PixelSpacing:[manifest.spacing[1],manifest.spacing[0]],BitsAllocated:scalarData.BYTES_PER_ELEMENT*8,
        PixelRepresentation:1,SamplesPerPixel:1}
    });
    // createLocalVolume uses subarray views of scalarData, not new pixel arrays.
    // Correct its synthetic per-image metadata to preserve slice coordinates.
    for(let z=0;z<volume.imageIds.length;z++) {
      const id=volume.imageIds[z],image=core.cache.getImage(id);
      const metadata=core.metaData.get('imagePlaneModule',id);
      if(metadata)core.utilities.genericMetadataProvider.add(id,{type:'imagePlaneModule',metadata:{...metadata,
        imagePositionPatient:manifest.frames[z].position,frameOfReferenceUID:manifest.frameOfReferenceUID}});
      core.utilities.genericMetadataProvider.add(id,{type:'generalSeriesModule',metadata:{modality:'CT',seriesInstanceUID:manifest.seriesInstanceUID}});
      core.utilities.genericMetadataProvider.add(id,{type:'sopCommonModule',metadata:{sopInstanceUID:manifest.frames[z].sopInstanceUID}});
      if(sourceImageIds){
        image.referencedImageId=sourceImageIds[z];
        for(const type of ['generalSeriesModule','sopCommonModule','voiLutModule','generalImageModule']){
          const source=core.metaData.get(type,sourceImageIds[z]);
          if(source)core.utilities.genericMetadataProvider.add(id,{type,metadata:source});
        }
      }
      const sourceVoi=core.metaData.get('voiLutModule',id);
      const width=Array.isArray(sourceVoi?.windowWidth)?sourceVoi.windowWidth[0]:sourceVoi?.windowWidth;
      const center=Array.isArray(sourceVoi?.windowCenter)?sourceVoi.windowCenter[0]:sourceVoi?.windowCenter;
      image.windowWidth=Number.isFinite(Number(width))&&Number(width)>0?Number(width):Math.max(1,encoding.range[1]-encoding.range[0]);
      image.windowCenter=Number.isFinite(Number(center))?Number(center):(encoding.range[0]+encoding.range[1])/2;
      core.utilities.genericMetadataProvider.add(id,{type:'voiLutModule',metadata:{windowWidth:[image.windowWidth],windowCenter:[image.windowCenter],voiLUTFunction:sourceVoi?.voiLUTFunction||'LINEAR'}});
      image.isPreScaled=true;
      image.preScale={scaled:true,scalingParameters:{rescaleSlope:1,rescaleIntercept:0,modality:'CT'}};
    }
    volume.isPreScaled=true;
    // Consumers such as panorama generation must reuse the same buffer instead
    // of assembling a second full array from its cached frame views.
    volume.voxelManager.getCompleteScalarDataArray=()=>scalarData;
    volume.voxelManager.getScalarData=()=>scalarData;
    // createLocalVolume replaces its manager after ImageVolume has already
    // assigned one to vtkImageData. Keep both consumers on the same manager.
    volume.imageData.set({voxelManager:volume.voxelManager},true);
    volume.referencedImageIds=sourceImageIds;
    volume.additionalDetails={...volume.additionalDetails,desktopPreparedVolume:true};
    volume.framesLoaded=manifest.frames.length;
    volume.totalNumFrames=manifest.frames.length;
    volume.loadStatus={loaded:true,loading:false,cancelled:false,callbacks:[]};
    volume.invalidate();
    return {volume,scalarData,encoding,dispose:cleanup};
  }catch(error){cleanup();throw error;}
}
module.exports={loadPreparedVolume};
