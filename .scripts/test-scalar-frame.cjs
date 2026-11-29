const assert=require('node:assert/strict'),{performance}=require('node:perf_hooks');
const {scalarFrame}=require('../shared/volume/scalarFrame.cjs');
function reference(bytes,offset,count,h){
  const raw=Buffer.allocUnsafe(count*h.bits/8);let min=Infinity,max=-Infinity;
  for(let i=0;i<count;i++){
    const word=h.bits===16?bytes.readUInt16LE(offset+i*2):bytes[offset+i];
    let value=(word>>>(h.high+1-h.stored))&(2**h.stored-1);if(h.signed&&value>=2**(h.stored-1))value-=2**h.stored;
    if(h.bits===16)h.signed?raw.writeInt16LE(value,i*2):raw.writeUInt16LE(value,i*2);else h.signed?raw.writeInt8(value,i):raw.writeUInt8(value,i);
    min=Math.min(min,value);max=Math.max(max,value);
  }return {raw,min,max};
}
for(const bits of [8,16])for(const signed of [0,1])for(const stored of [bits,bits-4])for(const high of [stored-1,bits-1])for(const offset of [0,1,2,3]){
  const bytes=Buffer.alloc(500*bits/8+offset);for(let i=0;i<bytes.length;i++)bytes[i]=(i*37+i*i)%256;
  const h={bits,signed,stored,high},before=Buffer.from(bytes),expected=reference(bytes,offset,500,h),actual=scalarFrame(bytes,offset,500,h);
  assert(actual.raw.equals(expected.raw));assert.equal(actual.min,expected.min);assert.equal(actual.max,expected.max);assert(bytes.equals(before));
}
const pixels=800*800,bytes=Buffer.alloc(pixels*2);for(let i=0;i<pixels;i++)bytes.writeInt16LE((i*37)%65536-32768,i*2);
const h={bits:16,stored:16,high:15,signed:1};let oldMs=0,newMs=0;
for(let i=0;i<8;i++){
  let start=performance.now();const a=reference(bytes,0,pixels,h);oldMs+=performance.now()-start;
  start=performance.now();const b=scalarFrame(bytes,0,pixels,h);newMs+=performance.now()-start;assert(a.raw.equals(b.raw));
}
console.log(JSON.stringify({pass:true,checks:'8/16-bit, signed/unsigned, canonical/shifted bits, aligned/unaligned, identical pixels/ranges and unchanged source',benchmark:{frames:8,frame:'800x800 Int16',referenceMs:oldMs,optimizedMs:newMs,speedup:oldMs/newMs,scope:'frame normalization only; not JPEG2000 decoding or end-to-end opening'}}));
