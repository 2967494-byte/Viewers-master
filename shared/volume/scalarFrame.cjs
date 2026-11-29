'use strict';
const littleEndian=new Uint8Array(new Uint16Array([1]).buffer)[0]===1;
// Canonical little-endian stored pixels are already the required scalar file.
// Retain a bounded view of this one frame instead of rewriting every sample.
function scalarFrame(bytes,offset,count,{bits,stored,high,signed}){
  const canonical=stored===bits&&high===bits-1;
  const raw=canonical?bytes.subarray(offset,offset+count*bits/8):Buffer.allocUnsafe(count*bits/8);
  let min=Infinity,max=-Infinity;
  if(canonical&&(bits===8||littleEndian&&raw.byteOffset%2===0)){
    const Type=bits===16?(signed?Int16Array:Uint16Array):(signed?Int8Array:Uint8Array);
    const samples=new Type(raw.buffer,raw.byteOffset,count);
    for(let i=0;i<count;i++){const value=samples[i];if(value<min)min=value;if(value>max)max=value;}
  }else if(!canonical&&(bits===8||littleEndian&&(bytes.byteOffset+offset)%2===0&&raw.byteOffset%2===0)){
    const Input=bits===16?Uint16Array:Uint8Array,Output=bits===16?(signed?Int16Array:Uint16Array):(signed?Int8Array:Uint8Array);
    const input=new Input(bytes.buffer,bytes.byteOffset+offset,count),output=new Output(raw.buffer,raw.byteOffset,count);
    const shift=high+1-stored,modulus=2**stored,mask=modulus-1,sign=modulus/2;
    for(let i=0;i<count;i++){
      let value=(input[i]>>>shift)&mask;if(signed&&value>=sign)value-=modulus;
      output[i]=value;if(value<min)min=value;if(value>max)max=value;
    }
  }else{
    const shift=high+1-stored,modulus=2**stored,mask=modulus-1,sign=modulus/2;
    for(let i=0;i<count;i++){
      const word=bits===16?bytes.readUInt16LE(offset+i*2):bytes[offset+i];
      let value=(word>>>shift)&mask;if(signed&&value>=sign)value-=modulus;
      if(!canonical){if(bits===16)signed?raw.writeInt16LE(value,i*2):raw.writeUInt16LE(value,i*2);else signed?raw.writeInt8(value,i):raw.writeUInt8(value,i);}
      if(value<min)min=value;if(value>max)max=value;
    }
  }
  return {raw,min,max};
}
module.exports={scalarFrame};
