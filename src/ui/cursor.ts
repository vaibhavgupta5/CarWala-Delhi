/**
 * Hides the mouse cursor over the game view after a moment of not moving it, so it doesn't sit
 * in the middle of the road while you drive. Menus and panels sit above the canvas, so the
 * cursor over them is never hidden.
 */
export function autoHideCursor(idleMs = 2200) {
  let timer = 0;
  const wake = () => {
    document.body.classList.remove('cursor-idle');
    clearTimeout(timer);
    timer = window.setTimeout(() => document.body.classList.add('cursor-idle'), idleMs);
  };
  window.addEventListener('pointermove', wake, { passive: true });
  window.addEventListener('pointerdown', wake, { passive: true });
  wake();
}
