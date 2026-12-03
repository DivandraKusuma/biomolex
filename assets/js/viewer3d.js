/**
 * viewer3d.js — penampil molekul 3D interaktif
 *
 * Draws a 3D conformer computed by RDKit (ETKDG + MMFF94) onto a <canvas>.
 * No outside library: atoms are drawn as gradient spheres and bonds as rods,
 * then everything is sorted by depth (the painter's algorithm) so that nearer
 * parts cover the ones behind them.
 *
 * Interaction: drag to rotate, scroll to zoom, release to resume the slow spin.
 * Touch works on phones.
 */

import { onFrame, prefersReducedMotion } from './ticker.js';

const DEG = Math.PI / 180;

function rotate(p, rx, ry) {
  const cy = Math.cos(ry); const sy = Math.sin(ry);
  const cx = Math.cos(rx); const sx = Math.sin(rx);
  const x1 = p[0] * cy + p[2] * sy;
  const z1 = -p[0] * sy + p[2] * cy;
  const y2 = p[1] * cx - z1 * sx;
  const z2 = p[1] * sx + z1 * cx;
  return [x1, y2, z2];
}

/** Mix a colour towards black or white to suggest depth. */
function shade(hex, amount) {
  const n = parseInt(hex.slice(1), 16);
  let r = (n >> 16) & 255; let g = (n >> 8) & 255; let b = n & 255;
  if (amount >= 0) {
    r += (255 - r) * amount; g += (255 - g) * amount; b += (255 - b) * amount;
  } else {
    const k = 1 + amount; r *= k; g *= k; b *= k;
  }
  return `rgb(${r | 0},${g | 0},${b | 0})`;
}

export function createViewer(canvas, opts = {}) {
  const ctx = canvas.getContext('2d');
  const state = {
    mol: null,
    rx: -0.26, ry: 0.5,
    zoom: opts.zoom ?? 1,
    spin: opts.spin !== false,
    speed: opts.speed ?? 0.0042,
    dragging: false,
    lastX: 0, lastY: 0,
    raf: 0,
    hidden: false,
    labels: opts.labels ?? false,
  };

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const r = canvas.getBoundingClientRect();
    if (!r.width || !r.height) return false;
    const w = Math.round(r.width * dpr); const h = Math.round(r.height * dpr);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    return true;
  }

  function draw() {
    if (!state.mol || !resize()) return;
    const { atoms, bonds, scale } = state.mol;
    const W = canvas.width; const H = canvas.height;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    ctx.clearRect(0, 0, W, H);

    const unit = (Math.min(W, H) / 2) * 0.82 * state.zoom / (scale || 4);
    const cx = W / 2; const cy = H / 2;

    // 1. rotate every atom and project it to the screen
    const pts = atoms.map((a) => {
      const p = rotate(a.p, state.rx, state.ry);
      return { x: cx + p[0] * unit, y: cy - p[1] * unit, z: p[2], a };
    });
    const zs = pts.map((p) => p.z);
    const zMin = Math.min(...zs); const zMax = Math.max(...zs);
    const zSpan = (zMax - zMin) || 1;
    const depth = (z) => (z - zMin) / zSpan;          // 0 = paling jauh, 1 = paling dekat

    // 2. collect the drawables (bonds and atoms) and sort them by depth
    const items = [];
    for (const b of bonds) {
      const p1 = pts[b.a]; const p2 = pts[b.b];
      items.push({ z: (p1.z + p2.z) / 2, kind: 'bond', p1, p2, order: b.o });
    }
    for (const p of pts) items.push({ z: p.z, kind: 'atom', p });
    items.sort((u, v) => u.z - v.z);

    const bondW = Math.max(2.2, 3.4 * dpr * state.zoom);

    for (const it of items) {
      if (it.kind === 'bond') {
        const d = depth(it.z);
        const w = bondW * (0.72 + 0.38 * d);
        // each half of a bond takes the colour of the atom at its end
        const mx = (it.p1.x + it.p2.x) / 2; const my = (it.p1.y + it.p2.y) / 2;
        for (const [from, to] of [[it.p1, { x: mx, y: my }], [it.p2, { x: mx, y: my }]]) {
          ctx.strokeStyle = shade(from.a.c, -0.30 + 0.34 * d);
          ctx.lineWidth = w; ctx.lineCap = 'round';
          ctx.beginPath(); ctx.moveTo(from.x, from.y); ctx.lineTo(to.x, to.y); ctx.stroke();
        }
        if (it.order === 2) {
          // ikatan rangkap: garis tipis sejajar
          const dx = it.p2.x - it.p1.x; const dy = it.p2.y - it.p1.y;
          const len = Math.hypot(dx, dy) || 1;
          const ox = (-dy / len) * w * 0.52; const oy = (dx / len) * w * 0.52;
          ctx.strokeStyle = shade(it.p1.a.c, 0.26);
          ctx.lineWidth = Math.max(1, w * 0.26);
          ctx.beginPath();
          ctx.moveTo(it.p1.x + ox, it.p1.y + oy); ctx.lineTo(it.p2.x + ox, it.p2.y + oy); ctx.stroke();
        }
      } else {
        const { p } = it;
        const d = depth(p.z);
        const r = Math.max(3, p.a.r * unit * 0.42 * (0.80 + 0.26 * d));
        const g = ctx.createRadialGradient(p.x - r * 0.36, p.y - r * 0.40, r * 0.08, p.x, p.y, r);
        g.addColorStop(0, shade(p.a.c, 0.52));
        g.addColorStop(0.55, shade(p.a.c, 0.04 + 0.16 * d));
        g.addColorStop(1, shade(p.a.c, -0.40 + 0.18 * d));
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2); ctx.fill();
        // a small highlight, so it reads as a sphere
        ctx.fillStyle = `rgba(255,255,255,${0.16 + 0.16 * d})`;
        ctx.beginPath(); ctx.arc(p.x - r * 0.34, p.y - r * 0.38, r * 0.26, 0, Math.PI * 2); ctx.fill();

        if (state.labels && p.a.e !== 'C' && r > 7 * dpr) {
          ctx.fillStyle = 'rgba(255,255,255,.96)';
          ctx.font = `700 ${Math.round(r * 0.95)}px system-ui, sans-serif`;
          ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.fillText(p.a.e, p.x, p.y + r * 0.04);
        }
      }
    }
  }

  // One shared clock: this never opens a requestAnimationFrame loop of its own.
  const unsubscribe = onFrame((dt) => {
    if (!state.spin || state.dragging || state.hidden || prefersReducedMotion()) return;
    state.ry += state.speed * dt * 60;
    draw();
  });

  /* ------------------------------------------------------------ interaksi */
  const onDown = (e) => {
    state.dragging = true;
    const t = e.touches ? e.touches[0] : e;
    state.lastX = t.clientX; state.lastY = t.clientY;
    if (e.cancelable) e.preventDefault();
  };
  const onMove = (e) => {
    if (!state.dragging) return;
    const t = e.touches ? e.touches[0] : e;
    state.ry += (t.clientX - state.lastX) * 0.0095;
    state.rx += (t.clientY - state.lastY) * 0.0095;
    state.rx = Math.max(-80 * DEG, Math.min(80 * DEG, state.rx));
    state.lastX = t.clientX; state.lastY = t.clientY;
    draw();
    if (e.cancelable) e.preventDefault();
  };
  const onUp = () => { state.dragging = false; };
  const onWheel = (e) => {
    state.zoom = Math.max(0.55, Math.min(2.4, state.zoom * (e.deltaY > 0 ? 0.92 : 1.08)));
    draw();
    e.preventDefault();
  };

  canvas.addEventListener('pointerdown', onDown);
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  canvas.addEventListener('touchstart', onDown, { passive: false });
  canvas.addEventListener('touchmove', onMove, { passive: false });
  canvas.addEventListener('touchend', onUp);
  if (opts.wheel !== false) canvas.addEventListener('wheel', onWheel, { passive: false });

  const ro = new ResizeObserver(() => draw());
  ro.observe(canvas);

  // save power: stop drawing while the canvas is off screen
  const io = new IntersectionObserver((entries) => {
    state.hidden = !entries[0].isIntersecting;
  }, { threshold: 0.02 });
  io.observe(canvas);

  draw();

  return {
    setMolecule(mol) { state.mol = mol; state.ry = 0.5; state.rx = -0.26; draw(); },
    setSpin(on) { state.spin = on; },
    setLabels(on) { state.labels = on; draw(); },
    reset() { state.rx = -0.26; state.ry = 0.5; state.zoom = opts.zoom ?? 1; draw(); },
    redraw: draw,
    destroy() {
      unsubscribe();
      ro.disconnect(); io.disconnect();
      canvas.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('wheel', onWheel);
    },
  };
}
