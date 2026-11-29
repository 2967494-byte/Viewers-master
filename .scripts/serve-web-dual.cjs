const http=require('node:http'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'../tmp/web-dual-release-20261122/dist');
const types={'.js':'application/javascript','.json':'application/json','.css':'text/css','.wasm':'application/wasm','.html':'text/html','.png':'image/png','.svg':'image/svg+xml','.woff2':'font/woff2'};
http.createServer((req,res)=>{
 const pathname=new URL(req.url,'http://localhost').pathname;
 if(!pathname.startsWith('/3dviewer/')){res.writeHead(404).end();return;}
 let file=path.resolve(root,'.'+decodeURIComponent(pathname.slice('/3dviewer'.length)));
 if(file!==root&&!file.startsWith(root+path.sep)){res.writeHead(403).end();return;}
 if(!path.extname(file)||pathname.endsWith('/'))file=path.join(root,'index.html');
 if(!fs.existsSync(file)||!fs.statSync(file).isFile()){res.writeHead(404).end();return;}
 res.writeHead(200,{'Content-Type':types[path.extname(file)]||'application/octet-stream','Cache-Control':'no-store','Cross-Origin-Opener-Policy':'same-origin','Cross-Origin-Embedder-Policy':'require-corp'});
 fs.createReadStream(file).pipe(res);
}).listen(5185,'127.0.0.1',()=>console.log('http://127.0.0.1:5185/3dviewer/'));
