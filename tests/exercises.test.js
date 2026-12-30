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
