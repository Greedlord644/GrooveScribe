// Practice conversion of the user's supplied "Akcenty" score, printed page 4
// (PDF page 6). Only the supplied two-bar eighth-note exercises are used.
import { constant_OUR_MIDI_SNARE_ACCENT, constant_OUR_MIDI_SNARE_GHOST,
  constant_OUR_MIDI_VELOCITY_ACCENT, constant_OUR_MIDI_VELOCITY_GHOST } from './constants.js';

// Accent positions are numbered from 1 to 8 independently in each bar.
const accents = [
  [[1,5], [1,5,7]], // User confirmed extra accent: second bar, seventh eighth note.
  [[1,5], [2,6]],
  [[1,5], [2,3,6,7]],
  [[1,5], [3,4]],
  [[1,5], [1,2,5,6]],
  [[1,2,5], [1,2,5]],
  [[1,2,6], [1,2,6]],
  [[1,2,5,6], [1,2,5,6]],
  [[1,2,6,7], [1,2,6,7]],
  [[1,2,7,8], [2,3,6,7]],
  [[1,2,5,6,8], [1,4,5,8]],
  [[1,2,4,5,8], [1,4,5]],
];
export const ACCENT_EXERCISES = Object.freeze(accents.map(bars => bars.map(positions =>
  Array.from({length: 8}, (_, i) => positions.includes(i + 1) ? 'A' : 'G').join('')
).join('')));

export function accentSample(stroke) {
  return stroke === 'A'
    ? {note: constant_OUR_MIDI_SNARE_ACCENT, velocity: constant_OUR_MIDI_VELOCITY_ACCENT}
    : {note: constant_OUR_MIDI_SNARE_GHOST, velocity: constant_OUR_MIDI_VELOCITY_GHOST};
}
