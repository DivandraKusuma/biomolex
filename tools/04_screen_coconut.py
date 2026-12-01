#!/usr/bin/env python3
"""
04_screen_coconut.py — menyaring database senyawa bahan alam COCONUT
=====================================================================

Memakai model yang sudah dilatih (data/model.json) untuk memprediksi pIC50
seluruh senyawa pada database COCONUT, lalu menyiapkan ringkasannya untuk
ditampilkan pada tab "Jelajah" di aplikasi web.

CARA MENDAPATKAN DATA COCONUT
-----------------------------
1. Buka  https://coconut.naturalproducts.net/download
2. Unduh berkas CSV lengkap (sekitar 700 ribu senyawa, ±1,5 GB setelah dibuka).
3. Simpan di folder ini dengan nama:  data/NaturalCompounds_COCONUT.csv

Berkas itu TIDAK ikut dalam paket aplikasi karena terlalu besar. Aplikasi tetap
berjalan normal tanpa berkas ini — tab Jelajah akan memakai ringkasan bawaan.

CARA MENJALANKAN
----------------
    python tools/04_screen_coconut.py                 # seluruh database
    python tools/04_screen_coconut.py --limit 20000   # uji coba cepat dulu

Perkiraan waktu: 30–60 menit untuk seluruh database pada laptop biasa.
Gunakan --jobs untuk menyesuaikan jumlah inti prosesor.

KELUARAN
--------
    results/SGLT2_screening_results.csv   hasil lengkap (bisa diunggah ke aplikasi)
    data/screening_top.json               ringkasan + kandidat teratas untuk aplikasi
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from datetime import date
from pathlib import Path

import numpy as np
import pandas as pd
from joblib import Parallel, delayed
from rdkit import Chem, RDLogger
from rdkit.Chem import MACCSkeys, rdFingerprintGenerator
from rdkit.Chem.MolStandardize import rdMolStandardize

RDLogger.DisableLog("rdApp.*")

# Kontrak fitur HARUS sama dengan 02_train_model.py dan assets/js/chem.js:
# Multi-FP biner 6311 bit tanpa chirality.
_G_MORGAN = rdFingerprintGenerator.GetMorganGenerator(radius=2, fpSize=2048, includeChirality=False)
_G_AP = rdFingerprintGenerator.GetAtomPairGenerator(fpSize=2048, includeChirality=False)
_G_TT = rdFingerprintGenerator.GetTopologicalTorsionGenerator(fpSize=2048, includeChirality=False)


def morgan_bits(mol) -> np.ndarray:
    return _G_MORGAN.GetFingerprintAsNumPy(mol).astype(np.uint8)


def multi_fp_web(mol) -> np.ndarray:
    maccs = np.array(list(MACCSkeys.GenMACCSKeys(mol)), dtype=np.uint8)
    return np.concatenate([
        _G_MORGAN.GetFingerprintAsNumPy(mol).astype(np.uint8),
        _G_AP.GetFingerprintAsNumPy(mol).astype(np.uint8),
        _G_TT.GetFingerprintAsNumPy(mol).astype(np.uint8),
        maccs,
    ])


def std_block(smiles_list):
    """Standarisasi satu blok SMILES. Fungsi tingkat modul agar bisa dikirim ke proses lain."""
    return [standardize(s) for s in smiles_list]

ROOT = Path(__file__).resolve().parent.parent
DATA, RESULTS = ROOT / "data", ROOT / "results"

CONF_HIGH, CONF_MID = 0.5, 0.3
_chooser = rdMolStandardize.LargestFragmentChooser()
_uncharger = rdMolStandardize.Uncharger()


def standardize(smi: str):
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


def tanimoto_rows(A: np.ndarray, B: np.ndarray) -> np.ndarray:
    """Tanimoto antara tiap baris A dan seluruh baris B (vektor biner)."""
    A = A.astype(np.float32)
    B = B.astype(np.float32)
    inter = A @ B.T
    union = A.sum(1)[:, None] + B.sum(1)[None, :] - inter
    return np.divide(inter, union, out=np.zeros_like(inter), where=union > 0)


def score_block(smiles_list, sv_mat, dual, intercept, ref_bits):
    """Hitung pIC50 dan kemiripan untuk satu blok senyawa."""
    feats, bits, keep = [], [], []
    for i, s in enumerate(smiles_list):
        m = Chem.MolFromSmiles(s)
        if m is None:
            continue
        feats.append(multi_fp_web(m))
        bits.append(morgan_bits(m))
        keep.append(i)
    if not feats:
        return np.array([]), np.array([]), np.array([]), []
    F = np.vstack(feats)
    B = np.vstack(bits)
    pred = tanimoto_rows(F, sv_mat) @ dual + intercept
    S = tanimoto_rows(B, ref_bits)
    j = S.argmax(1)
    return pred, S[np.arange(len(S)), j], j, keep


def sparse_to_dense(list_of_idx, n_features) -> np.ndarray:
    M = np.zeros((len(list_of_idx), n_features), dtype=np.uint8)
    for i, idx in enumerate(list_of_idx):
        M[i, idx] = 1
    return M


def main() -> None:
    ap = argparse.ArgumentParser(description="Screening COCONUT dengan model BioMoleX")
    ap.add_argument("--coconut", default=str(DATA / "NaturalCompounds_COCONUT.csv"))
    ap.add_argument("--limit", type=int, default=0, help="batasi jumlah senyawa (untuk uji coba)")
    ap.add_argument("--jobs", type=int, default=4)
    ap.add_argument("--chunk", type=int, default=2000)
    ap.add_argument("--top-n", type=int, default=250)
    args = ap.parse_args()

    coco_path = Path(args.coconut)
    if not coco_path.exists():
        sys.exit(f"[GAGAL] Tidak menemukan {coco_path}\n"
                 f"        Unduh dulu dari https://coconut.naturalproducts.net/download\n"
                 f"        lalu simpan sebagai data/NaturalCompounds_COCONUT.csv\n"
                 f"        (Aplikasi tetap berjalan tanpa berkas ini.)")

    model_path = DATA / "model.json"
    if not model_path.exists():
        sys.exit("[GAGAL] data/model.json belum ada. Jalankan dulu 02_train_model.py")
    model = json.loads(model_path.read_text(encoding="utf-8"))
    n_feat = model["feature_spec"]["n_features"]
    sv_mat = sparse_to_dense(model["sv_bits"], n_feat)
    dual = np.asarray(model["dual_coef"], dtype=np.float32)
    intercept = float(model["intercept"])
    ref_bits = sparse_to_dense(model["reference"]["morgan_bits"], 2048)
    ref_labels = np.asarray(model["reference"]["labels"])
    print(f"[1/5] Model dimuat: {len(sv_mat)} senyawa penopang, {len(ref_bits)} senyawa rujukan")

    cleaned = pd.read_csv(DATA / "SGLT2_cleaned.csv")
    known = set(cleaned.inchikey)

    t = time.time()
    wanted = ["identifier", "canonical_smiles", "name", "molecular_weight", "organisms",
              "np_classifier_superclass", "np_classifier_class", "dois"]
    head = pd.read_csv(coco_path, nrows=1, low_memory=False)
    cols = [c for c in wanted if c in head.columns]
    if "canonical_smiles" not in cols:
        sys.exit(f"[GAGAL] Kolom canonical_smiles tidak ada. Kolom tersedia: {list(head.columns)[:12]}")

    parts, n_total = [], 0
    for ch in pd.read_csv(coco_path, usecols=cols, chunksize=100_000, low_memory=False):
        n_total += len(ch)
        m = ch.canonical_smiles.notna()
        if "organisms" in ch:
            m &= ch.organisms.notna()
        if "molecular_weight" in ch:
            m &= pd.to_numeric(ch.molecular_weight, errors="coerce").between(150, 900)
        parts.append(ch[m])
        if args.limit and sum(len(p) for p in parts) >= args.limit:
            break
    coco = pd.concat(parts, ignore_index=True)
    if args.limit:
        coco = coco.head(args.limit)
    del parts
    print(f"[2/5] COCONUT: {n_total:,} dibaca | {len(coco):,} lolos saringan awal ({time.time()-t:.0f} detik)")

    print("[3/5] Standarisasi struktur ...")
    t = time.time()
    blocks = [coco.canonical_smiles.values[i:i + 5000] for i in range(0, len(coco), 5000)]
    res = Parallel(n_jobs=args.jobs, prefer="threads", verbose=0)(delayed(std_block)(b) for b in blocks)
    flat = [r for part in res for r in part]
    coco["smiles_std"] = [r[0] for r in flat]
    coco["inchikey_std"] = [r[1] for r in flat]
    n_fail = int(coco.smiles_std.isna().sum())
    coco = coco.dropna(subset=["smiles_std"]).drop_duplicates("inchikey_std").reset_index(drop=True)
    coco["in_training_set"] = coco.inchikey_std.isin(known)
    print(f"      gagal {n_fail} | unik {len(coco):,} | sudah ada di data latih: {int(coco.in_training_set.sum())}"
          f" ({time.time()-t:.0f} detik)")
    coco.to_csv(DATA / "COCONUT_cleaned.csv", index=False)

    print(f"[4/5] Memprediksi {len(coco):,} senyawa ...")
    t = time.time()
    smi = coco.smiles_std.values
    blocks = [smi[i:i + args.chunk] for i in range(0, len(smi), args.chunk)]
    out = Parallel(n_jobs=args.jobs, prefer="threads", verbose=5)(
        delayed(score_block)(b, sv_mat, dual, intercept, ref_bits) for b in blocks)

    pred = np.full(len(coco), np.nan)
    sim = np.full(len(coco), np.nan)
    near = np.empty(len(coco), dtype=object)
    off = 0
    for b, (p, s, j, keep) in zip(blocks, out):
        for n, i in enumerate(keep):
            pred[off + i] = p[n]
            sim[off + i] = s[n]
            near[off + i] = ref_labels[j[n]]
        off += len(b)
    coco["pIC50_pred"] = pred
    coco["max_tanimoto_to_train"] = sim
    coco["nearest_train"] = near
    coco["IC50_pred_nM"] = 10 ** (9 - coco.pIC50_pred)
    coco["confidence"] = pd.cut(coco.max_tanimoto_to_train, [-0.01, CONF_MID, CONF_HIGH, 1.01],
                                labels=["rendah", "sedang", "tinggi"])
    coco = coco.dropna(subset=["pIC50_pred"])
    print(f"      selesai dalam {(time.time()-t)/60:.1f} menit")

    print("[5/5] Menyimpan hasil")
    RESULTS.mkdir(parents=True, exist_ok=True)
    keep_cols = [c for c in ["identifier", "name", "smiles_std", "inchikey_std", "molecular_weight",
                             "pIC50_pred", "IC50_pred_nM", "max_tanimoto_to_train", "nearest_train",
                             "confidence", "in_training_set", "organisms",
                             "np_classifier_superclass", "np_classifier_class", "dois"] if c in coco.columns]
    coco[keep_cols].sort_values("pIC50_pred", ascending=False) \
        .to_csv(RESULTS / "SGLT2_screening_results.csv", index=False)
    print(f"      -> results/SGLT2_screening_results.csv ({len(coco):,} baris)")

    new = coco[~coco.in_training_set]
    top = new.sort_values("pIC50_pred", ascending=False).head(args.top_n)
    payload = {
        "generated": date.today().isoformat(),
        "summary": {
            "n_total": int(n_total), "n_screened": int(len(coco)), "n_new": int(len(new)),
            "n_pic50_ge7": int((new.pIC50_pred >= 7).sum()),
            "n_pic50_ge7_conf": int(((new.pIC50_pred >= 7) & (new.confidence != "rendah")).sum()),
            "already_known": int(coco.in_training_set.sum()),
            "confidence_counts": {str(k): int(v) for k, v in coco.confidence.value_counts().items()},
        },
        "candidates": json.loads(top[keep_cols].to_json(orient="records")),
    }
    (DATA / "screening_top.json").write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")
    print(f"      -> data/screening_top.json ({len(top)} kandidat teratas)")
    print(f"\nSELESAI. Buka tab \"Jelajah\" di aplikasi untuk melihat hasilnya.")


if __name__ == "__main__":
    main()
