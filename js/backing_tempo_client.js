import { tempoAnalysisSamples } from './backing_tempo.js?v=2';

const cancelled=()=>new DOMException('Tempo detection cancelled.','AbortError');
function check(signal){if(signal?.aborted)throw cancelled();}
export async function detectAudioTempo(buffer,signal){
  check(signal);
  const data=tempoAnalysisSamples(buffer);
  check(signal);
  return new Promise((resolve,reject)=>{
    let worker;
    try{worker=new Worker(new URL('./backing_tempo_worker.js?v=2',import.meta.url),{type:'module'});}
    catch(error){reject(error);return;}
    let timer,settled=false;
    function finish(error,value){
      if(settled)return;settled=true;
      worker.terminate();clearTimeout(timer);signal?.removeEventListener('abort',abort);
      if(error)reject(error);else resolve(value);
    }
    const abort=()=>finish(cancelled());
    signal?.addEventListener('abort',abort,{once:true});
    worker.onmessage=({data:result})=>result.error?finish(Error(result.error)):finish(null,result);
    worker.onerror=event=>finish(Error(event.message||'Tempo detector unavailable.'));
    timer=setTimeout(()=>finish(Error('Tempo analysis timed out.')),90000);
    try{worker.postMessage(data,[data.samples.buffer]);}
    catch(error){finish(error);}
  });
}
export async function detectFileTempo(file,signal){
  check(signal);
  const Offline=globalThis.OfflineAudioContext||globalThis.webkitOfflineAudioContext;
  if(!Offline)throw Error('Audio decoding is not available.');
  // Decode a lower-rate analysis copy so large files do not consume the full
  // playback buffer twice. The original uploaded file remains untouched.
  const ctx=new Offline(1,1,12000);
  const bytes=await file.arrayBuffer();check(signal);
  const decoded=await ctx.decodeAudioData(bytes);check(signal);
  return detectAudioTempo(decoded,signal);
}
export function tempoDetectionMessage(result){
  if(!Number.isFinite(result?.bpm))return 'No reliable tempo detected. Enter BPM manually.';
  return 'Estimated '+(Number.isInteger(result.bpm)?String(result.bpm):result.bpm.toFixed(2))+' BPM'+(result.confidence==='low'?' · verify the beat (half/double tempo possible).':'.');
}
