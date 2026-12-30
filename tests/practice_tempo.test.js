import { describe, expect, it } from 'vitest';
import { practiceTempo, applySelectedTrackTempo } from '../js/practice_tempo.js';
import { GrooveUtils } from '../js/groove_utils.js';

describe('native backing-track tempo',()=>{
  it('adopts fractional BPM when a track is explicitly selected without rounding to whole BPM',()=>{
    let tempo=100;
    const set=bpm=>{tempo=bpm;};
    expect(applySelectedTrackTempo({bpm:72.5},set)).toBe(true);
    expect(tempo).toBe(72.5);
    expect(applySelectedTrackTempo({bpm:140},set)).toBe(true);
    expect(tempo).toBe(140);
    expect(applySelectedTrackTempo({bpm:20},set)).toBe(true);
    expect(tempo).toBe(20);
    expect(applySelectedTrackTempo({bpm:301},set)).toBe(false);
    expect(applySelectedTrackTempo(null,set)).toBe(false);
    expect(tempo).toBe(20);
    expect(practiceTempo('72.55')).toBe(72.55);
    expect(practiceTempo('',72.5)).toBe(72.5);
  });
  it('sets the actual groove engine tempo and display even though the slider keeps integer steps',()=>{
    const utils=new GrooveUtils(),id=utils.grooveUtilsUniqueIndex,old=globalThis.document;
    let sliderValue=80;
    const slider={min:20,max:300,get value(){return String(sliderValue);},set value(v){sliderValue=Math.round(Number(v));}};
    const field={value:'80'},styles={textContent:''},changes=[];
    globalThis.document={
      getElementById:key=>key==='tempoInput'+id?slider:key==='tempoTextField'+id?field:styles,
      defaultView:{getComputedStyle:()=>({getPropertyValue:()=>'#000'})}
    };
    try{
      utils.midiNoteHasChanged=()=>{};
      utils.tempoChangeCallback=bpm=>changes.push(bpm);
      applySelectedTrackTempo({bpm:72.5},bpm=>utils.setTempo(bpm));
      expect(utils.getTempo()).toBe(72.5);
      expect(field.value).toBe('72.5');
      expect(slider.value).toBe('73');
      expect(changes).toEqual([72.5]);
      utils.tempoUpdateFromTextField({target:{value:'71.25'}});
      expect(utils.getTempo()).toBe(71.25);
      utils.upTempo();
      expect(utils.getTempo()).toBe(72.25);
      utils.tempoUpdateFromSlider({target:{value:'82'}});
      expect(utils.getTempo()).toBe(82);
    }finally{if(old===undefined)delete globalThis.document;else globalThis.document=old;}
  });
});
