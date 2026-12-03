/**
 * selftest.mjs — self-test for the BioMoleX logic, run in Node without a browser
 *
 * Run from the app folder:
 *     node tools/selftest.mjs
 *
 * What it checks:
 *   1. The Python to JavaScript feature contract still holds (6311 bits).
 *   2. Every structural-alert SMARTS fires on its own test compound.
 *   3. Descriptors and drug-likeness rules return the right numbers for known compounds.
 *   4. Invalid SMILES are rejected rather than scored.
 *   5. The model reproduces training compounds close to their measured values.
 *   6. Every data file parses and its InChIKeys are self-consistent.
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

console.log('\n[1] Python to JavaScript feature contract');
const model = new Sglt2Model(read('data/model.json'));
ok(model.spec.feature_spec.n_features === chem.N_FEATURES,
  `feature count matches: model.json ${model.spec.feature_spec.n_features} = chem.js ${chem.N_FEATURES}`);
ok(model.spec.feature_spec.binary === true && model.spec.feature_spec.include_chirality === false,
  'binary fingerprints without chirality, matching what RDKit WebAssembly can do');
ok(model.kind === 'minmax_svr' && !model.isDemo, `trained model loaded: ${model.label}`);
ok(model.sv.length > 0 && model.sv.length === model.dual.length,
  `${model.sv.length} support vectors, coefficient count matches`);

/* ------------------------------------------------------- 2. pola SMARTS */

console.log('\n[2] Structural-alert SMARTS patterns');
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
ok(bad === 0, `${ALERTS.length} patterns fire on their own test compounds`, `(${bad} broken)`);

const ibu = chem.readSmiles('CC(C)Cc1ccc(cc1)C(C)C(=O)O');
const ibuTox = computeTox(ibu);
ok(ibuTox.nAlerts === 0, 'ibuprofen raises no false alert',
  `(muncul: ${ibuTox.alerts.map((a) => a.name).join(', ')})`);
chem.release(ibu);

/* ----------------------------------------- 3. deskriptor & aturan obat */

console.log('\n[3] Descriptors and drug-likeness rules');
const CASES = [
  { n: 'Phlorizin', s: 'OC[C@H]1O[C@@H](Oc2cc(O)cc(O)c2C(=O)CCc2ccc(O)cc2)[C@H](O)[C@@H](O)[C@@H]1O', mw: 436.41, key: 'IOUVKUPGCMBWBT-QNDFHXLGSA-N', lip: true },
  { n: 'Dapagliflozin', s: 'CCOc1ccc(Cc2cc([C@@H]3O[C@H](CO)[C@@H](O)[C@H](O)[C@H]3O)ccc2Cl)cc1', mw: 408.88, key: 'JVHXJTBJCFBINQ-ADAARDCZSA-N', lip: true },
  { n: 'Empagliflozin', s: 'OC[C@H]1O[C@@H](c2ccc(Cl)c(Cc3ccc(O[C@H]4CCOC4)cc3)c2)[C@H](O)[C@@H](O)[C@@H]1O', mw: 450.92, key: 'OBWASQILIWPZMG-QZMOQZSNSA-N', lip: true },
  { n: 'Quercetin', s: 'O=c1c(O)c(-c2ccc(O)c(O)c2)oc2cc(O)cc(O)c12', mw: 302.24, key: 'REFJWTPEDVJJIY-UHFFFAOYSA-N', lip: true },
  { n: 'Caffeine', s: 'Cn1cnc2c1c(=O)n(C)c(=O)n2C', mw: 194.19, key: 'RYYVLZVUVIJVGH-UHFFFAOYSA-N', lip: true },
];
for (const c of CASES) {
  const p = chem.readSmiles(c.s);
  if (!p.ok) { ok(false, `${c.n}: SMILES parses`, p.error); continue; }
  const a = computeAdmet(p);
  ok(Math.abs(p.descriptors.mw - c.mw) < 1.0, `${c.n}: MW ${p.descriptors.mw.toFixed(2)} ≈ ${c.mw}`);
  ok(p.inchikey === c.key, `${c.n}: InChIKey matches the literature (${p.inchikey})`);
  ok(a.lipinski.pass === c.lip, `${c.n}: Lipinski ${a.lipinski.pass ? 'passes' : 'fails'} (expected ${c.lip ? 'pass' : 'fail'}), ${a.lipinski.violations} violation(s)`);
  ok(p.fp.all.length > 0 && p.fp.all.every((b) => b >= 0 && b < chem.N_FEATURES),
    `${c.n}: ${p.fp.all.length} bits set, all within range`);
  chem.release(p);
}

console.log('\n[4] Invalid SMILES must be rejected');
for (const b of ['C1CCCC', 'xyz', '', 'C(((', 'c1ccccc']) {
  const p = chem.readSmiles(b);
  ok(!p.ok, `"${b}" rejected → ${p.error || 'NOT REJECTED'}`);
  if (p.ok) chem.release(p);
}

/* --------------------------------------------------- 5. prediction quality */

console.log('\n[5] Prediction quality on compounds that are in the training set');
const refs = model.ref;
const errs = []; let simBad = 0;
for (let i = 0; i < refs.smiles.length; i += 23) {            // a spread-out sample
  const p = chem.readSmiles(refs.smiles[i]);
  if (!p.ok) continue;
  const pr = model.predict(p.fp);
  errs.push(Math.abs(pr.pic50 - refs.pic50[i]));
  if (pr.similarity < 0.999) simBad += 1;
  chem.release(p);
}
errs.sort((a, b) => a - b);
const median = errs[Math.floor(errs.length / 2)];
ok(simBad === 0, `${errs.length} training compounds recognised exactly (similarity 1.00)`, `(${simBad} missed)`);
// An SVR uses epsilon-insensitive loss, so some training points are deliberately
// not fitted exactly. What is checked here is the median, not the worst case.
ok(median < 0.4, `median training error ${median.toFixed(3)} pIC50 units`);

const phl = chem.readSmiles(CASES[0].s);
const pr = model.predict(phl.fp);
ok(pr.similarity > 0.999, `Phlorizin recognised exactly in the training set (similarity ${pr.similarity.toFixed(3)})`);
ok(Math.abs(pr.pic50 - 7.33) < 0.5,
  `Phlorizin: predicted pIC50 ${pr.pic50.toFixed(2)} against a measured 7.33 → ${formatIC50(pr.ic50nM)}`);
ok(pr.ic50Low < 47.2 && pr.ic50High > 47.2,
  `uncertainty interval (${formatIC50(pr.ic50High)} – ${formatIC50(pr.ic50Low)}) contains the measured 47.2 nM`);
chem.release(phl);

const caf = chem.readSmiles(CASES[4].s);
const pc = model.predict(caf.fp);
ok(pc.pic50 < 7, `Caffeine is not claimed to be potent: pIC50 ${pc.pic50.toFixed(2)} (${formatIC50(pc.ic50nM)})`);
chem.release(caf);

/* ------------------------------------------------- 6. file integrity */

console.log('\n[6] Data file integrity');
const metrics = read('data/metrics.json');
ok(metrics.dataset.n_compounds === model.nReference,
  `metrics.json dan model.json agree: ${metrics.dataset.n_compounds} compounds`);
ok(metrics.dataset.n_train + metrics.dataset.n_test === metrics.dataset.n_compounds,
  `split is consistent: ${metrics.dataset.n_train} + ${metrics.dataset.n_test}`);
ok(metrics.test_web.R2 > 0.6, `R2 on the test set ${metrics.test_web.R2} is plausible`);

const m3d = read('data/molecules3d.json');
ok(Object.keys(m3d.molecules).length >= 10, `${Object.keys(m3d.molecules).length} 3D molecules available`);
let geomBad = 0;
for (const [k, v] of Object.entries(m3d.molecules)) {
  if (!v.atoms?.length || !v.bonds?.length) { geomBad += 1; continue; }
  if (v.bonds.some((b) => b.a >= v.atoms.length || b.b >= v.atoms.length)) geomBad += 1;
  if (v.atoms.some((a) => a.p.length !== 3 || a.p.some((x) => !Number.isFinite(x)))) geomBad += 1;
  const p = chem.readSmiles(v.smiles);
  if (!p.ok || p.inchikey !== v.inchikey) geomBad += 1;
  if (p.ok) chem.release(p);
}
ok(geomBad === 0, 'every 3D geometry is intact and its InChIKey matches its SMILES', `(${geomBad} broken)`);

const plants = read('data/plants_id.json');
let keyBad = 0;
for (const [key, rec] of Object.entries(plants.entries)) {
  const p = chem.readSmiles(rec.smiles);
  if (!p.ok || p.inchikey !== key) keyBad += 1;
  if (p.ok) chem.release(p);
}
ok(keyBad === 0, `${Object.keys(plants.entries).length} plant-index compounds are self-consistent`, `(${keyBad} mismatched)`);

const tp = read('data/test_predictions.json');
ok(tp.experimental.length === tp.predicted.length && tp.n === tp.experimental.length,
  `validation plot: ${tp.n} points complete`);

console.log(`\n${'─'.repeat(58)}`);
console.log(`Result: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
