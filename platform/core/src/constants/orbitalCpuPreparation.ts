export const CPU_PREPARATION_EVENT='orbital:cpu-preparation';
const CHECKPOINT='orbital:cpu-preparation:last:v1';
const phases=['geometry','fetch','decode','copy','transfer','cleanup','ready','error','cancelled','closed'] as const;
type Phase=typeof phases[number];
type State='preparing'|'ready'|'error'|'cancelled'|'closed';
const round=(v:number)=>Number.isFinite(v)?Math.max(0,Math.min(1024**4,Math.round(v))):0;
export const CPU_TIMINGS=['pipelineWaitMs','fetchMs','decoderWaitMs','decodeMs','copyMs','transferMs','cleanupMs','yieldMs'] as const;
type Timing=typeof CPU_TIMINGS[number];
const UNFINISHED='orbital:cpu-preparation:unfinished:v1';
// A prior unfinished entry may belong to another tab; it is evidence of a
// preparation in progress, never proof that a process crashed.
export function getUnfinishedCpuPreparation(){try{return JSON.parse(localStorage.getItem(UNFINISHED)||'null');}catch{return null;}}
function retainUnfinished(){try{
 const old=JSON.parse(localStorage.getItem(CHECKPOINT)||'null');
 if(old?.version!==1||old.state!=='preparing'||!phases.includes(old.phase)||Date.now()-old.at>86400000)return;
 const safe:any={version:1,state:'preparing',phase:old.phase};
 for(const key of ['at','loaded','total','frame','lastCompletedFrame','elapsedMs','sourceBytes'])safe[key]=round(old[key]);
 localStorage.setItem(UNFINISHED,JSON.stringify(safe));
}catch{}}
let active:CpuPreparationDiagnostics|null=null;
export const getCpuPreparationDiagnostics=()=>active;
export class CpuPreparationDiagnostics{
  readonly started=performance.now();
  readonly totals=Object.fromEntries(CPU_TIMINGS.map(k=>[k,0])) as Record<Timing,number>;
  state:State='preparing';phase:Phase='geometry';loaded=0;total=0;frame=0;lastCompletedFrame=0;
  sourceBytes=0;temporaryBytes=0;temporaryPeakBytes=0;inFlight=0;peakInFlight=0;lookahead=1;budgetMiB=0;
  fetchedBytes=0;decoded=0;failures=0;errorCode='none';lastProgressAt=this.started;
  private duration:number|null=null;
  private elapsed(){return round(this.duration??performance.now()-this.started);}
  private notified=-Infinity;private saved=-Infinity;private rate=0;private rateAt=this.started;private rateCount=0;
  private recent:any[]=[];private live:(()=>any)|null=null;private lastRuntime:any=null;
  constructor(){retainUnfinished();active=this;this.checkpoint(true);this.notify(true);}
  setLive(getter:(()=>any)|null){if(!getter&&this.live)this.lastRuntime=this.readRuntime();this.live=getter;}
  setup(total:number,budgetMiB:number,lookahead:number){this.total=total;this.budgetMiB=budgetMiB;this.lookahead=lookahead;this.notify(true);}
  stage(phase:Phase,frame=this.frame){if(this.state!=='preparing')return;this.phase=phase;this.frame=frame;this.event(phase,frame);this.notify();}
  timing(key:Timing,ms:number){this.totals[key]+=Math.max(0,Number.isFinite(ms)?ms:0);}
  event(phase:Phase,frame:number,bytes=0,durationMs=0){this.recent.push({atMs:round(performance.now()-this.started),phase,frame:round(frame),bytes:round(bytes),durationMs:round(durationMs)});if(this.recent.length>16)this.recent.shift();}
  queues(count:number,peak:number){this.inFlight=count;this.peakInFlight=Math.max(this.peakInFlight,peak);}
  temporary(bytes:number){this.temporaryBytes=Math.max(0,bytes);this.temporaryPeakBytes=Math.max(this.temporaryPeakBytes,this.temporaryBytes);}
  completed(frame:number,bytes:number){
    this.loaded++;this.sourceBytes+=bytes;this.lastCompletedFrame=frame;this.lastProgressAt=performance.now();
    const elapsed=this.lastProgressAt-this.rateAt;
    if(elapsed>=1000){const rate=(this.loaded-this.rateCount)*1000/elapsed;this.rate=this.rate?this.rate*.7+rate*.3:rate;this.rateAt=this.lastProgressAt;this.rateCount=this.loaded;}
    this.checkpoint();this.notify();
  }
  etaSeconds(){if(this.loaded<8||performance.now()-this.started<3000||!this.rate||performance.now()-this.lastProgressAt>10000)return null;return Math.ceil((this.total-this.loaded)/this.rate);}
  ui(){return {state:this.state,phase:this.phase,loaded:this.loaded,total:this.total,etaSeconds:this.etaSeconds(),elapsedMs:this.elapsed()};}
  ready(){this.duration=performance.now()-this.started;this.state='ready';this.phase='ready';this.event('ready',this.lastCompletedFrame);this.checkpoint(true);this.notify(true);}
  fail(error:any,code?:string){
    if(['closed','cancelled','error'].includes(this.state))return;
    this.duration??=performance.now()-this.started;const abort=error?.name==='AbortError';this.state=abort?'cancelled':'error';this.phase=abort?'cancelled':'error';this.failures+=abort?0:1;
    this.errorCode=abort?'abort':code||(/memory|alloc/i.test(error?.name||'')?'memory':'other');
    this.event(this.phase,this.frame);this.checkpoint(true);this.notify(true);
  }
  close(){if(this.state==='preparing')this.fail({name:'AbortError'});else if(this.state==='ready'){this.state='closed';this.phase='closed';this.checkpoint(true);this.notify(true);}this.setLive(null);}
  private notify(force=false){if(!force&&performance.now()-this.notified<150)return;this.notified=performance.now();window.dispatchEvent(new CustomEvent(CPU_PREPARATION_EVENT,{detail:this.ui()}));}
  private checkpoint(force=false){
    if(!force&&performance.now()-this.saved<5000)return;
    this.saved=performance.now();try{localStorage.setItem(CHECKPOINT,JSON.stringify({version:1,at:Date.now(),state:this.state,phase:this.phase,loaded:this.loaded,total:this.total,frame:this.frame,lastCompletedFrame:this.lastCompletedFrame,elapsedMs:this.elapsed(),sourceBytes:this.sourceBytes,errorCode:this.errorCode}));}catch{}
    // Optional reporting is scheduled independently of load/worker promises.
    window.dispatchEvent(new Event('orbital:cpu-diagnostic-checkpoint'));
  }
  private readRuntime(){try{const r=this.live?.();if(!r)return this.lastRuntime;const result:any={};for(const k of ['requested','calculated','published','renderEvents','inFlight','queued','workerMs','requestAgeMs','heapUsedBytes','heapLimitBytes'])if(typeof r[k]==='number')result[k]=round(r[k]);return result;}catch{return this.lastRuntime;}}
  snapshot(){return {version:1,state:this.state,phase:this.phase,elapsedMs:this.elapsed(),loaded:this.loaded,total:this.total,frame:this.frame,lastCompletedFrame:this.lastCompletedFrame,sourceBytes:round(this.sourceBytes),temporaryBytes:round(this.temporaryBytes),temporaryPeakBytes:round(this.temporaryPeakBytes),inFlight:this.inFlight,peakInFlight:this.peakInFlight,lookahead:this.lookahead,budgetMiB:this.budgetMiB,fetchedBytes:round(this.fetchedBytes),decoded:this.decoded,failures:this.failures,errorCode:this.errorCode,timings:Object.fromEntries(Object.entries(this.totals).map(([k,v])=>[k,round(v)])),recent:this.recent.slice(),runtime:this.readRuntime()};}
}
