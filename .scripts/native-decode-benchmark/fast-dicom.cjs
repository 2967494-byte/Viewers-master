'use strict';
// Experimental single-frame JPEG2000 -> explicit little-endian DICOM writer.
// Preserve dataset bytes; replace only transfer syntax and Pixel Data encoding.
module.exports=function writeDecoded(bytes,dataset,decoded,bits){
  const ts=dataset.elements.x00020010,pixel=dataset.elements.x7fe00010,group=dataset.elements.x00020000;
  if(!ts||ts.vr!=='UI'||!pixel?.encapsulatedPixelData||!pixel.hadUndefinedLength||!group||group.length!==4)throw Error('Unsupported binary DICOM layout');
  const syntax=dataset.string('x00020010');
  if(!['1.2.840.10008.1.2.4.90','1.2.840.10008.1.2.4.91'].includes(syntax))throw Error('Unsupported transfer syntax');
  const pixelStart=pixel.dataOffset-12,pixelEnd=pixel.dataOffset+pixel.length,tsStart=ts.dataOffset-8,tsEnd=ts.dataOffset+ts.length;
  if(tsStart<132||tsEnd>pixelStart||pixelEnd>bytes.length||bytes.readUInt16LE(pixelStart)!==0x7fe0||bytes.readUInt16LE(pixelStart+2)!==0x0010||bytes.readUInt32LE(pixelStart+8)!==0xffffffff||bytes.readUInt32LE(pixelEnd-8)!==0xe0ddfffe||bytes.readUInt32LE(pixelEnd-4)!==0)throw Error('Invalid encapsulated pixel boundaries');
  const text=Buffer.from('1.2.840.10008.1.2.1','ascii'),syntaxBytes=Buffer.alloc(text.length+(text.length%2));text.copy(syntaxBytes);
  const tsDelta=syntaxBytes.length-ts.length,rawLength=decoded.byteLength+(decoded.byteLength%2);
  const raw=Buffer.alloc(bytes.length+tsDelta+rawLength-pixel.length);
  let at=0;
  const copy=(start,end)=>{bytes.copy(raw,at,start,end);at+=end-start;};
  copy(0,tsStart);copy(tsStart,ts.dataOffset);raw.writeUInt16LE(syntaxBytes.length,at-2);syntaxBytes.copy(raw,at);at+=syntaxBytes.length;
  copy(tsEnd,pixelStart);copy(pixelStart,pixel.dataOffset);raw.write(bits===16?'OW':'OB',at-8,2,'ascii');raw.writeUInt32LE(rawLength,at-4);
  Buffer.from(decoded.buffer,decoded.byteOffset,decoded.byteLength).copy(raw,at);at+=rawLength;copy(pixelEnd,bytes.length);
  const offset=group.dataOffset+(group.dataOffset>=tsEnd?tsDelta:0);
  raw.writeUInt32LE(bytes.readUInt32LE(group.dataOffset)+tsDelta,offset);
  const pixelGroup=dataset.elements.x7fe00000;
  if(pixelGroup){if(pixelGroup.length!==4||pixelGroup.dataOffset>=pixelStart)throw Error('Unsupported Pixel Data group length');const n=bytes.readUInt32LE(pixelGroup.dataOffset)+rawLength-pixel.length;if(n<0||n>0xffffffff)throw Error('Invalid pixel group length');raw.writeUInt32LE(n,pixelGroup.dataOffset+tsDelta);}
  return raw;
};
