'use strict';
// Bounded, full-resolution unpacking shared by both Windows cabinets.
const {parentPort,workerData}=require('node:worker_threads');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const vendor=workerData.vendor||path.join(__dirname,'prepared-vendor');
const parser=require(path.join(vendor,'dicomParser.min.js'));
const writeDecoded=require('./fast-dicom.cjs');
const createNative=require('./native-adapter.cjs');
const executable=workerData.executable||path.join(__dirname,'jpeg2000-decode.exe');
const native=workerData.forceWasm!==true&&fs.existsSync(executable);
const concurrency=Math.max(1,Math.min(2,workerData.concurrency||((os.cpus().length>=2&&os.freemem()>512*1024*1024)?2:1)));
let next=0,completed=0,failed=false,fallbacks=0,dcmjs;
const started=Date.now();
async function slot(){
  let codec,decoder;
  try{
    for(;;){
      if(failed)return;const index=next++;if(index>=workerData.files.length)return;
      const item=workerData.files[index],temp=item.output+'.partial';
      await fs.promises.mkdir(path.dirname(item.output),{recursive:true});
      const bytes=await fs.promises.readFile(item.input),dataset=parser.parseDicom(bytes),syntax=dataset.string('x00020010');
      if(['1.2.840.10008.1.2','1.2.840.10008.1.2.1'].includes(syntax))await fs.promises.copyFile(item.input,temp);
      else{
        if(!['1.2.840.10008.1.2.4.90','1.2.840.10008.1.2.4.91'].includes(syntax))throw Error('Неподдерживаемый формат подготовки: '+syntax);
        const bits=dataset.uint16('x00280100'),rows=dataset.uint16('x00280010'),columns=dataset.uint16('x00280011'),signed=!!dataset.uint16('x00280103');
        if(Number(dataset.string('x00280008')||1)!==1||dataset.uint16('x00280002')!==1||![8,16].includes(bits))throw Error('Подготовка поддерживает однослойные монохромные DICOM 8/16 бит');
        if(!decoder){
          if(native){decoder=await createNative(executable,1);if(workerData.diagnostics)parentPort.postMessage({nativePid:decoder.pid});}
          else{const factory=require(path.join(vendor,'openjpegwasm_decode.js'));codec=await factory({wasmBinary:await fs.promises.readFile(path.join(vendor,'openjpegwasm_decode.wasm')),print(){},printErr(){}});decoder=new codec.J2KDecoder();}
        }
        const encoded=parser.readEncapsulatedImageFrame(dataset,dataset.elements.x7fe00010,0);
        decoder.getEncodedBuffer(encoded.length).set(encoded);await decoder.decode();
        const info=decoder.getFrameInfo();let decoded=decoder.getDecodedBuffer();
        if(native&&bits===16&&decoded.length===rows*columns&&info.bitsPerSample<=8){const expanded=Buffer.allocUnsafe(rows*columns*2);for(let i=0;i<decoded.length;i++)signed?expanded.writeInt16LE(decoded.readInt8(i),i*2):expanded.writeUInt16LE(decoded[i],i*2);decoded=expanded;}
        if(info.width!==columns||info.height!==rows||info.componentCount!==1||decoded.length!==rows*columns*bits/8||!!info.isSigned!==signed)throw Error('Декодированные данные не соответствуют исходным параметрам');
        let raw;
        try{raw=writeDecoded(bytes,dataset,decoded,bits);}
        catch{
          // Keep compatibility with layouts outside the conservative fast writer.
          fallbacks++;dcmjs=dcmjs||require(path.join(vendor,'dcmjs.js'));
          const dicom=dcmjs.data.DicomMessage.readFile(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength));
          dicom.meta['00020010']={vr:'UI',Value:['1.2.840.10008.1.2.1']};
          dicom.dict['7FE00010']={vr:bits===16?'OW':'OB',Value:[decoded.buffer.slice(decoded.byteOffset,decoded.byteOffset+decoded.byteLength)]};
          const writer=new dcmjs.data.DicomDict(dicom.meta);writer.dict=dicom.dict;raw=Buffer.from(writer.write());
        }
        const check=parser.parseDicom(raw),pixel=check.elements.x7fe00010;
        if(check.string('x00020010')!=='1.2.840.10008.1.2.1'||pixel.length!==decoded.length+(decoded.length%2)||!raw.subarray(pixel.dataOffset,pixel.dataOffset+decoded.length).equals(Buffer.from(decoded.buffer,decoded.byteOffset,decoded.byteLength)))throw Error('Проверка распакованного DICOM не пройдена');
        await fs.promises.writeFile(temp,raw);
      }
      await fs.promises.rename(temp,item.output);
      parentPort.postMessage({completed:++completed,total:workerData.files.length});
    }
  }catch(error){failed=true;throw error;}
  finally{await decoder?.delete();}
}
(async()=>{
  const result=await Promise.allSettled(Array.from({length:concurrency},slot));
  const error=result.find(r=>r.status==='rejected');if(error)throw error.reason;
  parentPort.postMessage({ready:true,metrics:{durationMs:Date.now()-started,decoder:native?'native-openjpeg':'wasm-openjpeg',concurrency,fallbacks}});
})().catch(error=>{parentPort.postMessage({error:error.message});process.exitCode=1;});
