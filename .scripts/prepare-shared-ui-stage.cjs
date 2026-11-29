const fs=require('node:fs'),path=require('node:path');
const repo=path.resolve(__dirname,'..'),root=path.join(repo,'tmp/windows-shared-volume-ui');
const previous=path.join(repo,'tmp/windows-legacy-diagnostic-shutdown-20261119/app/dist-electron');
const target=path.join(root,'app/dist-electron');
fs.mkdirSync(target,{recursive:true});fs.cpSync(previous,target,{recursive:true});
fs.cpSync(path.join(repo,'tmp/windows-legacy-diagnostic-shutdown-20261119/app/cpu-viewer'),path.join(root,'app/cpu-viewer'),{recursive:true});
const serverFile=path.join(target,'ohifServer.js');let source=fs.readFileSync(serverFile,'utf8');
function replace(from,to){if(!source.includes(from)||source.indexOf(from)!==source.lastIndexOf(from))throw Error('Shared UI stage patch mismatch: '+from);source=source.replace(from,to);}
source=`const {createPreparedVolumeRoutes}=require(${JSON.stringify(path.join(repo,'shared/volume/localServer.cjs'))});
const {openScalarVolume}=require(${JSON.stringify(path.join(repo,'shared/volume/nodeCache.cjs'))});
const {openPlaneService}=require(${JSON.stringify(path.join(repo,'shared/volume/nativePlaneService.cjs'))});
const sharedPlaneExecutable=${JSON.stringify(path.join(repo,'tmp/shared-plane-native/planeWorker.exe'))};
const sharedCacheRoot=${JSON.stringify(path.join(repo,'tmp/shared-volume-large'))};
const sharedFixture=JSON.parse(require('fs').readFileSync(require('path').join(sharedCacheRoot,'fixture.json')));
let sharedOpen,sharedNative;
const sharedImported=new Map();
global.__orbitalNativePlaneTest={stats:async()=>sharedNative?(await sharedNative).stats():null};
const closeSharedNative=async()=>{const current=sharedNative;sharedNative=null;if(current)await (await current).close();};
`+source;
replace('    let boundPort = 0;',`    let boundPort = 0;
    const sharedRoutes=createPreparedVolumeRoutes({getOrigin:()=> 'http://127.0.0.1:'+boundPort,getVolume:async seriesUID=>{
      if(global.__orbitalPreparedStudies){
        const entry=global.__orbitalPreparedStudies.get(seriesUID);if(!entry)return null;
        if(!sharedImported.has(entry.sourceIdentity))sharedImported.set(entry.sourceIdentity,openScalarVolume(entry.cacheRoot,entry.sourceIdentity));
        return sharedImported.get(entry.sourceIdentity);
      }
      if(!sharedOpen)sharedOpen=openScalarVolume(sharedCacheRoot,sharedFixture.sourceIdentity);
      const opened=await sharedOpen;return opened.manifest.seriesInstanceUID===seriesUID?opened:null;
    },getPlaneService:async(_seriesUID,volume)=>{
      if(!sharedNative)sharedNative=openPlaneService({executable:sharedPlaneExecutable,directory:volume.directory,manifest:volume.manifest});
      return sharedNative;
    },closePlaneService:closeSharedNative});`);
replace("        const rawUrl = (req.url || '/3dviewer/').split('?')[0];",`        const rawUrl = (req.url || '/3dviewer/').split('?')[0];
        if(rawUrl.startsWith('/3dviewer/desktop-volume/v1/')){void sharedRoutes(req,res);return;}`);
replace('            res.end(patched);',`            res.end(patched+';window.config.viewerIntegration.resolveUrl='+JSON.stringify(localResolveUrl)+';window.config.s3.endpoint='+JSON.stringify(localOrigin)+';window.config.desktopPreparedVolume='+JSON.stringify({enabled:true,backend:process.env.ORBITAL_VOLUME_BACKEND==='planes'?'planes':'gpu',localOriginal:process.env.ORBITAL_LOCAL_ORIGINAL==='1'})+';'+(process.env.ORBITAL_LOCAL_ORIGINAL==='1'?'window.config.s3.compressedOnly=false;':''));`);
replace('    await new Promise((resolve, reject) => {',`    const sharedSockets=new Set();
    server.on('connection',socket=>{sharedSockets.add(socket);socket.once('close',()=>sharedSockets.delete(socket));});
    await new Promise((resolve, reject) => {`);
replace('            server.close(() => resolve());',`            server.close(async () => {await closeSharedNative();if(sharedOpen)await (await sharedOpen).close();sharedOpen=null;for(const task of sharedImported.values())await (await task).close();sharedImported.clear();resolve();});
            // Node 16 does not close idle keep-alive sockets with server.close.
            // The old renderer has already left before a study switch closes
            // this server. End its sockets so switching cannot wait indefinitely.
            for(const socket of sharedSockets)socket.destroy();`);
fs.writeFileSync(serverFile,source);
console.log(root);
