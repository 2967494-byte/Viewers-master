const fs=require('fs'),vm=require('vm'),assert=require('assert/strict'),ts=require('typescript');
const source=fs.readFileSync(__dirname+'/legacyViewerShutdown.ts','utf8');
const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText;
const events=[],context={exports:{},require:()=>({legacyDiagnostic:(event,data)=>events.push({event,data})}),setTimeout,clearTimeout,Promise,Date};vm.runInNewContext(code,context);
(async()=>{
 let destroyed=false,stopped=false;
 let onDestroyed;
 const fake={isDestroyed:()=>destroyed,once:(_name,cb)=>{onDestroyed=cb;},stop:()=>{stopped=true;},destroy:()=>{setTimeout(()=>{destroyed=true;onDestroyed();},20);},executeJavaScript:()=>new Promise(()=>{})};
 const before=Date.now();await context.exports.shutdownLegacyViewer(fake);
 assert(destroyed&&stopped);assert(Date.now()-before<1800,'unresponsive renderer cannot block closure indefinitely');
 assert(events.some(e=>e.event==='viewer-close-cleanup'&&e.data.status==='timed-out'));
 const count=events.length;await context.exports.shutdownLegacyViewer(fake);assert.equal(events.length,count,'already destroyed teardown is harmless');
 console.log('PASS: unresponsive cleanup times out, stop/destroy are enforced, repeated close is harmless');
})().catch(error=>{console.error(error);process.exitCode=1;});
