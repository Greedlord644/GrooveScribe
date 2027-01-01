import {describe,it,expect} from 'vitest';
import {createPracticeWakeLock} from '../js/screen_wake_lock.js';
function setup() {
  const doc=new EventTarget();doc.visibilityState='visible';
  const win=new EventTarget();
  let requests=0,stopped=0,watch,lock;
  const nav={wakeLock:{request:async type=>{
    expect(type).toBe('screen');requests++;
    lock=new EventTarget();lock.released=false;
    lock.release=async()=>{lock.released=true;lock.dispatchEvent(new Event('release'));};
    return lock;
  }}};
  const wake=createPracticeWakeLock({doc,win,nav,setTimer:fn=>{watch=fn;return 1;},clearTimer:()=>{stopped++;}});
  return {doc,win,nav,wake,requests:()=>requests,stopped:()=>stopped,lock:()=>lock,watch:()=>watch()};
}
describe('Screen Wake Lock',()=>{
  it('requests at playback, never duplicates an active lock, releases on pause',async()=>{
    const s=setup();await s.wake.setPlaying(true);await s.watch();
    expect(s.requests()).toBe(1);expect(s.lock().released).toBe(false);
    await s.wake.setPlaying(false);expect(s.lock().released).toBe(true);
    expect(s.stopped()).toBe(1);await s.watch();expect(s.requests()).toBe(1);
  });
  it('reacquires after unexpected OS release while playback continues',async()=>{
    const s=setup();await s.wake.setPlaying(true);await s.lock().release();
    await s.watch();expect(s.requests()).toBe(2);expect(s.lock().released).toBe(false);
  });
  it('releases when hidden, recovers when visible, releases on navigation',async()=>{
    const s=setup();await s.wake.setPlaying(true);
    s.doc.visibilityState='hidden';s.doc.dispatchEvent(new Event('visibilitychange'));
    expect(s.lock().released).toBe(true);await s.watch();expect(s.requests()).toBe(1);
    s.doc.visibilityState='visible';s.doc.dispatchEvent(new Event('visibilitychange'));
    await Promise.resolve();expect(s.requests()).toBe(2);
    s.win.dispatchEvent(new Event('pagehide'));expect(s.lock().released).toBe(true);
  });
  it('releases a request which was still pending when playback paused',async()=>{
    const s=setup();let resolve;
    const delayed=new EventTarget();delayed.released=false;
    delayed.release=async()=>{delayed.released=true;};
    s.nav.wakeLock.request=()=>new Promise(r=>{resolve=r;});
    const result=s.wake.setPlaying(true);s.wake.setPlaying(false);
    resolve(delayed);await result;
    expect(delayed.released).toBe(true);
  });
  it('handles denial and unsupported API without interrupting playback',async()=>{
    const s=setup();s.nav.wakeLock.request=async()=>{throw Error('denied');};
    await s.wake.setPlaying(true);await s.watch();s.wake.setPlaying(false);
    delete s.nav.wakeLock;await s.wake.setPlaying(true);
    expect(s.requests()).toBe(0);
  });
});
