// Local, stereo-linked gated RMS normalization with gentle slow level
// compression (not an EBU LUFS measurement). No upload, no changes to the
// original file. Operates on a freshly decoded PCM buffer.
const db = x => 20 * Math.log10(Math.max(1e-9, x));
const amp = x => Math.pow(10,x/20);
const clamp = (x,lo,hi) => Math.min(hi,Math.max(lo,x));
export function softPeak(v) {
  const a=Math.abs(v), knee=.77, ceiling=.91;
  return a<=knee ? v : Math.sign(v)*(knee+(ceiling-knee)*Math.tanh((a-knee)/(ceiling-knee)));
}
export function normalizeMusic(source) {
  const channels=Array.from({length:Math.min(2,source.numberOfChannels)},(_,c)=>source.getChannelData(c));
  const stride=Math.max(1,Math.round(source.sampleRate*.25));
  const n=Math.ceil(source.length/stride), powers=new Float64Array(n);
  let peakPower=0;
  for(let i=0;i<n;i++){
    const start=i*stride,end=Math.min(source.length,start+stride);
    let sum=0;
    for(const ch of channels) for(let j=start;j<end;j++) sum+=ch[j]*ch[j];
    powers[i]=sum/((end-start)*channels.length); peakPower=Math.max(peakPower,powers[i]);
  }
  const gate=Math.max(amp(-58)**2, peakPower*amp(-25)**2);
  let sum=0,count=0;
  for(const power of powers) if(power>=gate){sum+=power;count++;}
  if (!count) return {buffer:source,gainDb:0};
  const reference=db(Math.sqrt(sum/count));
  const baseDb=clamp(-16-reference,-24,24);
  // Reduce louder sections more than quieter ones without boosting silence.
  // Interpolation (and slow smoothing) avoids audible gain steps/pumping.
  const gains=new Float64Array(n);
  let smooth=baseDb;
  for(let i=0;i<n;i++){
    const local=db(Math.sqrt((powers[Math.max(0,i-1)]+2*powers[i]+powers[Math.min(n-1,i+1)])/4))+baseDb;
    const reduce=Math.max(0,local+17)*.58;
    const lift=powers[i]>=gate && local>-30 ? Math.min(2,Math.max(0,-20-local)*.25):0;
    const target=baseDb-reduce+lift;
    smooth+=(target-smooth)*(target<smooth?.65:.28);
    gains[i]=amp(smooth);
  }
  for(const ch of channels) for(let i=0;i<n;i++){
    const start=i*stride,end=Math.min(source.length,start+stride);
    const a=gains[Math.max(0,i-1)], b=gains[i];
    for(let j=start;j<end;j++) ch[j]=softPeak(ch[j]*(a+(b-a)*(j-start)/Math.max(1,end-start)));
  }
  return {buffer:source,gainDb:baseDb};
}
