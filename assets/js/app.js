/**
 * app.js — BioMoleX
 *
 * Everything runs in the browser. RDKit WebAssembly parses structures and
 * computes descriptors, data/model.json carries the trained support-vector
 * model, and the prediction formula is evaluated here in JavaScript.
 */

import * as chem from './chem.js';
import { Sglt2Model, formatIC50, potencyClass, THRESHOLDS } from './model.js';
import { computeAdmet, verificationLinks } from './admet.js';
import { computeTox, highlightFor, ALERTS } from './tox.js';
import { PlantIndex, STATUS_TEXT } from './plants.js';
import { initBackend, predictViaApi, predictBatchViaApi } from './api.js';
import { createViewer } from './viewer3d.js';
import { onFrame, prefersReducedMotion } from './ticker.js';
import { icon } from './icons.js';
import * as C from './charts.js';
import * as T from './interpret.js';

/* ═══════════════════════════════════════════════════════════════ state */

const S = {
  model: null, plants: null, mol3d: null, metrics: null, names: null,
  testPreds: null, screening: null,
  backend: { available: false, baseUrl: '', health: null },
  current: null, viewer: null, cardViewers: [], stopScan: null,
  anchors: [], engine: 'idle', engineError: null, pending: null,
  batch: [], explorer: null, mode: 'single',
};

const PLANT_STATUS = {
  ...STATUS_TEXT,
  ibfi_found: { label: 'Found in IBFI index', tone: 'good', icon: '+' },
  ibfi_skeleton: { label: 'IBFI skeleton match', tone: 'warn', icon: '~' },
};

function normaliseApiPrediction(apiPred) {
  const confMap = { tinggi: 'high', sedang: 'moderate', rendah: 'low' };
  const confidence = confMap[apiPred.confidence] ?? apiPred.confidence;
  const neighbours = (apiPred.neighbours || []).map((n) => {
    const id = n.id || n.label || '';
    const hit = S.names?.[id];
    return {
      similarity: n.similarity,
      id,
      name: hit?.name || null,
      status: hit?.status || null,
      display: hit?.name || id,
      named: Boolean(hit?.name),
      pic50: n.pic50,
      smiles: n.smiles || '',
    };
  });
  return {
    ...apiPred,
    confidence,
    potencyClass: potencyClass(apiPred.pic50),
    neighbours,
    nearest: neighbours[0] || null,
  };
}

/** The two compounds every reading is reported against. */
const ANCHOR_IDS = [
  ['CHEMBL245067', 'the natural product the whole drug class came from'],
  ['CHEMBL429910', 'approved SGLT2 inhibitor'],
];

const VIEW_TITLE = {
  overview: 'BioMoleX · SGLT2 affinity from a SMILES string',
  analyse: 'Analyse a compound · BioMoleX',
  screening: 'Screening result · BioMoleX',
  model: 'How the model was built · BioMoleX',
};

const VIEWS = [
  { id: 'overview', label: 'Overview' },
  { id: 'analyse', label: 'Analyse' },
  { id: 'screening', label: 'Screening result', short: 'Screening' },
  { id: 'model', label: 'Model' },
];

/* ─────────────────────────────────────────────────────────── utilities */

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
/**
 * Chart widths are chosen from the viewport, because an SVG scaled down to a
 * phone scales its labels with it. A narrow rail is drawn narrow rather than
 * drawn wide and squeezed.
 */
const narrow = () => window.innerWidth < 760;
const railW = () => (narrow() ? 430 : 820);
const heroRailW = () => (narrow() ? 460 : window.innerWidth < 1100 ? 720 : 1120);
const scaleW = () => (narrow() ? 380 : 520);
/** Cap any chart width to what a phone can render legibly. */
const cw = (w) => (narrow() ? Math.min(w, 380) : w);

const n2 = (v, d = 2) => (Number.isFinite(v) ? v.toFixed(d) : '—');
const int = (v) => (Number.isFinite(v) ? v.toLocaleString('en') : '—');
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;')
  .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/**
 * A tag states whether something holds. Filled square means it holds, open
 * square means it does not; the accent is reserved for the compound being read.
 * Colour never carries the state on its own, so this survives greyscale,
 * colour blindness and a dim projector.
 */
const TAG_STATE = { good: 'on', warn: 'off', bad: 'off', accent: 'accent' };
const tag = (tone, text, ic) => {
  const state = TAG_STATE[tone] ?? 'off';
  return `<span class="tag tag--${state}">${ic ? icon(ic) : ''}${esc(text)}</span>`;
};
const today = () => new Date().toISOString().slice(0, 10);

function parseCsv(text) {
  const rows = []; let row = []; let cell = ''; let q = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (q) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i += 1; } else q = false; } else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',' || ch === ';' || ch === '\t') { row.push(cell); cell = ''; }
    else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (ch !== '\r') cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  if (!rows.length) return [];
  const head = rows[0].map((h) => h.trim());
  return rows.slice(1).filter((r) => r.some((c) => c.trim()))
    .map((r) => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? '').trim()])));
}

function toCsv(rows, cols) {
  const q = (v) => { const s = String(v ?? ''); return /[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return [cols.map((c) => q(c.label)).join(','), ...rows.map((r) => cols.map((c) => q(c.get(r))).join(','))].join('\n');
}

function download(name, content, type = 'text/csv;charset=utf-8') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['﻿', content], { type }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1500);
}

/* ═══════════════════════════════════ sortable table (used everywhere) ═ */

/**
 * Every table in the app is one of these, so sorting behaves identically
 * throughout. Headers are real buttons, carry aria-sort, and are reachable
 * from the keyboard.
 */
class SortableTable {
  constructor(host, { columns, rows, sort, caption, rowAttrs, empty = 'Nothing to show.' }) {
    this.host = typeof host === 'string' ? $(host) : host;
    this.columns = columns;
    this.rows = rows;
    this.sort = sort || { key: columns[0].key, dir: 1 };
    this.caption = caption;
    this.rowAttrs = rowAttrs;
    this.empty = empty;
    this.render();
  }

  setRows(rows) { this.rows = rows; this.render(); }

  sorted() {
    const col = this.columns.find((c) => c.key === this.sort.key) || this.columns[0];
    const dir = this.sort.dir;
    return [...this.rows].sort((a, b) => {
      const va = col.get(a); const vb = col.get(b);
      const aNull = va === null || va === undefined || va === '';
      const bNull = vb === null || vb === undefined || vb === '';
      if (aNull !== bNull) return aNull ? 1 : -1;          // blanks always last
      if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * dir;
      return String(va).localeCompare(String(vb), 'en', { numeric: true }) * dir;
    });
  }

  render() {
    const { columns } = this;
    const rows = this.sorted();
    const arrow = (c) => {
      if (this.sort.key !== c.key) return '<span class="sort" aria-hidden="true">↕</span>';
      return `<span class="sort" aria-hidden="true">${this.sort.dir > 0 ? '↑' : '↓'}</span>`;
    };
    const aria = (c) => (this.sort.key === c.key ? ` aria-sort="${this.sort.dir > 0 ? 'ascending' : 'descending'}"` : '');

    // `drop: 2 | 3` marks a column the phone layout hides, so the columns that
    // remain fit whole rather than being sliced mid-digit by the scroller
    const pcls = (c) => (c.drop ? ` p${c.drop}` : '');
    const hidden = columns.filter((c) => c.drop).length;

    this.host.innerHTML = `
      ${this.caption ? `<p class="tbl-scroll-note" hidden>More columns to the right.</p>` : ''}
      <div class="tbl-outer"><div class="tbl-wrap">
        <table class="priority stacked">
          ${this.caption ? `<caption>${esc(this.caption)}</caption>` : ''}
          <thead><tr>${columns.map((c) => `
            <th class="sortable${c.num ? ' num' : ''}${pcls(c)}"${aria(c)} data-k="${esc(c.key)}" scope="col">
              <button type="button" class="sort-btn" aria-label="Sort by ${esc(c.label)}">${esc(c.label)}${arrow(c)}</button>
            </th>`).join('')}</tr></thead>
          <tbody>${rows.length ? rows.map((r) => {
            const attrs = this.rowAttrs ? this.rowAttrs(r) : '';
            return `<tr ${attrs}>${columns.map((c, ci) => `<td class="${c.num ? 'num' : ''}${pcls(c)}${ci === 0 ? ' lead-cell' : ''}" data-l="${esc(c.label)}">${c.cell ? c.cell(r) : esc(c.get(r) ?? '—')}</td>`).join('')}</tr>`;
          }).join('') : `<tr><td class="tbl-empty" colspan="${columns.length}">${esc(this.empty)}</td></tr>`}</tbody>
        </table>
      </div></div>`;

    // the fade only shows while there is actually table past the right edge
    const outer = this.host.querySelector('.tbl-outer');
    const scroller = this.host.querySelector('.tbl-wrap');
    if (outer && scroller) {
      const note = this.host.querySelector('.tbl-scroll-note');
      const mark = () => {
        const more = scroller.scrollWidth - scroller.clientWidth > 4;
        outer.dataset.overflow = String(more);
        if (note) note.hidden = !more;   // say it only when it is true
      };
      mark();
      scroller.addEventListener('scroll', mark, { passive: true });
      window.addEventListener('resize', mark, { passive: true });
      this.host.closest('details')?.addEventListener('toggle', mark);
    }

    $$('th.sortable', this.host).forEach((th) => {
      th.addEventListener('click', () => {
        const k = th.dataset.k;
        const col = columns.find((c) => c.key === k);
        this.sort = this.sort.key === k
          ? { key: k, dir: -this.sort.dir }
          : { key: k, dir: col?.num ? -1 : 1 };       // numbers start high, text starts A–Z
        this.render();
      });
    });
  }
}

/* ══════════════════════════════════════════════════════════════ boot ═ */

async function boot() {
  const msg = $('#boot-msg'); const bar = $('#boot-bar');
  const stage = (text, pct) => { if (msg) { msg.textContent = text; bar.style.width = `${pct}%`; } };
  try {
    /*
     * Two phases on purpose. Everything the first screen needs is small, so it
     * is fetched and painted first. RDKit (7 MB of WebAssembly) and the model
     * (3 MB of support vectors) load afterwards, in the background, because
     * nothing on the overview depends on them.
     */
    stage('loading data', 40);
    const [metrics, names, mol3d, plants] = await Promise.all([
      fetch('data/metrics.json').then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetch('data/compound_names.json').then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetch('data/molecules3d.json').then((r) => r.json()).catch(() => ({ molecules: {}, by_inchikey: {}, cpk: {} })),
      PlantIndex.load('data/plants_id.json').catch(() => null),
    ]);
    S.metrics = metrics; S.names = names?.compounds || {}; S.mol3d = mol3d; S.plants = plants;
    S.anchors = ANCHOR_IDS
      .map(([id, note]) => {
        const c = S.names[id];
        return c && Number.isFinite(c.pIC50) ? { id, label: c.name, pic50: c.pIC50, note, smiles: c.smiles } : null;
      })
      .filter(Boolean);

    const setText = (sel, v) => { const el = $(sel); if (el && v) el.textContent = v; };
    setText('#s-n', int(S.metrics?.dataset?.n_compounds));
    setText('#s-n2', int(S.metrics?.dataset?.n_compounds));
    setText('#s-r2', n2(S.metrics?.test_web?.R2));
    setText('#s-rmse', n2(S.metrics?.test_web?.RMSE));

    C.attachTooltips(document.body);
    initTheme(); renderNav(); wire();
    renderOverview(); renderAnalyse(); renderScreening(); renderModel();
    $('#foot-rdkit').textContent = 'RDKit WebAssembly';
    $('#foot-model').textContent = `${int(S.metrics?.dataset?.n_compounds ?? 1284)} training compounds · ${int(chem.N_FEATURES)} descriptors`;
    $('#foot-built').textContent = `model built ${S.metrics?.generated ?? today()}`;
    stage('ready', 100);
    $('#boot')?.remove();
    route();

    loadEngine();
  } catch (e) {
    if (msg) msg.innerHTML = `<span style="color:var(--accent)">could not start: ${esc(e.message)}</span>`;
    console.error(e);
  }
}

/** Phase two: the chemistry engine and the trained model. */
async function loadEngine() {
  setEngineState('loading');
  S.engineError = null;
  try {
    const [, backend] = await Promise.all([
      chem.initChem().catch(() => null),
      initBackend(),
    ]);
    S.backend = backend;
    const hasWasm = chem.isChemReady();
    if (!hasWasm && !backend.available) {
      const noWasm = typeof WebAssembly === 'undefined';
      S.engineError = noWasm
        ? 'WebAssembly is disabled in this browser (e.g. Lockdown Mode) and the Project-SGLT2 backend is unreachable.'
        : 'Could not load RDKit WebAssembly and the Project-SGLT2 backend is unreachable.';
      throw new Error(S.engineError);
    }

    const [model, testPreds, screening] = await Promise.all([
      hasWasm ? Sglt2Model.load('data/model.json') : Promise.resolve(null),
      fetch('data/test_predictions.json').then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetch('data/screening_top.json').then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ]);
    if (model) model.setNames(S.names);
    S.model = model; S.testPreds = testPreds;
    if (screening) { S.screening = screening; renderScreening(); }
    renderModel();
    if (S.backend.available) {
      const nComp = S.backend.health?.comparison_models?.length || 0;
      const nRef = S.backend.health?.n_reference ?? S.metrics?.dataset?.n_compounds ?? 1284;
      $('#foot-rdkit').textContent = hasWasm
        ? `RDKit ${chem.rdkitVersion()} + Project-SGLT2 Python API`
        : 'Project-SGLT2 Python API (server mode, no WebAssembly)';
      $('#foot-model').textContent = `Multi-FP MinMax-SVR + ${nComp} comparison models · ${int(nRef)} training compounds`;
    } else {
      $('#foot-rdkit').textContent = `RDKit ${chem.rdkitVersion()} (WebAssembly)`;
    }
    setEngineState('ready');
    if (S.pending) { const p = S.pending; S.pending = null; p(); }
  } catch (e) {
    setEngineState('failed');
    console.error(e);
  }
}

function setEngineState(state) {
  S.engine = state;
  const btns = [$('#run'), $('#runb'), $('#sample')].filter(Boolean);
  btns.forEach((b) => { b.disabled = state !== 'ready'; });
  const note = $('#engine-note');
  if (!note) return;
  note.textContent = state === 'ready' ? ''
    : state === 'failed' ? (S.engineError || 'The chemistry engine failed to load. Reload the page to try again.')
      : 'Preparing the chemistry engine, a few seconds on first visit.';
  note.hidden = state === 'ready';
  // the idle panel draws the calibration scale, which only exists once the model is in memory
  if (state === 'ready' && !S.current && !S.batch.length && $('#out')) {
    $('#out').innerHTML = emptyState(S.mode === 'batch' ? 'batch' : 'single');
  }
}

/* ────────────────────────────────────────────────────── theme & routing */

function initTheme() {
  let t = 'light';
  try { t = localStorage.getItem('biomolex-theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'); } catch (_) { /* no storage */ }
  applyTheme(t);
}

function applyTheme(t) {
  document.documentElement.dataset.theme = t;
  const btn = $('#theme');
  btn.innerHTML = icon(t === 'dark' ? 'sun' : 'moon');
  btn.setAttribute('aria-label', t === 'dark' ? 'Switch to light theme' : 'Switch to dark theme');
}

function renderNav() {
  $('#nav').innerHTML = VIEWS.map((v) =>
    `<button role="tab" data-v="${v.id}" class="${v.short ? 'has-short' : ''}" aria-selected="${v.id === 'overview'}">`
    + `<span class="nav__full">${v.label}</span>`
    + (v.short ? `<span class="nav__short">${v.short}</span>` : '')
    + '</button>').join('');
}

function go(view) {
  const v = VIEWS.some((x) => x.id === view) ? view : 'overview';
  $$('.view').forEach((el) => el.classList.toggle('on', el.id === `v-${v}`));
  $$('#nav button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.v === v)));
  if (location.hash.slice(1) !== v) history.replaceState(null, '', `#${v}`);
  document.title = VIEW_TITLE[v] || VIEW_TITLE.overview;
  window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
}

function route() {
  const p = new URLSearchParams(location.search);
  const theme = p.get('theme');
  if (theme === 'light' || theme === 'dark') applyTheme(theme);
  go(p.get('view') || location.hash.slice(1) || 'overview');
  if (p.get('demo') === 'batch') { setMode('batch'); loadSample(); }
  const smi = p.get('smiles');
  if (smi) { $('#smiles').value = smi; go('analyse'); runSingle(); }
}

function wire() {
  $('#nav').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-v]');
    if (b) go(b.dataset.v);
  });
  $('#theme').addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    try { localStorage.setItem('biomolex-theme', next); } catch (_) { /* no storage */ }
    if (S.current) renderResult();
    S.cardViewers.forEach((v) => v.redraw());
  });
  addEventListener('hashchange', () => go(location.hash.slice(1) || 'overview'));
  document.addEventListener('click', (e) => {
    const g = e.target.closest('[data-go]');
    if (g) { go(g.dataset.go); if (g.dataset.mode) setMode(g.dataset.mode); }
    const a = e.target.closest('[data-smiles]');
    if (a) { $('#smiles').value = a.dataset.smiles; setMode('single'); go('analyse'); runSingle(); }
  });
}

/* ═══════════════════════════════════════════════════════════ OVERVIEW ═ */

function renderOverview() {
  const m = S.metrics;
  const anchors = S.anchors;
  const named = Object.entries(S.names)
    .filter(([, v]) => Number.isFinite(v.pIC50))
    .map(([id, v]) => ({ id, ...v }));

  // the hero is already in the HTML so it paints immediately; the rail and the
  // sections below the fold are filled in here
  paintHeroRail(anchors);
  S.heroAnchors = anchors;

  $('#overview-rest').innerHTML = `
      <section class="sec">
        <p class="eyebrow">The target</p>
        <div class="split" style="align-items:end;margin-bottom:26px">
          <h2>A transporter worth blocking</h2>
          <p class="note" style="margin:0">SGLT2 sits in the wall of the kidney tubule and pulls filtered
            glucose back into the blood. Block it and the glucose leaves in urine instead. Every approved
            drug in this class works that way.</p>
        </div>
        <div class="fig-frame"><div class="fig-slot" id="fig-host"></div>
          <p class="fig-cap" id="fig-cap"></p></div>
        <div class="cols-2" style="margin-top:34px;align-items:start">
          <div>
            <h3 style="font-size:17px;margin-bottom:10px">From apple bark to the pharmacy</h3>
            <p class="note">The class began with <strong>phlorizin</strong>, isolated from apple root bark in
              1835. It blocks SGLT2, but an enzyme in the gut cleaves its oxygen to sugar link before it can
              work. Chemists spent decades replacing that link with a carbon one, which cannot be cleaved.
              That single change produced dapagliflozin and every gliflozin after it.</p>
          </div>
          <div>
            <h3 style="font-size:17px;margin-bottom:10px">Why these two are the reference marks</h3>
            <p class="note">Both are in the training data with measured values, and between them they span
              the range that matters: a natural product at the threshold of useful, and an approved drug.
              Every prediction in BioMoleX is placed against them.</p>
            <dl class="deflist" style="margin-top:14px">
              ${anchors.map((a) => `
                <div>
                  <dt>${esc(a.label)}</dt>
                  <dd><span class="u">${esc(a.note)}</span><span class="v">${formatIC50(10 ** (9 - a.pic50))}</span></dd>
                </div>`).join('')}
            </dl>
          </div>
        </div>
      </section>

      <section class="sec">
        <p class="eyebrow">How BioMoleX works</p>
        <div class="steps">
          <div class="step">
            <div class="step__n">01</div>
            <div>
              <h3 class="step__t">Structure becomes numbers</h3>
              <p class="step__d">RDKit reads the SMILES string and records which substructures are present.
                Four fingerprints answer different questions about the same molecule: what sits next to what,
                how far apart two atoms are through bonds, how the chain twists, and which named functional
                groups are there.</p>
            </div>
            <div class="step__s">${int(chem.N_FEATURES)}<br>binary descriptors</div>
          </div>
          <div class="step">
            <div class="step__n">02</div>
            <div>
              <h3 class="step__t">Compared against measured chemistry</h3>
              <p class="step__d">The model does not reason about biology. It measures how much structural
                overlap the compound has with each compound whose affinity was actually measured, and weighs
                their values accordingly. Chemistry it has never met gets no vote.</p>
            </div>
            <div class="step__s">${int(S.metrics?.support_vectors ?? 1014)}<br>support vectors</div>
          </div>
          <div class="step">
            <div class="step__n">03</div>
            <div>
              <h3 class="step__t">The answer arrives with its limits</h3>
              <p class="step__d">Similarity to the nearest training compound decides which error band the
                prediction sits in, and that band sets the interval. Compounds close to what the model has
                seen are predicted roughly twice as accurately as compounds at the edge of it.</p>
            </div>
            <div class="step__s">0.37 vs 0.64<br>MAE by band</div>
          </div>
        </div>
      </section>

      <section class="sec">
        <p class="eyebrow">Named compounds in the training set</p>
        <div class="split" style="align-items:end;margin-bottom:22px">
          <h2>The chemistry the model learned from</h2>
          <p class="note" style="margin:0">${named.length} of the ${int(m?.dataset?.n_compounds ?? 1284)}
            training compounds carry a published name; the rest are research compounds known only by
            identifier. Sort any column. Select a row to analyse it.</p>
        </div>
        <details class="fold">
          <summary><span>Show the ${named.length} named compounds</span></summary>
          <div id="named-table" style="margin-top:20px"></div>
        </details>
      </section>
    </div>`;

  // the figure is inlined rather than used as <img> so it inherits the theme
  fetch('assets/img/sglt2-transport.svg').then((r) => r.text()).then((svgText) => {
    const host = $('#fig-host');
    S.figSvg = svgText;
    if (!host) return;
    host.innerHTML = stackFigure(svgText, narrow());
    $('#fig-cap').textContent = 'The inhibitor works by mimicry: a sugar ring that fits the glucose site, '
      + 'carrying an aromatic tail that holds it there. That is why every drug in this class still looks part glucose.';
  }).catch(() => { $('#fig-host').innerHTML = '<p class="fine">Figure unavailable.</p>'; });

  new SortableTable('#named-table', {
    columns: [
      { key: 'name', label: 'Compound', get: (r) => r.name, cell: (r) => `<strong>${esc(r.name)}</strong>` },
      { key: 'status', label: 'Stage', get: (r) => r.status || '',
        cell: (r) => (r.status ? tag(r.status === 'Approved drug' ? 'good' : '', r.status) : '<span class="fine">research compound</span>') },
      { key: 'pIC50', label: 'pIC₅₀', num: true, get: (r) => r.pIC50, cell: (r) => n2(r.pIC50) },
      { key: 'IC50_nM', label: 'IC₅₀', num: true, drop: 2, get: (r) => r.IC50_nM, cell: (r) => formatIC50(r.IC50_nM) },
      { key: 'id', label: 'ChEMBL ID', drop: 3, get: (r) => r.id, cell: (r) => `<span class="mono">${esc(r.id)}</span>` },
    ],
    rows: named,
    sort: { key: 'pIC50', dir: -1 },
    rowAttrs: (r) => `class="clickable" data-smiles="${esc(r.smiles || '')}" title="Analyse ${esc(r.name)}"`,
  });

  startRailScan();
  renderFeaturedViewers();
}

/**
 * The hero rail keeps a slow scan line moving so the instrument reads as live,
 * and follows the pointer with a crosshair that converts position to a real
 * IC50. It never asserts a prediction; it only shows what the axis means.
 */
/**
 * The figure is drawn as two panels side by side. On a phone that box is about
 * 340px wide, which puts its leader labels at roughly 6px, so the panels are
 * restacked vertically rather than scaled down. One source file, two layouts.
 */
function stackFigure(svgText, stack) {
  if (!stack) return svgText;
  return svgText
    .replace('viewBox="0 0 820 452"', 'viewBox="0 0 400 928"')
    .replace('<g transform="translate(448 0)">', '<g transform="translate(0 476)">')
    .replace(
      '<line x1="410" y1="8" x2="410" y2="426" stroke="var(--fig-line)" stroke-width="1" stroke-dasharray="2 6"/>',
      '<line x1="4" y1="452" x2="396" y2="452" stroke="var(--fig-line)" stroke-width="1" stroke-dasharray="2 6"/>');
}

function paintHeroRail(anchors) {
  const slot = $('#hero-rail .rail__slot');
  if (!slot) return;
  const w = heroRailW();
  slot.innerHTML = C.rail({
    refs: anchors, width: w, height: 168,
    // the second clause does not fit a phone-width rail without running off it
    caption: narrow() ? '' : 'reference marks are measured values, not predictions',
  });
}

let railBreak = heroRailW();
window.addEventListener('resize', () => {
  if (heroRailW() === railBreak) return;   // only when it crosses a breakpoint
  railBreak = heroRailW();
  if (S.heroAnchors) { paintHeroRail(S.heroAnchors); startRailScan(); }
  const fh = $("#fig-host"); if (fh && S.figSvg) fh.innerHTML = stackFigure(S.figSvg, narrow());
}, { passive: true });

function startRailScan() {
  if (S.stopScan) { S.stopScan(); S.stopScan = null; }
  const host = $('#hero-rail');
  const svg = host?.querySelector('svg');
  if (!svg) return;

  const W = 1120; const padL = 10; const w = W - 20; const axis = 96;
  const ns = 'http://www.w3.org/2000/svg';
  const mk = (t, attrs) => {
    const el = document.createElementNS(ns, t);
    Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, v));
    return el;
  };
  const scan = mk('line', { x1: padL, y1: axis - 22, x2: padL, y2: axis + 14, stroke: 'var(--ink)', 'stroke-width': 1.5, opacity: 0.45 });
  const head = mk('path', { d: `M${padL - 5} ${axis - 22} L${padL + 5} ${axis - 22} L${padL} ${axis - 13} Z`, fill: 'none', stroke: 'var(--ink)', 'stroke-width': 1.3, opacity: 0.45 });
  const read = mk('text', { x: padL, y: axis - 30, class: 'c-val', 'text-anchor': 'middle', fill: 'var(--ink)', 'font-size': 12, opacity: 0 });
  svg.append(scan, head, read);

  let t = 0; let hoverX = null;
  const place = (v) => {
    const x = padL + ((Math.max(4, Math.min(10, v)) - 4) / 6) * w;
    scan.setAttribute('x1', x); scan.setAttribute('x2', x);
    head.setAttribute('transform', `translate(${x - padL}, 0)`);
    read.setAttribute('x', x);
    read.textContent = `${v.toFixed(2)} · ${formatIC50(10 ** (9 - v))}`;
  };

  const onMove = (e) => {
    const r = svg.getBoundingClientRect();
    const frac = (e.clientX - r.left) / r.width;
    hoverX = 4 + Math.max(0, Math.min(1, (frac * W - padL) / w)) * 6;
    read.setAttribute('opacity', 1);
    scan.setAttribute('opacity', 1); head.setAttribute('opacity', 1);
    place(hoverX);
  };
  const onLeave = () => {
    hoverX = null; read.setAttribute('opacity', 0);
    scan.setAttribute('opacity', 0.7); head.setAttribute('opacity', 0.7);
  };
  svg.addEventListener('pointermove', onMove);
  svg.addEventListener('pointerleave', onLeave);

  const stop = onFrame((dt) => {
    if (hoverX !== null) return;
    t += dt * 0.34;
    place(7 + Math.sin(t) * 2.7);          // drifts across the whole useful range
  });
  place(7);
  S.stopScan = () => { stop(); svg.removeEventListener('pointermove', onMove); svg.removeEventListener('pointerleave', onLeave); };
}

function renderFeaturedViewers() {
  S.cardViewers.forEach((v) => v.destroy());
  S.cardViewers = [];
}

/* ════════════════════════════════════════════════════════════ ANALYSE ═ */

const EXAMPLES = [
  ['Phlorizin', 'OC[C@H]1O[C@@H](Oc2cc(O)cc(O)c2C(=O)CCc2ccc(O)cc2)[C@H](O)[C@@H](O)[C@@H]1O'],
  ['Dapagliflozin', 'CCOc1ccc(Cc2cc([C@@H]3O[C@H](CO)[C@@H](O)[C@H](O)[C@H]3O)ccc2Cl)cc1'],
  ['Mangiferin', 'OC[C@H]1O[C@H](c2c(O)cc(O)c3c2oc2cc(O)c(O)cc2c3=O)[C@H](O)[C@@H](O)[C@@H]1O'],
  ['Vitexin', 'OC[C@H]1O[C@H](c2c(O)cc(O)c3c2oc(-c2ccc(O)cc2)cc3=O)[C@H](O)[C@@H](O)[C@@H]1O'],
  ['Quercetin', 'O=c1c(O)c(-c2ccc(O)c(O)c2)oc2cc(O)cc(O)c12'],
  ['Aspirin', 'CC(=O)Oc1ccccc1C(=O)O'],
  ['Caffeine', 'Cn1cnc2c1c(=O)n(C)c(=O)n2C'],
  ['Malformed input', 'C1CCCC'],
];

const SAMPLE = [...EXAMPLES.slice(0, 7),
  ['Naringenin', 'O=C1CC(c2ccc(O)cc2)Oc2cc(O)cc(O)c21'],
  ['Apigenin', 'O=c1cc(-c2ccc(O)cc2)oc2cc(O)cc(O)c12'],
  ['Berberine', 'COc1ccc2cc3[n+](cc2c1OC)CCc1cc2c(cc13)OCO2'],
  ['Chlorogenic acid', 'O=C(/C=C/c1ccc(O)c(O)c1)O[C@@H]1C[C@](O)(C(=O)O)C[C@@H](O)[C@H]1O'],
  ['Empagliflozin', 'OC[C@H]1O[C@@H](c2ccc(Cl)c(Cc3ccc(O[C@H]4CCOC4)cc3)c2)[C@H](O)[C@@H](O)[C@@H]1O']];

function renderAnalyse() {
  $('#v-analyse').innerHTML = `
    <div class="wrap">
      <section class="sec sec--tight">
        <p class="eyebrow">Analyse</p>
        <div class="aside">
          <div class="card">
            <div class="seg" style="margin-bottom:18px;width:100%">
              <button data-mode="single" aria-pressed="true" style="flex:1">One compound</button>
              <button data-mode="batch" aria-pressed="false" style="flex:1">Batch</button>
            </div>

            <div id="pane-single">
              <div class="field">
                <label class="lbl" for="smiles">SMILES</label>
                <textarea id="smiles" rows="4" spellcheck="false" placeholder="O=c1c(O)c(-c2ccc(O)c(O)c2)oc2cc(O)cc(O)c12"></textarea>
              </div>
              <div class="btn-row" style="margin-top:14px">
                <button class="btn" id="run">Run prediction</button>
                <button class="btn btn--ghost btn--sm" id="clear">Clear</button>
              </div>
              <p class="fine" id="engine-note" style="margin-top:10px" role="status"></p>
              <p class="lbl" style="margin:20px 0 8px">Examples</p>
              <div class="chips" id="chips">
                ${EXAMPLES.map(([n], i) => `<button class="chip" data-ex="${i}">${esc(n)}</button>`).join('')}
              </div>
              <p class="fine" style="margin-top:16px">SMILES is a one-line text form of a chemical structure.
                <span class="mono">CCO</span> is ethanol. Copy one from PubChem or ChEMBL.</p>
            </div>

            <div id="pane-batch" hidden>
              <div class="field">
                <label class="lbl" for="file">CSV file</label>
                <input type="file" id="file" accept=".csv,.txt,.smi">
              </div>
              <div class="field" style="margin-top:14px">
                <label class="lbl" for="btext">Or one SMILES per line</label>
                <textarea id="btext" rows="4" spellcheck="false" placeholder="CCO&#10;c1ccccc1O"></textarea>
              </div>
              <div class="btn-row" style="margin-top:14px">
                <button class="btn" id="runb">Run batch</button>
                <button class="btn btn--ghost btn--sm" id="sample">Load 12 examples</button>
              </div>
              <div style="margin-top:16px" id="bprog" hidden>
                <div class="progress"><i id="bbar"></i></div>
                <p class="fine" id="bstat" style="margin-top:8px"></p>
              </div>
              <p class="fine" style="margin-top:16px">Recognised columns: <span class="mono">smiles</span>
                (required), <span class="mono">id</span> and <span class="mono">name</span>. Up to 2,000 rows.</p>
            </div>
          </div>
          <div id="out">${emptyState()}</div>
        </div>
      </section>
    </div>`;

  $('#chips').addEventListener('click', (e) => {
    const b = e.target.closest('[data-ex]');
    if (!b) return;
    $('#smiles').value = EXAMPLES[+b.dataset.ex][1];
    runSingle();
  });
  $('#run').addEventListener('click', runSingle);
  $('#clear').addEventListener('click', () => { $('#smiles').value = ''; release(); $('#out').innerHTML = emptyState(); });
  $('#smiles').addEventListener('keydown', (e) => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') runSingle(); });
  $('#runb').addEventListener('click', runBatch);
  $('#sample').addEventListener('click', loadSample);
  $$('.seg [data-mode]').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));
  setEngineState(S.engine === 'ready' ? 'ready' : 'loading');
}

function setMode(mode) {
  S.mode = mode;
  if (!$('.seg')) return;
  $$('.seg [data-mode]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
  $('#pane-single').hidden = mode !== 'single';
  $('#pane-batch').hidden = mode !== 'batch';
  if (mode === 'single' && !S.current) $('#out').innerHTML = emptyState();
  if (mode === 'batch' && !S.batch.length) $('#out').innerHTML = emptyState('batch');
}

function emptyState(kind = 'single') {
  const anchors = S.model?.anchors?.length ? S.model.anchors : S.anchors;
  const scale = anchors.length
    ? `<figure class="fig" style="margin:0 0 30px">
        <div style="aspect-ratio:${railW()}/172">${C.rail({
          value: null, low: null, high: null, refs: anchors, showZones: true,
          width: railW(), height: 172,
        })}</div>
        <figcaption class="fine" style="margin-top:10px">Every result is read against this scale. The two marks are measured
          compounds: the natural product the drug class came from, and an approved inhibitor.</figcaption>
      </figure>`
    : '';
  const sections = [
    ['01', 'The reading', 'predicted IC₅₀ with an interval, placed on the scale above'],
    ['02', 'Structure', 'a 3D conformer, the InChIKey, and the physicochemical numbers'],
    ['03', 'Can this be trusted?', 'nearest training compounds and the error measured in that band'],
    ['04', 'Drug-likeness', 'Lipinski in full, the other five rule sets as a count'],
    ['05', 'Structural alerts', `${ALERTS.length} published substructure patterns, matched and named`],
    ['06', 'Plant sources', 'where the compound has been reported, with lookups prefilled'],
    ['07', 'What to do next', 'the calculations and the assays that would test this reading'],
  ];
  return `<div class="card" style="padding:30px 32px 34px">
    <p class="lbl">${kind === 'batch' ? 'No file processed yet' : 'No compound analysed yet'}</p>
    <p class="note" style="max-width:62ch;margin:10px 0 28px">
      ${kind === 'batch'
        ? 'Upload a CSV or paste a list of SMILES strings, then run the batch. Each row comes back with a prediction, a similarity score and a domain verdict, sortable by any column.'
        : 'Pick one of the example compounds. Phlorizin and dapagliflozin are both in the training set, so you can check the model against an answer that is already known.'}
    </p>
    ${kind === 'batch' ? '' : scale}
    <p class="lbl" style="margin-bottom:12px">What comes back</p>
    <ol class="toc">${sections.map(([n, h, d]) => `<li>
      <span class="toc__n mono">${n}</span>
      <span class="toc__h">${h}</span>
      <span class="toc__d">${d}</span></li>`).join('')}</ol>
  </div>`;
}

function release() {
  if (S.viewer) { S.viewer.destroy(); S.viewer = null; }
  if (S.current?.parsed && chem.isChemReady()) chem.release(S.current.parsed);
  S.current = null;
}

function mergeIbfi(localPlant, ibfi) {
  if (!ibfi) return localPlant;
  if (localPlant && localPlant.record) return { ...localPlant, ibfi };
  return {
    status: ibfi.match_type === 'exact' ? 'ibfi_found' : 'ibfi_skeleton',
    ibfi,
  };
}

async function runSingle() {
  const smiles = $('#smiles').value.trim();
  if (!smiles) return;
  if (!S.model && !S.backend.available) { S.pending = runSingle; return; }
  release();

  const renderInvalid = (errMsg, rawInput) => {
    $('#out').innerHTML = `<div class="card">
      <div class="callout callout--accent">${icon('alert')}<div>
        <b>That SMILES could not be parsed: ${esc(errMsg)}</b><br>
        Input: <span class="mono">${esc(rawInput)}</span><br>
        Check that brackets and ring-closure digits are paired. A parsing failure is reported as a
        failure here; it is never passed off as a prediction of inactivity.
      </div></div></div>`;
  };

  const hasWasm = chem.isChemReady();
  let parsed = null;
  let pred = null;
  let comparisons = null;
  let consensus = null;
  let engine = 'browser-wasm';
  let usedFallback = false;
  let mol3d = null;
  let plant = null;

  if (!hasWasm) {
    $('#out').innerHTML = `<div class="card" style="padding:30px 32px">
      <p class="lbl">Computing via Project-SGLT2 API</p>
      <p class="note" style="margin:6px 0 0">Running Multi-FP MinMax-SVR, comparison models, ADMET descriptors, 3D conformer, and IBFI lookup on the server…</p>
    </div>`;
    try {
      const apiRes = await predictViaApi(smiles, { include_3d: true, include_ibfi: true, include_chem: true });
      parsed = {
        ok: true,
        input: smiles,
        canonical: apiRes.smiles_std,
        inchikey: apiRes.inchikey,
        saltRemoved: Boolean(apiRes.salt_removed),
        descriptors: apiRes.descriptors,
        _serverTox: apiRes.tox_smarts,
        _serverSvg: apiRes.svg,
        _holder: null,
      };
      pred = normaliseApiPrediction(apiRes.prediction);
      comparisons = apiRes.comparisons || null;
      consensus = apiRes.consensus || null;
      engine = apiRes.engine || 'project-sglt2-python';
      const key3d = S.mol3d.by_inchikey[parsed.inchikey];
      mol3d = key3d ? S.mol3d.molecules[key3d] : (apiRes.mol3d ? { ...apiRes.mol3d, dynamic: true } : null);
      plant = S.plants ? S.plants.lookup(parsed.inchikey) : null;
      plant = mergeIbfi(plant, apiRes.ibfi);
    } catch (err) {
      renderInvalid(err.message || 'Invalid SMILES', smiles);
      return;
    }
  } else {
    parsed = chem.readSmiles(smiles);
    if (!parsed.ok) {
      renderInvalid(parsed.error, parsed.input);
      return;
    }
    plant = S.plants ? S.plants.lookup(parsed.inchikey) : null;
    const key3d = S.mol3d.by_inchikey[parsed.inchikey];
    mol3d = key3d ? S.mol3d.molecules[key3d] : null;

    if (S.backend.available) {
      $('#out').innerHTML = `<div class="card" style="padding:30px 32px">
        <p class="lbl">Computing via Project-SGLT2 API</p>
        <p class="note" style="margin:6px 0 0">Running Multi-FP MinMax-SVR, 4 comparison models${mol3d ? '' : ', 3D conformer'}, and IBFI lookup…</p>
      </div>`;
      try {
        const apiRes = await predictViaApi(smiles, { include_3d: !mol3d, include_ibfi: true });
        pred = normaliseApiPrediction(apiRes.prediction);
        comparisons = apiRes.comparisons || null;
        consensus = apiRes.consensus || null;
        engine = apiRes.engine || 'project-sglt2-python';
        if (!mol3d && apiRes.mol3d) {
          mol3d = { ...apiRes.mol3d, dynamic: true };
        }
        plant = mergeIbfi(plant, apiRes.ibfi);
      } catch (err) {
        console.warn('Backend API failed, falling back to browser model:', err);
        usedFallback = true;
      }
    }

    if (!pred) {
      pred = S.model.predict(parsed.fp);
    }
    if (parsed._holder === null) return;
  }

  const admet = computeAdmet(parsed);
  const tox = computeTox(parsed);
  S.current = {
    parsed, pred, comparisons, consensus, engine, usedFallback,
    admet, tox, plant, mol3d,
    highlight: null, view3d: Boolean(mol3d),
  };
  renderResult();
}

function renderResult() {
  const { parsed, pred, comparisons, consensus, engine, usedFallback, admet, tox, plant, mol3d, highlight, view3d } = S.current;
  const dark = document.documentElement.dataset.theme === 'dark';
  const hasWasm = chem.isChemReady();
  const anchors = S.anchors;
  const v = T.verdict(pred, admet, tox);
  const pot = T.potency(pred, anchors);
  const conf = T.confidence(pred);
  const steps = T.nextSteps(pred, admet, tox);
  const measured = (S.metrics?.applicability_domain || []).map((b) => {
    const [lo, hi] = b.range.split('-').map(Number);
    return { lo, hi, n: b.n, mae: b.MAE };
  });
  // the scale always spans 0 to 1, even where the test set had no compounds to measure
  const bands = measured.length && measured[0].lo > 0
    ? [{ lo: 0, hi: measured[0].lo, n: 0, mae: null }, ...measured]
    : measured;
  const displayName = mol3d?.name || plant?.record?.compound || plant?.ibfi?.name || null;
  const ic = formatIC50(pred.ic50nM).split(' ');
  const isPythonEngine = engine === 'project-sglt2-python';
  const svg2d = hasWasm
    ? chem.drawSvg(parsed, { width: 460, height: 340, dark, highlightAtoms: highlight ? highlightFor(parsed, highlight) : [] })
    : ((dark ? parsed._serverSvg?.dark : parsed._serverSvg?.light) || '');

  $('#out').innerHTML = `
    <div class="callout ${v.tone === 'good' ? 'callout--accent' : ''}" style="margin-bottom:24px">
      ${icon(v.tone === 'good' ? 'check' : 'info')}<div><b>${esc(v.text)}</b>${usedFallback ? ' <span class="fine">(Backend unreachable; computed with browser model.)</span>' : ''}</div>
    </div>

    <div class="plate">

      <!-- A · affinity and confidence -->
      <section class="panel">
        <div class="panel__h">
          <span class="panel__l">A</span>
          <h2 class="panel__t">Affinity</h2>
          <span class="fine">${isPythonEngine ? 'Project-SGLT2 Python API · ' : ''}against ${anchors.length} measured drugs</span>
        </div>
        <div class="panel__b">
          <p class="note" style="max-width:74ch;margin-bottom:24px">${esc(pot.whatIsIc50)}</p>
          <div class="readout-row">
            <div>
              <div class="ro__k">Predicted IC&#8325;&#8320;</div>
              <div class="ro__v">${esc(ic[0])}<small>${esc(ic[1] || 'nM')}</small></div>
              <div class="ro__s">${esc(formatIC50(pred.ic50Low))} to ${esc(formatIC50(pred.ic50High))}</div>
            </div>
            <div>
              <div class="ro__k">pIC&#8325;&#8320;</div>
              <div class="ro__v ro__v--sm">${n2(pred.pic50)}</div>
              <div class="ro__s">&plusmn; ${n2(pred.sd)}</div>
            </div>
            <div class="tags" style="margin-bottom:8px">
              ${tag(pred.potencyClass.tone, pred.potencyClass.label)}
              ${tag(pred.confidence === 'high' ? 'good' : 'warn', `${pred.confidence} confidence`)}
            </div>
          </div>

          <div style="margin-top:24px;aspect-ratio:${railW()}/176">
            ${C.rail({ value: pred.pic50, low: pred.pic50Low, high: pred.pic50High, refs: anchors, width: railW(), height: 176 })}
          </div>

          <div class="callout" style="margin-top:16px">${icon('info')}<div>
            ${esc(pot.meaning)} ${esc(pot.comparison)}<br><br>${esc(pot.range)}
          </div></div>

          ${comparisons?.length ? `
          <hr class="rule" style="margin:28px 0 24px">
          <p class="lbl">Five-model consensus &middot; Project-SGLT2 Python API</p>
          ${C.bars({
            rows: [
              { label: 'Multi-FP SVR (Primary)', value: pred.pic50, strong: true, note: 'Primary model (6,311 count + chirality features)' },
              ...comparisons.map((c) => ({
                label: c.key === 'svr_tanimoto' ? 'SVR-Tanimoto' : c.label,
                value: c.pic50,
                strong: false,
                note: c.features,
              })),
            ],
            width: cw(540), unit: 'pIC50', fmt: (val) => n2(val, 2),
          })}
          ${consensus ? `<p class="fine" style="margin-top:8px">Consensus mean pIC<sub>50</sub> ${n2(consensus.mean_pic50)} &plusmn; ${n2(consensus.std_pic50)} across ${consensus.n_models} models (range ${n2(consensus.min_pic50)}–${n2(consensus.max_pic50)}).</p>` : ''}
          ` : ''}

          <hr class="rule" style="margin:32px 0 24px">

          <p class="lbl">How far this reading can be trusted</p>
          <div class="cols-2" style="gap:36px;align-items:start">
            <div>
              <h3 style="font-size:18px;margin-bottom:8px">${esc(conf.heading)}</h3>
              <p class="note">${esc(conf.body)}</p>
              ${C.similarityScale({ value: pred.similarity, bands, width: narrow() ? 340 : 420 })}
              <details style="margin-top:16px">
                <summary class="lbl" style="cursor:pointer;margin:0">Where the 0.30 and 0.50 cut-offs come from</summary>
                <p class="note" style="margin-top:10px">${esc(THRESHOLDS.basis)} The error measured in each
                  band on the held-out test set is the evidence for the split.</p>
                <ul class="note" style="padding-left:18px;margin:0">
                  ${THRESHOLDS.references.map((r) => `<li style="margin-bottom:6px">${esc(r.text)} <a href="${esc(r.url)}" target="_blank" rel="noopener">link</a></li>`).join('')}
                </ul>
              </details>
            </div>
            <div id="nn-table"></div>
          </div>
        </div>
      </section>

      <!-- B · structure -->
      <section class="panel">
        <div class="panel__h">
          <span class="panel__l">B</span>
          <h2 class="panel__t">Structure</h2>
          <span class="fine">${mol3d ? (mol3d.dynamic ? 'conformer generated live via ETKDG + MMFF94' : 'conformer from ETKDG, optimised with MMFF94') : 'no precomputed conformer; the flat skeleton is in panel D'}</span>
        </div>
        <div class="panel__b">
          <div class="split" style="gap:32px;align-items:start">
            <div>
              ${mol3d ? `<div class="viewer">
                <canvas id="v3d"></canvas>
                <div class="viewer__bar"><span>real coordinates, not an illustration</span><span>drag to rotate</span></div>
              </div>
              <div class="atoms" style="margin-top:12px">${[['C', 'carbon'], ['O', 'oxygen'], ['N', 'nitrogen'], ['S', 'sulfur'], ['Cl', 'chlorine']]
                .filter(([e]) => mol3d.atoms.some((a) => a.e === e))
                .map(([e, n]) => `<span><i style="display:inline-block;width:8px;height:8px;margin-right:6px;background:${S.mol3d.cpk[e]}"></i>${n}</span>`).join('')}</div>`
                : `<div class="callout">${icon('info')}<div>This compound has no precomputed 3D conformer in the
                  shipped set, so only the flat structure is shown. The prediction does not use 3D geometry, so
                  nothing is lost from the reading itself.</div></div>`}
            </div>
            <div>
              <dl class="deflist">
                ${displayName ? `<div><dt>Identified as</dt><dd><span class="v" style="font-family:var(--sans)">${esc(displayName)}</span></dd></div>` : ''}
                <div><dt>Molecular weight</dt><dd><span class="v">${n2(parsed.descriptors.mw, 1)}</span><span class="u">Da</span></dd></div>
                <div><dt>Heavy atoms</dt><dd><span class="v">${parsed.descriptors.heavyAtoms}</span></dd></div>
                <div><dt>Rings</dt><dd><span class="v">${parsed.descriptors.rings}</span></dd></div>
                <div><dt>InChIKey</dt><dd><span class="v" style="font-size:11.5px">${esc(parsed.inchikey || 'not computed')}</span></dd></div>
              </dl>
              <p class="lbl" style="margin:20px 0 8px">Canonical SMILES</p>
              <p class="mono" style="font-size:11.5px;color:var(--muted);word-break:break-all;background:var(--sunk);padding:12px;margin:0">${esc(parsed.canonical)}</p>
              ${parsed.saltRemoved ? `<div class="callout" style="margin-top:16px">${icon('info')}<div>The input held more than one fragment. The largest was kept, matching the standardisation step in the training pipeline.</div></div>` : ''}
            </div>
          </div>
        </div>
      </section>

      <!-- C · drug-likeness -->
      <details class="panel">
        <summary>
          <span class="panel__l">C</span>
          <h2 class="panel__t">Drug-likeness</h2>
          <span class="panel__v">${admet.lipinski.pass ? 'Lipinski passes' : `Lipinski fails, ${admet.lipinski.violations} violations`}, ${admet.others.passed} of ${admet.others.total} further rule sets</span>
        </summary>
        <div class="panel__b">
          <div class="split" style="gap:32px;align-items:start">
            <div>
              <p class="lbl">Lipinski rule of five &middot; ${admet.lipinski.violations} violation${admet.lipinski.violations === 1 ? '' : 's'}, ${esc(admet.lipinski.allowance)}</p>
              <dl class="deflist">
                ${admet.lipinski.criteria.map((c) => `
                  <div>
                    <dt><span class="dot${c.ok ? ' dot--on' : ''}" style="margin-right:10px"></span>${esc(c.label)}</dt>
                    <dd><span class="u">limit ${esc(c.limit)}</span><span class="v">${c.value}</span><span class="u">${esc(c.unit === 'count' ? '' : c.unit)}</span></dd>
                  </div>`).join('')}
              </dl>
              <p class="note" style="margin-top:16px">
                <strong>${admet.others.passed} of ${admet.others.total}</strong> further rule sets are satisfied:
                ${admet.others.sets.map((s) => `<span class="mono" style="font-size:12.5px"><span class="dot${s.pass ? ' dot--on' : ''}" style="margin:0 5px 0 2px"></span>${esc(s.name)}</span>`).join(' ')}
              </p>
              <details style="margin-top:12px">
                <summary class="lbl" style="cursor:pointer;margin:0">What those rule sets test</summary>
                <dl class="deflist" style="margin-top:8px">
                  ${admet.others.sets.map((s) => `<div><dt>${esc(s.name)}</dt><dd><span class="u" style="max-width:34ch;text-align:right">${esc(s.summary)}, ${esc(s.citation)}</span></dd></div>`).join('')}
                </dl>
              </details>
            </div>
            <div>
              <dl class="deflist" style="margin-bottom:20px">
                <div><dt>GI absorption</dt><dd><span class="u" style="max-width:26ch;text-align:right">${esc(admet.absorption.basis)}</span><span class="v" style="font-family:var(--sans)">${esc(admet.absorption.level)}</span></dd></div>
                <div><dt>Brain penetration</dt><dd><span class="u" style="max-width:26ch;text-align:right">${esc(admet.bbb.basis)}</span><span class="v" style="font-family:var(--sans)">${esc(admet.bbb.level)}</span></dd></div>
                <div><dt>Water solubility</dt><dd><span class="u">${esc(admet.solubility.citation)}</span><span class="v">log S ${n2(admet.solubility.logS)}</span></dd></div>
                <div><dt>Bioavailability score</dt><dd><span class="u" style="max-width:24ch;text-align:right">${esc(admet.bioavailability.basis)}</span><span class="v">${admet.bioavailability.value}</span></dd></div>
                <div><dt>Synthetic complexity</dt><dd><span class="u">rings and stereocentres, not Ertl SAscore</span><span class="v">${admet.complexity.value} / 10</span></dd></div>
              </dl>
              ${C.physchemMap({ point: admet.point, width: cw(440) })}
            </div>
          </div>
          <div style="margin-top:24px" id="prop-table"></div>
        </div>
      </details>

      <!-- D · structural alerts, on the flat skeleton -->
      <details class="panel">
        <summary>
          <span class="panel__l">D</span>
          <h2 class="panel__t">Structural alerts</h2>
          <span class="panel__v">${tox.nAlerts ? `${tox.nAlerts} of ${ALERTS.length} patterns matched` : `nothing matched, of ${ALERTS.length} patterns`}</span>
        </summary>
        <div class="panel__b">
          <div class="tags" style="margin-bottom:20px">
            ${tag(tox.clean ? 'good' : 'warn', `${tox.nAlerts} pattern${tox.nAlerts === 1 ? '' : 's'} matched`)}
            ${tox.herg.flagged ? tag('warn', 'hERG screen fired') : tag('good', 'hERG screen clear')}
          </div>
          <div class="split" style="gap:32px;align-items:start">
            <div>
              <div class="viewer__2d" id="v2d">${svg2d || '<p class="fine">Could not draw this structure.</p>'}</div>
              <p class="fine" style="margin-top:10px" id="v2d-cap">${tox.nAlerts
                ? (hasWasm
                  ? 'Point at an alert to mark the atoms it matched. Select it to keep the mark.'
                  : '2D structure rendered by the server (enable WebAssembly for interactive atom highlighting).')
                : 'No pattern matched, so nothing is marked.'}</p>
            </div>
            <div>
              ${tox.nAlerts === 0
                ? `<div class="callout">${icon('check')}<div>None of the ${ALERTS.length} patterns matched this structure.</div></div>`
                : tox.alerts.map((a) => `
                  <button class="alert-btn" data-alert="${esc(a.key)}" aria-pressed="${String(highlight === a.key)}"
                    style="display:flex;gap:16px;align-items:baseline;justify-content:space-between;border-bottom:1px solid var(--rule);padding:12px 0;width:100%">
                    <span style="text-align:left"><b style="font-size:14.5px">${esc(a.name)}${a.count > 1 ? ` &times;${a.count}` : ''}</b><br><span class="fine">${esc(a.why)}</span></span>
                    ${tag(a.severity === 3 ? 'warn' : null, `severity ${a.severity}/3`)}
                  </button>`).join('')}
              ${C.levels({
                rows: tox.endpoints.map((e) => ({
                  label: e.label, level: e.level, tone: e.tone,
                  levelLabel: ['clear', 'check', 'caution', 'priority'][e.level],
                  tip: `${e.note}${e.alerts.length ? `<br>Triggered by: ${e.alerts.map((a) => a.name).join(', ')}` : ''}`,
                })),
              })}
              <p class="fine" style="margin-top:8px">Filled cells count the matching patterns weighted by
                severity. This is a flag for attention, not a probability of toxicity.</p>
            </div>
          </div>
        </div>
      </details>

      <!-- E · plant sources -->
      <details class="panel">
        <summary>
          <span class="panel__l">E</span>
          <h2 class="panel__t">Plant sources</h2>
          <span class="panel__v">${plant?.status === 'found' ? `${plant.record.plants.length} reported source${plant.record.plants.length === 1 ? '' : 's'}` : 'not in the local index'}</span>
        </summary>
        <div class="panel__b">
          ${plantBlock(plant, parsed)}
<<<<<<< HEAD
          <div class="callout" style="margin-top:16px">${icon('info')}<div>${plant && !plant.record && plant.ibfi
            ? `Matched in the IBFI database as ${esc(plant.ibfi.name)}${plant.ibfi.np_class ? ` (${esc(plant.ibfi.np_class)})` : ''}, linked to ${int(plant.ibfi.species_count)} plant species${plant.ibfi.live_ok && plant.ibfi.plants?.length ? ` (${plant.ibfi.plants.slice(0, 3).map((p) => esc(p.species)).join(', ')}${plant.ibfi.plants.length > 3 ? ', …' : ''})` : ''}.`
            : T.plantSummary(plant, parsed.inchikey)}</div></div>
=======
>>>>>>> ca9fff3 (update project)
        </div>
      </details>

      <!-- F · what to do next -->
      <details class="panel">
        <summary>
          <span class="panel__l">F</span>
          <h2 class="panel__t">What to do next</h2>
          <span class="panel__v">${steps.computational.length + steps.laboratory.length} suggested steps</span>
        </summary>
        <div class="panel__b">
          <div class="split" style="gap:32px;align-items:start">
            <div>
              <p class="lbl">Before the bench</p>
              <ol class="note" style="padding-left:18px;margin:0">
                ${steps.computational.map((s) => `<li style="margin-bottom:8px">${esc(s)}</li>`).join('')}
              </ol>
            </div>
            <div>
              <p class="lbl">At the bench, and after</p>
              ${steps.laboratory.length
                ? `<ol class="note" style="padding-left:18px;margin:0">${steps.laboratory.map((s) => `<li style="margin-bottom:8px">${esc(s)}</li>`).join('')}</ol>`
                : '<p class="note" style="margin:0">Nothing is proposed for the bench at this affinity. Assay time is expensive and this compound has not earned it yet.</p>'}
            </div>
          </div>
          <hr class="rule" style="margin:24px 0">
          <div class="split" style="gap:32px;align-items:start">
            <div>
              <p class="lbl">Check this against</p>
              ${verificationLinks(parsed.canonical, displayName).map((l) => `
                <a class="linkrow" href="${esc(l.url)}" target="_blank" rel="noopener"
                  style="align-items:baseline;gap:10px;padding:8px 0;text-decoration:none">
                  ${icon('external')}<b>${esc(l.name)}</b><span class="fine">${esc(l.what)}</span></a>`).join('')}
            </div>
            <div>
              <p class="lbl">Take it with you</p>
              <div class="btn-row">
                <button class="btn btn--sm" id="dl-csv">${icon('download')}Download CSV</button>
                <button class="btn btn--ghost btn--sm" id="dl-json">JSON</button>
                <button class="btn btn--ghost btn--sm" id="cp">Copy SMILES</button>
                <button class="btn btn--ghost btn--sm" id="pr">Print</button>
              </div>
            </div>
          </div>
        </div>
      </details>
    </div>

    <figure class="legend">
      <figcaption class="legend__t" id="fig-legend">${figureLegend({ parsed, pred, admet, tox, plant, mol3d, displayName, conf })}</figcaption>
      <button class="btn btn--ghost btn--sm" id="cp-legend">${icon('copy')}Copy legend</button>
    </figure>`;

  if (mol3d) {
    const cv = $('#v3d');
    if (cv) { S.viewer = createViewer(cv, { spin: true, labels: true }); S.viewer.setMolecule(mol3d); }
  }

  new SortableTable('#nn-table', {
    caption: 'Nearest training compounds by structural similarity',
    columns: [
      { key: 'display', label: 'Compound', get: (r) => (r.named ? r.name : `zz ${r.id}`),
        cell: (r) => (r.named
          ? `<strong>${esc(r.name)}</strong>${r.status ? `<br><span class="fine">${esc(r.status)}</span>` : ''}`
          : `<span class="mono" style="font-size:12px">${esc(r.id)}</span><br><span class="fine">unnamed</span>`) },
      { key: 'similarity', label: 'Similarity', num: true, get: (r) => r.similarity, cell: (r) => n2(r.similarity) },
      { key: 'pic50', label: 'Measured pIC₅₀', num: true, get: (r) => r.pic50, cell: (r) => n2(r.pic50) },
    ],
    rows: pred.neighbours.filter((n) => n.similarity > 0),
    sort: { key: 'similarity', dir: -1 },
    rowAttrs: (r) => (r.smiles ? `class="clickable" data-smiles="${esc(r.smiles)}"` : ''),
  });

  new SortableTable('#prop-table', {
    caption: 'Every computed physicochemical property, with its unit',
    columns: [
      { key: 'label', label: 'Property', get: (r) => r.label },
      { key: 'value', label: 'Value', num: true, get: (r) => r.value },
      { key: 'unit', label: 'Unit', get: (r) => r.unit },
    ],
    rows: S.current.admet.properties,
    sort: { key: 'label', dir: 1 },
  });

  wireAlertHighlight(parsed, dark);

  $('#dl-csv')?.addEventListener('click', exportCsv);
  $('#dl-json')?.addEventListener('click', exportJson);
  $('#pr')?.addEventListener('click', () => window.print());
  $('#cp')?.addEventListener('click', (e) => copyToButton(e, parsed.canonical));
  $('#cp-legend')?.addEventListener('click', (e) => copyToButton(e, $('#fig-legend').textContent.replace(/\s+/g, ' ').trim()));
}

/**
 * Pointing at an alert marks the atoms it matched, straight away; selecting it
 * keeps the mark. Only the one <svg> is redrawn, so the page does not jump and
 * the 3D viewer in panel B is never torn down.
 */
function wireAlertHighlight(parsed, dark) {
  if (!chem.isChemReady()) return;
  const host = $('#v2d');
  const cap = $('#v2d-cap');
  if (!host) return;
  const paint = (key) => {
    host.innerHTML = chem.drawSvg(parsed, {
      width: 460, height: 340, dark,
      highlightAtoms: key ? highlightFor(parsed, key) : [],
    }) || '';
  };
  const buttons = $$('#out .alert-btn');
  buttons.forEach((b) => {
    const key = b.dataset.alert;
    const show = () => { if (!S.current.highlight) paint(key); };
    const clear = () => { if (!S.current.highlight) paint(null); };
    b.addEventListener('pointerenter', show);
    b.addEventListener('pointerleave', clear);
    b.addEventListener('focus', show);
    b.addEventListener('blur', clear);
    b.addEventListener('click', () => {
      S.current.highlight = S.current.highlight === key ? null : key;
      paint(S.current.highlight);
      buttons.forEach((o) => o.setAttribute('aria-pressed', String(o.dataset.alert === S.current.highlight)));
      if (cap) {
        cap.textContent = S.current.highlight
          ? 'Marked atoms are the ones this pattern matched. Select it again to clear.'
          : 'Point at an alert to mark the atoms it matched. Select it to keep the mark.';
      }
    });
  });
}

/** Copy some text, and say so on the button that was pressed. */
async function copyToButton(e, text) {
  const t = e.currentTarget;
  try {
    await navigator.clipboard.writeText(text);
    const old = t.innerHTML;
    t.textContent = 'Copied';
    setTimeout(() => { t.innerHTML = old; }, 1600);
  } catch (_) { /* clipboard blocked by the browser */ }
}

/**
 * The figure legend, written the way a journal legend is written: what the
 * figure shows, then each panel in turn, then the method and the n. Every
 * number comes from the analysis that was just run, so the legend cannot drift
 * out of step with the plate above it.
 */
function figureLegend({ parsed, pred, admet, tox, plant, mol3d, displayName, conf }) {
  const name = displayName ? esc(displayName) : 'the submitted structure';
  const nm = (x) => `<span class="num">${esc(formatIC50(x))}</span>`;
  const q = (x) => `<span class="num">${x}</span>`;
  const nearest = pred.neighbours?.find((n) => n.similarity > 0);
  const species = plant?.record?.plants?.filter((p) => p.indonesia) || [];

  const parts = [];
  parts.push(`<b>Figure 1. Predicted SGLT2 affinity for ${name}.</b>`);
  parts.push(`<b>(A)</b> Predicted IC<sub>50</sub> ${nm(pred.ic50nM)}, pIC<sub>50</sub> ${q(n2(pred.pic50))}
    &plusmn; ${q(n2(pred.sd))}, shown against measured values for phlorizin and dapagliflozin on the same
    scale. The interval ${nm(pred.ic50Low)} to ${nm(pred.ic50High)} is the error observed on held-out
    compounds at this similarity, not a confidence interval from the fit. Nearest training compound
    ${nearest ? `${nearest.named ? esc(nearest.name) : esc(nearest.id)} at Tanimoto ${q(n2(nearest.similarity))}` : 'none above zero similarity'},
    placing the compound ${esc(conf.domainWord || (pred.confidence === 'high' ? 'inside the applicability domain' : pred.confidence === 'moderate' ? 'at the edge of the applicability domain' : 'outside the applicability domain'))}.`);
  parts.push(`<b>(B)</b> ${mol3d
    ? 'Lowest-energy conformer from ETKDG with MMFF94 optimisation; hydrogens omitted.'
    : 'No precomputed conformer; the prediction uses 2D descriptors only.'}
    Molecular weight ${q(n2(parsed.descriptors.mw, 1))} Da, ${q(parsed.descriptors.heavyAtoms)} heavy atoms,
    ${q(parsed.descriptors.rings)} rings. InChIKey ${esc(parsed.inchikey || 'not computed')}.`);
  parts.push(`<b>(C)</b> Lipinski rule of five ${admet.lipinski.pass ? 'satisfied' : 'not satisfied'}${admet.lipinski.violations ? ` with ${q(admet.lipinski.violations)} violation${admet.lipinski.violations === 1 ? '' : 's'}, one allowed` : ''};
    ${q(admet.others.passed)} of ${q(admet.others.total)} further rule sets satisfied. Physicochemical values
    computed with RDKit from published definitions, not from a trained ADMET model.`);
  parts.push(`<b>(D)</b> ${tox.nAlerts
    ? `${q(tox.nAlerts)} of ${q(ALERTS.length)} substructure alerts matched (${tox.alerts.slice(0, 3).map((a) => esc(a.name)).join(', ')}${tox.alerts.length > 3 ? ', and others' : ''}), marked on the flat skeleton.`
    : `None of the ${q(ALERTS.length)} substructure alerts matched.`}`);
  parts.push(`<b>(E)</b> ${species.length
    ? `Reported from ${q(species.length)} Indonesian species, including <i>${esc(species[0].species)}</i>${species[1] ? ` and <i>${esc(species[1].species)}</i>` : ''}.`
    : 'Not present in the local plant index, which is not evidence of absence from nature.'}`);
  parts.push(`Model: multi-fingerprint support-vector regression on ${q(int(S.metrics?.dataset?.n_compounds ?? 1284))}
    ChEMBL compounds, split by Bemis-Murcko scaffold; R<sup>2</sup> ${q(n2(S.metrics?.test_web?.R2 ?? 0.73))} and
    RMSE ${q(n2(S.metrics?.test_web?.RMSE ?? 0.61))} log units on held-out scaffolds. Predictions are
    computational and are not assay measurements.`);
  return parts.join(' ');
}

function plantBlock(plant, parsed) {
  if (!plant) return '';
  const st = PLANT_STATUS[plant.status] || PLANT_STATUS.not_in_index;
  const rec = plant.record;
  const ibfi = plant.ibfi;
  const tone = st.tone === 'good' ? 'good' : st.tone === 'warn' ? 'warn' : st.tone === 'bad' ? 'bad' : '';
  const ibfiBlock = ibfi ? `
    <div style="${rec ? 'margin-top:20px;padding-top:18px;border-top:1px solid var(--rule)' : ''}">
      <div class="tags" style="margin-bottom:14px">
        ${!rec ? tag(tone, st.label) : ''}
        ${tag('good', `IBFI #${ibfi.id}`)}
        ${ibfi.species_count ? tag('', `${int(ibfi.species_count)} species`) : ''}
      </div>
      <div class="cols-2" style="align-items:start">
        <div>
          <p class="lbl">IBFI match</p>
          <p style="font-size:18px;font-weight:650;letter-spacing:-.02em;margin:4px 0 2px">${esc(ibfi.name)}</p>
          <p class="fine" style="margin:0 0 8px">${esc(ibfi.np_class || '')}</p>
          ${ibfi.url ? `<a class="linkrow" href="${esc(ibfi.url)}" target="_blank" rel="noopener" style="display:inline-flex;align-items:center;gap:6px;text-decoration:none">${icon('external')}<b>View on IBFI</b></a>` : ''}
        </div>
        ${ibfi.live_ok && ibfi.plants?.length ? `
          <dl class="deflist">
            ${ibfi.plants.slice(0, 12).map((p) => `
              <div>
                <dt>${esc(p.species)}</dt>
                <dd>${p.family ? `<span class="u">${esc(p.family)}</span>` : ''}${p.part ? `<span class="u">${esc(p.part.toLowerCase())}</span>` : ''}</dd>
              </div>`).join('')}
          </dl>` : `<p class="fine">InChIKey <span class="mono">${esc(ibfi.inchikey || parsed.inchikey || '—')}</span></p>`}
      </div>
    </div>` : '';

  if (!rec) {
    if (ibfiBlock) return ibfiBlock;
    return `<div class="tags">${tag(tone, st.label)}</div>
      <p class="fine" style="margin-top:10px">InChIKey <span class="mono">${esc(parsed.inchikey || '—')}</span></p>`;
  }
  const local = rec.plants.filter((p) => p.indonesia);
  return `
    <div class="tags" style="margin-bottom:16px">
      ${tag(tone, st.label)}
      ${local.length ? tag('good', `${local.length} Indonesian species`) : tag('', 'no Indonesian source recorded')}
    </div>
    <div class="cols-2" style="align-items:start">
      <div>
        <p class="lbl">Identified as</p>
        <p style="font-size:20px;font-weight:650;letter-spacing:-.02em;margin:4px 0 2px">${esc(rec.compound)}</p>
        <p class="fine" style="margin:0">${esc(rec.class || '')}</p>
      </div>
      <dl class="deflist">
        ${rec.plants.map((p) => `
          <div>
            <dt>${esc(p.local || p.species)}</dt>
            <dd><span class="sp">${esc(p.species)}</span>${p.part ? `<span class="u">${esc(p.part.toLowerCase())}</span>` : ''}${p.indonesia ? tag('good', 'Indonesia') : tag('', 'elsewhere')}</dd>
          </div>`).join('')}
      </dl>
    </div>${ibfiBlock}`;
}

/* ───────────────────────────────────────────────────────────── export */

function record() {
  const { parsed, pred, engine, admet, tox, plant } = S.current;
  const d = parsed.descriptors;
  const st = PLANT_STATUS[plant?.status ?? 'no_key'] || PLANT_STATUS.not_in_index;
  return {
    input_smiles: parsed.input, canonical_smiles: parsed.canonical, inchikey: parsed.inchikey,
    engine: engine || 'browser-wasm',
    predicted_pIC50: +pred.pic50.toFixed(3), predicted_IC50_nM: +pred.ic50nM.toFixed(2),
    IC50_interval_low_nM: +pred.ic50Low.toFixed(2), IC50_interval_high_nM: +pred.ic50High.toFixed(2),
    potency_class: pred.potencyClass.label,
    nearest_similarity: +pred.similarity.toFixed(3), confidence: pred.confidence,
    nearest_compound: pred.nearest?.display ?? '',
    model: engine === 'project-sglt2-python' ? 'Project-SGLT2 Multi-FP MinMax-SVR (count + chirality)' : (S.model?.label ?? 'browser-wasm'),
    MW_Da: +d.mw.toFixed(2), WLOGP: +d.logp.toFixed(2), TPSA_A2: +d.tpsa.toFixed(2),
    HBD: d.lipinskiHbd, HBA: d.lipinskiHba, rotatable_bonds: d.rotb, rings: d.rings,
    lipinski_violations: admet.lipinski.violations,
    lipinski_pass: admet.lipinski.pass ? 'yes' : 'no',
    other_rule_sets_passed: `${admet.others.passed}/${admet.others.total}`,
    gi_absorption: admet.absorption.level, brain_penetration: admet.bbb.level,
    logS: admet.solubility.logS, bioavailability_score: admet.bioavailability.value,
    structural_alerts: tox?.nAlerts ?? 0,
    structural_alert_names: tox?.alerts.map((a) => a.name).join(' | ') ?? '',
    herg_screen: tox?.herg.flagged ? 'fired' : 'clear',
    plant_source_status: st.label,
    indonesian_sources: plant?.record?.plants.filter((p) => p.indonesia).map((p) => `${p.local} (${p.species})`).join(' | ')
      || plant?.ibfi?.plants?.slice(0, 10).map((p) => p.species).join(' | ')
      || '',
    generated: new Date().toISOString(),
  };
}

function exportCsv() {
  const r = record(); const k = Object.keys(r);
  download(`biomolex-${today()}.csv`,
    `${k.join(',')}\n${k.map((x) => { const v = String(r[x] ?? ''); return /[",;\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; }).join(',')}`);
}

function exportJson() {
  const { pred, admet, tox, plant } = S.current;
  download(`biomolex-${today()}.json`, JSON.stringify({
    summary: record(), detail: { prediction: pred, admet, alerts: tox, plantSource: plant },
    note: 'Computed by BioMoleX. ADMET and structural alerts are rule-based; verify in SwissADME and ProTox.',
  }, null, 2), 'application/json');
}

/* ─────────────────────────────────────────────────────────────── batch */

function loadSample() {
  setMode('batch');
  $('#btext').value = SAMPLE.map(([n, s]) => `${s},${n}`).join('\n');
  $('#file').value = '';
  runBatch();
}

async function runBatch() {
  if (!S.model && !S.backend.available) { S.pending = runBatch; return; }
  const file = $('#file').files?.[0];
  let items = [];
  if (file) {
    const rows = parseCsv(await file.text());
    const find = (r, names) => Object.keys(r).find((c) => names.includes(c.toLowerCase().trim()));
    if (rows.length) {
      const sc = find(rows[0], ['smiles', 'canonical_smiles', 'smiles_std', 'structure']);
      const ic = find(rows[0], ['id', 'identifier', 'no', 'compound_id']);
      const nc = find(rows[0], ['name', 'compound', 'compound_name']);
      if (!sc) {
        $('#out').innerHTML = `<div class="card"><div class="callout callout--accent">${icon('alert')}<div>
          No <span class="mono">smiles</span> column found. Columns read:
          ${Object.keys(rows[0]).map((c) => `<span class="mono">${esc(c)}</span>`).join(', ')}</div></div></div>`;
        return;
      }
      items = rows.map((r, i) => ({ id: ic ? r[ic] : `${i + 1}`, name: nc ? r[nc] : '', smiles: r[sc] }));
    }
  } else {
    const txt = $('#btext').value.trim();
    if (!txt) {
      $('#out').innerHTML = `<div class="card"><div class="callout callout--accent">${icon('alert')}<div>
        Nothing to run. Upload a CSV or paste SMILES strings.</div></div></div>`;
      return;
    }
    items = txt.split('\n').map((l, i) => {
      const p = l.split(/[,;\t]/).map((x) => x.trim());
      return { id: `${i + 1}`, name: p[1] || '', smiles: p[0] };
    }).filter((x) => x.smiles);
  }
  if (!items.length) return;
  const MAX = 2000;
  const capped = items.length > MAX;
  if (capped) items = items.slice(0, MAX);

  $('#bprog').hidden = false;
  const hasWasm = chem.isChemReady();
  let apiResults = null;
  let apiErrMsg = null;
  if (S.backend.available) {
    $('#bbar').style.width = '20%';
    $('#bstat').textContent = `Sending ${items.length} compounds to Project-SGLT2 backend…`;
    try {
      const resp = await predictBatchViaApi(items, { include_chem: !hasWasm });
      if (Array.isArray(resp.results) && resp.results.length === items.length) {
        apiResults = resp.results;
      }
    } catch (err) {
      console.warn('Batch API failed:', err);
      apiErrMsg = err.message || 'Backend API error';
    }
  }

  const out = [];
  for (let i = 0; i < items.length; i += 1) {
    const row = apiResults ? apiResults[i] : (apiErrMsg ? { ok: false, error: apiErrMsg } : null);
    out.push(analyseOne(items[i], row));
    if (i % 10 === 0 || i === items.length - 1) {
      $('#bbar').style.width = `${((i + 1) / items.length) * 100}%`;
      $('#bstat').textContent = `${i + 1} of ${items.length}`;
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  $('#bstat').textContent = `${out.filter((r) => r.ok).length} parsed, ${out.filter((r) => !r.ok).length} failed`;
  S.batch = out;
  renderBatch(capped ? MAX : null);
}

function analyseOne({ id, name, smiles }, apiRow = null) {
  const hasWasm = chem.isChemReady();
  let parsed = null;
  if (hasWasm) {
    parsed = chem.readSmiles(smiles);
    if (!parsed.ok) return { ok: false, id, name, smiles, error: parsed.error };
  } else {
    if (!apiRow || !apiRow.ok) {
      return { ok: false, id, name, smiles, error: apiRow?.error || 'Failed to process on server' };
    }
    parsed = {
      ok: true,
      input: smiles,
      canonical: apiRow.smiles_std,
      inchikey: apiRow.inchikey,
      descriptors: apiRow.descriptors,
      _serverTox: apiRow.tox_smarts,
      _holder: null,
    };
  }
  try {
    const useApi = apiRow && apiRow.ok && apiRow.prediction;
    const pred = useApi ? normaliseApiPrediction(apiRow.prediction) : S.model.predict(parsed.fp);
    const admet = computeAdmet(parsed);
    const tox = computeTox(parsed);
    const plant = S.plants ? S.plants.lookup(parsed.inchikey) : null;
    const d = parsed.descriptors;
    return {
      ok: true, id, name, smiles, canonical: parsed.canonical, inchikey: parsed.inchikey,
      pic50: pred.pic50, ic50nM: pred.ic50nM, similarity: pred.similarity,
      confidence: pred.confidence, nearest: pred.nearest?.display ?? '',
      potency: pred.potencyClass.label,
      mw: d.mw, logp: d.logp, tpsa: d.tpsa, hbd: d.lipinskiHbd, hba: d.lipinskiHba, rotb: d.rotb,
      lipinski: admet.lipinski.pass, lipViol: admet.lipinski.violations,
      otherRules: admet.others.passed, absorption: admet.absorption.level, bbb: admet.bbb.level,
      logS: admet.solubility.logS, nAlerts: tox?.nAlerts ?? 0,
      alerts: tox?.alerts.map((a) => a.name).join(' | ') ?? '',
      herg: tox?.herg.flagged ? 'fired' : 'clear',
      plantStatus: plant ? (PLANT_STATUS[plant.status] || PLANT_STATUS.not_in_index).label : '—',
      plantsId: plant?.record?.plants.filter((p) => p.indonesia).map((p) => p.local || p.species).join(' | ') ?? '',
    };
  } finally { if (hasWasm) chem.release(parsed); }
}

const BATCH_EXPORT = [
  { key: 'id', label: 'id', get: (r) => r.id },
  { key: 'name', label: 'name', get: (r) => r.name },
  { key: 'canonical', label: 'canonical_smiles', get: (r) => r.canonical ?? r.smiles },
  { key: 'inchikey', label: 'inchikey', get: (r) => r.inchikey ?? '' },
  { key: 'pic50', label: 'predicted_pIC50', get: (r) => (r.ok ? r.pic50.toFixed(3) : '') },
  { key: 'ic50', drop: 2, label: 'predicted_IC50_nM', get: (r) => (r.ok ? r.ic50nM.toFixed(2) : '') },
  { key: 'potency', label: 'potency_class', get: (r) => r.potency ?? '' },
  { key: 'similarity', label: 'nearest_similarity', get: (r) => (r.ok ? r.similarity.toFixed(3) : '') },
  { key: 'confidence', label: 'confidence', get: (r) => r.confidence ?? '' },
  { key: 'nearest', label: 'nearest_compound', get: (r) => r.nearest ?? '' },
  { key: 'mw', drop: 3, label: 'MW_Da', get: (r) => (r.ok ? r.mw.toFixed(2) : '') },
  { key: 'logp', label: 'WLOGP', get: (r) => (r.ok ? r.logp.toFixed(2) : '') },
  { key: 'tpsa', label: 'TPSA_A2', get: (r) => (r.ok ? r.tpsa.toFixed(2) : '') },
  { key: 'hbd', label: 'HBD', get: (r) => r.hbd ?? '' },
  { key: 'hba', label: 'HBA', get: (r) => r.hba ?? '' },
  { key: 'rotb', label: 'rotatable_bonds', get: (r) => r.rotb ?? '' },
  { key: 'lipViol', drop: 3, label: 'lipinski_violations', get: (r) => r.lipViol ?? '' },
  { key: 'otherRules', label: 'other_rule_sets_passed', get: (r) => (r.ok ? `${r.otherRules}/5` : '') },
  { key: 'absorption', label: 'gi_absorption', get: (r) => r.absorption ?? '' },
  { key: 'bbb', label: 'brain_penetration', get: (r) => r.bbb ?? '' },
  { key: 'logS', label: 'logS', get: (r) => r.logS ?? '' },
  { key: 'nAlerts', label: 'structural_alerts', get: (r) => r.nAlerts ?? '' },
  { key: 'alerts', drop: 2, label: 'structural_alert_names', get: (r) => r.alerts ?? '' },
  { key: 'herg', label: 'herg_screen', get: (r) => r.herg ?? '' },
  { key: 'plantsId', drop: 2, label: 'indonesian_sources', get: (r) => r.plantsId ?? '' },
  { key: 'status', label: 'status', get: (r) => (r.ok ? 'ok' : `failed: ${r.error}`) },
];

function renderBatch(capped) {
  const rows = S.batch;
  const ok = rows.filter((r) => r.ok);
  const fail = rows.filter((r) => !r.ok);
  const hits = ok.filter((r) => r.pic50 >= 7);

  $('#out').innerHTML = `
    <section class="card" style="margin-bottom:20px">
      <div class="panel__h"><h2 class="panel__t">Batch summary</h2>
        <span class="fine">${capped ? `first ${int(capped)} rows` : `${int(rows.length)} rows`}</span></div>
      <div class="readout-row" style="gap:36px">
        <div><div class="ro__k">Parsed</div><div class="ro__v ro__v--sm">${int(ok.length)}</div><div class="ro__s">${int(fail.length)} failed</div></div>
        <div><div class="ro__k">pIC₅₀ ≥ 7</div><div class="ro__v ro__v--sm" style="color:var(--ink)">${int(hits.length)}</div><div class="ro__s">IC₅₀ ≤ 100 nM</div></div>
        <div><div class="ro__k">In domain</div><div class="ro__v ro__v--sm">${int(hits.filter((r) => r.confidence !== 'low').length)}</div><div class="ro__s">of those hits</div></div>
        <div><div class="ro__k">Passes Lipinski</div><div class="ro__v ro__v--sm">${int(ok.filter((r) => r.lipinski).length)}</div><div class="ro__s">of ${int(ok.length)}</div></div>
        <div><div class="ro__k">No alerts</div><div class="ro__v ro__v--sm">${int(ok.filter((r) => r.nAlerts === 0).length)}</div><div class="ro__s">of ${int(ok.length)}</div></div>
      </div>
      ${ok.length > 2 ? `<div style="margin-top:22px">${C.histogram({
        values: ok.map((r) => r.pic50), bins: Math.min(22, Math.max(6, Math.round(ok.length / 2))),
        width: cw(700), height: 180, xLabel: 'predicted pIC₅₀',
        marks: S.anchors.map((a) => ({ value: a.pic50, label: a.label, short: a.label.slice(0, 4).toUpperCase() })),
      })}</div>` : ''}
      <div class="btn-row" style="margin-top:18px">
        <button class="btn btn--sm" id="b-csv">Download CSV · ${BATCH_EXPORT.length} columns</button>
        <button class="btn btn--ghost btn--sm" id="b-json">JSON</button>
      </div>
    </section>

    ${fail.length ? `<section class="card" style="margin-bottom:20px">
      <div class="panel__h"><h2 class="panel__t">Could not be parsed</h2>
        <span class="fine">listed separately so they are never counted as inactive</span></div>
      <div id="fail-table"></div></section>` : ''}

    <section class="card">
      <div style="padding:22px 26px 14px">
        <div class="panel__h" style="margin:0"><h2 class="panel__t">Results</h2>
          <span class="fine">any column sorts · the download carries all ${BATCH_EXPORT.length} columns</span></div>
      </div>
      <div id="batch-table"></div>
    </section>`;

  if (fail.length) {
    new SortableTable('#fail-table', {
      columns: [
        { key: 'id', label: 'id', get: (r) => r.id },
        { key: 'smiles', label: 'input', get: (r) => r.smiles, cell: (r) => `<span class="mono" style="font-size:11.5px">${esc(r.smiles)}</span>` },
        { key: 'error', label: 'reason', get: (r) => r.error, cell: (r) => `<span style="color:var(--accent)">${esc(r.error)}</span>` },
      ],
      rows: fail,
      sort: { key: 'id', dir: 1 },
    });
  }

  new SortableTable('#batch-table', {
    columns: [
      { key: 'id', label: 'id', get: (r) => r.id },
      { key: 'name', label: 'name', get: (r) => r.name || '', cell: (r) => esc(r.name || '—') },
      { key: 'pic50', label: 'pIC₅₀', num: true, get: (r) => (r.ok ? r.pic50 : null),
        cell: (r) => (r.ok ? `<strong style="color:${r.pic50 >= 7 ? 'var(--ink)' : 'inherit'}">${n2(r.pic50)}</strong>` : '—') },
      { key: 'ic50', drop: 2, label: 'IC₅₀', num: true, get: (r) => (r.ok ? r.ic50nM : null), cell: (r) => (r.ok ? formatIC50(r.ic50nM) : '—') },
      { key: 'similarity', label: 'Similarity', num: true, get: (r) => (r.ok ? r.similarity : null), cell: (r) => (r.ok ? n2(r.similarity) : '—') },
      { key: 'confidence', label: 'Domain', get: (r) => r.confidence || '',
        cell: (r) => (r.ok ? tag(r.confidence === 'high' ? 'good' : r.confidence === 'moderate' ? 'warn' : 'bad', r.confidence) : '—') },
      { key: 'mw', drop: 3, label: 'MW', num: true, get: (r) => (r.ok ? r.mw : null), cell: (r) => (r.ok ? n2(r.mw, 1) : '—') },
      { key: 'lipViol', drop: 3, label: 'Lipinski viol.', num: true, get: (r) => (r.ok ? r.lipViol : null), cell: (r) => (r.ok ? r.lipViol : '—') },
      { key: 'nAlerts', label: 'Alerts', num: true, get: (r) => (r.ok ? r.nAlerts : null),
        cell: (r) => (r.ok ? `<span style="color:${r.nAlerts ? 'var(--accent)' : 'var(--ink)'}">${r.nAlerts}</span>` : '—') },
      { key: 'plantsId', drop: 2, label: 'Indonesian source', get: (r) => r.plantsId || '', cell: (r) => (r.plantsId ? esc(r.plantsId) : '<span class="fine">—</span>') },
    ],
    rows: S.batch,
    sort: { key: 'pic50', dir: -1 },
    rowAttrs: (r) => (r.ok ? `class="clickable" data-smiles="${esc(r.canonical)}" title="${esc(T.rowSummary(r))}"` : 'style="opacity:.55"'),
  });

  $('#b-csv').addEventListener('click', () => download(`biomolex-batch-${today()}.csv`, toCsv(S.batch, BATCH_EXPORT)));
  $('#b-json').addEventListener('click', () => download(`biomolex-batch-${today()}.json`,
    JSON.stringify({ model: S.model?.label ?? 'Project-SGLT2 Python API', generated: new Date().toISOString(), results: S.batch }, null, 2), 'application/json'));
}

/* ═════════════════════════════════════════════════════ SCREENING ═════ */

const SCREEN_FALLBACK = {
  summary: {
    n_total: 738793, n_screened: 243330, n_pic50_ge7: 277, n_pic50_ge7_conf: 256, already_known: 17,
    confidence: { high: 843, moderate: 20355, low: 222132 },
  },
  candidates: [
    { id: 'CNP0568679.1', name: 'Thiophenyl glucoside derivative', pic50: 7.93, ic50: 11.8, sim: 0.47, conf: 'moderate', org: 'Eclipta prostrata' },
    { id: 'CNP0233692.1', name: 'Methoxylated phenolic glycoside', pic50: 7.89, ic50: 12.8, sim: 0.56, conf: 'high', org: 'Alseodaphne corneri' },
    { id: 'CNP0145876.1', name: 'Unnamed in COCONUT', pic50: 7.79, ic50: 16.1, sim: 0.49, conf: 'moderate', org: 'Hibiscus cannabinus' },
    { id: 'CNP0323584.1', name: "Stilbostemin B 3'-β-D-glucopyranoside", pic50: 7.77, ic50: 16.9, sim: 0.57, conf: 'high', org: 'Stemona tuberosa' },
    { id: 'CNP0208481.1', name: 'Iriflophenone 3-C-glucoside', pic50: 7.76, ic50: 17.5, sim: 0.71, conf: 'high', org: 'Aquilaria sinensis' },
    { id: 'CNP0250418.6', name: '8-C-Glucosylnaringenin', pic50: 7.75, ic50: 17.9, sim: 0.48, conf: 'moderate', org: 'Piper umbellatum' },
    { id: 'CNP0126126.1', name: 'Unnamed in COCONUT', pic50: 7.71, ic50: 19.4, sim: 0.54, conf: 'high', org: 'Aconitum nevadense' },
    { id: 'CNP0211501.2', name: 'Carnemycin G', pic50: 7.63, ic50: 23.6, sim: 0.41, conf: 'moderate', org: 'Aspergillus sp.' },
  ],
};

function renderScreening() {
  const sc = S.screening ? normaliseScreening(S.screening) : SCREEN_FALLBACK;
  const sm = sc.summary;
  const conf = sm.confidence;
  const totalConf = conf.high + conf.moderate + conf.low;

  $('#v-screening').innerHTML = `
    <div class="wrap">
      <section class="sec sec--tight">
        <p class="eyebrow">Screening result</p>
        <div class="split" style="align-items:end">
          <h2>What came back from a natural product library</h2>
          <p class="note" style="margin:0">The same model was run across COCONUT, a public collection of
            compounds isolated from living organisms. The useful part of this page is how small the
            trustworthy fraction turned out to be.</p>
        </div>

        <div class="readout-row" style="margin-top:36px;gap:44px">
          <div><div class="ro__k">Compounds scored</div><div class="ro__v ro__v--sm">${int(sm.n_screened)}</div><div class="ro__s">of ${int(sm.n_total)} in the library</div></div>
          <div><div class="ro__k">pIC₅₀ ≥ 7</div><div class="ro__v ro__v--sm" style="color:var(--ink)">${int(sm.n_pic50_ge7)}</div><div class="ro__s">${(sm.n_pic50_ge7 / sm.n_screened * 100).toFixed(2)}% of the library</div></div>
          <div><div class="ro__k">Hits inside the domain</div><div class="ro__v ro__v--sm">${int(sm.n_pic50_ge7_conf)}</div><div class="ro__s">similarity ≥ 0.30</div></div>
          <div><div class="ro__k">Already measured</div><div class="ro__v ro__v--sm">${int(sm.already_known)}</div><div class="ro__s">present in ChEMBL too</div></div>
        </div>

        <div class="cols-2" style="margin-top:44px;align-items:start">
          <div class="card">
            <div class="panel__h"><h3 class="panel__t">How much of this the model can vouch for</h3></div>
            ${C.share({
              parts: [
                { label: 'Inside domain', value: conf.high },
                { label: 'At the edge', value: conf.moderate },
                { label: 'Outside domain', value: conf.low },
              ], width: cw(500),
            })}
            <div class="callout callout--accent" style="margin-top:16px">${icon('alert')}<div>
              <b>${(conf.low / totalConf * 100).toFixed(0)}% of the library sits outside the model's domain.</b>
              Those predictions are extrapolations. Showing this is the point: a screening result that
              hides it is not a result, it is a list.
            </div></div>
          </div>
          <div class="card">
            <div class="panel__h"><h3 class="panel__t">Getting from the library to a shortlist</h3></div>
            ${C.funnel({
              steps: [
                { label: 'Compounds in COCONUT', value: sm.n_total },
                { label: 'With a recorded source organism, MW 150 to 900 Da', value: 246801 },
                { label: 'Valid and unique after standardisation', value: sm.n_screened },
                { label: 'Predicted pIC₅₀ ≥ 7', value: sm.n_pic50_ge7 },
              ], width: cw(480),
            })}
            <p class="fine" style="margin-top:12px">Compounds with no recorded source organism were dropped
              first: a hit nobody can trace back to a plant is not useful to this project.</p>
          </div>
        </div>
      </section>

      <section class="sec">
        <p class="eyebrow">Shortlist</p>
        <div class="split" style="align-items:end;margin-bottom:22px">
          <h2>Top-ranked candidates</h2>
          <p class="note" style="margin:0">Nearly all of them are phenolic or flavonoid glycosides, the same
            family phlorizin belongs to. The model rediscovered the chemistry the field already
            follows, which is reassurance rather than discovery.</p>
        </div>
        <div class="card" id="cand-table"></div>
        <div class="btn-row" style="margin-top:18px">
          <label class="btn btn--ghost btn--sm" style="cursor:pointer">
            Load your own screening CSV
            <input type="file" id="scfile" accept=".csv" hidden>
          </label>
          <button class="btn btn--ghost btn--sm" id="sc-csv">Download this table</button>
        </div>
        <p class="fine" id="scstat" style="margin-top:10px">
          Run <span class="mono">python tools/04_screen_coconut.py</span> to regenerate this from the full
          library; the COCONUT download is too large to ship with the app.</p>
      </section>
      <div id="explorer"></div>
    </div>`;

  new SortableTable('#cand-table', {
    columns: [
      { key: 'id', label: 'COCONUT ID', get: (r) => r.id, cell: (r) => `<span class="mono" style="font-size:11.5px">${esc(r.id)}</span>` },
      { key: 'name', label: 'Name', get: (r) => r.name },
      { key: 'pic50', label: 'pIC₅₀', num: true, get: (r) => r.pic50, cell: (r) => `<strong>${n2(r.pic50)}</strong>` },
      { key: 'ic50', drop: 2, label: 'IC₅₀', num: true, get: (r) => r.ic50, cell: (r) => formatIC50(r.ic50) },
      { key: 'sim', label: 'Similarity', num: true, get: (r) => r.sim, cell: (r) => n2(r.sim) },
      { key: 'conf', label: 'Domain', get: (r) => r.conf,
        cell: (r) => tag(r.conf === 'high' ? 'good' : r.conf === 'moderate' ? 'warn' : 'bad', r.conf) },
      { key: 'org', drop: 3, label: 'Source organism', get: (r) => r.org, cell: (r) => `<em>${esc(r.org)}</em>` },
    ],
    rows: sc.candidates,
    sort: { key: 'pic50', dir: -1 },
    rowAttrs: (r) => (r.smiles ? `class="clickable" data-smiles="${esc(r.smiles)}"` : ''),
  });

  $('#scfile').addEventListener('change', onScreeningFile);
  $('#sc-csv').addEventListener('click', () => download(`biomolex-candidates-${today()}.csv`, toCsv(sc.candidates, [
    { label: 'id', get: (r) => r.id }, { label: 'name', get: (r) => r.name },
    { label: 'predicted_pIC50', get: (r) => r.pic50 }, { label: 'predicted_IC50_nM', get: (r) => r.ic50 },
    { label: 'nearest_similarity', get: (r) => r.sim }, { label: 'domain', get: (r) => r.conf },
    { label: 'source_organism', get: (r) => r.org }, { label: 'smiles', get: (r) => r.smiles ?? '' }])));
}

function normaliseScreening(raw) {
  const s = raw.summary || {};
  // the screening script writes confidence_counts; a hand-made summary may say confidence
  const cc = s.confidence_counts || s.confidence || {};
  return {
    summary: {
      n_total: s.n_total ?? 738793, n_screened: s.n_screened ?? 0,
      n_pic50_ge7: s.n_pic50_ge7 ?? 0, n_pic50_ge7_conf: s.n_pic50_ge7_conf ?? 0,
      already_known: s.already_known ?? 0,
      confidence: {
        high: cc.high ?? 0,
        moderate: cc.moderate ?? 0,
        low: cc.low ?? 0,
      },
    },
    candidates: (raw.candidates || []).map((c) => ({
      id: c.identifier ?? c.id, name: c.name || 'Unnamed in COCONUT',
      pic50: c.pIC50_pred ?? c.pic50, ic50: c.IC50_pred_nM ?? c.ic50,
      sim: c.max_tanimoto_to_train ?? c.sim,
      conf: c.confidence ?? c.conf ?? '',
      org: String(c.organisms ?? c.org ?? '').split('|')[0].trim(),
      smiles: c.smiles_std ?? c.smiles,
    })),
  };
}

async function onScreeningFile(e) {
  const f = e.target.files?.[0];
  if (!f) return;
  const st = $('#scstat');
  st.textContent = `reading ${f.name} (${(f.size / 1e6).toFixed(1)} MB)…`;
  try {
    const rows = parseCsv(await f.text());
    if (!rows.length || !('pIC50_pred' in rows[0])) throw new Error('no pIC50_pred column found');
    S.explorer = rows.map((r) => ({
      id: r.identifier, name: r.name || 'Unnamed in COCONUT', pic50: parseFloat(r.pIC50_pred),
      ic50: parseFloat(r.IC50_pred_nM), sim: parseFloat(r.max_tanimoto_to_train),
      conf: r.confidence ?? '',
      org: (r.organisms || '').split('|')[0].trim(), klass: r.np_classifier_class || '', smiles: r.smiles_std || '',
    })).filter((r) => Number.isFinite(r.pic50));
    st.innerHTML = `<b>${int(S.explorer.length)} rows loaded.</b> Filter them below.`;
    renderExplorer();
  } catch (err) {
    st.innerHTML = `<b style="color:var(--accent)">could not read that file: ${esc(err.message)}</b>`;
  }
}

function renderExplorer() {
  $('#explorer').innerHTML = `
    <section class="sec">
      <p class="eyebrow">Full result</p>
      <div class="card">
        <div style="padding:22px 26px;display:flex;gap:18px;flex-wrap:wrap;align-items:end">
          <div class="field" style="flex:1;min-width:130px"><label class="lbl" for="f1">Minimum pIC₅₀</label><input type="text" id="f1" value="7"></div>
          <div class="field" style="flex:1;min-width:140px"><label class="lbl" for="f2">Domain</label>
            <select id="f2"><option value="">any</option><option value="high">inside</option>
            <option value="moderate">edge</option><option value="low">outside</option></select></div>
          <div class="field" style="flex:2;min-width:180px"><label class="lbl" for="f3">Organism or name contains</label>
            <input type="text" id="f3" placeholder="Aspalathus, glucoside"></div>
          <button class="btn btn--sm" id="fap">Apply</button>
          <button class="btn btn--ghost btn--sm" id="fcsv">Download filtered</button>
        </div>
        <div id="fout"></div>
      </div>
    </section>`;
  $('#fap').addEventListener('click', applyFilter);
  $('#fcsv').addEventListener('click', () => download(`biomolex-filtered-${today()}.csv`, toCsv(filterRows(), [
    { label: 'identifier', get: (r) => r.id }, { label: 'name', get: (r) => r.name },
    { label: 'pIC50_pred', get: (r) => r.pic50 }, { label: 'IC50_pred_nM', get: (r) => r.ic50 },
    { label: 'nearest_similarity', get: (r) => r.sim }, { label: 'domain', get: (r) => r.conf },
    { label: 'organism', get: (r) => r.org }, { label: 'smiles', get: (r) => r.smiles }])));
  applyFilter();
}

function filterRows() {
  const min = parseFloat($('#f1').value) || 0;
  const c = $('#f2').value;
  const q = $('#f3').value.trim().toLowerCase();
  return S.explorer.filter((r) => r.pic50 >= min && (!c || r.conf === c)
    && (!q || r.org.toLowerCase().includes(q) || r.name.toLowerCase().includes(q) || r.klass.toLowerCase().includes(q)));
}

function applyFilter() {
  const f = filterRows();
  $('#fout').innerHTML = `
    <div style="padding:0 26px 14px"><span class="tag tag--accent">${int(f.length)} match the filter</span>
      ${f.length > 300 ? '<span class="tag">showing the top 300</span>' : ''}</div>
    ${f.length ? `<div style="padding:0 26px 14px">${C.histogram({
      values: f.slice(0, 20000).map((r) => r.pic50), bins: 26, width: cw(820), height: 170,
      xLabel: 'predicted pIC₅₀ of filtered compounds',
    })}</div><div id="ftable"></div>` : '<p class="tbl-empty">Nothing matches that filter.</p>'}`;
  if (!f.length) return;
  new SortableTable('#ftable', {
    columns: [
      { key: 'id', label: 'ID', get: (r) => r.id, cell: (r) => `<span class="mono" style="font-size:11.5px">${esc(r.id)}</span>` },
      { key: 'name', label: 'Name', get: (r) => r.name, cell: (r) => esc(r.name.length > 44 ? `${r.name.slice(0, 44)}…` : r.name) },
      { key: 'pic50', label: 'pIC₅₀', num: true, get: (r) => r.pic50, cell: (r) => `<strong>${n2(r.pic50)}</strong>` },
      { key: 'ic50', drop: 2, label: 'IC₅₀', num: true, get: (r) => r.ic50, cell: (r) => formatIC50(r.ic50) },
      { key: 'sim', label: 'Similarity', num: true, get: (r) => r.sim, cell: (r) => n2(r.sim) },
      { key: 'conf', label: 'Domain', get: (r) => r.conf,
        cell: (r) => tag(r.conf === 'high' ? 'good' : r.conf === 'moderate' ? 'warn' : 'bad', r.conf || '—') },
      { key: 'org', label: 'Organism', get: (r) => r.org, cell: (r) => `<em>${esc(r.org)}</em>` },
    ],
    rows: f.slice(0, 300),
    sort: { key: 'pic50', dir: -1 },
    rowAttrs: (r) => (r.smiles ? `class="clickable" data-smiles="${esc(r.smiles)}"` : ''),
  });
}

/* ═════════════════════════════════════════════════════════════ MODEL ═ */

function renderModel() {
  const m = S.metrics;
  const ad = m?.applicability_domain || [];
  const d = m?.dataset || {};
  const cv = m?.cv_folds || [];

  $('#v-model').innerHTML = `
    <div class="wrap">
      <section class="sec sec--tight">
        <p class="eyebrow">Model</p>
        <div class="split" style="align-items:end">
          <h2>Multi-fingerprint support-vector regression</h2>
          <p class="note" style="margin:0">Every figure on this page comes from compounds the model never saw
            during training, separated by chemical scaffold rather than at random.</p>
        </div>
        <div class="readout-row" style="margin-top:36px;gap:44px">
          <div><div class="ro__k">R²</div><div class="ro__v ro__v--sm">${n2(m?.test_web?.R2 ?? 0.731)}</div><div class="ro__s">held-out test set</div></div>
          <div><div class="ro__k">MAE</div><div class="ro__v ro__v--sm">${n2(m?.test_web?.MAE ?? 0.449)}</div><div class="ro__s">log units</div></div>
          <div><div class="ro__k">RMSE</div><div class="ro__v ro__v--sm">${n2(m?.test_web?.RMSE ?? 0.606)}</div><div class="ro__s">95% CI ${n2(m?.rmse_ci95?.[0] ?? 0.54)}–${n2(m?.rmse_ci95?.[1] ?? 0.68)}</div></div>
          <div><div class="ro__k">Support vectors</div><div class="ro__v ro__v--sm">${int(m?.support_vectors ?? 1014)}</div><div class="ro__s">of ${int(d.n_compounds ?? 1284)} compounds</div></div>
        </div>
        <div class="callout callout--accent" style="margin-top:28px">${icon('info')}<div>
          <b>Reading RMSE ${n2(m?.test_web?.RMSE ?? 0.606)}.</b> pIC₅₀ is a base-10 logarithm, so an error of
          0.6 log units is roughly a fourfold spread in IC₅₀ (10<sup>0.61</sup> ≈ 4). That is why the interface
          always reports an interval. It is accurate enough to rank compounds and to triage a library; it is
          not accurate enough to call a single number.
        </div></div>
      </section>

      <section class="sec">
        <p class="eyebrow">How the model was built</p>
        <div class="split" style="align-items:end;margin-bottom:34px">
          <h2 style="max-width:18ch">Six decisions, and what each one cost</h2>
          <p class="note" style="margin:0">A model is mostly the sum of the choices made before any fitting
            happens. These are the six that mattered here, each with the number it moved. Read the right-hand
            column on its own and it is the whole method in six figures.</p>
        </div>

        <div class="stack" style="gap:0">
          ${[
            ['01', 'Start from measurements, not literature claims',
             `${int(d.n_raw_rows ?? 2323)} activity rows were pulled from ChEMBL for SGLT2. Rows with a
              qualifier instead of a value (<span class="mono">&gt;</span> or <span class="mono">&lt;</span>),
              wrong units, a validity comment, or a duplicate flag were removed, 612 rows in total. Repeat
              measurements of the same compound were collapsed to their median, since the same molecule
              measured in two labs is one data point, not two.`,
             `${int(d.n_raw_rows ?? 2323)} rows → ${int(d.n_compounds ?? 1284)} compounds`],
            ['02', 'Split by scaffold, not at random',
             `A random split lets two analogues from the same paper land on opposite sides, and the model
              scores well by recognising a scaffold it has already memorised. Compounds were grouped by
              Bemis-Murcko scaffold and whole groups assigned to one side, with zero scaffold overlap
              verified. This makes the reported numbers lower and honest.`,
             `${int(d.n_scaffolds ?? 392)} scaffolds, 0 shared`],
            ['03', 'Describe structure four ways at once',
             `Morgan fingerprints capture local environments, atom pairs capture through-bond distance,
              topological torsions capture four-atom paths, and MACCS keys capture named functional groups.
              Concatenated, they give ${int(chem.N_FEATURES)} binary features. The ablation was decisive:
              richer representation beat every change of algorithm.`,
             `${int(chem.N_FEATURES)} descriptors`],
            ['04', 'Use structural overlap as the kernel',
             `Rather than feeding fingerprints to a generic kernel, the support-vector model compares two
              compounds by the MinMax kernel, which on binary vectors is the Tanimoto coefficient, the
              similarity measure chemists already use. The model therefore reasons in the same terms a
              medicinal chemist would.`,
             'C = 3, ε = 0.1'],
            ['05', 'Choose the model on cross-validation, never on the test set',
             `Eighteen feature-by-algorithm combinations were compared under five-fold scaffold
              cross-validation on the training data alone. ${cv.length ? `Fold RMSE ranged ${n2(Math.min(...cv.map((f) => f.RMSE)))}–${n2(Math.max(...cv.map((f) => f.RMSE)))}.` : ''}
              The test set was opened once, at the end, to report, never to choose.`,
             `CV RMSE ${n2(m?.cv_mean?.RMSE ?? 0.68)} ± ${n2(m?.cv_sd?.RMSE ?? 0.04)}`],
            ['06', 'Ship the domain with the model',
             `A regression that answers every question equally confidently is misleading. Error was measured
              against similarity to the nearest training compound, and those bands are carried in the model
              file, so every prediction in this interface arrives with the error actually observed for
              compounds like it.`,
             `MAE ${n2(ad.at(-1)?.MAE ?? 0.37)} inside vs ${n2(ad[1]?.MAE ?? 0.84)} at the edge`],
          ].map(([n, title, body, stat]) => `
            <div class="step">
              <div class="step__n">${n}</div>
              <div>
                <h3 class="step__t">${title}</h3>
                <p class="step__d">${body}</p>
              </div>
              <div class="step__s">${stat}</div>
            </div>`).join('')}
        </div>
      </section>

      <section class="sec">
        <p class="eyebrow">Evidence</p>
        <div class="cols-2" style="align-items:start">
          <div class="card">
            <div class="panel__h"><h3 class="panel__t">Predicted against measured</h3>
              <span class="fine">${int(S.testPreds?.n ?? 256)} held-out compounds</span></div>
            ${S.testPreds ? C.scatter({
              x: S.testPreds.experimental, y: S.testPreds.predicted, sim: S.testPreds.max_tanimoto,
              labels: (S.testPreds.labels || []).map((l) => S.names[l]?.name || l),
              width: cw(480), height: 420,
              xLabel: 'measured pIC₅₀', yLabel: 'predicted pIC₅₀',
            }) : '<p class="fine">Run the training script to generate this figure.</p>'}
            <p class="fine" style="margin-top:10px">Solid dots sit inside the applicability domain; open rings fall outside it.
              The band marks one log unit either side of a perfect call.</p>
          </div>
          <div class="card">
            <div class="panel__h"><h3 class="panel__t">Error depends on similarity</h3>
              <span class="fine">this is what the confidence labels mean</span></div>
            ${C.bars({
              rows: ad.map((b) => ({
                label: `Tanimoto ${b.range}  (n=${b.n})`, value: b.MAE, strong: b.MAE < 0.45,
              })), width: cw(480), unit: 'MAE',
            })}
            <div class="callout" style="margin-top:14px">${icon('info')}<div>
              Compounds close to the training set are predicted roughly twice as accurately as compounds at
              the edge of it. Cut-offs of 0.30 and 0.50 were chosen for this study; the evidence for them is
              the table below.</div></div>
            <div id="ad-table" style="margin-top:16px"></div>
            <details style="margin-top:14px">
              <summary class="lbl" style="cursor:pointer">References for the domain concept</summary>
              <ul class="fine" style="padding-left:18px;margin-top:10px">
                ${THRESHOLDS.references.map((r) => `<li style="margin-bottom:7px">${esc(r.text)} <a href="${esc(r.url)}" target="_blank" rel="noopener">link</a></li>`).join('')}
              </ul>
            </details>
          </div>
        </div>
      </section>

      <section class="sec">
        <p class="eyebrow">Limits</p>
        <div class="split">
          <div>
            <h2 style="margin-bottom:18px">What BioMoleX does not claim</h2>
            <div id="claims-table"></div>
          </div>
          <div>
            <h3 style="font-size:16px;margin-bottom:14px">Known limitations</h3>
            <ol class="note" style="padding-left:18px">
              <li style="margin-bottom:9px">The model reads 2D structure only. It has no protein structure, no binding pose, and no conformational energy.</li>
              <li style="margin-bottom:9px">Training data is dominated by C-aryl glucosides, so unrelated scaffolds fall outside the domain by construction.</li>
              <li style="margin-bottom:9px">RMSE ${n2(m?.test_web?.RMSE ?? 0.606)} log units is roughly a fourfold spread in IC₅₀.</li>
              <li style="margin-bottom:9px">ADMET and structural alerts are published rules and substructure patterns, not trained models.</li>
              <li style="margin-bottom:9px">3D conformers are precomputed for the showcase compounds; other structures display in 2D, which is what the calculation uses anyway.</li>
              <li>No computational prediction replaces an assay.</li>
            </ol>
          </div>
        </div>
      </section>
    </div>`;

  new SortableTable('#ad-table', {
    columns: [
      { key: 'range', label: 'Similarity', get: (r) => r.range },
      { key: 'n', label: 'n', num: true, get: (r) => r.n },
      { key: 'MAE', label: 'MAE', num: true, get: (r) => r.MAE, cell: (r) => n2(r.MAE, 3) },
      { key: 'RMSE', label: 'RMSE', num: true, get: (r) => r.RMSE, cell: (r) => n2(r.RMSE, 3) },
    ],
    rows: ad,
    sort: { key: 'range', dir: 1 },
  });

  new SortableTable('#claims-table', {
    columns: [
      { key: 'service', label: 'Service', get: (r) => r.service, cell: (r) => `<strong>${esc(r.service)}</strong>` },
      { key: 'for', label: 'Would provide', get: (r) => r.for },
      { key: 'auto', label: 'Automatable', get: (r) => r.auto,
        cell: (r) => tag(r.auto === 'yes' ? 'good' : 'warn',
          r.auto === 'yes' ? 'in use' : r.auto === 'gone' ? 'site unreachable' : 'no public API') },
      { key: 'instead', label: 'What BioMoleX does', get: (r) => r.instead },
    ],
    rows: [
      { service: 'SwissADME', for: 'ADME profile, BOILED-Egg', auto: 'no', instead: 'computes the published rules itself and links out with the SMILES prefilled' },
      { service: 'ProTox 3.0', for: 'LD50, toxicity class', auto: 'no', instead: `matches ${ALERTS.length} substructure patterns; never invents an LD50` },
      { service: 'ADMETlab 3.0', for: 'learned ADMET endpoints', auto: 'no', instead: 'links out; browser calls are blocked by CORS' },
      { service: 'IBFI', for: 'Indonesian plant index', auto: 'gone', instead: 'the referenced page returns 404; plant lookups go to KNApSAcK and COCONUT instead' },
      { service: 'ChEMBL', for: 'training measurements', auto: 'yes', instead: `${int(d.n_raw_rows ?? 2323)} rows processed into the model running on this page` },
    ],
    sort: { key: 'service', dir: 1 },
  });
}

boot();
