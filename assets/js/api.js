/**
 * api.js — klien opsional untuk backend Python Project-SGLT2 (Flask / Railway)
 *
 * Jika backend aktif (mis. lewat `python server.py` di lokal atau di Railway),
 * BioMoleX memanggil model eksak Project-SGLT2 (Multi-FP count + chirality
 * MinMax-SVR + 4 model pembanding, konformer 3D real-time, dan API IBFI).
 * Jika backend tidak aktif (mis. deploy statis di Vercel / mode luring),
 * aplikasi otomatis berjalan memakai mesin RDKit WebAssembly di peramban.
 */

const STORAGE_KEY = 'biomolex-api-url';

const state = {
  available: false,
  baseUrl: '',
  health: null,
  disabled: false,
};

function normalizeBase(url) {
  return String(url || '').trim().replace(/\/+$/, '');
}

async function fetchJsonWithTimeout(url, options = {}, timeoutMs = 2000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: ctrl.signal });
    const data = await res.json().catch(() => null);
    return { ok: res.ok, status: res.status, data };
  } finally {
    clearTimeout(timer);
  }
}

function candidateBases() {
  try {
    const params = new URLSearchParams(location.search);
    const paramApi = params.get('api');
    if (paramApi !== null) {
      if (paramApi === 'off' || paramApi === 'none') {
        localStorage.removeItem(STORAGE_KEY);
        state.disabled = true;
        return [];
      }
      const clean = normalizeBase(paramApi);
      if (clean) localStorage.setItem(STORAGE_KEY, clean);
    }
  } catch (_) { /* noop */ }

  const list = [];
  const pushUnique = (u) => {
    const norm = u === '' ? '' : normalizeBase(u);
    if (!list.includes(norm)) list.push(norm);
  };

  if (typeof window !== 'undefined' && window.BIOMOLEX_API_URL) {
    pushUnique(window.BIOMOLEX_API_URL);
  }
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) pushUnique(saved);
  } catch (_) { /* noop */ }

  if (typeof location !== 'undefined' && location.protocol.startsWith('http')) {
    pushUnique('');
    if ((location.hostname === 'localhost' || location.hostname === '127.0.0.1') && location.port !== '5000') {
      pushUnique('http://127.0.0.1:5000');
    }
  }
  return list;
}

export async function initBackend() {
  state.available = false;
  state.health = null;
  state.baseUrl = '';
  state.disabled = false;

  const candidates = candidateBases();
  if (state.disabled || !candidates.length) return { ...state };

  for (const base of candidates) {
    try {
      const { ok, data } = await fetchJsonWithTimeout(`${base}/api/health`, { cache: 'no-cache' }, 1800);
      if (ok && data?.ok) {
        state.available = true;
        state.baseUrl = base;
        state.health = data;
        return { ...state };
      }
    } catch (_) { /* coba kandidat berikutnya */ }
  }
  return { ...state };
}

export function backendState() {
  return { ...state };
}

export async function predictViaApi(smiles, { include_3d = true, include_ibfi = true, include_chem = false } = {}) {
  if (!state.available) throw new Error('Backend tidak aktif');
  const { ok, status, data } = await fetchJsonWithTimeout(
    `${state.baseUrl}/api/predict`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ smiles, include_3d, include_ibfi, include_chem }),
    },
    12000,
  );
  if (!ok || !data?.ok) {
    const err = new Error(data?.error || `HTTP ${status}`);
    err.status = status;
    throw err;
  }
  return data;
}

export async function predictBatchViaApi(items, { include_chem = false } = {}) {
  if (!state.available) throw new Error('Backend tidak aktif');
  const { ok, status, data } = await fetchJsonWithTimeout(
    `${state.baseUrl}/api/predict/batch`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items, include_chem }),
    },
    60000,
  );
  if (!ok || !data?.ok) {
    const err = new Error(data?.error || `HTTP ${status}`);
    err.status = status;
    throw err;
  }
  return data;
}
