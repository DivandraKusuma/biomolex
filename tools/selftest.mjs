/**
 * selftest.mjs — pengujian mandiri logika BioMoleX di Node (tanpa peramban)
 *
 * Jalankan dari folder aplikasi:
 *     node tools/selftest.mjs
 *
 * Yang diperiksa:
 *   1. Kontrak fitur Python <-> JavaScript tetap sama (6311 bit).
 *   2. Setiap pola SMARTS tanda bahaya benar-benar menyala pada senyawa ujinya.
 *   3. Deskriptor dan aturan mirip-obat memberi angka yang benar untuk senyawa dikenal.
 *   4. SMILES tidak valid ditolak, bukan menghasilkan prediksi palsu.
 *   5. Model memprediksi senyawa yang ADA di data latih mendekati nilai percobaannya.
 *   6. Semua berkas data bisa dibaca dan InChIKey-nya konsisten.
 */

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..');

const initRDKit = require(join(root, 'assets/vendor/RDKit_minimal.js'));
globalThis.__RDKIT__ = await initRDKit();

const chem = await import('../assets/js/chem.js');
const { Sglt2Model, formatIC50 } = await import('../assets/js/model.js');
const { computeAdmet } = await import('../assets/js/admet.js');
const { computeTox, ALERTS } = await import('../assets/js/tox.js');
await chem.initChem();

let pass = 0; let fail = 0;
const ok = (cond, label, extra = '') => {
  if (cond) { pass += 1; console.log(`  ✓ ${label}`); } else { fail += 1; console.log(`  ✗ ${label} ${extra}`); }
};
const read = (p) => JSON.parse(readFileSync(join(root, p), 'utf8'));

/* ------------------------------------------------------ 1. kontrak fitur */

console.log('\n[1] Kontrak fitur Python <-> JavaScript');
const model = new Sglt2Model(read('data/model.json'));
ok(model.spec.feature_spec.n_features === chem.N_FEATURES,
  `jumlah ciri cocok: model.json ${model.spec.feature_spec.n_features} = chem.js ${chem.N_FEATURES}`);
ok(model.spec.feature_spec.binary === true && model.spec.feature_spec.include_chirality === false,
  'fingerprint biner tanpa chirality (sesuai kemampuan RDKit WebAssembly)');
ok(model.kind === 'minmax_svr' && !model.isDemo, `model asli dimuat: ${model.label}`);
ok(model.sv.length > 0 && model.sv.length === model.dual.length,
  `${model.sv.length} senyawa penopang, jumlah koefisien cocok`);

/* ------------------------------------------------------- 2. pola SMARTS */

console.log('\n[2] Pola SMARTS tanda bahaya');
const PROBE = {
  nitroaro: 'O=[N+]([O-])c1ccccc1', nitroali: 'CC[N+](=O)[O-]', anilin: 'Nc1ccccc1',
  nnitroso: 'CN(C)N=O', azo: 'c1ccccc1N=Nc1ccccc1', hidrazin: 'NNc1ccccc1',
  hidroksilamin: 'CNO', epoksida: 'C1CO1', aziridin: 'C1CN1', aldehid: 'CC=O',
  michael: 'C=CC(=O)C', kuinon: 'O=C1C=CC(=O)C=C1', 'kuinon-o': 'O=C1C(=O)C=CC=C1',
  katekol: 'Oc1ccccc1O', hidrokuinon: 'Oc1ccc(O)cc1', furan: 'c1ccoc1', tiofen: 'c1ccsc1',
  alkilhalida: 'CCCl', asilhalida: 'CC(=O)Cl', isosianat: 'CN=C=O', sulfonilhalida: 'CS(=O)(=O)Cl',
  tiourea: 'NC(=S)N', azida: 'CN=[N+]=[N-]', peroksida: 'COOC', betalaktam: 'O=C1CCN1',
  pah: 'c1ccc2cc3ccccc3cc2c1', fenantren: 'c1ccc2c(c1)ccc1ccccc12',
  organofosfat: 'COP(=O)(OC)OC', rodanin: 'O=C1CSC(=S)N1', enonpanjang: 'C=CC=CC(=O)C',
};
let bad = 0;
for (const a of ALERTS) {
  const probe = PROBE[a.key];
  if (!probe) { console.log(`  ! belum ada senyawa uji untuk "${a.key}"`); bad += 1; continue; }
  const p = chem.readSmiles(probe);
  if (!p.ok) { console.log(`  ✗ senyawa uji "${probe}" tidak valid (${a.key})`); bad += 1; continue; }
  if (!computeTox(p).alerts.some((x) => x.key === a.key)) {
    console.log(`  ✗ pola "${a.key}" tidak menyala pada ${probe}`); bad += 1;
  }
  chem.release(p);
}
ok(bad === 0, `${ALERTS.length} pola menyala pada senyawa ujinya`, `(${bad} bermasalah)`);

const ibu = chem.readSmiles('CC(C)Cc1ccc(cc1)C(C)C(=O)O');
const ibuTox = computeTox(ibu);
ok(ibuTox.nAlerts === 0, 'ibuprofen tidak memunculkan tanda bahaya palsu',
  `(muncul: ${ibuTox.alerts.map((a) => a.name).join(', ')})`);
chem.release(ibu);

/* ----------------------------------------- 3. deskriptor & aturan obat */

console.log('\n[3] Deskriptor dan aturan mirip-obat');
const CASES = [
  { n: 'Phlorizin', s: 'OC[C@H]1O[C@@H](Oc2cc(O)cc(O)c2C(=O)CCc2ccc(O)cc2)[C@H](O)[C@@H](O)[C@@H]1O', mw: 436.41, key: 'IOUVKUPGCMBWBT-QNDFHXLGSA-N', lip: true },
  { n: 'Dapagliflozin', s: 'CCOc1ccc(Cc2cc([C@@H]3O[C@H](CO)[C@@H](O)[C@H](O)[C@H]3O)ccc2Cl)cc1', mw: 408.88, key: 'JVHXJTBJCFBINQ-ADAARDCZSA-N', lip: true },
  { n: 'Empagliflozin', s: 'OC[C@H]1O[C@@H](c2ccc(Cl)c(Cc3ccc(O[C@H]4CCOC4)cc3)c2)[C@H](O)[C@@H](O)[C@@H]1O', mw: 450.92, key: 'OBWASQILIWPZMG-QZMOQZSNSA-N', lip: true },
  { n: 'Kuersetin', s: 'O=c1c(O)c(-c2ccc(O)c(O)c2)oc2cc(O)cc(O)c12', mw: 302.24, key: 'REFJWTPEDVJJIY-UHFFFAOYSA-N', lip: true },
  { n: 'Kafeina', s: 'Cn1cnc2c1c(=O)n(C)c(=O)n2C', mw: 194.19, key: 'RYYVLZVUVIJVGH-UHFFFAOYSA-N', lip: true },
];
for (const c of CASES) {
  const p = chem.readSmiles(c.s);
  if (!p.ok) { ok(false, `${c.n}: SMILES valid`, p.error); continue; }
  const a = computeAdmet(p);
  ok(Math.abs(p.descriptors.mw - c.mw) < 1.0, `${c.n}: MW ${p.descriptors.mw.toFixed(2)} ≈ ${c.mw}`);
  ok(p.inchikey === c.key, `${c.n}: InChIKey cocok dengan literatur (${p.inchikey})`);
  ok(a.rules[0].pass === c.lip, `${c.n}: Lipinski ${a.rules[0].pass ? 'lolos' : 'belum'} (diharapkan ${c.lip ? 'lolos' : 'belum'})`);
  ok(p.fp.all.length > 0 && p.fp.all.every((b) => b >= 0 && b < chem.N_FEATURES),
    `${c.n}: ${p.fp.all.length} bit aktif, semua di dalam rentang`);
  chem.release(p);
}

console.log('\n[4] SMILES tidak valid harus ditolak');
for (const b of ['C1CCCC', 'xyz', '', 'C(((', 'c1ccccc']) {
  const p = chem.readSmiles(b);
  ok(!p.ok, `"${b}" ditolak → ${p.error || 'TIDAK DITOLAK'}`);
  if (p.ok) chem.release(p);
}

/* --------------------------------------------------- 5. mutu prediksi */

console.log('\n[5] Mutu prediksi pada senyawa yang ada di data latih');
const refs = model.ref;
const errs = []; let simBad = 0;
for (let i = 0; i < refs.smiles.length; i += 23) {            // ambil contoh tersebar
  const p = chem.readSmiles(refs.smiles[i]);
  if (!p.ok) continue;
  const pr = model.predict(p.fp);
  errs.push(Math.abs(pr.pic50 - refs.pic50[i]));
  if (pr.similarity < 0.999) simBad += 1;
  chem.release(p);
}
errs.sort((a, b) => a - b);
const median = errs[Math.floor(errs.length / 2)];
ok(simBad === 0, `${errs.length} senyawa latih dikenali persis (kemiripan 1,00)`, `(${simBad} tidak)`);
// SVR memakai galat epsilon-insensitive, jadi beberapa titik latih memang tidak
// dipaksa pas. Yang diperiksa di sini adalah nilai tengahnya, bukan kasus terburuk.
ok(median < 0.4, `selisih tengah pada data latih ${median.toFixed(3)} satuan pIC50`);

const phl = chem.readSmiles(CASES[0].s);
const pr = model.predict(phl.fp);
ok(pr.similarity > 0.999, `Phlorizin dikenali persis di data latih (kemiripan ${pr.similarity.toFixed(3)})`);
ok(Math.abs(pr.pic50 - 7.33) < 0.5,
  `Phlorizin: prediksi pIC50 ${pr.pic50.toFixed(2)} vs hasil lab 7,33 → ${formatIC50(pr.ic50nM)}`);
ok(pr.ic50Low < 47.2 && pr.ic50High > 47.2,
  `rentang ketidakpastian (${formatIC50(pr.ic50High)} – ${formatIC50(pr.ic50Low)}) memuat nilai lab 47,2 nM`);
chem.release(phl);

const caf = chem.readSmiles(CASES[4].s);
const pc = model.predict(caf.fp);
ok(pc.pic50 < 7, `Kafeina tidak diklaim kuat: pIC50 ${pc.pic50.toFixed(2)} (${formatIC50(pc.ic50nM)})`);
chem.release(caf);

/* ------------------------------------------------- 6. keutuhan berkas */

console.log('\n[6] Keutuhan berkas data');
const metrics = read('data/metrics.json');
ok(metrics.dataset.n_compounds === model.nReference,
  `metrics.json dan model.json sepakat: ${metrics.dataset.n_compounds} senyawa`);
ok(metrics.dataset.n_train + metrics.dataset.n_test === metrics.dataset.n_compounds,
  `pembagian data konsisten: ${metrics.dataset.n_train} + ${metrics.dataset.n_test}`);
ok(metrics.test_web.R2 > 0.6, `R2 data uji ${metrics.test_web.R2} masuk akal`);

const m3d = read('data/molecules3d.json');
ok(Object.keys(m3d.molecules).length >= 10, `${Object.keys(m3d.molecules).length} molekul 3D tersedia`);
let geomBad = 0;
for (const [k, v] of Object.entries(m3d.molecules)) {
  if (!v.atoms?.length || !v.bonds?.length) { geomBad += 1; continue; }
  if (v.bonds.some((b) => b.a >= v.atoms.length || b.b >= v.atoms.length)) geomBad += 1;
  if (v.atoms.some((a) => a.p.length !== 3 || a.p.some((x) => !Number.isFinite(x)))) geomBad += 1;
  const p = chem.readSmiles(v.smiles);
  if (!p.ok || p.inchikey !== v.inchikey) geomBad += 1;
  if (p.ok) chem.release(p);
}
ok(geomBad === 0, 'semua geometri 3D utuh dan InChIKey-nya cocok dengan SMILES', `(${geomBad} bermasalah)`);

const plants = read('data/plants_id.json');
let keyBad = 0;
for (const [key, rec] of Object.entries(plants.entries)) {
  const p = chem.readSmiles(rec.smiles);
  if (!p.ok || p.inchikey !== key) keyBad += 1;
  if (p.ok) chem.release(p);
}
ok(keyBad === 0, `${Object.keys(plants.entries).length} senyawa indeks tumbuhan konsisten`, `(${keyBad} tidak cocok)`);

const tp = read('data/test_predictions.json');
ok(tp.experimental.length === tp.predicted.length && tp.n === tp.experimental.length,
  `grafik validasi: ${tp.n} titik lengkap`);

console.log(`\n${'─'.repeat(58)}`);
console.log(`Hasil: ${pass} lulus, ${fail} gagal`);
process.exit(fail ? 1 : 0);
