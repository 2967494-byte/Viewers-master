'use strict';
// Bounded slice preparation queue. Supports strict order (default) and
// out-of-order completion up to 6 in-flight items so slow requests do not
// stall downstream decoding/transfer while keeping memory strictly bounded.
async function prepareCpuSlices({order,limit=2,unordered=false,signal,load,consume,completed=()=>{},queues=()=>{}}){
  limit=Math.max(1,Math.min(6,Math.floor(limit)||1));
  const pending=new Map();let cursor=0,peak=0,abortedReject;
  const aborted=new Promise((_,reject)=>{abortedReject=reject;});aborted.catch(()=>{});
  const abortError=()=>new DOMException('Cancelled','AbortError');
  const cancel=()=>{for(const h of pending.values())try{h.cancel?.();}catch{};abortedReject(abortError());};
  const report=()=>{peak=Math.max(peak,pending.size);queues(pending.size,peak);};
  const fill=()=>{while(cursor<order.length&&pending.size<limit&&!signal.aborted){
    const index=order[cursor++];let handle;
    try{handle=load(index);}catch(error){handle={promise:Promise.reject(error)};}
    const settled=Promise.resolve(handle.promise).then(value=>({index,value}),error=>({index,error}));
    pending.set(index,{...handle,settled});report();
  }};
  signal.addEventListener('abort',cancel,{once:true});
  try{
    if(signal.aborted)throw abortError();fill();let count=0;
    if(unordered){
      while(count<order.length){
        if(signal.aborted)throw abortError();
        const result=await Promise.race([...[...pending.values()].map(h=>h.settled),aborted]);
        const handle=pending.get(result.index);
        if(result.error)throw result.error;
        try{await Promise.race([Promise.resolve().then(()=>consume(result.index,result.value)),aborted]);}
        finally{handle?.dispose?.();pending.delete(result.index);report();}
        if(signal.aborted)throw abortError();completed(++count,result.index);fill();
      }
    }else{
      for(const index of order){
        if(signal.aborted)throw abortError();
        const handle=pending.get(index),result=await Promise.race([handle.settled,aborted]);
        if(result.error)throw result.error;
        try{await Promise.race([Promise.resolve().then(()=>consume(index,result.value)),aborted]);}
        finally{handle.dispose?.();pending.delete(index);report();}
        if(signal.aborted)throw abortError();completed(++count,index);fill();
      }
    }
    return {loaded:order.length,peakInFlight:peak};
  }finally{
    signal.removeEventListener('abort',cancel);
    for(const handle of pending.values()){
      try{handle.cancel?.();}catch{}
      void handle.settled.then(()=>{try{handle.dispose?.();}catch{}});
    }
    pending.clear();report();
  }
}
module.exports={prepareCpuSlices};