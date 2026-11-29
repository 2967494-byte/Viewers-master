const fs=require('node:fs'),path=require('node:path'),{spawn}=require('node:child_process');
const root=path.resolve(__dirname,'../..'),data=path.join(root,'tmp/web-bricked-mpr-data/real'),info=path.join(data,'server.json');
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function live(){
 try{const value=JSON.parse(fs.readFileSync(info,'utf8'));if(!/^http:\/\/127\.0\.0\.1:\d+$/.test(value.url))return;
 const response=await fetch(value.url+'/manifest.json',{signal:AbortSignal.timeout(1000)});const manifest=await response.json();
 if(manifest.schema==='orbital.web-bricks')return value.url;}catch{}
}
(async()=>{
 if(!fs.existsSync(path.join(data,'manifest.json')))throw Error('Нет подготовленных блоков: см. experiments/web-bricked-mpr/README.md');
 let url=await live();
 if(!url){
  const out=fs.openSync(path.join(data,'server.stdout.log'),'a'),err=fs.openSync(path.join(data,'server.stderr.log'),'a');
  const child=spawn(process.execPath,[path.join(__dirname,'server.cjs'),data],{cwd:root,detached:true,windowsHide:true,stdio:['ignore',out,err]});child.unref();fs.closeSync(out);fs.closeSync(err);
  for(let i=0;i<50&&!url;i++){await delay(100);url=await live();}
 }
 if(!url)throw Error('Локальный сервер не запустился. Проверьте server.stderr.log в папке данных.');
 console.log(url);spawn('explorer.exe',[url],{windowsHide:true,stdio:'ignore'}).unref();
})().catch(error=>{console.error(error.message);process.exitCode=1;});
