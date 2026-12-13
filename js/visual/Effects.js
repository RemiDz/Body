// One live query shared by every decorative animation. Keep the actual sound
// response visible even when the user has asked to reduce movement.
export const motionPreference = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');

// Keep the backing store and drawing coordinates aligned when opening or
// closing the file player changes the stage without resizing the window.
export function watchCanvas(effect) {
  const resize = () => effect.resize();
  const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(resize);
  observer?.observe(effect.canvas.parentElement);
  window.addEventListener('resize', resize); // Includes changes in screen density.
  resize();
  return () => {
    observer?.disconnect();
    window.removeEventListener('resize', resize);
  };
}

export function resizeCanvas(effect) {
  const { canvas, ctx } = effect;
  if (!canvas || !ctx) return;
  const { width, height } = canvas.parentElement.getBoundingClientRect();
  if (!width || !height) return;
  const ratio = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(2_000_000 / (width * height)));
  if (effect.width === width && effect.height === height && effect.ratio === ratio) return;
  Object.assign(effect, { width, height, ratio });
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  ctx.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
}
