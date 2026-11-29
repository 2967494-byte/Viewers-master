/** Pack a source box without allocating one TypedArray view per narrow row. */
export function copyBrick(frames:any[], dimensions:number[], origin:number[], size:number[], staging:Float32Array|Uint16Array, scaling:Float32Array, integer=false, brickVolume?:any) {
  if (brickVolume) return brickVolume.copyBox(origin, size, staging, scaling, integer);
  const [bx,by,bz]=origin,[nx,ny,nz]=size,stride=dimensions[0];
  const scaleStride=integer?4:2;
  let at=0;
  for(let z=0;z<nz;z++){
    const f=frames[bz+z];if(!f)throw new RangeError('Часть исходных срезов ещё не загружена');
    const source=f.pixels;
    if(nx<=16){
      // Sagittal boxes contain thousands of very short, widely spaced rows.
      // Direct gathering avoids subarray allocation and set() dispatch per row.
      for(let y=0,from=by*stride+bx;y<ny;y++,from+=stride)
        for(let x=0;x<nx;x++)staging[at++]=source[from+x];
    }else{
      for(let y=0,from=by*stride+bx;y<ny;y++,from+=stride){staging.set(source.subarray(from,from+nx),at);at+=nx;}
    }
    scaling[z*scaleStride]=f.slope;scaling[z*scaleStride+1]=f.intercept;
    if(integer){scaling[z*4+2]=source instanceof Int16Array||source instanceof Int8Array?1:0;scaling[z*4+3]=0;}
  }
  return at;
}
