'use strict';
// Split output rows, not depth samples: each pixel retains the complete slab,
// its projection and original sampling step. The native per-job bound remains.
async function calculatePlaneTiles(input,calculate,{isCurrent=()=>true,onProgress=()=>{},maxSamples=8000000}={}){
  const {width,height,slab=1,origin,v}=input;
  if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width>4096||height>4096||
    !Number.isInteger(slab)||slab<1||slab>512)throw Error('Некорректный размер среза или толщина слоя');
  const rows=Math.max(1,Math.min(height,Math.floor(maxSamples/(width*slab))));
  let pixels;
  onProgress(0,height);
  for(let y=0;y<height;y+=rows){
    if(!isCurrent())return null;
    const count=Math.min(rows,height-y);
    const result=await calculate({...input,height:count,origin:origin.map((p,i)=>p+y*v[i])});
    if(!isCurrent())return null;
    if(result.width!==width||result.height!==count||!(result.pixels instanceof Float32Array)||result.pixels.length!==width*count)
      throw Error('Неполные данные среза');
    if(count===height){onProgress(height,height);return result;}
    if(!pixels)pixels=new Float32Array(width*height);
    pixels.set(result.pixels,y*width);onProgress(y+count,height);
  }
  return {width,height,pixels};
}
module.exports={calculatePlaneTiles};
