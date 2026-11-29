// Isolated codec benchmark. Never uploads input files or logs clinical metadata.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const parser=require('dicom-parser');
const dir=path.resolve(__dirname,'../tmp/decoder-comparison-20261119');
const resultDir=process.versions.electron?path.join(dir,'electron22'):dir;
fs.mkdirSync(resultDir,{recursive:true});
const variant=process.argv[2],dataset=process.argv[3],round=Number(process.argv[4]||1);
const sources={synthetic:path.resolve(__dirname,'../tmp/a06-synthetic-16x16/_viewer'),clinical:path.resolve(__dirname,'../tmp/compression-quality-20261104/jpeg2000_20x/Data')};
const walk=dir=>fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(path.join(dir,e.name)):[path.join(dir,e.name)]);
const all=walk(sources[dataset]).filter(f=>f.endsWith('.dcm')).sort();
const selected=Array.from({length:40},(_,i)=>all[Math.round(i*(all.length-1)/39)]);
const frames=selected.map(file=>{
  const data=parser.parseDicom(fs.readFileSync(file));
  const syntax=data.string('x00020010');
  if(!['1.2.840.10008.1.2.4.90','1.2.840.10008.1.2.4.91'].includes(syntax))throw Error('Not a Part 1 JPEG2000 source');
  return {encoded:Buffer.from(parser.readEncapsulatedImageFrame(data,data.elements.x7fe00010,0)),width:data.uint16('x00280011'),height:data.uint16('x00280010'),signed:data.uint16('x00280103')===1,bits:data.uint16('x00280100')};
});
function factory(file){
  const fileUrl=require('node:url').pathToFileURL(file).href;
  let source=fs.readFileSync(file,'utf8').replace(/import\.meta\.url/g,JSON.stringify(fileUrl)).replace(/;var isPthread=[\s\S]*$/,'').replace(/export\s+default\s+Module\s*;?\s*$/,'');
  return new Function('require','__filename','__dirname',source+'\nreturn Module;')(require,file,path.dirname(file));
}
async function main(){
  const initStart=performance.now();let mod,decode,dispose=()=>{};
  if(variant==='openjpeg'){
    const create=require('@cornerstonejs/codec-openjpeg/decodewasmjs');
    mod=await create({wasmBinary:fs.readFileSync(require.resolve('@cornerstonejs/codec-openjpeg/decodewasm')),print(){},printErr(){}});
    const decoder=new mod.J2KDecoder();dispose=()=>decoder.delete();
    decode=frame=>{
      decoder.getEncodedBuffer(frame.encoded.length).set(frame.encoded);decoder.decode();
      const info=decoder.getFrameInfo(),raw=decoder.getDecodedBuffer();
      if(info.width!==frame.width||info.height!==frame.height)throw Error('Invalid dimensions');
      const view=info.isSigned?new Int16Array(raw.buffer,raw.byteOffset,raw.length/2):new Uint16Array(raw.buffer,raw.byteOffset,raw.length/2);
      const result=new (frame.signed?Int16Array:Uint16Array)(view.length);result.set(view);return result;
    };
  }else{
    const streaming=variant==='stream-simd';
    const base=variant==='simd'||streaming?'libopen_htj2k_simd':'libopen_htj2k';
    mod=await factory(path.join(dir,base+'.js'))({wasmBinary:fs.readFileSync(path.join(dir,base+'.wasm')),print(){},printErr(){}});
    decode=frame=>{
      const input=mod._malloc(frame.encoded.length);mod.HEAPU8.set(frame.encoded,input);
      const decoder=mod._create_decoder(input,frame.encoded.length,0);mod._free(input);
      if(!decoder)throw Error('Decoder initialization failed');
      let output=0,pointers=0;
      try {
        mod._parse_j2c_data(decoder);
        if(mod._get_width(decoder,0)!==frame.width||mod._get_height(decoder,0)!==frame.height||mod._get_num_components(decoder)!==1)throw Error('Invalid dimensions');
        const length=frame.width*frame.height;
        if(streaming) {
          output=mod._malloc(length*2);
          const depth=mod._get_depth(decoder,0),signed=mod._get_signed(decoder,0);
          mod._invoke_decoder_stream(decoder,output,(1<<depth)-1,2,1);
          const raw=new Uint8Array(mod.HEAPU8.buffer,output,length*2);
          const result=new (frame.signed?Int16Array:Uint16Array)(length),offset=signed?(1<<(depth-1)):0;
          for(let i=0;i<length;i++)result[i]=((raw[i*2]<<8)|raw[i*2+1])-offset;
          return result;
        }
        output=mod._malloc(length*4);pointers=mod._malloc(4);
        new Uint32Array(mod.HEAPU8.buffer,pointers,1)[0]=output;
        // Planar path preserves signed samples: no PGM clamping or display offset.
        mod._invoke_decoder_planar(decoder,pointers);
        const raw=new Int32Array(mod.HEAPU8.buffer,output,length);
        const result=new (frame.signed?Int16Array:Uint16Array)(length);
        for(let i=0;i<length;i++)result[i]=raw[i];return result;
      } finally {if(output)mod._free(output);if(pointers)mod._free(pointers);mod._release_j2c_data(decoder);}
    };
  }
  const initializationMs=performance.now()-initStart;
  for(let i=0;i<4;i++)decode(frames[i]);
  global.gc?.();
  const baseline=process.memoryUsage(),cpu=process.cpuUsage();
  const sum=crypto.createHash('sha256');let elapsedMs=0,maxHeap=mod.HEAPU8?.buffer.byteLength||0,peakRSS=baseline.rss;
  const start=performance.now();
  let frameIndex=0;
  for(const frame of frames){
    const before=performance.now();const pixels=decode(frame);elapsedMs+=performance.now()-before;
    sum.update(new Uint8Array(pixels.buffer,pixels.byteOffset,pixels.byteLength));
    if(round===1 && frameIndex<3)fs.writeFileSync(path.join(resultDir,`${dataset}-${variant}-pixels-${frameIndex}.bin`),new Uint8Array(pixels.buffer,pixels.byteOffset,pixels.byteLength));
    frameIndex++;
    maxHeap=Math.max(maxHeap,mod.HEAPU8?.buffer.byteLength||0);peakRSS=Math.max(peakRSS,process.memoryUsage().rss);
  }
  const cpuUse=process.cpuUsage(cpu),wallMs=performance.now()-start;
  const result={variant,dataset,round,node:process.versions.node,electron:process.versions.electron,cpu:require('node:os').cpus()[0].model,frames:frames.length,dimensions:[frames[0].width,frames[0].height],signed:frames[0].signed,initializationMs,decodeMs:elapsedMs,wallWithHashMs:wallMs,cpuMs:(cpuUse.user+cpuUse.system)/1000,baselineRSS:baseline.rss,peakSampledRSS:peakRSS,processPeakRSS:process.resourceUsage().maxRSS*1024,wasmHeapBytes:maxHeap,hash:sum.digest('hex')};
  dispose();fs.writeFileSync(path.join(resultDir,`${dataset}-${variant}-${round}.json`),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
