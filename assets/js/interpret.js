/**
 * interpret.js — penerjemah angka menjadi kalimat
 *
 * Tugas modul ini: mengubah hasil hitungan menjadi penjelasan yang bisa dibaca
 * siswa SMA dan juri tanpa latar belakang kimia komputasi. Semua kalimat
 * dibangun dari ambang yang eksplisit sehingga tetap bisa diperiksa ulang.
 */

import { formatIC50 } from './model.js';
import { ALERTS } from './tox.js';

const nf = (v, d = 2) => (Number.isFinite(v) ? v.toFixed(d).replace('.', ',') : '-');

/* ----------------------------------------------------------- satu kalimat */

export function headline(pred, admet, tox) {
  const p = pred.potencyClass.key;
  const lipinski = admet.rules[0].pass;
  const toxOk = !tox || tox.overall.level <= 1;

  if (p === 'sangat-poten' || p === 'poten') {
    if (pred.confidence === 'rendah') {
      return { tone: 'warning', icon: 'alert',
        text: 'Prediksinya kuat, tapi bentuk molekulnya jauh berbeda dari semua senyawa yang pernah dipelajari model — hasilnya belum bisa dipegang.' };
    }
    if (lipinski && toxOk) {
      return { tone: 'good', icon: 'check',
        text: 'Kandidat menarik: diperkirakan kuat menghambat SGLT2, mirip senyawa yang sudah dikenal, dan belum ada tanda bahaya.' };
    }
    return { tone: 'serious', icon: 'alert',
      text: 'Diperkirakan kuat menghambat SGLT2, tapi ada catatan pada sifat obat atau tanda bahayanya.' };
  }
  if (p === 'sedang') {
    return { tone: 'warning', icon: 'info',
      text: 'Kekuatannya sedang — cocok sebagai titik awal untuk dimodifikasi, belum untuk jadi kandidat utama.' };
  }
  return { tone: 'neutral', icon: 'info',
    text: 'Tidak diprioritaskan sebagai penghambat SGLT2 menurut prediksi model.' };
}

/* ----------------------------------------------------- bagian per langkah */

export function potencyText(pred) {
  const ic = formatIC50(pred.ic50nM);
  const lo = formatIC50(pred.ic50High);
  const hi = formatIC50(pred.ic50Low);
  const k = pred.potencyClass.key;

  let arti;
  if (k === 'sangat-poten') {
    arti = 'Sekuat obat diabetes yang sudah beredar di apotek. Hanya butuh kadar sangat kecil untuk menghambat separuh kerja SGLT2.';
  } else if (k === 'poten') {
    arti = 'Melewati ambang yang dipakai penelitian ini untuk menyebut sebuah senyawa "layak diuji di laboratorium" (IC₅₀ ≤ 100 nM).';
  } else if (k === 'sedang') {
    arti = 'Ada efeknya, tapi masih 10–100 kali lebih lemah daripada obat yang beredar. Biasanya senyawa seperti ini dimodifikasi dulu strukturnya.';
  } else if (k === 'lemah') {
    arti = 'Efeknya kecil untuk ukuran penghambat SGLT2. Perlu perubahan struktur yang cukup besar agar berguna.';
  } else {
    arti = 'Model memperkirakan senyawa ini praktis tidak menghambat SGLT2.';
  }

  return {
    ringkas: `IC₅₀ sekitar <b>${ic}</b> (pIC₅₀ ${nf(pred.pic50)})`,
    arti,
    rentang: `Karena model punya rata-rata meleset sekitar ${nf(pred.sd)} satuan pIC₅₀, angkanya sebaiknya dibaca sebagai rentang <b>${lo} – ${hi}</b>, bukan satu nilai pasti.`,
    apaItu: 'IC₅₀ adalah kadar obat yang dibutuhkan untuk menghambat separuh kerja protein. Makin kecil angkanya, makin kuat obatnya.',
  };
}

export function confidenceText(pred) {
  const sim = nf(pred.similarity);
  const near = pred.nearest;
  const nearTxt = near
    ? `Senyawa terdekat di data latih adalah <span class="mono">${near.label}</span>${Number.isFinite(near.pic50) ? `, yang hasil percobaannya pIC₅₀ ${nf(near.pic50)}` : ''}.`
    : '';

  if (pred.confidence === 'tinggi') {
    return {
      judul: 'Bisa dipegang',
      arti: `Kemiripan bentuk molekul ini dengan senyawa yang sudah dipelajari model mencapai <b>${sim}</b> dari 1,00. Pada tingkat kemiripan ini, model paling jarang meleset.`,
      detail: nearTxt,
    };
  }
  if (pred.confidence === 'sedang') {
    return {
      judul: 'Cukup bisa dipegang',
      arti: `Kemiripannya <b>${sim}</b> dari 1,00. Model masih berada di wilayah yang wajar, tapi melesetnya hampir dua kali lebih besar dibanding senyawa yang sangat mirip.`,
      detail: nearTxt,
    };
  }
  return {
    judul: 'Perlu hati-hati',
    arti: `Kemiripannya hanya <b>${sim}</b> dari 1,00, di bawah batas 0,30. Artinya model <b>belum pernah melihat</b> bentuk molekul seperti ini, jadi angka di atas hanyalah dugaan kasar.`,
    detail: `${nearTxt} Ini bukan kelemahan yang disembunyikan: justru inilah yang membuat hasil penelitian bisa dipercaya, karena setiap prediksi datang dengan label kejujurannya sendiri.`,
  };
}

export function admetText(admet) {
  const { rulesSummary, absorption, bbb, solubility } = admet;
  const gagal = admet.rules.filter((r) => !r.pass).map((r) => r.name);
  const bagian = [];

  bagian.push(`Senyawa ini lolos <b>${rulesSummary.pass} dari ${rulesSummary.total}</b> aturan "mirip obat"`
    + (gagal.length ? `, dan belum lolos pada ${gagal.join(', ')}.` : ' — semuanya lolos.'));
  bagian.push(`Kalau diminum, penyerapannya di usus diperkirakan <b>${absorption.level.toLowerCase()}</b>.`);
  bagian.push(bbb.level === 'Kemungkinan kecil'
    ? 'Senyawa ini diperkirakan <b>tidak masuk ke otak</b>. Untuk obat SGLT2 itu kabar baik, karena targetnya ada di ginjal, bukan di otak.'
    : 'Senyawa ini <b>mungkin bisa masuk ke otak</b>. Untuk obat yang targetnya di ginjal, hal ini perlu diperhatikan.');
  bagian.push(`Kelarutannya dalam air diperkirakan "${solubility.level.toLowerCase()}".`);
  return bagian.join(' ');
}

export function toxText(tox) {
  if (!tox) return '';
  if (tox.clean) {
    return `Dari ${ALERTS.length} pola gugus bermasalah yang dicek, <b>tidak satu pun ditemukan</b> pada senyawa ini. `
      + 'Ini pertanda bagus untuk penyaringan awal, tapi bukan jaminan aman: banyak jenis racun tidak terlihat hanya dari bentuk molekul.';
  }
  const nama = tox.alerts.map((a) => a.name);
  const berat = tox.alerts.filter((a) => a.severity === 3).map((a) => a.name);
  let s = `Ditemukan <b>${tox.nAlerts} gugus yang perlu dicek</b>: ${nama.join(', ')}. `;
  if (berat.length) s += `Yang paling perlu diperhatikan adalah ${berat.join(' dan ')}, karena gugus itu reaktif dan banyak dibahas di literatur toksikologi. `;
  if (tox.alerts.some((a) => ['katekol', 'hidrokuinon', 'tiofen'].includes(a.key))) {
    s += 'Perlu dicatat: sebagian gugus ini (misalnya katekol) sangat umum pada senyawa alami dan bahkan ada pada obat yang beredar, jadi tidak otomatis berarti berbahaya. ';
  }
  if (tox.herg.flagged) s += 'Penyaring awal risiko jantung (hERG) juga menyala. ';
  s += 'Semua temuan ini berbasis aturan bentuk molekul dan wajib dicek ulang di ProTox.';
  return s;
}

export function plantText(plant, inchikey) {
  if (!plant) return '';
  if (plant.status === 'no_key') {
    return 'Kode identitas molekul (InChIKey) gagal dihitung, jadi penelusuran tumbuhan tidak bisa dilakukan. Ini berbeda dari "tidak ditemukan".';
  }
  if (plant.status === 'ibfi_found' || plant.status === 'ibfi_skeleton') {
    const ib = plant.ibfi;
    const liveCount = Array.isArray(ib?.plants) ? ib.plants.length : 0;
    const base = plant.status === 'ibfi_skeleton'
      ? `Kerangka molekulnya cocok dengan entri IBFI <b>${ib?.name || inchikey}</b> (susunan atom sama, arah ruang berbeda). `
      : `Senyawa ini tercatat di indeks IBFI sebagai <b>${ib?.name || inchikey}</b>${ib?.np_class ? ` (${ib.np_class})` : ''}. `;
    if (liveCount > 0) {
      return `${base}Ditemukan <b>${liveCount} catatan tumbuhan sumber</b> langsung dari basis data IBFI.`;
    }
    return `${base}Tercatat memiliki <b>${ib?.species_count || 0} sumber spesies</b> di indeks IBFI — buka tautan IBFI atau jalankan backend Python untuk menarik daftar spesies lengkapnya.`;
  }
  if (plant.status === 'not_in_index') {
    return `Senyawa dengan kode <span class="mono">${inchikey}</span> <b>belum ada di indeks tumbuhan</b> aplikasi ini. `
      + 'Artinya belum tercatat di daftar kami — bukan berarti tidak ada di alam. Gunakan tombol verifikasi untuk mencarinya di IBFI dan COCONUT.';
  }
  const rec = plant.record;
  const id = rec.plants.filter((p) => p.indonesia);
  const luar = rec.plants.filter((p) => !p.indonesia);
  let s = plant.status === 'skeleton'
    ? `Kerangka molekulnya cocok dengan <b>${rec.compound}</b> (susunan atomnya sama, hanya arah ruangnya berbeda). `
    : `Senyawa ini dikenali sebagai <b>${rec.compound}</b>${rec.class ? `, golongan ${rec.class.toLowerCase()}` : ''}. `;
  if (id.length) {
    s += `Tercatat ada pada <b>${id.length} tumbuhan yang tumbuh di Indonesia</b>: `
      + `${id.map((p) => `${p.local || p.species}`).join(', ')}. `
      + 'Ketersediaan bahan baku lokal seperti ini penting, karena memperbesar peluang senyawanya benar-benar diteliti di Indonesia.';
  } else if (luar.length) {
    s += `Sumber yang tercatat hanya dari luar Indonesia (${luar.map((p) => p.species).join(', ')}).`;
  }
  return s;
}

export function nextSteps(pred, admet, tox) {
  const steps = [];
  if (pred.pic50 >= 7 && pred.confidence !== 'rendah') {
    steps.push('Lanjutkan ke simulasi penambatan molekuler (docking) untuk melihat bagaimana senyawa ini menempel pada SGLT2.');
    steps.push('Usulkan uji penghambatan penyerapan glukosa di laboratorium.');
  } else if (pred.pic50 >= 7) {
    steps.push('Cari dulu senyawa sejenis yang sudah punya data percobaan, untuk memastikan prediksi ini masuk akal.');
    steps.push('Jalankan docking sebagai pemeriksaan kedua sebelum mengusulkan uji laboratorium.');
  } else if (pred.pic50 >= 6) {
    steps.push('Coba modifikasi struktur, misalnya menambah gugus gula atau cincin aromatik yang khas pada penghambat SGLT2.');
  } else {
    steps.push('Belum perlu diprioritaskan untuk SGLT2. Kalau senyawanya menarik karena alasan lain, pertimbangkan target protein yang berbeda.');
  }
  if (!admet.rules[0].pass || admet.absorption.level === 'Rendah') {
    steps.push('Perbaiki sifat fisikokimia yang belum lolos agar peluang diserap tubuh meningkat.');
  }
  if (tox && tox.nAlerts > 0) steps.push('Cek ulang gugus bermasalahnya di ProTox 3.0.');
  steps.push('Bandingkan hasil ADMET aplikasi ini dengan SwissADME sebagai pemeriksaan silang.');
  return steps;
}

/** Ringkasan satu baris untuk tabel analisis massal. */
export function rowSummary(row) {
  if (!row.ok) return 'SMILES tidak bisa dibaca.';
  return [`pIC₅₀ ${nf(row.pic50)} (${formatIC50(row.ic50nM)})`,
    `kepercayaan ${row.confidence}`,
    row.lipinski ? 'lolos Lipinski' : 'belum lolos Lipinski',
    row.nAlerts === 0 ? 'tanpa tanda bahaya' : `${row.nAlerts} tanda bahaya`].join(' · ');
}
