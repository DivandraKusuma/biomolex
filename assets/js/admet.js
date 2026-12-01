/**
 * admet.js — profil fisikokimia, drug-likeness, dan perkiraan absorpsi
 *
 * SEMUA nilai di modul ini dihitung dari aturan publikasi yang disebutkan namanya,
 * memakai deskriptor RDKit yang dihitung di browser. Modul ini BUKAN model ADMET
 * terlatih: tidak ada prediksi CYP, P-gp, klirens, atau waktu paruh di sini, karena
 * itu memerlukan model yang dilatih pada data eksperimen. Untuk parameter tersebut,
 * aplikasi menyediakan tautan verifikasi ke SwissADME / ADMETlab / pkCSM.
 *
 * Aturan yang diterapkan:
 *   Lipinski (1997)   MW<=500, WLOGP<=5, HBD<=5, HBA<=10        (boleh 1 pelanggaran)
 *   Ghose (1999)      MW 160-480, WLOGP -0,4..5,6, MR 40-130, atom 20-70
 *   Veber (2002)      ikatan dapat berotasi <=10, TPSA<=140
 *   Egan (2000)       WLOGP<=5,88, TPSA<=131,6
 *   Muegge (2001)     MW 200-600, WLOGP -2..5, TPSA<=150, cincin<=7, C>4,
 *                     heteroatom>1, rotB<=15, HBA<=10, HBD<=5
 *   Lead-likeness     MW 250-350, WLOGP<=3,5, rotB<=7
 */

const r1 = (v) => Math.round(v * 10) / 10;
const r2 = (v) => Math.round(v * 100) / 100;

/* -------------------------------------------------------------- aturan utama */

function lipinski(d) {
  const v = [];
  if (d.mw > 500) v.push('MW > 500');
  if (d.logp > 5) v.push('WLOGP > 5');
  if (d.lipinskiHbd > 5) v.push('HBD > 5');
  if (d.lipinskiHba > 10) v.push('HBA > 10');
  return { name: 'Lipinski', pass: v.length <= 1, violations: v, allowance: 'boleh 1 pelanggaran' };
}

function ghose(d) {
  const v = [];
  if (d.mw < 160 || d.mw > 480) v.push(`MW ${r1(d.mw)} di luar 160-480`);
  if (d.logp < -0.4 || d.logp > 5.6) v.push(`WLOGP ${r2(d.logp)} di luar -0,4..5,6`);
  if (d.mr < 40 || d.mr > 130) v.push(`refraktivitas molar ${r1(d.mr)} di luar 40-130`);
  if (d.heavyAtoms < 20 || d.heavyAtoms > 70) v.push(`jumlah atom ${d.heavyAtoms} di luar 20-70`);
  return { name: 'Ghose', pass: v.length === 0, violations: v, allowance: 'tanpa toleransi' };
}

function veber(d) {
  const v = [];
  if (d.rotb > 10) v.push(`ikatan berotasi ${d.rotb} > 10`);
  if (d.tpsa > 140) v.push(`TPSA ${r1(d.tpsa)} > 140`);
  return { name: 'Veber', pass: v.length === 0, violations: v, allowance: 'tanpa toleransi' };
}

function egan(d) {
  const v = [];
  if (d.logp > 5.88) v.push(`WLOGP ${r2(d.logp)} > 5,88`);
  if (d.tpsa > 131.6) v.push(`TPSA ${r1(d.tpsa)} > 131,6`);
  return { name: 'Egan', pass: v.length === 0, violations: v, allowance: 'tanpa toleransi' };
}

function muegge(d) {
  const v = [];
  if (d.mw < 200 || d.mw > 600) v.push(`MW ${r1(d.mw)} di luar 200-600`);
  if (d.logp < -2 || d.logp > 5) v.push(`WLOGP ${r2(d.logp)} di luar -2..5`);
  if (d.tpsa > 150) v.push(`TPSA ${r1(d.tpsa)} > 150`);
  if (d.rings > 7) v.push(`cincin ${d.rings} > 7`);
  if (d.carbons <= 4) v.push(`atom karbon ${d.carbons} <= 4`);
  if (d.heteroatoms <= 1) v.push(`heteroatom ${d.heteroatoms} <= 1`);
  if (d.rotb > 15) v.push(`ikatan berotasi ${d.rotb} > 15`);
  if (d.hba > 10) v.push(`HBA ${d.hba} > 10`);
  if (d.hbd > 5) v.push(`HBD ${d.hbd} > 5`);
  return { name: 'Muegge', pass: v.length === 0, violations: v, allowance: 'tanpa toleransi' };
}

function leadLikeness(d) {
  const v = [];
  if (d.mw < 250 || d.mw > 350) v.push(`MW ${r1(d.mw)} di luar 250-350`);
  if (d.logp > 3.5) v.push(`WLOGP ${r2(d.logp)} > 3,5`);
  if (d.rotb > 7) v.push(`ikatan berotasi ${d.rotb} > 7`);
  return { name: 'Lead-likeness', pass: v.length === 0, violations: v, allowance: 'tanpa toleransi' };
}

/* ------------------------------------------------------ absorpsi & distribusi */

/**
 * Perkiraan absorpsi saluran cerna memakai aturan Egan — dasar yang sama
 * dipakai BOILED-Egg pada SwissADME untuk wilayah "putih telur".
 */
function giAbsorption(d) {
  const inEgan = d.logp <= 5.88 && d.tpsa <= 131.6;
  if (inEgan && d.tpsa <= 90) {
    return { level: 'Tinggi', tone: 'good', basis: 'Masuk wilayah Egan (WLOGP ≤ 5,88; TPSA ≤ 131,6) dengan TPSA ≤ 90' };
  }
  if (inEgan) {
    return { level: 'Sedang-tinggi', tone: 'good', basis: 'Masuk wilayah Egan, namun TPSA cukup besar sehingga permeasi pasif menurun' };
  }
  return {
    level: 'Rendah',
    tone: 'warning',
    basis: `Di luar wilayah Egan (${d.logp > 5.88 ? 'WLOGP terlalu besar' : ''}${d.logp > 5.88 && d.tpsa > 131.6 ? ' dan ' : ''}${d.tpsa > 131.6 ? 'TPSA terlalu besar' : ''})`,
  };
}

/**
 * Perkiraan penembusan sawar darah-otak dengan kriteria TPSA/WLOGP/MW yang
 * umum dipakai sebagai penyaring awal. Untuk SGLT2, TIDAK menembus BBB justru
 * menguntungkan karena targetnya ada di ginjal.
 */
function bbbPenetration(d) {
  const ok = d.tpsa <= 90 && d.logp >= 1 && d.logp <= 4 && d.mw <= 400;
  if (ok) return { level: 'Mungkin menembus', tone: 'warning', basis: 'TPSA ≤ 90; WLOGP 1-4; MW ≤ 400' };
  const why = [];
  if (d.tpsa > 90) why.push(`TPSA ${r1(d.tpsa)} > 90`);
  if (d.logp < 1) why.push(`WLOGP ${r2(d.logp)} < 1`);
  if (d.logp > 4) why.push(`WLOGP ${r2(d.logp)} > 4`);
  if (d.mw > 400) why.push(`MW ${r1(d.mw)} > 400`);
  return { level: 'Kemungkinan kecil', tone: 'good', basis: why.join('; ') };
}

/** Skor ketersediaan hayati gaya Martin/Abbott (aproksimasi dari aturan). */
function bioavailabilityScore(d, lip) {
  if (lip.violations.length === 0 && d.tpsa <= 140) {
    return { value: 0.55, label: '0,55', tone: 'good', basis: 'Lolos Lipinski tanpa pelanggaran dan TPSA ≤ 140' };
  }
  if (d.tpsa <= 150 && lip.violations.length <= 1) {
    return { value: 0.17, label: '0,17', tone: 'warning', basis: 'Ada pelanggaran ringan pada aturan Lipinski/TPSA' };
  }
  return { value: 0.11, label: '0,11', tone: 'serious', basis: 'Beberapa parameter di luar rentang yang disukai obat oral' };
}

/** Perkiraan kelarutan air dari logP dan MW (gaya persamaan ESOL — nilai kasar). */
function solubility(d) {
  // logS ~ 0,16 - 0,63*clogP - 0,0062*MW + 0,066*RB - 0,74*AP (Delaney 2004),
  // AP (proporsi atom aromatik) didekati dari cincin aromatik.
  const ap = Math.min(1, (d.aromaticRings * 6) / Math.max(1, d.heavyAtoms));
  const logS = 0.16 - 0.63 * d.logp - 0.0062 * d.mw + 0.066 * d.rotb - 0.74 * ap;
  let level = 'Dapat larut';
  let tone = 'good';
  if (logS < -6) { level = 'Sangat sukar larut'; tone = 'serious'; }
  else if (logS < -4) { level = 'Sukar larut'; tone = 'warning'; }
  else if (logS > -2) { level = 'Sangat mudah larut'; tone = 'good'; }
  const molL = 10 ** logS;
  return { logS: r2(logS), level, tone, mgPerMl: r2(molL * d.mw * 1000) / 1000, basis: 'Persamaan ESOL (Delaney 2004), proporsi aromatik didekati dari jumlah cincin aromatik' };
}

/**
 * Proxy kompleksitas sintesis (1 mudah - 10 sulit).
 * Ini BUKAN SAscore Ertl (yang membutuhkan tabel kontribusi fragmen); hanya
 * indeks kasar dari jumlah cincin, pusat stereo, atom spiro, dan atom jembatan.
 */
function synthComplexity(d) {
  let s = 1
    + 0.35 * d.rings
    + 0.45 * d.stereocenters
    + 0.8 * d.spiro
    + 0.5 * d.bridgehead
    + 0.012 * d.heavyAtoms
    + 1.2 * (d.heterocycles > 2 ? 1 : 0);
  s = Math.max(1, Math.min(10, s));
  let level = 'Mudah disintesis';
  let tone = 'good';
  if (s >= 6) { level = 'Cukup kompleks'; tone = 'warning'; }
  if (s >= 7.5) { level = 'Kompleks'; tone = 'serious'; }
  return { value: r1(s), level, tone, basis: 'Indeks proxy (cincin, pusat stereo, atom spiro/jembatan) — bukan SAscore Ertl' };
}

/* ---------------------------------------------------------------- API utama */

export function computeAdmet(parsed) {
  const d = parsed.descriptors;
  const lip = lipinski(d);
  const rules = [lip, ghose(d), veber(d), egan(d), muegge(d), leadLikeness(d)];
  const nPass = rules.filter((r) => r.pass).length;

  return {
    physchem: [
      { key: 'MW', label: 'Massa molekul', value: r1(d.mw), unit: 'g/mol', ref: '≤ 500 (Lipinski)', ok: d.mw <= 500 },
      { key: 'logp', label: 'WLOGP (lipofilisitas)', value: r2(d.logp), unit: '', ref: '≤ 5 (Lipinski)', ok: d.logp <= 5 },
      { key: 'tpsa', label: 'TPSA', value: r1(d.tpsa), unit: 'Å²', ref: '≤ 140 (Veber)', ok: d.tpsa <= 140 },
      { key: 'hbd', label: 'Donor ikatan hidrogen', value: d.lipinskiHbd, unit: '', ref: '≤ 5', ok: d.lipinskiHbd <= 5 },
      { key: 'hba', label: 'Akseptor ikatan hidrogen', value: d.lipinskiHba, unit: '', ref: '≤ 10', ok: d.lipinskiHba <= 10 },
      { key: 'rotb', label: 'Ikatan dapat berotasi', value: d.rotb, unit: '', ref: '≤ 10 (Veber)', ok: d.rotb <= 10 },
      { key: 'rings', label: 'Jumlah cincin', value: d.rings, unit: '', ref: '≤ 7 (Muegge)', ok: d.rings <= 7 },
      { key: 'csp3', label: 'Fraksi karbon sp³', value: r2(d.fractionCsp3), unit: '', ref: '≥ 0,25 disukai', ok: d.fractionCsp3 >= 0.25 },
      { key: 'mr', label: 'Refraktivitas molar', value: r1(d.mr), unit: '', ref: '40-130 (Ghose)', ok: d.mr >= 40 && d.mr <= 130 },
      { key: 'heavy', label: 'Atom berat', value: d.heavyAtoms, unit: '', ref: '20-70 (Ghose)', ok: d.heavyAtoms >= 20 && d.heavyAtoms <= 70 },
      { key: 'stereo', label: 'Pusat stereo', value: d.stereocenters, unit: '', ref: 'informasi', ok: true },
      { key: 'hetero', label: 'Heteroatom', value: d.heteroatoms, unit: '', ref: '> 1 (Muegge)', ok: d.heteroatoms > 1 },
    ],
    rules,
    rulesSummary: { pass: nPass, total: rules.length },
    absorption: giAbsorption(d),
    bbb: bbbPenetration(d),
    bioavailability: bioavailabilityScore(d, lip),
    solubility: solubility(d),
    complexity: synthComplexity(d),
    eggPoint: { tpsa: d.tpsa, logp: d.logp },
  };
}

/** Tautan verifikasi ke layanan daring (SMILES otomatis disalin ke papan klip). */
export function verificationLinks(smiles) {
  const q = encodeURIComponent(smiles);
  return [
    { name: 'SwissADME', url: `http://www.swissadme.ch/index.php?smiles=${q}`, what: 'ADME lengkap, BOILED-Egg resmi, P-gp, CYP, PAINS' },
    { name: 'ProTox 3.0', url: 'https://tox.charite.de/protox3/', what: 'LD50, kelas toksisitas, endpoint organ dan jalur molekuler' },
    { name: 'ADMETlab 3.0', url: 'https://admetlab3.scbdd.com/server/evaluation', what: 'Prediksi ADMET berbasis machine learning (dipakai pada brief)' },
    { name: 'pkCSM', url: 'https://biosig.lab.uq.edu.au/pkcsm/prediction', what: 'Farmakokinetik: absorpsi, distribusi, metabolisme, ekskresi' },
    { name: 'IBFI', url: 'https://ibfi.ibios.org/', what: 'Indeks senyawa dan tumbuhan obat Indonesia' },
    { name: 'COCONUT', url: `https://coconut.naturalproducts.net/search?q=${q}`, what: 'Verifikasi keberadaan senyawa pada database bahan alam' },
  ];
}
