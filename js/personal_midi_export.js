// Download-only MIDI profile. Playback continues using the original Groove Scribe
// soundfont mapping and MIDI generator. User octave convention: C1 = MIDI 36.
import {
  constant_ABC_HH_Accent as HH_ACCENT,
  constant_ABC_HH_Close as HH_CLOSE,
  constant_ABC_HH_Cow_Bell as COWBELL,
  constant_ABC_HH_Crash as CRASH,
  constant_ABC_HH_Normal as HH_NORMAL,
  constant_ABC_HH_Open as HH_OPEN,
  constant_ABC_HH_Ride as RIDE,
  constant_ABC_HH_Ride_Bell as RIDE_BELL,
  constant_ABC_HH_Stacker as STACKER,
  constant_ABC_KI_Normal as KICK,
  constant_ABC_KI_SandK as KICK_AND_FOOT,
  constant_ABC_KI_Splash as HH_FOOT,
  constant_ABC_SN_Accent as SN_ACCENT,
  constant_ABC_SN_Buzz as SN_BUZZ,
  constant_ABC_SN_Drag as SN_DRAG,
  constant_ABC_SN_Flam as SN_FLAM,
  constant_ABC_SN_Ghost as SN_GHOST,
  constant_ABC_SN_Normal as SN_NORMAL,
  constant_ABC_SN_XStick as SN_CROSS,
  constant_ABC_STICK_BOTH as STICK_BOTH,
  constant_ABC_STICK_L as STICK_L,
  constant_ABC_STICK_R as STICK_R,
  constant_ABC_T1_Normal as TOM1,
  constant_ABC_T2_Normal as TOM2,
  constant_ABC_T3_Normal as TOM3,
  constant_ABC_T4_Normal as TOM4,
} from './constants.js';

export const PERSONAL_MIDI = Object.freeze({
  kick: 36, snare: 37, crossStick: 24, buzz: 104,
  closedHiHat: 76, openHiHat: 41, hiHatFoot: 44,
  crashLeft: 42, crashRight: 43, stacker: 52, ride: 51,
  // Unassigned slots keep the old, non-colliding numbers.
  rideBell: 53, cowbell: 105,
  tom1: 38, tom2: 39, tom3: 45, tom4: 40,
});
export const MIDI_PPQ = 960;
const CHANNEL = 9; // MIDI channel 10 (percussion)
const RIDE_BELL_WARNING = 'Ride Bell is not mapped. It will be exported as Ride.';
const CRASH_WARNING = 'Crashes without L/R sticking will be exported as right crashes (G1).';
const VELOCITY = Object.freeze({ max: 127, normal: 85, ghost: 50, crossStick: 100 });
const DEFAULT_CRASH = PERSONAL_MIDI.crashRight;

const tomNotes = new Map([
  [TOM1, PERSONAL_MIDI.tom1], [TOM2, PERSONAL_MIDI.tom2],
  [TOM3, PERSONAL_MIDI.tom3], [TOM4, PERSONAL_MIDI.tom4],
]);

function variableLength(value) {
  let n = Math.max(0, Math.round(value));
  const result = [n & 0x7f];
  while ((n >>>= 7) > 0) result.unshift((n & 0x7f) | 0x80);
  return result;
}
function uint32(value) {
  return [(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];
}
function ascii(text) {
  return [...text].map(char => char.charCodeAt(0));
}

/** A single-track, 960 PPQ Standard MIDI file with explicitly terminated notes. */
export class PersonalMidiExport {
  constructor(tempo, timeSigTop, timeSigBottom) {
    this.tempo = tempo;
    this.timeSigTop = timeSigTop;
    this.timeSigBottom = timeSigBottom;
    this.hits = [];
    this.warnings = new Set();
    this.endTick = 0;
  }
  millisecondsToTicks(ms) {
    return Math.max(1, Math.round(ms * this.tempo * MIDI_PPQ / 60000));
  }
  addHit(tick, note, velocity) {
    this.hits.push({ tick: Math.max(0, Math.round(tick)), note, velocity });
  }
  addMeasure({ sticking, hh, snare, kick, toms, numNotes, numNotesForSwing, swing }) {
    if (!numNotes) return;
    const measureLength = MIDI_PPQ * 4 * this.timeSigTop / this.timeSigBottom;
    const step = measureLength / numNotes;
    const swingAmount = Number.isFinite(swing) && swing >= 0 && swing <= .99 ? swing : 0;
    const scaler = numNotes / numNotesForSwing;
    const starts = [this.endTick];
    let position = this.endTick;
    for (let i = 0; i < numNotes; i++) {
      let duration = step;
      // The same swing subdivision and long-short pattern as the existing renderer.
      if (swingAmount && scaler > 0) {
        const val = i % (4 * scaler);
        duration *= val < scaler || (val >= 2 * scaler && val < 3 * scaler)
          ? 1 + swingAmount : 1 - swingAmount;
      }
      position += duration;
      starts.push(Math.round(position));
    }
    const measureEnd = this.endTick + Math.round(measureLength);
    starts[numNotes] = measureEnd;
    for (let i = 0; i < numNotes; i++) {
      const t = starts[i];
      const hit = (note, velocity = VELOCITY.max, at = t) => this.addHit(at, note, velocity);
      // The metronome is deliberately never exported, including explicit click
      // lane symbols. The editor's metronome Solo setting has no effect here.
      switch (hh[i]) {
        case HH_NORMAL: case HH_CLOSE: hit(PERSONAL_MIDI.closedHiHat, VELOCITY.normal); break;
        case HH_ACCENT: hit(PERSONAL_MIDI.closedHiHat); break;
        case HH_OPEN: hit(PERSONAL_MIDI.openHiHat, VELOCITY.normal); break;
        case COWBELL: hit(PERSONAL_MIDI.cowbell); break;
        case STACKER: hit(PERSONAL_MIDI.stacker); break;
        case RIDE: hit(PERSONAL_MIDI.ride); break;
        case RIDE_BELL:
          this.warnings.add(RIDE_BELL_WARNING);
          hit(PERSONAL_MIDI.ride);
          break;
        case CRASH:
          if (sticking[i] === STICK_BOTH) {
            hit(PERSONAL_MIDI.crashLeft);
            hit(PERSONAL_MIDI.crashRight);
          } else if (sticking[i] === STICK_L) {
            hit(PERSONAL_MIDI.crashLeft);
          } else if (sticking[i] === STICK_R) {
            hit(PERSONAL_MIDI.crashRight);
          } else {
            this.warnings.add(CRASH_WARNING);
            hit(DEFAULT_CRASH);
          }
          break;
        default: break;
      }
      switch (snare[i]) {
        case SN_NORMAL: hit(PERSONAL_MIDI.snare, VELOCITY.normal); break;
        case SN_ACCENT: hit(PERSONAL_MIDI.snare); break;
        case SN_GHOST: hit(PERSONAL_MIDI.snare, VELOCITY.ghost); break;
        case SN_CROSS: hit(PERSONAL_MIDI.crossStick, VELOCITY.crossStick); break;
        case SN_BUZZ: hit(PERSONAL_MIDI.buzz, VELOCITY.normal); break;
        case SN_FLAM: case SN_DRAG: {
          // Two independently terminated strokes, at max velocity as requested.
          // Keep the main stroke on-grid; only the very first beat cannot have
          // an earlier MIDI event, so put its second stroke just after the beat.
          const nominal = this.millisecondsToTicks(snare[i] === SN_FLAM ? 15 : 30);
          const available = i > 0 ? t - starts[i - 1] : starts[i + 1] - t;
          const gap = Math.max(1, Math.min(nominal, Math.floor(available * .4)));
          if (t >= gap) {
            hit(PERSONAL_MIDI.snare, VELOCITY.max, t - gap);
            hit(PERSONAL_MIDI.snare, VELOCITY.max, t);
          } else {
            hit(PERSONAL_MIDI.snare, VELOCITY.max, t);
            hit(PERSONAL_MIDI.snare, VELOCITY.max, t + gap);
          }
          break;
        }
        default: break;
      }
      if (kick[i] === KICK || kick[i] === KICK_AND_FOOT) hit(PERSONAL_MIDI.kick);
      if (kick[i] === HH_FOOT || kick[i] === KICK_AND_FOOT) hit(PERSONAL_MIDI.hiHatFoot, VELOCITY.normal);
      for (const tom of toms) {
        const note = tomNotes.get(tom[i]);
        if (note !== undefined) hit(note);
      }
    }
    this.endTick = measureEnd;
  }
  finish() {
    // De-duplicate simultaneous hits of the exact same pitch. Make every note
    // short enough to terminate before the next hit of that pitch, so rolls,
    // flams and drags remain distinct when imported into a DAW.
    const byPitch = new Map();
    for (const h of this.hits) {
      if (!byPitch.has(h.note)) byPitch.set(h.note, new Map());
      const at = byPitch.get(h.note);
      at.set(h.tick, Math.max(h.velocity, at.get(h.tick) || 0));
    }
    const events = [];
    const nominalLength = this.millisecondsToTicks(35);
    for (const [note, pitchHits] of byPitch) {
      const times = [...pitchHits.keys()].sort((a, b) => a - b);
      times.forEach((tick, i) => {
        const next = times[i + 1] ?? this.endTick;
        const length = Math.max(1, Math.min(nominalLength, next - tick, this.endTick - tick));
        events.push({tick, priority: 1, bytes: [0x90 | CHANNEL, note, pitchHits.get(tick)]});
        events.push({tick: tick + length, priority: 0, bytes: [0x80 | CHANNEL, note, 0]});
      });
    }
    events.sort((a, b) => a.tick - b.tick || a.priority - b.priority);
    const microsecondsPerQuarter = Math.round(60000000 / this.tempo);
    const track = [
      0, 0xff, 0x51, 3,
      (microsecondsPerQuarter >>> 16) & 255, (microsecondsPerQuarter >>> 8) & 255, microsecondsPerQuarter & 255,
      0, 0xff, 0x58, 4, this.timeSigTop, Math.log2(this.timeSigBottom), 24, 8,
    ];
    let last = 0;
    for (const e of events) {
      track.push(...variableLength(e.tick - last), ...e.bytes);
      last = e.tick;
    }
    track.push(...variableLength(Math.max(0, this.endTick - last)), 0xff, 0x2f, 0);
    const bytes = new Uint8Array([
      ...ascii('MThd'), ...uint32(6), 0, 0, 0, 1, MIDI_PPQ >>> 8, MIDI_PPQ & 255,
      ...ascii('MTrk'), ...uint32(track.length), ...track,
    ]);
    return { bytes, warnings: [...this.warnings] };
  }
}
