// A text-selection drag may end outside a popup. Browsers can then dispatch
// a click on the nearest shared ancestor (often body), which is not an
// intentional outside click. Let the original pointer-down determine intent.
export function protectMenuSelection(menu, isOpen, doc = document) {
  let beganInside = false;
  doc.addEventListener('pointerdown', event => {
    beganInside = isOpen() && menu.contains(event.target);
  }, true);
  doc.addEventListener('pointercancel', () => { beganInside = false; }, true);
  doc.addEventListener('click', event => {
    const startedInside = beganInside;
    beganInside = false;
    // Keyboard-activated clicks have detail 0 and are not selection drags.
    if (startedInside && isOpen() && event.detail > 0 && !menu.contains(event.target)) {
      event.preventDefault();
      event.stopPropagation();
    }
  }, true);
}
