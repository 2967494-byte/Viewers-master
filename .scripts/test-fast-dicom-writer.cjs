const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const parser=require('dicom-parser'),write=require('./native-decode-benchmark/fast-dicom.cjs');
const root=path.resolve(__dirname,'../tmp/decoder-native-benchmark-20261120');
const inputRoot=path.resolve(__dirname,'../tmp/a06-synthetic-16x16/_viewer');
const walk=p=>fs.readdirSync(p,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(path.join(p,e.name)):[path.join(p,e.name)]);
const source=walk(inputRoot).filter(f=>/\.dcm$/i.test(f)).sort();
const run=fs.readdirSync(root).filter(f=>f.startsWith('results-')).find(f=>fs.existsSync(path.join(root,f,'wasm-1-1/749.dcm')));
assert(run,'complete baseline unpack required');
for(const index of [0,149,374,749]){
  const input=fs.readFileSync(source[index]),before=Buffer.from(input),original=parser.parseDicom(input);
  const reference=fs.readFileSync(path.join(root,run,'wasm-1-1',index+'.dcm')),ds=parser.parseDicom(reference),p=ds.elements.x7fe00010;
  const pixels=reference.subarray(p.dataOffset,p.dataOffset+p.length);
  for(const tail of [Buffer.alloc(0),Buffer.from([0xfc,0xff,0xfc,0xff,0x4f,0x42,0,0,4,0,0,0,1,2,3,4])]){
    const bytes=Buffer.concat([input,tail]),dataset=parser.parseDicom(bytes),raw=write(bytes,dataset,pixels,16),after=parser.parseDicom(raw),out=after.elements.x7fe00010;
    assert.equal(after.string('x00020010'),'1.2.840.10008.1.2.1');assert.equal(out.hadUndefinedLength,undefined);
    assert(raw.subarray(out.dataOffset,out.dataOffset+out.length).equals(pixels));
    for(const [tag,element] of Object.entries(dataset.elements)){
      if(['x00020000','x00020010','x7fe00000','x7fe00010'].includes(tag))continue;
      const next=after.elements[tag];assert(next,tag);assert.equal(next.length,element.length,tag);
      assert(raw.subarray(next.dataOffset,next.dataOffset+next.length).equals(bytes.subarray(element.dataOffset,element.dataOffset+element.length)),tag+' preserved verbatim');
    }
    const group=after.elements.x00020000;assert.equal(raw.readUInt32LE(group.dataOffset),input.readUInt32LE(original.elements.x00020000.dataOffset)-2);
    if(tail.length)assert(raw.subarray(-tail.length).equals(tail));
  }
  assert(input.equals(before),'source unchanged');
}
console.log(JSON.stringify({pass:true,checks:'4 frames; exact pixels; every other element value preserved verbatim; meta group length; trailing elements; source unchanged'}));
