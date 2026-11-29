const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict'),ts=require('typescript');
const loader=require('./legacy-rendering-loader.cjs');
const file='platform/core/src/constants/orbitalGpuProfile.ts';
const before=fs.readFileSync(file,'utf8');
const after=loader.call({resourcePath:file,getOptions:()=>({hardwareFirst:true})},before);
assert.equal(after.replace("['previous-graphics-error', 'limited-memory', 'legacy-intel'].includes(automatic.reason)","['previous-graphics-error', 'limited-memory'].includes(automatic.reason)"),before);
function moduleFrom(source,requireFn=()=>{}){
  const module={exports:{}};
  vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{module,exports:module.exports,require:requireFn,Date,Set,JSON,localStorage:{getItem:()=>null}});
  return module.exports;
}
const policy=moduleFrom(fs.readFileSync('platform/core/src/constants/orbitalRenderingPolicy.ts','utf8'));
const profile=moduleFrom(after,()=>policy),MiB=1024**2;
const minimum=policy.minimumDisplayBudget(900,900,700,2);
assert.equal(minimum,640*MiB);
profile.initializeAutomaticGpuProfile({renderer:'ANGLE (Intel, Intel(R) HD Graphics (0x00000F31) Direct3D11)',deviceMemory:4});
assert.equal(profile.getAutomaticGpuProfile().budgetBytes,256*MiB);
assert.equal(profile.fitAutomaticGpuProfile(minimum,768*MiB).budgetBytes,minimum);
profile.initializeAutomaticGpuProfile({renderer:'ANGLE (Intel, Intel(R) HD Graphics (0x00000F31) Direct3D11)',deviceMemory:4});
assert.equal(profile.fitAutomaticGpuProfile(minimum,512*MiB).budgetBytes,256*MiB);
profile.initializeAutomaticGpuProfile({renderer:'SwiftShader',deviceMemory:4});
assert.equal(profile.fitAutomaticGpuProfile(minimum,768*MiB).budgetBytes,256*MiB);
assert.equal(policy.MAXIMUM_Z_DECIMATION,2);
console.log('PASS: legacy Intel grows only to supported minimum within ceiling; software policy and quality guard unchanged');
