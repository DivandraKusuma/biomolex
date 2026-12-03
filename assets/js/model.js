/**
 * model.js, inferensi pIC50 di browser
 *
 * Dua jenis model didukung (lihat data/model.json, kunci "kind"):
 *   1. "minmax_svr"    : the trained model, exported from notebooks 02/03.
 *        pIC50 = sum_i  dual_coef_i * K(x, sv_i) + intercept
 *        K = the MinMax kernel; on binary vectors it is identical to Tanimoto.
 *   2. "tanimoto_knn"  : demo mode. A weighted mean of the pIC50 of the k nearest
 *        neighbours, the baseline method the brief asks for in section 4.
 *
 * The applicability domain uses a 2048-bit Morgan Tanimoto against the reference set,
 * on the same cut-offs as notebook 03: >= 0.5 high | 0.3-0.5 moderate | < 0.3 low.
 */

const CONF_HIGH = 0.5;
const CONF_MID = 0.3;

/**
 * Where the confidence cut-offs come from.
 *
 * The 0.30 and 0.50 Tanimoto cuts are this project's own choice, not a value
 * taken from a paper, so the interface shows them as a choice and prints the
 * held-out error measured in each band beside them. The framework for defining
 * a domain at all is OECD Principle 3; the methodology references below are
 * where that framework is worked out for similarity-based domains.
 */
export const THRESHOLDS = {
  high: CONF_HIGH,
  mid: CONF_MID,
  basis: 'Chosen for this study, then checked against the held-out test set.',
  references: [
    { text: 'OECD (2007) Guidance Document on the Validation of (Q)SAR Models, Principle 3: a defined domain of applicability.',
      url: 'https://doi.org/10.1787/9789264085442-en' },
    { text: 'Sheridan RP et al. (2004) Similarity to molecules in the training set is a good discriminator for prediction accuracy in QSAR. J Chem Inf Comput Sci 44:1912-28.',
      url: 'https://doi.org/10.1021/ci049782w' },
    { text: 'Sahigara F et al. (2012) Comparison of different approaches to define the applicability domain of QSAR models. Molecules 17:4791-810.',
      url: 'https://doi.org/10.3390/molecules17054791' },
  ],
};

/** Tanimoto between two already-sorted lists of bit indices. */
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
  // The SGLT2 pIC50 model, running entirely in the browser.
  constructor(spec) {
    this.spec = spec;
    this.kind = spec.kind;
    this.ref = spec.reference || {};
    this.sv = spec.sv_bits || [];
    this.dual = spec.dual_coef || [];
    this.intercept = spec.intercept ?? 0;
    const sd = spec.performance?.residual_sd_by_similarity || {};
    this.residualSd = {
      high: sd.high ?? 0.5,
      moderate: sd.moderate ?? 0.84,
      low: sd.low ?? 0.9,
    };
    // Error spread per similarity bin, finer than the three named bands.
    this.sdBins = spec.performance?.sd_bins || null;
    /** ChEMBL id -> {name, status}. Filled in by the app once names are loaded. */
    this.names = {};
    this.isDemo = (spec.performance?.mode || '').toUpperCase() === 'DEMO';
  }

  static async load(url = 'data/model.json') {
    const res = await fetch(url, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`Could not load ${url} (HTTP ${res.status})`);
    const spec = await res.json();
    const known = ['biomolex-model/1', 'nusascreen-model/1'];
    if (!known.includes(spec.schema)) throw new Error(`Unrecognised model.json schema: ${spec.schema}`);
    return new Sglt2Model(spec);
  }

  /** Attach the ChEMBL name lookup so neighbours can be shown by common name. */
  setNames(map) { this.names = map || {}; return this; }

  /**
   * Turn a bare ChEMBL identifier into something a reader recognises.
   * Most training compounds are unnamed research chemicals, so the identifier
   * stays visible rather than being replaced by an invented label.
   */
  describe(id) {
    const hit = this.names[id];
    return {
      id,
      name: hit?.name || null,
      status: hit?.status || null,
      display: hit?.name || id,
      named: Boolean(hit?.name),
    };
  }

  /** The two compounds every reading is reported against. */
  get anchors() {
    const pick = (id, note) => {
      const i = this.ref.labels?.indexOf(id);
      if (i === undefined || i < 0) return null;
      const d = this.describe(id);
      return { id, label: d.display, pic50: this.ref.pic50[i], note, smiles: this.ref.smiles?.[i] };
    };
    return [
      pick('CHEMBL245067', 'the natural product the whole drug class came from'),
      pick('CHEMBL429910', 'approved SGLT2 inhibitor'),
    ].filter(Boolean);
  }

  get label() {
    if (this.kind === 'minmax_svr') return `Multi-FP + MinMax-SVR (n=${this.ref.n})`;
    return `Tanimoto nearest neighbour (n=${this.ref.n})`;
  }

  get nReference() { return this.ref.n || 0; }

  /** The highest structural similarity to a reference compound, and which one. */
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
      .map(([s, i]) => {
        const id = this.ref.labels?.[i] ?? `#${i}`;
        return {
          similarity: s,
          ...this.describe(id),
          pic50: this.ref.pic50?.[i],
          smiles: this.ref.smiles?.[i],
        };
      });
    return { max: Math.max(best, 0), index: bestIdx, neighbours: order, scored };
  }

  /** Confidence label, from the highest Tanimoto. */
  static confidenceOf(sim) {
    if (sim >= CONF_HIGH) return 'high';
    if (sim >= CONF_MID) return 'moderate';
    return 'low';
  }

  /**
   * Prediksi pIC50 + IC50 (nM) + applicability domain.
   * @param {{all:number[], morgan:number[]}} fp from chem.readSmiles().fp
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
       * Shrinkage towards a baseline.
       * Senyawa rujukan mode demo semuanya tergolong poten, sehingga rata-ratanya
       * The training mean must NOT be the baseline: a compound unlike anything in
       * the set would then be lifted towards "very potent". The baseline used here is
       * the mean prediction of the final model over 243,330 COCONUT natural products
       * (pIC50 5.91, notebook 03), which is how the model actually behaves outside
       * its domain. The shrinkage is squared so that low similarity is pulled
       * firmly back to that baseline.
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
   * The error spread behind the uncertainty interval.
   * It uses the matching similarity bin where the model file supplies one, so that
   * a compound close to the training set is not charged the error of a distant one.
   */
  sdFor(similarity, confidence) {
    if (Array.isArray(this.sdBins)) {
      const b = this.sdBins.find((x) => similarity >= x.lo && similarity < x.hi);
      if (b && Number.isFinite(b.rmse)) return b.rmse;
    }
    return this.residualSd[confidence] ?? 0.9;
  }
}

/** Potency class from IC50, on the cut-offs used in notebook 03. */
export function potencyClass(pic50) {
  if (pic50 >= 8) return { key: 'drug-like', label: 'Drug-like potency', detail: 'IC50 at or below 10 nM, the range approved gliflozins occupy', tone: 'good' };
  if (pic50 >= 7) return { key: 'potent', label: 'Potent', detail: 'IC50 at or below 100 nM, the screening cut-off used in this study', tone: 'good' };
  if (pic50 >= 6) return { key: 'moderate', label: 'Moderate', detail: 'IC50 between 0.1 and 1 µM', tone: 'warn' };
  if (pic50 >= 5) return { key: 'weak', label: 'Weak', detail: 'IC50 between 1 and 10 µM', tone: 'warn' };
  return { key: 'inactive', label: 'Not promising', detail: 'IC50 above 10 µM', tone: 'bad' };
}

/** Format an IC50 with a readable unit. */
export function formatIC50(nM) {
  if (!Number.isFinite(nM)) return '-';
  if (nM >= 1e6) return `${(nM / 1e6).toFixed(nM / 1e6 >= 100 ? 0 : 1)} mM`;
  if (nM >= 1e3) return `${(nM / 1e3).toFixed(nM / 1e3 >= 100 ? 0 : 1)} µM`;
  if (nM >= 100) return `${nM.toFixed(0)} nM`;
  if (nM >= 10) return `${nM.toFixed(1)} nM`;
  return `${nM.toFixed(2)} nM`;
}
