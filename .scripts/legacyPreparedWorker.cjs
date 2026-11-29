// Node worker: one full-resolution frame at a time; never assembles a volume.
const {parentPort,workerData}=require('node:worker_threads');
const fs=require('node:fs'),path=require('node:path');
const vendor=workerData.vendor || path.join(__dirname,'prepared-vendor');
const parser=require(path.join(vendor,'dicomParser.min.js'));
const dcmjs=require(path.join(vendor,'dcmjs.js'));
const codecFactory=require(path.join(vendor,'openjpegwasm_decode.js'));
let codec,decoder;
async function unpack(input,output) {
  const bytes=await fs.promises.readFile(input);
  const dataset=parser.parseDicom(bytes);
  const syntax=dataset.string('x00020010');
  if(['1.2.840.10008.1.2','1.2.840.10008.1.2.1'].includes(syntax)) {
    await fs.promises.copyFile(input,output); return;
  }
  if(!['1.2.840.10008.1.2.4.90','1.2.840.10008.1.2.4.91'].includes(syntax)) throw Error('Неподдерживаемый формат подготовки: '+syntax);
  if(Number(dataset.string('x00280008')||1)!==1 || dataset.uint16('x00280002')!==1 || ![8,16].includes(dataset.uint16('x00280100'))) throw Error('Подготовка поддерживает однослойные монохромные DICOM 8/16 бит');
  if(!codec) {
    codec=await codecFactory({wasmBinary:await fs.promises.readFile(path.join(vendor,'openjpegwasm_decode.wasm')),print(){},printErr(){}});
    decoder=new codec.J2KDecoder();
  }
  const pixel=dataset.elements.x7fe00010;
  const encoded=parser.readEncapsulatedImageFrame(dataset,pixel,0);
  decoder.getEncodedBuffer(encoded.length).set(encoded);
  decoder.decode();
  const info=decoder.getFrameInfo();
  const decoded=decoder.getDecodedBuffer();
  const rows=dataset.uint16('x00280010'),columns=dataset.uint16('x00280011'),bits=dataset.uint16('x00280100');
  if(info.width!==columns || info.height!==rows || info.componentCount!==1 || decoded.length!==rows*columns*bits/8 || Boolean(info.isSigned)!==Boolean(dataset.uint16('x00280103'))) throw Error('Декодированные данные не соответствуют исходным параметрам');
  const dicom=dcmjs.data.DicomMessage.readFile(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength));
  // Preserve stored values, rescale, geometry, UIDs and all other dataset tags.
  dicom.meta['00020010']={vr:'UI',Value:['1.2.840.10008.1.2.1']};
  dicom.dict['7FE00010']={vr:bits===16?'OW':'OB',Value:[decoded.buffer.slice(decoded.byteOffset,decoded.byteOffset+decoded.byteLength)]};
  const writer=new dcmjs.data.DicomDict(dicom.meta);
  writer.dict=dicom.dict;
  const raw=Buffer.from(writer.write());
  // Validate output encoding and bytes before publishing this frame.
  const check=parser.parseDicom(raw), element=check.elements.x7fe00010;
  if(check.string('x00020010')!=='1.2.840.10008.1.2.1' || element.length!==decoded.length+(decoded.length%2) || !raw.subarray(element.dataOffset,element.dataOffset+decoded.length).equals(Buffer.from(decoded))) throw Error('Проверка распакованного DICOM не пройдена');
  await fs.promises.writeFile(output,raw);
}
(async()=>{
  for(let i=0;i<workerData.files.length;i++) {
    const item=workerData.files[i];
    await fs.promises.mkdir(path.dirname(item.output),{recursive:true});
    const temp=item.output+'.partial';
    await unpack(item.input,temp);
    await fs.promises.rename(temp,item.output);
    parentPort.postMessage({completed:i+1,total:workerData.files.length});
  }
  decoder?.delete();
  parentPort.postMessage({ready:true});
})().catch(error=>{parentPort.postMessage({error:error.message});process.exitCode=1;});
