// Keep the display on only while the practice transport is playing.
// Do not use simulated input or keep the machine awake after a pause.
export function createPracticeWakeLock({
  doc = globalThis.document, nav = globalThis.navigator, win = globalThis.window,
  setTimer = setInterval, clearTimer = clearInterval
} = {}) {
  let playing = false, sentinel = null, pending = false, timer = null;
  const visible = () => doc.visibilityState === 'visible';
  const supported = () => !!nav?.wakeLock?.request;
  function release() {
    const lock = sentinel;
    sentinel = null;
    if (lock && !lock.released) void lock.release().catch(() => {});
  }
  async function ensure() {
    if (!playing || !visible() || !supported() || pending || (sentinel && !sentinel.released)) return;
    pending = true;
    try {
      const lock = await nav.wakeLock.request('screen');
      // A pause, tab switch or navigation may occur before request resolves.
      if (!playing || !visible()) {
        if (!lock.released) await lock.release();
        return;
      }
      sentinel = lock;
      lock.addEventListener('release', () => {
        if (sentinel === lock) sentinel = null;
        // The watch timer retries if the browser temporarily revoked the lock.
      });
    } catch { /* OS/power policy may deny a lock; retry while playing. */ }
    finally { pending = false; }
  }
  function setPlaying(value) {
    playing = !!value;
    if (playing && supported()) {
      if (timer === null) timer = setTimer(ensure, 15000);
      return ensure();
    }
    if (timer !== null) clearTimer(timer);
    timer = null;
    release();
  }
  doc.addEventListener('visibilitychange', () => {
    if (!visible()) release();
    else void ensure();
  });
  win.addEventListener('focus', () => void ensure());
  win.addEventListener('pagehide', () => setPlaying(false));
  return { setPlaying };
}
