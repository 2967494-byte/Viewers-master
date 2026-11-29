const fs=require('node:fs'),path=require('node:path'),{spawn}=require('node:child_process');
const repo=path.resolve(__dirname,'../..'),root=path.join(repo,'tmp/web-bricked-integration');
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function live(){try{const info=JSON.parse(fs.readFileSync(path.join(root,'server.json')));if(!/^http:\/\/127\.0\.0\.1:\d+$/.test(info.origin))return;const r=await fetch(info.origin+'/3dviewer/app-config.js',{signal:AbortSignal.timeout(1000)});if(r.ok&&(await r.text()).includes("backend:'web-bricks'"))return info.url;}catch{}}
(async()=>{
 let url=await live();if(!url){
  fs.mkdirSync(root,{recursive:true});const out=fs.openSync(path.join(root,'server.stdout.log'),'a'),err=fs.openSync(path.join(root,'server.stderr.log'),'a');
  const child=spawn(process.execPath,[path.join(__dirname,'integration-server.cjs')],{cwd:repo,windowsHide:true,detached:true,stdio:['ignore',out,err]});child.unref();fs.closeSync(out);fs.closeSync(err);
  for(let i=0;i<50&&!url;i++){await delay(100);url=await live();}
 }
 if(!url)throw Error('Не удалось запустить экспериментальный просмотрщик. Проверьте tmp/web-bricked-integration/server.stderr.log');
 console.log(url);spawn('explorer.exe',[url],{windowsHide:true,stdio:'ignore'}).unref();
})().catch(error=>{console.error(error.message);process.exitCode=1;});
