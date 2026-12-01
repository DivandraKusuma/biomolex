#!/usr/bin/env python3
"""
03_build_assets.py — membuat aset untuk aplikasi web
=====================================================

Menghasilkan dua berkas:

1. `data/molecules3d.json`
   Konformer 3D NYATA hasil perhitungan RDKit (ETKDG + optimasi medan gaya MMFF94)
   untuk senyawa yang ditampilkan di aplikasi. Bukan gambar, bukan animasi palsu:
   koordinat x/y/z tiap atom beserta ikatannya, sehingga penampil 3D di peramban
   memutar molekul yang sebenarnya.

2. `data/plants_id.json`
   Indeks "senyawa -> tumbuhan sumber" dengan penanda tumbuhan Indonesia,
   dicocokkan lewat InChIKey (dan 14 karakter pertamanya bila stereokimia berbeda).

Jalankan:
    python tools/03_build_assets.py
"""

from __future__ import annotations

import json
from datetime import date
from pathlib import Path

import numpy as np
from rdkit import Chem, RDLogger
from rdkit.Chem import AllChem, Descriptors

RDLogger.DisableLog("rdApp.*")

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"

# ---------------------------------------------------------------------------
# Senyawa yang ditampilkan di aplikasi.
#   kunci, nama, SMILES, MW harapan (pemeriksaan struktur), golongan, catatan
# ---------------------------------------------------------------------------
SHOWCASE = [
    ("phlorizin", "Phlorizin", "OC[C@H]1O[C@@H](Oc2cc(O)cc(O)c2C(=O)CCc2ccc(O)cc2)[C@H](O)[C@@H](O)[C@@H]1O", 436.41,
     "Dihidrokalkon O-glikosida", "Senyawa dari kulit akar apel yang membuka jalan seluruh obat SGLT2."),
    ("dapagliflozin", "Dapagliflozin", "CCOc1ccc(Cc2cc([C@@H]3O[C@H](CO)[C@@H](O)[C@H](O)[C@H]3O)ccc2Cl)cc1", 408.88,
     "C-aril glukosida", "Obat diabetes tipe 2 yang sudah dipakai di klinik."),
    ("empagliflozin", "Empagliflozin", "OC[C@H]1O[C@@H](c2ccc(Cl)c(Cc3ccc(O[C@H]4CCOC4)cc3)c2)[C@H](O)[C@@H](O)[C@@H]1O", 450.92,
     "C-aril glukosida", "Obat SGLT2 generasi baru dengan selektivitas tinggi."),
    ("canagliflozin", "Canagliflozin", "OC[C@H]1O[C@@H](c2ccc(C)c(Cc3ccc(-c4ccc(F)cc4)s3)c2)[C@H](O)[C@@H](O)[C@@H]1O", 444.52,
     "C-aril glukosida", "Obat SGLT2 dengan cincin tiofena pada strukturnya."),
    ("mangiferin", "Mangiferin", "OC[C@H]1O[C@H](c2c(O)cc(O)c3c2oc2cc(O)c(O)cc2c3=O)[C@H](O)[C@@H](O)[C@@H]1O", 422.34,
     "Xanton C-glikosida", "Senyawa khas daun mangga, bergugus gula seperti obat SGLT2."),
    ("vitexin", "Vitexin", "OC[C@H]1O[C@H](c2c(O)cc(O)c3c2oc(-c2ccc(O)cc2)cc3=O)[C@H](O)[C@@H](O)[C@@H]1O", 432.38,
     "Flavon C-glikosida", "Banyak terdapat pada kulit biji kacang hijau."),
    ("orientin", "Orientin", "OC[C@H]1O[C@H](c2c(O)cc(O)c3c2oc(-c2ccc(O)c(O)c2)cc3=O)[C@H](O)[C@@H](O)[C@@H]1O", 448.38,
     "Flavon C-glikosida", "Ditemukan pada herba meniran dan daun kemangi."),
    ("nothofagin", "Nothofagin", "OC[C@H]1O[C@H](c2c(O)cc(O)c(C(=O)CCc3ccc(O)cc3)c2O)[C@H](O)[C@@H](O)[C@@H]1O", 436.41,
     "Dihidrokalkon C-glikosida", "Kerabat phlorizin dengan ikatan karbon-gula yang lebih kuat."),
    ("kuersetin", "Kuersetin", "O=c1c(O)c(-c2ccc(O)c(O)c2)oc2cc(O)cc(O)c12", 302.24,
     "Flavonol", "Flavonoid paling umum: kelor, bawang merah, jambu biji, teh."),
    ("kurkumin", "Kurkumin", "COc1cc(/C=C/C(=O)CC(=O)/C=C/c2ccc(O)c(OC)c2)ccc1O", 368.39,
     "Diarilheptanoid", "Pigmen kuning pada kunyit dan temulawak."),
    ("naringenin", "Naringenin", "O=C1CC(c2ccc(O)cc2)Oc2cc(O)cc(O)c21", 272.26,
     "Flavanon", "Flavonoid khas buah jeruk."),
    ("berberin", "Berberin", "COc1ccc2cc3[n+](cc2c1OC)CCc1cc2c(cc13)OCO2", 336.37,
     "Alkaloid isokuinolin", "Senyawa kuning dari akar kuning dan kayu kuning."),
    ("kafeina", "Kafeina", "Cn1cnc2c1c(=O)n(C)c(=O)n2C", 194.19,
     "Alkaloid purin", "Pembanding negatif: bukan penghambat SGLT2."),
    ("glukosa", "Beta-D-glukosa", "OC[C@H]1O[C@@H](O)[C@H](O)[C@@H](O)[C@@H]1O", 180.16,
     "Monosakarida", "Molekul gula yang diangkut oleh protein SGLT2."),
]

# Warna CPK untuk penampil 3D (dipakai juga oleh viewer3d.js sebagai cadangan)
CPK = {"C": "#7c6f9e", "N": "#4f7fe0", "O": "#e0576b", "S": "#e0b23c",
       "Cl": "#45c47d", "F": "#56d6a8", "Br": "#c0724a", "P": "#e08a3c",
       "H": "#c8c3dc", "I": "#9b59d0"}
RADIUS = {"C": 0.70, "N": 0.65, "O": 0.63, "S": 1.02, "Cl": 0.99, "F": 0.57,
          "Br": 1.14, "P": 1.07, "H": 0.35, "I": 1.33}


def conformer3d(smiles: str, seed: int = 42) -> dict | None:
    """Hasilkan satu konformer 3D terbaik dengan ETKDG lalu optimasi MMFF94."""
    mol = Chem.MolFromSmiles(smiles)
    if mol is None:
        return None
    molh = Chem.AddHs(mol)
    params = AllChem.ETKDGv3()
    params.randomSeed = seed
    # beberapa konformer, pilih yang energinya paling rendah
    ids = AllChem.EmbedMultipleConfs(molh, numConfs=8, params=params)
    if not ids:
        if AllChem.EmbedMolecule(molh, randomSeed=seed, useRandomCoords=True) != 0:
            return None
        ids = [0]
    try:
        res = AllChem.MMFFOptimizeMoleculeConfs(molh, maxIters=800)
        best = int(np.argmin([e for _, e in res]))
    except Exception:
        best = 0
    molh = Chem.RemoveHs(molh)
    conf = molh.GetConformer(ids[best] if best < len(ids) else 0)

    pos = np.array([[conf.GetAtomPosition(i).x, conf.GetAtomPosition(i).y, conf.GetAtomPosition(i).z]
                    for i in range(molh.GetNumAtoms())])
    pos -= pos.mean(axis=0)                       # pusatkan di titik nol
    scale = float(np.abs(pos).max()) or 1.0

    atoms = [{"e": a.GetSymbol(),
              "p": [round(float(v), 3) for v in pos[a.GetIdx()]],
              "r": RADIUS.get(a.GetSymbol(), 0.7),
              "c": CPK.get(a.GetSymbol(), "#9aa0b4")}
             for a in molh.GetAtoms()]
    bonds = [{"a": b.GetBeginAtomIdx(), "b": b.GetEndAtomIdx(),
              "o": 2 if b.GetBondTypeAsDouble() >= 2 else 1,
              "ar": bool(b.GetIsAromatic())}
             for b in molh.GetBonds()]
    return {"atoms": atoms, "bonds": bonds, "scale": round(scale, 3),
            "n_atoms": len(atoms), "n_bonds": len(bonds)}


def build_molecules() -> None:
    out, problems = {}, []
    print("Membuat konformer 3D (ETKDG + MMFF94)")
    for key, name, smiles, mw_expect, klass, note in SHOWCASE:
        mol = Chem.MolFromSmiles(smiles)
        if mol is None:
            problems.append(f"{name}: SMILES tidak valid")
            continue
        mw = Descriptors.MolWt(mol)
        if abs(mw - mw_expect) > 1.5:
            problems.append(f"{name}: MW {mw:.2f} != harapan {mw_expect:.2f}")
            continue
        geo = conformer3d(smiles)
        if geo is None:
            problems.append(f"{name}: gagal membuat konformer 3D")
            continue
        out[key] = {
            "key": key, "name": name, "class": klass, "note": note,
            "smiles": Chem.MolToSmiles(mol),
            "inchikey": Chem.MolToInchiKey(mol),
            "mw": round(mw, 2),
            **geo,
        }
        print(f"  OK  {name:<16s} MW={mw:7.2f}  {geo['n_atoms']:>3d} atom  {geo['n_bonds']:>3d} ikatan")

    if problems:
        print("\nPERIKSA:")
        for p in problems:
            print("  -", p)
        raise SystemExit(1)

    by_key = {v["inchikey"]: k for k, v in out.items()}
    payload = {"meta": {"generated": date.today().isoformat(),
                        "method": "RDKit ETKDGv3 (8 konformer) + optimasi MMFF94, konformer energi terendah",
                        "n": len(out),
                        "note": "Koordinat 3D sebenarnya, bukan ilustrasi. Hidrogen disembunyikan agar ringan."},
               "molecules": out,
               "by_inchikey": by_key,
               "cpk": CPK}
    path = DATA / "molecules3d.json"
    path.write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")
    print(f"\n-> {path} ({path.stat().st_size/1024:.0f} KB, {len(out)} molekul)")


# ---------------------------------------------------------------------------
# Indeks tumbuhan
#   nama, golongan, SMILES, MW harapan, [(spesies, nama lokal, bagian, Indonesia?)]
# ---------------------------------------------------------------------------
PLANTS = [
    ("Mangiferin", "Xanton C-glikosida",
     "OC[C@H]1O[C@H](c2c(O)cc(O)c3c2oc2cc(O)c(O)cc2c3=O)[C@H](O)[C@@H](O)[C@@H]1O", 422.34,
     [("Mangifera indica", "Mangga", "Daun dan kulit batang", True),
      ("Anemarrhena asphodeloides", "", "Rimpang", False)]),
    ("Vitexin", "Flavon C-glikosida",
     "OC[C@H]1O[C@H](c2c(O)cc(O)c3c2oc(-c2ccc(O)cc2)cc3=O)[C@H](O)[C@@H](O)[C@@H]1O", 432.38,
     [("Vigna radiata", "Kacang hijau", "Kulit biji", True),
      ("Vitex trifolia", "Legundi", "Daun", True),
      ("Passiflora edulis", "Markisa", "Daun", True)]),
    ("Orientin", "Flavon C-glikosida",
     "OC[C@H]1O[C@H](c2c(O)cc(O)c3c2oc(-c2ccc(O)c(O)c2)cc3=O)[C@H](O)[C@@H](O)[C@@H]1O", 448.38,
     [("Phyllanthus niruri", "Meniran", "Herba", True),
      ("Ocimum basilicum", "Kemangi", "Daun", True)]),
    ("Phlorizin", "Dihidrokalkon O-glikosida",
     "OC[C@H]1O[C@@H](Oc2cc(O)cc(O)c2C(=O)CCc2ccc(O)cc2)[C@H](O)[C@@H](O)[C@@H]1O", 436.41,
     [("Malus domestica", "Apel", "Kulit akar dan kulit buah", True),
      ("Pyrus communis", "Pir", "Kulit", False)]),
    ("Phloretin", "Dihidrokalkon",
     "O=C(CCc1ccc(O)cc1)c1c(O)cc(O)cc1O", 274.27,
     [("Malus domestica", "Apel", "Kulit buah", True)]),
    ("Nothofagin", "Dihidrokalkon C-glikosida",
     "OC[C@H]1O[C@H](c2c(O)cc(O)c(C(=O)CCc3ccc(O)cc3)c2O)[C@H](O)[C@@H](O)[C@@H]1O", 436.41,
     [("Aspalathus linearis", "Rooibos", "Daun", False)]),
    ("Kuersetin", "Flavonol",
     "O=c1c(O)c(-c2ccc(O)c(O)c2)oc2cc(O)cc(O)c12", 302.24,
     [("Moringa oleifera", "Kelor", "Daun", True),
      ("Allium cepa", "Bawang merah", "Umbi", True),
      ("Psidium guajava", "Jambu biji", "Daun", True),
      ("Camellia sinensis", "Teh", "Daun", True)]),
    ("Kaempferol", "Flavonol",
     "O=c1c(O)c(-c2ccc(O)cc2)oc2cc(O)cc(O)c12", 286.24,
     [("Moringa oleifera", "Kelor", "Daun", True),
      ("Carica papaya", "Pepaya", "Daun", True),
      ("Camellia sinensis", "Teh", "Daun", True)]),
    ("Mirisetin", "Flavonol",
     "O=c1c(O)c(-c2cc(O)c(O)c(O)c2)oc2cc(O)cc(O)c12", 318.24,
     [("Syzygium cumini", "Jamblang (duwet)", "Buah dan daun", True),
      ("Camellia sinensis", "Teh", "Daun", True)]),
    ("Apigenin", "Flavon",
     "O=c1cc(-c2ccc(O)cc2)oc2cc(O)cc(O)c12", 270.24,
     [("Apium graveolens", "Seledri", "Daun", True),
      ("Ocimum basilicum", "Kemangi", "Daun", True)]),
    ("Luteolin", "Flavon",
     "O=c1cc(-c2ccc(O)c(O)c2)oc2cc(O)cc(O)c12", 286.24,
     [("Orthosiphon aristatus", "Kumis kucing", "Daun", True),
      ("Ocimum basilicum", "Kemangi", "Daun", True),
      ("Apium graveolens", "Seledri", "Daun", True)]),
    ("Naringenin", "Flavanon",
     "O=C1CC(c2ccc(O)cc2)Oc2cc(O)cc(O)c21", 272.26,
     [("Citrus aurantifolia", "Jeruk nipis", "Buah", True),
      ("Citrus maxima", "Jeruk bali", "Kulit buah", True)]),
    ("Hesperetin", "Flavanon",
     "COc1ccc(C2CC(=O)c3c(O)cc(O)cc3O2)cc1O", 302.28,
     [("Citrus sinensis", "Jeruk manis", "Buah", True),
      ("Citrus reticulata", "Jeruk keprok", "Kulit buah", True)]),
    ("Rutin", "Flavonol O-glikosida",
     "C[C@@H]1O[C@@H](OC[C@H]2O[C@@H](Oc3c(-c4ccc(O)c(O)c4)oc4cc(O)cc(O)c4c3=O)[C@H](O)[C@@H](O)[C@@H]2O)[C@H](O)[C@H](O)[C@H]1O", 610.52,
     [("Moringa oleifera", "Kelor", "Daun", True),
      ("Ruta graveolens", "Inggu", "Herba", True),
      ("Capsicum annuum", "Cabai", "Buah", True)]),
    ("(+)-Katekin", "Flavan-3-ol",
     "O[C@@H]1[C@H](c2ccc(O)c(O)c2)Oc2cc(O)cc(O)c2C1", 290.27,
     [("Uncaria gambir", "Gambir", "Daun dan ranting", True),
      ("Camellia sinensis", "Teh", "Daun", True)]),
    ("Epigalokatekin galat (EGCG)", "Flavan-3-ol galat",
     "O=C(O[C@H]1Cc2c(O)cc(O)cc2O[C@@H]1c1cc(O)c(O)c(O)c1)c1cc(O)c(O)c(O)c1", 458.37,
     [("Camellia sinensis", "Teh", "Daun muda", True)]),
    ("Asam klorogenat", "Asam fenolik",
     "O=C(/C=C/c1ccc(O)c(O)c1)O[C@@H]1C[C@](O)(C(=O)O)C[C@@H](O)[C@H]1O", 354.31,
     [("Coffea arabica", "Kopi arabika", "Biji", True),
      ("Ipomoea batatas", "Ubi jalar", "Daun", True)]),
    ("Kurkumin", "Diarilheptanoid",
     "COc1cc(/C=C/C(=O)CC(=O)/C=C/c2ccc(O)c(OC)c2)ccc1O", 368.38,
     [("Curcuma longa", "Kunyit", "Rimpang", True),
      ("Curcuma xanthorrhiza", "Temulawak", "Rimpang", True)]),
    ("Berberin", "Alkaloid isokuinolin",
     "COc1ccc2cc3[n+](cc2c1OC)CCc1cc2c(cc13)OCO2", 336.36,
     [("Arcangelisia flava", "Akar kuning", "Batang dan akar", True),
      ("Coscinium fenestratum", "Kayu kuning", "Batang", True)]),
    ("Piperin", "Alkaloid amida",
     "O=C(/C=C/C=C/c1ccc2c(c1)OCO2)N1CCCCC1", 285.34,
     [("Piper nigrum", "Lada hitam", "Buah", True),
      ("Piper retrofractum", "Cabe jawa", "Buah", True)]),
    ("6-Gingerol", "Gingerol",
     "CCCCC[C@@H](O)CC(=O)CCc1ccc(O)c(OC)c1", 294.39,
     [("Zingiber officinale", "Jahe", "Rimpang", True)]),
    ("Eugenol", "Fenilpropanoid",
     "C=CCc1ccc(O)c(OC)c1", 164.20,
     [("Syzygium aromaticum", "Cengkeh", "Bunga kering", True),
      ("Cinnamomum burmannii", "Kayu manis", "Kulit batang", True)]),
]


def build_plants() -> None:
    entries, skeleton, problems = {}, {}, []
    print("\nMembuat indeks tumbuhan")
    for name, klass, smiles, mw_expect, plants in PLANTS:
        mol = Chem.MolFromSmiles(smiles)
        if mol is None:
            problems.append(f"{name}: SMILES tidak valid")
            continue
        mw = Descriptors.MolWt(mol)
        if abs(mw - mw_expect) > 1.5:
            problems.append(f"{name}: MW {mw:.2f} != harapan {mw_expect:.2f}")
            continue
        key = Chem.MolToInchiKey(mol)
        entries[key] = {
            "compound": name, "class": klass, "smiles": Chem.MolToSmiles(mol),
            "inchikey": key, "mw": round(mw, 2),
            "plants": [{"species": sp, "local": loc, "part": part, "indonesia": bool(ind)}
                       for sp, loc, part, ind in plants],
        }
        skeleton.setdefault(key.split("-")[0], key)
        n_id = sum(1 for p in plants if p[3])
        print(f"  OK  {name:<30s} {key}  ({n_id}/{len(plants)} Indonesia)")

    if problems:
        print("\nPERIKSA:")
        for p in problems:
            print("  -", p)
        raise SystemExit(1)

    species = {p["species"] for e in entries.values() for p in e["plants"]}
    payload = {
        "meta": {"generated": date.today().isoformat(),
                 "n_compounds": len(entries), "n_species": len(species),
                 "source": "Kurasi literatur fitokimia (tools/03_build_assets.py)",
                 "matching": "InChIKey penuh, lalu 14 karakter pertama (lapisan konektivitas)",
                 "disclaimer": ("Indeks ini bukan hasil kueri IBFI. Entri yang tidak ditemukan berarti "
                                "belum tercatat di indeks lokal, bukan tidak ada di alam.")},
        "entries": entries, "skeleton_index": skeleton,
    }
    path = DATA / "plants_id.json"
    path.write_text(json.dumps(payload, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"\n-> {path} ({len(entries)} senyawa, {len(species)} spesies)")


if __name__ == "__main__":
    DATA.mkdir(parents=True, exist_ok=True)
    build_molecules()
    build_plants()
