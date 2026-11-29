// Browser-accessible local web build. Read downloaded originals; never modify
// the cabinet's profile, authentication, downloaded files or production bundle.
const {app,shell}=require('electron');
const fs=require('node:fs'),path=require('node:path');
const repo=path.resolve(__dirname,'..'),root=process.env.ORBITAL_LOCAL_WEB_ROOT || path.join(repo,'tmp/local-web-load-plan-20261120');
const profile=path.join(root,'profile'),studies=path.join(profile,'Studies');fs.mkdirSync(studies,{recursive:true});app.setPath('userData',profile);
const cabinet=path.join(repo,'tmp/windows10-fast-unpack-20261120/app'),compiled=path.join(root,'app/dist-electron');
fs.mkdirSync(compiled,{recursive:true});fs.cpSync(path.join(cabinet,'dist-electron'),compiled,{recursive:true});
const source=path.join(app.getPath('appData'),'orbital-win-doc/Studies');
if(fs.existsSync(source))for(const entry of fs.readdirSync(source,{withFileTypes:true})){
  if(entry.isDirectory()&&/^[a-zA-Z0-9_-]+$/.test(entry.name)&&!fs.existsSync(path.join(studies,entry.name)))fs.symlinkSync(path.join(source,entry.name),path.join(studies,entry.name),'junction');
}
const fixture='legacy-desktop-fixture-123456789-a06-synthetic-16x16';
if(!fs.existsSync(path.join(studies,fixture)))fs.symlinkSync(path.join(repo,'tmp/windows10-fast-unpack-20261120/test-profile/Studies',fixture),path.join(studies,fixture),'junction');
if(!fs.existsSync(path.join(root,'app/cpu-viewer')))fs.symlinkSync(path.join(cabinet,'cpu-viewer'),path.join(root,'app/cpu-viewer'),'junction');
const file=path.join(compiled,'ohifServer.js'),dist=process.env.ORBITAL_LOCAL_WEB_DIST || path.join(repo,'tmp/web-load-plan-20261120/optimized');
if(!fs.existsSync(path.join(dist,'index.html')))throw Error('Local optimized web build not found');
let code=fs.readFileSync(file,'utf8');
code=code.replace('function resolveOhifDistDir() {',`function resolveOhifDistDir() { return ${JSON.stringify(dist)};`);
code=code.replace('res.end(patched);',`res.end(patched+';window.config.viewerIntegration.resolveUrl='+JSON.stringify(localResolveUrl)+';window.config.s3.endpoint='+JSON.stringify(localOrigin)+';');`);
// Reproduce normal web decoding, rather than serving desktop-prepared pixels.
code=code.replace('(localBundle && (0, legacyPreparedCache_1.preparedStudyFile)(studyRoot, fileRel, localBundle)) || ','');
const anchor="const rawUrl = (req.url || '/3dviewer/').split('?')[0];";
if(!code.includes(anchor))throw Error('Local server version mismatch');
code=code.replace(anchor,anchor+`\nif(rawUrl==='/local-test'){res.setHeader('Content-Type','text/html; charset=utf-8');res.end(node_fs_1.default.readFileSync(${JSON.stringify(path.join(root,'menu.html'))}));return;}`);fs.writeFileSync(file,code);
const esc=v=>String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
app.whenReady().then(async()=>{
  const manager=require(path.join(compiled,'studyManager.js'));
  const bundles=fs.readdirSync(studies,{withFileTypes:true}).filter(e=>e.isDirectory()||e.isSymbolicLink()).map(e=>manager.getStudyBundle(e.name)).filter(Boolean);
  const rows=bundles.filter(b=>b.studyId!==fixture).map(b=>`<li><a href="/3dviewer/v/${encodeURIComponent(b.studyId)}">${esc(b.patientName||b.studyLabel||b.studyId)}</a> <span>${esc(b.studyDate||'')}</span></li>`).join('');
  fs.writeFileSync(path.join(root,'menu.html'),`<!doctype html><html lang="ru"><meta charset="utf-8"><title>ORBITAL 3D — локальная проверка</title><style>body{font:17px system-ui;background:#f7f6fb;color:#242033;max-width:900px;margin:60px auto;padding:24px}a{color:#7528d2}li{margin:18px 0}span,p{color:#6a6475}</style><h1>Локальный веб-просмотрщик</h1><p>Новая проверочная сборка: череп по запросу, освобождение исходных файлов, отмена задач при выходе и очередь фоновых расчётов. Открываются скачанные на этот компьютер исследования. Сжатые оригиналы используются так же, как в вебе.</p><p><a href="/3dviewer/v/${fixture}">Тестовый объём — 750 слоёв</a></p><h2>Скачанные исследования</h2><ul>${rows||'<li>Пока нет скачанных исследований. Можно открыть тестовый объём.</li>'}</ul><p>Проверьте прокрутку, наклон осей, панораму, редактор, показ черепа и повторное открытие. Боевой сайт не изменён.</p></html>`);
  const server=await require(file).startOhifLocalServer(),url=server.origin+'/local-test';
  fs.writeFileSync(path.join(root,'server.json'),JSON.stringify({pid:process.pid,url,testStudyUrl:server.baseUrl+'/v/'+fixture,downloadedStudies:bundles.filter(b=>b.studyId!==fixture).length},null,2));console.log(url);
  if(process.argv.includes('--open'))await shell.openExternal(url);
}).catch(e=>{console.error(e);app.exit(1);});
