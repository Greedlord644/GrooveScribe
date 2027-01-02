import { installCheckboxLabels } from './checkbox_labels.js?v=1';
import { installBackup } from './backup_ui.js?v=3';
// Modified 2026-12-29: initialize the personal groove library and practice navigation.
// ES-module entry point for the Groove Scribe authoring app (index.html).
//
// Historically index.html loaded groove_writer/groove_utils/grooves as classic
// <script> tags and built its dynamic DOM at parse time with document.write()
// against the synchronous globals. Under native ES modules (which are deferred),
// that no longer works, so this module owns the bootstrap: it imports the app,
// re-exposes the public API on window for the inline HTML onclick handlers, and
// builds the same dynamic DOM into placeholder containers after parse.

import { GrooveWriter } from './groove_writer.js?v=14';
import { GrooveUtils } from './groove_utils.js?v=11';
import { grooves } from './grooves.js';
import { installGroovePractice } from './groove_practice.js?v=6';
import { installGrooveBacking } from './backing_ui.js?v=34';
import { installExercises } from './exercises.js?v=3';
import { isLadderPage, ladderPageQuery, LADDER_PAGE, installLadderView } from './subdivision_ladder.js?v=1';
import { installPersonalGrooves } from './personal_grooves.js?v=14';

installCheckboxLabels();

// Inline HTML handlers (onclick="myGrooveWriter.…") and other consumers still
// reference these as globals, so expose them on window.
window.GrooveWriter = GrooveWriter;
window.GrooveUtils = GrooveUtils;
window.grooves = grooves;

const ladderMode = isLadderPage(window.location.search);
if (ladderMode) {
  // Always load the fixed exercise pattern, including when opening a bookmark.
  const params = new URLSearchParams(window.location.search);
  const tempo = Number(params.get('Tempo') || 80);
  const frequency = Number(params.get('MetronomeFreq') || 0);
  const query = ladderPageQuery(Number.isFinite(tempo) ? Math.min(300, Math.max(20, tempo)) : 80,
    [0,4,8,16].includes(frequency) ? frequency : 0);
  history.replaceState(null, '', query + '&Mode=view&Exercise=' + LADDER_PAGE);
  document.body.classList.add('ladder-page');
}
const myGrooveWriter = new GrooveWriter();
window.myGrooveWriter = myGrooveWriter;
const utils = myGrooveWriter.myGrooveUtils;

// Conditional stylesheets (previously injected via document.write in <head>).
function addStylesheet(href) {
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.type = 'text/css';
  link.href = href;
  document.head.appendChild(link);
}
if (utils.grooveDBAuthoring) {
  addStylesheet('css/grooveDB_authoring.css');
}
if (utils.debugMode) {
  addStylesheet('css/groove_debug.css');
}

// Replace a placeholder element with real markup (exact replacement, no wrapper).
function replaceSlot(id, html) {
  const el = document.getElementById(id);
  if (el) el.outerHTML = html;
}
// Fill a container element's contents (matches document.write into that element).
function fillContainer(id, html) {
  const el = document.getElementById(id);
  if (el) el.innerHTML = html;
}

// Conditional left-nav buttons.
if (!utils.grooveDBAuthoring) {
  replaceSlot(
    'viewEditSwitchSlot',
    '<span class="left-button" onclick="myGrooveWriter.swapViewEditMode();">' +
      '<span class="left-button-content"><span id="view-edit-switch">Switch to EDIT mode</span></span></span>'
  );
}
if (utils.is_touch_device()) {
  replaceSlot(
    'advancedEditSlot',
    '<span class="left-button edit-block" id="advancedEditAnchor" ' +
      'onclick="event.preventDefault(); myGrooveWriter.toggleAdvancedEdit()">' +
      '<span class="left-button-content">Advanced Edit</span></span>'
  );
}

// Dynamic content regions previously built with document.write.
fillContainer('PermutationOptions', myGrooveWriter.HTMLforPermutationOptions());
const permutationButton = document.getElementById('permutationAnchor');
const permutationToggle = document.getElementById('togglePermutations');
const permutationKey = 'groovescribe.showPermutations.v1';
let showPermutations = false;
try { showPermutations = localStorage.getItem(permutationKey) === 'true'; } catch {}
function renderPermutations() {
  permutationButton.style.display = showPermutations ? '' : 'none';
  permutationToggle.textContent = showPermutations ? 'Hide Permutations' : 'Show Permutations';
}
function togglePermutations() {
  showPermutations = !showPermutations;
  if (!showPermutations) myGrooveWriter.permutationPopupClick('none');
  renderPermutations();
  try { localStorage.setItem(permutationKey, String(showPermutations)); } catch {}
}
permutationToggle.addEventListener('click', togglePermutations);
permutationToggle.addEventListener('keydown', event => {
  if(event.key==='Enter'||event.key===' '){event.preventDefault();event.stopPropagation();togglePermutations();}
});
renderPermutations();

let gridHTML = '';
for (let m = 1; m <= myGrooveWriter.numberOfMeasures(); m++) {
  gridHTML += myGrooveWriter.HTMLforStaffContainer(m, (m - 1) * myGrooveWriter.notesPerMeasure());
}
fillContainer('measureContainer', gridHTML);

installPersonalGrooves(myGrooveWriter, grooves);
installExercises(myGrooveWriter);

// Initialize the notes/player once the page has fully loaded (matches the
// original window.onload handler).
window.addEventListener('load', function () {
  if (ladderMode) installLadderView(myGrooveWriter);
  myGrooveWriter.runsOnPageLoad();
  installGroovePractice(myGrooveWriter);
  installGrooveBacking(myGrooveWriter);
  installBackup({isPlaying:()=>utils.isPlaying()});
});
