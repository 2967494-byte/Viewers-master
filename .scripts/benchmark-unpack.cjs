// Run the existing unpacking pipeline, changing only decoder transport.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {Worker}=require('node:worker_threads');
const repo=path.resolve(__dirname,'..'),root=path.join(repo,'tmp/decoder-native-benchmark-20261120');
const stage=path.join(repo,'tmp/windows-native-cabinet-20261120/app');
const vendor=path.join(stage,'prepared-runtime/prepared-vendor');
const source=process.env.ORBITAL_UNPACK_SOURCE||path.join(repo,'tmp/a06-synthetic-16x16/_viewer');
const walk=p=>fs.readdirSync(p,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(path.join(p,e.name)):[path.join(p,e.name)]);
const files=walk(source).filter(f=>/\.dcm$/i.test(f)).sort();
const output=fs.mkdtempSync(path.join(root,'results-'));
const script=fs.readFileSync(path.join(repo,'.scripts/legacyPreparedWorker.cjs'),'utf8');
function changed(a,b,input){assert(input.includes(a),'benchmark source anchor: '+a);return input.replace(a,b);}
let workerSource=changed('let codec,decoder;',`let codec,decoder;const metrics={readMs:0,decodeMs:0,nativeMs:0,serializeValidateMs:0,writeMs:0,nativePeakRSS:0};const now=()=>Number(process.hrtime.bigint())/1e6;`,script);
workerSource=changed('const bytes=await fs.promises.readFile(input);','let at=now();const bytes=await fs.promises.readFile(input);metrics.readMs+=now()-at;',workerSource);
workerSource=changed("codec=await codecFactory({wasmBinary:await fs.promises.readFile(path.join(vendor,'openjpegwasm_decode.wasm')),print(){},printErr(){}});\n    decoder=new codec.J2KDecoder();",`if(workerData.native){codec={};decoder=await require(workerData.adapter)(workerData.executable,workerData.threads);}else{codec=await codecFactory({wasmBinary:await fs.promises.readFile(path.join(vendor,'openjpegwasm_decode.wasm')),print(){},printErr(){}});decoder=new codec.J2KDecoder();}`,workerSource.replace(/\r\n/g,'\n'));
workerSource=changed('decoder.decode();','at=now();await decoder.decode();metrics.decodeMs+=now()-at;',workerSource);
workerSource=changed('const info=decoder.getFrameInfo();','const info=decoder.getFrameInfo();metrics.nativeMs+=info.nativeMs||0;metrics.nativePeakRSS=Math.max(metrics.nativePeakRSS,info.nativePeakRSS||0);at=now();',workerSource);
workerSource=changed('const dicom=dcmjs.data.DicomMessage.readFile',"let raw;if(workerData.fastWriter){raw=require(workerData.fastWriter)(bytes,dataset,decoded,bits);}else{const dicom=dcmjs.data.DicomMessage.readFile",workerSource);
workerSource=changed('const raw=Buffer.from(writer.write());','raw=Buffer.from(writer.write());}',workerSource);
workerSource=changed('await fs.promises.writeFile(output,raw);','metrics.serializeValidateMs+=now()-at;at=now();await fs.promises.writeFile(output,raw);metrics.writeMs+=now()-at;',workerSource);
workerSource=changed('decoder?.delete();','await decoder?.delete();',workerSource);
workerSource=changed('parentPort.postMessage({ready:true});','parentPort.postMessage({ready:true,metrics,rss:process.memoryUsage().rss});',workerSource);
fs.writeFileSync(path.join(output,'benchmark-worker.cjs'),workerSource);
async function run(variant,round){
  const directory=path.join(output,variant.name+'-'+round);fs.mkdirSync(directory);
  const start=Date.now();let completed=0;
  const metrics=await Promise.all(Array.from({length:variant.workers},(_,worker)=>new Promise((resolve,reject)=>{
    const items=files.map((input,i)=>({input,output:path.join(directory,i+'.dcm')})).filter((_,i)=>i%variant.workers===worker);
    const w=new Worker(path.join(output,'benchmark-worker.cjs'),{workerData:{vendor,files:items,native:variant.native,threads:variant.threads,fastWriter:variant.fast?path.join(__dirname,'native-decode-benchmark/fast-dicom.cjs'):null,adapter:path.join(__dirname,'native-decode-benchmark/native-adapter.cjs'),executable:path.join(root,'build/openjpeg/bin/Release/decode-benchmark.exe')}});
    let ready,stats;w.on('message',m=>{if(m.error)reject(Error(m.error));if(m.ready){ready=true;stats=m;}if(m.completed){completed++;if(completed%150===0)console.log(JSON.stringify({variant:variant.name,round,completed,total:files.length,elapsedMs:Date.now()-start}));}});w.on('error',reject);w.on('exit',code=>code||!ready?reject(Error('Unpack worker failed '+code)):resolve(stats));
  })));
  const wallMs=Date.now()-start;
  // Validate/hash every output after timing, without retaining full series.
  const parser=require(path.join(vendor,'dicomParser.min.js')),hash=crypto.createHash('sha256');for(let i=0;i<files.length;i++){
    const bytes=fs.readFileSync(path.join(directory,i+'.dcm')),ds=parser.parseDicom(bytes),pixel=ds.elements.x7fe00010;hash.update(bytes.subarray(pixel.dataOffset,pixel.dataOffset+pixel.length));
    if(variant.fast){const source=fs.readFileSync(files[i]),before=parser.parseDicom(source);for(const [tag,element] of Object.entries(before.elements)){
      if(['x00020000','x00020010','x7fe00000','x7fe00010'].includes(tag))continue;
      const next=ds.elements[tag];assert(next&&next.length===element.length,'preserved element '+tag);
      assert(bytes.subarray(next.dataOffset,next.dataOffset+next.length).equals(source.subarray(element.dataOffset,element.dataOffset+element.length)),'preserved value '+tag);
    }}
  }
  return {variant:variant.name,round,frames:files.length,wallMs,framesPerSecond:files.length*1000/wallMs,hash:hash.digest('hex'),workers:metrics.map(m=>({metrics:m.metrics,rss:m.rss}))};
}
async function main(){
  const variants=process.env.ORBITAL_FAST_WRITER==='1'?[{name:'fast-wasm-1',workers:1,native:false,threads:1,fast:true},{name:'fast-native-1',workers:1,native:true,threads:1,fast:true},{name:'fast-native-2workers',workers:2,native:true,threads:1,fast:true}]:[{name:'wasm-1',workers:1,native:false,threads:1},{name:'native-1',workers:1,native:true,threads:1},{name:'native-2threads',workers:1,native:true,threads:2},{name:'native-2workers',workers:2,native:true,threads:1}];
  const results=[];
  // Warm input filesystem cache equally; never retain all decoded pixels.
  for(const file of files)await fs.promises.readFile(file);
  for(let round=1;round<=2;round++)for(const variant of (round===1?variants:[...variants].reverse())){const result=await run(variant,round);results.push(result);fs.writeFileSync(path.join(output,'results.json'),JSON.stringify({node:process.versions.node,electron:process.versions.electron,cpu:require('node:os').cpus()[0].model,fastWriter:process.env.ORBITAL_FAST_WRITER==='1',scope:'unpack/DICOM serialize/validate/write pipeline; fastWriter changes binary serialization only; warm source OS cache; output flush to physical storage not forced; validation/hashes excluded from timing',results},null,2));console.log(JSON.stringify(result));}
  assert(results.every(r=>r.hash===results[0].hash),'decoded pixel buffers must be byte-identical');
  console.log(JSON.stringify({pass:true,output}));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
