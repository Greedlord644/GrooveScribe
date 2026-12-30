// Backing tracks accept native tempos of 20–300 BPM, including hundredths.
// Keep precision for playback, sharing and records, without changing the
// integer stepping of the existing tempo sliders.
export const MIN_PRACTICE_BPM = 20;
export const MAX_PRACTICE_BPM = 300;
export function practiceTempo(value, fallback = 80) {
  if(value===null||value===undefined||String(value).trim()==='')return fallback;
  const n=Number(value);
  return Number.isFinite(n)
    ? Math.min(MAX_PRACTICE_BPM,Math.max(MIN_PRACTICE_BPM,Math.round(n*100)/100))
    : fallback;
}
export function applySelectedTrackTempo(track, setTempo) {
  const bpm=Number(track?.bpm);
  if(!Number.isFinite(bpm)||bpm<MIN_PRACTICE_BPM||bpm>MAX_PRACTICE_BPM)return false;
  setTempo(practiceTempo(bpm));
  return true;
}
