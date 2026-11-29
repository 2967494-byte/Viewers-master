'use strict';

/** Shared bridge: a native-calculated plane becomes a normal Cornerstone image.
 * Reuse a stable image ID per viewport after disposing its previous plane.
 * Tool/state synchronization remains the desktop controller's responsibility.
 */
function cachePreparedPlane({core,imageId,plane,origin,u,v,frameOfReferenceUID}) {
  const {width,height,pixels}=plane;
  if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||
      !(pixels instanceof Float32Array)||pixels.length!==width*height)throw Error('Invalid prepared plane pixels');
  for(const a of [origin,u,v])if(!Array.isArray(a)||a.length!==3||!a.every(Number.isFinite))throw Error('Invalid prepared plane geometry');
  const spacing=[Math.hypot(...u),Math.hypot(...v)];
  if(spacing.some(n=>n<=0))throw Error('Invalid plane spacing');
  const row=u.map(value=>value/spacing[0]),column=v.map(value=>value/spacing[1]);
  if(Math.abs(row.reduce((sum,value,k)=>sum+value*column[k],0))>1e-5)throw Error('Non-orthogonal plane axes');
  if(core.cache.getImage(imageId))throw Error('Plane image ID already exists');
  let image;
  if(Number.isFinite(plane.minPixelValue)&&Number.isFinite(plane.maxPixelValue)&&
      core.utilities?.VoxelManager?.createImageVoxelManager&&core.cache?.putImageSync&&
      core.utilities?.genericMetadataProvider?.add){
    const minPixelValue=plane.minPixelValue,maxPixelValue=plane.maxPixelValue;
    const imagePlaneModule={
      frameOfReferenceUID,rows:height,columns:width,
      imageOrientationPatient:[...row,...column],rowCosines:row,columnCosines:column,
      imagePositionPatient:origin,pixelSpacing:[spacing[1],spacing[0]],
      rowPixelSpacing:spacing[1],columnPixelSpacing:spacing[0],
    };
    const imagePixelModule={
      samplesPerPixel:1,photometricInterpretation:'MONOCHROME2',
      rows:height,columns:width,bitsAllocated:32,bitsStored:32,highBit:31,
    };
    core.utilities.genericMetadataProvider.add(imageId,{type:'imagePlaneModule',metadata:imagePlaneModule});
    core.utilities.genericMetadataProvider.add(imageId,{type:'imagePixelModule',metadata:imagePixelModule});
    const voxelManager=core.utilities.VoxelManager.createImageVoxelManager({height,width,numberOfComponents:1,scalarData:pixels,id:imageId});
    image={
      imageId,intercept:0,
      windowCenter:(maxPixelValue+minPixelValue)/2,
      windowWidth:Math.max(1,maxPixelValue-minPixelValue),
      color:false,numberOfComponents:1,dataType:'Float32Array',slope:1,
      minPixelValue,maxPixelValue,rows:height,columns:width,
      getCanvas:undefined,height,width,rgba:undefined,
      columnPixelSpacing:spacing[0],rowPixelSpacing:spacing[1],
      FrameOfReferenceUID:frameOfReferenceUID,invert:false,
      getPixelData:()=>voxelManager.getScalarData(),voxelManager,
      sizeInBytes:pixels.byteLength,
    };
    core.cache.putImageSync(imageId,image);
  }else{
    image=core.imageLoader.createAndCacheLocalImage(imageId,{scalarData:pixels,dimensions:[width,height],spacing,origin,
      direction:[...row,...column],frameOfReferenceUID,targetBuffer:{type:'Float32Array'}});
    image.windowWidth=Math.max(1,image.maxPixelValue-image.minPixelValue);
    image.windowCenter=(image.maxPixelValue+image.minPixelValue)/2;
  }
  image.isPreScaled=true;
  image.preScale={scaled:true,scalingParameters:{rescaleSlope:1,rescaleIntercept:0,modality:'CT'}};
  core.utilities.genericMetadataProvider.add(imageId,{type:'generalSeriesModule',metadata:{modality:'CT'}});
  return {image,dispose(){if(core.cache.getImage(imageId))core.cache.removeImageLoadObject(imageId);}};
}
function replacePreparedPlaneInPlace({core,viewport,image,origin,u,v,previousImage,properties}){
  if(!viewport||!image||viewport.stackInvalidated||!Array.isArray(viewport.imageIds)||
      !viewport.imageKeyToIndexMap||typeof viewport._setCSImage!=='function')return false;
  const spacing=[Math.hypot(...u),Math.hypot(...v)];
  if(spacing.some(n=>n<=0))return false;
  const row=u.map(x=>x/spacing[0]),col=v.map(x=>x/spacing[1]);
  const norm=[row[1]*col[2]-row[2]*col[1],row[2]*col[0]-row[0]*col[2],row[0]*col[1]-row[1]*col[0]];
  const dir3x3=[...row,...col,...norm];
  const bindImageId=id=>{
    viewport.imageIds=[id];
    viewport.imageKeyToIndexMap.clear();
    viewport.imageKeyToIndexMap.set(id,0);
    if(core.utilities?.imageIdToURI)viewport.imageKeyToIndexMap.set(core.utilities.imageIdToURI(id),0);
    viewport.currentImageIdIndex=0;
    viewport.targetImageIdIndex=0;
    viewport._setCSImage(image);
  };
  if(!viewport.useCPURendering){
    const actorEntry=viewport.getActor?.(viewport.id);
    const imageData=actorEntry?.actor?.getMapper?.()?.getInputData?.()||viewport._imageData;
    const scalars=imageData?.getPointData?.()?.getScalars?.();
    if(!actorEntry||!imageData||!scalars||scalars.getDataType?.()!=='Float32Array'||typeof scalars.setData!=='function')return false;
    const dims=imageData.getDimensions();
    if(dims[0]!==image.columns||dims[1]!==image.rows||dims[2]!==1)imageData.setDimensions([image.columns,image.rows,1]);
    const zSpacing=imageData.getSpacing?.()[2]||1e-6;
    imageData.setSpacing([spacing[0],spacing[1],zSpacing]);
    imageData.setDirection(dir3x3);
    imageData.setOrigin(origin);
    scalars.setData(image.voxelManager.getScalarData(),1);
    if(typeof scalars.setRange==='function')scalars.setRange({min:image.minPixelValue,max:image.maxPixelValue},0);
    scalars.modified();
    imageData.modified();
    bindImageId(image.imageId);
    actorEntry.referencedId=image.imageId;
    if(core.Enums?.ViewportStatus?.PRE_RENDER)viewport.viewportStatus=core.Enums.ViewportStatus.PRE_RENDER;
    viewport.getRenderer?.()?.resetCameraClippingRange?.();
    return true;
  }
  if(!viewport._cpuFallbackEnabledElement?.image||typeof viewport._updateToDisplayImageCPU!=='function')return false;
  if(previousImage?.cachedLut&&previousImage.minPixelValue===image.minPixelValue&&previousImage.maxPixelValue===image.maxPixelValue){
    image.cachedLut=previousImage.cachedLut;
  }
  bindImageId(image.imageId);
  if(core.Enums?.ViewportStatus?.PRE_RENDER)viewport.viewportStatus=core.Enums.ViewportStatus.PRE_RENDER;
  viewport._updateToDisplayImageCPU(image);
  if(properties?.voiRange&&Number.isFinite(properties.voiRange.lower)&&Number.isFinite(properties.voiRange.upper)){
    viewport.voiRange={lower:properties.voiRange.lower,upper:properties.voiRange.upper};
    if(viewport._cpuFallbackEnabledElement?.viewport?.voi){
      const exact=properties.VOILUTFunction==='LINEAR_EXACT';
      viewport._cpuFallbackEnabledElement.viewport.voi={
        windowWidth:properties.voiRange.upper-properties.voiRange.lower+(exact?0:1),
        windowCenter:(properties.voiRange.lower+properties.voiRange.upper+(exact?0:1))/2,
      };
    }
  }
  viewport.reapplySourceCamera?.();
  return true;
}
// StackViewport can return null VOI while resetting/replacing an image. Its
// setProperties accepts undefined but dereferences null as a range. Preserve a
// valid user range, otherwise recover the current image's initial window.
function planeDisplayProperties(properties,image){
  const result={...properties},range=result.voiRange;
  if(range&&Number.isFinite(range.lower)&&Number.isFinite(range.upper)&&range.upper>range.lower){
    result.voiRange={lower:range.lower,upper:range.upper};
  }else{
    const width=Number(image.windowWidth),center=Number(image.windowCenter);
    if(Number.isFinite(width)&&width>0&&Number.isFinite(center)){
      result.voiRange={lower:center-width/2,upper:center+width/2};
    }else delete result.voiRange;
  }
  return result;
}
module.exports={cachePreparedPlane,planeDisplayProperties,replacePreparedPlaneInPlace};
