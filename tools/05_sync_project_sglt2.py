#!/usr/bin/env python3
"""
05_sync_project_sglt2.py — sinkronkan model dan hasil riset Project-SGLT2 ke BioMoleX
====================================================================================

Menyalin model terlatih (.joblib, .npz, .json) dari ../Project-SGLT2 ke models/,
membangun data/screening_top.json, data/ibfi_index.json, dan memperkaya
data/metrics.json dengan metrik pembanding, ablasi 18 kombinasi, dan uji 5-seed.

Jalankan:
    python tools/05_sync_project_sglt2.py
    python tools/05_sync_project_sglt2.py --src ../Project-SGLT2
"""

from __future__ import annotations

import argparse
import json
import math
import shutil
from datetime import date
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
MODELS = ROOT / "models"

MODEL_FILES = [
    "final_multifp_svr.joblib",
    "svr_tanimoto.joblib",
    "random_forest.joblib",
    "xgboost.joblib",
    "lightgbm.joblib",
    "reference_morgan_bits.npz",
    "final_model_info.json",
    "model_metadata.json",
    "model_parameters.json",
]


def clean_val(v):
    if v is None:
        return None
    if isinstance(v, float) and (math.isnan(v) or math.isinf(v)):
        return None
    if pd.isna(v):
        return None
    if isinstance(v, (np.floating, float)):
        return float(v)
    if isinstance(v, (np.integer, int)):
        return int(v)
    if isinstance(v, (np.bool_, bool)):
        return bool(v)
    return str(v)


def sync_models(src: Path) -> None:
    src_models = src / "models"
    if not src_models.exists():
        raise FileNotFoundError(f"Folder model tidak ditemukan: {src_models}")
    MODELS.mkdir(parents=True, exist_ok=True)
    print(f"[1/4] Menyalin model dari {src_models} -> {MODELS}")
    for fname in MODEL_FILES:
        src_file = src_models / fname
        if not src_file.exists():
            raise FileNotFoundError(f"Berkas model wajib tidak ada: {src_file}")
        dst_file = MODELS / fname
        shutil.copy2(src_file, dst_file)
        print(f"      + {fname} ({dst_file.stat().st_size / 1e6:.2f} MB)")


def build_screening_top(src: Path, top_n: int = 250) -> None:
    csv_path = src / "results" / "SGLT2_screening_results.csv"
    if not csv_path.exists():
        raise FileNotFoundError(f"Berkas hasil screening tidak ditemukan: {csv_path}")
    print(f"[2/4] Memproses {csv_path.name} ...")
    df = pd.read_csv(csv_path, low_memory=False)
    in_train = df["in_training_set"].fillna(False).astype(bool)
    new = df[~in_train]

    conf_counts = df["confidence"].fillna("rendah").astype(str).value_counts().to_dict()
    summary = {
        "n_total": 738793,
        "n_filtered_meta": 246801,
        "n_screened": int(len(df)),
        "n_new": int(len(new)),
        "already_known": int(in_train.sum()),
        "n_pic50_ge7": int((new["pIC50_pred"] >= 7).sum()),
        "n_pic50_ge7_conf": int(((new["pIC50_pred"] >= 7) & (new["confidence"] != "rendah")).sum()),
        "confidence_counts": {
            "tinggi": int(conf_counts.get("tinggi", 0)),
            "sedang": int(conf_counts.get("sedang", 0)),
            "rendah": int(conf_counts.get("rendah", 0)),
        },
    }

    keep_cols = [
        "identifier",
        "name",
        "smiles_std",
        "inchikey_std",
        "molecular_weight",
        "pIC50_pred",
        "IC50_pred_nM",
        "max_tanimoto_to_train",
        "nearest_train_chembl",
        "confidence",
        "organisms",
        "np_classifier_superclass",
        "np_classifier_class",
        "dois",
    ]
    top_df = new.sort_values("pIC50_pred", ascending=False).head(top_n)
    candidates = []
    for _, row in top_df.iterrows():
        rec = {}
        for col in keep_cols:
            if col not in top_df.columns:
                continue
            val = clean_val(row[col])
            if col in ("pIC50_pred", "IC50_pred_nM", "max_tanimoto_to_train", "molecular_weight") and val is not None:
                val = round(float(val), 4 if col != "IC50_pred_nM" else 2)
            elif val is None and col in ("name", "organisms", "np_classifier_superclass", "np_classifier_class", "dois"):
                val = ""
            rec[col] = val
        candidates.append(rec)

    payload = {
        "generated": date.today().isoformat(),
        "source": "Project-SGLT2 SGLT2_screening_results.csv (COCONUT 2.0)",
        "summary": summary,
        "candidates": candidates,
    }
    out_path = DATA / "screening_top.json"
    out_path.write_text(json.dumps(payload, separators=(",", ":"), allow_nan=False), encoding="utf-8")
    print(f"      -> {out_path} ({len(candidates)} kandidat, {out_path.stat().st_size / 1024:.0f} KB)")


def build_ibfi_index(src: Path) -> None:
    csv_path = src / "data" / "IBFI_compounds_index.csv"
    if not csv_path.exists():
        raise FileNotFoundError(f"Berkas indeks IBFI tidak ditemukan: {csv_path}")
    print(f"[3/4] Memproses {csv_path.name} ...")
    df = pd.read_csv(csv_path, low_memory=False)
    entries = {}
    skeletons = {}
    for _, row in df.iterrows():
        ik = clean_val(row.get("inchikey"))
        if not ik:
            continue
        cid = clean_val(row.get("id"))
        if cid is None:
            continue
        name = clean_val(row.get("name")) or ik[:14]
        sp_count = clean_val(row.get("species_count")) or 0
        np_class = clean_val(row.get("npclassifier_class")) or ""
        entries[ik] = [int(cid), str(name), int(sp_count), str(np_class)]
        ik14 = ik.split("-")[0]
        skeletons.setdefault(ik14, ik)

    payload = {
        "meta": {
            "generated": date.today().isoformat(),
            "source": "IBFI (Indonesian Biodiversity & Phytochemical Index)",
            "n_compounds": len(entries),
            "url": "https://ibfi.ibios.org/",
        },
        "entries": entries,
        "skeleton_index": skeletons,
    }
    out_path = DATA / "ibfi_index.json"
    out_path.write_text(json.dumps(payload, separators=(",", ":"), ensure_ascii=False, allow_nan=False), encoding="utf-8")
    print(f"      -> {out_path} ({len(entries)} senyawa, {out_path.stat().st_size / 1e6:.2f} MB)")


def enrich_metrics(src: Path) -> None:
    res_dir = src / "results"
    metrics_path = DATA / "metrics.json"
    if not metrics_path.exists():
        raise FileNotFoundError(f"data/metrics.json tidak ditemukan: {metrics_path}")
    print("[4/4] Memperkaya data/metrics.json dengan metrik Project-SGLT2 ...")
    metrics = json.loads(metrics_path.read_text(encoding="utf-8"))

    # 1. Model comparison (5 baseline/comparison models + Final Multi-FP MinMax-SVR)
    perf_df = pd.read_csv(res_dir / "model_performance.csv")
    ab_test_df = pd.read_csv(res_dir / "ablation_test_seed42.csv")
    final_row = ab_test_df[ab_test_df.iloc[:, 0].astype(str).str.contains("Final", case=False, na=False)].iloc[0]

    feat_map = {
        "SVR-Tanimoto": "Morgan-bit (2.048)",
        "Random Forest": "Morgan-bit (2.048)",
        "XGBoost": "Morgan-bit (2.048)",
        "LightGBM": "Morgan-bit (2.048)",
        "Tanimoto NN": "Morgan-bit (2.048)",
    }
    model_comparison = []
    for _, r in perf_df.iterrows():
        mname = str(r["model"])
        model_comparison.append({
            "model": mname,
            "features": feat_map.get(mname, "Morgan-bit (2.048)"),
            "R2": round(float(r["R2"]), 4),
            "MAE": round(float(r["MAE"]), 4),
            "RMSE": round(float(r["RMSE"]), 4),
            "ci_low": round(float(r["RMSE_CI95_low"]), 4),
            "ci_high": round(float(r["RMSE_CI95_high"]), 4),
            "is_primary": False,
        })

    ci_web = metrics.get("rmse_ci95") or [None, None]
    model_comparison.append({
        "model": "Multi-FP + MinMax-SVR (Final)",
        "features": "Multi-FP (6.311)",
        "R2": round(float(final_row["R2"]), 4),
        "MAE": round(float(final_row["MAE"]), 4),
        "RMSE": round(float(final_row["RMSE"]), 4),
        "ci_low": round(float(ci_web[0]), 4) if ci_web[0] is not None else None,
        "ci_high": round(float(ci_web[1]), 4) if ci_web[1] is not None else None,
        "is_primary": True,
    })
    model_comparison.sort(key=lambda x: x["RMSE"])

    # 2. Ablation 18 combinations (5-fold CV)
    ab_cv_df = pd.read_csv(res_dir / "ablation_cv_summary.csv").sort_values("RMSE", ascending=True)
    ablation_cv = [
        {
            "rank": idx + 1,
            "features": str(r["features"]),
            "model": str(r["model"]),
            "R2": round(float(r["R2"]), 4),
            "MAE": round(float(r["MAE"]), 4),
            "RMSE": round(float(r["RMSE"]), 4),
        }
        for idx, (_, r) in enumerate(ab_cv_df.iterrows())
    ]

    # 3. Multiseed (seeds 42-46, Baseline vs Final)
    ms_df = pd.read_csv(res_dir / "ablation_multiseed.csv")
    ms_df = ms_df[ms_df["config"].isin(["Baseline", "Final"])].copy()
    ms_rows = [
        {
            "seed": int(r["seed"]),
            "config": str(r["config"]),
            "n_test": int(r["n_test"]),
            "R2": round(float(r["R2"]), 4),
            "MAE": round(float(r["MAE"]), 4),
            "RMSE": round(float(r["RMSE"]), 4),
        }
        for _, r in ms_df.iterrows()
    ]

    def summarize_cfg(cfg: str) -> dict:
        sub = ms_df[ms_df["config"] == cfg]
        return {
            "R2_mean": round(float(sub["R2"].mean()), 4),
            "R2_sd": round(float(sub["R2"].std(ddof=1)), 4),
            "MAE_mean": round(float(sub["MAE"].mean()), 4),
            "MAE_sd": round(float(sub["MAE"].std(ddof=1)), 4),
            "RMSE_mean": round(float(sub["RMSE"].mean()), 4),
            "RMSE_sd": round(float(sub["RMSE"].std(ddof=1)), 4),
        }

    # 4. 5-fold CV per model
    cv_df = pd.read_csv(res_dir / "cross_validation_results.csv")
    cv_models = []
    for mname, grp in cv_df.groupby("model", sort=False):
        cv_models.append({
            "model": str(mname),
            "R2_mean": round(float(grp["R2"].mean()), 4),
            "R2_sd": round(float(grp["R2"].std(ddof=1)), 4),
            "MAE_mean": round(float(grp["MAE"].mean()), 4),
            "MAE_sd": round(float(grp["MAE"].std(ddof=1)), 4),
            "RMSE_mean": round(float(grp["RMSE"].mean()), 4),
            "RMSE_sd": round(float(grp["RMSE"].std(ddof=1)), 4),
        })
    cv_models.sort(key=lambda x: x["RMSE_mean"])

    metrics["project_sglt2"] = {
        "synced_on": date.today().isoformat(),
        "model_comparison": model_comparison,
        "ablation_cv": ablation_cv,
        "multiseed": {
            "rows": ms_rows,
            "summary": {
                "baseline": summarize_cfg("Baseline"),
                "final": summarize_cfg("Final"),
            },
        },
        "cv_models": cv_models,
    }
    metrics_path.write_text(json.dumps(metrics, indent=2), encoding="utf-8")
    print(f"      -> {metrics_path} diperbarui (6 model uji, {len(ablation_cv)} kombinasi ablasi, {len(ms_rows)} baris multiseed)")


def main() -> None:
    ap = argparse.ArgumentParser(description="Sinkronisasi model dan hasil Project-SGLT2 ke BioMoleX")
    ap.add_argument("--src", default=str(ROOT.parent / "Project-SGLT2"), help="Path ke folder Project-SGLT2")
    ap.add_argument("--top-n", type=int, default=250, help="Jumlah kandidat teratas screening_top.json")
    args = ap.parse_args()

    src = Path(args.src).resolve()
    if not src.exists():
        raise SystemExit(f"[GAGAL] Folder sumber tidak ditemukan: {src}")

    DATA.mkdir(parents=True, exist_ok=True)
    sync_models(src)
    build_screening_top(src, top_n=args.top_n)
    build_ibfi_index(src)
    enrich_metrics(src)
    print("\nSELESAI sinkronisasi Project-SGLT2 -> BioMoleX.")


if __name__ == "__main__":
    main()
