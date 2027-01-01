import {BackingAudio,mod} from '../js/backing_audio.js?v=17';
import {makeLoopBuffer,beatLabel} from '../js/backing_range.js?v=11';

const sampleRate=16000,nativeBpm=120,beatSec=60/nativeBpm,initialAt=.1;
const level=beat=>.08+.007*beat;
const show=document.getElementById('results');
const summary=document.getElementById('summary');
const assert=(condition,message)=>{if(!condition)throw Error(message);};
const near=(actual,expected,tolerance,message)=>assert(Math.abs(actual-expected)<=tolerance,
  message+' (actual '+actual.toFixed(7)+', expected '+expected.toFixed(7)+')');
function quiet(data,from,to){
  for(let i=Math.ceil(from*sampleRate);i<Math.floor(to*sampleRate);i++)
    if(Math.abs(data[i])>1e-6)throw Error('Unexpected audio during count-in at '+(i/sampleRate).toFixed(3)+'s');
}
async function runCase({name,range,phase,expected,firstBeat=0,wraps=0,crossfade=false,secondPause=false,exerciseSelection=false,practiceBpm=nativeBpm, countIn=true}){
  const Offline=window.OfflineAudioContext||window.webkitOfflineAudioContext;
  assert(Offline,'OfflineAudioContext is unavailable');
  const duration=(range.end-range.start)*beatSec;
  const pauseRequest=initialAt+wraps*duration+phase*beatSec;
  const countInDuration=countIn?4*60/practiceBpm:0;
  const renderDuration=pauseRequest+countInDuration*(secondPause?2:1)+3;
  const offline=new Offline(1,Math.ceil(renderDuration*sampleRate),sampleRate);
  // Real AudioBufferSourceNodes and real rendering, with unity-gain output
  // instead of the production peak limiter so we can inspect exact PCM samples.
  const ctx={get currentTime(){return offline.currentTime;},destination:offline.destination,
    createGain:()=>offline.createGain(),createBufferSource:()=>offline.createBufferSource(),
    createBuffer:(...args)=>offline.createBuffer(...args)};
  const source=ctx.createBuffer(1,Math.ceil((range.end*beatSec+Math.abs(firstBeat)+1)*sampleRate),sampleRate);
  const samples=source.getChannelData(0);
  for(let i=0;i<samples.length;i++)samples[i]=level((i/sampleRate-firstBeat)/beatSec);
  const diagnostics=[];
  const audio=new BackingAudio({context:()=>ctx,volumes:{music:1,drums:1,click:1},status:()=>{},
    onResumePosition:position=>{if(position)diagnostics.push(position);}});
  audio.enabled=true;audio.selection=range;
  audio.track={id:'isolated-test',name:'Synthetic fixture',bpm:nativeBpm,beats:range.end-range.start,bars:(range.end-range.start)/4};
  audio.buffer=makeLoopBuffer(ctx,source,firstBeat,nativeBpm,range,false);
  // When tempo differs, exercise the supported sample-rate fallback.
  audio.failedTempos.add(practiceBpm);
  audio.sync(ctx,initialAt,0,nativeBpm);
  if(crossfade){
    const futureAt=initialAt+Math.ceil(phase)*beatSec;
    audio.sync(ctx,futureAt,Math.ceil(phase),practiceBpm);
  }
  const paused=offline.suspend(pauseRequest);
  const render=offline.startRendering();
  let firstPause,begin,actualPausedBeat;
  try {
    await paused;
    firstPause=ctx.currentTime;
    audio.pause(firstPause);
    actualPausedBeat=range.start+mod((firstPause-initialAt)/beatSec,range.end-range.start);
    near(diagnostics.at(-1).fromBeat,actualPausedBeat,.000001,'Measured source position');
    near(range.start+audio.resumePhase,expected,.000001,'Requested resume downbeat');
    near(diagnostics.at(-1).toBeat,expected,.000001,'Displayed diagnostic downbeat');
    if(exerciseSelection){
      // A paused exercise change uses the same pause operation instead of
      // resetting the backing transport; selecting again must not rewind.
      audio.pause();audio.pause();
      near(range.start+audio.resumePhase,expected,.000001,'Anchor preserved across exercise selections');
    }
    audio.waitForCountIn();
    begin=firstPause+countInDuration+.08;
    audio.sync(ctx,begin,0,practiceBpm);
    if(secondPause){
      const interrupted=offline.suspend(begin-.04);
      await offline.resume();await interrupted;
      const duringCountIn=ctx.currentTime;
      audio.pause(duringCountIn);
      near(range.start+audio.resumePhase,expected,.000001,'Still the same anchor before playback begins');
      begin=duringCountIn+countInDuration+.08;
      audio.waitForCountIn();audio.sync(ctx,begin,0,practiceBpm);
    }
    await offline.resume();
  } catch(error) {
    // Don't leave a suspended render pending when a pre-render assertion fails.
    try{await offline.resume();}catch{}
    await render.catch(()=>{});
    throw error;
  }
  const rendered=await render;
  const data=rendered.getChannelData(0);
  quiet(data,firstPause+.025,begin-.015);
  // Read actual rendered audio, not just the requested source offset.
  for(const delta of [.035,.18,.37]){
    const index=Math.round((begin+delta)*sampleRate);
    const actualDelta=index/sampleRate-begin;
    const sourceBeat=range.start+mod(expected-range.start+actualDelta*practiceBpm/60,range.end-range.start);
    near(data[index],level(sourceBeat),.000025,'Rendered sample at '+delta+' seconds after resume');
  }
  return name+' · paused '+beatLabel(actualPausedBeat)+' → resumed '+beatLabel(expected)+' · PCM and silence verified';
}

const cases=[
  {name:'Full track – previous odd bar',range:{start:0,end:80},phase:29.2,expected:24},
  {name:'Full track – paused in an odd bar',range:{start:0,end:80},phase:34.4,expected:24},
  {name:'Partial-bar selection and shifted grid',range:{start:29.5,end:50},phase:12,expected:32,firstBeat:-.125},
  {name:'Short loop – previous odd bar',range:{start:32,end:56},phase:7,expected:32},
  {name:'Whole-track loop after an odd beat count',range:{start:0,end:33},phase:10.5,wraps:1,expected:0},
  {name:'Future crossfade across a bar boundary',range:{start:0,end:80},phase:31.9,expected:24,crossfade:true,practiceBpm:150},
  {name:'Pause again before the resumed source begins',range:{start:0,end:80},phase:29.2,expected:24,secondPause:true},
  {name:'Switch exercises while paused',range:{start:0,end:80},phase:34.4,expected:24,exerciseSelection:true},
  {name:'Resume without count-in',range:{start:0,end:80},phase:29.2,expected:24,countIn:false},
  {name:'Current odd-bar fallback inside shorter loop',range:{start:28,end:50},phase:5,expected:32},
  {name:'No earlier odd bar available',range:{start:0,end:20},phase:2,expected:0}
];
let passed=0;
for(const test of cases){
  try{const result=await runCase(test);show.textContent+='PASS  '+result+'\n';passed++;}
  catch(error){show.textContent+='FAIL  '+test.name+' · '+error.message+'\n';}
}
summary.textContent=passed+'/'+cases.length+' real Web Audio tests passed.';
summary.dataset.result=passed===cases.length?'pass':'fail';
