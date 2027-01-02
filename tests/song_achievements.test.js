import {describe,it,expect} from 'vitest';
import {SongRoundTracker,SongExerciseTracker,saveAchievement,saveExerciseCompletion,exerciseCompletionNotification,isSongCleared,seedOwnerAchievement,readAchievements,achievementKey} from '../js/song_achievements.js';
import {EXERCISES, REPETITIONS, NOTES_PER_EXERCISE, advanceCursor, startCursor} from '../js/stick_control_data.js';
import {ACCENT_EXERCISES,ACCENTS_SIXTEENTHS_SCOPE} from '../js/akcenty_data.js';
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
    expect(seedOwnerAchievement(storage,ACCENTS_SIXTEENTHS_SCOPE,tracks,records)).toBe(false);
    expect(seedOwnerAchievement(fakeStorage(),'akcenty',tracks,records)).toBe(false);
    expect(seedOwnerAchievement(storage,'akcenty',tracks,records)).toBe(true);
    expect(records['local-song']).toEqual({bestMs:1331000,perfect:false});
    expect(readAchievements(storage,'stick')['local-song']).toBeUndefined();
    expect(readAchievements(storage,'akcenty')['local-song']).toEqual(records['local-song']);
    expect(seedOwnerAchievement(storage,'akcenty',tracks,records)).toBe(false);
    expect(JSON.parse(localValues(storage)[achievementKey('akcenty')])['local-song'].bestMs).toBe(1331000);
  });
});

describe('Independent exercise completions',()=>{
  it('starts sixteenth-note accents with no inherited clears and persists separate progress and times in backups',()=>{
    const scope=ACCENTS_SIXTEENTHS_SCOPE;
    const original={track:{bestMs:1331000,perfect:true,perfectMs:1331000}};
    const storage=fakeStorage({[achievementKey('akcenty')]:JSON.stringify(original)});
    const records=readAchievements(storage,scope);
    expect(Object.keys(records)).toHaveLength(0);
    expect(saveExerciseCompletion(records,{songId:'track',exercise:0},12)).toBe('progress');
    expect(saveAchievement(records,{songId:'track',elapsedMs:2400000,perfect:true})).toBe('Song cleared!');
    storage.setItem(achievementKey(scope),JSON.stringify(records));
    expect(readAchievements(storage,'akcenty').track).toEqual(original.track);
    expect(readAchievements(storage,scope).track).toEqual({bestMs:2400000,perfect:true,perfectMs:2400000});
    expect(JSON.parse(localValues(storage)[achievementKey(scope)]).track).toEqual(records.track);
  });
  function exerciseSetup(exerciseCount=3) {
    const rounds=[],finished=[];
    const round=new SongRoundTracker({exerciseCount,repetitions:2,notes:2,onComplete:r=>rounds.push(r)});
    const exercise=new SongExerciseTracker({exerciseCount,repetitions:2,notes:2,onComplete:e=>finished.push(e)});
    const note=(ex,i,t,options={})=>{
      const event={
        cursor:{exercise:ex,repetition:Math.floor(i/2)+1,note:i%2,countIn:0},
        songId:'track',mode:'loop',audioAt:t,audioEnd:t+1,...options
      };
      round.observe(event);exercise.observe(event);
    };
    const flush=t=>{round.flush(t);exercise.flush(t);};
    return {round,exercise,note,flush,rounds,finished};
  }
  it('awards a full exercise in Loop Selected, but not a time record',()=>{
    const s=exerciseSetup();
    for(let i=0;i<4;i++)s.note(2,i,i);
    s.flush(3.9);expect(s.finished).toHaveLength(0);
    s.flush(4);expect(s.finished).toEqual([{songId:'track',exercise:2}]);expect(s.rounds).toHaveLength(0);
    for(let i=0;i<4;i++)s.note(2,i,i+4);
    s.flush(8);expect(s.finished).toHaveLength(2);expect(s.rounds).toHaveLength(0);
  });
  it('does not count partial attempts, missed notes, music changes or stopping before the last note finishes',()=>{
    const s=exerciseSetup();
    for(let i=0;i<3;i++)s.note(1,i,i);
    s.exercise.reset();s.note(1,3,3);s.flush(4);expect(s.finished).toHaveLength(0);
    for(let i=0;i<4;i++)s.note(1,i,4+i,{songId:i===2?'other':'track'});
    s.flush(8);expect(s.finished).toHaveLength(0);
    for(let i=0;i<4;i++)s.note(1,i,8+i);
    s.flush(11.9);s.exercise.reset();s.flush(12);expect(s.finished).toHaveLength(0);
    for(let i=0;i<4;i++)s.note(1,i,12+i);
    s.flush(16);expect(s.finished).toEqual([{songId:'track',exercise:1}]);
  });
  it('counts unique completed exercises out of order across reloads; duplicates do not inflate coverage',()=>{
    for(const [scope,count] of [['akcenty',12],['stick',24]]){
      const storage=fakeStorage();
      let records=readAchievements(storage,scope);
      const award=i=>saveExerciseCompletion(records,{songId:'same',exercise:i},count);
      expect(award(count-1)).toBe('progress');
      expect(award(count-1)).toBe(null);
      expect(isSongCleared(records.same)).toBe(false);
      for(let i=count-2;i>0;i--)expect(award(i)).toBe('progress');
      storage.setItem(achievementKey(scope),JSON.stringify(records));
      records=readAchievements(storage,scope);
      expect(isSongCleared(records.same)).toBe(false);
      expect(records.same.completed).toHaveLength(count-1);
      expect(award(0)).toBe('Song cleared!');
      expect(isSongCleared(records.same)).toBe(true);
      expect(records.same.bestMs).toBeUndefined();
      expect(records.same.perfect).toBe(false);
      expect(award(0)).toBe(null);
      storage.setItem(achievementKey(scope),JSON.stringify(records));
      expect(isSongCleared(readAchievements(storage,scope).same)).toBe(true);
      expect(readAchievements(storage,scope==='stick'?'akcenty':'stick').same).toBeUndefined();
    }
  });
  it('keeps progress separate for two songs; later records require a full round',()=>{
    const records=Object.create(null);
    expect(saveExerciseCompletion(records,{songId:'one',exercise:0},2)).toBe('progress');
    expect(saveExerciseCompletion(records,{songId:'two',exercise:1},2)).toBe('progress');
    expect(isSongCleared(records.one)).toBe(false);
    expect(isSongCleared(records.two)).toBe(false);
    expect(saveExerciseCompletion(records,{songId:'one',exercise:1},2)).toBe('Song cleared!');
    expect(records.one.bestMs).toBeUndefined();
    expect(saveAchievement(records,{songId:'one',elapsedMs:8000,perfect:true})).toBe('New time record!');
    expect(records.one).toEqual({bestMs:8000,perfect:true,perfectMs:8000});
    expect(isSongCleared(records.two)).toBe(false);
  });
  it('a continuous round with partial progress earns only one clear notification and records its time',()=>{
    const notifications=[],records=Object.create(null);
    saveExerciseCompletion(records,{songId:'track',exercise:0},2);
    const round=new SongRoundTracker({exerciseCount:2,repetitions:2,notes:2,onComplete:r=>notifications.push(saveAchievement(records,r))});
    const exercise=new SongExerciseTracker({exerciseCount:2,repetitions:2,notes:2,onComplete:e=>{
      const result=saveExerciseCompletion(records,e,2);
      if(result==='Song cleared!') notifications.push(result);
    }});
    for(let i=0;i<8;i++){
      const event={cursor:{exercise:Math.floor(i/4),repetition:Math.floor(i%4/2)+1,note:i%2,countIn:0},songId:'track',mode:'all',audioAt:i,audioEnd:i+1};
      round.observe(event);exercise.observe(event);
    }
    round.flush(8);exercise.flush(8);
    expect(notifications).toEqual(['Song cleared!']);
    expect(records.track).toEqual({bestMs:8000,perfect:true,perfectMs:8000});
  });
  it('starting standard playback halfway through earns individual progress, but no full round time',()=>{
    const s=exerciseSetup();
    for(let ex=1;ex<3;ex++)for(let i=0;i<4;i++)s.note(ex,i,ex*4+i,{mode:'all'});
    s.flush(12);
    expect(s.rounds).toHaveLength(0);
    expect(s.finished).toEqual([{songId:'track',exercise:1},{songId:'track',exercise:2}]);
  });
  it('existing time records remain cleared and are never overwritten by a standalone exercise',()=>{
    const storage=fakeStorage({[achievementKey('akcenty')]:JSON.stringify({old:{bestMs:1331000,perfect:false}})});
    const records=readAchievements(storage,'akcenty');
    expect(isSongCleared(records.old)).toBe(true);
    expect(saveExerciseCompletion(records,{songId:'old',exercise:5},12)).toBe(null);
    expect(records.old).toEqual({bestMs:1331000,perfect:false});
  });
});

describe('Loop Selected exercise notifications', () => {
  it('only notifies a first completion for the selected song, including across reloads and modes', () => {
    for (const [scope, count] of [['akcenty', 12], [ACCENTS_SIXTEENTHS_SCOPE, 12], ['stick', 24]]) {
      const storage = fakeStorage();
      let records = readAchievements(storage, scope);
      const award = (songId, exercise, mode) => exerciseCompletionNotification(
        saveExerciseCompletion(records, {songId, exercise}, count), mode);
      expect(award('song', 0, 'all')).toBe(null);
      expect(award('song', 0, 'loop')).toBe(null);
      expect(award('song', 1, 'loop')).toEqual({message: 'Exercise complete', detail: null});
      expect(award('song', 1, 'loop')).toBe(null);
      storage.setItem(achievementKey(scope), JSON.stringify(records));
      records = readAchievements(storage, scope);
      expect(award('song', 1, 'loop')).toBe(null);
      expect(award(null, 2, 'loop')).toBe(null);
      expect(award('other-song', 1, 'loop')).toEqual({message: 'Exercise complete', detail: null});
      for (let ex = 2; ex < count - 1; ex++) expect(award('song', ex, 'all')).toBe(null);
      expect(award('song', count - 1, 'loop')).toEqual({message: 'Exercise complete', detail: 'Song cleared!'});
      expect(award('song', count - 1, 'loop')).toBe(null);
      expect(award('song', 0, 'loop')).toBe(null);
      for (let ex = 0; ex < count; ex++) {
        const notification = award('standard-song', ex, 'all');
        expect(notification).toEqual(ex === count - 1 ? {message: 'Song cleared!', detail: null} : null);
      }
    }
  });
  it('waits for all twenty repetitions with music and never notifies on repeats', () => {
    const notifications = [], records = Object.create(null);
    const tracker = new SongExerciseTracker({
      exerciseCount: 12, repetitions: REPETITIONS, notes: NOTES_PER_EXERCISE,
      onComplete: e => {
        const n = exerciseCompletionNotification(saveExerciseCompletion(records, e, 12), 'loop');
        if (n) notifications.push(n);
      }
    });
    let time = 0;
    function playBlock(songId) {
      let cursor = startCursor('loop', 0, false);
      for (let i = 0; i < REPETITIONS * NOTES_PER_EXERCISE; i++) {
        tracker.observe({cursor, songId, mode: 'loop', audioAt: time, audioEnd: time + .25});
        cursor = advanceCursor(cursor, 'loop', 12);
        time += .25;
      }
    }
    playBlock(null); tracker.flush(time);
    expect(notifications).toHaveLength(0);
    playBlock('song'); tracker.flush(time - .01);
    expect(notifications).toHaveLength(0);
    tracker.flush(time);
    expect(notifications).toEqual([{message: 'Exercise complete', detail: null}]);
    playBlock('song'); tracker.flush(time);
    expect(notifications).toHaveLength(1);
  });
});
