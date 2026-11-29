'use strict';

// Reusable loopback transport. The desktop owner resolves the selected series;
// requests cannot supply a filename, cache path or arbitrary remote endpoint.
function createPreparedVolumeRoutes({getVolume,getOrigin,getPlaneService,closePlaneService}) {
  const prefix='/3dviewer/desktop-volume/v1/';
  return async function handle(req,res) {
    const url=new URL(req.url,'http://localhost');
    if(!url.pathname.startsWith(prefix))return false;
    const origin=getOrigin();
    if(req.headers.host!==new URL(origin).host || (req.headers.origin && req.headers.origin!==origin)){
      res.writeHead(403).end();return true;
    }
    res.setHeader('Access-Control-Allow-Origin',origin);
    res.setHeader('Cache-Control','no-store');
    const planeRequest=url.pathname===prefix+'plane'&&req.method==='POST'&&getPlaneService;
    const curvedRequest=url.pathname===prefix+'curved-raster'&&req.method==='POST'&&getPlaneService;
    const closeRequest=url.pathname===prefix+'planes'&&req.method==='DELETE'&&closePlaneService;
    if(req.method!=='GET'&&!planeRequest&&!curvedRequest&&!closeRequest){res.writeHead(405).end();return true;}
    const seriesUID=url.searchParams.get('seriesUID');
    if(!seriesUID||!/^\d+(?:\.\d+)*$/.test(seriesUID)||seriesUID.length>64){res.writeHead(400).end();return true;}
    try{
      const volume=await getVolume(seriesUID);
      if(!volume || volume.manifest.seriesInstanceUID!==seriesUID){res.writeHead(404).end();return true;}
      if(planeRequest||curvedRequest||closeRequest){
        if(url.searchParams.get('identity')!==volume.manifest.sourceIdentity){res.writeHead(409).end();return true;}
        if(closeRequest){await closePlaneService(seriesUID);res.writeHead(204).end();return true;}
        let input;
        try{
          const parts=[];let size=0;
          for await(const chunk of req){size+=chunk.length;if(size>(curvedRequest?1024*1024:8192))throw Error('Plane request too large');parts.push(chunk);}
          input=JSON.parse(Buffer.concat(parts).toString('utf8'));
        }catch(error){res.writeHead(400).end();return true;}
        const service=await getPlaneService(seriesUID,volume);
        const plane=await (curvedRequest?service.curvedRaster(input):service.plane(input));
        if(!res.destroyed){const bytes=Buffer.from(plane.pixels.buffer,plane.pixels.byteOffset,plane.pixels.byteLength);
          res.setHeader('Content-Type','application/octet-stream');res.setHeader('Content-Length',bytes.length);res.end(bytes);}
        return true;
      }
      if(url.pathname===prefix+'manifest'){
        res.setHeader('Content-Type','application/json');res.end(JSON.stringify(volume.manifest));return true;
      }
      if(url.pathname!==prefix+'range'){res.writeHead(404).end();return true;}
      if(url.searchParams.get('identity')!==volume.manifest.sourceIdentity){res.writeHead(409).end();return true;}
      const offset=Number(url.searchParams.get('offset')),length=Number(url.searchParams.get('length'));
      if(!url.searchParams.has('offset')||!url.searchParams.has('length')||!Number.isSafeInteger(offset)||!Number.isSafeInteger(length)||offset<0||length<1||length>4*1024*1024||offset+length>volume.manifest.byteLength){res.writeHead(400).end();return true;}
      const bytes=Buffer.allocUnsafe(length);await volume.readInto(bytes,offset);
      if(!res.destroyed){res.setHeader('Content-Type','application/octet-stream');res.setHeader('Content-Length',length);res.end(bytes);}
    }catch(error){if(!res.headersSent)res.writeHead(500);res.end('Prepared volume unavailable');}
    return true;
  };
}
module.exports={createPreparedVolumeRoutes};
