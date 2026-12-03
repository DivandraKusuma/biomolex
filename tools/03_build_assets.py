#!/usr/bin/env python3
"""
03_build_assets.py — build the assets the web app reads
=====================================================

It writes two files:

1. `data/molecules3d.json`
   REAL 3D conformers computed by RDKit (ETKDG, then MMFF94 force-field
   optimisation) for the compounds the app shows. Not pictures, not a canned
   animation: x/y/z coordinates per atom with their bonds, so the viewer in the
   browser turns the actual molecule.

2. `data/plants_id.json`
   A "compound -> source plant" index, marking which plants grow in Indonesia,
   matched on InChIKey (and on its first 14 characters where stereochemistry
   differs).

Run:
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
# The compounds the app shows.
#   kunci, nama, SMILES, MW harapan (pemeriksaan struktur), golongan, catatan
# ---------------------------------------------------------------------------
SHOWCASE = [
    ("phlorizin", "Phlorizin", "OC[C@H]1O[C@@H](Oc2cc(O)cc(O)c2C(=O)CCc2ccc(O)cc2)[C@H](O)[C@@H](O)[C@@H]1O", 436.41,
     "Dihydrochalcone O-glycoside", "The apple root-bark compound that opened the way to every SGLT2 drug."),
    ("dapagliflozin", "Dapagliflozin", "CCOc1ccc(Cc2cc([C@@H]3O[C@H](CO)[C@@H](O)[C@H](O)[C@H]3O)ccc2Cl)cc1", 408.88,
     "C-aryl glucoside", "A type 2 diabetes drug already in clinical use."),
    ("empagliflozin", "Empagliflozin", "OC[C@H]1O[C@@H](c2ccc(Cl)c(Cc3ccc(O[C@H]4CCOC4)cc3)c2)[C@H](O)[C@@H](O)[C@@H]1O", 450.92,
     "C-aryl glucoside", "A later SGLT2 drug, more selective over SGLT1."),
    ("canagliflozin", "Canagliflozin", "OC[C@H]1O[C@@H](c2ccc(C)c(Cc3ccc(-c4ccc(F)cc4)s3)c2)[C@H](O)[C@@H](O)[C@@H]1O", 444.52,
     "C-aryl glucoside", "An SGLT2 drug carrying a thiophene ring."),
    ("mangiferin", "Mangiferin", "OC[C@H]1O[C@H](c2c(O)cc(O)c3c2oc2cc(O)c(O)cc2c3=O)[C@H](O)[C@@H](O)[C@@H]1O", 422.34,
     "Xanthone C-glycoside", "Characteristic of mango leaves, sugar-bearing like the SGLT2 drugs."),
    ("vitexin", "Vitexin", "OC[C@H]1O[C@H](c2c(O)cc(O)c3c2oc(-c2ccc(O)cc2)cc3=O)[C@H](O)[C@@H](O)[C@@H]1O", 432.38,
     "Flavone C-glycoside", "Abundant in mung bean seed coat."),
    ("orientin", "Orientin", "OC[C@H]1O[C@H](c2c(O)cc(O)c3c2oc(-c2ccc(O)c(O)c2)cc3=O)[C@H](O)[C@@H](O)[C@@H]1O", 448.38,
     "Flavone C-glycoside", "Reported in Phyllanthus niruri and in basil leaves."),
    ("nothofagin", "Nothofagin", "OC[C@H]1O[C@H](c2c(O)cc(O)c(C(=O)CCc3ccc(O)cc3)c2O)[C@H](O)[C@@H](O)[C@@H]1O", 436.41,
     "Dihydrochalcone C-glycoside", "A phlorizin relative whose carbon-sugar bond resists hydrolysis."),
    ("quercetin", "Quercetin", "O=c1c(O)c(-c2ccc(O)c(O)c2)oc2cc(O)cc(O)c12", 302.24,
     "Flavonol", "The most common dietary flavonoid: moringa, red onion, guava, tea."),
    ("curcumin", "Curcumin", "COc1cc(/C=C/C(=O)CC(=O)/C=C/c2ccc(O)c(OC)c2)ccc1O", 368.39,
     "Diarylheptanoid", "The yellow pigment of turmeric."),
    ("naringenin", "Naringenin", "O=C1CC(c2ccc(O)cc2)Oc2cc(O)cc(O)c21", 272.26,
     "Flavanone", "Characteristic of citrus fruit."),
    ("berberine", "Berberine", "COc1ccc2cc3[n+](cc2c1OC)CCc1cc2c(cc13)OCO2", 336.37,
     "Isoquinoline alkaloid", "A yellow alkaloid from Arcangelisia flava and related roots."),
    ("caffeine", "Caffeine", "Cn1cnc2c1c(=O)n(C)c(=O)n2C", 194.19,
     "Purine alkaloid", "Negative control: not an SGLT2 inhibitor."),
    ("glucose", "Beta-D-glucose", "OC[C@H]1O[C@@H](O)[C@H](O)[C@@H](O)[C@@H]1O", 180.16,
     "Monosaccharide", "The sugar molecule the SGLT2 protein transports."),
]

# CPK colours for the 3D viewer; viewer3d.js carries the same set as a fallback
CPK = {"C": "#7c6f9e", "N": "#4f7fe0", "O": "#e0576b", "S": "#e0b23c",
       "Cl": "#45c47d", "F": "#56d6a8", "Br": "#c0724a", "P": "#e08a3c",
       "H": "#c8c3dc", "I": "#9b59d0"}
RADIUS = {"C": 0.70, "N": 0.65, "O": 0.63, "S": 1.02, "Cl": 0.99, "F": 0.57,
          "Br": 1.14, "P": 1.07, "H": 0.35, "I": 1.33}


def conformer3d(smiles: str, seed: int = 42) -> dict | None:
    """Generate the best single 3D conformer with ETKDG, then optimise it with MMFF94."""
    mol = Chem.MolFromSmiles(smiles)
    if mol is None:
        return None
    molh = Chem.AddHs(mol)
    params = AllChem.ETKDGv3()
    params.randomSeed = seed
    # several conformers, keep the lowest-energy one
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
            problems.append(f"{name}: invalid SMILES")
            continue
        mw = Descriptors.MolWt(mol)
        if abs(mw - mw_expect) > 1.5:
            problems.append(f"{name}: MW {mw:.2f} != harapan {mw_expect:.2f}")
            continue
        geo = conformer3d(smiles)
        if geo is None:
            problems.append(f"{name}: could not generate a 3D conformer")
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
                        "method": "RDKit ETKDGv3 (8 conformers) + MMFF94 optimisation, lowest-energy conformer",
                        "n": len(out),
                        "note": "Real 3D coordinates, not an illustration. Hydrogens are hidden to keep the file small."},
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
    ("Mangiferin", "Xanthone C-glycoside",
     "OC[C@H]1O[C@H](c2c(O)cc(O)c3c2oc2cc(O)c(O)cc2c3=O)[C@H](O)[C@@H](O)[C@@H]1O", 422.34,
     [("Mangifera indica", "Mangga", "Leaf and stem bark", True),
      ("Anemarrhena asphodeloides", "", "Rhizome", False)]),
    ("Vitexin", "Flavone C-glycoside",
     "OC[C@H]1O[C@H](c2c(O)cc(O)c3c2oc(-c2ccc(O)cc2)cc3=O)[C@H](O)[C@@H](O)[C@@H]1O", 432.38,
     [("Vigna radiata", "Kacang hijau", "Seed coat", True),
      ("Vitex trifolia", "Legundi", "Leaf", True),
      ("Passiflora edulis", "Markisa", "Leaf", True)]),
    ("Orientin", "Flavone C-glycoside",
     "OC[C@H]1O[C@H](c2c(O)cc(O)c3c2oc(-c2ccc(O)c(O)c2)cc3=O)[C@H](O)[C@@H](O)[C@@H]1O", 448.38,
     [("Phyllanthus niruri", "Meniran", "Whole herb", True),
      ("Ocimum basilicum", "Kemangi", "Leaf", True)]),
    ("Phlorizin", "Dihydrochalcone O-glycoside",
     "OC[C@H]1O[C@@H](Oc2cc(O)cc(O)c2C(=O)CCc2ccc(O)cc2)[C@H](O)[C@@H](O)[C@@H]1O", 436.41,
     [("Malus domestica", "Apel", "Root bark and fruit peel", True),
      ("Pyrus communis", "Pir", "Peel", False)]),
    ("Phloretin", "Dihydrochalcone",
     "O=C(CCc1ccc(O)cc1)c1c(O)cc(O)cc1O", 274.27,
     [("Malus domestica", "Apel", "Fruit peel", True)]),
    ("Nothofagin", "Dihydrochalcone C-glycoside",
     "OC[C@H]1O[C@H](c2c(O)cc(O)c(C(=O)CCc3ccc(O)cc3)c2O)[C@H](O)[C@@H](O)[C@@H]1O", 436.41,
     [("Aspalathus linearis", "Rooibos", "Leaf", False)]),
    ("Quercetin", "Flavonol",
     "O=c1c(O)c(-c2ccc(O)c(O)c2)oc2cc(O)cc(O)c12", 302.24,
     [("Moringa oleifera", "Kelor", "Leaf", True),
      ("Allium cepa", "Bawang merah", "Bulb", True),
      ("Psidium guajava", "Jambu biji", "Leaf", True),
      ("Camellia sinensis", "Teh", "Leaf", True)]),
    ("Kaempferol", "Flavonol",
     "O=c1c(O)c(-c2ccc(O)cc2)oc2cc(O)cc(O)c12", 286.24,
     [("Moringa oleifera", "Kelor", "Leaf", True),
      ("Carica papaya", "Pepaya", "Leaf", True),
      ("Camellia sinensis", "Teh", "Leaf", True)]),
    ("Mirisetin", "Flavonol",
     "O=c1c(O)c(-c2cc(O)c(O)c(O)c2)oc2cc(O)cc(O)c12", 318.24,
     [("Syzygium cumini", "Jamblang (duwet)", "Fruit and leaf", True),
      ("Camellia sinensis", "Teh", "Leaf", True)]),
    ("Apigenin", "Flavone",
     "O=c1cc(-c2ccc(O)cc2)oc2cc(O)cc(O)c12", 270.24,
     [("Apium graveolens", "Seledri", "Leaf", True),
      ("Ocimum basilicum", "Kemangi", "Leaf", True)]),
    ("Luteolin", "Flavone",
     "O=c1cc(-c2ccc(O)c(O)c2)oc2cc(O)cc(O)c12", 286.24,
     [("Orthosiphon aristatus", "Kumis kucing", "Leaf", True),
      ("Ocimum basilicum", "Kemangi", "Leaf", True),
      ("Apium graveolens", "Seledri", "Leaf", True)]),
    ("Naringenin", "Flavanone",
     "O=C1CC(c2ccc(O)cc2)Oc2cc(O)cc(O)c21", 272.26,
     [("Citrus aurantifolia", "Jeruk nipis", "Fruit", True),
      ("Citrus maxima", "Jeruk bali", "Fruit peel", True)]),
    ("Hesperetin", "Flavanone",
     "COc1ccc(C2CC(=O)c3c(O)cc(O)cc3O2)cc1O", 302.28,
     [("Citrus sinensis", "Jeruk manis", "Fruit", True),
      ("Citrus reticulata", "Jeruk keprok", "Fruit peel", True)]),
    ("Rutin", "Flavonol O-glycoside",
     "C[C@@H]1O[C@@H](OC[C@H]2O[C@@H](Oc3c(-c4ccc(O)c(O)c4)oc4cc(O)cc(O)c4c3=O)[C@H](O)[C@@H](O)[C@@H]2O)[C@H](O)[C@H](O)[C@H]1O", 610.52,
     [("Moringa oleifera", "Kelor", "Leaf", True),
      ("Ruta graveolens", "Inggu", "Whole herb", True),
      ("Capsicum annuum", "Cabai", "Fruit", True)]),
    ("(+)-Katekin", "Flavan-3-ol",
     "O[C@@H]1[C@H](c2ccc(O)c(O)c2)Oc2cc(O)cc(O)c2C1", 290.27,
     [("Uncaria gambir", "Gambir", "Leaf and twig", True),
      ("Camellia sinensis", "Teh", "Leaf", True)]),
    ("Epigalokatekin galat (EGCG)", "Flavan-3-ol gallate",
     "O=C(O[C@H]1Cc2c(O)cc(O)cc2O[C@@H]1c1cc(O)c(O)c(O)c1)c1cc(O)c(O)c(O)c1", 458.37,
     [("Camellia sinensis", "Teh", "Young leaf", True)]),
    ("Asam klorogenat", "Phenolic acid",
     "O=C(/C=C/c1ccc(O)c(O)c1)O[C@@H]1C[C@](O)(C(=O)O)C[C@@H](O)[C@H]1O", 354.31,
     [("Coffea arabica", "Kopi arabika", "Seed", True),
      ("Ipomoea batatas", "Ubi jalar", "Leaf", True)]),
    ("Kurkumin", "Diarylheptanoid",
     "COc1cc(/C=C/C(=O)CC(=O)/C=C/c2ccc(O)c(OC)c2)ccc1O", 368.38,
     [("Curcuma longa", "Kunyit", "Rhizome", True),
      ("Curcuma xanthorrhiza", "Temulawak", "Rhizome", True)]),
    ("Berberin", "Isoquinoline alkaloid",
     "COc1ccc2cc3[n+](cc2c1OC)CCc1cc2c(cc13)OCO2", 336.36,
     [("Arcangelisia flava", "Akar kuning", "Stem and root", True),
      ("Coscinium fenestratum", "Kayu kuning", "Stem", True)]),
    ("Piperin", "Amide alkaloid",
     "O=C(/C=C/C=C/c1ccc2c(c1)OCO2)N1CCCCC1", 285.34,
     [("Piper nigrum", "Lada hitam", "Fruit", True),
      ("Piper retrofractum", "Cabe jawa", "Fruit", True)]),
    ("6-Gingerol", "Gingerol",
     "CCCCC[C@@H](O)CC(=O)CCc1ccc(O)c(OC)c1", 294.39,
     [("Zingiber officinale", "Jahe", "Rhizome", True)]),
    ("Eugenol", "Phenylpropanoid",
     "C=CCc1ccc(O)c(OC)c1", 164.20,
     [("Syzygium aromaticum", "Cengkeh", "Dried flower", True),
      ("Cinnamomum burmannii", "Kayu manis", "Stem bark", True)]),
]


def build_plants() -> None:
    entries, skeleton, problems = {}, {}, []
    print("\nMembuat indeks tumbuhan")
    for name, klass, smiles, mw_expect, plants in PLANTS:
        mol = Chem.MolFromSmiles(smiles)
        if mol is None:
            problems.append(f"{name}: invalid SMILES")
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
                 "source": "Curated from the phytochemistry literature (tools/03_build_assets.py)",
                 "matching": "Full InChIKey, then the first 14 characters (the connectivity layer)",
                 "disclaimer": ("This index is not an IBFI query. An entry that is not found means it is "
                                "not yet recorded in this local index, not that the compound is absent "
                                "from nature.")},
        "entries": entries, "skeleton_index": skeleton,
    }
    path = DATA / "plants_id.json"
    path.write_text(json.dumps(payload, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"\n-> {path} ({len(entries)} compounds, {len(species)} species)")


if __name__ == "__main__":
    DATA.mkdir(parents=True, exist_ok=True)
    build_molecules()
    build_plants()
