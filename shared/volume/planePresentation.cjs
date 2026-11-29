'use strict';
// Navigation can lead an asynchronous reslice. Draw each completed image with
// its own camera, never project the old flat image using the next plane's pose.
// Only the synchronous drawing call sees this camera; tools retain the latest
// navigation target before and after it. No extra image/canvas buffer is needed.
const guards=new WeakMap();
const copyCamera=camera=>camera&&typeof camera==='object'?Object.fromEntries(Object.entries(camera).map(([key,value])=>
  [key,Array.isArray(value)||ArrayBuffer.isView(value)?Array.from(value):value])):camera;
function registerPlanePresentation(engine,viewport,options){
  // Viewport.getRenderingEngine returns the cached implementation; services can
  // instead supply the public facade. Accept both shapes explicitly.
  const implementation=engine?._implementation||engine;
  if(typeof implementation?.renderViewportUsingCustomOrVtkPipeline!=='function')throw Error('Native plane presentation requires a rendering engine');
  let guard=guards.get(implementation);
  if(!guard){
    const entries=new Map(),originalPipeline=implementation.renderViewportUsingCustomOrVtkPipeline;
    const originalDraw=implementation.performVtkDrawCall;
    const enter=entry=>{
      const camera=entry.options.getCamera();if(!camera)return ()=>{};
      const target=copyCamera(entry.viewport.getCamera());
      entry.options.applying(true);
      try{entry.viewport.setCamera(camera);}catch(error){entry.options.applying(false);throw error;}
      return ()=>{try{entry.viewport.setCamera(target);}finally{entry.options.applying(false);}};
    };
    const pipeline=function(view,...args){
      const entry=entries.get(view.id);
      // Tiled GPU pixels have already been drawn by performVtkDrawCall.
      const restore=entry&&(this.contextPool||view.useCPURendering)?enter(entry):()=>{};
      try{return originalPipeline.call(this,view,...args);}finally{restore();}
    };
    const draw=typeof originalDraw==='function'?function(...args){
      const restores=[];
      try{for(const entry of entries.values())restores.push(enter(entry));return originalDraw.apply(this,args);}
      finally{for(const restore of restores.reverse())restore();}
    }:null;
    implementation.renderViewportUsingCustomOrVtkPipeline=pipeline;
    if(draw)implementation.performVtkDrawCall=draw;
    guard={entries,remove(){
      if(entries.size)return;
      if(implementation.renderViewportUsingCustomOrVtkPipeline===pipeline)implementation.renderViewportUsingCustomOrVtkPipeline=originalPipeline;
      if(draw&&implementation.performVtkDrawCall===draw)implementation.performVtkDrawCall=originalDraw;
      guards.delete(implementation);
    }};guards.set(implementation,guard);
  }
  const entry={viewport,options};guard.entries.set(viewport.id,entry);
  return ()=>{if(guard.entries.get(viewport.id)===entry)guard.entries.delete(viewport.id);guard.remove();};
}
module.exports={registerPlanePresentation,copyCamera};
