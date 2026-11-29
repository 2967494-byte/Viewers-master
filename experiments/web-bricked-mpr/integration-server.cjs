// Loopback-only experimental frontend. Source DICOM files are read-only and
// scoped to the prepared study bundle. No desktop/native runtime is needed.
const http=require('node:http'),fs=require('node:fs'),path=require('node:path');
const {startServer}=require('./server.cjs');
const repo=path.resolve(__dirname,'../..'),root=path.join(repo,'tmp/web-bricked-integration'),dist=path.join(root,'dist');
async function startIntegration(kind='real',persist=false,port=0){
 if(!fs.existsSync(path.join(dist,'index.html')))throw Error('Experimental web build missing');
 const studyId=kind==='synthetic'?'legacy-desktop-fixture-123456789-a06-synthetic-16x16':'local-93a5a0844ada57d67b19a7f176512eda';
 const sourceRoot=kind==='synthetic'?path.join(repo,'tmp/shared-volume-large'):path.join(repo,'tmp/windows-shared-volume-ui/profiles/real-native-43.4.0/Studies',studyId,'_scalar');
 const pointer=JSON.parse(fs.readFileSync(path.join(sourceRoot,'current.json')));
 const manifest=JSON.parse(fs.readFileSync(path.join(sourceRoot,pointer.generation,'manifest.json')));
 const bricks=await startServer(path.join(repo,'tmp/web-bricked-mpr-data',kind==='synthetic'?'synthetic-large':'real'));
 const studyRoot=kind==='synthetic'?path.join(repo,'tmp/windows10-fast-unpack-20261120/test-profile/Studies',studyId):path.dirname(sourceRoot);
 const bundle=JSON.parse(fs.readFileSync(path.join(studyRoot,'bundle.json')));
 const files=bundle.files.map(rel=>{const file=path.resolve(studyRoot,rel);if(!file.startsWith(studyRoot+path.sep))throw Error('Invalid source bundle path');return {rel,file};});
 const prefix=`hot/orbital/appt_${studyId}/`,bucket='orbital3d-hot-storage';
 const sourcePaths=new Map(files.map(entry=>['/'+bucket+'/'+(prefix+entry.rel).split('/').map(encodeURIComponent).join('/'),entry]));
 let origin;
 const mime={'.js':'text/javascript','.mjs':'text/javascript','.json':'application/json','.css':'text/css','.wasm':'application/wasm','.html':'text/html; charset=utf-8','.png':'image/png','.svg':'image/svg+xml','.woff2':'font/woff2'};
 const server=http.createServer(async(req,res)=>{
  try{
   if(!/^127\.0\.0\.1(?::\d+)?$/.test(req.headers.host||'')){res.writeHead(403).end();return;}
   if(req.method!=='GET'){res.writeHead(405).end();return;}
   res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
   // Match the existing viewer's worker/codec isolation headers.
   res.setHeader('Cross-Origin-Opener-Policy','same-origin');res.setHeader('Cross-Origin-Embedder-Policy','require-corp');
   const url=new URL(req.url,'http://127.0.0.1');
   if(url.pathname==='/3dviewer/local-resolve/'+studyId){
    const s3Prefix=prefix,resources={};for(const [pathname,{rel}] of sourcePaths)resources[s3Prefix+rel]=origin+pathname;
    res.setHeader('Content-Type','application/json');res.end(JSON.stringify({schemaVersion:1,viewerAvailable:true,s3Prefix,sourceVersion:bundle.sourceVersion,access:{expiresAt:new Date(Date.now()+3600000).toISOString(),resources}}));return;
   }
   if(url.pathname.startsWith('/'+bucket+'/')){
    const entry=sourcePaths.get(url.pathname);
    if(!entry){res.writeHead(404).end();return;}
    res.setHeader('Content-Type',mime[path.extname(entry.rel)]||'application/octet-stream');fs.createReadStream(entry.file).pipe(res);return;
   }
   if(url.pathname==='/3dviewer/desktop-volume/v1/manifest'){
    if(url.searchParams.get('seriesUID')!==manifest.seriesInstanceUID){res.writeHead(404).end();return;}
    res.setHeader('Content-Type','application/json');res.end(JSON.stringify(manifest));return;
   }
   if(url.pathname.startsWith('/experimental-mpr/')){
    const target=new URL(url.pathname.slice('/experimental-mpr'.length)+url.search,bricks.url);
    const response=await fetch(target);res.writeHead(response.status,{'Content-Type':response.headers.get('content-type')||'application/octet-stream'});res.end(Buffer.from(await response.arrayBuffer()));return;
   }
   if(url.pathname==='/3dviewer/app-config.js'){
    res.setHeader('Content-Type','text/javascript');
    res.end(fs.readFileSync(path.join(dist,'app-config.js'),'utf8')+`;window.config.viewerIntegration.resolveUrl=${JSON.stringify(origin+'/3dviewer/local-resolve/{token}')};window.config.s3.endpoint=${JSON.stringify(origin)};window.config.desktopPreparedVolume={enabled:true,backend:'web-bricks',localOriginal:${kind!=='synthetic'}};${kind!=='synthetic'?'window.config.s3.compressedOnly=false;':''}`);return;
   }
   if(url.pathname.startsWith('/3dviewer/')&&!url.pathname.startsWith('/3dviewer/local-resolve/')){
    const rel=decodeURIComponent(url.pathname.slice('/3dviewer/'.length)),file=path.resolve(dist,rel);
    if(!file.startsWith(dist+path.sep)){res.writeHead(403).end();return;}
    if(fs.existsSync(file)&&fs.statSync(file).isFile()){
     res.setHeader('Content-Type',mime[path.extname(file)]||'application/octet-stream');fs.createReadStream(file).pipe(res);return;
    }
    if(!path.extname(rel)){res.setHeader('Content-Type',mime['.html']);res.end(fs.readFileSync(path.join(dist,'index.html')));return;}
    res.writeHead(404).end();return;
   }
   res.writeHead(404).end();
  }catch(error){if(!res.headersSent)res.writeHead(500);res.end('Experimental local server error');console.error(error.message);}
 });
 await new Promise(resolve=>server.listen(port,'127.0.0.1',resolve));origin='http://127.0.0.1:'+server.address().port;
 const url=origin+'/3dviewer/v/'+studyId;
 fs.mkdirSync(root,{recursive:true});if(persist)fs.writeFileSync(path.join(root,'server.json'),JSON.stringify({pid:process.pid,url,origin}));
 return {url,origin,close:async()=>{await new Promise(resolve=>server.close(resolve));await bricks.close();}};
}
module.exports={startIntegration};
if(require.main===module)startIntegration('real',true,Number(process.argv[2]||0)).then(s=>console.log(s.url)).catch(e=>{console.error(e);process.exitCode=1;});
