import {GrooveUtils} from '../js/groove_utils.js?v=11';
import {installGroovePractice, PracticeTimer} from '../js/groove_practice.js?v=6';
import {installPersonalGrooves} from '../js/personal_grooves.js?v=14';
import {installBackingTracks} from '../js/backing_ui.js?v=34';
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
let testTempo=240;
utils.getTempo=()=>testTempo;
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
  const f=new Midi.File(),t=new Midi.Track();f.addTrack(t);t.setTempo(testTempo);t.setInstrument(0,0x13);
  utils.practiceCountIn=fresh;const count=fresh?4:bars*4;
  for(let i=0;i<count;i++){t.addNoteOn(9,38,0,100);t.addNoteOff(9,38,128);}
  if(fresh)utils.midiNoteHasChanged();else utils.midiResetNoteHasChanged();
  utils.loadMIDIFromURL('data:audio/midi;base64,'+btoa(f.toBytes()));
};
// Keep the real one-minute UI and the real MIDI/audio clock. Advance only
// the isolated practice timer by 54 seconds to test boundaries quickly.
let timerOffset=0;
installGroovePractice(writer,{timer:new PracticeTimer(()=>performance.now()+timerOffset)});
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
    const openVolume=()=>$('grooveVolume').click();
    const closeVolume=()=>volume.querySelector('.backing-done').click();
    const storedGlobal=()=>JSON.parse(localStorage.getItem('groovescribe.backingSettings.v1.groove'));
    openVolume();
    assert(box.disabled,'Unsaved groove checkbox should be disabled');
    input(drums,65);input(click,75);closeVolume();
    save('Groove A');save('Groove B');load('Groove A');
    openVolume();
    assert(drums.value==='65'&&click.value==='75','Global settings not loaded');
    box.closest('label').click();
    assert(box.checked,'Clicking the label should check the box');
    // Match the reported 70% scenario with a real open/close/focus lifecycle.
    drums.focus();input(drums,70);
    input(click,0);
    assert(storedGlobal().volumes.drums===.65&&storedGlobal().volumes.click===.75,'Local changes leaked into global volume');
    closeVolume();
    load('Groove B');
    openVolume();
    assert(!box.checked&&drums.value==='65'&&click.value==='75','Other groove inherited local levels');
    // Reproduce a late browser change/blur with the previous groove's value.
    // In the old implementation this unconditionally wrote 70% to global.
    drums.value='70';
    drums.dispatchEvent(new Event('change'));
    drums.value='70';
    drums.dispatchEvent(new Event('blur'));
    assert(storedGlobal().volumes.drums===.65&&drums.value==='65','Late event from Groove A overwrote global volume');
    // A real slider move with no local override still edits global.
    const slider=volume.querySelector('[data-channel="drums"]');
    input(slider,82);
    assert(storedGlobal().volumes.drums===.82,'Explicit global slider edit not saved');
    closeVolume();load('Groove A');openVolume();
    assert(box.checked&&drums.value==='70'&&click.value==='0','Saved local levels not restored');
    assert(mixer.controller.volumes.drums===.7&&mixer.controller.volumes.click===0,'Audio bus values did not follow');
    const saved=JSON.parse(localStorage.getItem('groovescribe.personalGrooves.v1'));
    assert(saved.items.find(item=>item.name==='Groove A').volume.drums===.7,'Override missing from stored groove');
    // Reset buttons affect only the active individual mixer.
    volume.querySelector('[data-reset-channel="drums"]').click();
    assert(drums.value==='100'&&storedGlobal().volumes.drums===.82,'Local reset changed global');
    input(drums,70);closeVolume();
    load('Groove B');openVolume();
    assert(!box.checked&&drums.value==='82'&&click.value==='75','Global value not restored after local reset');
    box.closest('label').click();input(drums,33);
    closeVolume();load('Groove A');openVolume();
    assert(box.checked&&drums.value==='70','Groove B changed Groove A');
    box.closest('label').click();
    assert(!box.checked&&drums.value==='82'&&click.value==='75','Unchecking did not restore global levels');
    closeVolume();
    load('Groove B');openVolume();
    assert(box.checked&&drums.value==='33','Groove B individual volume missing');
    assert(storedGlobal().volumes.drums===.82&&storedGlobal().volumes.click===.75,'Global values changed during local switches');
    closeVolume();
    // The second mixer in Music > More options must share the same local
    // target, but never write to the ordinary global settings.
    $('grooveMusic').click();
    $('backing-more-options').open=true;
    const musicMixer=mixer.dialog;
    assert(musicMixer.querySelector('[data-groove-volume]').checked,'Music dialog lost the individual scope');
    input(musicMixer.querySelector('[data-channel="click"]'),42);
    musicMixer.querySelector('.backing-done').click();
    openVolume();
    assert(box.checked&&drums.value==='33'&&click.value==='42','Music and Volume dialog settings did not match');
    assert(storedGlobal().volumes.click===.75,'Music dialog leaked local click volume into global');
    // No implicit persistence when another tab has updated the global mixer.
    const otherTab=storedGlobal();otherTab.volumes.drums=.91;
    localStorage.setItem('groovescribe.backingSettings.v1.groove',JSON.stringify(otherTab));
    closeVolume();
    $('grooveMusic').click();mixer.dialog.querySelector('.backing-done').click();
    assert(storedGlobal().volumes.drums===.91,'Opening music restored a stale global value');
    load('Groove A');openVolume();
    assert(!box.checked&&drums.value==='91','Global value from another tab not loaded');
    closeVolume();
    pass('Saved-groove mixer isolation: 70% vs global 65%/82%, delayed blur/change, resets, separate grooves and storage refresh');

    $('grooveTime').click();
    const minutes=$('grooveMinutes'), step=delta=>$('grooveTimeDialog').querySelector('[data-practice-minutes="'+delta+'"]').click();
    assert(minutes.value==='15'&&minutes.step==='1','Expected whole-minute defaults');
    step(5);assert(minutes.value==='20','+5 failed');
    step(10);assert(minutes.value==='30','+10 failed');
    step(-5);assert(minutes.value==='25','−5 failed');
    step(-10);assert(minutes.value==='15','−10 failed');
    minutes.stepUp();assert(minutes.value==='16','Native arrow step was not one minute');
    minutes.value='3';step(-5);assert(minutes.value==='1','Minimum minute clamp failed');
    minutes.value='598';step(10);assert(minutes.value==='600','Maximum minute clamp failed');
    minutes.value='2.5';assert(!minutes.checkValidity(),'Fractional minute value accepted');
    minutes.value='1';$('grooveTimeForm').requestSubmit();
    assert(localStorage.getItem('groovescribe.practiceMinutes.v1')==='1','Whole minute not persisted');
    pass('Practice time supports integer minutes, native arrows and all four quick adjustments');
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
    await waitFor(()=>!utils.practiceCountIn);timerOffset+=54000;
    await waitFor(()=>$('musicalInput').scrollLeft>100);
    pass('Fullscreen grid advances during playback');
    await waitFor(()=>$('timedRemaining').textContent==='0:00');
    assert(MIDI.Player.playing,'Timer stopped before the complete groove boundary');
    await waitFor(()=>!MIDI.Player.playing);
    assert($('timedElapsed').textContent==='1:02','Expected 54 simulated seconds + eight real seconds, excluding count-in; got '+$('timedElapsed').textContent);
    assert(!document.body.classList.contains('groove-follow-grid'),'Grid did not leave follow mode');
    assert($('totalPlayTime').textContent.includes('1:02'),'Total time did not count the entire overrun');
    pass('Timed playback finishes the full second groove, excluding count-in');
    if(document.fullscreenElement) await document.exitFullscreen();
    // At 164 BPM this same four-bar cycle ends at ~5.85 seconds.
    // The target is six seconds but should not force another 5.85-second repeat.
    testTempo=164;
    utils.startMIDI_playback();
    await waitFor(()=>!utils.practiceCountIn);timerOffset+=54000;
    await waitFor(()=>!MIDI.Player.playing,8000);
    assert($('timedRemaining').textContent==='0:00','Close boundary must mark the timer complete');
    assert(['0:59','1:00'].includes($('timedElapsed').textContent),'Timer unexpectedly played another groove: '+$('timedElapsed').textContent);
    pass('Timed playback stops at the near-target full groove boundary');
    out.textContent='5/5 browser checks passed.' +(simulatedFullscreen?' (Fullscreen layout tested with simulated detection.)':'')+'\n'+passed.join('\n');
  }catch(error){
    utils.stopMIDI_playback();if(document.fullscreenElement)await document.exitFullscreen();
    out.textContent=passed.join('\n')+'\nFAIL '+error.message;
  }
});
