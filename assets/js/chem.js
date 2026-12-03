/**
 * chem.js — lapisan kimia NusaScreen (berjalan penuh di browser)
 *
 * Wraps RDKit WebAssembly (MinimalLib) for SMILES validation and standardisation,
 * deskriptor fisikokimia, fingerprint, InChIKey, gambar struktur 2D, dan pencarian
 * substruktur SMARTS.
 *
 * FEATURE CONTRACT (must match tools/export_model_to_web.py):
 *   Multi-FP(web) = Morgan(r=2, 2048) + AtomPair(2048) + TopologicalTorsion(2048) + MACCS(167)
 *                 = 6311 bit, BINER, includeChirality = false
 * RDKit-JS bit indices were verified identical to RDKit-Python under this configuration.
 */

export const FEATURE_BLOCKS = [
  { name: 'morgan', size: 2048, offset: 0 },
  { name: 'atompair', size: 2048, offset: 2048 },
  { name: 'topologicaltorsion', size: 2048, offset: 4096 },
  { name: 'maccs', size: 167, offset: 6144 },
];
export const N_FEATURES = 6311;

let RDKit = null;
let loading = null;

/**
 * Memuat RDKit WASM satu kali.
 * If `globalThis.__RDKIT__` is already set (the Node test script does this, as does
 * a page that loaded RDKit earlier), that instance is used as it stands.
 */
export function isChemReady() {
  return Boolean(RDKit);
}

export function initChem() {
  if (RDKit) return Promise.resolve(RDKit);
  if (globalThis.__RDKIT__) {
    RDKit = globalThis.__RDKIT__;
    return Promise.resolve(RDKit);
  }
  if (typeof WebAssembly === 'undefined') {
    return Promise.reject(new Error('WebAssembly tidak tersedia di peramban ini'));
  }
  if (loading) return loading;
  loading = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'assets/vendor/RDKit_minimal.js';
    script.onload = () => {
      window
        .initRDKitModule({ locateFile: () => 'assets/vendor/RDKit_minimal.wasm' })
        .then((mod) => {
          RDKit = mod;
          try { RDKit.prefer_coordgen(true); } catch (_) { /* opsional */ }
          resolve(RDKit);
        })
        .catch(reject);
    };
    script.onerror = () => reject(new Error('Could not load assets/vendor/RDKit_minimal.js'));
    document.head.appendChild(script);
  });
  return loading;
}

export function rdkitVersion() {
  return RDKit ? RDKit.version() : '-';
}

/* ----------------------------------------------------------------- utilitas */

const onBits = (bitstring) => {
  const out = [];
  for (let i = 0; i < bitstring.length; i += 1) if (bitstring[i] === '1') out.push(i);
  return out;
};

/** Gabungkan on-bit tiap blok menjadi indeks Multi-FP 6311 dimensi. */
function multiFpBits(mol) {
  const morgan = onBits(mol.get_morgan_fp(JSON.stringify({ radius: 2, nBits: 2048 })));
  const ap = onBits(mol.get_atom_pair_fp(JSON.stringify({ nBits: 2048 })));
  const tt = onBits(mol.get_topological_torsion_fp(JSON.stringify({ nBits: 2048 })));
  const maccs = onBits(mol.get_maccs_fp());
  const all = [
    ...morgan,
    ...ap.map((b) => b + 2048),
    ...tt.map((b) => b + 4096),
    ...maccs.map((b) => b + 6144),
  ];
  return { all, morgan, blocks: { morgan: morgan.length, atompair: ap.length, topologicaltorsion: tt.length, maccs: maccs.length } };
}

/* ------------------------------------------------------- cache query SMARTS */

const qmolCache = new Map();

function qmol(smarts) {
  if (qmolCache.has(smarts)) return qmolCache.get(smarts);
  let q = null;
  try {
    q = RDKit.get_qmol(smarts);
    if (q && !q.is_valid()) { q.delete(); q = null; }
  } catch (_) { q = null; }
  qmolCache.set(smarts, q);
  return q;
}

/**
 * Match a list of SMARTS patterns against one molecule.
 * @returns {Map<string, number>} smarts -> jumlah kecocokan
 */
export function matchSmarts(mol, smartsList) {
  const hits = new Map();
  for (const smarts of smartsList) {
    const q = qmol(smarts);
    if (!q) continue;
    try {
      const raw = mol.get_substruct_matches(q);
      const parsed = JSON.parse(raw || '{}');
      if (Array.isArray(parsed) && parsed.length) hits.set(smarts, parsed.length);
    } catch (_) { /* pola dilewati */ }
  }
  return hits;
}

/** The atoms one pattern matches, for highlighting in the drawing. */
export function matchAtoms(mol, smarts) {
  const q = qmol(smarts);
  if (!q) return [];
  try {
    const parsed = JSON.parse(mol.get_substruct_matches(q) || '{}');
    if (!Array.isArray(parsed)) return [];
    return [...new Set(parsed.flatMap((m) => m.atoms || []))];
  } catch (_) { return []; }
}

/* -------------------------------------------------------------- API molekul */

/**
 * Baca satu SMILES dan hitung semua turunannya.
 * Returns a plain object, free of WASM pointers, plus a function that draws it.
 */
export function readSmiles(input, opts = {}) {
  const smiles = String(input || '').trim();
  if (!smiles) return { ok: false, error: 'Empty SMILES', input: smiles };
  if (smiles.length > 600) return { ok: false, error: 'SMILES terlalu panjang (maksimum 600 karakter)', input: smiles };

  let mol = null;
  try {
    mol = RDKit.get_mol(smiles);
  } catch (e) {
    return { ok: false, error: 'RDKit could not read this SMILES', input: smiles };
  }
  if (!mol || !mol.is_valid()) {
    if (mol) mol.delete();
    return { ok: false, error: 'Not a valid SMILES string', input: smiles };
  }

  try {
    // standarisasi ringan: ambil fragmen terbesar (buang garam/counter-ion)
    let working = mol;
    let replaced = false;
    if (opts.largestFragment !== false) {
      const canon = mol.get_smiles();
      if (canon.includes('.')) {
        const parts = canon.split('.');
        const biggest = parts.reduce((a, b) => (b.length > a.length ? b : a), parts[0]);
        const frag = RDKit.get_mol(biggest);
        if (frag && frag.is_valid()) { working = frag; replaced = true; }
        else if (frag) frag.delete();
      }
    }

    const canonical = working.get_smiles();
    const desc = JSON.parse(working.get_descriptors());
    const fp = multiFpBits(working);

    let inchikey = '';
    try { inchikey = RDKit.get_inchikey_for_inchi(working.get_inchi()); } catch (_) { inchikey = ''; }

    // carbon count = heavy atoms minus heteroatoms, which the Muegge rule needs
    const numCarbon = Math.max(0, (desc.NumHeavyAtoms || 0) - (desc.NumHeteroatoms || 0));
    const result = {
      ok: true,
      input: smiles,
      canonical,
      inchikey,
      saltRemoved: replaced,
      descriptors: {
        mw: desc.amw,
        exactMw: desc.exactmw,
        logp: desc.CrippenClogP,          // Wildman-Crippen logP (WLOGP)
        mr: desc.CrippenMR,
        tpsa: desc.tpsa,
        hba: desc.NumHBA,
        hbd: desc.NumHBD,
        lipinskiHba: desc.lipinskiHBA,
        lipinskiHbd: desc.lipinskiHBD,
        rotb: desc.NumRotatableBonds,
        heavyAtoms: desc.NumHeavyAtoms,
        numAtoms: desc.NumAtoms,
        heteroatoms: desc.NumHeteroatoms,
        rings: desc.NumRings,
        aromaticRings: desc.NumAromaticRings,
        aliphaticRings: desc.NumAliphaticRings,
        saturatedRings: desc.NumSaturatedRings,
        heterocycles: desc.NumHeterocycles,
        spiro: desc.NumSpiroAtoms,
        bridgehead: desc.NumBridgeheadAtoms,
        stereocenters: desc.NumAtomStereoCenters,
        unspecifiedStereo: desc.NumUnspecifiedAtomStereoCenters,
        amideBonds: desc.NumAmideBonds,
        fractionCsp3: desc.FractionCSP3,
        labuteAsa: desc.labuteASA,
        carbons: numCarbon,
      },
      fp,
      _holder: { mol: working, extra: replaced ? mol : null },
    };
    return result;
  } catch (e) {
    try { mol.delete(); } catch (_) { /* noop */ }
    return { ok: false, error: `Could not process this molecule: ${e.message}`, input: smiles };
  }
}

/** Gambar struktur 2D sebagai SVG. */
export function drawSvg(parsed, { width = 420, height = 300, highlightAtoms = [], dark = true } = {}) {
  const mol = parsed?._holder?.mol;
  if (!mol) return '';
  const details = {
    width,
    height,
    backgroundColour: [0, 0, 0, 0],
    highlightColour: [0.98, 0.45, 0.19, 0.55],
    addStereoAnnotation: true,
    ...(dark
      ? {
          symbolColour: [0.94, 0.94, 0.94, 1],
          annotationColour: [0.61, 0.61, 0.61, 1],
          legendColour: [0.61, 0.61, 0.61, 1],
          atomColourPalette: {
            6: [0.88, 0.88, 0.88], 7: [0.35, 0.62, 0.95], 8: [0.95, 0.42, 0.42],
            9: [0.4, 0.85, 0.6], 16: [0.95, 0.78, 0.25], 17: [0.35, 0.85, 0.45],
            35: [0.85, 0.55, 0.3], 53: [0.75, 0.5, 0.9], 15: [0.95, 0.6, 0.25],
          },
        }
      : {}),
  };
  if (highlightAtoms.length) details.atoms = highlightAtoms;
  try {
    mol.set_new_coords(true);
    mol.normalize_depiction(1);
    mol.straighten_depiction(true);
    return mol.get_svg_with_highlights(JSON.stringify(details));
  } catch (_) {
    try { return mol.get_svg(width, height); } catch (__) { return ''; }
  }
}

/** Free the WASM memory. Must be called once a readSmiles result is finished with. */
export function release(parsed) {
  try { parsed?._holder?.mol?.delete(); } catch (_) { /* noop */ }
  try { parsed?._holder?.extra?.delete(); } catch (_) { /* noop */ }
  if (parsed?._holder) parsed._holder = null;
}

/** Run a function on a molecule, then free its memory automatically. */
export function withMolecule(smiles, fn) {
  const parsed = readSmiles(smiles);
  try { return fn(parsed); } finally { release(parsed); }
}
