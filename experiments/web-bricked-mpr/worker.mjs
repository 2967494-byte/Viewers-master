const controllers=new Map();
self.onmessage=async({data})=>{
 if(data.cancel){controllers.get(data.token)?.abort();return;}
 const controller=new AbortController();controllers.set(data.token,controller);
 try{
  const response=await fetch(new URL('./brick?id='+data.id,import.meta.url),{signal:controller.signal});if(!response.ok)throw Error('HTTP '+response.status);
  const packed=await response.arrayBuffer();
  const raw=await new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  if(raw.byteLength!==32**3*2)throw Error('Invalid brick length');
  if(controller.signal.aborted)throw new DOMException('Cancelled','AbortError');
  self.postMessage({token:data.token,raw,bytes:packed.byteLength},[raw]);
 }catch(error){self.postMessage({token:data.token,error:String(error),aborted:controller.signal.aborted});}
 finally{controllers.delete(data.token);}
};
