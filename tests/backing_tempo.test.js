import { describe,expect,it } from 'vitest';
import { estimateTempo,tempoAnalysisSamples,roundDetectedTempo } from '../js/backing_tempo.js';
import { tempoDetectionMessage,detectAudioTempo,detectFileTempo } from '../js/backing_tempo_client.js';

// Non-musical synthetic transient fixture. No recordings are distributed
// with the repository or used as test artifacts.
function clickFixture(bpm,seconds=65,rate=12000){
  const samples=new Float32Array(rate*seconds);
  for(let t=.12,beat=0;t<seconds;t+=60/bpm,beat++){
    const start=Math.round(t*rate);
    for(let n=0;n<200&&start+n<samples.length;n++)
      samples[start+n]=(beat%4===0?.8:.4)*Math.exp(-n/45)*Math.sin(2*Math.PI*320*n/rate);
  }
  return samples;
}
describe('local BPM estimation',()=>{
  it('rounds detected tempos within 0.10 BPM to whole numbers, preserving larger deviations',()=>{
    for(const [measured,expected] of [[140.1,140],[139.9,140],[145.01,145],[139.89,139.89],[140.11,140.11],[103.15,103.15],[72.5,72.5]])expect(roundDetectedTempo(measured)).toBe(expected);
    expect(tempoDetectionMessage({bpm:140,confidence:'high'})).toBe('Estimated 140 BPM.');
    expect(tempoDetectionMessage({bpm:103.15,confidence:'high'})).toBe('Estimated 103.15 BPM.');
  });
  it('finds fractional BPM without rounding the song to an integer',()=>{
    const result=estimateTempo(clickFixture(103.15),12000);
    expect(result.bpm).toBeCloseTo(103.15,2);
    expect(result.confidence).toBe('high');
  });
  it('handles slow and fast pulses rather than always selecting 145',()=>{
    expect(estimateTempo(clickFixture(72.5),12000).bpm).toBeCloseTo(72.5,2);
    expect(estimateTempo(clickFixture(145),12000).bpm).toBeCloseTo(145,2);
  });
  it('does not make up tempo for silent or very short recordings',()=>{
    expect(estimateTempo(new Float32Array(120000),12000).bpm).toBe(null);
    expect(estimateTempo(clickFixture(119,3),12000).bpm).toBe(null);
    expect(tempoDetectionMessage({bpm:null})).toBe('No reliable tempo detected. Enter BPM manually.');
  });
  it('copies a downsampled analysis buffer without altering the input',()=>{
    const original=new Float32Array([1,1,1,1,0,0,0,0]);
    const result=tempoAnalysisSamples({sampleRate:48000,length:8,numberOfChannels:1,getChannelData:()=>original});
    expect(result.sampleRate).toBe(12000);
    expect(Array.from(result.samples)).toEqual([1,0]);
    expect(Array.from(original)).toEqual([1,1,1,1,0,0,0,0]);
  });
  it('decodes an uploaded file and reports a worker estimate; aborts stale jobs',async()=>{
    const originalWorker=globalThis.Worker,originalOffline=globalThis.OfflineAudioContext;
    let lastWorker;
    const source={sampleRate:12000,length:8,numberOfChannels:1,getChannelData:()=>new Float32Array(8)};
    globalThis.OfflineAudioContext=class { async decodeAudioData(bytes){expect(bytes.byteLength).toBe(8);return source;} };
    globalThis.Worker=class {
      constructor(){lastWorker=this;}
      postMessage(data){expect(data.sampleRate).toBe(12000);queueMicrotask(()=>this.onmessage?.({data:{bpm:103.15,confidence:'high'}}));}
      terminate(){this.terminated=true;}
    };
    try{
      expect(await detectFileTempo({arrayBuffer:async()=>new ArrayBuffer(8)})).toEqual({bpm:103.15,confidence:'high'});
      expect(lastWorker.terminated).toBe(true);
      const controller=new AbortController();
      const p=detectAudioTempo(source,controller.signal);
      controller.abort();
      let error;try{await p;}catch(e){error=e;}
      expect(error.name).toBe('AbortError');
      expect(lastWorker.terminated).toBe(true);
    }finally{
      if(originalWorker===undefined)delete globalThis.Worker;else globalThis.Worker=originalWorker;
      if(originalOffline===undefined)delete globalThis.OfflineAudioContext;else globalThis.OfflineAudioContext=originalOffline;
    }
  });
});
