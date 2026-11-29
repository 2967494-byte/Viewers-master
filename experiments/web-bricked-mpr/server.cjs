const http=require('node:http'),fs=require('node:fs'),path=require('node:path');
async function startServer(dataDirectory,port=0){
 const manifest=JSON.parse(fs.readFileSync(path.join(dataDirectory,'manifest.json'),'utf8'));
 const pack=await fs.promises.open(path.join(dataDirectory,'bricks.pack'),'r');
 const allowed=new Map(['index.html','app.mjs','geometry.mjs','renderer.mjs','worker.mjs','native-client.mjs','style.css'].map(f=>['/'+f,f]));
 const server=http.createServer(async(req,res)=>{
  try{
   if(!/^127\.0\.0\.1(?::\d+)?$/.test(req.headers.host||'')){res.writeHead(403).end();return;}
   if(req.method!=='GET'){res.writeHead(405).end();return;}
   const url=new URL(req.url,'http://127.0.0.1'),route=url.pathname==='/'?'/index.html':url.pathname;
   res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
   if(route==='/manifest.json'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify(manifest));return;}
   if(route==='/brick'){
    const id=Number(url.searchParams.get('id')),entry=Number.isSafeInteger(id)&&manifest.entries[id];
    if(!entry){res.writeHead(404).end();return;}
    const bytes=Buffer.alloc(entry.length);let done=0;
    while(done<bytes.length){const r=await pack.read(bytes,done,bytes.length-done,entry.offset+done);if(!r.bytesRead)throw Error('Truncated pack');done+=r.bytesRead;}
    res.setHeader('Content-Type','application/octet-stream');res.end(bytes);return;
   }
   const file=allowed.get(route);if(!file){res.writeHead(404).end();return;}
   res.setHeader('Content-Type',file.endsWith('.mjs')?'text/javascript':file.endsWith('.css')?'text/css':'text/html; charset=utf-8');
   res.end(await fs.promises.readFile(path.join(__dirname,file)));
  }catch(error){if(!res.headersSent)res.writeHead(500);res.end('Local test data error');}
 });
 await new Promise(resolve=>server.listen(port,'127.0.0.1',resolve));
 return {server,url:'http://127.0.0.1:'+server.address().port,close:async()=>{await new Promise(resolve=>server.close(resolve));await pack.close();}};
}
module.exports={startServer};
if(require.main===module)startServer(path.resolve(process.argv[2]),Number(process.argv[3]||0)).then(s=>{
 const info={pid:process.pid,url:s.url};console.log(JSON.stringify(info));fs.writeFileSync(path.join(path.resolve(process.argv[2]),'server.json'),JSON.stringify(info));
}).catch(e=>{console.error(e);process.exitCode=1;});
