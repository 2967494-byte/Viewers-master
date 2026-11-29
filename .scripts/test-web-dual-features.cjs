// Run the same full dental acceptance checks used on the test stand against the
// production composition, without exposing experimental controls to doctors.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'..'),out=path.join(root,'tmp/web-dual-release-20261122');
let test=fs.readFileSync(path.join(root,'pilots/web-canvas-full-20261121/smoke.cjs'),'utf8');
const a="  await page.evaluate(()=>window.__orbitalWebCpu.setComputeMode('auto'));",b='  const geometry=await page.evaluate';
const start=test.indexOf(a),end=test.indexOf(b,start);assert(start>0&&end>start);test=test.slice(0,start)+test.slice(end);
const gpu=test.indexOf('  const gpuTimings='),loading=test.indexOf('  assert.equal(diagnostic.performance.loadingTotals.loaded',gpu);assert(gpu>0&&loading>gpu);test=test.slice(0,gpu)+test.slice(loading);
test=test.replace('assert(gpuTimings.every(x=>x.transport&&Number.isFinite(x.transport.toWorkerMs)&&Number.isFinite(x.transport.fromWorkerMs)));','');
test=test.replace("const base=process.env.CPU_TEST_URL||'http://127.0.0.1:5183/test/';","const base=process.env.CPU_TEST_URL||'http://127.0.0.1:5185/3dviewer/';");
test=test.replace("const out=path.resolve(__dirname,'../../tmp/web-cpu-full-test');",`const out=${JSON.stringify(out)};`);
test=test.replace('  await page.goto(base);',"  await page.addInitScript(()=>localStorage.setItem('orbital:web-viewer-backend:v1','cpu'));\n  await page.goto(base+'?viewerBackend=cpu');");
test=test.replace("path.join(__dirname,'dist/index.html')",JSON.stringify(path.join(out,'dist/index.html')));
const file=path.join(out,'feature-run.cjs');fs.writeFileSync(file,test);
const result=spawnSync(process.execPath,[file,...process.argv.slice(2)],{cwd:root,stdio:'inherit',env:process.env});
process.exitCode=result.status??1;
