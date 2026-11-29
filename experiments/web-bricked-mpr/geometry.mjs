export const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
export const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
export function rotate(v,angles){
 let [x,y,z]=v;
 for(const [axis,a] of angles.map((d,i)=>[i,d*Math.PI/180])){
  const c=Math.cos(a),s=Math.sin(a);
  if(axis===0)[y,z]=[c*y-s*z,s*y+c*z];
  if(axis===1)[x,z]=[c*x+s*z,-s*x+c*z];
  if(axis===2)[x,y]=[c*x-s*y,s*x+c*y];
 }
 return [x,y,z];
}
export function frames(angles){return [[[1,0,0],[0,-1,0]],[[1,0,0],[0,0,1]],[[0,1,0],[0,0,1]]].map(([r,u])=>{
 r=rotate(r,angles);u=rotate(u,angles);return {r,u,n:cross(r,u)};
});}
/** Conservative plane/brick intersection, with a one-voxel interpolation halo. */
export function requiredBricks(manifest,center,planes){
 const {dimensions:d,spacing:s,brickSize:b,grid:g}=manifest,result=[];
 for(let z=0;z<g[2];z++)for(let y=0;y<g[1];y++)for(let x=0;x<g[0];x++){
  const coord=[x,y,z],lo=coord.map((v,i)=>Math.max(0,v*b-1)*s[i]),hi=coord.map((v,i)=>Math.min(d[i]-1,(v+1)*b)*s[i]);
  const middle=lo.map((v,i)=>(v+hi[i])/2),half=lo.map((v,i)=>(hi[i]-v)/2);
  if(planes.some(p=>Math.abs(dot(p.n,middle.map((v,i)=>v-center[i])))<=dot(p.n.map(Math.abs),half)+1e-5)){
   result.push({id:x+g[0]*(y+g[1]*z),coord,distance:Math.hypot(...middle.map((v,i)=>v-center[i]))});
  }
 }
 return result.sort((a,b)=>a.distance-b.distance);
}
