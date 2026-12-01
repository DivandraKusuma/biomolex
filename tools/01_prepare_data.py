#!/usr/bin/env python3
"""
01_prepare_data.py — membersihkan hasil unduhan ChEMBL menjadi data latih
==========================================================================

Berkas `IC50s_ChEMBL.csv` yang diunduh dari situs ChEMBL memakai format ekspor
web: pemisah titik koma, semua nilai diapit tanda kutip, dan nama kolom versi
manusia ("Molecule ChEMBL ID", "Smiles", ...). Skrip ini mengubahnya menjadi
skema yang dipakai notebook penelitian, lalu menjalankan seluruh langkah
pembersihan dan standarisasi.

Jalankan:
    python tools/01_prepare_data.py

Keluaran di folder data/:
    SGLT2_cleaned.csv          senyawa unik + pIC50 (data latih utama)
    SGLT2_excluded.csv         baris yang dibuang beserta alasannya
    SGLT2_scaffold_groups.csv  kerangka Bemis-Murcko + pembagian train/test
    SGLT2_cv_folds.csv         pembagian 5 fold untuk validasi silang
    SGLT2_training.csv         subset data latih
    SGLT2_testing.csv          subset data uji
"""

from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
import pandas as pd
from rdkit import Chem, RDLogger
from rdkit.Chem.MolStandardize import rdMolStandardize
from rdkit.Chem.Scaffolds import MurckoScaffold

RDLogger.DisableLog("rdApp.*")

SEED = 42
TEST_FRACTION = 0.20
N_FOLDS = 5

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"

# Nama kolom ekspor web ChEMBL -> nama kolom yang dipakai notebook
COLUMN_MAP = {
    "Molecule ChEMBL ID": "molecule_chembl_id",
    "Molecule Name": "molecule_name",
    "Smiles": "canonical_smiles",
    "Standard Type": "standard_type",
    "Standard Relation": "standard_relation",
    "Standard Value": "standard_value",
    "Standard Units": "standard_units",
    "pChEMBL Value": "pchembl_value",
    "Data Validity Comment": "data_validity_comment",
    "Potential Duplicate": "potential_duplicate",
    "Assay ChEMBL ID": "assay_chembl_id",
    "Assay Description": "assay_description",
    "Assay Type": "assay_type",
    "Target ChEMBL ID": "target_chembl_id",
    "Target Name": "target_name",
    "Target Organism": "target_organism",
    "Document ChEMBL ID": "document_chembl_id",
    "Document Year": "document_year",
}


def load_chembl(path: Path) -> pd.DataFrame:
    """Baca ekspor ChEMBL apa adanya, lalu seragamkan nama dan tipe kolom."""
    if not path.exists():
        sys.exit(f"[GAGAL] Tidak menemukan {path}\n"
                 f"        Unduh data dari https://www.ebi.ac.uk/chembl/explore/target/CHEMBL3884\n"
                 f"        (tab Activities -> filter IC50 -> tombol Download CSV) dan simpan di sana.")

    # Ekspor web memakai ';'. Berkas versi lama memakai ','. Keduanya didukung.
    with path.open("r", encoding="utf-8", errors="replace") as fh:
        header = fh.readline()
    sep = ";" if header.count(";") > header.count(",") else ","
    df = pd.read_csv(path, sep=sep, low_memory=False)
    print(f"[1/6] Dibaca {len(df):,} baris dari {path.name} (pemisah '{sep}')")

    if "Smiles" in df.columns:
        df = df.rename(columns=COLUMN_MAP)
        print("      Format ekspor web ChEMBL terdeteksi, nama kolom diseragamkan.")

    required = ["molecule_chembl_id", "canonical_smiles", "standard_relation",
                "standard_value", "standard_units"]
    missing = [c for c in required if c not in df.columns]
    if missing:
        sys.exit(f"[GAGAL] Kolom wajib tidak ada: {missing}\n"
                 f"        Kolom yang terbaca: {list(df.columns)[:15]} ...")

    # Ekspor web menulis relasi sebagai "'='" — tanda kutip tunggalnya dibuang.
    df["standard_relation"] = (df["standard_relation"].astype(str)
                               .str.replace("'", "", regex=False).str.strip())
    df["standard_value"] = pd.to_numeric(df["standard_value"], errors="coerce")
    df["standard_units"] = df["standard_units"].astype(str).str.strip()

    for col, default in [("target_organism", "Homo sapiens"), ("data_validity_comment", np.nan),
                         ("potential_duplicate", 0), ("assay_chembl_id", ""),
                         ("document_chembl_id", ""), ("assay_type", "B")]:
        if col not in df.columns:
            df[col] = default
    df["potential_duplicate"] = pd.to_numeric(df["potential_duplicate"], errors="coerce").fillna(0).astype(int)
    df["data_validity_comment"] = df["data_validity_comment"].replace({"": np.nan, "None": np.nan})
    df["target_organism"] = df["target_organism"].astype(str).str.strip()
    return df


def clean(df: pd.DataFrame) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Saringan berurutan; setiap baris yang dibuang dicatat alasannya."""
    excluded = []

    def drop(mask_bad: pd.Series, reason: str) -> pd.DataFrame:
        nonlocal df
        bad = df[mask_bad].copy()
        bad["exclusion_reason"] = reason
        excluded.append(bad)
        df = df[~mask_bad].copy()
        print(f"      {reason:<52s} dibuang {len(bad):>5d} | sisa {len(df):>5d}")
        return df

    print("[2/6] Pembersihan data")
    drop(df.standard_relation.ne("="), "relasi bukan '=' (nilai < atau > / kosong)")
    drop(df.standard_units.ne("nM"), "satuan bukan nM / kosong")
    drop(df.standard_value.isna() | (df.standard_value <= 0), "nilai kosong atau <= 0")
    drop(df.target_organism.ne("Homo sapiens"), "bukan SGLT2 manusia")
    drop(df.data_validity_comment.notna(), "ada data_validity_comment dari ChEMBL")
    drop(df.potential_duplicate.eq(1), "potential_duplicate = 1")
    drop(df.canonical_smiles.isna() | df.canonical_smiles.astype(str).eq(""), "SMILES kosong")
    return df, (pd.concat(excluded, ignore_index=True) if excluded else pd.DataFrame())


_chooser = rdMolStandardize.LargestFragmentChooser()
_uncharger = rdMolStandardize.Uncharger()


def standardize(smi: str):
    """Cleanup -> fragmen terbesar (buang garam) -> netralkan muatan. Stereokimia dipertahankan."""
    try:
        mol = Chem.MolFromSmiles(smi)
        if mol is None:
            return None, None
        mol = rdMolStandardize.Cleanup(mol)
        mol = _chooser.choose(mol)
        mol = _uncharger.uncharge(mol)
        Chem.SanitizeMol(mol)
        return Chem.MolToSmiles(mol, isomericSmiles=True), Chem.MolToInchiKey(mol)
    except Exception:
        return None, None


def scaffold_split(scaffolds: pd.Series, test_fraction=TEST_FRACTION, seed=SEED):
    """Pembagian Bemis-Murcko: kerangka yang sama tidak boleh ada di dua sisi."""
    groups = pd.Series(range(len(scaffolds))).groupby(scaffolds.values).apply(list)
    n_test_target = test_fraction * len(scaffolds)
    big = [g for g in groups if len(g) > n_test_target / 2]
    small = [g for g in groups if len(g) <= n_test_target / 2]
    rng = np.random.RandomState(seed)
    rng.shuffle(small)
    train_idx = [i for g in big for i in g]
    test_idx: list[int] = []
    for g in small:
        (test_idx if len(test_idx) + len(g) <= n_test_target else train_idx).extend(g)
    return np.array(sorted(train_idx)), np.array(sorted(test_idx))


def main() -> None:
    DATA.mkdir(parents=True, exist_ok=True)
    raw = load_chembl(DATA / "IC50s_ChEMBL.csv")
    n_raw = len(raw)
    df, excluded = clean(raw)

    print("[3/6] Standarisasi struktur dengan RDKit ...")
    std = df.canonical_smiles.astype(str).apply(standardize)
    df["smiles_std"] = std.str[0]
    df["inchikey"] = std.str[1]
    bad = df.smiles_std.isna()
    if bad.any():
        drop_rows = df[bad].copy()
        drop_rows["exclusion_reason"] = "SMILES tidak valid / gagal distandarisasi"
        excluded = pd.concat([excluded, drop_rows], ignore_index=True)
        df = df[~bad].copy()
    print(f"      {len(df):,} pengukuran lolos standarisasi ({bad.sum()} gagal)")

    print("[4/6] Agregasi pengukuran ganda (median per InChIKey)")
    df["pIC50"] = 9 - np.log10(df.standard_value)
    agg = (df.groupby("inchikey")
             .agg(smiles=("smiles_std", "first"),
                  pIC50=("pIC50", "median"),
                  n_measurements=("pIC50", "size"),
                  pIC50_std=("pIC50", "std"),
                  chembl_ids=("molecule_chembl_id", lambda s: ";".join(sorted(set(s)))),
                  assay_ids=("assay_chembl_id", lambda s: ";".join(sorted(set(map(str, s))))),
                  doc_ids=("document_chembl_id", lambda s: ";".join(sorted(set(map(str, s))))))
             .reset_index())
    agg["IC50_nM"] = 10 ** (9 - agg.pIC50)
    agg["high_variance"] = agg.pIC50_std.fillna(0) > 1.0
    print(f"      {len(df):,} pengukuran -> {len(agg):,} senyawa unik")
    print(f"      Punya >1 pengukuran: {(agg.n_measurements > 1).sum()} | variasi tinggi: {agg.high_variance.sum()}")

    print("[5/6] Kerangka Bemis-Murcko dan pembagian data")
    agg["scaffold"] = agg.smiles.apply(
        lambda s: MurckoScaffold.MurckoScaffoldSmiles(mol=Chem.MolFromSmiles(s), includeChirality=False))
    tr, te = scaffold_split(agg.scaffold)
    agg["split"] = "train"
    agg.loc[te, "split"] = "test"
    overlap = set(agg.scaffold.iloc[tr]) & set(agg.scaffold.iloc[te])
    print(f"      Train {len(tr)} ({len(tr)/len(agg):.1%}) | Test {len(te)} ({len(te)/len(agg):.1%})")
    print(f"      Kerangka unik: {agg.scaffold.nunique()} | bertumpang-tindih antar sisi: {len(overlap)}")
    assert not overlap, "Kerangka bocor antara data latih dan data uji"

    from sklearn.model_selection import GroupKFold
    g_tr = agg.scaffold.iloc[tr].values
    folds = np.empty(len(tr), dtype=int)
    for k, (_, b) in enumerate(GroupKFold(n_splits=N_FOLDS).split(np.zeros(len(tr)), groups=g_tr), 1):
        folds[b] = k
    print(f"      Ukuran tiap fold validasi: {[int((folds == k).sum()) for k in range(1, N_FOLDS + 1)]}")

    print("[6/6] Menyimpan berkas")
    agg.to_csv(DATA / "SGLT2_cleaned.csv", index=False)
    excluded.to_csv(DATA / "SGLT2_excluded.csv", index=False)
    agg[["inchikey", "smiles", "scaffold", "split"]].to_csv(DATA / "SGLT2_scaffold_groups.csv", index=False)
    pd.DataFrame({"inchikey": agg.inchikey.values[tr], "scaffold": g_tr, "cv_fold": folds}) \
        .to_csv(DATA / "SGLT2_cv_folds.csv", index=False)
    agg.iloc[tr].to_csv(DATA / "SGLT2_training.csv", index=False)
    agg.iloc[te].to_csv(DATA / "SGLT2_testing.csv", index=False)

    for name in ["SGLT2_cleaned.csv", "SGLT2_excluded.csv", "SGLT2_scaffold_groups.csv",
                 "SGLT2_cv_folds.csv", "SGLT2_training.csv", "SGLT2_testing.csv"]:
        print(f"      -> data/{name}")

    print(f"\nRINGKASAN: {n_raw:,} baris mentah -> {len(agg):,} senyawa unik siap latih.")
    print("Lanjutkan dengan:  python tools/02_train_model.py")


if __name__ == "__main__":
    main()
