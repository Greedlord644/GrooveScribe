import {GrooveUtils} from '../js/groove_utils.js?v=11';
import {installGroovePractice} from '../js/groove_practice.js?v=4';
import {installPersonalGrooves} from '../js/personal_grooves.js?v=13';
import {installBackingTracks} from '../js/backing_ui.js?v=32';
import {buildStaffContainerHTML} from '../js/viewHtml.js';
const $=id=>document.getElementById(id);
const assert=(condition,message)=>{if(!condition)throw Error(message);};
const memoryStorage=()=>{const m=new Map();return {getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k)};};
// The browser test must never access the real practice data, even when opened
// by someone with the actual app populated and cloud backup enabled.
Object.defineProperty(window,'localStorage',{value:memoryStorage()});
Object.defineProperty(window,'sessionStorage',{value:memoryStorage()});
Object.defineProperty(window,'indexedDB',{value:{open(){const req={};queueMicrotask(()=>{req.error=Error('No tracks in test');req.onerror?.();});return req;}}});
const utils=new GrooveUtils();
utils.getTempo=()=>240;
utils.getUrlStringFromGrooveData=()=>location.origin+location.pathname+'?Tempo=240';
utils.hideContextMenu=menu=>{menu.hidden=true;utils.visible_context_menu=null;};
const bars=4;
const writer={myGrooveUtils:utils,numberOfMeasures:()=>bars,displayNewSVG:()=>{},
  grooveDataFromClickableUI:()=>({showLegend:false}),loadNewGroove:()=>{},
  groovesAnchorClick:()=>{$('grooveListWrapper').hidden=false;utils.visible_context_menu=$('grooveListWrapper');}};
window.myGrooveWriter=writer;
$('measureContainer').innerHTML=Array.from({length:bars},(_,i)=>buildStaffContainerHTML(i+1,i*16,
  {notesPerMeasure:16,numBeatsPerMeasure:4,noteValuePerMeasure:4,numberOfMeasures:bars,noteGrouping:4})).join('');
installPersonalGrooves(writer,{getGroovesAsHTML:()=>''});
const mixer=installBackingTracks({volumeButton:$('grooveVolume'),button:$('grooveMusic'),getTempo:()=>240,grooveVolumeStore:writer.personalGrooveVolume});
utils.midiEventCallbacks.loadMidiDataEvent=(root,fresh)=>{
  // Real MIDI player, real audio clock, silent synthetic test events.
  const f=new Midi.File(),t=new Midi.Track();f.addTrack(t);t.setTempo(240);t.setInstrument(0,0x13);
  utils.practiceCountIn=fresh;const count=fresh?4:bars*4;
  for(let i=0;i<count;i++){t.addNoteOn(9,38,0,100);t.addNoteOff(9,38,128);}
  if(fresh)utils.midiNoteHasChanged();else utils.midiResetNoteHasChanged();
  utils.loadMIDIFromURL('data:audio/midi;base64,'+btoa(f.toBytes()));
};
installGroovePractice(writer);
const out=$('results'), volume=mixer.volumeDialog;
const box=volume.querySelector('[data-groove-volume]'), drums=volume.querySelector('[data-percent="drums"]'), click=volume.querySelector('[data-percent="click"]');
const input=(field,value)=>{field.value=String(value);field.dispatchEvent(new Event('input',{bubbles:true}));};
const open=()=>writer.groovesAnchorClick();
const save=name=>{open();$('pg-name').value=name;$('grooveListWrapper').querySelector('.pg-form').requestSubmit();$('grooveListWrapper').querySelector('.pg-close').click();};
const load=name=>{open();[...document.querySelectorAll('.pg-open')].find(el=>el.textContent===name).click();};
const waitFor=async(condition,limit=12000)=>{
  const end=performance.now()+limit;
  while(!condition()){
    if(performance.now()>end)throw Error('Timed out waiting for playback state');
    await new Promise(resolve=>setTimeout(resolve,25));
  }
};
const passed=[];
function pass(message){passed.push('PASS '+message);out.textContent=passed.join('\n');}
$('run').addEventListener('click',async()=>{
  $('run').disabled=true;
  try {
    await MIDI.Player.ctx.resume();
    assert(box.disabled,'Unsaved groove checkbox should be disabled');
    input(drums,65);input(click,75);
    save('Groove A');save('Groove B');load('Groove A');
    assert(drums.value==='65'&&click.value==='75','Global settings not loaded');
    box.closest('label').click();
    assert(box.checked,'Clicking the label should check the box');
    input(drums,17);input(click,0);
    const global=JSON.parse(localStorage.getItem('groovescribe.backingSettings.v1.groove'));
    assert(global.volumes.drums===.65&&global.volumes.click===.75,'Local changes leaked into global volume');
    load('Groove B');
    assert(!box.checked&&drums.value==='65'&&click.value==='75','Other groove inherited local levels');
    load('Groove A');
    assert(box.checked&&drums.value==='17'&&click.value==='0','Saved local levels not restored');
    assert(mixer.controller.volumes.drums===.17&&mixer.controller.volumes.click===0,'Audio bus values did not follow');
    const saved=JSON.parse(localStorage.getItem('groovescribe.personalGrooves.v1'));
    assert(saved.items.find(item=>item.name==='Groove A').volume.drums===.17,'Override missing from stored groove');
    box.closest('label').click();
    assert(!box.checked&&drums.value==='65'&&click.value==='75','Unchecking did not restore global levels');
    pass('Saved-groove mixer isolation, persistence, audio bus values and checkbox labels');

    $('grooveTime').click();$('grooveMinutes').value='0.1';$('grooveTimeForm').requestSubmit();
    // At 240 BPM a four-bar groove lasts four seconds. The six-second
    // target must finish the full second round, following a one-second count-in.
    let simulatedFullscreen = false;
    try { await document.documentElement.requestFullscreen(); }
    catch {
      // Some automated/embedded browsers deny fullscreen requests. Exercise
      // the identical focus-mode detector and real DOM layout without F11.
      simulatedFullscreen = true;
      const nativeMatchMedia = window.matchMedia.bind(window);
      window.matchMedia = query => query === '(display-mode: fullscreen)'
        ? {matches:true} : nativeMatchMedia(query);
    }
    utils.startMIDI_playback();
    await waitFor(()=>document.body.classList.contains('groove-follow-grid'));
    assert($('musicalInput').scrollWidth>$('musicalInput').clientWidth,'Four-bar test grid must overflow the viewport');
    assert($('musicalInput').scrollLeft===0,'Grid must start at the beginning');
    await waitFor(()=>$('musicalInput').scrollLeft>100);
    pass('Fullscreen grid advances during playback');
    await waitFor(()=>$('timedRemaining').textContent==='0:00');
    assert(MIDI.Player.playing,'Timer stopped before the complete groove boundary');
    await waitFor(()=>!MIDI.Player.playing);
    assert($('timedElapsed').textContent==='0:08','Expected eight seconds, excluding count-in; got '+$('timedElapsed').textContent);
    assert(!document.body.classList.contains('groove-follow-grid'),'Grid did not leave follow mode');
    assert($('totalPlayTime').textContent.includes('0:08'),'Total time did not count the entire overrun');
    pass('Timed playback finishes the full second groove, excluding count-in');
    if(document.fullscreenElement) await document.exitFullscreen();
    out.textContent='3/3 browser checks passed.'+(simulatedFullscreen?' (Fullscreen layout tested with simulated detection.)':'')+'\n'+passed.join('\n');
  }catch(error){
    utils.stopMIDI_playback();if(document.fullscreenElement)await document.exitFullscreen();
    out.textContent=passed.join('\n')+'\nFAIL '+error.message;
  }
});
