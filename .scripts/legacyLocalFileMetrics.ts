import fs from 'node:fs';
import type { ServerResponse } from 'node:http';
import { legacyDiagnostic } from './legacyNativeDiagnostics';
const stats={started:0,finished:0,cancelled:0,errors:0,active:0,bytes:0,firstChunkMs:0,firstChunkMaxMs:0,streamMs:0,streamMaxMs:0,responseMs:0,responseMaxMs:0};
/** Metadata only. Streaming timings include client backpressure, not pure disk latency. */
export function serveMeasuredLocalImage(file:string,res:ServerResponse) {
  const start=Date.now();let first=true,settled=false;
  const stream=fs.createReadStream(file);
  stats.started++;stats.active++;
  const complete=()=>{
    if(settled)return;settled=true;stats.active--;
    if(res.writableFinished){const ms=Date.now()-start;stats.finished++;stats.responseMs+=ms;stats.responseMaxMs=Math.max(stats.responseMaxMs,ms);}
    else stats.cancelled++;
    // Closing a view must also close any native file stream blocked on its socket.
    stream.destroy();
    if((stats.finished+stats.cancelled)%16===0 || !stats.active)legacyDiagnostic('local-image-io',{...stats});
  };
  stream.on('data',chunk=>{
    if(first){first=false;const ms=Date.now()-start;stats.firstChunkMs+=ms;stats.firstChunkMaxMs=Math.max(stats.firstChunkMaxMs,ms);}
    stats.bytes+=chunk.length;
  });
  stream.on('end',()=>{const ms=Date.now()-start;stats.streamMs+=ms;stats.streamMaxMs=Math.max(stats.streamMaxMs,ms);});
  stream.on('error',()=>{stats.errors++;res.destroy();complete();});
  res.once('finish',complete);res.once('close',complete);
  stream.pipe(res);
}
