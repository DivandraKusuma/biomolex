/**
 * plants.js — pencarian sumber tumbuhan (pengganti lokal untuk IBFI)
 *
 * IBFI belum menyediakan API publik yang dapat dipanggil langsung dari browser,
 * sehingga aplikasi memakai indeks lokal `data/plants_id.json` (kurasi literatur
 * fitokimia) dan selalu menyediakan tautan untuk verifikasi manual ke IBFI.
 *
 * Status hasil dibedakan dengan jelas, sesuai permintaan brief bagian 5d:
 *   found         : senyawa ada di indeks
 *   skeleton      : kerangka struktur cocok, stereokimia berbeda
 *   not_in_index  : tidak ada di indeks lokal (BUKAN berarti tidak ada di alam)
 *   no_key        : InChIKey gagal dihitung sehingga pencarian tidak dapat dilakukan
 */

export class PlantIndex {
  constructor(payload) {
    this.meta = payload.meta || {};
    this.entries = payload.entries || {};
    this.skeletons = payload.skeleton_index || {};
    this.ibfiEntries = {};
    this.ibfiSkeletons = {};
    this.custom = false;
  }

  static async load(url = 'data/plants_id.json') {
    const res = await fetch(url, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`Tidak dapat memuat ${url}`);
    return new PlantIndex(await res.json());
  }

  attachIbfi(payload) {
    if (!payload) return this;
    this.ibfiEntries = payload.entries || {};
    this.ibfiSkeletons = payload.skeleton_index || {};
    return this;
  }

  get size() { return Object.keys(this.entries).length; }

  get ibfiSize() { return Object.keys(this.ibfiEntries).length; }

  get speciesCount() {
    return new Set(Object.values(this.entries).flatMap((e) => e.plants.map((p) => p.species))).size;
  }

  _lookupIbfi(inchikey) {
    if (!inchikey) return null;
    let rec = this.ibfiEntries[inchikey];
    let matchType = 'exact';
    let matchedKey = inchikey;
    if (!rec) {
      const skel = inchikey.split('-')[0];
      matchedKey = this.ibfiSkeletons[skel];
      rec = matchedKey ? this.ibfiEntries[matchedKey] : null;
      matchType = 'skeleton';
    }
    if (!rec) return null;
    const [id, name, speciesCount, npClass] = rec;
    return {
      id,
      name,
      inchikey: matchedKey,
      match_type: matchType,
      species_count: speciesCount || 0,
      np_class: npClass || '',
      url: `https://ibfi.ibios.org/compounds/${id}`,
    };
  }

  lookup(inchikey) {
    if (!inchikey) return { status: 'no_key' };
    const ibfi = this._lookupIbfi(inchikey);
    if (this.entries[inchikey]) return { status: 'found', record: this.entries[inchikey], ibfi };
    const skel = inchikey.split('-')[0];
    if (this.skeletons[skel] && this.entries[this.skeletons[skel]]) {
      return { status: 'skeleton', record: this.entries[this.skeletons[skel]], ibfi };
    }
    if (ibfi) {
      return {
        status: ibfi.match_type === 'exact' ? 'ibfi_found' : 'ibfi_skeleton',
        ibfi,
      };
    }
    return { status: 'not_in_index' };
  }

  /** Daftar seluruh spesies Indonesia pada indeks, untuk ringkasan. */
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
   * Gantikan indeks dengan hasil pencarian IBFI milik pengguna.
   * Kolom yang dikenali: inchikey, compound/name, species/plant, local/nama_lokal,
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
  found: { label: 'Ditemukan di indeks', tone: 'good', icon: '✓' },
  skeleton: { label: 'Kerangka cocok (stereokimia berbeda)', tone: 'warning', icon: '≈' },
  ibfi_found: { label: 'Tercatat di indeks IBFI', tone: 'good', icon: '✓' },
  ibfi_skeleton: { label: 'Kerangka cocok di indeks IBFI', tone: 'warning', icon: '≈' },
  not_in_index: { label: 'Tidak ada di indeks lokal', tone: 'neutral', icon: '–' },
  no_key: { label: 'InChIKey gagal dihitung — pencarian tidak dapat dilakukan', tone: 'serious', icon: '!' },
};
