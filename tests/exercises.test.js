import {describe,it,expect} from 'vitest';
import {subdivisionLadderQuery} from '../js/exercises.js';
import {getGrooveDataFromUrlString} from '../js/urlSerialization.js';
import {constant_ABC_SN_Normal} from '../js/constants.js';
import {create_ABC_from_snare_HH_kick_arrays} from '../js/abcNotation.js';

describe('Subdivision ladder',()=>{
  it('loads four editable 4/4 bars with exactly 4/8/12/16 snare hits and no other drums',()=>{
    const data=getGrooveDataFromUrlString(subdivisionLadderQuery(145,4));
    expect(data.title).toBe('Subdivision ladder');
    expect(data.tempo).toBe(145);expect(data.metronomeFrequency).toBe(4);
    expect(data.numBeats).toBe(4);expect(data.noteValue).toBe(4);
    expect(data.numberOfMeasures).toBe(4);expect(data.notesPerMeasure).toBe(48);
    [12,6,4,3].forEach((step,bar)=>{
      const actual=data.snare_array.slice(bar*48,bar*48+48);
      expect(actual).toEqual(Array.from({length:48},(_,i)=>i%step===0?constant_ABC_SN_Normal:false));
    });
    expect(data.hh_array.some(Boolean)).toBe(false);expect(data.kick_array.some(Boolean)).toBe(false);
    expect(data.toms_array.flat().some(Boolean)).toBe(false);
    const abc=create_ABC_from_snare_HH_kick_arrays({},data.sticking_array,data.hh_array,data.snare_array,data.kick_array,data.toms_array,'',192,48,48,true,4,4);
    expect(abc.includes('(3')).toBe(true);
  });
});

import { isLadderPage, ladderNoteAtProgress, renderLadderScore } from '../js/subdivision_ladder.js';

describe('Dedicated ladder view', () => {
  it('distinguishes the standalone practice route from an ordinary groove', () => {
    expect(isLadderPage('?Tempo=145&Exercise=subdivision-ladder')).toBe(true);
    expect(isLadderPage('?title=Subdivision%20ladder')).toBe(false);
  });
  it('maps every note and each bar boundary to the correct highlight', () => {
    let index = 0;
    [12,6,4,3].forEach((step, bar) => {
      for (let tick = 0; tick < 48; tick += step) {
        expect(ladderNoteAtProgress((bar*48+tick)/192)).toBe(index);
        expect(ladderNoteAtProgress((bar*48+tick+.1)/192)).toBe(index);
        index++;
      }
    });
    expect(ladderNoteAtProgress(1)).toBe(-1);
    expect(ladderNoteAtProgress(-1)).toBe(-1);
  });
  it('engraves all 40 notes in a single responsive staff and highlights just one', () => {
    const svg = renderLadderScore(42, 16);
    expect((svg.match(/<svg /g)||[]).length).toBe(1);
    expect((svg.match(/<ellipse /g)||[]).length).toBe(40);
    expect((svg.match(/ladder-note-highlight highlighted/g)||[]).length).toBe(1);
    expect(svg.includes('id="abcNoteNum_42_16" class="ladder-note-highlight highlighted"')).toBe(true);
    expect((svg.match(/>3<\/text>/g)||[]).length).toBe(4);
  });
});
