// Isolated research: no production/pilot build or publication is modified.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const ts=require('typescript'),assert=require('node:assert/strict'),{chromium}=require('playwright');
const root=path.resolve(__dirname,'../..');
const mobile=path.resolve(root,'../orbital_doc_app/orbital_doc_app/OrbitalDoctor/Resources/ViewerBundle');
const source=fs.readFileSync(path.join(mobile,'entry.ts'),'utf8');
const ast=ts.createSourceFile('entry.ts',source,ts.ScriptTarget.Latest,true);
const names=['getWindowLut','getOffscreen','renderViewport'];
const functions=names.map(name=>{
 const node=ast.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text===name);
 assert(node,'Missing mobile function '+name);return node.getText(ast);
}).join('\n');
const compile=s=>ts.transpileModule(s,{compilerOptions:{target:ts.ScriptTarget.ES2020,module:ts.ModuleKind.CommonJS}}).outputText;
(async()=>{
 const browser=await chromium.launch({headless:true,args:['--use-angle=d3d11','--disable-vulkan']});
 try{
  const page=await browser.newPage({viewport:{width:1280,height:960}});
  await page.setContent('<div style="width:640px;height:480px"><canvas id="canvas-axial"></canvas><canvas id="canvas-coronal"></canvas><canvas id="canvas-sagittal"></canvas></div>');
  const indexedSource=fs.readFileSync(path.join(root,'pilots/web-canvas-full-20261121/indexSampling.ts'),'utf8');
  await page.addScriptTag({content:`window.indexKernel=(()=>{const exports={};${compile(indexedSource)};return exports;})()`});
  const noYieldSource=indexedSource.replace('await new Promise(resolve=>setTimeout(resolve,0));','/* research only: no event-loop yield */');
  assert.notEqual(noYieldSource,indexedSource);
  await page.addScriptTag({content:`window.indexKernelNoYield=(()=>{const exports={};${compile(noYieldSource)};return exports;})()`});
  await page.addScriptTag({content:`window.mobileResearch=(()=>{
    let volumeSlices,state,cachedLut=null,lastLutWw=-1,lastLutWc=-1;
    const gray32Lut=new Uint32Array(256),offscreenCanvases={};
    for(let i=0;i<256;i++)gray32Lut[i]=0xff000000|(i<<16)|(i<<8)|i;
    const renderAnatomicalMarkers=()=>{},renderMeasurements=()=>{};
    const getPlaneDimensions=p=>{const [x,y,z]=state.volumeDimensions;return {width:p==='sagittal'?y:x,height:p==='axial'?y:z,aspect:p==='axial'?x/y:(p==='sagittal'?y:x)/z};};
    ${compile(functions)}
    return {setup(slices,dimensions){volumeSlices=slices;state={volumeDimensions:dimensions,voxelSpacing:[1,1,1],crosshair:{x:dimensions[0]>>1,y:dimensions[1]>>1,z:dimensions[2]>>1},slabThicknessMm:{},planeAngles:{},windowWidth:6800,windowCenter:1900,activePlane:'axial',zoom:1,panX:0,panY:0,showCrosshair:false,isEditingArch:false};},angles(a){state.planeAngles={axial:a,coronal:a,sagittal:a};},move(v){state.crosshair.x=v;state.crosshair.y=v;state.crosshair.z=v;},render:renderViewport};})()`});
  const results=await page.evaluate(async()=>{
   const output=[],median=a=>a.slice().sort((x,y)=>x-y)[Math.floor(a.length/2)];
   const matrix=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1];
   // Same original grid in every full-resolution comparison; deterministic non-uniform values.
   const dims=[600,600,450],slices=Array.from({length:dims[2]},(_,z)=>{
    const a=new Int16Array(dims[0]*dims[1]);for(let i=0;i<a.length;i++)a[i]=((i*37+z*991)%12001)-3000;return a;
   });
   const frames=slices.map((pixels,z)=>({pixels,slope:.5+(z%3)*.25,intercept:-1024+z%4}));
   const geometry={dimensions:dims,worldToIndex:matrix,indexToWorld:matrix};
   const planes={
    axial:{width:600,height:600,origin:[0,0,220],u:[1,0,0],v:[0,1,0],slab:1},
    coronal:{width:600,height:450,origin:[0,290,0],u:[1,0,0],v:[0,0,1],slab:1},
    sagittal:{width:600,height:450,origin:[290,0,0],u:[0,1,0],v:[0,0,1],slab:1},
   };
   // Exact prototype for integer, unrotated, single-layer planes ONLY.
   // It preserves per-frame rescale and returns the same Float32 density values.
   function direct(name,p){
    const out=new Float32Array(p.width*p.height),[nx]=dims;
    if(name==='axial'){
     const f=frames[p.origin[2]],src=f.pixels;
     for(let i=0;i<out.length;i++)out[i]=src[i]*f.slope+f.intercept;
    }else for(let z=0;z<p.height;z++){
     const f=frames[z],src=f.pixels,base=name==='coronal'?p.origin[1]*nx:p.origin[0],stride=name==='coronal'?1:nx;
     for(let x=0;x<p.width;x++)out[z*p.width+x]=src[base+x*stride]*f.slope+f.intercept;
    }
    return out;
   }
   for(const [name,p] of Object.entries(planes)){
    const generic=[],fast=[],noYield=[];let maxDifference=0;
    for(let k=0;k<9;k++){
     p.origin[name==='axial'?2:name==='coronal'?1:0]=200+k;
     let t=performance.now();const a=await window.indexKernel.renderIndexedPlane(geometry,frames,p);const elapsed=performance.now()-t;
     t=performance.now();const b=direct(name,p);const elapsedFast=performance.now()-t;
     t=performance.now();const withoutYield=await window.indexKernelNoYield.renderIndexedPlane(geometry,frames,p);const elapsedNoYield=performance.now()-t;
     for(let i=0;i<b.length;i++)maxDifference=Math.max(maxDifference,Math.abs(b[i]-a.pixels[i]));
     for(let i=0;i<b.length;i++)maxDifference=Math.max(maxDifference,Math.abs(withoutYield.pixels[i]-a.pixels[i]));
     if(k>=3){generic.push(elapsed);fast.push(elapsedFast);noYield.push(elapsedNoYield);}
    }
    output.push({case:'exact-full-resolution',plane:name,pixels:p.width*p.height,genericMedianMs:median(generic),genericNoYieldMedianMs:median(noYield),directMedianMs:median(fast),speedup:median(generic)/median(fast),maxDifference});
   }
   const reduced=slices.map(s=>{const a=new Int16Array(300*300);for(let y=0;y<300;y++)for(let x=0;x<300;x++){const i=y*2*600+x*2;a[y*300+x]=(s[i]+s[i+1]+s[i+600]+s[i+601])>>2;}return a;});
   // Extracted actual mobile renderer, including LUT and Canvas publication.
   // No geometry/quality equivalence claim for its rounded oblique coordinates.
   for(const factor of [1,2]){
    const m=window.mobileResearch;m.setup(factor===1?slices:reduced,[600/factor,600/factor,450]);
    for(const angle of [0,17])for(const plane of ['axial','coronal','sagittal']){
     m.angles(angle);const times=[];
     for(let i=0;i<9;i++){m.move(100+i);const t=performance.now();m.render(plane);if(i>=3)times.push(performance.now()-t);}
     output.push({case:'actual-mobile-renderer-with-canvas',factorXY:factor,angle,plane,medianMs:median(times),pixels:(600/factor)*(plane==='axial'?600/factor:450)});
    }
   }
   const a=17*Math.PI/180,oblique={width:600,height:450,origin:[75,50,0],u:[Math.cos(a),Math.sin(a),0],v:[0,0,1],slab:1};
   const times=[];for(let i=0;i<9;i++){oblique.origin[1]=50+i;const t=performance.now();await window.indexKernel.renderIndexedPlane(geometry,frames,oblique);if(i>=3)times.push(performance.now()-t);}
   output.push({case:'web-trilinear-oblique-full-resolution',pixels:600*450,angle:17,medianMs:median(times)});
   return {dimensions:dims,sourceMiB:slices.reduce((n,a)=>n+a.byteLength,0)/1048576,results:output,userAgent:navigator.userAgent};
  });
  for(const r of results.results.filter(x=>x.case==='exact-full-resolution'))assert.equal(r.maxDifference,0);
  results.pass=true;results.mobileBundleSHA256=crypto.createHash('sha256').update(fs.readFileSync(path.join(mobile,'viewer.bundle.js'))).digest('hex');
  results.notes=['Current PC, not weak laptop; microbenchmark, not total interactive latency.','Mobile renderer excludes annotations; includes LUT and Canvas publication.','Mobile oblique renderer uses nearest voxel; web reference uses trilinear interpolation. Timings are not equal-quality comparisons.','Direct prototype applies only to integer orthogonal single-layer planes; not arbitrary rotation, zoom, fractional positions or slab.','Generic timing includes cooperative yields. Cannot separate memory stalls from arithmetic by subtracting unrelated loops.'];
  const file=path.join(root,'tmp/cpu-investigation-20261122.json');fs.writeFileSync(file,JSON.stringify(results,null,2));console.log(JSON.stringify(results,null,2));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
