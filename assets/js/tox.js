/**
 * tox.js — penyaring peringatan struktur (structural alerts) bergaya ProTox / Brenk / PAINS
 *
 * BATASAN YANG HARUS DISAMPAIKAN KE JURI:
 * Modul ini TIDAK memprediksi LD50 maupun kelas toksisitas seperti ProTox, karena itu
 * memerlukan model yang dilatih pada data hewan. Yang dilakukan di sini adalah
 * pencarian substruktur bermasalah yang sudah dikenal pada literatur toksikologi
 * (ToxAlerts / Brenk 2008 / Baell & Holloway 2010 untuk PAINS), lalu memetakannya ke
 * endpoint toksisitas yang relevan.
 *
 * Hasilnya: "senyawa ini memuat gugus yang sering dikaitkan dengan X" — bukan
 * "senyawa ini toksik". Tautan verifikasi ke ProTox 3.0 selalu disediakan.
 */

import { matchSmarts, matchAtoms } from './chem.js';

/** key, nama, SMARTS, endpoint terkait, bobot keparahan (1-3), penjelasan */
export const ALERTS = [
  { key: 'nitroaro', name: 'Nitro aromatik', smarts: 'a[$([NX3](=O)=O),$([NX3+](=O)[O-])]', endpoints: ['mutagenisitas', 'karsinogenisitas', 'hepatotoksisitas'], severity: 3,
    why: 'Direduksi menjadi nitroso dan hidroksilamin yang dapat mengikat DNA.' },
  { key: 'nitroali', name: 'Nitro alifatik', smarts: '[CX4][$([NX3](=O)=O),$([NX3+](=O)[O-])]', endpoints: ['mutagenisitas'], severity: 2,
    why: 'Gugus nitro reaktif; jalur aktivasi metabolik serupa nitro aromatik.' },
  { key: 'anilin', name: 'Amina aromatik (anilin)', smarts: 'c[NX3;H2,H1;!$(N[!#6]);!$(NC=O)]', endpoints: ['mutagenisitas', 'karsinogenisitas'], severity: 3,
    why: 'Dioksidasi menjadi nitrenium/hidroksilamin yang reaktif terhadap DNA.' },
  { key: 'nnitroso', name: 'N-nitroso', smarts: '[NX3][NX2]=[OX1]', endpoints: ['karsinogenisitas', 'mutagenisitas'], severity: 3,
    why: 'Golongan nitrosamin, karsinogen yang terdokumentasi kuat.' },
  { key: 'azo', name: 'Ikatan azo', smarts: '[#6]N=N[#6]', endpoints: ['karsinogenisitas', 'interferensi'], severity: 2,
    why: 'Dapat dipecah mikrobiota menjadi amina aromatik.' },
  { key: 'hidrazin', name: 'Hidrazin / hidrazon', smarts: '[NX3;!$(N=*)][NX3;!$(N=*)]', endpoints: ['hepatotoksisitas', 'karsinogenisitas'], severity: 2,
    why: 'Terkait kerusakan hati dan pembentukan radikal.' },
  { key: 'hidroksilamin', name: 'Hidroksilamin', smarts: '[NX3][OX2H1]', endpoints: ['mutagenisitas'], severity: 2,
    why: 'Metabolit reaktif yang dapat membentuk aduk DNA.' },
  { key: 'epoksida', name: 'Epoksida', smarts: '[OX2r3]1[#6r3][#6r3]1', endpoints: ['mutagenisitas', 'sitotoksisitas'], severity: 3,
    why: 'Elektrofil kuat; bereaksi langsung dengan DNA dan protein.' },
  { key: 'aziridin', name: 'Aziridin', smarts: '[NX3r3]1[#6r3][#6r3]1', endpoints: ['mutagenisitas', 'sitotoksisitas'], severity: 3,
    why: 'Cincin tiga anggota yang sangat reaktif (agen alkilasi).' },
  { key: 'aldehid', name: 'Aldehida', smarts: '[CX3H1](=O)[#6]', endpoints: ['sitotoksisitas', 'imunotoksisitas'], severity: 2,
    why: 'Membentuk ikatan kovalen dengan lisin protein.' },
  { key: 'michael', name: 'Akseptor Michael', smarts: '[C;!$(C=O)]=[C;!$(C=O)][CX3]=[OX1]', endpoints: ['sitotoksisitas', 'interferensi'], severity: 2,
    why: 'Adisi kovalen pada tiol (sistein) sehingga sering memberi hasil uji positif palsu.' },
  { key: 'kuinon', name: 'Kuinon', smarts: 'O=C1C=CC(=O)C=C1', endpoints: ['hepatotoksisitas', 'sitotoksisitas', 'interferensi'], severity: 3,
    why: 'Siklus redoks menghasilkan spesies oksigen reaktif.' },
  { key: 'kuinon-o', name: 'orto-Kuinon', smarts: 'O=C1C(=O)C=CC=C1', endpoints: ['hepatotoksisitas', 'sitotoksisitas'], severity: 3,
    why: 'Sama seperti para-kuinon; elektrofil dan pemicu stres oksidatif.' },
  { key: 'katekol', name: 'Katekol (1,2-dihidroksibenzena)', smarts: '[OX2H]c1ccccc1[OX2H]', endpoints: ['interferensi', 'hepatotoksisitas'], severity: 1,
    why: 'Mudah teroksidasi menjadi orto-kuinon. Sangat umum pada flavonoid alami sehingga perlu dinilai dengan hati-hati.' },
  { key: 'hidrokuinon', name: 'Hidrokuinon (1,4-dihidroksibenzena)', smarts: '[OX2H]c1ccc([OX2H])cc1', endpoints: ['interferensi', 'sitotoksisitas'], severity: 1,
    why: 'Teroksidasi menjadi para-kuinon.' },
  { key: 'furan', name: 'Cincin furan', smarts: 'c1ccoc1', endpoints: ['hepatotoksisitas'], severity: 2,
    why: 'Aktivasi metabolik oleh CYP menjadi epoksida reaktif.' },
  { key: 'tiofen', name: 'Cincin tiofena', smarts: 'c1ccsc1', endpoints: ['hepatotoksisitas'], severity: 1,
    why: 'Dapat dioksidasi menjadi S-oksida reaktif. Catatan: canagliflozin (obat yang beredar) juga memuat tiofena.' },
  { key: 'alkilhalida', name: 'Alkil halida', smarts: '[CX4][Cl,Br,I]', endpoints: ['mutagenisitas', 'sitotoksisitas'], severity: 2,
    why: 'Agen alkilasi potensial.' },
  { key: 'asilhalida', name: 'Asil halida', smarts: '[CX3](=[OX1])[F,Cl,Br,I]', endpoints: ['sitotoksisitas', 'imunotoksisitas'], severity: 3,
    why: 'Sangat reaktif terhadap air dan protein.' },
  { key: 'isosianat', name: 'Isosianat / isotiosianat', smarts: '[NX2]=[CX2]=[OX1,SX1]', endpoints: ['imunotoksisitas', 'sitotoksisitas'], severity: 3,
    why: 'Penyebab sensitisasi saluran napas.' },
  { key: 'sulfonilhalida', name: 'Sulfonil halida', smarts: 'S(=O)(=O)[F,Cl,Br,I]', endpoints: ['sitotoksisitas'], severity: 3,
    why: 'Reagen pengasilan yang sangat reaktif.' },
  { key: 'tiourea', name: 'Tiourea', smarts: '[NX3][CX3](=[SX1])[NX3]', endpoints: ['hepatotoksisitas', 'karsinogenisitas'], severity: 2,
    why: 'Dikaitkan dengan gangguan tiroid dan kerusakan hati.' },
  { key: 'azida', name: 'Azida', smarts: 'N=[N+]=[N-]', endpoints: ['sitotoksisitas'], severity: 3,
    why: 'Sangat toksik dan tidak stabil.' },
  { key: 'peroksida', name: 'Peroksida', smarts: '[OX2][OX2]', endpoints: ['sitotoksisitas'], severity: 3,
    why: 'Tidak stabil; sumber radikal bebas.' },
  { key: 'betalaktam', name: 'Beta-laktam', smarts: '[NX3]1[CX3](=[OX1])[CX4][CX4]1', endpoints: ['imunotoksisitas'], severity: 2,
    why: 'Cincin tegang yang reaktif; penyebab alergi tipe penisilin.' },
  { key: 'pah', name: 'Aromatik polisiklik tiga cincin', smarts: 'c1ccc2cc3ccccc3cc2c1', endpoints: ['karsinogenisitas'], severity: 3,
    why: 'Golongan hidrokarbon aromatik polisiklik, karsinogen klasik.' },
  { key: 'fenantren', name: 'Kerangka fenantren', smarts: 'c1ccc2c(c1)ccc1ccccc12', endpoints: ['karsinogenisitas'], severity: 2,
    why: 'Kerangka aromatik polisiklik yang dapat diaktifkan menjadi diol-epoksida.' },
  { key: 'organofosfat', name: 'Ester organofosfat', smarts: '[PX4](=[OX1])([OX2])([OX2])[OX2]', endpoints: ['sitotoksisitas'], severity: 2,
    why: 'Golongan penghambat asetilkolinesterase.' },
  { key: 'rodanin', name: 'Rodanin (PAINS)', smarts: 'O=C1CSC(=S)N1', endpoints: ['interferensi'], severity: 2,
    why: 'Pola PAINS klasik: sering memberi hasil positif palsu pada berbagai uji.' },
  { key: 'enonpanjang', name: 'Enon terkonjugasi panjang (PAINS)', smarts: '[#6]=[#6][#6]=[#6][CX3]=[OX1]', endpoints: ['interferensi'], severity: 1,
    why: 'Sistem terkonjugasi reaktif dan sering mengganggu pembacaan uji.' },
];

export const ENDPOINTS = [
  { key: 'mutagenisitas', label: 'Mutagenisitas', note: 'Potensi merusak materi genetik (padanan uji Ames).' },
  { key: 'karsinogenisitas', label: 'Karsinogenisitas', note: 'Potensi memicu pertumbuhan sel tak terkendali.' },
  { key: 'hepatotoksisitas', label: 'Hepatotoksisitas', note: 'Potensi membebani atau merusak hati.' },
  { key: 'sitotoksisitas', label: 'Reaktivitas & sitotoksisitas', note: 'Gugus elektrofil yang dapat merusak protein dan sel secara umum.' },
  { key: 'imunotoksisitas', label: 'Imunotoksisitas', note: 'Potensi memicu reaksi alergi atau sensitisasi.' },
  { key: 'interferensi', label: 'Interferensi uji (PAINS)', note: 'Risiko hasil uji positif palsu, bukan toksisitas langsung.' },
];

const BASIC_AMINE = '[NX3;H0,H1,H2;!$(N[#6]=[O,N,S]);!$(Na);!$(N[SX4]);!$(NO)]';

/**
 * Catatan: kunci sengaja dinamai `levelLabel`, bukan `label`, supaya tidak menimpa
 * nama endpoint ketika objek ini digabung dengan definisi endpoint.
 */
function levelFromScore(score) {
  if (score <= 0) return { level: 0, levelLabel: 'Tidak ada peringatan', tone: 'good', icon: '✓' };
  if (score <= 2) return { level: 1, levelLabel: 'Perlu dicek', tone: 'warning', icon: '!' };
  if (score <= 4) return { level: 2, levelLabel: 'Waspada', tone: 'serious', icon: '!!' };
  return { level: 3, levelLabel: 'Prioritas tinggi untuk diperiksa', tone: 'critical', icon: '!!!' };
}

/**
 * Jalankan seluruh penyaring pada satu molekul.
 * @param {object} parsed hasil chem.readSmiles()
 */
export function computeTox(parsed) {
  const mol = parsed?._holder?.mol;
  const d = parsed.descriptors;
  if (!mol) return null;

  const hits = matchSmarts(mol, ALERTS.map((a) => a.smarts));
  const found = ALERTS
    .filter((a) => hits.has(a.smarts))
    .map((a) => ({ ...a, count: hits.get(a.smarts) }));

  // skor per endpoint = jumlah bobot keparahan peringatan yang memetakan ke endpoint itu
  const endpoints = ENDPOINTS.map((e) => {
    const related = found.filter((a) => a.endpoints.includes(e.key));
    const score = related.reduce((s, a) => s + a.severity, 0);
    return { ...e, score, alerts: related, ...levelFromScore(score) };
  });

  const totalSeverity = found.reduce((s, a) => s + a.severity, 0);
  const overall = levelFromScore(totalSeverity);

  // heuristik hERG: amina basa + lipofilisitas tinggi + MW cukup besar
  const basic = matchSmarts(mol, [BASIC_AMINE]).size > 0;
  const hergFactors = [];
  if (basic) hergFactors.push('ada nitrogen basa');
  if (d.logp > 3.7) hergFactors.push(`WLOGP ${d.logp.toFixed(2)} > 3,7`);
  if (d.mw > 250) hergFactors.push(`MW ${d.mw.toFixed(0)} > 250`);
  const herg = {
    flagged: basic && d.logp > 3.7 && d.mw > 250,
    factors: hergFactors,
    basis: 'Heuristik tiga faktor (nitrogen basa + lipofilisitas tinggi + MW besar) yang umum dipakai sebagai penyaring awal kanal hERG. Bukan model terlatih.',
  };

  return {
    alerts: found,
    nAlerts: found.length,
    totalSeverity,
    overall,
    endpoints,
    herg,
    clean: found.length === 0,
  };
}

/** Atom-atom yang perlu disorot pada gambar struktur untuk satu peringatan. */
export function highlightFor(parsed, alertKey) {
  const alert = ALERTS.find((a) => a.key === alertKey);
  if (!alert || !parsed?._holder?.mol) return [];
  return matchAtoms(parsed._holder.mol, alert.smarts);
}
