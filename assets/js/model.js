/**
 * model.js — inferensi pIC50 di browser
 *
 * Dua jenis model didukung (lihat data/model.json, kunci "kind"):
 *   1. "minmax_svr"    : model asli hasil ekspor Notebook 02/03.
 *        pIC50 = sum_i  dual_coef_i * K(x, sv_i) + intercept
 *        K = kernel MinMax; pada vektor biner kernel ini identik dengan Tanimoto.
 *   2. "tanimoto_knn"  : mode demo. Rata-rata berbobot pIC50 dari k tetangga
 *        termirip (metode pembanding yang diminta brief bagian 4).
 *
 * Applicability domain memakai Tanimoto Morgan 2048 bit terhadap senyawa rujukan,
 * dengan ambang yang sama seperti Notebook 03: >= 0,5 tinggi | 0,3-0,5 sedang | < 0,3 rendah.
 */

const CONF_HIGH = 0.5;
const CONF_MID = 0.3;

/** Tanimoto antara dua daftar indeks bit yang sudah terurut. */
export function tanimoto(a, b) {
  let i = 0; let j = 0; let inter = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { inter += 1; i += 1; j += 1; }
    else if (a[i] < b[j]) i += 1;
    else j += 1;
  }
  const union = a.length + b.length - inter;
  return union > 0 ? inter / union : 0;
}

export class Sglt2Model {
  // Model pIC50 SGLT2 yang dijalankan sepenuhnya di peramban.
  constructor(spec) {
    this.spec = spec;
    this.kind = spec.kind;
    this.ref = spec.reference || {};
    this.sv = spec.sv_bits || [];
    this.dual = spec.dual_coef || [];
    this.intercept = spec.intercept ?? 0;
    this.residualSd = spec.performance?.residual_sd_by_similarity
      || { tinggi: 0.363, sedang: 0.624, rendah: 0.897 };
    // Simpangan galat per selang kemiripan (lebih halus daripada tiga kategori).
    this.sdBins = spec.performance?.sd_bins || null;
    this.isDemo = (spec.performance?.mode || '').toUpperCase() === 'DEMO';
  }

  static async load(url = 'data/model.json') {
    const res = await fetch(url, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`Tidak dapat memuat ${url} (HTTP ${res.status})`);
    const spec = await res.json();
    const known = ['biomolex-model/1', 'nusascreen-model/1'];
    if (!known.includes(spec.schema)) throw new Error(`Skema model.json tidak dikenali: ${spec.schema}`);
    return new Sglt2Model(spec);
  }

  get label() {
    if (this.kind === 'minmax_svr') return `Multi-FP + MinMax-SVR (n=${this.ref.n})`;
    return `Tanimoto NN demo (n=${this.ref.n})`;
  }

  get nReference() { return this.ref.n || 0; }

  /** Kemiripan struktur tertinggi ke senyawa rujukan + identitasnya. */
  similarity(morganBits) {
    const bits = this.ref.morgan_bits || [];
    let best = -1; let bestIdx = -1;
    const scored = new Array(bits.length);
    for (let i = 0; i < bits.length; i += 1) {
      const s = tanimoto(morganBits, bits[i]);
      scored[i] = s;
      if (s > best) { best = s; bestIdx = i; }
    }
    const order = scored
      .map((s, i) => [s, i])
      .sort((x, y) => y[0] - x[0])
      .slice(0, 5)
      .map(([s, i]) => ({
        similarity: s,
        label: this.ref.labels?.[i] ?? `#${i}`,
        pic50: this.ref.pic50?.[i],
        smiles: this.ref.smiles?.[i],
        source: this.ref.sources?.[i],
      }));
    return { max: Math.max(best, 0), index: bestIdx, neighbours: order, scored };
  }

  /** Label kepercayaan dari Tanimoto maksimum. */
  static confidenceOf(sim) {
    if (sim >= CONF_HIGH) return 'tinggi';
    if (sim >= CONF_MID) return 'sedang';
    return 'rendah';
  }

  /**
   * Prediksi pIC50 + IC50 (nM) + applicability domain.
   * @param {{all:number[], morgan:number[]}} fp hasil chem.readSmiles().fp
   */
  predict(fp) {
    const sim = this.similarity(fp.morgan);
    let pic50;

    if (this.kind === 'minmax_svr') {
      let sum = this.intercept;
      for (let i = 0; i < this.sv.length; i += 1) sum += this.dual[i] * tanimoto(fp.all, this.sv[i]);
      pic50 = sum;
    } else {
      const k = this.spec.hyperparams?.k ?? 3;
      const power = this.spec.hyperparams?.power ?? 3;
      const top = sim.scored
        .map((s, i) => [s, i])
        .sort((a, b) => b[0] - a[0])
        .slice(0, k);
      let num = 0; let den = 0;
      for (const [s, i] of top) {
        const w = (s + 1e-6) ** power;
        num += w * this.ref.pic50[i];
        den += w;
      }
      /*
       * Penyusutan ke nilai dasar.
       * Senyawa rujukan mode demo semuanya tergolong poten, sehingga rata-ratanya
       * TIDAK boleh dipakai sebagai nilai dasar: senyawa yang sama sekali tidak mirip
       * akan ikut terangkat menjadi "sangat poten". Nilai dasar yang dipakai adalah
       * rata-rata prediksi model final pada 243.330 senyawa bahan alam COCONUT
       * (pIC50 5,91 — Notebook 03), yaitu perilaku nyata model untuk senyawa di luar
       * wilayah kepercayaan. Penyusutan memakai kuadrat agar kemiripan rendah
       * benar-benar ditarik ke nilai dasar.
       */
      const prior = this.spec.performance?.prior_pic50 ?? 5.91;
      const knn = den > 0 ? num / den : prior;
      const shrink = Math.min(1, Math.max(0, sim.max / CONF_HIGH)) ** 2;
      pic50 = shrink * knn + (1 - shrink) * prior;
    }

    pic50 = Math.max(2, Math.min(12, pic50));
    const confidence = Sglt2Model.confidenceOf(sim.max);
    const sd = this.sdFor(sim.max, confidence);

    return {
      pic50,
      ic50nM: 10 ** (9 - pic50),
      ic50Low: 10 ** (9 - (pic50 + sd)),
      ic50High: 10 ** (9 - (pic50 - sd)),
      pic50Low: pic50 - sd,
      pic50High: pic50 + sd,
      sd,
      similarity: sim.max,
      confidence,
      nearest: sim.neighbours[0] || null,
      neighbours: sim.neighbours,
      potencyClass: potencyClass(pic50),
      modelKind: this.kind,
      isDemo: this.isDemo,
    };
  }

  /**
   * Simpangan galat yang dipakai untuk rentang ketidakpastian.
   * Memakai selang kemiripan yang paling sesuai bila model menyediakannya, agar
   * senyawa yang sangat mirip data latih tidak ikut memakai galat senyawa jauh.
   */
  sdFor(similarity, confidence) {
    if (Array.isArray(this.sdBins)) {
      const b = this.sdBins.find((x) => similarity >= x.lo && similarity < x.hi);
      if (b && Number.isFinite(b.rmse)) return b.rmse;
    }
    return this.residualSd[confidence] ?? 0.9;
  }
}

/** Kelas potensi berdasarkan IC50, mengikuti ambang yang dipakai pada Notebook 03. */
export function potencyClass(pic50) {
  if (pic50 >= 8) return { key: 'sangat-poten', label: 'Sangat poten', detail: 'IC50 ≤ 10 nM — setara obat gliflozin', tone: 'good' };
  if (pic50 >= 7) return { key: 'poten', label: 'Poten', detail: 'IC50 ≤ 100 nM — ambang kandidat pada screening', tone: 'good' };
  if (pic50 >= 6) return { key: 'sedang', label: 'Aktivitas sedang', detail: 'IC50 0,1 - 1 µM', tone: 'warning' };
  if (pic50 >= 5) return { key: 'lemah', label: 'Lemah', detail: 'IC50 1 - 10 µM', tone: 'serious' };
  return { key: 'tidak-aktif', label: 'Tidak menjanjikan', detail: 'IC50 > 10 µM', tone: 'critical' };
}

/** Format IC50 dengan satuan yang mudah dibaca. */
export function formatIC50(nM) {
  if (!Number.isFinite(nM)) return '-';
  if (nM >= 1e6) return `${(nM / 1e6).toFixed(nM / 1e6 >= 100 ? 0 : 1)} mM`;
  if (nM >= 1e3) return `${(nM / 1e3).toFixed(nM / 1e3 >= 100 ? 0 : 1)} µM`;
  if (nM >= 100) return `${nM.toFixed(0)} nM`;
  if (nM >= 10) return `${nM.toFixed(1)} nM`;
  return `${nM.toFixed(2)} nM`;
}
