// A/B only: retain existing source cleanup and all rendering code, restore the
// previous worker count and absence of a separate pre-parse decode queue.
module.exports=function(source){
 if(this.resourcePath.endsWith('orbitalDecodeBudget.ts'))return `
 export function getOrbitalDecodeBudget(device = typeof navigator === 'undefined' ? {} : navigator, configuredWorkers = 3) {
 const constrained=(device.deviceMemory>0&&device.deviceMemory<=4)||(device.hardwareConcurrency>0&&device.hardwareConcurrency<=4);
 return {decoders:Math.min(Math.max((device.hardwareConcurrency||2)-1,1),configuredWorkers),pipelines:constrained?2:4,constrained};
 }`;
 const anchor='const runDecodeTask = createBoundedImageTasks(() => imageBudget().decoders);';
 if(!source.includes(anchor))throw Error('Decode control source changed');
 return source.replace(anchor,`const runDecodeTask = Object.assign(async task => task(), {getStats:()=>({active:0,queued:0,peakActive:0,completed:0,cancelled:0})});`);
};
