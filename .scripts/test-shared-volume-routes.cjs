const http=require('node:http'),assert=require('node:assert/strict');
const {createPreparedVolumeRoutes}=require('../shared/volume/localServer.cjs');
async function main(){
  let origin,reads=0,planes=0,curved=0,closed=0;
  const route=createPreparedVolumeRoutes({getOrigin:()=>origin,getVolume:async seriesUID=>seriesUID==='1.2.3'?{
    manifest:{seriesInstanceUID:'1.2.3',sourceIdentity:'a'.repeat(64),byteLength:12},
    readInto:async(buffer,offset)=>{reads++;for(let i=0;i<buffer.length;i++)buffer[i]=offset+i;}
  }:null,getPlaneService:async()=>({plane:async input=>{planes++;assert.equal(input.width,2);return {pixels:new Float32Array([1.25,-2.5])};},
    curvedRaster:async input=>{curved++;assert.equal(input.columns.length,1);return {pixels:new Float32Array([NaN,-123.5])};}}),closePlaneService:async()=>{closed++;}});
  const server=http.createServer((req,res)=>{void route(req,res).then(handled=>{if(!handled)res.writeHead(404).end();});});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));origin=`http://127.0.0.1:${server.address().port}`;
  const base=origin+'/3dviewer/desktop-volume/v1';
  try{
    assert.equal((await fetch(base+'/manifest?seriesUID=1.2.3',{headers:{Origin:'https://other.example'}})).status,403);
    const spoofedHost=await new Promise((resolve,reject)=>{http.get(base+'/manifest?seriesUID=1.2.3',{headers:{Host:'untrusted.example'}},response=>{response.resume();resolve(response.statusCode);}).on('error',reject);});
    assert.equal(spoofedHost,403);
    assert.equal((await fetch(base+'/manifest?seriesUID=../../x')).status,400);
    assert.equal((await fetch(base+'/manifest?seriesUID=1.2.4')).status,404);
    assert.equal((await fetch(base+'/manifest?seriesUID=1.2.3',{method:'POST'})).status,405);
    assert.equal((await fetch(base+'/range?seriesUID=1.2.3&identity=wrong&offset=0&length=2')).status,409);
    const range=base+'/range?seriesUID=1.2.3&identity='+'a'.repeat(64);
    for(const query of ['&offset=-1&length=2','&offset=0&length=4194305','&offset=11&length=2','&length=2'])assert.equal((await fetch(range+query)).status,400);
    assert.equal(reads,0,'invalid requests cannot touch pixel data');
    const response=await fetch(range+'&offset=3&length=4');assert.equal(response.status,200);assert.deepEqual([...new Uint8Array(await response.arrayBuffer())],[3,4,5,6]);
    const plane=base+'/plane?seriesUID=1.2.3&identity='+'a'.repeat(64);
    assert.equal((await fetch(plane,{method:'POST',body:'{'})).status,400);
    assert.equal((await fetch(plane,{method:'POST',body:' '.repeat(8193)})).status,400);
    assert.equal((await fetch(plane,{method:'POST',headers:{Origin:'https://other.example'},body:'{}'})).status,403);
    assert.equal(planes,0);
    const calculated=await fetch(plane,{method:'POST',body:JSON.stringify({width:2})});
    assert.deepEqual([...new Float32Array(await calculated.arrayBuffer())],[1.25,-2.5]);assert.equal(planes,1);
    const cpr=base+'/curved-raster?seriesUID=1.2.3&identity='+'a'.repeat(64);
    assert.equal((await fetch(cpr,{method:'POST',body:'{'})).status,400);
    assert.equal((await fetch(cpr,{method:'POST',body:' '.repeat(1024*1024+1)})).status,400);
    assert.equal((await fetch(cpr,{method:'POST',headers:{Origin:'https://other.example'},body:'{}'})).status,403);
    assert.equal((await fetch(cpr.replace('identity='+'a'.repeat(64),'identity=wrong'),{method:'POST',body:'{}'})).status,409);
    assert.equal(curved,0);
    const cprResponse=await fetch(cpr,{method:'POST',body:JSON.stringify({columns:[{}],height:2})});
    assert.equal(cprResponse.status,200);
    assert.deepEqual([...new Float32Array(await cprResponse.arrayBuffer())],[NaN,-123.5]);assert.equal(curved,1);
    assert.equal((await fetch(base+'/planes?seriesUID=1.2.3&identity='+'a'.repeat(64),{method:'DELETE'})).status,204);assert.equal(closed,1);
    assert.equal(reads,1);console.log('PASS: loopback host/origin, methods, identity, bounded scalar/plane/CPR requests, float/NaN payload and close');
  }finally{await new Promise(resolve=>server.close(resolve));}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
