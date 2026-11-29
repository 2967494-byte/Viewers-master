'use strict';
const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const unit=a=>{const n=Math.hypot(...a);if(!Number.isFinite(n)||n<1e-8)throw Error('Invalid plane axis');return a.map(v=>v/n);};
const add=(a,b)=>a.map((v,i)=>v+b[i]);
const scale=(a,n)=>a.map(v=>v*n);
const axisForId={'mpr-axial':2,'mpr-coronal':1,'mpr-sagittal':0};
function world(m,ijk){return m.origin.map((v,k)=>v+ijk.reduce((s,n,i)=>s+n*m.spacing[i]*m.direction[i*3+k],0));}
function initialPlane(m,id,index=Math.floor((m.dimensions[axisForId[id]]-1)/2)){
  const axis=axisForId[id];if(axis===undefined)throw Error('Unknown native plane');
  index=Math.max(0,Math.min(m.dimensions[axis]-1,index));
  const a=i=>m.direction.slice(i*3,i*3+3),step=i=>scale(a(i),m.spacing[i]);
  const ijk=[0,0,0];ijk[axis]=index;
  if(axis!==2)ijk[2]=m.dimensions[2]-1;
  const horizontal=axis===0?1:0,vertical=axis===2?1:2;
  return {width:m.dimensions[horizontal],height:m.dimensions[vertical],origin:world(m,ijk),u:step(horizontal),v:scale(step(vertical),axis===2?1:-1)};
}
const BOX_EDGES=[[0,1],[2,3],[4,5],[6,7],[0,2],[1,3],[4,6],[5,7],[0,4],[1,5],[2,6],[3,7]];
function cameraPlane(m,camera,options){
  const normal=unit(camera.viewPlaneNormal),up=unit(camera.viewUp),row=unit(cross(scale(normal,-1),up));
  // column = -viewUp after projecting a numerical camera back to orthogonality.
  const col=scale(unit(cross(normal,row)), -1);
  const corners=[];for(const x of [0,m.dimensions[0]-1])for(const y of [0,m.dimensions[1]-1])for(const z of [0,m.dimensions[2]-1])corners.push(world(m,[x,y,z]));
  const d0=dot(camera.focalPoint,normal);
  const margin=Math.max(0,Number(options?.slabThickness)||0)/2+Math.max(...m.spacing);
  const cornerDots=corners.map(c=>dot(c,normal));
  const points=[];
  for(let i=0;i<corners.length;i++)if(Math.abs(cornerDots[i]-d0)<=margin)points.push(corners[i]);
  for(const [ia,ib] of BOX_EDGES){
    const a=corners[ia],b=corners[ib],da=cornerDots[ia],db=cornerDots[ib],denom=db-da;
    for(const target of [d0-margin,d0+margin]){
      if((da-target)*(db-target)<=0&&Math.abs(denom)>1e-9){
        const t=Math.max(0,Math.min(1,(target-da)/denom));
        points.push([a[0]+t*(b[0]-a[0]),a[1]+t*(b[1]-a[1]),a[2]+t*(b[2]-a[2])]);
      }
    }
  }
  const active=points.length?points:corners;
  const bounds=a=>{const values=active.map(p=>dot(p,a));return [Math.min(...values),Math.max(...values)];};
  const [minX,maxX]=bounds(row),[minY,maxY]=bounds(col),spacing=Math.min(...m.spacing);
  const width=Math.ceil((maxX-minX)/spacing-1e-6)+1,height=Math.ceil((maxY-minY)/spacing-1e-6)+1;
  if(width>4096||height>4096)throw Error('Native plane exceeds full-resolution output limit');
  return {width,height,origin:add(add(scale(row,minX),scale(col,minY)),scale(normal,d0)),u:scale(row,spacing),v:scale(col,spacing)};
}
function samePlane(a,b){
  if(!a||!b||a.width!==b.width||a.height!==b.height)return false;
  const near=(p,q)=>Math.hypot(...p.map((v,i)=>v-q[i]))<1e-4;
  // Compare physical far edges too: a tiny basis change accumulates over a
  // large image and must not suppress a real oblique-plane update.
  return near(a.origin,b.origin)&&near(add(a.origin,scale(a.u,a.width-1)),add(b.origin,scale(b.u,b.width-1)))&&
    near(add(a.origin,scale(a.v,a.height-1)),add(b.origin,scale(b.v,b.height-1)));
}
module.exports={axisForId,initialPlane,cameraPlane,samePlane,world,dot};
