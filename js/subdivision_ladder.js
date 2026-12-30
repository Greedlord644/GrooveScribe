// Fixed, one-system practice engraving, using the existing GrooveScribe MIDI player.
// Both the groove data and the notation are derived from the same subdivisions.
export const LADDER_SUBDIVISIONS = Object.freeze([1, 2, 3, 4]);
export const LADDER_PAGE = 'subdivision-ladder';
export const LADDER_RETURN_KEY = 'groovescribe.ladderReturnQuery.v1';

export function isLadderPage(search) {
  return new URLSearchParams(search).get('Exercise') === LADDER_PAGE;
}

export function ladderPageQuery(tempo, metronomeFrequency) {
  const pattern = LADDER_SUBDIVISIONS.map(n =>
    Array.from({length: 48}, (_, i) => i % (12 / n) === 0 ? 'o' : '-').join('')
  ).join('|');
  const empty = Array(4).fill('-'.repeat(48)).join('|');
  return '?TimeSig=4/4&Div=48&measures=4&Tempo=' + encodeURIComponent(tempo) +
    '&Swing=0&MetronomeFreq=' + encodeURIComponent(metronomeFrequency) +
    '&title=Subdivision%20ladder&S=' + encodeURIComponent(pattern) +
    '&H=' + encodeURIComponent(empty) + '&K=' + encodeURIComponent(empty);
}

// MIDI callbacks report progress in fractions of the entire groove; round to
// the nearest mixed-grid tick before choosing the note at/before that tick.
export function ladderNoteAtProgress(progress) {
  if (!Number.isFinite(progress) || progress < 0 || progress >= 1) return -1;
  const tick = Math.min(191, Math.round(progress * 192));
  const bar = Math.floor(tick / 48);
  const subdivision = LADDER_SUBDIVISIONS[bar];
  return LADDER_SUBDIVISIONS.slice(0, bar).reduce((sum, n) => sum + 4 * n, 0) +
    Math.floor((tick % 48) / (12 / subdivision));
}

export function renderLadderScore(uniqueIndex, highlighted = -1) {
  const noteY = 87, stemY = 37, stemOffset = 6.9;
  const staffStart = 17, staffEnd = 1243;
  const barWidths = [170, 230, 315, 420];
  let left = 108, noteIndex = 0;
  let highlights = '', notation = '';
  for (let bar = 0; bar < LADDER_SUBDIVISIONS.length; bar++) {
    const n = LADDER_SUBDIVISIONS[bar], width = barWidths[bar];
    const slot = (width - 18) / (4 * n);
    for (let beat = 0; beat < 4; beat++) {
      const firstX = left + 9 + (beat * n + 0.5) * slot;
      const lastX = firstX + (n - 1) * slot;
      for (let j = 0; j < n; j++) {
        const x = firstX + j * slot;
        const id = 'abcNoteNum_' + uniqueIndex + '_' + noteIndex;
        highlights += '<rect id="' + id + '" class="ladder-note-highlight' +
          (noteIndex === highlighted ? ' highlighted' : '') + '" x="' + (x - slot / 2) +
          '" y="12" width="' + slot + '" height="111" rx="2"/>';
        notation += '<ellipse cx="' + x + '" cy="' + noteY + '" rx="8.1" ry="5.8" transform="rotate(-19 ' + x + ' ' + noteY + ')"/>' +
          '<path d="M' + (x + stemOffset) + ' ' + (noteY - 1) + 'V' + stemY + '" stroke="currentColor" stroke-width="1.7" fill="none"/>';
        noteIndex++;
      }
      if (n > 1) {
        const beamX = firstX + stemOffset - 0.85;
        const beamWidth = lastX - firstX + 1.7;
        notation += '<rect x="' + beamX + '" y="' + stemY + '" width="' + beamWidth + '" height="5"/>';
        if (n === 4) notation += '<rect x="' + beamX + '" y="' + (stemY + 9) + '" width="' + beamWidth + '" height="4.5"/>';
      }
      if (n === 3) notation += '<text x="' + ((firstX + lastX) / 2 + stemOffset) + '" y="28" font-size="17" font-style="italic" text-anchor="middle" font-family="Georgia, serif">3</text>';
    }
    left += width;
    notation += '<path d="M' + left + ' 63V111" stroke="currentColor" stroke-width="1.4"/>';
  }
  let staff = '';
  for (let y = 63; y <= 111; y += 12) staff += '<path d="M' + staffStart + ' ' + y + 'H' + staffEnd + '" stroke="currentColor" stroke-width="1.05"/>';
  return '<svg class="ladder-score" viewBox="0 0 1260 134" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Subdivision ladder: one bar of quarter notes, eighth notes, eighth-note triplets, and sixteenth notes">' +
    highlights + '<g fill="currentColor">' + staff +
    '<path d="M30 66H43V108H30Z" fill="none" stroke="currentColor" stroke-width="2"/>' +
    '<text x="74" y="85" font-family="Georgia, serif" font-weight="bold" font-size="28" text-anchor="middle">4</text>' +
    '<text x="74" y="111" font-family="Georgia, serif" font-weight="bold" font-size="28" text-anchor="middle">4</text>' +
    notation + '</g></svg>';
}

// The fixed score replaces only the visual renderer. Tempo, MIDI audio, loops,
// count-in, solo, timers, volume, backing music and keyboard shortcuts are
// still provided by the original groove player.
export function installLadderView(writer) {
  const utils = writer.myGrooveUtils;
  const target = document.getElementById('svgTarget');
  writer.displayNewSVG = () => {
    target.innerHTML = renderLadderScore(utils.grooveUtilsUniqueIndex, utils.abcNoteNumCurrentlyHighlighted);
  };
  utils.highlightNoteInABCSVGFromPercentComplete = progress => {
    utils.highlightNoteInABCSVGByIndex(utils.practiceCountIn ? -1 : ladderNoteAtProgress(progress));
  };
  document.getElementById('ladderEdit').addEventListener('click', event => {
    event.preventDefault();
    const params = new URLSearchParams(window.location.search);
    params.delete('Exercise');
    params.delete('Mode');
    window.location.href = './index.html?' + params.toString();
  });
  const back = document.getElementById('ladderBack');
  try {
    const query = sessionStorage.getItem(LADDER_RETURN_KEY);
    if (query?.startsWith('?') && !isLadderPage(query)) back.href = './index.html' + query;
  } catch { /* use the default editor link */ }
}
