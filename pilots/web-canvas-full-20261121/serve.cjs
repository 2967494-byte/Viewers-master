const http = require('node:http'), fs = require('node:fs'), path = require('node:path');
const root = path.resolve(__dirname, 'dist');
const mime = {'.html':'text/html','.js':'application/javascript','.css':'text/css','.wasm':'application/wasm','.json':'application/json','.png':'image/png','.svg':'image/svg+xml','.woff2':'font/woff2'};
const server = http.createServer((req,res)=>{
  const pathname = decodeURIComponent(new URL(req.url,'http://localhost').pathname);
  if(pathname==='/') {res.writeHead(302,{Location:'/test/'});res.end();return;}
  if(!pathname.startsWith('/test/')){res.writeHead(404);res.end();return;}
  let file = path.resolve(root, '.' + pathname.slice(5));
  if(!file.startsWith(root+path.sep)&&file!==root){res.writeHead(403);res.end();return;}
  if(!path.extname(pathname))file=path.join(root,'index.html');
  if(!fs.existsSync(file)||!fs.statSync(file).isFile()){res.writeHead(404);res.end();return;}
  res.writeHead(200,{'Content-Type':mime[path.extname(file)]||'application/octet-stream','Cache-Control':'no-store','Cross-Origin-Opener-Policy':'same-origin','Cross-Origin-Embedder-Policy':'require-corp'});
  fs.createReadStream(file).pipe(res);
});
server.listen(5183,'127.0.0.1',()=>console.log('http://127.0.0.1:5183/test/'));
