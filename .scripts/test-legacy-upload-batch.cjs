const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const assert = require('node:assert/strict');
const ts = require('typescript');
const file = path.join(__dirname, 'legacyTextureUploadBatch.ts');
const js = ts.transpileModule(fs.readFileSync(file, 'utf8'), {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText;
const context = {exports:{},performance,window:{},Map};
vm.runInNewContext(js, context);
const {legacyTextureBatch:batch,checkLegacyUpload:check,legacyUploadError:error} = context.exports;
let calls = 0, pendingError = 0;
const gl = {getError(){calls++; const code=pendingError; pendingError=0; return code;}};
const results=[];
batch(()=>{
  check(()=>results.push(error(gl)));
  batch(()=>check(()=>results.push(error(gl))));
  pendingError=1285; // The last upload fails; checking before it would miss this.
});
assert.deepEqual(results,[1285,1285]);
assert.equal(calls,1,'one driver error round trip per upload batch/context');
check(()=>assert.equal(error(gl),0));
assert.equal(calls,2,'unbatched paths still check synchronously');
batch(()=>{check(()=>assert.equal(error(gl),0));});
assert.equal(calls,3,'no error result leaks into a later batch');
assert.throws(()=>batch(()=>{check(()=>assert.equal(error(gl),0));throw Error('upload threw');}),/upload threw/);
check(()=>assert.equal(error(gl),0));
assert.equal(calls,5,'exception cleanup leaves subsequent checks working');
const loader = require('./legacy-rendering-loader.cjs');
for(const relative of ['platform/app/src/utils/orbitalS3ImageLoader.ts','extensions/cornerstone/src/utils/adaptiveVolumeTexture.ts','node_modules/@cornerstonejs/core/dist/esm/RenderingEngine/vtkClasses/vtkStreamingOpenGLTexture.js']) {
  const resourcePath=path.resolve(__dirname,'..',relative);
  const source=fs.readFileSync(resourcePath,'utf8');
  assert.equal(loader.call({resourcePath,getOptions:()=>({})},source),source,'normal builds are untouched');
  const patched=loader.call({resourcePath,getOptions:()=>({hardwareFirst:true,uploadBatching:true})},source);
  const compiled=ts.transpileModule(patched,{fileName:relative,reportDiagnostics:true,compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}});
  assert.equal(compiled.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0,'actual dependency patch parses');
}
console.log('Legacy batching: late errors, synchronous fallback, nested batches, cleanup and actual source transforms passed.');
