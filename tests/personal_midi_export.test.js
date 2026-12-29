import { describe, expect, it } from 'vitest';
import * as C from '../js/constants.js';
import { PersonalMidiExport, PERSONAL_MIDI, MIDI_PPQ } from '../js/personal_midi_export.js';

// Independently decode the actual Standard MIDI file, not just the hit list.
function readFile(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ascii = (i, n) => String.fromCharCode(...bytes.slice(i, i + n));
  if (ascii(0, 4) !== 'MThd' || ascii(14, 4) !== 'MTrk') throw Error('invalid MIDI header');
  const end = 22 + view.getUint32(18);
  if (end !== bytes.length) throw Error('invalid MIDI track length');
  let i = 22;
  let tick = 0;
  let tempo, timeSig;
  const events = [];
  function vlq() {
    let v = 0, b;
    do { b = bytes[i++]; v = v * 128 + (b & 127); } while (b & 128);
    return v;
  }
  while (i < end) {
    tick += vlq();
    const status = bytes[i++];
    if (status === 0xff) {
      const type = bytes[i++], length = vlq();
      if (type === 0x51) tempo = bytes[i] * 65536 + bytes[i + 1] * 256 + bytes[i + 2];
      if (type === 0x58) timeSig = [bytes[i], 2 ** bytes[i + 1]];
      i += length;
    } else {
      events.push({tick, status, note: bytes[i++], velocity: bytes[i++]});
    }
  }
  return {ppq: view.getUint16(12), events, endTick: tick, tempo, timeSig};
}
const measure = (options = {}) => {
  const empty = () => Array(options.numNotes ?? 32).fill(false);
  return {sticking: empty(), hh: empty(), snare: empty(), kick: empty(),
    toms: [empty(), empty(), empty(), empty()], numNotes: 32, numNotesForSwing: 16, swing: 0, ...options};
};
const hits = (result) => readFile(result.bytes).events.filter(e => (e.status & 0xf0) === 0x90);
describe('personal MIDI download', () => {
  it('maps every requested drum and velocity, skips both metronome symbols', () => {
    const m = measure();
    m.hh.splice(0, 10, C.constant_ABC_HH_Normal, C.constant_ABC_HH_Open, C.constant_ABC_HH_Accent,
      C.constant_ABC_HH_Ride, C.constant_ABC_HH_Stacker, C.constant_ABC_HH_Cow_Bell, C.constant_ABC_HH_Ride_Bell,
      C.constant_ABC_HH_Metronome_Normal, C.constant_ABC_HH_Metronome_Accent, C.constant_ABC_HH_Close);
    m.snare.splice(10, 5, C.constant_ABC_SN_Normal, C.constant_ABC_SN_Accent, C.constant_ABC_SN_Ghost,
      C.constant_ABC_SN_XStick, C.constant_ABC_SN_Buzz);
    m.kick.splice(15, 2, C.constant_ABC_KI_Normal, C.constant_ABC_KI_Splash);
    [C.constant_ABC_T1_Normal, C.constant_ABC_T2_Normal, C.constant_ABC_T3_Normal, C.constant_ABC_T4_Normal]
      .forEach((v,i)=>m.toms[i][17+i]=v);
    const b = new PersonalMidiExport(120,4,4);
    b.addMeasure(m);
    const result = b.finish();
    expect(hits(result).map(({note,velocity}) => [note,velocity])).toEqual([
      [76,85],[41,85],[76,127],[51,127],[52,127],[105,127],[51,127],[76,85],
      [37,85],[37,127],[37,50],[24,100],[104,85],[36,127],[44,85],[38,127],[39,127],[45,127],[40,127],
    ]);
    expect(result.warnings).toEqual(['Ride Bell is not mapped. It will be exported as Ride.']);
    const decoded=readFile(result.bytes);
    expect(decoded.ppq).toBe(MIDI_PPQ);
    expect(decoded.tempo).toBe(500000);
    expect(decoded.timeSig).toEqual([4,4]);
    expect(decoded.endTick).toBe(3840);
    expect(decoded.events.every(e=>(e.status&15)===9)).toBe(true);
  });
  it('uses left/right/both crash sticking and warns once for unmarked crashes', () => {
    const m=measure();
    for (let i=0;i<6;i++) m.hh[i]=C.constant_ABC_HH_Crash;
    m.sticking[0]=C.constant_ABC_STICK_L;
    m.sticking[1]=C.constant_ABC_STICK_R;
    m.sticking[2]=C.constant_ABC_STICK_BOTH;
    m.sticking[4]=C.constant_ABC_STICK_COUNT;
    const b=new PersonalMidiExport(100,4,4);
    b.addMeasure(m);
    const result=b.finish();
    const notes=hits(result);
    expect(notes.map(e=>e.note)).toEqual([42,43,42,43,43,43,43]);
    expect(notes[2].tick).toBe(notes[3].tick);
    expect(notes.every(e=>e.velocity===127)).toBe(true);
    expect(result.warnings).toEqual(['Crashes without L/R sticking will be exported as right crashes (G1).']);
    expect(PERSONAL_MIDI.rideBell).toBe(53);
  });
  it('writes two non-overlapping snare notes for both flam and drag, preserves other grid events', () => {
    const m=measure();
    m.snare[0]=C.constant_ABC_SN_Flam;
    m.snare[4]=C.constant_ABC_SN_Drag;
    m.kick[4]=C.constant_ABC_KI_Normal;
    const b=new PersonalMidiExport(120,4,4);
    b.addMeasure(m);
    b.addMeasure(measure({kick:[C.constant_ABC_KI_Normal]}));
    const result=b.finish(), notes=hits(result);
    const sn=notes.filter(e=>e.note===37);
    expect(sn.length).toBe(4);
    expect(sn.every(e=>e.velocity===127)).toBe(true);
    expect(sn[0].tick).toBe(0);
    expect(sn[1].tick).toBeGreaterThan(sn[0].tick);
    expect(sn[2].tick).toBeLessThan(480);
    expect(sn[3].tick).toBe(480);
    expect(notes.filter(e=>e.note===36).map(e=>e.tick)).toEqual([480,3840]);
    const events=readFile(result.bytes).events.filter(e=>e.note===37);
    expect(events.map(e=>e.status&0xf0)).toEqual([0x90,0x80,0x90,0x80,0x90,0x80,0x90,0x80]);
    expect(readFile(result.bytes).endTick).toBe(7680);
  });
  it('preserves exact triplet measure length and swing timing', () => {
    const m=measure({numNotes:48,numNotesForSwing:12});
    m.kick[0]=m.kick[4]=m.kick[8]=C.constant_ABC_KI_Normal;
    const triplet=new PersonalMidiExport(120,4,4);
    triplet.addMeasure(m);
    expect(hits(triplet.finish()).map(e=>e.tick)).toEqual([0,320,640]);
    const sw=measure({swing:.5});
    sw.kick[0]=sw.kick[2]=sw.kick[4]=C.constant_ABC_KI_Normal;
    const swung=new PersonalMidiExport(120,4,4);
    swung.addMeasure(sw);
    expect(hits(swung.finish()).map(e=>e.tick)).toEqual([0,360,480]);
    expect(readFile(swung.finish().bytes).endTick).toBe(3840);
  });
});
