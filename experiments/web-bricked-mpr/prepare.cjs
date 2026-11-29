// Offline web-data preparation. Input scalar cache and DICOM remain read-only.
const fs=require('node:fs'),path=require('node:path'),zlib=require('node:zlib'),{promisify}=require('node:util');
const gzip=promisify(zlib.gzip),{openScalarVolume}=require('../../shared/volume/nodeCache.cjs');
async function prepare(source,destination){
 const pointer=JSON.parse(fs.readFileSync(path.join(source,'current.json'),'utf8'));
 const volume=await openScalarVolume(source,pointer.sourceIdentity),m=volume.manifest,b=32;
 if(!['uint16','int16','uint8','int8'].includes(m.scalarType))throw Error('Prototype supports integer 8/16-bit scalar input only');
 await fs.promises.mkdir(destination,{recursive:true});
 const complete=path.join(destination,'manifest.json');
 if(fs.existsSync(complete)){
  const existing=JSON.parse(fs.readFileSync(complete,'utf8'));
  if(existing.sourceIdentity===m.sourceIdentity&&existing.sourceSha256===m.sha256){await volume.close();return existing;}
  await volume.close();throw Error('Choose a different output directory for a different study');
 }
 const [w,h,d]=m.dimensions,grid=m.dimensions.map(v=>Math.ceil(v/b)),bytes=/16/.test(m.scalarType)?2:1;
 const pack=await fs.promises.open(path.join(destination,'bricks.pack.partial'),'w'),entries=new Array(grid.reduce((a,v)=>a*v,1));
 let offset=0;const started=Date.now();
 try{
  for(let bz=0;bz<grid[2];bz++){
   const count=Math.min(b,d-bz*b),slab=Buffer.alloc(w*h*count*bytes);
   await volume.readInto(slab,bz*b*w*h*bytes);
   for(let by=0;by<grid[1];by++)for(let bx=0;bx<grid[0];bx++){
    const raw=Buffer.alloc(b*b*b*2);
    for(let z=0;z<count;z++)for(let y=0;y<Math.min(b,h-by*b);y++){
     const length=Math.min(b,w-bx*b),input=((z*h+by*b+y)*w+bx*b)*bytes,output=(z*b*b+y*b)*2;
     if(bytes===2)slab.copy(raw,output,input,input+length*2);
     else for(let x=0;x<length;x++)raw.writeInt16LE(m.scalarType==='int8'?slab.readInt8(input+x):slab[input+x],output+x*2);
    }
    const packed=await gzip(raw,{level:1});let done=0;
    while(done<packed.length){const r=await pack.write(packed,done,packed.length-done,offset+done);if(!r.bytesWritten)throw Error('Short brick write');done+=r.bytesWritten;}
    const id=bx+grid[0]*(by+grid[1]*bz);entries[id]={offset,length:packed.length};offset+=packed.length;
   }
   process.stdout.write(JSON.stringify({slab:bz+1,total:grid[2],elapsedMs:Date.now()-started})+'\n');
  }
  await pack.close();await fs.promises.rename(path.join(destination,'bricks.pack.partial'),path.join(destination,'bricks.pack'));
  const manifest={schema:'orbital.web-bricks',version:1,sourceIdentity:m.sourceIdentity,sourceSha256:m.sha256,
   dimensions:m.dimensions,spacing:m.spacing,origin:m.origin,direction:m.direction,brickSize:b,grid,
   unsigned:m.scalarType==='uint16',encoding:'gzip-int16-le',rawVolumeBytes:m.byteLength,
   frames:m.frames.map(f=>({slope:f.slope,intercept:f.intercept})),entries,packedBytes:offset,prepareMs:Date.now()-started};
  await fs.promises.writeFile(complete+'.partial',JSON.stringify(manifest));await fs.promises.rename(complete+'.partial',complete);
  return manifest;
 }finally{await volume.close();await pack.close().catch(()=>{});}
}
module.exports={prepare};
if(require.main===module)prepare(path.resolve(process.argv[2]),path.resolve(process.argv[3])).then(m=>console.log(JSON.stringify({ready:true,dimensions:m.dimensions,packedBytes:m.packedBytes,prepareMs:m.prepareMs}))).catch(e=>{console.error(e);process.exitCode=1;});
