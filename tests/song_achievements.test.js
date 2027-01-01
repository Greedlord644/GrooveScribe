import {describe,it,expect} from 'vitest';
import {SongRoundTracker,saveAchievement,seedOwnerAchievement,readAchievements,achievementKey} from '../js/song_achievements.js';
import {EXERCISES, REPETITIONS, NOTES_PER_EXERCISE, advanceCursor, startCursor} from '../js/stick_control_data.js';
import {ACCENT_EXERCISES} from '../js/akcenty_data.js';
import {trackPickerLabel} from '../js/backing_track_picker.js';
import {localValues} from '../js/backup_data.js';

function setup() {
  const rounds=[];
  const tracker=new SongRoundTracker({exerciseCount:2,repetitions:2,notes:2,onComplete:r=>rounds.push(r)});
  const note=(i,t,options={})=>tracker.observe({
    cursor:{exercise:Math.floor(i/4),repetition:Math.floor(i%4/2)+1,note:i%2,countIn:0},
    songId:'track',mode:'all',audioAt:t,audioEnd:t+1,...options
  });
  return {tracker,note,rounds};
}
describe('Song achievement transport',()=>{
  it('awards only when the very last note finishes, then starts another round',()=>{
    const {tracker,note,rounds}=setup();
    for(let i=0;i<8;i++)note(i,i);
    tracker.flush(7.5);expect(rounds).toHaveLength(0);
    tracker.flush(8);expect(rounds).toEqual([{songId:'track',elapsedMs:8000,perfect:true}]);
    for(let i=0;i<8;i++)note(i,8+i);
    tracker.flush(16);expect(rounds).toHaveLength(2);
  });
  it('excludes paused time, resumes at the same exercise and requires all its repetitions again',()=>{
    const {tracker,note,rounds}=setup();
    for(let i=0;i<6;i++)note(i,i);
    tracker.pause(1,5.5);
    for(let i=4;i<8;i++)note(i,20+i-4);
    tracker.flush(24);
    expect(rounds).toEqual([{songId:'track',elapsedMs:9500,perfect:false}]);
  });
  it('preserves interruption when retrying the very first exercise',()=>{
    const {tracker,note,rounds}=setup();
    note(0,0);note(1,1);tracker.pause(0,1.3);
    for(let i=0;i<8;i++)note(i,10+i);
    tracker.flush(18);
    expect(rounds).toEqual([{songId:'track',elapsedMs:9300,perfect:false}]);
  });
  it('does not count a partial, manually skipped, muted-off or mixed-song round',()=>{
    for(const opts of [{mode:'loop'},{songId:'other'},{songId:null}]){
      const {tracker,note,rounds}=setup();
      for(let i=0;i<4;i++)note(i,i);
      for(let i=4;i<8;i++)note(i,i,opts);
      tracker.flush(8);expect(rounds).toHaveLength(0);
    }
    const {tracker,note,rounds}=setup();
    note(0,0);for(let i=4;i<8;i++)note(i,i);
    tracker.flush(8);expect(rounds).toHaveLength(0);
    for(let i=0;i<8;i++)note(i,8+i);
    tracker.flush(16);expect(rounds).toHaveLength(1);
  });
  it('excludes both initial and resumed count-in and includes the failed practice time',()=>{
    const {tracker,note,rounds}=setup();
    note(0,0,{cursor:{countIn:4},songId:null});
    for(let i=0;i<4;i++)note(i,4+i);
    tracker.pause(0,7.5);
    note(0,15,{cursor:{countIn:4},songId:null});
    for(let i=0;i<8;i++)note(i,19+i);
    tracker.flush(27);
    expect(rounds[0]).toEqual({songId:'track',elapsedMs:11500,perfect:false});
  });
  it('does not accumulate time when the user pauses again during a resumed count-in',()=>{
    const {tracker,note,rounds}=setup();
    note(0,0);note(1,1);tracker.pause(0,1.5);
    note(0,10,{cursor:{countIn:4},songId:null});
    tracker.pause(0,11.5);
    note(0,100,{cursor:{countIn:4},songId:null});
    for(let i=0;i<8;i++)note(i,104+i);
    tracker.flush(112);
    expect(rounds[0]).toEqual({songId:'track',elapsedMs:9500,perfect:false});
  });
  it('requires all 12 Akcenty or 24 Stick Control exercises, with twenty repetitions each',()=>{
    expect(ACCENT_EXERCISES).toHaveLength(12);
    expect(EXERCISES).toHaveLength(24);
    expect(REPETITIONS).toBe(20);
    for(const exercises of [ACCENT_EXERCISES,EXERCISES]){
      const rounds=[], tracker=new SongRoundTracker({exerciseCount:exercises.length,repetitions:REPETITIONS,notes:NOTES_PER_EXERCISE,onComplete:r=>rounds.push(r)});
      let cursor=startCursor('all',0,false),time=0;
      const count=exercises.length*REPETITIONS*NOTES_PER_EXERCISE;
      for(let i=0;i<count;i++){
        tracker.observe({cursor,songId:'track',mode:'all',audioAt:time,audioEnd:time+.25});
        cursor=advanceCursor(cursor,'all',exercises.length);time+=.25;
      }
      tracker.flush(time-.01);expect(rounds).toHaveLength(0);
      tracker.flush(time);expect(rounds).toEqual([{songId:'track',elapsedMs:time*1000,perfect:true}]);
    }
  });
  it('does not clear when pausing before the very last note ends',()=>{
    const {tracker,note,rounds}=setup();
    for(let i=0;i<8;i++)note(i,i);
    tracker.pause(1,7.5);tracker.flush(8);
    expect(rounds).toHaveLength(0);
    for(let i=4;i<8;i++)note(i,10+i-4);
    tracker.flush(14);expect(rounds[0].perfect).toBe(false);
  });
  it('uses the audio clock even when the wall clock advances during a pause',()=>{
    const {tracker,note,rounds}=setup();
    for(let i=0;i<4;i++)note(i,i);
    tracker.pause(0,3.8);
    for(let i=0;i<8;i++)note(i,4+i,{wallAt:(30+i)*1000});
    tracker.flush(12);expect(rounds[0].elapsedMs).toBe(11800);
  });
});
function fakeStorage(initial={}) {
  const data = new Map(Object.entries(initial));
  return {getItem:k=>data.get(k)||null,setItem:(k,v)=>data.set(k,v),get length(){return data.size;},key:i=>Array.from(data.keys())[i]};
}
describe('Song achievement records',()=>{
  it('marks first clear, faster interrupted record and perfect completion; retains fastest time',()=>{
    const records=Object.create(null),round={songId:'track',elapsedMs:1331000,perfect:false};
    expect(saveAchievement(records,round)).toBe('Song cleared!');
    expect(saveAchievement(records,{...round,elapsedMs:1300000})).toBe('New time record!');
    expect(saveAchievement(records,{...round,elapsedMs:1300001})).toBe(null);
    expect(saveAchievement(records,{...round,elapsedMs:1320000,perfect:true})).toBe('Perfect time!');
    expect(records.track).toEqual({bestMs:1300000,perfect:true,perfectMs:1320000});
    expect(trackPickerLabel({name:'Song',bpm:93},records.track)).toBe('Song · 93 BPM - perfect time');
    expect(saveAchievement(records,{...round,elapsedMs:1250000,perfect:true})).toBe('New time record!');
    expect(records.track).toEqual({bestMs:1250000,perfect:true,perfectMs:1250000});
  });
  it('seeds only the authorized owner’s matching existing Akcenty track, never Stick Control',()=>{
    const tracks=[{id:'local-song',name:'Britney Spears - …Baby One More Time'}];
    const storage=fakeStorage({'gsbackup.state.v1':JSON.stringify({base:'backup',last:{id:'backup'}})});
    const records=readAchievements(storage,'akcenty');
    expect(seedOwnerAchievement(storage,'stick',tracks,records)).toBe(false);
    expect(seedOwnerAchievement(fakeStorage(),'akcenty',tracks,records)).toBe(false);
    expect(seedOwnerAchievement(storage,'akcenty',tracks,records)).toBe(true);
    expect(records['local-song']).toEqual({bestMs:1331000,perfect:false});
    expect(readAchievements(storage,'stick')['local-song']).toBeUndefined();
    expect(readAchievements(storage,'akcenty')['local-song']).toEqual(records['local-song']);
    expect(seedOwnerAchievement(storage,'akcenty',tracks,records)).toBe(false);
    expect(JSON.parse(localValues(storage)[achievementKey('akcenty')])['local-song'].bestMs).toBe(1331000);
  });
});
