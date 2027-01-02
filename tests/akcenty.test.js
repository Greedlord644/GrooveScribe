import { describe, it, expect } from 'vitest';
import { ACCENT_EXERCISES, accentSample, accentHits, practiceVariant, ACCENTS_SIXTEENTHS_SCOPE } from '../js/akcenty_data.js';
import { advanceCursor, startCursor, nextExercise, isRoundBoundary, resumeCursor, speedUpTempo, REPETITIONS, NOTES_PER_EXERCISE } from '../js/stick_control_data.js';
import { ExerciseRecords } from '../js/stick_control_records.js';
import { constant_OUR_MIDI_SNARE_GHOST, constant_OUR_MIDI_SNARE_ACCENT, constant_OUR_MIDI_VELOCITY_ACCENT, constant_OUR_MIDI_VELOCITY_GHOST } from '../js/constants.js';
const n=ACCENT_EXERCISES.length, total=REPETITIONS*NOTES_PER_EXERCISE;
describe('Akcenty practice', () => {
  it('represents the supplied twelve 2-bar exercises entirely with accented and ghost eighth notes', () => {
    expect(n).toBe(12);
    expect(ACCENT_EXERCISES.every(p=>/^[AG]{16}$/.test(p))).toBe(true);
    expect(ACCENT_EXERCISES[0]).toBe('AGGGAGGGAGGGAGAG');
    expect(ACCENT_EXERCISES[1]).toBe('AGGGAGGGGAGGGAGG');
    expect(ACCENT_EXERCISES[11]).toBe('AAGAAGGAAGGAAGGG');
    expect(accentSample('A')).toEqual({note:constant_OUR_MIDI_SNARE_ACCENT, velocity:constant_OUR_MIDI_VELOCITY_ACCENT});
    expect(accentSample('G')).toEqual({note:constant_OUR_MIDI_SNARE_GHOST, velocity:constant_OUR_MIDI_VELOCITY_GHOST});
  });
  it('uses the same exercises/settings but a separate record scope for sixteenths', () => {
    expect(practiceVariant('akcenty')).toEqual({isAkcenty:true,doubleGhost:false,scope:'akcenty',settingsScope:'akcenty'});
    expect(practiceVariant(ACCENTS_SIXTEENTHS_SCOPE)).toEqual({isAkcenty:true,doubleGhost:true,scope:'akcenty16',settingsScope:'akcenty'});
    expect(practiceVariant('stick')).toEqual({isAkcenty:false,doubleGhost:false,scope:'stick',settingsScope:'stick'});
  });
  it('sounds two evenly spaced ghost sixteenths in the same eighth slot, leaving accents untouched', () => {
    for (const bpm of [20,80,120,145,145.5,300]) {
      expect(accentHits('A',bpm,true)).toEqual([{...accentSample('A'),offset:0}]);
      expect(accentHits('G',bpm,false)).toEqual([{...accentSample('G'),offset:0}]);
      expect(accentHits('G',bpm,true)).toEqual([{...accentSample('G'),offset:0},{...accentSample('G'),offset:15/bpm}]);
      for (const pattern of ACCENT_EXERCISES) {
        const duration = pattern.length * 30/bpm;
        const hits = [...pattern].flatMap((stroke,i)=>accentHits(stroke,bpm,true).map(hit=>i*30/bpm+hit.offset));
        expect(hits.length).toBe(16 + [...pattern].filter(stroke=>stroke==='G').length);
        expect(hits.every(hit=>hit>=0 && hit<duration)).toBe(true);
        expect(hits.every((hit,i)=>i===0 || hit>hits[i-1])).toBe(true);
      }
    }
  });
  it('repeats each exercise exactly twenty times, wraps Exercise 12, and previews the correct next exercise', () => {
    let c=startCursor('all',0,false);
    for(let i=0;i<total*n-1;i++) c=advanceCursor(c,'all',n);
    expect(c).toMatchObject({exercise:11,repetition:20,note:15});
    const next=advanceCursor(c,'all',n);
    expect(next).toEqual(startCursor('all',0,false));
    expect(isRoundBoundary(c,next,'all',n)).toBe(true);
    expect(nextExercise('all',11,n)).toBe(0);
    expect(nextExercise('loop',11,n)).toBe(11);
    expect(resumeCursor(c,true)).toEqual(startCursor('all',11,true));
  });
  it('keeps twelve records and awards a completed block before raising tempo in Loop Selected', () => {
    const r=new ExerciseRecords([],()=>{},n);
    let at=0, bpm=140,c=startCursor('loop',11,false),prev=null;
    for(let i=0;i<total*2+1;i++){
      r.flush(at);
      if(isRoundBoundary(prev,c,'loop',n)) bpm=speedUpTempo(bpm,5);
      r.observe(c,bpm,at+30/bpm);
      if(i===total){expect(r.highest[11]).toBe(140);expect(bpm).toBe(145);}
      prev=c;c=advanceCursor(c,'loop',n);at+=30/bpm;
    }
    expect(r.highest).toHaveLength(12);
    expect(r.highest[11]).toBe(145);
    expect(r.highest[0]).toBe(null);
    expect(bpm).toBe(150);
  });
});
