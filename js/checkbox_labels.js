// Let native HTML labels activate their checkboxes, even in a popup that
// closes when focus leaves it. A mouse press on label text can otherwise
// move focus out of the popup before the label's click activates its input.
export function installCheckboxLabels(doc = document) {
  doc.addEventListener('mousedown', event => {
    if (event.button !== 0) return;
    const target = event.target;
    const label = target?.closest?.('label');
    const control = label?.control;
    if (control?.type !== 'checkbox' || control.disabled) return;
    // Keep direct checkbox clicks and other interactive descendants native.
    if (target.closest('input, button, select, textarea, a[href], [contenteditable="true"]')) return;
    // Prevent the premature focus change, NOT the click. The label's native
    // activation will focus the checkbox and dispatch one input/change pair.
    event.preventDefault();
  }, true);
}
