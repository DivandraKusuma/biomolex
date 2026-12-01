/**
 * charts.js — grafik SVG ringan untuk BioMoleX
 *
 * Tanpa dependensi luar. Aturan yang dipakai konsisten di semua grafik:
 *   - warna kategori mengikuti urutan slot tetap, tidak pernah didaur ulang
 *   - skala besaran memakai satu rona (ungu) dari terang ke gelap
 *   - sumbu dan grid dibuat samar, label langsung dipakai secukupnya
 *   - identitas data tidak pernah hanya lewat warna: selalu ada label teks
 */

export const TONE = { good: 'var(--good)', warning: 'var(--warning)', serious: 'var(--serious)', critical: 'var(--critical)' };

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const nf = (v, d = 2) => (Number.isFinite(v) ? v.toFixed(d).replace('.', ',') : '-');
const svg = (w, h, cls = '') =>
  `<svg viewBox="0 0 ${w} ${h}" class="chart ${cls}" role="img" preserveAspectRatio="xMidYMid meet" style="max-width:${w}px">`;

function ticks(min, max, count = 5) {
  const span = max - min || 1;
  const mag = 10 ** Math.floor(Math.log10(span / count));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= span / count) || mag * 10;
  const out = [];
  for (let v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step) out.push(Math.round(v * 1e6) / 1e6);
  return out;
}

/* ------------------------------------------------------------- tooltip */

let tipEl = null;
export function attachTooltips(root = document) {
  if (!tipEl) {
    tipEl = document.createElement('div');
    tipEl.className = 'tip';
    document.body.appendChild(tipEl);
  }
  const move = (e) => {
    if (!tipEl.classList.contains('on')) return;
    const r = tipEl.getBoundingClientRect();
    let x = e.clientX + 14; let y = e.clientY + 14;
    if (x + r.width > innerWidth - 8) x = e.clientX - r.width - 14;
    if (y + r.height > innerHeight - 8) y = e.clientY - r.height - 14;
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

/* ------------------------------------------------- 1. cincin persentase */

/** Cincin kemajuan seperti indikator pada aplikasi belajar. */
export function ring({ value, max = 1, label, sub, tone = 'brand', size = 128 }) {
  const r = size / 2 - 10;
  const c = 2 * Math.PI * r;
  const pct = Math.max(0, Math.min(1, value / max));
  const color = tone === 'brand' ? 'var(--brand)' : TONE[tone] || 'var(--brand)';
  return `${svg(size, size, 'chart--ring')}
    <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="var(--surface-3)" stroke-width="9"/>
    <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${color}" stroke-width="9"
      stroke-linecap="round" stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - pct)}"
      transform="rotate(-90 ${size / 2} ${size / 2})"/>
    <text x="${size / 2}" y="${size / 2 - 1}" text-anchor="middle" class="ch-val"
      style="font-size:${size * 0.21}px;fill:var(--ink-1)">${esc(label)}</text>
    ${sub ? `<text x="${size / 2}" y="${size / 2 + size * 0.15}" text-anchor="middle" class="ch-tick">${esc(sub)}</text>` : ''}
  </svg>`;
}

/* ----------------------------------------------- 2. skala potensi pIC50 */

export function potencyScale({ pic50, low, high, markers = [], width = 680, height = 112 }) {
  const min = 4; const max = 10; const padL = 16; const padR = 16;
  const w = width - padL - padR;
  const X = (v) => padL + ((Math.max(min, Math.min(max, v)) - min) / (max - min)) * w;
  const yBar = 52;
  const zones = [
    { from: 4, to: 5, label: 'Tidak menjanjikan', tone: 'critical' },
    { from: 5, to: 6, label: 'Lemah', tone: 'serious' },
    { from: 6, to: 7, label: 'Sedang', tone: 'warning' },
    { from: 7, to: 8, label: 'Kuat', tone: 'good' },
    { from: 8, to: 10, label: 'Sangat kuat', tone: 'good' },
  ];

  let s = svg(width, height, 'chart--scale');
  zones.forEach((z, i) => {
    const x0 = X(z.from); const x1 = X(z.to);
    s += `<rect x="${x0 + (i ? 1.5 : 0)}" y="${yBar}" width="${Math.max(0, x1 - x0 - 1.5)}" height="14" rx="7"
      fill="${TONE[z.tone]}" opacity="${z.from >= 8 ? 0.55 : z.from >= 7 ? 0.4 : 0.22}"
      data-tip="<b>${esc(z.label)}</b><br>pIC₅₀ ${z.from} – ${z.to}"></rect>`;
  });
  for (let v = min; v <= max; v += 1) {
    s += `<text x="${X(v)}" y="${yBar + 32}" class="ch-tick" text-anchor="middle">${v}</text>`;
  }
  s += `<text x="${padL}" y="${height - 4}" class="ch-axis">pIC₅₀ — makin besar makin kuat menghambat SGLT2</text>`;

  markers.forEach((m) => {
    const mx = X(m.pic50);
    s += `<g data-tip="<b>${esc(m.label)}</b><br>pIC₅₀ ${nf(m.pic50)}${m.note ? `<br>${esc(m.note)}` : ''}">
      <line x1="${mx}" y1="${yBar - 7}" x2="${mx}" y2="${yBar}" stroke="var(--ink-3)" stroke-width="1.5"/>
      <circle cx="${mx}" cy="${yBar - 10}" r="3.6" fill="var(--surface-1)" stroke="var(--ink-3)" stroke-width="1.6"/>
    </g>`;
  });

  if (Number.isFinite(low) && Number.isFinite(high)) {
    s += `<rect x="${X(low)}" y="${yBar - 5}" width="${Math.max(3, X(high) - X(low))}" height="24" rx="8"
      fill="var(--brand)" opacity=".2" stroke="var(--brand)" stroke-opacity=".45"
      data-tip="Rentang ketidakpastian model<br>pIC₅₀ ${nf(low)} – ${nf(high)}"></rect>`;
  }
  const px = X(pic50);
  s += `<g data-tip="<b>Prediksi pIC₅₀ ${nf(pic50)}</b>">
    <line x1="${px}" y1="${yBar - 16}" x2="${px}" y2="${yBar + 20}" stroke="var(--surface-1)" stroke-width="6"/>
    <line x1="${px}" y1="${yBar - 16}" x2="${px}" y2="${yBar + 20}" stroke="var(--brand)" stroke-width="3"/>
    <circle cx="${px}" cy="${yBar - 19}" r="6" fill="var(--brand)" stroke="var(--surface-1)" stroke-width="2.5"/>
    <text x="${px}" y="${yBar - 29}" class="ch-val ch-strong" text-anchor="middle" style="font-size:14px">${nf(pic50)}</text>
  </g>`;
  return `${s}</svg>`;
}

/* ------------------------------------------------- 3. ruang WLOGP-TPSA */

export function wlogpTpsa({ point, width = 440, height = 320 }) {
  const padL = 48; const padR = 14; const padT = 14; const padB = 44;
  const xMin = -2; const xMax = 8; const yMin = 0; const yMax = 200;
  const iw = width - padL - padR; const ih = height - padT - padB;
  const X = (v) => padL + ((Math.max(xMin, Math.min(xMax, v)) - xMin) / (xMax - xMin)) * iw;
  const Y = (v) => padT + ih - ((Math.max(yMin, Math.min(yMax, v)) - yMin) / (yMax - yMin)) * ih;

  let s = svg(width, height, 'chart--egg');
  s += `<rect x="${padL}" y="${padT}" width="${iw}" height="${ih}" rx="10" fill="var(--surface-2)"/>`;
  s += `<rect x="${X(xMin)}" y="${Y(131.6)}" width="${X(5.88) - X(xMin)}" height="${Y(0) - Y(131.6)}" rx="8"
    fill="var(--s3)" opacity=".16" stroke="var(--s3)" stroke-opacity=".5" stroke-dasharray="5 4"
    data-tip="<b>Mudah diserap usus</b><br>aturan Egan: WLOGP ≤ 5,88 dan TPSA ≤ 131,6"></rect>`;
  s += `<rect x="${X(1)}" y="${Y(90)}" width="${X(4) - X(1)}" height="${Y(0) - Y(90)}" rx="8"
    fill="var(--s4)" opacity=".2" stroke="var(--s4)" stroke-opacity=".55"
    data-tip="<b>Mungkin menembus otak</b><br>TPSA ≤ 90 dan WLOGP 1–4<br>Untuk obat SGLT2 (target di ginjal), tidak menembus otak justru lebih aman"></rect>`;
  ticks(yMin, yMax, 4).forEach((t) => {
    s += `<line x1="${padL}" y1="${Y(t)}" x2="${padL + iw}" y2="${Y(t)}" stroke="var(--grid)"/>`;
    s += `<text x="${padL - 8}" y="${Y(t) + 4}" class="ch-tick" text-anchor="end">${t}</text>`;
  });
  ticks(xMin, xMax, 5).forEach((t) => {
    s += `<text x="${X(t)}" y="${padT + ih + 17}" class="ch-tick" text-anchor="middle">${String(t).replace('.', ',')}</text>`;
  });
  s += `<text x="${padL + iw / 2}" y="${height - 5}" class="ch-axis" text-anchor="middle">WLOGP (kesukaan pada lemak)</text>`;
  s += `<text x="13" y="${padT + ih / 2}" class="ch-axis" text-anchor="middle" transform="rotate(-90 13 ${padT + ih / 2})">TPSA (Å²)</text>`;
  if (point) {
    s += `<g data-tip="<b>Senyawa ini</b><br>WLOGP ${nf(point.logp)} · TPSA ${nf(point.tpsa, 1)} Å²">
      <circle cx="${X(point.logp)}" cy="${Y(point.tpsa)}" r="11" fill="var(--brand)" opacity=".22"/>
      <circle cx="${X(point.logp)}" cy="${Y(point.tpsa)}" r="6" fill="var(--brand)" stroke="var(--surface-1)" stroke-width="2.5"/>
    </g>`;
  }
  return `${s}</svg>`;
}

/* --------------------------------------------------- 4. batang sederhana */

export function bars({ rows, width = 540, rowH = 34, unit = '', valueFmt = (v) => nf(v, 3), showCI = false }) {
  const padL = 150; const padR = 66; const padT = 6;
  const height = padT + rows.length * rowH + 28;
  const max = Math.max(...rows.map((r) => (showCI && r.ci_high ? r.ci_high : r.value))) * 1.06 || 1;
  const iw = width - padL - padR;
  const X = (v) => padL + (v / max) * iw;

  let s = svg(width, height, 'chart--bars');
  ticks(0, max, 4).forEach((t) => {
    s += `<line x1="${X(t)}" y1="${padT}" x2="${X(t)}" y2="${padT + rows.length * rowH}" stroke="var(--grid)"/>`;
    s += `<text x="${X(t)}" y="${height - 10}" class="ch-tick" text-anchor="middle">${String(t).replace('.', ',')}</text>`;
  });
  rows.forEach((r, i) => {
    const y = padT + i * rowH;
    s += `<text x="${padL - 10}" y="${y + rowH / 2 + 4}" class="ch-label ${r.highlight ? 'ch-strong' : ''}" text-anchor="end">${esc(r.label)}</text>`;
    s += `<rect x="${padL}" y="${y + 7}" width="${Math.max(3, X(r.value) - padL)}" height="${rowH - 15}" rx="6"
      fill="${r.color || 'var(--s1)'}" opacity="${r.highlight === false ? 0.45 : 1}"
      data-tip="<b>${esc(r.label)}</b><br>${valueFmt(r.value)} ${esc(unit)}${r.note ? `<br>${esc(r.note)}` : ''}${r.ci_low ? `<br>CI 95%: ${nf(r.ci_low, 3)} – ${nf(r.ci_high, 3)}` : ''}"></rect>`;
    if (showCI && r.ci_low != null) {
      const yc = y + rowH / 2;
      s += `<g stroke="var(--ink-1)" stroke-opacity=".75" stroke-width="1.5">
        <line x1="${X(r.ci_low)}" y1="${yc}" x2="${X(r.ci_high)}" y2="${yc}"/>
        <line x1="${X(r.ci_low)}" y1="${yc - 4}" x2="${X(r.ci_low)}" y2="${yc + 4}"/>
        <line x1="${X(r.ci_high)}" y1="${yc - 4}" x2="${X(r.ci_high)}" y2="${yc + 4}"/></g>`;
    }
    s += `<text x="${X(r.value) + 9}" y="${y + rowH / 2 + 4}" class="ch-val">${valueFmt(r.value)}</text>`;
  });
  return `${s}</svg>`;
}

/* ------------------------------------------------------- 5. sebaran titik */

export function scatter({ x, y, sim = [], width = 460, height = 420, xLabel, yLabel }) {
  const padL = 48; const padR = 14; const padT = 14; const padB = 44;
  const all = [...x, ...y];
  const lo = Math.floor(Math.min(...all) - 0.3); const hi = Math.ceil(Math.max(...all) + 0.3);
  const iw = width - padL - padR; const ih = height - padT - padB;
  const X = (v) => padL + ((v - lo) / (hi - lo)) * iw;
  const Y = (v) => padT + ih - ((v - lo) / (hi - lo)) * ih;

  let s = svg(width, height, 'chart--scatter');
  s += `<rect x="${padL}" y="${padT}" width="${iw}" height="${ih}" rx="10" fill="var(--surface-2)"/>`;
  ticks(lo, hi, 5).forEach((t) => {
    s += `<line x1="${padL}" y1="${Y(t)}" x2="${padL + iw}" y2="${Y(t)}" stroke="var(--grid)"/>`;
    s += `<line x1="${X(t)}" y1="${padT}" x2="${X(t)}" y2="${padT + ih}" stroke="var(--grid)"/>`;
    s += `<text x="${padL - 8}" y="${Y(t) + 4}" class="ch-tick" text-anchor="end">${t}</text>`;
    s += `<text x="${X(t)}" y="${padT + ih + 17}" class="ch-tick" text-anchor="middle">${t}</text>`;
  });
  s += `<path d="M ${X(lo)} ${Y(lo - 1)} L ${X(hi)} ${Y(hi - 1)} L ${X(hi)} ${Y(hi + 1)} L ${X(lo)} ${Y(lo + 1)} Z"
    fill="var(--s1)" opacity=".09" data-tip="Koridor ±1 satuan pIC₅₀ dari tebakan sempurna"></path>`;
  s += `<line x1="${X(lo)}" y1="${Y(lo)}" x2="${X(hi)}" y2="${Y(hi)}" stroke="var(--critical)" stroke-width="1.6" stroke-dasharray="5 4"/>`;
  for (let i = 0; i < x.length; i += 1) {
    const sm = sim[i];
    const conf = sm === undefined ? null : sm >= 0.5 ? 'tinggi' : sm >= 0.3 ? 'sedang' : 'rendah';
    const fill = conf === 'tinggi' ? 'var(--s1)' : conf === 'sedang' ? 'var(--s4)' : 'var(--s2)';
    s += `<circle cx="${X(x[i])}" cy="${Y(y[i])}" r="3.6" fill="${fill}" fill-opacity=".7"
      data-tip="Eksperimen ${nf(x[i])}<br>Prediksi ${nf(y[i])}<br>Selisih ${nf(y[i] - x[i])}${sm !== undefined ? `<br>Kemiripan ${nf(sm)} (${conf})` : ''}"></circle>`;
  }
  s += `<text x="${padL + iw / 2}" y="${height - 5}" class="ch-axis" text-anchor="middle">${esc(xLabel)}</text>`;
  s += `<text x="13" y="${padT + ih / 2}" class="ch-axis" text-anchor="middle" transform="rotate(-90 13 ${padT + ih / 2})">${esc(yLabel)}</text>`;
  return `${s}</svg>`;
}

/* ------------------------------------------------------------ 6. histogram */

export function histogram({ values, bins = 22, width = 640, height = 180, xLabel = '', thresholds = [] }) {
  if (!values.length) return '';
  const lo = Math.min(...values); const hi = Math.max(...values);
  const counts = new Array(bins).fill(0);
  values.forEach((v) => { counts[Math.min(bins - 1, Math.floor(((v - lo) / (hi - lo || 1)) * bins))] += 1; });
  const padL = 42; const padR = 12; const padT = 10; const padB = 38;
  const iw = width - padL - padR; const ih = height - padT - padB;
  const maxC = Math.max(...counts); const bw = iw / bins;

  let s = svg(width, height, 'chart--hist');
  counts.forEach((c, i) => {
    const h = (c / maxC) * ih;
    const x0 = lo + (i / bins) * (hi - lo); const x1 = lo + ((i + 1) / bins) * (hi - lo);
    s += `<rect x="${padL + i * bw + 0.6}" y="${padT + ih - h}" width="${bw - 1.2}" height="${Math.max(h, c ? 2 : 0)}" rx="3"
      fill="var(--s1)" opacity=".85" data-tip="pIC₅₀ ${nf(x0)} – ${nf(x1)}<br><b>${c.toLocaleString('id-ID')}</b> senyawa"></rect>`;
  });
  thresholds.forEach((t) => {
    const X = padL + ((t.value - lo) / (hi - lo || 1)) * iw;
    s += `<line x1="${X}" y1="${padT}" x2="${X}" y2="${padT + ih}" stroke="${TONE[t.tone] || 'var(--critical)'}"
      stroke-width="1.8" stroke-dasharray="5 4" data-tip="<b>${esc(t.label)}</b>"></line>`;
  });
  [0, maxC].forEach((v) => {
    s += `<text x="${padL - 8}" y="${padT + ih - (v / maxC) * ih + 4}" class="ch-tick" text-anchor="end">${v.toLocaleString('id-ID')}</text>`;
  });
  ticks(lo, hi, 4).forEach((t) => {
    s += `<text x="${padL + ((t - lo) / (hi - lo || 1)) * iw}" y="${padT + ih + 17}" class="ch-tick" text-anchor="middle">${String(t).replace('.', ',')}</text>`;
  });
  s += `<text x="${padL + iw / 2}" y="${height - 4}" class="ch-axis" text-anchor="middle">${esc(xLabel)}</text>`;
  return `${s}</svg>`;
}

/* ------------------------------------------------ 7. batang bertumpuk 1D */

export function share({ parts, width = 520, unit = 'senyawa' }) {
  const total = parts.reduce((a, p) => a + p.value, 0) || 1;
  const barH = 26; const gap = 3; const height = barH + 34;
  let x = 0;
  let s = svg(width, height, 'chart--share');
  parts.forEach((p, i) => {
    const w = Math.max(2, (p.value / total) * (width - gap * (parts.length - 1)));
    s += `<rect x="${x}" y="0" width="${w}" height="${barH}" rx="7" fill="${p.color}"
      data-tip="<b>${esc(p.label)}</b><br>${p.value.toLocaleString('id-ID')} ${esc(unit)} (${((p.value / total) * 100).toFixed(1).replace('.', ',')}%)"></rect>`;
    if (w > 52) {
      s += `<text x="${x + w / 2}" y="${barH / 2 + 4}" class="ch-cell" text-anchor="middle" fill="${p.ink || '#fff'}">${((p.value / total) * 100).toFixed(0)}%</text>`;
    }
    x += w + gap;
  });
  let lx = 0;
  parts.forEach((p) => {
    const txt = `${p.label} (${p.value.toLocaleString('id-ID')})`;
    s += `<rect x="${lx}" y="${barH + 13}" width="9" height="9" rx="2.5" fill="${p.color}"/>`;
    s += `<text x="${lx + 14}" y="${barH + 21}" class="ch-tick">${esc(txt)}</text>`;
    lx += 24 + txt.length * 6.0;
  });
  return `${s}</svg>`;
}

/* --------------------------------------------------- 8. tingkat endpoint */

export function levels({ rows, width = 460 }) {
  const rowH = 36; const padL = 186; const padR = 96;
  const height = rows.length * rowH + 6;
  const iw = width - padL - padR; const seg = iw / 3;
  let s = svg(width, height, 'chart--levels');
  rows.forEach((r, i) => {
    const y = i * rowH + 3;
    s += `<text x="${padL - 12}" y="${y + rowH / 2 + 4}" class="ch-label" text-anchor="end">${esc(r.label)}</text>`;
    for (let k = 0; k < 3; k += 1) {
      s += `<rect x="${padL + k * seg + 1.5}" y="${y + 9}" width="${seg - 4}" height="${rowH - 21}" rx="5"
        fill="${r.level > k ? TONE[r.tone] : 'var(--surface-3)'}"/>`;
    }
    s += `<text x="${padL + iw + 10}" y="${y + rowH / 2 + 4}" class="ch-val"
      style="fill:${r.level ? TONE[r.tone] : 'var(--ink-3)'}" data-tip="${esc(r.tip || '')}">${esc(r.icon)} ${esc(r.levelLabel)}</text>`;
  });
  return `${s}</svg>`;
}

/* ------------------------------------------------------------- 9. corong */

export function funnel({ steps, width = 520, rowH = 46 }) {
  const padL = 6; const padR = 108;
  const height = steps.length * rowH + 10;
  const max = Math.max(...steps.map((s) => s.value));
  const iw = width - padL - padR;
  let s = svg(width, height, 'chart--funnel');
  steps.forEach((st, i) => {
    const y = i * rowH + 5;
    const w = Math.max(4, (st.value / max) * iw);
    const drop = i > 0 ? steps[i - 1].value - st.value : 0;
    s += `<text x="${padL}" y="${y + 13}" class="ch-label">${esc(st.label)}</text>`;
    s += `<rect x="${padL}" y="${y + 19}" width="${w}" height="${rowH - 28}" rx="6" fill="var(--s1)" opacity="${1 - i * 0.13}"
      data-tip="<b>${esc(st.label)}</b><br>${st.value.toLocaleString('id-ID')}${st.detail ? `<br>${esc(st.detail)}` : ''}${drop ? `<br>Berkurang ${drop.toLocaleString('id-ID')}` : ''}"></rect>`;
    s += `<text x="${padL + w + 9}" y="${y + rowH - 12}" class="ch-val">${st.value.toLocaleString('id-ID')}</text>`;
  });
  return `${s}</svg>`;
}
