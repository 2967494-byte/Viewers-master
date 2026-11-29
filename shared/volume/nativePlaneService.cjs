'use strict';
const {spawn}=require('node:child_process');
const path=require('node:path');
const {validateManifest,renderEncoding}=require('./manifest.cjs');

/** Small, bounded prototype transport to an ABI-independent native worker.
 * Patient coordinates and the scalar cache contract are shared with GPU mode.
 * Caller closes service to cancel an in-flight calculation and release mapping.
 */
async function openPlaneService({executable,directory,manifest}) {
  validateManifest(manifest);
  const child=spawn(executable,[path.join(directory,manifest.dataFile),...manifest.dimensions.map(String),manifest.scalarType],{windowsHide:true,stdio:['pipe','pipe','pipe']});
  let pending,disposed=false,busy=false,errors='',readyBuffer=Buffer.alloc(0);
  const reject=error=>{if(pending){const p=pending;pending=null;clearTimeout(p.timer);p.reject(error);}};
  child.stderr.on('data',chunk=>{errors=(errors+chunk.toString()).slice(-2048);});
  child.on('error',error=>reject(error));
  child.on('exit',code=>{disposed=true;reject(Error(`Plane worker exited (${code}): ${errors}`));});
  child.stdin.on('error',error=>reject(error));
  child.stdout.on('data',chunk=>{
    if(!pending)return;
    pending.parts.push(chunk);pending.received+=chunk.length;
    if(pending.received>pending.bytes){reject(Error('Invalid native response size'));child.kill();return;}
    if(pending.received===pending.bytes){const p=pending;pending=null;clearTimeout(p.timer);p.resolve(Buffer.concat(p.parts,p.received));}
  });
  const response=bytes=>new Promise((resolve,rejectPromise)=>{pending={bytes,received:0,parts:[],resolve,reject:rejectPromise,
    timer:setTimeout(()=>{reject(Error('Plane worker timed out'));child.kill();},30000)};});
  const ready=response(4),scales=Buffer.alloc(manifest.frames.length*16);
  manifest.frames.forEach((f,z)=>{scales.writeDoubleLE(f.slope,z*8);scales.writeDoubleLE(f.intercept,(manifest.frames.length+z)*8);});
  child.stdin.write(scales);
  readyBuffer=await ready;
  if(readyBuffer.readUInt32LE()!==0x3156504f){child.kill();throw Error('Invalid native worker handshake');}
  const toIJK=(value,point)=>[0,1,2].map(axis=>{
    const delta=point?value.map((v,k)=>v-manifest.origin[k]):value;
    return delta.reduce((sum,v,k)=>sum+v*manifest.direction[axis*3+k],0)/manifest.spacing[axis];
  });
  return {
    pid:child.pid,
    async stats(){
      if(disposed||busy)throw Error('Plane service unavailable');busy=true;
      try{const data=response(24),command=Buffer.alloc(4);command.writeUInt32LE(2);child.stdin.write(command);const b=await data;
        return {workingSetMiB:Number(b.readBigUInt64LE(0))/1048576,peakWorkingSetMiB:Number(b.readBigUInt64LE(8))/1048576,pageFaults:Number(b.readBigUInt64LE(16))};
      }finally{busy=false;}
    },
    async plane({width,height,origin,u,v,normalStep=[0,0,0],slab=1,projection='mean',interpolation='linear',background=renderEncoding(manifest).range[0]}) {
      if(disposed)throw Error('Plane service closed');if(busy)throw Error('Plane service already busy');
      if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width>4096||height>4096||!Number.isInteger(slab)||slab<1||slab>512||width*height*slab>64000000)throw Error('Invalid plane size');
      if(!['mean','max','min'].includes(projection)||!['linear','nearest'].includes(interpolation)||!Number.isFinite(background))throw Error('Invalid plane operation');
      for(const a of [origin,u,v,normalStep])if(!Array.isArray(a)||a.length!==3||!a.every(Number.isFinite))throw Error('Invalid plane geometry');
      const bytes=width*height*4,command=Buffer.alloc(128);let at=0;
      for(const value of [1,width,height,slab,['mean','max','min'].indexOf(projection),interpolation==='linear'?1:0]){command.writeUInt32LE(value,at);at+=4;}
      for(const a of [toIJK(origin,true),toIJK(u,false),toIJK(v,false),toIJK(normalStep,false)])for(const value of a){command.writeDoubleLE(value,at);at+=8;}
      command.writeDoubleLE(background,at);
      busy=true;
      try{
        const received=response(bytes+4);child.stdin.write(command);const result=await received;
        if(result.readUInt32LE()!==bytes)throw Error('Invalid plane payload');
        const pixels=new Float32Array(width*height);for(let i=0;i<pixels.length;i++)pixels[i]=result.readFloatLE(4+i*4);
        return {width,height,pixels};
      }finally{busy=false;}
    },
    async curvedRaster({height,columns,slab=1,projection='mean',interpolation='linear'}) {
      if(disposed)throw Error('Plane service closed');if(busy)throw Error('Plane service already busy');
      const width=columns?.length;
      if(!Array.isArray(columns)||width<1||width>4096||!Number.isInteger(height)||height<1||height>4096||
          !Number.isInteger(slab)||slab<1||slab>512||width*height*slab>64000000)throw Error('Invalid CPR size');
      if(!['mean','max','min'].includes(projection)||!['linear','nearest'].includes(interpolation))throw Error('Invalid CPR operation');
      const command=Buffer.alloc(24+width*72);let at=0;
      for(const value of [3,width,height,slab,['mean','max','min'].indexOf(projection),interpolation==='linear'?1:0]){command.writeUInt32LE(value,at);at+=4;}
      for(const column of columns){
        for(const [key,point] of [['origin',true],['v',false],['normalStep',false]]){
          const vector=column?.[key];
          if(!Array.isArray(vector)||vector.length!==3||!vector.every(Number.isFinite))throw Error('Invalid CPR geometry');
          for(const value of toIJK(vector,point)){if(!Number.isFinite(value))throw Error('Invalid CPR transform');command.writeDoubleLE(value,at);at+=8;}
        }
      }
      busy=true;
      try{
        const bytes=width*height*4,received=response(bytes+4);child.stdin.write(command);const result=await received;
        if(result.readUInt32LE()!==bytes)throw Error('Invalid CPR payload');
        const pixels=new Float32Array(width*height);for(let i=0;i<pixels.length;i++)pixels[i]=result.readFloatLE(4+i*4);
        return {width,height,pixels};
      }finally{busy=false;}
    },
    async close(){
      if(disposed)return;disposed=true;
      const done=new Promise(resolve=>child.once('exit',resolve));child.kill();await done;
    }
  };
}
module.exports={openPlaneService};
