// Local tempo estimation from rhythmic onsets. No audio leaves the browser.
// Estimate the pulse over the full recording and refine its subdivision
// frequencies; this avoids rounding a steady 103.15 BPM song to 103 BPM.
const FFT_SIZE=1024, TARGET_RATE=12000, MAX_SECONDS=600;

function fftPlan(n){
  const rev=new Uint32Array(n),cos=new Float64Array(n/2),sin=new Float64Array(n/2);
  for(let i=1,j=0;i<n;i++){
    let bit=n>>1;while(j&bit){j^=bit;bit>>=1;}j^=bit;rev[i]=j;
  }
  for(let i=0;i<n/2;i++){const a=2*Math.PI*i/n;cos[i]=Math.cos(a);sin[i]=-Math.sin(a);}
  return {n,rev,cos,sin};
}
function fftInPlace(re,im,{n,cos,sin}){
  for(let size=2;size<=n;size*=2){
    const half=size/2,stride=n/size;
    for(let start=0;start<n;start+=size)for(let j=0;j<half;j++){
      const a=start+j,b=a+half,c=cos[j*stride],s=sin[j*stride];
      const tr=re[b]*c-im[b]*s,ti=re[b]*s+im[b]*c;
      re[b]=re[a]-tr;im[b]=im[a]-ti;re[a]+=tr;im[a]+=ti;
    }
  }
}
// AudioBuffers may have been decoded for playback at 44.1/48 kHz. Average
// into a smaller analysis-only mono buffer without modifying the source.
export function tempoAnalysisSamples(buffer){
  const sourceRate=buffer.sampleRate,rate=Math.min(TARGET_RATE,sourceRate);
  const step=sourceRate/rate,length=Math.min(Math.floor(buffer.length/step),Math.floor(MAX_SECONDS*rate));
  const channels=Array.from({length:Math.min(2,buffer.numberOfChannels)},(_,c)=>buffer.getChannelData(c));
  const samples=new Float32Array(length);
  for(let i=0;i<length;i++){
    const a=Math.floor(i*step),b=Math.max(a+1,Math.floor((i+1)*step));
    let sum=0;
    for(const ch of channels)for(let j=a;j<b&&j<ch.length;j++)sum+=ch[j];
    samples[i]=sum/((b-a)*channels.length);
  }
  return {samples,sampleRate:rate};
}

function onsetBands(samples,rate){
  const n=FFT_SIZE,hop=Math.max(1,Math.round(rate*.01)),frameRate=rate/hop;
  const count=Math.floor(samples.length/hop),plan=fftPlan(n);
  const re=new Float64Array(n),im=new Float64Array(n),prev=new Float64Array(n/2);
  const hann=Float64Array.from({length:n},(_,i)=>.5-.5*Math.cos(2*Math.PI*i/n));
  const bands=[30,140,400,1500,5000,rate/2+1];
  const bins=new Int8Array(n/2);bins.fill(-1);
  const counts=new Uint16Array(5);
  for(let k=1;k<n/2;k++){
    const f=k*rate/n,band=bands.findIndex((lo,i)=>i<bands.length-1&&f>=lo&&f<bands[i+1]);
    bins[k]=band;if(band>=0)counts[band]++;
  }
  const flux=Array.from({length:5},()=>new Float32Array(count));
  for(let frame=0;frame<count;frame++){
    const start=frame*hop-(n>>1);
    for(let i=0;i<n;i++){re[plan.rev[i]]=(samples[start+i]||0)*hann[i];im[plan.rev[i]]=0;}
    fftInPlace(re,im,plan);
    for(let k=1;k<n/2;k++){
      const band=bins[k];if(band<0)continue;
      const mag=Math.log1p(12*Math.hypot(re[k],im[k]));
      const delta=mag-prev[k];if(delta>0&&frame>0)flux[band][frame]+=delta/Math.max(1,counts[band]);
      prev[k]=mag;
    }
  }
  const combined=new Float64Array(count),low=new Float64Array(count);
  for(let b=0;b<flux.length;b++){
    const row=flux[b],sorted=Array.from(row).sort((a,b)=>a-b);
    const scale=sorted[Math.floor(sorted.length*.9)]||sorted[Math.floor(sorted.length*.98)]||sorted[sorted.length-1]||0;
    if(scale<1e-8)continue;
    for(let i=0;i<count;i++){
      const v=Math.min(8,row[i]/scale);
      combined[i]+=v;
      if(b<2)low[i]+=v*(b===0?1:.5);
    }
  }
  return {combined,low,frameRate};
}
function spectrum(signal,frameRate){
  let n=1;while(n<signal.length*4)n*=2;
  const plan=fftPlan(n),re=new Float64Array(n),im=new Float64Array(n);
  let sum=0;
  for(let i=0;i<signal.length;i++){
    const w=.35+.65*(.5-.5*Math.cos(2*Math.PI*i/Math.max(1,signal.length-1)));
    const value=signal[i]*w;re[plan.rev[i]]=value;sum+=value;
  }
  fftInPlace(re,im,plan);
  const end=Math.min(n/2,Math.ceil(45*n/frameRate)+2),mag=new Float64Array(end);
  if(sum>0)for(let k=0;k<end;k++)mag[k]=Math.hypot(re[k],im[k])/sum;
  return {mag,frequencyStep:frameRate/n,sum};
}
function at(spec,f){
  const i=f/spec.frequencyStep,j=Math.floor(i);
  if(j<0||j+1>=spec.mag.length)return 0;
  const x=i-j;return spec.mag[j]*(1-x)+spec.mag[j+1]*x;
}
const HARMONICS=[[1,.95],[2,1.05],[3,.18],[4,.90],[8,.38]];
function pulseScore(full,low,bpm){
  const f=bpm/60;
  let score=0;
  for(const [h,w] of HARMONICS)score+=w*(.74*at(full,h*f)+.26*at(low,h*f));
  // Moderate preference for the usual quarter-note range, without forcing a
  // half/double choice. The user can correct the pulse interpretation.
  const prior=.65+.35*Math.exp(-(((bpm-115)/52)**2));
  return score*prior;
}
function precisePeak(spec,bpm,h){
  const center=bpm/60*h/spec.frequencyStep;
  const radius=Math.max(2,Math.ceil(.18/60*h/spec.frequencyStep));
  // Restrict refinement to the local peak nearest the candidate.
  const lo=Math.max(1,Math.floor(center-radius)),hi=Math.min(spec.mag.length-2,Math.ceil(center+radius));
  let j=lo;for(let i=lo+1;i<=hi;i++)if(spec.mag[i]>spec.mag[j])j=i;
  const a=spec.mag[j-1],b=spec.mag[j],c=spec.mag[j+1],den=a-2*b+c;
  const delta=den?Math.max(-.5,Math.min(.5,.5*(a-c)/den)):0;
  return {bpm:(j+delta)*spec.frequencyStep*60/h,strength:b};
}
// Prefer a whole BPM within a tenth, but retain larger measured differences
// (e.g. 103.15 BPM) to avoid accumulating timing drift on long tracks.
export function roundDetectedTempo(value){
  if(!Number.isFinite(value))return null;
  const hundredths=Math.max(2000,Math.min(30000,Math.round(value*100)));
  const integer=Math.round(hundredths/100);
  return Math.abs(hundredths-integer*100)<=10?integer:hundredths/100;
}
export function estimateTempo(samples,sampleRate){
  if(!(sampleRate>=4000)||samples.length/sampleRate<6)return {bpm:null,confidence:'none'};
  let energy=0;for(let i=0;i<samples.length;i+=Math.max(1,Math.floor(sampleRate/1000)))energy+=samples[i]*samples[i];
  if(energy<1e-8)return {bpm:null,confidence:'none'};
  const {combined,low,frameRate}=onsetBands(samples,sampleRate);
  // A near-constant signal or non-rhythmic noise should not quietly populate
  // a made-up default tempo.
  if(!combined.some(v=>v>0))return {bpm:null,confidence:'none'};
  const fullSpec=spectrum(combined,frameRate),lowSpec=spectrum(low,frameRate);
  let bestBpm=0,best=-1;
  for(let i=2000;i<=30000;i+=5){
    const b=i/100,score=pulseScore(fullSpec,lowSpec,b);
    if(score>best){best=score;bestBpm=b;}
  }
  if(best<.035)return {bpm:null,confidence:'none'};
  // Pick precisely within the winning tempo basin, using resolved higher
  // harmonics so a few hundredths of BPM remain measurable over minutes.
  let refined=bestBpm,score=-1;
  for(let i=-25;i<=25;i++){
    const b=bestBpm+i*.004,s=pulseScore(fullSpec,lowSpec,b);
    if(s>score){score=s;refined=b;}
  }
  const peaks=[2,4,8].map(h=>precisePeak(fullSpec,refined,h)).filter(p=>Math.abs(p.bpm-refined)<.12&&p.strength>.012);
  if(peaks.length>=2){
    // Use the higher-resolution subdivisions only if they support the
    // initial pulse estimate and agree with each other.
    peaks.sort((a,b)=>a.bpm-b.bpm);
    const median=peaks[Math.floor(peaks.length/2)].bpm;
    const good=peaks.filter(p=>Math.abs(p.bpm-median)<=.055);
    if(good.length>=2)refined=good.reduce((s,p)=>s+p.bpm*p.strength,0)/good.reduce((s,p)=>s+p.strength,0);
  }
  const bpm=roundDetectedTempo(refined);
  const confidence=best>.16&&samples.length/sampleRate>=20?'high':'low';
  return {bpm,confidence};
}
