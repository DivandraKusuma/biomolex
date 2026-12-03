/**
 * plants.js, plant-source lookup, a local stand-in for IBFI
 *
 * IBFI publishes no API a browser can call, and the page it referenced now returns
 * 404, so the app carries a local index, `data/plants_id.json`, curated from the
 * phytochemistry literature, and links out to KNApSAcK and COCONUT for verification.
 *
 * The result states its own status plainly, as section 5d of the brief asks:
 *   found         : the compound is in the index
 *   skeleton      : kerangka struktur cocok, stereokimia berbeda
 *   not_in_index  : absent from the local index, which does NOT mean absent from nature
 *   no_key        : the InChIKey could not be computed, so no lookup was possible
 */

export class PlantIndex {
  constructor(payload) {
    this.meta = payload.meta || {};
    this.entries = payload.entries || {};
    this.skeletons = payload.skeleton_index || {};
    this.custom = false;
  }

  static async load(url = 'data/plants_id.json') {
    const res = await fetch(url, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`Could not load ${url}`);
    return new PlantIndex(await res.json());
  }

  get size() { return Object.keys(this.entries).length; }

  get speciesCount() {
    return new Set(Object.values(this.entries).flatMap((e) => e.plants.map((p) => p.species))).size;
  }

  lookup(inchikey) {
    if (!inchikey) return { status: 'no_key' };
    if (this.entries[inchikey]) return { status: 'found', record: this.entries[inchikey] };
    const skel = inchikey.split('-')[0];
    if (this.skeletons[skel] && this.entries[this.skeletons[skel]]) {
      return { status: 'skeleton', record: this.entries[this.skeletons[skel]] };
    }
    return { status: 'not_in_index' };
  }

  /** Every Indonesian species in the index, for the summary line. */
  indonesianSpecies() {
    const map = new Map();
    for (const e of Object.values(this.entries)) {
      for (const p of e.plants) {
        if (!p.indonesia) continue;
        const k = p.species;
        if (!map.has(k)) map.set(k, { species: k, local: p.local, compounds: [] });
        map.get(k).compounds.push(e.compound);
      }
    }
    return [...map.values()].sort((a, b) => b.compounds.length - a.compounds.length);
  }

  /**
   * Replace the index with the user's own plant-source table.
   * Recognised columns: inchikey, compound/name, species/plant, local/nama_lokal,
   * part/bagian, reference/referensi.
   */
  replaceFromRows(rows) {
    const entries = {};
    const skeletons = {};
    const pick = (row, keys) => {
      for (const k of keys) {
        const hit = Object.keys(row).find((c) => c.toLowerCase().replace(/[^a-z]/g, '') === k);
        if (hit && row[hit]) return String(row[hit]).trim();
      }
      return '';
    };
    for (const row of rows) {
      const key = pick(row, ['inchikey', 'inchikeystd', 'standardinchikey']);
      if (!key) continue;
      const species = pick(row, ['species', 'plant', 'plantspecies', 'organism', 'organisms']);
      if (!species) continue;
      if (!entries[key]) {
        entries[key] = {
          compound: pick(row, ['compound', 'name', 'compoundname']) || key.slice(0, 14),
          class: pick(row, ['class', 'npclass', 'golongan']),
          smiles: pick(row, ['smiles', 'smilesstd', 'canonicalsmiles']),
          inchikey: key,
          plants: [],
        };
        skeletons[key.split('-')[0]] = key;
      }
      for (const sp of species.split(/[|;]/).map((s) => s.trim()).filter(Boolean)) {
        entries[key].plants.push({
          species: sp,
          local: pick(row, ['local', 'namalokal', 'localname', 'indonesianname']),
          part: pick(row, ['part', 'bagian', 'plantpart']),
          reference: pick(row, ['reference', 'referensi', 'doi', 'dois']),
          indonesia: true,
        });
      }
    }
    this.entries = entries;
    this.skeletons = skeletons;
    this.custom = true;
    this.meta = {
      ...this.meta,
      source: 'Diunggah pengguna (hasil pencarian IBFI)',
      n_compounds: Object.keys(entries).length,
    };
    return Object.keys(entries).length;
  }
}

export const STATUS_TEXT = {
  found: { label: 'Found in index', tone: 'good', icon: '+' },
  skeleton: { label: 'Skeleton match, different stereochemistry', tone: 'warn', icon: '~' },
  not_in_index: { label: 'Not in the local index', tone: 'neutral', icon: '-' },
  no_key: { label: 'InChIKey unavailable, lookup not possible', tone: 'bad', icon: '!' },
};
