'use strict';
// One native calculation globally; at most one queued update per viewport.
// Replaced/obsolete work resolves without publishing stale pixels.
function createLatestPlaneQueue({calculate,close=async()=>{},maxKeys=3,priority=()=>0,onCancel=null,roundRobin=false}){
  const pending=new Map(),versions=new Map(),servedOrder=new Map();
  let running=false,disposed=false,activeKey=null,serveTick=0;
  async function drain(){
    if(running||disposed)return;running=true;
    try{while(pending.size&&!disposed){
      const [key,item]=[...pending.entries()].sort((a,b)=>{
        const diff=priority(b[0])-priority(a[0]);
        if(diff!==0||!roundRobin)return diff;
        return (servedOrder.get(a[0])||0)-(servedOrder.get(b[0])||0);
      })[0];
      pending.delete(key);
      activeKey=key;
      servedOrder.set(key,++serveTick);
      try{const value=await calculate(item.input);item.resolve(disposed||versions.get(key)!==item.version?{stale:true}:{stale:false,value});}
      catch(error){if(disposed||versions.get(key)!==item.version)item.resolve({stale:true});else item.reject(error);}
      finally{activeKey=null;}
    }}finally{running=false;}
  }
  return {
    request(key,input){
      if(disposed)return Promise.reject(Error('Plane queue closed'));
      if(!versions.has(key)&&versions.size>=maxKeys)return Promise.reject(Error('Too many plane viewports'));
      const version=(versions.get(key)||0)+1;versions.set(key,version);
      pending.get(key)?.resolve({stale:true});
      if(activeKey===key&&onCancel)try{onCancel(key);}catch{}
      const result=new Promise((resolve,reject)=>pending.set(key,{input,resolve,reject,version}));void drain();return result;
    },
    cancel(key){
      if(disposed)return;
      versions.set(key,(versions.get(key)||0)+1);
      pending.get(key)?.resolve({stale:true});
      pending.delete(key);
      if(activeKey===key&&onCancel)try{onCancel(key);}catch{}
    },
    async close(){if(disposed)return;disposed=true;for(const item of pending.values())item.resolve({stale:true});pending.clear();await close();},
    get state(){return {running,pending:pending.size,closed:disposed};},
  };
}
// MPR interaction must make progress even when input arrives faster than a
// full-resolution plane can be calculated. Keep one latest target behind the
// running calculation, but publish each completed frame before starting it.
// Publication is serialized too: setStack must never overlap for one viewport.
function createProgressivePlanePump({calculate,publish,isCurrent=()=>true,onError=()=>{},onIdle=()=>{},pipeline=false}){
  if(!pipeline){
    let running=false,pending=null;
    async function drain(){
      if(running)return;running=true;
      try{while(pending&&isCurrent()){
        const input=pending;pending=null;
        try{const result=await calculate(input);if(isCurrent())await publish(input,result);}
        catch(error){if(isCurrent())onError(error);}
      }}finally{running=false;if(!isCurrent())pending=null;else onIdle();}
    }
    return {request(input){pending=input;void drain();},get busy(){return running||!!pending;}};
  }
  let running=false,pending=null,active=null,publishing=0,publishTail=Promise.resolve();
  const notifyIdle=()=>{if(!running&&!pending&&publishing===0&&isCurrent())onIdle();};
  async function drain(){
    if(running)return;running=true;
    try{while(pending&&isCurrent()){
      const input=pending;pending=null;active=input;
      try{
        const result=await calculate(input);
        if(!isCurrent())break;
        if(result?.stale)continue;
        publishing++;
        publishTail=publishTail.catch(()=>{}).then(async()=>{
          try{if(isCurrent())await publish(input,result);}
          catch(error){if(isCurrent())onError(error);}
          finally{publishing--;notifyIdle();}
        });
      }catch(error){if(isCurrent())onError(error);}
      finally{active=null;}
    }}finally{running=false;if(!isCurrent())pending=null;else notifyIdle();}
  }
  return {request(input){pending=input;void drain();},get busy(){return running||!!pending||publishing>0;},get active(){return active;}};
}
module.exports={createLatestPlaneQueue,createProgressivePlanePump};
