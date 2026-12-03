/**
 * charts.js — SVG instrumentation for BioMoleX
 *
 * House rules, applied to every figure here:
 *   · no gradients, no shadows — hairlines and tabular numerals only
 *   · every series is labelled in text, so colour never carries meaning alone
 *   · ordered quantities (confidence) use one hue light to dark, not a rainbow
 *   · the calibration rail is the one recurring figure and always means the
 *     same thing: where a compound sits between two real reference drugs
 */

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;')
  .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const nf = (v, d = 2) => (Number.isFinite(v) ? v.toFixed(d) : '—');
const svg = (w, h, cls = '', label = '') =>
  `<svg viewBox="0 0 ${w} ${h}" class="chart ${cls}" role="img" aria-label="${esc(label || 'chart')}"`
  + ` preserveAspectRatio="xMidYMid meet" style="max-width:${w}px">`;

function ticks(min, max, count = 5) {
  const span = max - min || 1;
  const mag = 10 ** Math.floor(Math.log10(span / count));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= span / count) || mag * 10;
  const out = [];
  for (let v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step) out.push(Math.round(v * 1e6) / 1e6);
  return out;
}

/* ───────────────────────────────────────────────────────────── tooltip */

let tipEl = null;
export function attachTooltips(root = document) {
  if (!tipEl) {
    tipEl = document.createElement('div');
    tipEl.className = 'tip';
    tipEl.setAttribute('role', 'status');
    document.body.appendChild(tipEl);
  }
  const move = (e) => {
    if (!tipEl.classList.contains('on')) return;
    const r = tipEl.getBoundingClientRect();
    let x = e.clientX + 14;
    let y = e.clientY + 16;
    if (x + r.width > innerWidth - 10) x = e.clientX - r.width - 14;
    if (y + r.height > innerHeight - 10) y = e.clientY - r.height - 16;
    tipEl.style.transform = `translate(${x}px,${y}px)`;
  };
  root.addEventListener('pointerover', (e) => {
    const t = e.target.closest?.('[data-tip]');
    if (!t) return;
    tipEl.innerHTML = t.getAttribute('data-tip');
    tipEl.classList.add('on');
    move(e);
  });
  root.addEventListener('pointermove', move);
  root.addEventListener('pointerout', (e) => {
    if (e.target.closest?.('[data-tip]')) return;
    tipEl.classList.remove('on');
  });
}

/* ═════════════════════════════════════════ 1. the calibration rail ═════ */

export const RAIL_MIN = 4;
export const RAIL_MAX = 10;

/**
 * The signature figure. A pIC50 axis with two engraved reference marks that
 * never move, so any reading is understood against real drugs rather than
 * against an abstract scale.
 *
 * @param {object[]} refs  fixed reference compounds {label, pic50, note}
 * @param {number}   value needle position (omit for an empty, idle rail)
 */
export function rail({
  value, low, high, refs = [], width = 1120, height = 168,
  showZones = true, caption = '', needleLabel = '',
}) {
  const padL = 10; const padR = 10;
  const w = width - padL - padR;
  const X = (v) => padL + ((Math.max(RAIL_MIN, Math.min(RAIL_MAX, v)) - RAIL_MIN) / (RAIL_MAX - RAIL_MIN)) * w;
  const axis = 96;

  let s = svg(width, height, 'chart--rail', `pIC50 scale from 4 to 10${Number.isFinite(value) ? `, predicted value ${nf(value)}` : ''}${refs.length ? `, reference marks at ${refs.map((r) => `${r.label} ${nf(r.pic50)}`).join(' and ')}` : ''}`);

  // potency bands, drawn as tick density rather than filled colour blocks
  if (showZones) {
    const zones = [[4, 6, 'WEAK'], [6, 7, 'MODERATE'], [7, 8, 'POTENT'], [8, 10, 'DRUG-LIKE']];
    zones.forEach(([a, b, label]) => {
      const x0 = X(a); const x1 = X(b);
      if (x1 - x0 > 56) {
        s += `<text x="${(x0 + x1) / 2}" y="${axis + 42}" class="c-axis" text-anchor="middle">${label}</text>`;
      }
    });
  }

  // the axis itself
  s += `<line x1="${X(RAIL_MIN)}" y1="${axis}" x2="${X(RAIL_MAX)}" y2="${axis}" stroke="var(--ink)" stroke-width="1.5"/>`;
  for (let v = RAIL_MIN; v <= RAIL_MAX; v += 0.25) {
    const major = Math.abs(v % 1) < 1e-9;
    const half = Math.abs((v % 1) - 0.5) < 1e-9;
    const len = major ? 9 : half ? 6 : 3.5;
    s += `<line x1="${X(v)}" y1="${axis}" x2="${X(v)}" y2="${axis + len}" stroke="var(--${major ? 'ink' : 'line-2'})" stroke-width="${major ? 1.3 : 1}"/>`;
    if (major) s += `<text x="${X(v)}" y="${axis + 23}" class="c-tick" text-anchor="middle">${v}</text>`;
  }

  // engraved reference marks
  refs.forEach((r, i) => {
    const x = X(r.pic50);
    const top = 30 + (i % 2) * 24;
    s += `<g data-tip="<b>${esc(r.label)}</b><br>pIC50 ${nf(r.pic50)} · IC50 ${nf(10 ** (9 - r.pic50), 1)} nM${r.note ? `<br>${esc(r.note)}` : ''}">
      <line x1="${x}" y1="${top + 10}" x2="${x}" y2="${axis - 9}" stroke="var(--ink)" stroke-width="1" stroke-dasharray="2 3" opacity=".55"/>
      <rect x="${x - 3}" y="${top + 4}" width="6" height="6" fill="var(--ink)"/>
      <text x="${x}" y="${top}" class="c-lab" text-anchor="middle" style="fill:var(--ink);font-size:10px;letter-spacing:.14em;text-transform:uppercase">${esc(r.label)}</text>
    </g>`;
  });

  // uncertainty band + needle
  if (Number.isFinite(value)) {
    if (Number.isFinite(low) && Number.isFinite(high)) {
      s += `<rect x="${X(low)}" y="${axis - 9}" width="${Math.max(2, X(high) - X(low))}" height="18"
        fill="var(--accent)" opacity=".16" data-tip="Uncertainty band · pIC50 ${nf(low)} to ${nf(high)}"></rect>
        <line x1="${X(low)}" y1="${axis - 9}" x2="${X(low)}" y2="${axis + 9}" stroke="var(--accent)" stroke-width="1" opacity=".55"/>
        <line x1="${X(high)}" y1="${axis - 9}" x2="${X(high)}" y2="${axis + 9}" stroke="var(--accent)" stroke-width="1" opacity=".55"/>`;
    }
    const nx = X(value);
    // if a reference mark is close by, the readout steps aside instead of sitting on top of it
    const crowded = refs.some((r) => Math.abs(X(r.pic50) - nx) < 54);
    const side = crowded ? (value > 7 ? -1 : 1) : 0;
    const tx = nx + side * 13;
    const anchor = side === 0 ? 'middle' : side < 0 ? 'end' : 'start';
    s += `<g class="rail-needle" data-tip="<b>Predicted pIC50 ${nf(value)}</b>">
      <line x1="${nx}" y1="${axis - 30}" x2="${nx}" y2="${axis + 14}" stroke="var(--accent)" stroke-width="2"/>
      <path d="M${nx - 6} ${axis - 30} L${nx + 6} ${axis - 30} L${nx} ${axis - 20} Z" fill="var(--accent)"/>
      <text x="${tx}" y="${axis - 35}" class="c-val" text-anchor="${anchor}" style="fill:var(--accent);font-size:14px">${nf(value)}</text>
      ${needleLabel ? `<text x="${tx}" y="${axis - 51}" class="c-axis" text-anchor="${anchor}" style="fill:var(--accent)">${esc(needleLabel)}</text>` : ''}
    </g>`;
  }

  s += `<text x="${padL}" y="${height - 4}" class="c-axis">pIC₅₀ · higher binds SGLT2 more tightly${caption ? ` · ${esc(caption)}` : ''}</text>`;
  return `${s}</svg>`;
}

/* ═══════════════════════════════════════ 2. similarity scale ═══════════ */

/**
 * Where this compound's nearest-neighbour similarity falls, with the two
 * decision thresholds engraved on the axis and the measured error in each
 * band printed underneath. The thresholds are a choice, so they are shown
 * as a choice with its evidence.
 */
export function similarityScale({ value, bands = [], width = 520, height = 134 }) {
  // the readout rides the marker, so the right pad has to hold a whole value
  const padL = 12; const padR = 30;
  const w = width - padL - padR;
  const X = (v) => padL + Math.max(0, Math.min(1, v)) * w;
  const axis = 54;

  let s = svg(width, height, 'chart--sim', `Tanimoto similarity ${nf(value)} against decision thresholds 0.30 and 0.50`);
  // bands, light to dark in one hue: ordered data gets an ordered ramp
  const shades = ['.12', '.26', '.46'];
  bands.forEach((b, i) => {
    const x0 = X(b.lo); const x1 = X(Math.min(b.hi, 1));
    s += `<rect x="${x0}" y="${axis - 11}" width="${Math.max(1, x1 - x0)}" height="22" fill="var(--ink)" opacity="${shades[i] ?? '.3'}"
      data-tip="<b>${esc(b.label)}</b><br>Tanimoto ${nf(b.lo)}–${nf(Math.min(b.hi, 1))}<br>${b.n} test compounds · MAE ${nf(b.mae)}"></rect>`;
    if (x1 - x0 > 48) {
      s += `<text x="${(x0 + x1) / 2}" y="${axis + 27}" class="c-tick" text-anchor="middle">${nf(b.lo)}–${nf(Math.min(b.hi, 1))}</text>`;
      s += `<text x="${(x0 + x1) / 2}" y="${axis + 41}" class="c-axis" text-anchor="middle">${b.n ? `MAE ${nf(b.mae)}` : 'no test data'}</text>`;
    }
  });
  s += `<rect x="${padL}" y="${axis - 11}" width="${w}" height="22" fill="none" stroke="var(--rule-2)" stroke-width="1"/>`;

  [0.3, 0.5].forEach((t) => {
    s += `<line x1="${X(t)}" y1="${axis - 19}" x2="${X(t)}" y2="${axis + 11}" stroke="var(--ink)" stroke-width="1.3"/>
      <text x="${X(t)}" y="${axis - 24}" class="c-tick" text-anchor="middle" style="fill:var(--ink)">${t.toFixed(2)}</text>`;
  });
  [[0, 0.3, 'OUTSIDE'], [0.3, 0.5, 'EDGE'], [0.5, 1, 'INSIDE DOMAIN']].forEach(([lo, hi, label]) => {
    s += `<text x="${(X(lo) + X(hi)) / 2}" y="${axis - 24}" class="c-axis" text-anchor="middle"
      style="fill:var(--faint)">${label}</text>`;
  });

  const nx = X(value);
  s += `<g data-tip="<b>This compound · Tanimoto ${nf(value)}</b>">
    <line x1="${nx}" y1="${axis - 11}" x2="${nx}" y2="${axis + 11}" stroke="var(--plate)" stroke-width="4"/>
    <line x1="${nx}" y1="${axis - 11}" x2="${nx}" y2="${axis + 11}" stroke="var(--accent)" stroke-width="2"/>
    <circle cx="${nx}" cy="${axis - 15}" r="4" fill="var(--accent)"/>
    <text x="${Math.min(Math.max(nx, padL + 14), width - 16)}" y="${height - 4}" class="c-val" text-anchor="middle" style="fill:var(--accent)">${nf(value)}</text>
  </g>`;
  s += `<text x="${padL}" y="14" class="c-axis">Tanimoto similarity to nearest training compound</text>`;
  return `${s}</svg>`;
}

/* ═══════════════════════════════════════ 3. horizontal bars ════════════ */

export function bars({ rows, width = 540, rowH = 34, unit = '', fmt = (v) => nf(v, 3), showCI = false }) {
  const maxLen = Math.max(0, ...rows.map((r) => String(r.label || '').length));
  const padL = Math.min(220, Math.max(164, Math.round(maxLen * 6.8 + 18)));
  const padR = 70; const padT = 4;
  const height = padT + rows.length * rowH + 26;
  const max = Math.max(...rows.map((r) => (showCI && r.ci_high ? r.ci_high : r.value))) * 1.05 || 1;
  const iw = width - padL - padR;
  const X = (v) => padL + (v / max) * iw;

  let s = svg(width, height, 'chart--bars', `Bar chart: ${rows.map((r) => `${r.label} ${fmt(r.value)}`).join('; ')}`);
  ticks(0, max, 4).forEach((t) => {
    s += `<line x1="${X(t)}" y1="${padT}" x2="${X(t)}" y2="${padT + rows.length * rowH}" stroke="var(--grid)"/>`;
    s += `<text x="${X(t)}" y="${height - 10}" class="c-tick" text-anchor="middle">${t}</text>`;
  });
  rows.forEach((r, i) => {
    const y = padT + i * rowH;
    s += `<text x="${padL - 12}" y="${y + rowH / 2 + 4}" class="c-lab ${r.strong ? 'c-strong' : ''}" text-anchor="end">${esc(r.label)}</text>`;
    s += `<rect x="${padL}" y="${y + 8}" width="${Math.max(2, X(r.value) - padL)}" height="${rowH - 17}"
      fill="var(--${r.strong ? 'accent' : 'line-2'})"
      data-tip="<b>${esc(r.label)}</b><br>${fmt(r.value)} ${esc(unit)}${r.note ? `<br>${esc(r.note)}` : ''}"></rect>`;
    if (showCI && Number.isFinite(r.ci_low)) {
      const yc = y + rowH / 2;
      s += `<g stroke="var(--ink)" stroke-width="1.2">
        <line x1="${X(r.ci_low)}" y1="${yc}" x2="${X(r.ci_high)}" y2="${yc}"/>
        <line x1="${X(r.ci_low)}" y1="${yc - 4}" x2="${X(r.ci_low)}" y2="${yc + 4}"/>
        <line x1="${X(r.ci_high)}" y1="${yc - 4}" x2="${X(r.ci_high)}" y2="${yc + 4}"/></g>`;
    }
    s += `<text x="${X(r.value) + 9}" y="${y + rowH / 2 + 4}" class="c-val">${fmt(r.value)}</text>`;
  });
  return `${s}</svg>`;
}

/* ═══════════════════════════════════════ 4. scatter ════════════════════ */

export function scatter({ x, y, sim = [], labels = [], width = 500, height = 440, xLabel, yLabel }) {
  const padL = 46; const padR = 14; const padT = 16; const padB = 42;
  const all = [...x, ...y];
  const lo = Math.floor(Math.min(...all) - 0.3);
  const hi = Math.ceil(Math.max(...all) + 0.3);
  const iw = width - padL - padR; const ih = height - padT - padB;
  const X = (v) => padL + ((v - lo) / (hi - lo)) * iw;
  const Y = (v) => padT + ih - ((v - lo) / (hi - lo)) * ih;

  let s = svg(width, height, 'chart--scatter', `Scatter plot of ${x.length} compounds, ${xLabel} against ${yLabel}`);
  s += `<rect x="${padL}" y="${padT}" width="${iw}" height="${ih}" fill="none" stroke="var(--rule)"/>`;
  ticks(lo, hi, 5).forEach((t) => {
    s += `<line x1="${padL}" y1="${Y(t)}" x2="${padL + iw}" y2="${Y(t)}" stroke="var(--grid)"/>`;
    s += `<line x1="${X(t)}" y1="${padT}" x2="${X(t)}" y2="${padT + ih}" stroke="var(--grid)"/>`;
    s += `<text x="${padL - 8}" y="${Y(t) + 4}" class="c-tick" text-anchor="end">${t}</text>`;
    s += `<text x="${X(t)}" y="${padT + ih + 16}" class="c-tick" text-anchor="middle">${t}</text>`;
  });
  s += `<path d="M ${X(lo)} ${Y(lo - 1)} L ${X(hi)} ${Y(hi - 1)} L ${X(hi)} ${Y(hi + 1)} L ${X(lo)} ${Y(lo + 1)} Z"
    fill="var(--ink)" opacity=".05" data-tip="Within one log unit of a perfect call"></path>`;
  s += `<line x1="${X(lo)}" y1="${Y(lo)}" x2="${X(hi)}" y2="${Y(hi)}" stroke="var(--ink)" stroke-width="1.2" stroke-dasharray="4 4"/>`;

  for (let i = 0; i < x.length; i += 1) {
    const sm = sim[i];
    const band = sm === undefined ? 2 : sm >= 0.5 ? 2 : sm >= 0.3 ? 1 : 0;
    // inside the domain reads as a solid dot, outside as an open ring: shape, not just weight
    const solid = band === 2;
    const paint = solid
      ? `fill="var(--ink)" opacity="0.72"`
      : `fill="none" stroke="var(--ink)" stroke-width="1.1" opacity="${band === 1 ? 0.7 : 0.45}"`;
    const r = solid ? 3.4 : 3;
    s += `<circle cx="${X(x[i])}" cy="${Y(y[i])}" r="${r}" ${paint}
      data-tip="${labels[i] ? `<b>${esc(labels[i])}</b><br>` : ''}measured ${nf(x[i])} · predicted ${nf(y[i])}<br>error ${nf(y[i] - x[i])}${sm !== undefined ? `<br>similarity ${nf(sm)}` : ''}"></circle>`;
  }
  s += `<text x="${padL + iw / 2}" y="${height - 4}" class="c-axis" text-anchor="middle">${esc(xLabel)}</text>`;
  s += `<text x="12" y="${padT + ih / 2}" class="c-axis" text-anchor="middle" transform="rotate(-90 12 ${padT + ih / 2})">${esc(yLabel)}</text>`;
  return `${s}</svg>`;
}

/* ═══════════════════════════════════════ 5. histogram ══════════════════ */

export function histogram({ values, bins = 24, width = 660, height = 170, xLabel = '', marks = [] }) {
  if (!values.length) return '';
  const lo = Math.min(...values); const hi = Math.max(...values);
  const counts = new Array(bins).fill(0);
  values.forEach((v) => { counts[Math.min(bins - 1, Math.floor(((v - lo) / (hi - lo || 1)) * bins))] += 1; });
  const padL = 44; const padR = 12; const padT = 10; const padB = 36;
  const iw = width - padL - padR; const ih = height - padT - padB;
  const maxC = Math.max(...counts); const bw = iw / bins;

  let s = svg(width, height, 'chart--hist', `Histogram of ${values.length} values, ${xLabel}`);
  counts.forEach((c, i) => {
    const h = (c / maxC) * ih;
    const x0 = lo + (i / bins) * (hi - lo); const x1 = lo + ((i + 1) / bins) * (hi - lo);
    s += `<rect x="${padL + i * bw}" y="${padT + ih - h}" width="${Math.max(1, bw - 1)}" height="${Math.max(h, c ? 1.5 : 0)}"
      fill="var(--ink)" opacity=".72"
      data-tip="pIC50 ${nf(x0)}–${nf(x1)}<br><b>${c.toLocaleString('en')}</b> compounds"></rect>`;
  });
  s += `<line x1="${padL}" y1="${padT + ih}" x2="${padL + iw}" y2="${padT + ih}" stroke="var(--ink)" stroke-width="1"/>`;
  marks.forEach((m) => {
    const X = padL + ((m.value - lo) / (hi - lo || 1)) * iw;
    if (X < padL || X > padL + iw) return;
    s += `<line x1="${X}" y1="${padT}" x2="${X}" y2="${padT + ih}" stroke="var(--ink)" stroke-width="1" stroke-dasharray="3 3" opacity=".5"
      data-tip="<b>${esc(m.label)}</b>"></line>
      <text x="${X}" y="${padT - 1}" class="c-tick" text-anchor="middle" style="fill:var(--faint)">${esc(m.short ?? m.label)}</text>`;
  });
  [0, maxC].forEach((v) => {
    s += `<text x="${padL - 8}" y="${padT + ih - (v / maxC) * ih + 4}" class="c-tick" text-anchor="end">${v.toLocaleString('en')}</text>`;
  });
  ticks(lo, hi, 5).forEach((t) => {
    s += `<text x="${padL + ((t - lo) / (hi - lo || 1)) * iw}" y="${padT + ih + 16}" class="c-tick" text-anchor="middle">${t}</text>`;
  });
  s += `<text x="${padL}" y="${height - 3}" class="c-axis">${esc(xLabel)}</text>`;
  return `${s}</svg>`;
}

/* ═══════════════════════════════════════ 6. ordered share ══════════════ */

export function share({ parts, width = 520, unit = 'compounds' }) {
  const total = parts.reduce((a, p) => a + p.value, 0) || 1;
  const barH = 22; const rowH = 19; const top = 24;
  const height = top + barH + 16 + parts.length * rowH;
  // filled, half, open: the same three steps the plate uses everywhere else
  // three steps of one ink: a wide segment left unfilled reads as a rendering fault
  const shade = ['.82', '.45', '.16'];
  const paint = (i) => `fill="var(--ink)" opacity="${shade[i] ?? '.16'}"`;
  const key = (i) => (i === parts.length - 1
    ? 'fill="none" stroke="var(--ink)" stroke-width="1.2"'
    : `fill="var(--ink)" opacity="${shade[i] ?? '.3'}"`);
  let s = svg(width, height, 'chart--share', `Proportions: ${parts.map((p) => `${p.label} ${p.value}`).join('; ')}`);
  s += `<g transform="translate(0 ${top})">`;
  let x = 0;
  const slivers = [];
  parts.forEach((p, i) => {
    const frac = p.value / total;
    const w = Math.max(1.5, frac * width);
    const gap = i < parts.length - 1 ? 2 : 0;
    s += `<rect x="${x}" y="0" width="${Math.max(1.5, w - gap)}" height="${barH}" ${paint(i)}
      data-tip="<b>${esc(p.label)}</b><br>${p.value.toLocaleString('en')} ${esc(unit)} · ${(frac * 100).toFixed(1)}%"></rect>`;
    // a share under 2% is a hairline nobody can find, so it gets a leader instead
    // of a fattened segment: the bar stays proportional and the slice stays visible
    if (frac < 0.02) slivers.push({ x: x + w / 2, i });
    x += w;
  });
  s += `<rect x="0" y="0" width="${width}" height="${barH}" fill="none" stroke="var(--rule-2)"/>`;
  slivers.forEach(({ x: sx, i }) => {
    const label = `${parts[i].label} · ${parts[i].value.toLocaleString('en')}`;
    // the leader rises from the sliver, then the label hangs off it to the right
    s += `<line x1="${sx}" y1="-12" x2="${sx}" y2="${barH}" stroke="var(--ink)" stroke-width="1"/>`
      + `<line x1="${sx}" y1="-12" x2="${sx + 10}" y2="-12" stroke="var(--ink)" stroke-width="1"/>`
      + `<text x="${sx + 14}" y="-8" class="c-tick" text-anchor="start" style="fill:var(--ink)">${esc(label)}</text>`;
  });
  // one legend entry per line, so nothing collides however long the labels run
  parts.forEach((p, i) => {
    const pct = (p.value / total) * 100;
    const y = barH + 16 + i * rowH;
    s += `<rect x="0.5" y="${y}" width="8" height="8" ${key(i)}/>`;
    s += `<text x="15" y="${y + 8}" class="c-lab" style="font-size:12px">${esc(p.label)}</text>`;
    s += `<text x="${width}" y="${y + 8}" class="c-tick" text-anchor="end">${p.value.toLocaleString('en')} · ${pct < 1 && pct > 0 ? '<1' : pct.toFixed(0)}%</text>`;
  });
  return `${s}</svg>`;
}

/* ═══════════════════════════════════════ 7. funnel ═════════════════════ */

export function funnel({ steps, width = 520, rowH = 50 }) {
  const padR = 112;
  const height = steps.length * rowH + 6;
  const max = Math.max(...steps.map((s) => s.value));
  const iw = width - padR;
  let s = svg(width, height, 'chart--funnel', `Funnel: ${steps.map((st) => `${st.label} ${st.value}`).join('; ')}`);
  steps.forEach((st, i) => {
    const y = i * rowH + 4;
    const w = Math.max(3, (st.value / max) * iw);
    const drop = i > 0 ? steps[i - 1].value - st.value : 0;
    s += `<text x="0" y="${y + 12}" class="c-lab">${esc(st.label)}</text>`;
    s += `<rect x="0" y="${y + 20}" width="${w}" height="${rowH - 30}" fill="var(--ink)" opacity="${0.82 - i * 0.2}"
      data-tip="<b>${esc(st.label)}</b><br>${st.value.toLocaleString('en')}${st.detail ? `<br>${esc(st.detail)}` : ''}${drop ? `<br>−${drop.toLocaleString('en')} from previous step` : ''}"></rect>`;
    s += `<text x="${w + 10}" y="${y + rowH - 16}" class="c-val">${st.value.toLocaleString('en')}</text>`;
  });
  return `${s}</svg>`;
}

/* ═══════════════════════════════════════ 8. endpoint levels ════════════ */

export function levels({ rows, width = 470 }) {
  const rowH = 32; const padL = 200; const padR = 88;
  const height = rows.length * rowH + 4;
  const iw = width - padL - padR; const seg = iw / 3;
  let s = svg(width, height, 'chart--levels', `Alert levels: ${rows.map((r) => `${r.label} ${r.levelLabel}`).join('; ')}`);
  rows.forEach((r, i) => {
    const y = i * rowH + 2;
    s += `<text x="${padL - 12}" y="${y + rowH / 2 + 4}" class="c-lab" text-anchor="end">${esc(r.label)}</text>`;
    for (let k = 0; k < 3; k += 1) {
      s += `<rect x="${padL + k * seg + 1}" y="${y + 8}" width="${seg - 3}" height="${rowH - 18}"
        fill="${r.level > k ? 'var(--ink)' : 'none'}" stroke="var(--rule-2)" stroke-width="1"/>`;
    }
    s += `<text x="${padL + iw + 10}" y="${y + rowH / 2 + 4}" class="c-val"
      style="fill:${r.level ? 'var(--ink)' : 'var(--faint)'};font-size:10.5px"
      data-tip="${esc(r.tip || '')}">${esc(r.levelLabel)}</text>`;
  });
  return `${s}</svg>`;
}

/* ═══════════════════════════════════════ 9. WLOGP / TPSA ═══════════════ */

export function physchemMap({ point, width = 440, height = 320 }) {
  const padL = 46; const padR = 14; const padT = 14; const padB = 42;
  const xMin = -2; const xMax = 8; const yMin = 0; const yMax = 200;
  const iw = width - padL - padR; const ih = height - padT - padB;
  const X = (v) => padL + ((Math.max(xMin, Math.min(xMax, v)) - xMin) / (xMax - xMin)) * iw;
  const Y = (v) => padT + ih - ((Math.max(yMin, Math.min(yMax, v)) - yMin) / (yMax - yMin)) * ih;

  let s = svg(width, height, 'chart--map', `WLOGP against TPSA${point ? `, this compound at WLOGP ${nf(point.logp)} and TPSA ${nf(point.tpsa, 1)}` : ''}`);
  s += `<rect x="${padL}" y="${padT}" width="${iw}" height="${ih}" fill="none" stroke="var(--rule)"/>`;
  s += `<rect x="${X(xMin)}" y="${Y(131.6)}" width="${X(5.88) - X(xMin)}" height="${Y(0) - Y(131.6)}"
    fill="var(--ink)" opacity=".045" stroke="var(--ink)" stroke-width="1" stroke-dasharray="4 3"
    data-tip="<b>Egan absorption region</b><br>WLOGP ≤ 5.88 and TPSA ≤ 131.6 Å²"></rect>`;
  s += `<text x="${X(xMin) + 8}" y="${Y(131.6) + 15}" class="c-axis" style="fill:var(--faint)">EGAN REGION &#183; LIKELY ABSORBED</text>`;
  ticks(yMin, yMax, 4).forEach((t) => {
    s += `<line x1="${padL}" y1="${Y(t)}" x2="${padL + iw}" y2="${Y(t)}" stroke="var(--grid)"/>`;
    s += `<text x="${padL - 8}" y="${Y(t) + 4}" class="c-tick" text-anchor="end">${t}</text>`;
  });
  ticks(xMin, xMax, 5).forEach((t) => {
    s += `<text x="${X(t)}" y="${padT + ih + 16}" class="c-tick" text-anchor="middle">${t}</text>`;
  });
  if (point) {
    s += `<g data-tip="<b>This compound</b><br>WLOGP ${nf(point.logp)} · TPSA ${nf(point.tpsa, 1)} Å²">
      <line x1="${X(point.logp)}" y1="${padT}" x2="${X(point.logp)}" y2="${padT + ih}" stroke="var(--accent)" stroke-width="1" opacity=".35" stroke-dasharray="2 3"/>
      <line x1="${padL}" y1="${Y(point.tpsa)}" x2="${padL + iw}" y2="${Y(point.tpsa)}" stroke="var(--accent)" stroke-width="1" opacity=".35" stroke-dasharray="2 3"/>
      <circle cx="${X(point.logp)}" cy="${Y(point.tpsa)}" r="5" fill="var(--accent)" stroke="var(--plate)" stroke-width="2"/>
    </g>`;
  }
  s += `<text x="${padL + iw / 2}" y="${height - 4}" class="c-axis" text-anchor="middle">WLOGP (lipophilicity)</text>`;
  s += `<text x="12" y="${padT + ih / 2}" class="c-axis" text-anchor="middle" transform="rotate(-90 12 ${padT + ih / 2})">TPSA (Å²)</text>`;
  return `${s}</svg>`;
}
