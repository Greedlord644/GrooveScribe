import { estimateTempo } from './backing_tempo.js?v=2';
self.onmessage=({data})=>{
  try{self.postMessage(estimateTempo(data.samples,data.sampleRate));}
  catch(error){self.postMessage({error:String(error.message||error)});}
};
