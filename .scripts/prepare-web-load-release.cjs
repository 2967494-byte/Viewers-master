const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..'),stage=path.join(root,'tmp/release-web-20261120/source');
const read=rel=>fs.readFileSync(path.join(root,rel),'utf8').replace(/\r\n/g,'\n');
const original=rel=>execFileSync('git',['show','HEAD:'+rel],{cwd:root,encoding:'utf8'}).replace(/\r\n/g,'\n');
function write(rel,text){const file=path.join(stage,rel);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,text);}
function replace(text,from,to){assert(text.includes(from),from);return text.replace(from,to);}
const direct=[
'extensions/cornerstone/src/index.tsx',
'extensions/cornerstone/src/utils/hiddenPanoramaRenderGuard.ts',
'extensions/cornerstone/src/utils/lazySkull.ts','extensions/cornerstone/src/utils/lazySkull.test.ts',
'extensions/cornerstone/src/utils/volumeBackgroundWork.ts','extensions/cornerstone/src/utils/volumeBackgroundWork.test.ts',
'platform/app/src/utils/S3FileService.ts','platform/app/src/utils/S3FileService.test.ts',
'platform/app/src/utils/boundedImageTasks.ts','platform/app/src/utils/orbitalS3ImageLoader.ts',
'platform/app/src/utils/orbitalS3ImageLoader.test.ts','platform/app/src/utils/decodedVolumeSource.ts',
'docs/specs/web-load-plan-2026-11-20.md','docs/specs/web-source-memory-2026-11-20.md'];
direct.forEach(rel=>write(rel,read(rel)));
const service='extensions/cornerstone/src/services/ViewportService/CornerstoneViewportService.ts';
let text=read(service).replace("import { installDesktopNativeCapabilities } from '../../utils/desktopNativePlanes';\n",'').replace('    if ((viewportData as any).desktopNative) installDesktopNativeCapabilities(viewport);\n','');
write(service,text);
const session='extensions/cornerstone/src/components/ManualPanorama/panoramaSession.ts';
text=read(session);text=text.replace(/  ensureNative\(viewport, manifest, raster\): Promise<PanoramaSnapshot> \{[\s\S]*?\n  \}\n/,'');assert(!text.includes('ensureNative'));write(session,text);
const manual='extensions/cornerstone/src/components/ManualPanorama/ManualPanorama.tsx';
text=original(manual);
text=replace(text,"import { createPortal } from 'react-dom';","import { createPortal } from 'react-dom';\nimport { runVolumeBackgroundWork } from '../../utils/volumeBackgroundWork';");
text=replace(text,'      reconstructPanorama({','      runVolumeBackgroundWork(() => reconstructPanorama({');
text=replace(text,'      })\n        .then(result => {','      }), controller.signal)\n        .then(result => {');
text=replace(text,'      reconstructSections({ curve, ...context, center, step, heightMm, signal: controller.signal })','      runVolumeBackgroundWork(() => reconstructSections({ curve, ...context, center, step, heightMm, signal: controller.signal }), controller.signal)');write(manual,text);
const pane='extensions/cornerstone/src/components/ManualPanorama/AutomaticPanoramaPane.tsx',currentPane=read(pane);
text=original(pane).replace('BaseVolumeViewport, VolumeViewport','VolumeViewport');
text=replace(text,"import './ManualPanorama.css';","import './ManualPanorama.css';\nimport { skullVolumeId } from '../../utils/lazySkull';");
text=replace(text,'  const [showPanorama, setShowPanorama] = useState(true);',"  const [showPanorama, setShowPanorama] = useState(true);\n  const [skullState, setSkullState] = useState('');");
const effect=currentPane.slice(currentPane.indexOf('  useEffect(() => {\n    if (!element) return;\n    const changed'),currentPane.indexOf('  useEffect(() => {\n    recordViewerEvent'));
assert(effect.includes('orbital:skull-state'));text=replace(text,'  const sessionRef = useRef<PanoramaSession>(null);','  const sessionRef = useRef<PanoramaSession>(null);\n'+effect);
text=text.replaceAll('(enabled?.viewport as BaseVolumeViewport)?.getVolumeId?.()','skullVolumeId(enabled?.viewport)');
text=replace(text,'        setShowPanorama(true);',"        setShowPanorama(true);\n        setSkullState('');");
const overlay=currentPane.slice(currentPane.indexOf('      {!showPanorama &&'),currentPane.indexOf('      {showPanorama &&'));
assert(overlay.includes('Подготавливаем череп'));text=replace(text,'      {showPanorama && (',overlay+'      {showPanorama && (');write(pane,text);
for(const name of ['AutomaticPanoramaPane','panoramaSession']){
 const rel=`extensions/cornerstone/src/components/ManualPanorama/${name}.test.ts`;
 text=read(rel);const start=text.indexOf(name==='AutomaticPanoramaPane'?"  it('uses native geometry":"  it('builds native panoramas");
 assert(start>=0);const end=text.indexOf('\n  });',start)+'\n  });'.length;text=text.slice(0,start)+text.slice(end);write(rel,text);
}
for(const rel of [pane,manual,session,service])assert(!/desktopNative|nativeRaster|ensureNative|getNativeContext/.test(fs.readFileSync(path.join(stage,rel),'utf8')),rel);
if(!fs.existsSync(path.join(stage,'node_modules')))fs.symlinkSync(path.join(root,'node_modules'),path.join(stage,'node_modules'),'junction');
fs.writeFileSync(path.join(root,'tmp/release-web-20261120/source-files.json'),JSON.stringify([...direct,service,session,manual,pane,...['AutomaticPanoramaPane','panoramaSession'].map(n=>`extensions/cornerstone/src/components/ManualPanorama/${n}.test.ts`)],null,2));
console.log('Web-only release source prepared');
