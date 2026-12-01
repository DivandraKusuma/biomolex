/**
 * app.js — perakit antarmuka BioMoleX
 *
 * Seluruh aplikasi berjalan di peramban, tanpa server:
 *   RDKit WebAssembly  -> membaca SMILES, menghitung deskriptor dan fingerprint
 *   data/model.json    -> model Multi-FP + MinMax-SVR hasil latih (dijalankan ulang di JS)
 *   data/*.json        -> konformer 3D, indeks tumbuhan, angka validasi
 */

import * as chem from './chem.js';
import { Sglt2Model, formatIC50 } from './model.js';
import { initBackend, predictViaApi, predictBatchViaApi } from './api.js';
import { computeAdmet, verificationLinks } from './admet.js';
import { computeTox, highlightFor, ALERTS } from './tox.js';
import { PlantIndex, STATUS_TEXT } from './plants.js';
import { createViewer } from './viewer3d.js';
import { icon } from './icons.js';
import * as C from './charts.js';
import * as T from './interpret.js';

/* ================================================================= keadaan */

const S = {
  model: null, plants: null, mol3d: null, metrics: null, screening: null, testPreds: null,
  backend: { available: false, baseUrl: '', health: null },
  current: null, viewer: null, cardViewers: [],
  batch: [], batchSort: { key: 'pic50', dir: -1 },
  explorer: null, mode: 'single',
};

const TABS = [
  { id: 'beranda', label: 'Beranda', ic: 'grid' },
  { id: 'analisis', label: 'Analisis', ic: 'scan' },
  { id: 'jelajah', label: 'Jelajah', ic: 'leaf' },
  { id: 'model', label: 'Tentang model', ic: 'chart' },
];

/* --------------------------------------------------------------- utilitas */

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const nf = (v, d = 2) => (Number.isFinite(v) ? v.toFixed(d).replace('.', ',') : '-');
const int = (v) => (Number.isFinite(v) ? v.toLocaleString('id-ID') : '-');
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const pill = (tone, text, ic) => `<span class="pill pill--${tone}">${ic ? icon(ic) : ''}${esc(text)}</span>`;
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

/* ==================================================================== boot */

async function boot() {
  const msg = $('#boot-msg');
  try {
    msg.textContent = 'Menyiapkan mesin kimia RDKit…';
    await chem.initChem();
    msg.textContent = 'Memuat model prediksi & menyambung ke Project-SGLT2…';
    const [model, mol3d, plants, ibfiData, metrics, testPreds, screening, backend] = await Promise.all([
      Sglt2Model.load('data/model.json'),
      fetch('data/molecules3d.json').then((r) => r.json()),
      PlantIndex.load('data/plants_id.json').catch(() => null),
      fetch('data/ibfi_index.json').then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetch('data/metrics.json').then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetch('data/test_predictions.json').then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetch('data/screening_top.json').then((r) => (r.ok ? r.json() : null)).catch(() => null),
      initBackend(),
    ]);
    S.model = model; S.mol3d = mol3d; S.plants = plants;
    if (S.plants && ibfiData) S.plants.attachIbfi(ibfiData);
    S.metrics = metrics; S.testPreds = testPreds; S.screening = screening;
    S.backend = backend;

    C.attachTooltips(document.body);
    initTheme(); renderTabs(); wire();
    renderBeranda(); renderAnalisis(); renderJelajah(); renderModel();

    if (S.backend.available) {
      const nComp = S.backend.health?.comparison_models?.length || 0;
      const nIbfi = S.backend.health?.ibfi_compounds || S.plants?.ibfiSize || 0;
      $('#foot-meta').innerHTML = `Mesin aktif: <b>Project-SGLT2 Python API</b> (Multi-FP count + chirality · ${1 + nComp} model) · `
        + `${int(nIbfi)} indeks IBFI · RDKit ${esc(chem.rdkitVersion())}`;
    } else {
      $('#foot-meta').innerHTML = `Model aktif: <b>${esc(S.model.label)}</b> · RDKit ${esc(chem.rdkitVersion())} di peramban · `
        + `${int(chem.N_FEATURES)} ciri molekul · ${S.plants?.ibfiSize ? `${int(S.plants.ibfiSize)} indeks IBFI · ` : ''}diperbarui ${esc(S.model.spec.generated || today())}`;
    }
    $('#boot').remove();
    route();
  } catch (e) {
    msg.innerHTML = `<span style="color:var(--critical)">Gagal memuat: ${esc(e.message)}</span>`;
    console.error(e);
  }
}

/* ------------------------------------------------------------ tema & tab */

function initTheme() {
  let t = 'light';
  try { t = localStorage.getItem('biomolex-theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'); } catch (_) { /* noop */ }
  document.documentElement.dataset.theme = t;
  $('#theme').innerHTML = icon(t === 'dark' ? 'sun' : 'moon');
}

function renderTabs() {
  $('#tabs').innerHTML = TABS.map((t) =>
    `<button class="tab" role="tab" data-view="${t.id}" aria-selected="${t.id === 'beranda'}">${icon(t.ic)}<span>${t.label}</span></button>`).join('');
}

function go(view, opts = {}) {
  const v = TABS.some((t) => t.id === view) ? view : 'beranda';
  $$('.view').forEach((el) => el.classList.toggle('on', el.id === `v-${v}`));
  $$('.tab').forEach((el) => el.setAttribute('aria-selected', String(el.dataset.view === v)));
  if (location.hash.slice(1) !== v) history.replaceState(null, '', `#${v}`);
  if (!opts.keepScroll) window.scrollTo({ top: 0, behavior: 'smooth' });
}

function route() {
  const p = new URLSearchParams(location.search);
  const theme = p.get('theme');
  if (theme === 'light' || theme === 'dark') {
    document.documentElement.dataset.theme = theme;
    $('#theme').innerHTML = icon(theme === 'dark' ? 'sun' : 'moon');
  }
  const view = p.get('view') || location.hash.slice(1) || 'beranda';
  go(view);
  if (p.get('demo') === 'batch') { setMode('batch'); loadBatchTemplate(); }
  const smi = p.get('smiles');
  if (smi) { $('#smiles').value = smi; go('analisis'); runSingle(); }
}

function wire() {
  $('#tabs').addEventListener('click', (e) => {
    const b = e.target.closest('.tab');
    if (b) go(b.dataset.view);
  });
  $('#theme').addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    $('#theme').innerHTML = icon(next === 'dark' ? 'sun' : 'moon');
    try { localStorage.setItem('biomolex-theme', next); } catch (_) { /* noop */ }
    if (S.current) renderResult();
    S.cardViewers.forEach((v) => v.redraw());
  });
  addEventListener('hashchange', () => go(location.hash.slice(1) || 'beranda'));
  document.addEventListener('click', (e) => {
    const t = e.target.closest('[data-go]');
    if (t) { go(t.dataset.go); if (t.dataset.mode) setMode(t.dataset.mode); }
    const a = e.target.closest('[data-analyse]');
    if (a) { $('#smiles').value = a.dataset.analyse; setMode('single'); go('analisis'); runSingle(); }
  });
}

/* =============================================================== BERANDA */

function renderBeranda() {
  const m = S.metrics;
  const featured = ['phlorizin', 'dapagliflozin', 'mangiferin', 'vitexin', 'kuersetin', 'glukosa']
    .map((k) => S.mol3d.molecules[k]).filter(Boolean);

  $('#v-beranda').innerHTML = `
    <div class="hero" style="margin-top:20px">
      <div style="position:relative;z-index:1">
        <span class="hero__eyebrow">${icon('sparkle')} Media belajar &amp; penyaringan senyawa</span>
        <h1>Tebak kekuatan obat<br>hanya dari bentuk molekulnya</h1>
        <p>Tempel satu kode struktur (SMILES), dan BioMoleX memperkirakan seberapa kuat senyawa itu
           menghambat protein <b>SGLT2</b> — protein penyerap gula di ginjal yang jadi sasaran obat diabetes.</p>
        <div class="btn-row">
          <button class="btn btn--light" data-go="analisis">${icon('scan')} Mulai analisis</button>
          <button class="btn btn--light" style="background:rgba(255,255,255,.18);color:#fff" data-go="model">${icon('chart')} Lihat akurasi model</button>
        </div>
        <div class="hero__stats">
          <div class="hero__stat"><b>${int(m?.dataset?.n_compounds ?? S.model.nReference)}</b><span>senyawa dipelajari</span></div>
          <div class="hero__stat"><b>${nf(m?.test_web?.R2 ?? 0.73)}</b><span>R² pada data uji</span></div>
          <div class="hero__stat"><b>${int(chem.N_FEATURES)}</b><span>ciri tiap molekul</span></div>
          <div class="hero__stat"><b>${S.backend.available ? '5 model' : '0'}</b><span>${S.backend.available ? 'aktif via Project-SGLT2' : 'server dibutuhkan'}</span></div>
        </div>
      </div>
      <div class="hero__art"><img src="assets/img/hero-molecule.svg" alt="Ilustrasi jaringan molekul dan untai DNA" width="520" height="420"></div>
    </div>

    <div class="section-head">
      <h2>Apa yang sebenarnya kita cari?</h2>
      <p>SGLT2 adalah "pintu" di ginjal yang menarik gula kembali ke darah. Kalau pintu itu ditutup,
         kelebihan gula ikut keluar bersama urine. Itulah cara kerja obat diabetes modern — dan semuanya
         berawal dari satu senyawa alami bernama <b>phlorizin</b> dari kulit akar apel.</p>
    </div>
    <div class="diagram"><img src="assets/img/mechanism-sglt2.svg" alt="Diagram cara kerja penghambat SGLT2 di ginjal" width="880" height="460" loading="lazy"></div>

    <div class="section-head"><h2>Tiga hal yang bisa kamu lakukan</h2></div>
    <div class="stack">
      <button class="action" data-go="analisis" data-mode="single">
        <span class="action__ic">${icon('scan')}</span>
        <span class="action__body">
          <span class="action__title">Periksa satu senyawa</span>
          <span class="action__desc">Tempel SMILES, lihat prediksi IC₅₀, struktur 3D yang bisa diputar, profil keamanan, dan tumbuhan asalnya.</span>
        </span>
        <span class="action__go">${icon('right')}</span>
      </button>
      <button class="action" data-go="analisis" data-mode="batch">
        <span class="action__ic">${icon('layers')}</span>
        <span class="action__body">
          <span class="action__title">Periksa banyak senyawa sekaligus</span>
          <span class="action__desc">Unggah satu berkas CSV, dapatkan tabel hasil lengkap yang bisa langsung diunduh.</span>
        </span>
        <span class="action__go">${icon('right')}</span>
      </button>
      <button class="action" data-go="jelajah">
        <span class="action__ic">${icon('leaf')}</span>
        <span class="action__body">
          <span class="action__title">Jelajahi senyawa bahan alam</span>
          <span class="action__desc">Lihat kandidat terbaik hasil penyaringan database senyawa alam, lengkap dengan organisme sumbernya.</span>
        </span>
        <span class="action__go">${icon('right')}</span>
      </button>
    </div>

    <div class="section-head">
      <h2>Coba langsung dengan senyawa terkenal</h2>
      <p>Klik salah satu molekul untuk melihat hasil analisis lengkapnya. Molekul di bawah ini ditampilkan
         dalam bentuk 3D sungguhan hasil perhitungan RDKit, bukan gambar biasa — seret untuk memutarnya.</p>
    </div>
    <div class="grid-3" id="featured">
      ${featured.map((f) => `
        <button class="mol-card" data-analyse="${esc(f.smiles)}">
          <span class="mol-card__art"><canvas data-mol="${esc(f.key)}"></canvas></span>
          <span class="mol-card__t">${esc(f.name)}</span>
          <span class="mol-card__d">${esc(f.note)}</span>
        </button>`).join('')}
    </div>

    <div class="section-head"><h2>Bagaimana BioMoleX bekerja</h2></div>
    <div class="grid-3">
      ${[['scan', '1. Baca struktur', 'SMILES diubah menjadi 6.311 ciri angka yang menggambarkan potongan-potongan struktur molekul.'],
        ['target', '2. Bandingkan', 'Model membandingkan ciri itu dengan 1.284 senyawa yang sudah diuji di laboratorium dan tercatat di ChEMBL.'],
        ['shield', '3. Beri hasil + kejujuran', 'Keluar prediksi IC₅₀ beserta label seberapa pantas hasil itu dipercaya, profil ADMET, dan asal tumbuhannya.']]
        .map(([ic, t, d]) => `
        <div class="card">
          <div class="card__head"><span class="card__ic">${icon(ic)}</span><div><div class="card__title">${t}</div></div></div>
          <p class="muted" style="margin:0">${d}</p>
        </div>`).join('')}
    </div>`;

  // hidupkan penampil 3D pada kartu senyawa pilihan
  S.cardViewers.forEach((v) => v.destroy());
  S.cardViewers = $$('#featured canvas[data-mol]').map((cv, i) => {
    const v = createViewer(cv, { spin: true, speed: 0.0032 + i * 0.0004, wheel: false, zoom: 1.06 });
    v.setMolecule(S.mol3d.molecules[cv.dataset.mol]);
    return v;
  });
}

/* ============================================================== ANALISIS */

const EXAMPLES = [
  ['Phlorizin', 'OC[C@H]1O[C@@H](Oc2cc(O)cc(O)c2C(=O)CCc2ccc(O)cc2)[C@H](O)[C@@H](O)[C@@H]1O'],
  ['Dapagliflozin', 'CCOc1ccc(Cc2cc([C@@H]3O[C@H](CO)[C@@H](O)[C@H](O)[C@H]3O)ccc2Cl)cc1'],
  ['Mangiferin', 'OC[C@H]1O[C@H](c2c(O)cc(O)c3c2oc2cc(O)c(O)cc2c3=O)[C@H](O)[C@@H](O)[C@@H]1O'],
  ['Vitexin', 'OC[C@H]1O[C@H](c2c(O)cc(O)c3c2oc(-c2ccc(O)cc2)cc3=O)[C@H](O)[C@@H](O)[C@@H]1O'],
  ['Kuersetin', 'O=c1c(O)c(-c2ccc(O)c(O)c2)oc2cc(O)cc(O)c12'],
  ['Kurkumin', 'COc1cc(/C=C/C(=O)CC(=O)/C=C/c2ccc(O)c(OC)c2)ccc1O'],
  ['Kafeina', 'Cn1cnc2c1c(=O)n(C)c(=O)n2C'],
  ['SMILES keliru', 'C1CCCC'],
];

const BATCH_SAMPLE = [...EXAMPLES.slice(0, 7),
  ['Naringenin', 'O=C1CC(c2ccc(O)cc2)Oc2cc(O)cc(O)c21'],
  ['Apigenin', 'O=c1cc(-c2ccc(O)cc2)oc2cc(O)cc(O)c12'],
  ['Berberin', 'COc1ccc2cc3[n+](cc2c1OC)CCc1cc2c(cc13)OCO2'],
  ['Asam klorogenat', 'O=C(/C=C/c1ccc(O)c(O)c1)O[C@@H]1C[C@](O)(C(=O)O)C[C@@H](O)[C@H]1O'],
  ['Empagliflozin', 'OC[C@H]1O[C@@H](c2ccc(Cl)c(Cc3ccc(O[C@H]4CCOC4)cc3)c2)[C@H](O)[C@@H](O)[C@@H]1O']];

function renderAnalisis() {
  $('#v-analisis').innerHTML = `
    <div class="section-head" style="margin-top:22px">
      <h2>Analisis senyawa</h2>
      <p>${S.backend.available
        ? 'Terhubung ke backend Python <b>Project-SGLT2</b> (Multi-FP count + chirality · 5 model + konformer 3D + IBFI), dengan pemeriksaan struktur lokal RDKit WASM.'
        : 'Semua perhitungan berjalan di peramban kamu. Tidak ada data yang dikirim ke mana pun.'}</p>
    </div>

    <div class="grid-side">
      <div class="card card--brand" style="position:sticky;top:78px">
        <div class="seg" style="margin-bottom:16px">
          <button data-mode="single" aria-pressed="true">Satu senyawa</button>
          <button data-mode="batch" aria-pressed="false">Banyak senyawa</button>
        </div>

        <div id="pane-single">
          <div class="field">
            <label class="label" for="smiles">Kode struktur (SMILES)</label>
            <textarea id="smiles" spellcheck="false" placeholder="Contoh: O=c1c(O)c(-c2ccc(O)c(O)c2)oc2cc(O)cc(O)c12"></textarea>
          </div>
          <div class="btn-row" style="margin-top:14px">
            <button class="btn" id="run">${icon('play')} Jalankan</button>
            <button class="btn btn--ghost btn--sm" id="clear">Bersihkan</button>
          </div>
          <div style="margin-top:18px">
            <div class="label" style="margin-bottom:8px">Contoh senyawa</div>
            <div class="chips" id="chips">
              ${EXAMPLES.map(([n, s], i) => `<button class="chip" data-ex="${i}"><span class="chip__dot"></span>${esc(n)}</button>`).join('')}
            </div>
          </div>
          <div class="note note--info" style="margin-top:18px">
            <span class="note__ic">${icon('info')}</span>
            <div><b>Apa itu SMILES?</b> Cara menulis struktur molekul sebagai satu baris teks.
            Misalnya <span class="mono">CCO</span> berarti etanol. Kamu bisa menyalinnya dari PubChem atau ChEMBL.</div>
          </div>
        </div>

        <div id="pane-batch" hidden>
          <div class="field">
            <label class="label" for="file">Berkas CSV</label>
            <input type="file" id="file" accept=".csv,.txt,.smi">
          </div>
          <div class="field" style="margin-top:14px">
            <label class="label" for="btext">Atau tempel satu SMILES per baris</label>
            <textarea id="btext" spellcheck="false" placeholder="CCO&#10;c1ccccc1O"></textarea>
          </div>
          <div class="btn-row" style="margin-top:14px">
            <button class="btn" id="runb">${icon('play')} Jalankan</button>
            <button class="btn btn--ghost btn--sm" id="sample">Muat 12 contoh</button>
          </div>
          <div style="margin-top:16px" id="bprog" hidden>
            <div class="progress"><i id="bbar"></i></div>
            <div class="muted" id="bstat" style="margin-top:7px"></div>
          </div>
          <div class="note" style="margin-top:16px">
            <span class="note__ic">${icon('info')}</span>
            <div>Kolom yang dikenali: <span class="mono">smiles</span> (wajib), <span class="mono">id</span> dan
            <span class="mono">name</span> (opsional). Batas aman peramban sekitar 2.000 senyawa.</div>
          </div>
        </div>
      </div>

      <div id="out">${emptyState()}</div>
    </div>`;

  $('#chips').addEventListener('click', (e) => {
    const b = e.target.closest('[data-ex]');
    if (!b) return;
    $('#smiles').value = EXAMPLES[+b.dataset.ex][1];
    runSingle();
  });
  $('#run').addEventListener('click', runSingle);
  $('#clear').addEventListener('click', () => { $('#smiles').value = ''; releaseCurrent(); $('#out').innerHTML = emptyState(); });
  $('#smiles').addEventListener('keydown', (e) => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') runSingle(); });
  $('#runb').addEventListener('click', runBatch);
  $('#sample').addEventListener('click', loadBatchTemplate);
  $$('.seg [data-mode]').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));
}

function setMode(mode) {
  S.mode = mode;
  const seg = $('.seg');
  if (!seg) return;
  $$('.seg [data-mode]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
  $('#pane-single').hidden = mode !== 'single';
  $('#pane-batch').hidden = mode !== 'batch';
  if (!S.current && mode === 'single') $('#out').innerHTML = emptyState();
  if (mode === 'batch' && !S.batch.length) $('#out').innerHTML = emptyState('batch');
}

function emptyState(kind = 'single') {
  return `<div class="card" style="text-align:center;padding:46px 26px">
    <img src="assets/img/empty-analysis.svg" alt="" width="300" height="220" style="max-width:260px;margin:0 auto 12px">
    <div class="card__title" style="font-size:18px">${kind === 'batch' ? 'Belum ada berkas yang diproses' : 'Belum ada senyawa yang diperiksa'}</div>
    <p class="muted" style="max-width:46ch;margin:8px auto 0">
      ${kind === 'batch'
        ? 'Unggah CSV atau tempel daftar SMILES di sebelah kiri, lalu tekan Jalankan.'
        : 'Pilih salah satu contoh senyawa di sebelah kiri — hasilnya muncul lengkap di sini dalam sekejap.'}
    </p></div>`;
}

function releaseCurrent() {
  if (S.viewer) { S.viewer.destroy(); S.viewer = null; }
  if (S.current?.parsed) chem.release(S.current.parsed);
  S.current = null;
}

async function runSingle() {
  const smiles = $('#smiles').value.trim();
  if (!smiles) return;
  releaseCurrent();

  const parsed = chem.readSmiles(smiles);
  if (!parsed.ok) {
    $('#out').innerHTML = `<div class="card">
      <div class="note note--bad"><span class="note__ic">${icon('x')}</span><div>
        <b>SMILES belum bisa dibaca: ${esc(parsed.error)}</b>
        <div style="margin-top:6px">Masukan: <span class="mono">${esc(parsed.input)}</span></div>
        <div style="margin-top:8px">Periksa tanda kurung dan nomor cincin yang berpasangan. Kesalahan penulisan
        sengaja ditampilkan terpisah dan tidak pernah dilaporkan sebagai "senyawa tidak aktif".</div>
      </div></div></div>`;
    return;
  }

  const admet = computeAdmet(parsed);
  const tox = computeTox(parsed);
  let plant = S.plants ? S.plants.lookup(parsed.inchikey) : null;
  const key3d = S.mol3d.by_inchikey[parsed.inchikey];
  let mol3d = key3d ? S.mol3d.molecules[key3d] : null;
  let pred = null;
  let comparisons = null;
  let consensus = null;
  let engine = 'browser-wasm';
  let usedFallback = false;

  if (S.backend.available) {
    $('#out').innerHTML = `<div class="card" style="padding:32px;text-align:center">
      <div class="card__title">Menghitung prediksi Project-SGLT2…</div>
      <p class="muted" style="margin:6px 0 0">Menjalankan Multi-FP MinMax-SVR, 4 model pembanding${mol3d ? '' : ', konformer 3D'}, dan pencarian IBFI.</p>
    </div>`;
    try {
      const apiRes = await predictViaApi(smiles, { include_3d: !mol3d, include_ibfi: true });
      pred = apiRes.prediction;
      comparisons = apiRes.comparisons || null;
      consensus = apiRes.consensus || null;
      engine = apiRes.engine || 'project-sglt2-python';
      if (!mol3d && apiRes.mol3d) {
        mol3d = { ...apiRes.mol3d, dynamic: true };
      }
      if (apiRes.ibfi) {
        if (plant && plant.record) {
          plant = { ...plant, ibfi: apiRes.ibfi };
        } else {
          plant = {
            status: apiRes.ibfi.match_type === 'exact' ? 'ibfi_found' : 'ibfi_skeleton',
            ibfi: apiRes.ibfi,
          };
        }
      }
    } catch (err) {
      console.warn('Backend API gagal, beralih ke model browser:', err);
      usedFallback = true;
    }
  }

  if (!pred) {
    pred = S.model.predict(parsed.fp);
  }
  if (parsed._holder === null) return;
  S.current = {
    parsed, pred, comparisons, consensus, engine, usedFallback,
    admet, tox, plant, mol3d, hi: null, view3d: !!mol3d,
  };
  renderResult();
}

function renderResult() {
  const { parsed, pred, comparisons, consensus, engine, usedFallback, admet, tox, plant, mol3d, hi, view3d } = S.current;
  const dark = document.documentElement.dataset.theme === 'dark';
  const svg2d = chem.drawSvg(parsed, { width: 460, height: 350, dark, highlightAtoms: hi ? highlightFor(parsed, hi) : [] });
  const head = T.headline(pred, admet, tox);
  const pot = T.potencyText(pred);
  const conf = T.confidenceText(pred);
  const confTone = pred.confidence === 'tinggi' ? 'good' : pred.confidence === 'sedang' ? 'warning' : 'serious';
  const d = parsed.descriptors;
  const isPythonEngine = engine === 'project-sglt2-python';

  const markers = [];
  const refs = S.model.ref;
  if (refs?.pic50) {
    markers.push({ label: 'Ambang kandidat', pic50: 7, note: 'IC₅₀ = 100 nM' });
    markers.push({ label: 'Rata-rata data latih', pic50: refs.pic50.reduce((a, b) => a + b, 0) / refs.pic50.length });
  }

  $('#out').innerHTML = `
    <div class="card card--brand" style="margin-bottom:18px">
      <div class="note note--${head.tone === 'neutral' ? 'info' : head.tone === 'good' ? 'good' : head.tone === 'warning' ? 'warn' : 'bad'}">
        <span class="note__ic">${icon(head.icon)}</span><div><b>${esc(head.text)}</b></div>
      </div>
    </div>

    <!-- LANGKAH 1 -->
    <div class="step">
      <div class="step__n">1</div>
      <div class="step__title">Inilah molekulmu</div>
      <div class="step__lead">Seret gambarnya untuk memutar. Setiap bola adalah satu atom, setiap batang adalah ikatan kimia.</div>
      <div class="card">
        <div class="grid-2" style="gap:20px">
          <div>
            <div class="viewer" id="vwrap">
              ${mol3d ? '<canvas id="v3d"></canvas>' : ''}
              <div class="viewer__2d" id="v2d" ${mol3d && view3d ? 'hidden' : ''}>${svg2d || '<span class="muted">Struktur tidak dapat digambar</span>'}</div>
              <div class="viewer__bar">
                ${mol3d ? `<span class="seg">
                  <button data-v="3d" aria-pressed="${view3d}">3D</button>
                  <button data-v="2d" aria-pressed="${!view3d}">2D</button>
                </span>` : '<span class="viewer__hint">Tampilan 2D</span>'}
                ${mol3d && view3d ? `<span class="viewer__hint">${icon('rotate')} seret untuk memutar</span>` : '<span></span>'}
              </div>
            </div>
            ${mol3d ? `<div class="legend-atoms">
              ${[['C', 'Karbon'], ['O', 'Oksigen'], ['N', 'Nitrogen'], ['S', 'Belerang'], ['Cl', 'Klor'], ['F', 'Fluor'], ['Br', 'Brom']]
                .filter(([e]) => mol3d.atoms.some((a) => a.e === e))
                .map(([e, n]) => `<span><i style="background:${S.mol3d.cpk[e] || '#9aa0b4'}"></i>${n}</span>`).join('')}
            </div>${mol3d.dynamic ? `<p class="muted" style="margin-top:8px">${pill('brand', '3D ETKDG + MMFF94 (Project-SGLT2)', 'atom')}</p>` : ''}` : `<p class="muted" style="margin-top:10px">Tampilan 3D tersedia untuk senyawa pilihan yang konformernya sudah dihitung (atau jalankan backend Python untuk konformer 3D real-time).
              Struktur 2D di atas tetap akurat dan dipakai untuk seluruh perhitungan.</p>`}
          </div>
          <div>
            <dl class="kv">
              <dt>Nama / kode</dt><dd>${esc(mol3d?.name || plant?.record?.compound || plant?.ibfi?.name || 'Senyawa tanpa nama di indeks')}</dd>
              <dt>Massa molekul</dt><dd>${nf(d.mw, 1)} g/mol</dd>
              <dt>Jumlah atom berat</dt><dd>${d.heavyAtoms} atom · ${d.rings} cincin</dd>
              <dt>Kode identitas</dt><dd class="mono" style="font-size:12px">${esc(parsed.inchikey || '-')}</dd>
            </dl>
            <div class="label" style="margin:16px 0 6px">SMILES terstandar</div>
            <div class="mono" style="font-size:12px;background:var(--surface-2);padding:11px 13px;border-radius:12px;word-break:break-all;color:var(--ink-2)">${esc(parsed.canonical)}</div>
            ${parsed.saltRemoved ? `<div class="note" style="margin-top:12px"><span class="note__ic">${icon('info')}</span>
              <div>Masukan memuat lebih dari satu bagian (kemungkinan garam). Bagian terbesar yang dipakai, sesuai langkah standarisasi penelitian.</div></div>` : ''}
          </div>
        </div>
      </div>
    </div>

    <!-- LANGKAH 2 -->
    <div class="step">
      <div class="step__n">2</div>
      <div class="step__title">Seberapa kuat menghambat SGLT2?</div>
      <div class="step__lead">${esc(pot.apaItu)}</div>
      <div class="card">
        <div style="display:flex;gap:30px;flex-wrap:wrap;align-items:flex-end;margin-bottom:6px">
          <div>
            <div class="kpi__label">Perkiraan IC₅₀</div>
            <div class="kpi__value kpi__value--xl">${esc(formatIC50(pred.ic50nM).split(' ')[0])}<span class="kpi__unit">${esc(formatIC50(pred.ic50nM).split(' ')[1] || 'nM')}</span></div>
            <div class="kpi__sub">rentang ${esc(formatIC50(pred.ic50High))} – ${esc(formatIC50(pred.ic50Low))}</div>
          </div>
          <div>
            <div class="kpi__label">pIC₅₀</div>
            <div class="kpi__value">${nf(pred.pic50)}</div>
            <div class="kpi__sub">± ${nf(pred.sd)}</div>
          </div>
          <div class="pills" style="margin-bottom:6px">
            ${pill(pred.potencyClass.tone, pred.potencyClass.label, 'target')}
            ${pill(confTone, `Kepercayaan ${pred.confidence}`, 'shield')}
            ${pill(isPythonEngine ? 'brand' : '', isPythonEngine ? 'Project-SGLT2 · count + chirality' : 'Browser WASM · biner', 'atom')}
          </div>
        </div>
        ${usedFallback ? `<div class="note note--warn" style="margin:8px 0 12px"><span class="note__ic">${icon('alert')}</span><div>Backend Project-SGLT2 sedang tidak merespons, sehingga prediksi dihitung dengan model fallback di peramban.</div></div>` : ''}
        <div style="margin-top:4px">${C.potencyScale({ pic50: pred.pic50, low: pred.pic50Low, high: pred.pic50High, markers })}</div>
        <div class="note" style="margin-top:14px"><span class="note__ic">${icon('info')}</span>
          <div><b>Artinya:</b> ${pot.arti} ${pot.rentang}</div></div>
        ${comparisons?.length ? `
        <div style="margin-top:20px;padding-top:18px;border-top:1px solid var(--line)">
          <div style="display:flex;justify-content:space-between;align-items:baseline;flex-wrap:wrap;gap:8px;margin-bottom:10px">
            <div>
              <div style="font-size:15px;font-weight:750">Perbandingan lintas ${1 + comparisons.length} model Project-SGLT2</div>
              <div class="muted">Konsensus lintas model: rata-rata pIC₅₀ <b>${nf(consensus?.mean_pic50)} ± ${nf(consensus?.std_pic50)}</b> (rentang ${nf(consensus?.min_pic50)} – ${nf(consensus?.max_pic50)})</div>
            </div>
          </div>
          <div class="grid-2" style="gap:18px;align-items:center">
            <div>
              ${C.bars({
                rows: [
                  { label: 'Multi-FP MinMax-SVR (Utama)', value: pred.pic50, highlight: true, color: 'var(--s1)', note: 'Model utama (6.311 fitur count + chirality)' },
                  ...comparisons.map((c, idx) => ({
                    label: c.label,
                    value: c.pic50,
                    highlight: false,
                    color: ['var(--s3)', 'var(--s4)', 'var(--s2)', 'var(--s5)'][idx % 4],
                    note: `${c.features} · R² uji ${nf(c.test_r2, 3)}`,
                  })),
                ],
                width: 480, unit: 'pIC₅₀', valueFmt: (v) => nf(v, 2),
              })}
            </div>
            <div class="t-wrap">
              <table>
                <thead><tr><th>Model</th><th>Fitur</th><th class="num">pIC₅₀</th><th class="num">IC₅₀</th></tr></thead>
                <tbody>
                  <tr><td><b>Multi-FP MinMax-SVR</b> ${pill('brand', 'Utama')}</td><td>Multi-FP (6.311)</td><td class="num"><b>${nf(pred.pic50)}</b></td><td class="num"><b>${esc(formatIC50(pred.ic50nM))}</b></td></tr>
                  ${comparisons.map((c) => `<tr><td>${esc(c.label)}</td><td>${esc(c.features)}</td><td class="num">${nf(c.pic50)}</td><td class="num">${esc(formatIC50(c.ic50nM))}</td></tr>`).join('')}
                </tbody>
              </table>
            </div>
          </div>
        </div>` : ''}
      </div>
    </div>

    <!-- LANGKAH 3 -->
    <div class="step">
      <div class="step__n">3</div>
      <div class="step__title">Seberapa pantas hasil ini dipercaya?</div>
      <div class="step__lead">Model hanya bisa diandalkan untuk molekul yang mirip dengan yang pernah dipelajarinya.</div>
      <div class="card">
        <div style="display:flex;gap:26px;align-items:center;flex-wrap:wrap">
          <div style="flex:none">${C.ring({ value: pred.similarity, label: nf(pred.similarity), sub: 'kemiripan', tone: confTone, size: 132 })}</div>
          <div style="flex:1;min-width:240px">
            <div style="font-size:17px;font-weight:750;margin-bottom:5px">${esc(conf.judul)}</div>
            <p class="muted" style="margin-bottom:8px;font-size:13.5px">${conf.arti}</p>
            <p class="muted" style="margin:0;font-size:13.5px">${conf.detail}</p>
          </div>
        </div>
        ${pred.neighbours.filter((n) => n.similarity > 0).length ? `
        <div class="t-wrap" style="margin-top:16px">
          <table><thead><tr><th>Senyawa terdekat di data latih</th><th class="num">Kemiripan</th><th class="num">pIC₅₀ hasil uji lab</th></tr></thead>
          <tbody>${pred.neighbours.filter((n) => n.similarity > 0).map((n) => `
            <tr><td class="mono" style="font-size:12.5px">${esc(n.label)}</td>
            <td class="num">${nf(n.similarity)}</td>
            <td class="num">${Number.isFinite(n.pic50) ? nf(n.pic50) : '-'}</td></tr>`).join('')}
          </tbody></table>
        </div>` : ''}
      </div>
    </div>

    <!-- LANGKAH 4 -->
    <div class="step">
      <div class="step__n">4</div>
      <div class="step__title">Apakah cocok dijadikan obat minum?</div>
      <div class="step__lead">Senyawa kuat belum tentu bisa jadi obat. Ia juga harus bisa diserap tubuh dan sampai ke sasarannya.</div>
      <div class="card">
        <div class="grid-2" style="gap:22px">
          <div>
            ${[['drop', 'Penyerapan di usus', admet.absorption.level, admet.absorption.tone, admet.absorption.basis],
              ['shield', 'Masuk ke otak?', admet.bbb.level, admet.bbb.tone, admet.bbb.basis],
              ['flask', 'Kelarutan dalam air', admet.solubility.level, admet.solubility.tone, `log S ${nf(admet.solubility.logS)} · sekitar ${nf(admet.solubility.mgPerMl, 2)} mg/mL`],
              ['check', 'Aturan "mirip obat"', `${admet.rulesSummary.pass} dari ${admet.rulesSummary.total}`,
                admet.rulesSummary.pass >= 5 ? 'good' : admet.rulesSummary.pass >= 3 ? 'warning' : 'serious',
                'Lipinski, Ghose, Veber, Egan, Muegge, lead-likeness']]
              .map(([ic, t, v, tone, dsc]) => `
              <div class="fact">
                <span class="fact__ic" style="color:var(--${tone === 'good' ? 'good' : tone === 'warning' ? 'warning' : 'serious'})">${icon(ic)}</span>
                <span class="fact__body"><span class="fact__t">${esc(t)}</span><span class="fact__d">${esc(dsc)}</span></span>
                <span class="fact__v">${esc(v)}</span>
              </div>`).join('')}
            <div class="t-wrap" style="margin-top:14px;max-height:270px">
              <table><thead><tr><th>Sifat fisik molekul</th><th class="num">Nilai</th><th>Batas umum</th></tr></thead>
              <tbody>${admet.physchem.slice(0, 8).map((r) => `<tr>
                <td>${esc(r.label)}</td>
                <td class="num">${typeof r.value === 'number' ? nf(r.value, Number.isInteger(r.value) ? 0 : 2) : esc(r.value)}</td>
                <td style="color:var(--ink-3);font-size:12.5px">${r.ok ? `<span style="color:var(--good)">✓</span>` : `<span style="color:var(--warning)">!</span>`} ${esc(r.ref)}</td>
              </tr>`).join('')}</tbody></table>
            </div>
          </div>
          <div>
            ${C.wlogpTpsa({ point: admet.eggPoint })}
            <p class="muted" style="margin-top:8px">Titik ungu adalah senyawamu. Area hijau = kemungkinan besar terserap usus
            (aturan Egan), area kuning = kemungkinan menembus otak. Untuk obat SGLT2, berada di hijau tapi di luar kuning adalah posisi ideal.</p>
          </div>
        </div>
        <div class="note" style="margin-top:14px"><span class="note__ic">${icon('info')}</span><div>${T.admetText(admet)}</div></div>
      </div>
    </div>

    <!-- LANGKAH 5 -->
    <div class="step">
      <div class="step__n">5</div>
      <div class="step__title">Ada tanda bahaya pada strukturnya?</div>
      <div class="step__lead">BioMoleX mencari ${ALERTS.length} pola gugus yang dikenal bermasalah di literatur toksikologi.</div>
      <div class="card">
        <div class="pills" style="margin-bottom:14px">
          ${pill(tox.clean ? 'good' : tox.overall.tone, `${tox.nAlerts} tanda ditemukan`, tox.clean ? 'check' : 'alert')}
          ${tox.herg.flagged ? pill('warning', 'Penyaring risiko jantung menyala', 'alert') : pill('good', 'Penyaring risiko jantung aman', 'check')}
        </div>
        <div class="grid-2" style="gap:20px">
          <div>${C.levels({
            rows: tox.endpoints.map((e) => ({
              label: e.label, level: e.level, tone: e.tone, icon: e.icon,
              levelLabel: ['Bersih', 'Perlu dicek', 'Waspada', 'Prioritas'][e.level],
              tip: `${e.note}${e.alerts.length ? `<br><b>Pemicu:</b> ${e.alerts.map((a) => a.name).join(', ')}` : '<br>Tidak ada pemicu.'}`,
            })),
          })}
            <p class="muted" style="margin-top:6px">Tiga kotak menunjukkan tingkat perhatian, dihitung dari jumlah dan
            keparahan gugus yang ditemukan. Ini <b>bukan</b> peluang senyawa itu beracun.</p>
          </div>
          <div>
            ${tox.nAlerts === 0
              ? `<div class="note note--good"><span class="note__ic">${icon('check')}</span>
                  <div>Tidak ada pola bermasalah yang cocok dari ${ALERTS.length} pola yang diperiksa.</div></div>`
              : `<div class="stack" style="gap:10px">${tox.alerts.map((a) => `
                  <button class="alert-btn" data-alert="${esc(a.key)}" aria-pressed="${String(hi === a.key)}">
                    <span>
                      <span class="fact__t">${esc(a.name)}${a.count > 1 ? ` ×${a.count}` : ''}</span>
                      <span class="fact__d" style="display:block;margin-top:3px">${esc(a.why)}</span>
                    </span>
                    ${pill(a.severity === 3 ? 'critical' : a.severity === 2 ? 'serious' : 'warning', `${a.severity}/3`)}
                  </button>`).join('')}</div>
                <p class="muted" style="margin-top:8px">Klik salah satu untuk menyorot gugusnya pada struktur di Langkah 1.</p>`}
          </div>
        </div>
        <div class="note" style="margin-top:14px"><span class="note__ic">${icon('info')}</span><div>${T.toxText(tox)}</div></div>
      </div>
    </div>

    <!-- LANGKAH 6 -->
    <div class="step">
      <div class="step__n">6</div>
      <div class="step__title">Ada di tumbuhan apa?</div>
      <div class="step__lead">Kalau senyawanya bisa diambil dari tumbuhan yang tumbuh di Indonesia, penelitiannya jauh lebih mudah dilanjutkan.</div>
      <div class="card">
        ${plantBlock(plant, parsed)}
        <div class="note" style="margin-top:14px"><span class="note__ic">${icon('info')}</span><div>${T.plantText(plant, parsed.inchikey)}</div></div>
      </div>
    </div>

    <!-- LANGKAH 7 -->
    <div class="step">
      <div class="step__n">7</div>
      <div class="step__title">Langkah berikutnya</div>
      <div class="step__lead">Saran tindak lanjut dan tautan untuk memeriksa ulang hasil di layanan resmi.</div>
      <div class="grid-2">
        <div class="card">
          <div class="card__head"><span class="card__ic">${icon('target')}</span><div class="card__title">Saran tindak lanjut</div></div>
          <ol style="margin:0;padding-left:20px;font-size:13.5px;color:var(--ink-2);line-height:1.7">
            ${T.nextSteps(pred, admet, tox).map((s) => `<li>${esc(s)}</li>`).join('')}
          </ol>
          <div class="btn-row" style="margin-top:16px">
            <button class="btn btn--sm" id="dl-csv">${icon('download')} Unduh CSV</button>
            <button class="btn btn--ghost btn--sm" id="dl-json">${icon('download')} JSON</button>
            <button class="btn btn--ghost btn--sm" id="cp">${icon('copy')} Salin SMILES</button>
            <button class="btn btn--ghost btn--sm" id="pr">${icon('print')} Cetak</button>
          </div>
        </div>
        <div class="card">
          <div class="card__head"><span class="card__ic">${icon('external')}</span>
            <div><div class="card__title">Periksa ulang di layanan resmi</div>
            <div class="card__sub">SMILES sudah ikut di tautannya</div></div></div>
          <div class="stack" style="gap:8px">
            ${verificationLinks(parsed.canonical).map((l) => `
              <a class="link-row" href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">
                ${icon('external')}<b>${esc(l.name)}</b><span>${esc(l.what)}</span></a>`).join('')}
          </div>
        </div>
      </div>
    </div>`;

  // penampil 3D
  if (mol3d && view3d) {
    const cv = $('#v3d');
    if (cv) { S.viewer = createViewer(cv, { spin: true, labels: true }); S.viewer.setMolecule(mol3d); }
  }
  $$('#out .seg [data-v]').forEach((b) => b.addEventListener('click', () => {
    S.current.view3d = b.dataset.v === '3d';
    renderResult();
  }));
  $$('#out .alert-btn').forEach((b) => b.addEventListener('click', () => {
    S.current.hi = S.current.hi === b.dataset.alert ? null : b.dataset.alert;
    S.current.view3d = false;
    renderResult();
    document.querySelector('#out .step')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }));
  $('#dl-csv')?.addEventListener('click', exportCsv);
  $('#dl-json')?.addEventListener('click', exportJson);
  $('#pr')?.addEventListener('click', () => window.print());
  $('#cp')?.addEventListener('click', async (e) => {
    try {
      await navigator.clipboard.writeText(parsed.canonical);
      const t = e.currentTarget; const old = t.innerHTML;
      t.innerHTML = `${icon('check')} Tersalin`;
      setTimeout(() => { t.innerHTML = old; }, 1600);
    } catch (_) { /* noop */ }
  });
}

function plantBlock(plant, parsed) {
  if (!plant) return '';
  const st = STATUS_TEXT[plant.status] || STATUS_TEXT.not_in_index;
  const rec = plant.record;
  const ibfi = plant.ibfi;
  const tone = st.tone === 'good' ? 'good' : st.tone === 'warning' ? 'warning' : st.tone === 'serious' ? 'serious' : 'brand';

  if (!rec && !ibfi) {
    return `<div class="pills" style="margin-bottom:12px">${pill(tone, st.label, 'info')}</div>
      <p class="muted" style="margin:0">Kode identitas: <span class="mono">${esc(parsed.inchikey || '-')}</span></p>`;
  }

  const livePlants = Array.isArray(ibfi?.plants) ? ibfi.plants : [];
  const parts = [];

  if (rec) {
    const id = rec.plants.filter((p) => p.indonesia);
    const luar = rec.plants.filter((p) => !p.indonesia);
    parts.push(`
      <div class="pills" style="margin-bottom:14px">
        ${pill(tone, st.label, 'check')}
        ${id.length ? pill('good', `${id.length} tumbuhan Indonesia`, 'leaf') : pill('warning', 'Bukan dari Indonesia', 'info')}
        ${ibfi ? pill('brand', `IBFI #${ibfi.id}`, 'book') : ''}
      </div>
      <div class="grid-2" style="gap:20px">
        <div>
          <div class="kpi__label">Dikenali sebagai</div>
          <div style="font-size:20px;font-weight:780;margin:3px 0">${esc(rec.compound)}</div>
          <div class="muted">${esc(rec.class || '')}</div>
          ${ibfi ? `<div style="margin-top:10px"><a class="btn btn--ghost btn--sm" href="${esc(ibfi.url)}" target="_blank" rel="noopener noreferrer">${icon('external')} Lihat di IBFI (${int(ibfi.species_count)} spesies)</a></div>` : ''}
        </div>
        <div>
          ${[...id, ...luar].map((p) => `
            <div class="plant">
              <span class="plant__ic" ${p.indonesia ? '' : 'style="background:var(--surface-2);color:var(--ink-3)"'}>${icon('leaf')}</span>
              <span class="fact__body">
                <span class="fact__t">${esc(p.local || p.species)}</span>
                <span class="fact__d"><em>${esc(p.species)}</em>${p.part ? ` · ${esc(p.part)}` : ''}</span>
              </span>
              ${p.indonesia ? pill('good', 'Indonesia') : pill('', 'Luar negeri')}
            </div>`).join('')}
        </div>
      </div>`);
  } else if (ibfi) {
    parts.push(`
      <div class="pills" style="margin-bottom:14px">
        ${pill(tone, st.label, 'check')}
        ${pill('brand', `${int(livePlants.length || ibfi.species_count)} spesies tercatat`, 'leaf')}
      </div>
      <div class="grid-2" style="gap:20px">
        <div>
          <div class="kpi__label">Entri IBFI (#${esc(ibfi.id)})</div>
          <div style="font-size:20px;font-weight:780;margin:3px 0">${esc(ibfi.name)}</div>
          <div class="muted">${esc(ibfi.np_class || 'Senyawa bahan alam Indonesia')}</div>
          <div style="margin-top:12px">
            <a class="btn btn--ghost btn--sm" href="${esc(ibfi.url)}" target="_blank" rel="noopener noreferrer">${icon('external')} Buka halaman IBFI</a>
          </div>
        </div>
        <div>
          ${livePlants.length
            ? `${livePlants.slice(0, 15).map((p) => `
              <div class="plant">
                <span class="plant__ic">${icon('leaf')}</span>
                <span class="fact__body">
                  <span class="fact__t"><em>${esc(p.species)}</em></span>
                  <span class="fact__d">${[p.family, p.part, p.reference].filter(Boolean).map(esc).join(' · ') || 'Tercatat di IBFI'}</span>
                </span>
                ${pill('good', 'IBFI')}
              </div>`).join('')}
              ${livePlants.length > 15 ? `<p class="muted" style="margin:8px 0 0">Menampilkan 15 dari ${int(livePlants.length)} spesies tercatat di IBFI.</p>` : ''}`
            : `<div class="note"><span class="note__ic">${icon('info')}</span><div>${ibfi.live_ok === false
                ? 'Daftar spesies detail dari API IBFI sedang tidak dapat diakses; buka tautan IBFI di samping untuk melihat daftar lengkapnya.'
                : 'Jalankan backend Python untuk menarik daftar spesies langsung dari IBFI, atau klik tautan di samping.'}</div></div>`}
        </div>
      </div>`);
  }

  return parts.join('');
}

/* ---------------------------------------------------------------- ekspor */

function record() {
  const { parsed, pred, comparisons, engine, admet, tox, plant } = S.current;
  const d = parsed.descriptors;
  const compMap = Object.fromEntries((comparisons || []).map((c) => [c.key, c.pic50]));
  return {
    smiles_masukan: parsed.input, smiles_terstandar: parsed.canonical, inchikey: parsed.inchikey,
    mesin_prediksi: engine || 'browser-wasm',
    pIC50_prediksi: +pred.pic50.toFixed(3), IC50_prediksi_nM: +pred.ic50nM.toFixed(2),
    IC50_rentang_bawah_nM: +pred.ic50Low.toFixed(2), IC50_rentang_atas_nM: +pred.ic50High.toFixed(2),
    pIC50_SVR_Tanimoto: compMap.svr_tanimoto ?? '',
    pIC50_Random_Forest: compMap.random_forest ?? '',
    pIC50_XGBoost: compMap.xgboost ?? '',
    pIC50_LightGBM: compMap.lightgbm ?? '',
    kelas_kekuatan: pred.potencyClass.label,
    kemiripan_ke_data_latih: +pred.similarity.toFixed(3), kepercayaan: pred.confidence,
    senyawa_terdekat: pred.nearest?.label ?? '', model: engine === 'project-sglt2-python' ? 'Project-SGLT2 Multi-FP MinMax-SVR (count + chirality)' : S.model.label,
    MW: +d.mw.toFixed(2), WLOGP: +d.logp.toFixed(2), TPSA: +d.tpsa.toFixed(2),
    HBD: d.lipinskiHbd, HBA: d.lipinskiHba, ikatan_berotasi: d.rotb, cincin: d.rings,
    fraksi_Csp3: +d.fractionCsp3.toFixed(3),
    aturan_lolos: `${admet.rulesSummary.pass}/${admet.rulesSummary.total}`,
    lipinski: admet.rules[0].pass ? 'lolos' : 'belum lolos',
    penyerapan_usus: admet.absorption.level, menembus_otak: admet.bbb.level,
    logS: admet.solubility.logS, skor_ketersediaan_hayati: admet.bioavailability.value,
    jumlah_tanda_bahaya: tox?.nAlerts ?? 0,
    tanda_bahaya: tox?.alerts.map((a) => a.name).join(' | ') ?? '',
    risiko_jantung_hERG: tox?.herg.flagged ? 'perlu dicek' : 'aman',
    status_tumbuhan: STATUS_TEXT[plant?.status ?? 'no_key'].label,
    tumbuhan_indonesia: plant?.record?.plants.filter((p) => p.indonesia).map((p) => `${p.local} (${p.species})`).join(' | ')
      || plant?.ibfi?.plants?.slice(0, 10).map((p) => p.species).join(' | ')
      || '',
    tanggal: new Date().toISOString(),
  };
}

function exportCsv() {
  const r = record(); const k = Object.keys(r);
  download(`biomolex_${today()}.csv`,
    `${k.join(',')}\n${k.map((x) => { const v = String(r[x] ?? ''); return /[",;\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; }).join(',')}`);
}

function exportJson() {
  const { pred, comparisons, consensus, engine, admet, tox, plant } = S.current;
  download(`biomolex_${today()}.json`, JSON.stringify({
    ringkasan: record(), detail: { mesin: engine, prediksi: pred, pembanding: comparisons, konsensus: consensus, admet, toksisitas: tox, tumbuhan: plant },
    catatan: 'Hasil komputasi BioMoleX. ADMET dan tanda bahaya berbasis aturan; verifikasi di SwissADME / ProTox / ADMETlab.',
  }, null, 2), 'application/json');
}

/* ------------------------------------------------------------------ batch */

function loadBatchTemplate() {
  setMode('batch');
  $('#btext').value = BATCH_SAMPLE.map(([n, s]) => `${s},${n}`).join('\n');
  $('#file').value = '';
  runBatch();
}

async function runBatch() {
  const file = $('#file').files?.[0];
  let items = [];
  if (file) {
    const rows = parseCsv(await file.text());
    const key = (r, names) => Object.keys(r).find((c) => names.includes(c.toLowerCase().trim()));
    if (rows.length) {
      const sc = key(rows[0], ['smiles', 'canonical_smiles', 'smiles_std', 'struktur']);
      const ic = key(rows[0], ['id', 'identifier', 'no', 'compound_id']);
      const nc = key(rows[0], ['name', 'nama', 'compound', 'compound_name']);
      if (!sc) {
        $('#out').innerHTML = `<div class="card"><div class="note note--warn"><span class="note__ic">${icon('alert')}</span>
          <div>Kolom <span class="mono">smiles</span> tidak ditemukan. Kolom yang terbaca:
          ${Object.keys(rows[0]).map((c) => `<span class="mono">${esc(c)}</span>`).join(', ')}</div></div></div>`;
        return;
      }
      items = rows.map((r, i) => ({ id: ic ? r[ic] : `#${i + 1}`, name: nc ? r[nc] : '', smiles: r[sc] }));
    }
  } else {
    const txt = $('#btext').value.trim();
    if (!txt) {
      $('#out').innerHTML = `<div class="card"><div class="note note--warn"><span class="note__ic">${icon('alert')}</span>
        <div>Belum ada masukan. Unggah CSV atau tempel daftar SMILES.</div></div></div>`;
      return;
    }
    items = txt.split('\n').map((l, i) => {
      const p = l.split(/[,;\t]/).map((x) => x.trim());
      return { id: `#${i + 1}`, name: p[1] || '', smiles: p[0] };
    }).filter((x) => x.smiles);
  }
  if (!items.length) return;
  const MAX = 2000; const capped = items.length > MAX;
  if (capped) items = items.slice(0, MAX);

  $('#bprog').hidden = false;
  let apiResults = null;
  if (S.backend.available) {
    $('#bbar').style.width = '20%';
    $('#bstat').textContent = `Mengirim ${items.length} senyawa ke backend Project-SGLT2…`;
    try {
      const resp = await predictBatchViaApi(items);
      if (Array.isArray(resp.results) && resp.results.length === items.length) {
        apiResults = resp.results;
      }
    } catch (err) {
      console.warn('Batch API gagal, beralih ke model browser:', err);
    }
  }

  const out = [];
  for (let i = 0; i < items.length; i += 1) {
    out.push(analyseOne(items[i], apiResults ? apiResults[i] : null));
    if (i % 10 === 0 || i === items.length - 1) {
      $('#bbar').style.width = `${((i + 1) / items.length) * 100}%`;
      $('#bstat').textContent = `Memproses ${i + 1} dari ${items.length}…`;
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  const engineNote = apiResults ? ' (mesin Project-SGLT2)' : '';
  $('#bstat').textContent = `Selesai${engineNote}: ${out.filter((r) => r.ok).length} berhasil, ${out.filter((r) => !r.ok).length} gagal.`;
  S.batch = out;
  renderBatch(capped ? MAX : null);
}

function analyseOne({ id, name, smiles }, apiRow = null) {
  const parsed = chem.readSmiles(smiles);
  if (!parsed.ok) return { ok: false, id, name, smiles, error: parsed.error };
  try {
    const useApi = apiRow && apiRow.ok && apiRow.prediction;
    const pred = useApi ? apiRow.prediction : S.model.predict(parsed.fp);
    const comp = useApi ? (apiRow.comparisons || {}) : {};
    const admet = computeAdmet(parsed);
    const tox = computeTox(parsed);
    const plant = S.plants ? S.plants.lookup(parsed.inchikey) : null;
    const d = parsed.descriptors;
    return {
      ok: true, id, name, smiles, canonical: parsed.canonical, inchikey: parsed.inchikey,
      engine: useApi ? 'project-sglt2-python' : 'browser-wasm',
      pic50: pred.pic50, ic50nM: pred.ic50nM, similarity: pred.similarity,
      confidence: pred.confidence, nearest: pred.nearest?.label ?? '', potency: pred.potencyClass.label,
      svrTanimoto: comp.svr_tanimoto ?? null, rfPic50: comp.random_forest ?? null,
      xgbPic50: comp.xgboost ?? null, lgbPic50: comp.lightgbm ?? null,
      mw: d.mw, logp: d.logp, tpsa: d.tpsa, hbd: d.lipinskiHbd, hba: d.lipinskiHba, rotb: d.rotb,
      lipinski: admet.rules[0].pass, rulesPass: admet.rulesSummary.pass,
      absorption: admet.absorption.level, bbb: admet.bbb.level, logS: admet.solubility.logS,
      nAlerts: tox?.nAlerts ?? 0, alerts: tox?.alerts.map((a) => a.name).join(' | ') ?? '',
      herg: tox?.herg.flagged ? 'perlu dicek' : 'aman',
      plantStatus: plant ? STATUS_TEXT[plant.status].label : '-',
      plantsId: plant?.record?.plants.filter((p) => p.indonesia).map((p) => p.local || p.species).join(' | ')
        || plant?.ibfi?.name || '',
    };
  } finally { chem.release(parsed); }
}

const BCOLS = [
  { key: 'id', label: 'ID', get: (r) => r.id },
  { key: 'name', label: 'Nama', get: (r) => r.name },
  { key: 'canonical', label: 'SMILES', get: (r) => r.canonical ?? r.smiles },
  { key: 'inchikey', label: 'InChIKey', get: (r) => r.inchikey ?? '' },
  { key: 'pic50', label: 'pIC50', get: (r) => (r.ok ? r.pic50.toFixed(3) : ''), num: true },
  { key: 'ic50nM', label: 'IC50 (nM)', get: (r) => (r.ok ? r.ic50nM.toFixed(2) : ''), num: true },
  { key: 'potency', label: 'Kelas kekuatan', get: (r) => r.potency ?? '' },
  { key: 'similarity', label: 'Kemiripan', get: (r) => (r.ok ? r.similarity.toFixed(3) : ''), num: true },
  { key: 'confidence', label: 'Kepercayaan', get: (r) => r.confidence ?? '' },
  { key: 'nearest', label: 'Senyawa terdekat', get: (r) => r.nearest ?? '' },
  { key: 'svrTanimoto', label: 'pIC50 SVR-Tanimoto', get: (r) => (Number.isFinite(r.svrTanimoto) ? r.svrTanimoto.toFixed(3) : ''), num: true },
  { key: 'rfPic50', label: 'pIC50 Random Forest', get: (r) => (Number.isFinite(r.rfPic50) ? r.rfPic50.toFixed(3) : ''), num: true },
  { key: 'xgbPic50', label: 'pIC50 XGBoost', get: (r) => (Number.isFinite(r.xgbPic50) ? r.xgbPic50.toFixed(3) : ''), num: true },
  { key: 'lgbPic50', label: 'pIC50 LightGBM', get: (r) => (Number.isFinite(r.lgbPic50) ? r.lgbPic50.toFixed(3) : ''), num: true },
  { key: 'mw', label: 'MW', get: (r) => (r.ok ? r.mw.toFixed(2) : ''), num: true },
  { key: 'logp', label: 'WLOGP', get: (r) => (r.ok ? r.logp.toFixed(2) : ''), num: true },
  { key: 'tpsa', label: 'TPSA', get: (r) => (r.ok ? r.tpsa.toFixed(2) : ''), num: true },
  { key: 'hbd', label: 'HBD', get: (r) => r.hbd ?? '', num: true },
  { key: 'hba', label: 'HBA', get: (r) => r.hba ?? '', num: true },
  { key: 'rotb', label: 'Ikatan berotasi', get: (r) => r.rotb ?? '', num: true },
  { key: 'rulesPass', label: 'Aturan lolos', get: (r) => (r.ok ? `${r.rulesPass}/6` : '') },
  { key: 'lipinski', label: 'Lipinski', get: (r) => (r.ok ? (r.lipinski ? 'lolos' : 'belum') : '') },
  { key: 'absorption', label: 'Penyerapan usus', get: (r) => r.absorption ?? '' },
  { key: 'bbb', label: 'Menembus otak', get: (r) => r.bbb ?? '' },
  { key: 'logS', label: 'log S', get: (r) => r.logS ?? '', num: true },
  { key: 'nAlerts', label: 'Jumlah tanda bahaya', get: (r) => r.nAlerts ?? '', num: true },
  { key: 'alerts', label: 'Tanda bahaya', get: (r) => r.alerts ?? '' },
  { key: 'herg', label: 'Risiko jantung', get: (r) => r.herg ?? '' },
  { key: 'plantStatus', label: 'Status tumbuhan', get: (r) => r.plantStatus ?? '' },
  { key: 'plantsId', label: 'Tumbuhan Indonesia', get: (r) => r.plantsId ?? '' },
  { key: 'status', label: 'Status', get: (r) => (r.ok ? 'berhasil' : `gagal: ${r.error}`) },
];

function renderBatch(capped) {
  const rows = S.batch;
  const ok = rows.filter((r) => r.ok);
  const fail = rows.filter((r) => !r.ok);
  const hits = ok.filter((r) => r.pic50 >= 7);
  const show = ['id', 'name', 'pic50', 'ic50nM', 'similarity', 'confidence', 'mw', 'rulesPass', 'nAlerts', 'plantsId', 'status'];
  const cols = BCOLS.filter((c) => show.includes(c.key));
  const { key, dir } = S.batchSort;
  const sorted = [...rows].sort((a, b) => {
    if (a.ok !== b.ok) return a.ok ? -1 : 1;
    const va = a[key]; const vb = b[key];
    if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * dir;
    return String(va ?? '').localeCompare(String(vb ?? ''), 'id') * dir;
  });

  $('#out').innerHTML = `
    <div class="card">
      <div class="card__head"><span class="card__ic">${icon('layers')}</span>
        <div><div class="card__title">Ringkasan</div>
        <div class="card__sub">${capped ? `dibatasi ${int(capped)} senyawa pertama` : `${int(rows.length)} senyawa diproses`}</div></div></div>
      <div class="kpi-row">
        <div><div class="kpi__label">Diproses</div><div class="kpi__value">${int(rows.length)}</div><div class="kpi__sub">${int(fail.length)} gagal dibaca</div></div>
        <div><div class="kpi__label">Kuat (pIC₅₀ ≥ 7)</div><div class="kpi__value" style="color:var(--good)">${int(hits.length)}</div><div class="kpi__sub">IC₅₀ ≤ 100 nM</div></div>
        <div><div class="kpi__label">Bisa dipercaya</div><div class="kpi__value">${int(hits.filter((r) => r.confidence !== 'rendah').length)}</div><div class="kpi__sub">kemiripan ≥ 0,3</div></div>
        <div><div class="kpi__label">Lolos Lipinski</div><div class="kpi__value">${int(ok.filter((r) => r.lipinski).length)}</div><div class="kpi__sub">dari ${int(ok.length)} valid</div></div>
        <div><div class="kpi__label">Tanpa tanda bahaya</div><div class="kpi__value">${int(ok.filter((r) => r.nAlerts === 0).length)}</div><div class="kpi__sub">dari ${int(ok.length)} valid</div></div>
      </div>
      ${ok.length > 2 ? `<div style="margin-top:18px">${C.histogram({
        values: ok.map((r) => r.pic50), bins: Math.min(22, Math.max(6, Math.round(ok.length / 2))),
        width: 700, height: 180, xLabel: 'pIC₅₀ prediksi',
        thresholds: [{ value: 7, label: 'Ambang kandidat pIC₅₀ = 7', tone: 'good' }],
      })}</div>` : ''}
      <div class="btn-row" style="margin-top:16px">
        <button class="btn btn--sm" id="b-csv">${icon('download')} Unduh CSV lengkap (${BCOLS.length} kolom)</button>
        <button class="btn btn--ghost btn--sm" id="b-json">${icon('download')} JSON</button>
      </div>
    </div>

    ${fail.length ? `<div class="card" style="margin-top:18px">
      <div class="card__head"><span class="card__ic" style="color:var(--warning)">${icon('alert')}</span>
      <div><div class="card__title">Gagal diproses</div><div class="card__sub">ditampilkan terpisah agar tidak tercampur hasil prediksi</div></div></div>
      <div class="t-wrap" style="max-height:220px"><table>
        <thead><tr><th>ID</th><th>Masukan</th><th>Penyebab</th></tr></thead>
        <tbody>${fail.map((r) => `<tr><td>${esc(r.id)}</td><td class="mono" style="font-size:12px">${esc(r.smiles)}</td>
          <td style="color:var(--warning)">${esc(r.error)}</td></tr>`).join('')}</tbody>
      </table></div></div>` : ''}

    <div class="card card--pad0" style="margin-top:18px">
      <div style="padding:20px 22px 12px"><div class="card__head" style="margin:0">
        <span class="card__ic">${icon('grid')}</span>
        <div><div class="card__title">Tabel hasil</div>
        <div class="card__sub">klik judul kolom untuk mengurutkan · unduhan memuat ${BCOLS.length} kolom</div></div></div></div>
      <div class="t-wrap" style="max-height:64vh"><table>
        <thead><tr>${cols.map((c) => `<th class="srt ${c.num ? 'num' : ''}" data-s="${c.key}">${esc(c.label)}${key === c.key ? (dir > 0 ? ' ↑' : ' ↓') : ''}</th>`).join('')}</tr></thead>
        <tbody>${sorted.map((r) => brow(r, cols)).join('')}</tbody>
      </table></div>
    </div>`;

  $$('#out th[data-s]').forEach((th) => th.addEventListener('click', () => {
    const k = th.dataset.s;
    S.batchSort = { key: k, dir: S.batchSort.key === k ? -S.batchSort.dir : -1 };
    renderBatch(capped);
  }));
  $('#b-csv').addEventListener('click', () => download(`biomolex_batch_${today()}.csv`, toCsv(S.batch, BCOLS)));
  $('#b-json').addEventListener('click', () => download(`biomolex_batch_${today()}.json`,
    JSON.stringify({ model: S.model.label, tanggal: new Date().toISOString(), hasil: S.batch }, null, 2), 'application/json'));
}

function brow(r, cols) {
  if (!r.ok) {
    return `<tr style="opacity:.6">${cols.map((c) => {
      if (c.key === 'id') return `<td>${esc(r.id)}</td>`;
      if (c.key === 'name') return `<td>${esc(r.name || '-')}</td>`;
      if (c.key === 'status') return `<td style="color:var(--warning)">gagal: ${esc(r.error)}</td>`;
      return `<td class="${c.num ? 'num' : ''}">–</td>`;
    }).join('')}</tr>`;
  }
  const tone = r.confidence === 'tinggi' ? 'good' : r.confidence === 'sedang' ? 'warning' : 'serious';
  return `<tr title="${esc(T.rowSummary(r))}" style="cursor:pointer" data-analyse="${esc(r.canonical)}">${cols.map((c) => {
    switch (c.key) {
      case 'pic50': return `<td class="num" style="font-weight:750;color:${r.pic50 >= 7 ? 'var(--good)' : 'inherit'}">${nf(r.pic50)}</td>`;
      case 'ic50nM': return `<td class="num">${esc(formatIC50(r.ic50nM))}</td>`;
      case 'similarity': return `<td class="num">${nf(r.similarity)}</td>`;
      case 'confidence': return `<td>${pill(tone, r.confidence)}</td>`;
      case 'rulesPass': return `<td class="num">${r.rulesPass}/6</td>`;
      case 'nAlerts': return `<td class="num" style="color:${r.nAlerts ? 'var(--warning)' : 'var(--good)'}">${r.nAlerts}</td>`;
      case 'plantsId': return `<td>${r.plantsId ? esc(r.plantsId) : '<span style="color:var(--ink-3)">—</span>'}</td>`;
      case 'status': return `<td style="color:var(--good)">berhasil</td>`;
      case 'name': return `<td>${esc(r.name || '-')}</td>`;
      default: { const v = c.get(r); return `<td class="${c.num ? 'num' : ''}">${esc(String(v).length > 30 ? `${String(v).slice(0, 30)}…` : v)}</td>`; }
    }
  }).join('')}</tr>`;
}

/* =============================================================== JELAJAH */

const SCREEN_FALLBACK = {
  summary: { n_screened: 243330, n_total: 738793, n_new: 243313, n_pic50_ge7: 277, n_pic50_ge7_conf: 256,
    already_known: 17, confidence: { tinggi: 843, sedang: 20355, rendah: 222132 } },
  candidates: [
    { id: 'CNP0568679.1', name: 'Turunan tiofenil glukosida', pic50: 7.93, ic50: 11.8, sim: 0.47, conf: 'sedang', org: 'Eclipta prostrata' },
    { id: 'CNP0233692.1', name: 'Glikosida fenolik termetoksilasi', pic50: 7.89, ic50: 12.8, sim: 0.56, conf: 'tinggi', org: 'Aaptos aaptos | Alseodaphne corneri' },
    { id: 'CNP0145876.1', name: '(tanpa nama di COCONUT)', pic50: 7.79, ic50: 16.1, sim: 0.49, conf: 'sedang', org: 'Hibiscus cannabinus' },
    { id: 'CNP0323584.1', name: "Stilbostemin B 3'-beta-D-glukopiranosida", pic50: 7.77, ic50: 16.9, sim: 0.57, conf: 'tinggi', org: 'Stemona tuberosa' },
    { id: 'CNP0208481.1', name: 'Iriflofenon 3-C-glukosida', pic50: 7.76, ic50: 17.5, sim: 0.71, conf: 'tinggi', org: 'Aquilaria sinensis | Cyclopia genistoides' },
    { id: 'CNP0250418.6', name: '8-C-Glukosilnaringenin', pic50: 7.75, ic50: 17.9, sim: 0.48, conf: 'sedang', org: 'Piper umbellatum' },
    { id: 'CNP0126126.1', name: '(tanpa nama di COCONUT)', pic50: 7.71, ic50: 19.4, sim: 0.54, conf: 'tinggi', org: 'Aaptos aaptos | Aconitum nevadense' },
    { id: 'CNP0211501.2', name: 'Carnemycin G', pic50: 7.63, ic50: 23.6, sim: 0.41, conf: 'sedang', org: 'Aspergillus sp.' },
  ],
};

function renderJelajah() {
  const sc = S.screening ? normaliseScreening(S.screening) : SCREEN_FALLBACK;
  const sm = sc.summary;
  const conf = sm.confidence;

  $('#v-jelajah').innerHTML = `
    <div class="section-head" style="margin-top:22px">
      <h2>Jelajah senyawa bahan alam</h2>
      <p>Model yang sama dipakai untuk menyaring database senyawa alam <b>COCONUT</b>.
         Hasilnya: daftar prioritas untuk diuji di laboratorium — bukan klaim penemuan obat.</p>
    </div>

    <div class="card card--brand">
      <div class="kpi-row">
        <div><div class="kpi__label">Senyawa dinilai</div><div class="kpi__value">${int(sm.n_screened)}</div><div class="kpi__sub">dari ${int(sm.n_total)} senyawa COCONUT</div></div>
        <div><div class="kpi__label">Kuat (pIC₅₀ ≥ 7)</div><div class="kpi__value" style="color:var(--good)">${int(sm.n_pic50_ge7)}</div><div class="kpi__sub">hanya ${nf((sm.n_pic50_ge7 / sm.n_screened) * 100, 2)}%</div></div>
        <div><div class="kpi__label">Yang bisa dipercaya</div><div class="kpi__value">${int(sm.n_pic50_ge7_conf)}</div><div class="kpi__sub">kemiripan ≥ 0,3</div></div>
        <div><div class="kpi__label">Sudah dikenal</div><div class="kpi__value">${int(sm.already_known)}</div><div class="kpi__sub">sudah ada di ChEMBL</div></div>
      </div>
      <div class="note" style="margin-top:18px"><span class="note__ic">${icon('info')}</span><div>
        <b>Cara membaca hasil ini.</b> Dari ratusan ribu senyawa alam, hanya ${int(sm.n_pic50_ge7)} yang diperkirakan kuat,
        dan tidak ada satu pun yang sekelas obat gliflozin. Pola kimianya sangat konsisten: hampir semuanya
        <b>glikosida fenolik dan flavonoid C-glikosida</b> — golongan yang memang mirip phlorizin. Artinya model
        menemukan kembali logika kimia yang benar, bukan menebak acak.
      </div></div>
    </div>

    <div class="grid-2" style="margin-top:18px">
      <div class="card">
        <div class="card__head"><span class="card__ic">${icon('shield')}</span>
          <div><div class="card__title">Seberapa yakin model pada hasil ini?</div>
          <div class="card__sub">dikelompokkan menurut kemiripan ke data latih</div></div></div>
        ${C.share({ parts: [
          { label: 'Bisa dipegang', value: conf.tinggi, color: 'var(--s1)' },
          { label: 'Cukup', value: conf.sedang, color: 'var(--s4)', ink: '#2A1F00' },
          { label: 'Perlu hati-hati', value: conf.rendah, color: 'var(--s2)' },
        ], width: 500 })}
        <div class="note note--warn" style="margin-top:12px"><span class="note__ic">${icon('alert')}</span><div>
          Inilah bagian terpenting: <b>${nf((conf.rendah / (conf.tinggi + conf.sedang + conf.rendah)) * 100, 0)}% senyawa berada di luar
          wilayah yang dikuasai model.</b> Kami menampilkannya terbuka, bukan menyembunyikannya.
        </div></div>
      </div>
      <div class="card">
        <div class="card__head"><span class="card__ic">${icon('leaf')}</span>
          <div><div class="card__title">Penyaringan database</div>
          <div class="card__sub">senyawa tanpa catatan organisme sumber dibuang sejak awal</div></div></div>
        ${C.funnel({ steps: [
          { label: 'Total senyawa COCONUT', value: sm.n_total },
          { label: 'Punya data organisme & MW 150–900 Da', value: 246801 },
          { label: 'Valid & unik setelah standarisasi', value: sm.n_screened },
        ], width: 480 })}
      </div>
    </div>

    <div class="section-head"><h2>Kandidat teratas (${int(sc.candidates.length)} senyawa)</h2>
      <p>Klik baris mana pun untuk melihat analisis lengkapnya${sc.candidates[0]?.smiles ? '' : ' (butuh SMILES — muat berkas hasil screening-mu untuk mengaktifkan ini)'}.</p></div>
    <div class="card card--pad0">
      <div style="padding:16px 22px;display:flex;gap:12px;flex-wrap:wrap;align-items:flex-end;border-bottom:1px solid var(--line)">
        <div class="field" style="flex:2;min-width:200px">
          <label class="label" for="sc-q">Cari nama / organisme</label>
          <input type="text" id="sc-q" placeholder="mis. Eclipta, glukosida, Flavonoids">
        </div>
        <div class="field" style="flex:1;min-width:160px">
          <label class="label" for="sc-c">Kepercayaan</label>
          <select id="sc-c">
            <option value="">semua</option>
            <option value="tinggi">bisa dipegang</option>
            <option value="sedang">cukup</option>
            <option value="rendah">perlu hati-hati</option>
          </select>
        </div>
        <div class="pills" id="sc-count" style="padding-bottom:6px">${pill('brand', `${int(sc.candidates.length)} kandidat`)}</div>
      </div>
      <div class="t-wrap"><table>
        <thead><tr><th>ID COCONUT</th><th>Nama</th><th class="num">pIC₅₀</th><th class="num">IC₅₀ (nM)</th>
          <th class="num">Kemiripan</th><th>Kepercayaan</th><th>Organisme sumber</th></tr></thead>
        <tbody id="sc-tbody"></tbody>
      </table></div>
      <div style="padding:16px 22px 20px">
        <div class="btn-row">
          <label class="btn btn--ghost btn--sm" style="cursor:pointer">
            ${icon('upload')} Muat SGLT2_screening_results.csv
            <input type="file" id="scfile" accept=".csv" hidden>
          </label>
          <button class="btn btn--ghost btn--sm" id="sc-csv">${icon('download')} Unduh tabel ini</button>
        </div>
        <p class="muted" id="scstat" style="margin:10px 0 0">
          ${S.screening ? `Memuat ${int(sc.candidates.length)} kandidat teratas hasil penyaringan Project-SGLT2.` : `Belum punya berkasnya? Jalankan <span class="mono">python tools/04_screen_coconut.py</span> di laptop setelah mengunduh COCONUT — panduannya ada di README.`}
        </p>
      </div>
    </div>
    <div id="expl"></div>`;

  const paintCandidates = () => {
    const q = ($('#sc-q')?.value || '').trim().toLowerCase();
    const cf = $('#sc-c')?.value || '';
    const filtered = sc.candidates.filter((c) => (!cf || c.conf === cf)
      && (!q || c.name.toLowerCase().includes(q) || c.org.toLowerCase().includes(q) || c.id.toLowerCase().includes(q)));
    $('#sc-count').innerHTML = pill('brand', `${int(filtered.length)} kandidat`);
    $('#sc-tbody').innerHTML = filtered.slice(0, 250).map((c) => {
      const tone = c.conf === 'tinggi' ? 'good' : c.conf === 'sedang' ? 'warning' : 'serious';
      return `<tr ${c.smiles ? `data-analyse="${esc(c.smiles)}" style="cursor:pointer"` : ''}>
        <td class="mono" style="font-size:12px">${esc(c.id)}</td>
        <td>${esc(c.name)}</td>
        <td class="num" style="font-weight:750;color:var(--good)">${nf(c.pic50)}</td>
        <td class="num">${nf(c.ic50, 1)}</td>
        <td class="num">${nf(c.sim)}</td>
        <td>${pill(tone, c.conf)}</td>
        <td style="font-style:italic;color:var(--ink-2)">${esc(c.org)}</td></tr>`;
    }).join('') || '<tr><td colspan="7" class="t-empty">Tidak ada kandidat yang cocok.</td></tr>';
  };
  paintCandidates();
  $('#sc-q').addEventListener('input', paintCandidates);
  $('#sc-c').addEventListener('change', paintCandidates);
  $('#scfile').addEventListener('change', onScreeningFile);
  $('#sc-csv').addEventListener('click', () => download(`biomolex_kandidat_${today()}.csv`, toCsv(sc.candidates, [
    { label: 'id', get: (r) => r.id }, { label: 'nama', get: (r) => r.name },
    { label: 'pIC50_prediksi', get: (r) => r.pic50 }, { label: 'IC50_prediksi_nM', get: (r) => r.ic50 },
    { label: 'kemiripan', get: (r) => r.sim }, { label: 'kepercayaan', get: (r) => r.conf },
    { label: 'organisme', get: (r) => r.org }, { label: 'smiles', get: (r) => r.smiles ?? '' }])));
}

function normaliseScreening(raw) {
  const s = raw.summary || {};
  return {
    summary: {
      n_screened: s.n_screened ?? 0, n_total: s.n_total ?? 738793, n_new: s.n_new ?? 0,
      n_pic50_ge7: s.n_pic50_ge7 ?? 0, n_pic50_ge7_conf: s.n_pic50_ge7_conf ?? 0,
      already_known: s.already_known ?? 0,
      confidence: { tinggi: s.confidence_counts?.tinggi ?? 0, sedang: s.confidence_counts?.sedang ?? 0, rendah: s.confidence_counts?.rendah ?? 0 },
    },
    candidates: (raw.candidates || []).map((c) => ({
      id: c.identifier ?? c.id, name: c.name || '(tanpa nama)',
      pic50: c.pIC50_pred ?? c.pic50, ic50: c.IC50_pred_nM ?? c.ic50,
      sim: c.max_tanimoto_to_train ?? c.sim, conf: c.confidence ?? c.conf,
      org: String(c.organisms ?? c.org ?? '').split('|').slice(0, 3).join(' | '),
      smiles: c.smiles_std ?? c.smiles,
    })),
  };
}

async function onScreeningFile(e) {
  const f = e.target.files?.[0];
  if (!f) return;
  const st = $('#scstat');
  st.textContent = `Membaca ${f.name} (${(f.size / 1e6).toFixed(1)} MB)…`;
  try {
    const rows = parseCsv(await f.text());
    if (!rows.length || !('pIC50_pred' in rows[0])) throw new Error('kolom pIC50_pred tidak ditemukan');
    S.explorer = rows.map((r) => ({
      id: r.identifier, name: r.name || '(tanpa nama)', pic50: parseFloat(r.pIC50_pred),
      ic50: parseFloat(r.IC50_pred_nM), sim: parseFloat(r.max_tanimoto_to_train),
      conf: r.confidence || '', org: r.organisms || '', klass: r.np_classifier_class || '', smiles: r.smiles_std || '',
    })).filter((r) => Number.isFinite(r.pic50));
    st.innerHTML = `<b style="color:var(--good)">${int(S.explorer.length)} baris dimuat.</b> Gunakan penyaring di bawah.`;
    renderExplorer();
  } catch (err) {
    st.innerHTML = `<b style="color:var(--critical)">Gagal membaca: ${esc(err.message)}</b>`;
  }
}

function renderExplorer() {
  $('#expl').innerHTML = `
    <div class="section-head"><h2>Penjelajah hasil lengkap</h2></div>
    <div class="card card--pad0">
      <div style="padding:20px 22px;display:flex;gap:14px;flex-wrap:wrap;align-items:flex-end">
        <div class="field" style="flex:1;min-width:140px"><label class="label" for="f1">pIC₅₀ minimum</label><input type="text" id="f1" value="7"></div>
        <div class="field" style="flex:1;min-width:140px"><label class="label" for="f2">Kepercayaan</label>
          <select id="f2"><option value="">semua</option><option value="tinggi">bisa dipegang</option>
          <option value="sedang">cukup</option><option value="rendah">perlu hati-hati</option></select></div>
        <div class="field" style="flex:2;min-width:180px"><label class="label" for="f3">Cari organisme / nama</label>
          <input type="text" id="f3" placeholder="mis. Aspalathus, glukosida"></div>
        <button class="btn btn--sm" id="fap">Terapkan</button>
        <button class="btn btn--ghost btn--sm" id="fcsv">${icon('download')} Unduh saringan</button>
      </div>
      <div id="fout"></div>
    </div>`;
  $('#fap').addEventListener('click', applyFilter);
  $('#fcsv').addEventListener('click', () => download(`biomolex_saringan_${today()}.csv`, toCsv(filterRows(), [
    { label: 'identifier', get: (r) => r.id }, { label: 'name', get: (r) => r.name },
    { label: 'pIC50_pred', get: (r) => r.pic50 }, { label: 'IC50_pred_nM', get: (r) => r.ic50 },
    { label: 'max_tanimoto_to_train', get: (r) => r.sim }, { label: 'confidence', get: (r) => r.conf },
    { label: 'organisms', get: (r) => r.org }, { label: 'smiles', get: (r) => r.smiles }])));
  applyFilter();
}

function filterRows() {
  const min = parseFloat(String($('#f1').value).replace(',', '.')) || 0;
  const c = $('#f2').value;
  const q = $('#f3').value.trim().toLowerCase();
  return S.explorer.filter((r) => r.pic50 >= min && (!c || r.conf === c)
    && (!q || r.org.toLowerCase().includes(q) || r.name.toLowerCase().includes(q) || r.klass.toLowerCase().includes(q)))
    .sort((a, b) => b.pic50 - a.pic50);
}

function applyFilter() {
  const f = filterRows();
  const top = f.slice(0, 200);
  $('#fout').innerHTML = `
    <div style="padding:0 22px 14px" class="pills">
      ${pill('brand', `${int(f.length)} senyawa lolos saringan`)}
      ${f.length > 200 ? pill('', 'menampilkan 200 teratas') : ''}
    </div>
    ${f.length ? `<div style="padding:0 22px 12px">${C.histogram({ values: f.slice(0, 20000).map((r) => r.pic50), bins: 26, width: 820, height: 170, xLabel: 'pIC₅₀ senyawa yang lolos saringan' })}</div>
    <div class="t-wrap"><table>
      <thead><tr><th>ID</th><th>Nama</th><th class="num">pIC₅₀</th><th class="num">IC₅₀ (nM)</th>
      <th class="num">Kemiripan</th><th>Kepercayaan</th><th>Organisme</th></tr></thead>
      <tbody>${top.map((r) => {
        const tone = r.conf === 'tinggi' ? 'good' : r.conf === 'sedang' ? 'warning' : 'serious';
        return `<tr ${r.smiles ? `data-analyse="${esc(r.smiles)}" style="cursor:pointer"` : ''}>
          <td class="mono" style="font-size:12px">${esc(r.id)}</td>
          <td>${esc(r.name.length > 44 ? `${r.name.slice(0, 44)}…` : r.name)}</td>
          <td class="num" style="font-weight:750">${nf(r.pic50)}</td>
          <td class="num">${nf(r.ic50, 1)}</td><td class="num">${nf(r.sim)}</td>
          <td>${pill(tone, r.conf || '-')}</td>
          <td style="font-style:italic;color:var(--ink-2)">${esc(r.org.split('|').slice(0, 2).join(' | '))}</td></tr>`;
      }).join('')}</tbody></table></div>` : '<div class="t-empty">Tidak ada senyawa yang memenuhi saringan.</div>'}`;
}

/* ================================================================= MODEL */

function renderModel() {
  const m = S.metrics;
  const ad = m?.applicability_domain || [];
  const p2 = m?.project_sglt2 || null;
  const scatter = S.testPreds
    ? C.scatter({ x: S.testPreds.experimental, y: S.testPreds.predicted, sim: S.testPreds.max_tanimoto,
        width: 440, height: 400, xLabel: 'Hasil uji laboratorium (pIC₅₀)', yLabel: 'Tebakan model (pIC₅₀)' })
    : '';

  $('#v-model').innerHTML = `
    <div class="section-head" style="margin-top:22px">
      <h2>Seberapa bagus modelnya?</h2>
      <p>Semua angka di halaman ini dihitung dari data uji yang <b>tidak pernah dilihat model saat belajar</b>,
         dan kerangka strukturnya dipisah total dari data latih.</p>
    </div>

    <div class="card card--brand">
      <div class="grid-2" style="gap:24px;align-items:center">
        <div>
          <div class="pills" style="margin-bottom:12px">
            ${pill('brand', 'Multi-FP + MinMax-SVR', 'atom')}
            ${pill('good', S.backend.available ? 'Project-SGLT2 Python aktif' : 'model asli (WASM fallback)', 'check')}
          </div>
          <div class="kpi-row">
            <div><div class="kpi__label">R² data uji</div><div class="kpi__value">${nf(m?.test_web?.R2 ?? 0.731)}</div><div class="kpi__sub">makin dekat 1 makin baik</div></div>
            <div><div class="kpi__label">Rata-rata meleset</div><div class="kpi__value">${nf(m?.test_web?.MAE ?? 0.449)}</div><div class="kpi__sub">satuan pIC₅₀ (MAE)</div></div>
            <div><div class="kpi__label">RMSE</div><div class="kpi__value">${nf(m?.test_web?.RMSE ?? 0.606)}</div><div class="kpi__sub">CI 95%: ${nf(m?.rmse_ci95?.[0] ?? 0.535)}–${nf(m?.rmse_ci95?.[1] ?? 0.676)}</div></div>
            <div><div class="kpi__label">Senyawa dipelajari</div><div class="kpi__value">${int(m?.dataset?.n_compounds ?? 1284)}</div><div class="kpi__sub">${int(m?.dataset?.n_train ?? 1028)} latih / ${int(m?.dataset?.n_test ?? 256)} uji</div></div>
          </div>
        </div>
        <div class="note note--info"><span class="note__ic">${icon('info')}</span><div>
          <b>Apa artinya RMSE ${nf(m?.test_web?.RMSE ?? 0.606)}?</b> Rata-rata tebakan model meleset sekitar
          ${nf(m?.test_web?.RMSE ?? 0.606)} satuan pIC₅₀. Karena pIC₅₀ memakai skala logaritma, itu setara
          ketidakpastian sekitar <b>4 kali lipat</b> pada IC₅₀ (10<sup>0,61</sup> ≈ 4). Karena itu BioMoleX
          selalu menampilkan rentang, bukan satu angka pasti.
        </div></div>
      </div>
    </div>

    <div class="grid-2" style="margin-top:18px">
      ${scatter ? `<div class="card">
        <div class="card__head"><span class="card__ic">${icon('target')}</span>
          <div><div class="card__title">Tebakan model vs hasil laboratorium</div>
          <div class="card__sub">${int(S.testPreds.n)} senyawa uji · makin dekat garis merah makin tepat</div></div></div>
        ${scatter}
        <p class="muted" style="margin-top:8px">Warna titik menunjukkan tingkat kepercayaan:
        ungu = bisa dipegang, kuning = cukup, jingga = perlu hati-hati.</p>
      </div>` : ''}
      <div class="card">
        <div class="card__head"><span class="card__ic">${icon('shield')}</span>
          <div><div class="card__title">Model lebih tepat untuk molekul yang mirip</div>
          <div class="card__sub">inilah dasar label kepercayaan di setiap hasil</div></div></div>
        ${C.bars({
          rows: ad.map((b) => ({ label: `Kemiripan ${b.rentang} (n=${b.n})`, value: b.MAE, highlight: b.MAE < 0.45 })),
          width: 480, unit: 'MAE', valueFmt: (v) => nf(v, 3),
        })}
        <div class="note" style="margin-top:12px"><span class="note__ic">${icon('info')}</span><div>
          Galat hampir <b>dua kali lebih kecil</b> untuk senyawa yang mirip data latih. Karena itu setiap
          prediksi di BioMoleX selalu datang bersama nilai kemiripan dan labelnya — bukan angka telanjang.
        </div></div>
        <div class="t-wrap" style="margin-top:12px"><table>
          <thead><tr><th>Kemiripan</th><th class="num">Jumlah</th><th class="num">MAE</th><th class="num">RMSE</th></tr></thead>
          <tbody>${ad.map((b) => `<tr><td>${esc(b.rentang)}</td><td class="num">${b.n}</td>
            <td class="num">${nf(b.MAE, 3)}</td><td class="num">${nf(b.RMSE, 3)}</td></tr>`).join('')}</tbody>
        </table></div>
      </div>
    </div>

    ${p2 ? `
    <div class="section-head">
      <h2>Perbandingan Model &amp; Ablasi Fitur (Project-SGLT2)</h2>
      <p>Seluruh eksperimen pembandingan model, ablasi 18 kombinasi fitur × algoritma, dan uji 5-seed scaffold split dari riset Project-SGLT2.</p>
    </div>

    <div class="card">
      <div class="card__head"><span class="card__ic">${icon('chart')}</span>
        <div><div class="card__title">Perbandingan 6 model pada data uji (scaffold split, seed 42, n=256)</div>
        <div class="card__sub">Semakin kecil RMSE semakin akurat · garis tipis menunjukkan interval kepercayaan 95%</div></div></div>
      <div class="grid-2" style="gap:20px;align-items:center">
        <div>
          ${C.bars({
            rows: p2.model_comparison.map((r) => ({
              label: r.is_primary ? 'Multi-FP SVR (Final)' : r.model,
              value: r.RMSE,
              ci_low: r.ci_low,
              ci_high: r.ci_high,
              highlight: r.is_primary,
              color: r.is_primary ? 'var(--s1)' : 'var(--s3)',
              note: `${r.features} · R²=${nf(r.R2, 3)} · MAE=${nf(r.MAE, 3)}`,
            })),
            width: 500, unit: 'RMSE', valueFmt: (v) => nf(v, 3), showCI: true,
          })}
        </div>
        <div class="t-wrap">
          <table>
            <thead><tr><th>Model</th><th>Fitur</th><th class="num">R²</th><th class="num">MAE</th><th class="num">RMSE</th></tr></thead>
            <tbody>${p2.model_comparison.map((r) => `
              <tr>
                <td>${r.is_primary ? `<b>${esc(r.model)}</b> ${pill('brand', 'Utama')}` : esc(r.model)}</td>
                <td>${esc(r.features)}</td>
                <td class="num">${nf(r.R2, 3)}</td>
                <td class="num">${nf(r.MAE, 3)}</td>
                <td class="num"><b>${nf(r.RMSE, 3)}</b></td>
              </tr>`).join('')}</tbody>
          </table>
        </div>
      </div>
    </div>

    <div class="grid-2" style="margin-top:18px">
      <div class="card">
        <div class="card__head"><span class="card__ic">${icon('layers')}</span>
          <div><div class="card__title">Ablasi 18 kombinasi fitur × algoritma (5-Fold CV)</div>
          <div class="card__sub">diurutkan dari RMSE terendah</div></div></div>
        <div class="t-wrap" style="max-height:360px">
          <table>
            <thead><tr><th>#</th><th>Fitur</th><th>Algoritma</th><th class="num">R²</th><th class="num">MAE</th><th class="num">RMSE</th></tr></thead>
            <tbody>${p2.ablation_cv.map((r) => `
              <tr>
                <td class="num">${r.rank}</td>
                <td>${r.rank === 1 ? `<b>${esc(r.features)}</b>` : esc(r.features)}</td>
                <td>${r.rank === 1 ? `<b>${esc(r.model)}</b>` : esc(r.model)}</td>
                <td class="num">${nf(r.R2, 3)}</td>
                <td class="num">${nf(r.MAE, 3)}</td>
                <td class="num">${r.rank === 1 ? `<b>${nf(r.RMSE, 3)}</b>` : nf(r.RMSE, 3)}</td>
              </tr>`).join('')}</tbody>
          </table>
        </div>
      </div>

      <div class="card">
        <div class="card__head"><span class="card__ic">${icon('shield')}</span>
          <div><div class="card__title">Uji ketangguhan 5-seed scaffold split (seed 42–46)</div>
          <div class="card__sub">Baseline Morgan-bit SVR vs Final Multi-FP SVR</div></div></div>
        <div class="t-wrap">
          <table>
            <thead><tr><th>Seed</th><th>Konfigurasi</th><th class="num">R²</th><th class="num">MAE</th><th class="num">RMSE</th></tr></thead>
            <tbody>${p2.multiseed.rows.map((r) => `
              <tr>
                <td class="num">${r.seed}</td>
                <td>${r.config === 'Final' ? `<b>Multi-FP SVR (Final)</b>` : 'Baseline (Morgan-bit SVR)'}</td>
                <td class="num">${nf(r.R2, 3)}</td>
                <td class="num">${nf(r.MAE, 3)}</td>
                <td class="num">${nf(r.RMSE, 3)}</td>
              </tr>`).join('')}</tbody>
          </table>
        </div>
        <div class="note" style="margin-top:12px"><span class="note__ic">${icon('info')}</span><div>
          Rata-rata 5 seed — <b>Final:</b> R² ${nf(p2.multiseed.summary.final.R2_mean, 3)} ± ${nf(p2.multiseed.summary.final.R2_sd, 3)}, RMSE ${nf(p2.multiseed.summary.final.RMSE_mean, 3)} ± ${nf(p2.multiseed.summary.final.RMSE_sd, 3)} ·
          <b>Baseline:</b> R² ${nf(p2.multiseed.summary.baseline.R2_mean, 3)}, RMSE ${nf(p2.multiseed.summary.baseline.RMSE_mean, 3)}.
        </div></div>
      </div>
    </div>` : ''}

    <div class="section-head"><h2>Bagaimana modelnya dibuat</h2></div>
    <div class="grid-3">
      ${[['Data dibersihkan', `${int(m?.dataset?.n_raw_rows ?? 2323)} baris ChEMBL disaring jadi ${int(m?.dataset?.n_compounds ?? 1284)} senyawa unik: hanya nilai pasti (bukan "<" atau ">"), satuan nM, pada SGLT2 manusia. Pengukuran ganda digabung memakai nilai tengah.`],
        ['Struktur diseragamkan', 'RDKit membersihkan struktur, membuang garam, menetralkan muatan, dan mempertahankan arah ruang (stereokimia).'],
        ['Diubah jadi angka', `Tiap molekul diterjemahkan menjadi ${int(chem.N_FEATURES)} ciri: Morgan, AtomPair, TopologicalTorsion, dan MACCS.`],
        ['Dibagi secara jujur', `Pembagian Bemis–Murcko: ${int(m?.dataset?.n_scaffolds ?? 392)} kerangka struktur dipisah total, sehingga kerangka yang sama tidak pernah muncul di dua sisi. Pembagian acak akan membuat nilai akurasi terlihat bagus secara palsu.`],
        ['Model dipilih lewat uji', 'Validasi silang 5 lipatan membandingkan 18 kombinasi ciri × algoritma. Pemenangnya: Multi-FP + MinMax-SVR.'],
        ['Dijalankan di peramban', 'Model diekspor menjadi daftar senyawa penopang dan koefisiennya, lalu rumusnya dihitung ulang di JavaScript. Hasilnya identik dengan di Python.']]
        .map(([t, d], i) => `<div class="card">
          <div class="card__head">
            <span class="card__ic" style="font-weight:800;font-size:15px">${i + 1}</span>
            <div class="card__title">${esc(t)}</div></div>
          <p class="muted" style="margin:0">${esc(d)}</p></div>`).join('')}
    </div>

    <div class="section-head"><h2>Yang BioMoleX tidak klaim</h2>
      <p>Ini bagian yang paling sering ditanyakan juri. Jawabannya kami tulis terbuka.</p></div>
    <div class="card">
      <div class="t-wrap"><table>
        <thead><tr><th>Layanan</th><th>Untuk apa</th><th>Bisa otomatis?</th><th>Yang dilakukan BioMoleX</th></tr></thead>
        <tbody>
          <tr><td><b>SwissADME</b></td><td>Profil ADME, BOILED-Egg</td><td>${pill('warning', 'tidak ada API publik')}</td>
            <td>Menghitung sendiri parameter yang aturannya terbuka (Lipinski, Ghose, Veber, Egan, Muegge, ruang WLOGP–TPSA) + tautan verifikasi.</td></tr>
          <tr><td><b>ProTox 3.0</b></td><td>LD50, kelas toksisitas</td><td>${pill('warning', 'tidak ada API publik')}</td>
            <td>Mencari ${ALERTS.length} pola gugus bermasalah dan memetakannya ke endpoint. <b>Tidak</b> mengarang nilai LD50.</td></tr>
          <tr><td><b>ADMETlab 3.0</b></td><td>Prediksi ADMET machine learning</td><td>${pill('warning', 'terhalang CORS')}</td>
            <td>Disediakan tautan; bila perlu otomatis, panggil dari notebook lalu unggah hasilnya.</td></tr>
          <tr><td><b>IBFI</b></td><td>Sumber tumbuhan Indonesia</td><td>${S.backend.available ? pill('good', 'aktif via backend') : pill('warning', 'indeks lokal + tautan')}</td>
            <td>Indeks InChIKey lengkap (${S.plants?.ibfiSize ? `${int(S.plants.ibfiSize)} senyawa IBFI` : ''}${S.plants ? ` + ${S.plants.size} kurasi lokal/${S.plants.speciesCount} spesies` : ''})${S.backend.available ? ', plus pengambilan daftar spesies langsung dari IBFI.' : '.'}</td></tr>
          <tr><td><b>ChEMBL</b></td><td>Data latih</td><td>${pill('good', 'sudah dipakai')}</td>
            <td>${int(m?.dataset?.n_raw_rows ?? 2323)} baris diproses jadi model yang berjalan di halaman ini.</td></tr>
        </tbody>
      </table></div>
    </div>

    <div class="section-head"><h2>Batasan yang kami akui</h2></div>
    <div class="card">
      <ol style="margin:0;padding-left:22px;font-size:14px;color:var(--ink-2);line-height:1.75">
        <li>Model hanya membaca struktur 2D. Ia tidak memodelkan bentuk 3D protein maupun cara molekul menempel.</li>
        <li>Rata-rata meleset ${nf(m?.test_web?.RMSE ?? 0.606)} satuan pIC₅₀ — setara ketidakpastian sekitar 4 kali lipat pada IC₅₀.</li>
        <li>Data latih didominasi turunan C-aril glukosida, sehingga prediksi untuk golongan kimia yang jauh berbeda kurang bisa dipercaya.</li>
        <li>Profil ADMET dan tanda bahaya berbasis aturan dan pola substruktur, bukan model ADMET terlatih.</li>
        <li>Tampilan 3D tersedia untuk senyawa pilihan yang konformernya sudah dihitung; struktur 2D selalu tersedia dan itulah yang dipakai menghitung.</li>
        <li>Prediksi komputasi tidak menggantikan uji in vitro maupun in vivo.</li>
      </ol>
    </div>

    <div class="grid-2" style="margin-top:18px">
      <div class="card">
        <div class="card__head"><span class="card__ic">${icon('book')}</span><div class="card__title">Sumber data</div></div>
        <div class="stack" style="gap:8px">
          <a class="link-row" href="https://www.ebi.ac.uk/chembl/explore/target/CHEMBL3884" target="_blank" rel="noopener noreferrer">${icon('external')}<b>ChEMBL — target SGLT2</b><span>data IC₅₀ untuk melatih model</span></a>
          <a class="link-row" href="https://coconut.naturalproducts.net/" target="_blank" rel="noopener noreferrer">${icon('external')}<b>COCONUT 2.0</b><span>database senyawa bahan alam</span></a>
          <a class="link-row" href="https://ibfi.ibios.org/" target="_blank" rel="noopener noreferrer">${icon('external')}<b>IBFI</b><span>indeks tumbuhan obat Indonesia</span></a>
        </div>
      </div>
      <div class="card">
        <div class="card__head"><span class="card__ic">${icon('book')}</span><div class="card__title">Metode yang dirujuk</div></div>
        <ul style="margin:0;padding-left:20px;font-size:13.5px;color:var(--ink-2);line-height:1.7">
          <li>Morgan fingerprint / ECFP — Rogers &amp; Hahn (2010)</li>
          <li>Pembagian berbasis kerangka — Bemis &amp; Murcko (1996)</li>
          <li>Aturan mirip-obat — Lipinski (1997), Ghose (1999), Egan (2000), Muegge (2001), Veber (2002)</li>
          <li>Perkiraan kelarutan ESOL — Delaney (2004)</li>
          <li>Peringatan substruktur — Brenk dkk. (2008); PAINS — Baell &amp; Holloway (2010)</li>
          <li>BOILED-Egg — Daina &amp; Zoete (2016); SwissADME — Daina dkk. (2017)</li>
        </ul>
      </div>
    </div>`;
}

boot();
