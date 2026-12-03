/**
 * ticker.js — one clock for the whole app
 *
 * Every animated thing subscribes here instead of starting its own
 * requestAnimationFrame loop, so the browser schedules one frame callback and
 * nothing drifts out of step. The loop stops when the tab is hidden and never
 * starts at all when the visitor asks for reduced motion.
 */

const subs = new Set();
let raf = 0;
let last = 0;

const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function frame(now) {
  const dt = Math.min(64, now - last) / 1000;   // batasi lonjakan setelah tab kembali aktif
  last = now;
  for (const fn of subs) {
    try { fn(dt, now); } catch (e) { console.error(e); }
  }
  raf = subs.size ? requestAnimationFrame(frame) : 0;
}

function start() {
  if (raf || !subs.size || document.hidden) return;
  last = performance.now();
  raf = requestAnimationFrame(frame);
}

function stop() {
  if (raf) cancelAnimationFrame(raf);
  raf = 0;
}

document.addEventListener('visibilitychange', () => (document.hidden ? stop() : start()));

/** Register a per-frame function. Returns the function that unsubscribes it. */
export function onFrame(fn) {
  subs.add(fn);
  start();
  return () => {
    subs.delete(fn);
    if (!subs.size) stop();
  };
}

export const prefersReducedMotion = reduced;

/**
 * A value that chases its target like an instrument needle: quick, then damped,
 * rather than stopping dead.
 */
export function makeNeedle(initial = 0, { stiffness = 8.5, damping = 0.82 } = {}) {
  let value = initial;
  let velocity = 0;
  let target = initial;
  return {
    get value() { return value; },
    set target(v) { target = v; },
    get target() { return target; },
    jump(v) { value = v; target = v; velocity = 0; },
    step(dt) {
      if (reduced()) { value = target; velocity = 0; return value; }
      const k = Math.min(1, dt * 60) / 60;          // stabil pada frame rate apa pun
      velocity += (target - value) * stiffness * k * 60 * k;
      velocity *= damping ** (dt * 60);
      value += velocity * dt;
      if (Math.abs(target - value) < 1e-4 && Math.abs(velocity) < 1e-4) {
        value = target; velocity = 0;
      }
      return value;
    },
  };
}
