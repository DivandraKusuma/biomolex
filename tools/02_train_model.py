#!/usr/bin/env python3
"""
02_train_model.py — train the SGLT2 pIC50 model and export it for the web
==========================================================================

Trains the configuration that won in notebook 02: **Multi-FP + MinMax-SVR**
(C = 3, epsilon = 0.1), then exports it to `data/model.json` so the BioMoleX
app can run it inside the browser.

Run it after 01_prepare_data.py:
    python tools/02_train_model.py

Written to data/:
    data/model.json             the model, ready to run in a browser
    data/test_predictions.json  predicted against measured, for the plot
    data/metrics.json           every validation number

--------------------------------------------------------------------------
TWO FEATURE VARIANTS — BOTH MEASURED, BOTH REPORTED
--------------------------------------------------------------------------
  notebook : Multi-FP counts with chirality  (as in notebook 02)
  web      : Multi-FP binary without chirality

The WebAssembly build of RDKit offers binary fingerprints only and does not yet
support includeChirality. The "web" variant exists so that bit indices in the
browser are EXACTLY the ones Python produced, which has been verified. A
prediction in the browser is therefore the same prediction as on the laptop.

The script prints both sets of numbers, so the gap between them can be reported
as it is.
"""

from __future__ import annotations

import json
import time
from datetime import date
from pathlib import Path

import numpy as np
import pandas as pd
from rdkit import Chem, RDLogger
from rdkit.Chem import MACCSkeys, rdFingerprintGenerator
from sklearn.metrics import mean_absolute_error, mean_squared_error, r2_score
from sklearn.svm import SVR

RDLogger.DisableLog("rdApp.*")

SEED = 42
C_PARAM, EPSILON = 3.0, 0.1
ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"

FP_BLOCKS = [
    {"name": "morgan", "size": 2048, "radius": 2},
    {"name": "atompair", "size": 2048},
    {"name": "topologicaltorsion", "size": 2048},
    {"name": "maccs", "size": 167},
]
N_FEATURES = sum(b["size"] for b in FP_BLOCKS)  # 6311

# Generators for the WEB variant (binary, no chirality) — must match chem.js
_WEB = {
    "morgan": rdFingerprintGenerator.GetMorganGenerator(radius=2, fpSize=2048, includeChirality=False),
    "ap": rdFingerprintGenerator.GetAtomPairGenerator(fpSize=2048, includeChirality=False),
    "tt": rdFingerprintGenerator.GetTopologicalTorsionGenerator(fpSize=2048, includeChirality=False),
}
# Generators for the NOTEBOOK variant (counts, chirality on)
_NB = {
    "morgan": rdFingerprintGenerator.GetMorganGenerator(radius=2, fpSize=2048, includeChirality=True),
    "ap": rdFingerprintGenerator.GetAtomPairGenerator(fpSize=2048, includeChirality=True),
    "tt": rdFingerprintGenerator.GetTopologicalTorsionGenerator(fpSize=2048, includeChirality=True),
}


def morgan_bits(mol) -> np.ndarray:
    """Binary 2048-bit Morgan, used for Tanimoto and the applicability domain."""
    return _WEB["morgan"].GetFingerprintAsNumPy(mol).astype(np.uint8)


def multi_fp_web(mol) -> np.ndarray:
    maccs = np.array(list(MACCSkeys.GenMACCSKeys(mol)), dtype=np.uint8)
    return np.concatenate([
        _WEB["morgan"].GetFingerprintAsNumPy(mol).astype(np.uint8),
        _WEB["ap"].GetFingerprintAsNumPy(mol).astype(np.uint8),
        _WEB["tt"].GetFingerprintAsNumPy(mol).astype(np.uint8),
        maccs,
    ])


def multi_fp_notebook(mol) -> np.ndarray:
    maccs = np.array(list(MACCSkeys.GenMACCSKeys(mol)), dtype=np.float32)
    return np.concatenate([
        _NB["morgan"].GetCountFingerprintAsNumPy(mol).astype(np.float32),
        _NB["ap"].GetCountFingerprintAsNumPy(mol).astype(np.float32),
        _NB["tt"].GetCountFingerprintAsNumPy(mol).astype(np.float32),
        maccs,
    ])


def minmax_kernel(A: np.ndarray, B: np.ndarray, binary: bool) -> np.ndarray:
    """The MinMax kernel. On binary vectors it is Tanimoto, via the fast path."""
    A = A.astype(np.float32)
    B = B.astype(np.float32)
    if binary:
        inter = A @ B.T
        union = A.sum(1)[:, None] + B.sum(1)[None, :] - inter
        return np.divide(inter, union, out=np.zeros_like(inter), where=union > 0)
    sa, sb = A.sum(1), B.sum(1)
    K = np.empty((len(A), len(B)), dtype=np.float32)
    for i in range(len(A)):
        mn = np.minimum(A[i], B).sum(1)
        K[i] = mn / np.maximum(sa[i] + sb - mn, 1e-9)
    return K


class MinMaxSVR:
    def __init__(self, C=C_PARAM, epsilon=EPSILON, binary=True):
        self.C, self.epsilon, self.binary = C, epsilon, binary

    def fit(self, X, y):
        self.X_ = X
        self.svr_ = SVR(kernel="precomputed", C=self.C, epsilon=self.epsilon) \
            .fit(minmax_kernel(X, X, self.binary), y)
        self.sv_idx_ = self.svr_.support_
        return self

    def predict(self, X):
        return self.svr_.predict(minmax_kernel(X, self.X_, self.binary))


def rmse(y, p):
    return float(np.sqrt(mean_squared_error(y, p)))


def scores(y, p):
    return {"R2": round(float(r2_score(y, p)), 4),
            "MAE": round(float(mean_absolute_error(y, p)), 4),
            "RMSE": round(rmse(y, p), 4)}


def main() -> None:
    t0 = time.time()
    cleaned = pd.read_csv(DATA / "SGLT2_cleaned.csv")
    groups = pd.read_csv(DATA / "SGLT2_scaffold_groups.csv")
    folds = pd.read_csv(DATA / "SGLT2_cv_folds.csv")
    y = cleaned.pIC50.values.astype(float)
    tr = np.where(groups.split == "train")[0]
    te = np.where(groups.split == "test")[0]
    print(f"[1/6] Data: {len(cleaned)} compounds | train {len(tr)} | test {len(te)}")

    mols = [Chem.MolFromSmiles(s) for s in cleaned.smiles]
    print(f"[2/6] Menghitung fingerprint {N_FEATURES} dimensi (dua varian) ...")
    Xw = np.vstack([multi_fp_web(m) for m in mols])
    Xn = np.vstack([multi_fp_notebook(m) for m in mols])
    B = np.vstack([morgan_bits(m) for m in mols])
    print(f"      web  {Xw.shape} biner  | rata-rata bit aktif {Xw.sum(1).mean():.0f}")
    print(f"      nb   {Xn.shape} count  | ({time.time()-t0:.0f} detik)")

    # ---------------------------------------------------- validasi silang 5 fold
    print("[3/6] Five-fold scaffold cross-validation, on the training data alone")
    cv_rows, oof = [], np.zeros(len(tr))
    for k in range(1, 6):
        va = np.where(folds.cv_fold == k)[0]
        fit = np.where(folds.cv_fold != k)[0]
        est = MinMaxSVR(binary=True).fit(Xw[tr][fit], y[tr][fit])
        p = est.predict(Xw[tr][va])
        oof[va] = p
        cv_rows.append({"fold": k, **scores(y[tr][va], p)})
        print(f"      fold {k}: R2={cv_rows[-1]['R2']:.3f} MAE={cv_rows[-1]['MAE']:.3f} RMSE={cv_rows[-1]['RMSE']:.3f}")
    cv_mean = {m: round(float(np.mean([r[m] for r in cv_rows])), 4) for m in ("R2", "MAE", "RMSE")}
    cv_sd = {m: round(float(np.std([r[m] for r in cv_rows], ddof=1)), 4) for m in ("R2", "MAE", "RMSE")}
    cv_pooled = scores(y[tr], oof)
    print(f"      rata-rata fold : RMSE {cv_mean['RMSE']:.3f} ± {cv_sd['RMSE']:.3f}")
    print(f"      out-of-fold    : RMSE {cv_pooled['RMSE']:.3f}")

    # ------------------------------------------------- evaluation on the held-out test set
    print("[4/6] Evaluating on the test set (disjoint scaffolds, seed 42)")
    m_web = MinMaxSVR(binary=True).fit(Xw[tr], y[tr])
    p_web = m_web.predict(Xw[te])
    s_web = scores(y[te], p_web)
    m_nb = MinMaxSVR(binary=False).fit(Xn[tr], y[tr])
    p_nb = m_nb.predict(Xn[te])
    s_nb = scores(y[te], p_nb)
    print(f"      varian web      (biner, tanpa chirality) : R2={s_web['R2']:.3f} MAE={s_web['MAE']:.3f} RMSE={s_web['RMSE']:.3f}")
    print(f"      varian notebook (count + chirality)      : R2={s_nb['R2']:.3f} MAE={s_nb['MAE']:.3f} RMSE={s_nb['RMSE']:.3f}")

    # interval kepercayaan 95% RMSE lewat bootstrap
    rng = np.random.RandomState(SEED)
    boot = [rmse(y[te][i], p_web[i]) for i in (rng.randint(0, len(te), len(te)) for _ in range(1000))]
    ci = [round(float(np.percentile(boot, 2.5)), 4), round(float(np.percentile(boot, 97.5)), 4)]
    print(f"      CI 95% RMSE varian web: {ci[0]:.3f} – {ci[1]:.3f}")

    # applicability domain: error as a function of similarity to the training set
    S = minmax_kernel(B[te], B[tr], binary=True)
    max_sim = S.max(1)
    err = np.abs(p_web - y[te])
    ad_bins = []
    for lo, hi, label in [(0.0, 0.3, "low"), (0.3, 0.5, "moderate"),
                          (0.5, 0.7, "high"), (0.7, 1.01, "high")]:
        m = (max_sim >= lo) & (max_sim < hi)
        if m.sum():
            ad_bins.append({"confidence": label, "range": f"{lo:.1f}-{min(hi,1.0):.1f}",
                            "n": int(m.sum()), "MAE": round(float(err[m].mean()), 4),
                            "RMSE": round(rmse(y[te][m], p_web[m]), 4)})
    print("      Applicability domain:")
    for b in ad_bins:
        print(f"        Tanimoto {b['range']}  n={b['n']:>3d}  MAE={b['MAE']:.3f}  RMSE={b['RMSE']:.3f}")

    # Error spread per confidence band. A band with no test compounds is filled with
    # a conservative value, so the app still has an interval to show.
    resid_sd = {}
    for b in ad_bins:
        resid_sd[b["confidence"]] = max(resid_sd.get(b["confidence"], 0), b["RMSE"])
    resid_sd.setdefault("high", s_web["RMSE"])
    resid_sd.setdefault("moderate", max(resid_sd["high"] * 1.4, s_web["RMSE"]))
    resid_sd.setdefault("low", max(resid_sd["moderate"] * 1.4, 0.9))

    # A finer uncertainty interval: the RMSE of each similarity bin. The app picks the
    # bin that matches the similarity of the compound being analysed, so a very close
    # compound is not charged the error of a distant one.
    sd_bins = []
    for lo, hi in [(0.0, 0.3), (0.3, 0.5), (0.5, 0.7), (0.7, 1.01)]:
        m = (max_sim >= lo) & (max_sim < hi)
        sd_bins.append({"lo": lo, "hi": hi, "n": int(m.sum()),
                        "rmse": round(rmse(y[te][m], p_web[m]), 4) if m.sum() >= 5 else None})
    # a bin without enough test data inherits a conservative value from the bin below
    worst = max([b["rmse"] for b in sd_bins if b["rmse"]] or [s_web["RMSE"]])
    for b in sd_bins:
        if b["rmse"] is None:
            b["rmse"] = round(max(worst, 0.9) if b["lo"] < 0.5 else worst, 4)
            b["estimated"] = True
    print("      Error spread per similarity bin:",
          ", ".join(f"{b['lo']:.1f}-{min(b['hi'],1.0):.1f}={b['rmse']:.2f}" for b in sd_bins))

    # ----------------------------------------------- the final model, on every compound
    print(f"[5/6] Training the final model on all {len(y)} compounds ...")
    final = MinMaxSVR(binary=True).fit(Xw, y)
    sv_idx = np.asarray(final.sv_idx_, dtype=int)
    dual = np.asarray(final.svr_.dual_coef_).ravel().astype(float)
    intercept = float(np.asarray(final.svr_.intercept_).ravel()[0])
    print(f"      Support vectors: {len(sv_idx)} of {len(y)}")

    # the manual reconstruction must agree with sklearn: this is what the browser runs
    manual = minmax_kernel(Xw[te], Xw[sv_idx], True) @ dual + intercept
    delta = float(np.abs(manual - final.predict(Xw[te])).max())
    print(f"      Verifikasi rumus peramban: selisih maksimum {delta:.2e}")
    assert delta < 1e-5, "The dual_coef reconstruction does not match sklearn"

    # -------------------------------------------------------------- ekspor berkas
    print("[6/6] Writing the files the web app reads")
    on_bits = lambda row: np.flatnonzero(row).astype(int).tolist()

    def label_of(i: int) -> str:
        ids = str(cleaned.chembl_ids.iloc[i])
        return ids.split(";")[0] if ids and ids != "nan" else str(cleaned.inchikey.iloc[i])[:14]

    model = {
        "schema": "biomolex-model/1",
        "kind": "minmax_svr",
        "generated": date.today().isoformat(),
        "target": "SGLT2 manusia (CHEMBL3884)",
        "endpoint": "pIC50 = 9 - log10(IC50 dalam nM)",
        "feature_spec": {"blocks": FP_BLOCKS, "n_features": N_FEATURES,
                         "binary": True, "include_chirality": False},
        "hyperparams": {"kernel": "minmax", "C": C_PARAM, "epsilon": EPSILON},
        "intercept": intercept,
        "dual_coef": [round(v, 6) for v in dual.tolist()],
        "sv_bits": [on_bits(Xw[i]) for i in sv_idx],
        "reference": {
            "n": int(len(y)),
            "morgan_bits": [on_bits(r) for r in B],
            "pic50": [round(float(v), 4) for v in y],
            "labels": [label_of(i) for i in range(len(y))],
            "smiles": cleaned.smiles.astype(str).tolist(),
        },
        "performance": {
            "mode": "asli",
            "prior_pic50": round(float(np.median(y)), 3),
            "test_web": s_web, "test_notebook": s_nb,
            "rmse_ci95": ci,
            "cv_mean": cv_mean, "cv_sd": cv_sd, "cv_pooled": cv_pooled,
            "n_train": int(len(tr)), "n_test": int(len(te)), "n_total": int(len(y)),
            "support_vectors": int(len(sv_idx)),
            "residual_sd_by_similarity": resid_sd,
            "sd_bins": sd_bins,
            "applicability_domain": ad_bins,
        },
        "provenance": {
            "trained_on": f"all {len(y)} cleaned ChEMBL compounds (SGLT2_cleaned.csv)",
            "split_for_validation": "Bemis-Murcko scaffold split 80/20, seed 42",
            "note": "Binary fingerprints without chirality, so bit indices match RDKit WebAssembly exactly.",
        },
    }
    (DATA / "model.json").write_text(json.dumps(model, separators=(",", ":")), encoding="utf-8")
    size_mb = (DATA / "model.json").stat().st_size / 1e6
    print(f"      -> data/model.json ({size_mb:.1f} MB)")

    (DATA / "test_predictions.json").write_text(json.dumps({
        "n": int(len(te)),
        "experimental": [round(float(v), 3) for v in y[te]],
        "predicted": [round(float(v), 3) for v in p_web],
        "max_tanimoto": [round(float(v), 3) for v in max_sim],
        "labels": [label_of(i) for i in te],
    }, separators=(",", ":")), encoding="utf-8")
    print("      -> data/test_predictions.json")

    metrics = {"generated": date.today().isoformat(),
               "dataset": {"n_raw_rows": 2323, "n_compounds": int(len(y)),
                           "n_train": int(len(tr)), "n_test": int(len(te)),
                           "n_scaffolds": int(pd.read_csv(DATA / "SGLT2_scaffold_groups.csv").scaffold.nunique())},
               "cv_folds": cv_rows, "cv_mean": cv_mean, "cv_sd": cv_sd, "cv_pooled": cv_pooled,
               "test_web": s_web, "test_notebook": s_nb, "rmse_ci95": ci,
               "applicability_domain": ad_bins, "sd_bins": sd_bins, "support_vectors": int(len(sv_idx))}
    (DATA / "metrics.json").write_text(json.dumps(metrics, indent=2), encoding="utf-8")
    print("      -> data/metrics.json")

    print(f"\nDONE in {time.time()-t0:.0f} seconds. Start the web app and "
          f"check the model badge: it should read \"trained model (n={len(y)})\".")


if __name__ == "__main__":
    main()
