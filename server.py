#!/usr/bin/env python3
"""
server.py — Backend Flask Project-SGLT2 untuk BioMoleX (Lokal & Railway)
========================================================================

Menjalankan model prediksi asli Project-SGLT2 (Multi-FP count + chirality
MinMax-SVR serta 4 model pembanding: SVR-Tanimoto, Random Forest, XGBoost,
dan LightGBM), konformer 3D RDKit real-time, dan penelusuran IBFI, sekaligus
menyajikan aplikasi statis BioMoleX.

Jalankan lokal:
    python server.py
    # buka http://localhost:5000

Produksi (Railway):
    gunicorn server:app --bind 0.0.0.0:$PORT --workers 1 --threads 4 --timeout 120
"""

from __future__ import annotations

import json
import os
from functools import lru_cache
from pathlib import Path

import numpy as np
import pandas as pd
import requests
from flask import Flask, abort, jsonify, request, send_from_directory
from rdkit import Chem

from backend.sglt2_core import (
    compute_descriptors,
    draw_svg_2d,
    generate_conformer_3d,
    load_project_model,
    match_tox_smarts,
    morgan_bits,
    multi_fp,
    standardize,
    tanimoto_binary,
)

ROOT = Path(__file__).resolve().parent
DATA_DIR = ROOT / "data"

CONF_HIGH = 0.5
CONF_MID = 0.3

BLOCKED_PREFIXES = ("models/", "backend/", "tools/", "server.py", "requirements.txt", "procfile", "railway.json")

COMPARISON_SPECS = [
    {
        "key": "svr_tanimoto",
        "filename": "svr_tanimoto.joblib",
        "label": "SVR-Tanimoto (Baseline)",
        "features": "Morgan-bit (2.048)",
        "test_r2": 0.721,
        "test_rmse": 0.617,
    },
    {
        "key": "random_forest",
        "filename": "random_forest.joblib",
        "label": "Random Forest",
        "features": "Morgan-bit (2.048)",
        "test_r2": 0.714,
        "test_rmse": 0.625,
    },
    {
        "key": "xgboost",
        "filename": "xgboost.joblib",
        "label": "XGBoost",
        "features": "Morgan-bit (2.048)",
        "test_r2": 0.704,
        "test_rmse": 0.635,
    },
    {
        "key": "lightgbm",
        "filename": "lightgbm.joblib",
        "label": "LightGBM",
        "features": "Morgan-bit (2.048)",
        "test_r2": 0.701,
        "test_rmse": 0.638,
    },
]


def resolve_model_dir() -> Path:
    local_dir = ROOT / "models"
    if (local_dir / "final_multifp_svr.joblib").exists():
        return local_dir
    sibling_dir = ROOT.parent / "Project-SGLT2" / "models"
    if (sibling_dir / "final_multifp_svr.joblib").exists():
        return sibling_dir
    raise FileNotFoundError(
        "Model Project-SGLT2 tidak ditemukan di models/ maupun ../Project-SGLT2/models/. "
        "Jalankan python tools/05_sync_project_sglt2.py terlebih dahulu."
    )


def confidence_of(sim: float) -> str:
    if sim >= CONF_HIGH:
        return "tinggi"
    if sim >= CONF_MID:
        return "sedang"
    return "rendah"


def potency_class(pic50: float) -> dict:
    if pic50 >= 8:
        return {"key": "sangat-poten", "label": "Sangat poten", "detail": "IC50 <= 10 nM — setara obat gliflozin", "tone": "good"}
    if pic50 >= 7:
        return {"key": "poten", "label": "Poten", "detail": "IC50 <= 100 nM — ambang kandidat pada screening", "tone": "good"}
    if pic50 >= 6:
        return {"key": "sedang", "label": "Aktivitas sedang", "detail": "IC50 0,1 - 1 uM", "tone": "warning"}
    if pic50 >= 5:
        return {"key": "lemah", "label": "Lemah", "detail": "IC50 1 - 10 uM", "tone": "serious"}
    return {"key": "tidak-aktif", "label": "Tidak menjanjikan", "detail": "IC50 > 10 uM", "tone": "critical"}


class ModelState:
    def __init__(self) -> None:
        self.model_dir = resolve_model_dir()
        self.primary = load_project_model(self.model_dir / "final_multifp_svr.joblib")

        self.comparisons: list[dict] = []
        for spec in COMPARISON_SPECS:
            mpath = self.model_dir / spec["filename"]
            if not mpath.exists():
                continue
            try:
                est = load_project_model(mpath)
                self.comparisons.append({**spec, "estimator": est})
            except Exception as exc:
                print(f"[WARN] Gagal memuat model pembanding {spec['filename']}: {exc}")

        ref = np.load(self.model_dir / "reference_morgan_bits.npz", allow_pickle=True)
        self.ref_x = np.asarray(ref["X"], dtype=np.uint8)
        self.ref_y = np.asarray(ref["y"], dtype=float)
        self.ref_inchikey = [str(v) for v in ref["inchikey"]]
        self.ref_ids = [str(v).split(";")[0] for v in ref["chembl_ids"]]

        smiles_map: dict[str, str] = {}
        cleaned_path = DATA_DIR / "SGLT2_cleaned.csv"
        if cleaned_path.exists():
            cleaned = pd.read_csv(cleaned_path, usecols=["inchikey", "smiles"])
            smiles_map = dict(zip(cleaned["inchikey"].astype(str), cleaned["smiles"].astype(str)))
        self.ref_smiles = [smiles_map.get(ik, "") for ik in self.ref_inchikey]

        self.sd_bins = None
        self.residual_sd = {"tinggi": 0.363, "sedang": 0.624, "rendah": 0.897}
        metrics_path = DATA_DIR / "metrics.json"
        if metrics_path.exists():
            metrics = json.loads(metrics_path.read_text(encoding="utf-8"))
            self.sd_bins = metrics.get("sd_bins")

        self.ibfi_entries: dict[str, list] = {}
        self.ibfi_skeletons: dict[str, str] = {}
        ibfi_path = DATA_DIR / "ibfi_index.json"
        if ibfi_path.exists():
            ibfi = json.loads(ibfi_path.read_text(encoding="utf-8"))
            self.ibfi_entries = ibfi.get("entries", {})
            self.ibfi_skeletons = ibfi.get("skeleton_index", {})

    def sd_for(self, similarity: float, confidence: str) -> float:
        if isinstance(self.sd_bins, list):
            for b in self.sd_bins:
                if b["lo"] <= similarity < b["hi"] and b.get("rmse") is not None:
                    return float(b["rmse"])
        return float(self.residual_sd.get(confidence, 0.9))

    def similarity_info(self, sims: np.ndarray) -> tuple[float, list[dict]]:
        order = np.argsort(-sims)[:5]
        max_sim = float(max(0.0, sims[order[0]])) if len(order) else 0.0
        neighbours = [
            {
                "similarity": round(float(sims[idx]), 4),
                "label": self.ref_ids[idx] if self.ref_ids[idx] else self.ref_inchikey[idx][:14],
                "pic50": round(float(self.ref_y[idx]), 4),
                "smiles": self.ref_smiles[idx],
            }
            for idx in order
        ]
        return max_sim, neighbours

    def build_prediction(self, pic50_raw: float, sims: np.ndarray) -> dict:
        pic50 = float(max(2.0, min(12.0, pic50_raw)))
        max_sim, neighbours = self.similarity_info(sims)
        conf = confidence_of(max_sim)
        sd = self.sd_for(max_sim, conf)
        return {
            "pic50": round(pic50, 4),
            "ic50nM": float(10 ** (9 - pic50)),
            "ic50Low": float(10 ** (9 - (pic50 + sd))),
            "ic50High": float(10 ** (9 - (pic50 - sd))),
            "pic50Low": round(pic50 - sd, 4),
            "pic50High": round(pic50 + sd, 4),
            "sd": round(sd, 4),
            "similarity": round(max_sim, 4),
            "confidence": conf,
            "nearest": neighbours[0] if neighbours else None,
            "neighbours": neighbours,
            "potencyClass": potency_class(pic50),
            "modelKind": "project_sglt2_minmax_svr",
            "isDemo": False,
        }

    def lookup_ibfi(self, inchikey: str) -> dict | None:
        if not inchikey:
            return None
        match_type = "exact"
        rec = self.ibfi_entries.get(inchikey)
        matched_key = inchikey
        if rec is None:
            skel = inchikey.split("-")[0]
            matched_key = self.ibfi_skeletons.get(skel, "")
            rec = self.ibfi_entries.get(matched_key) if matched_key else None
            match_type = "skeleton"
        if rec is None:
            return None
        cid, name, sp_count, np_class = rec
        return {
            "id": int(cid),
            "name": name,
            "inchikey": matched_key,
            "match_type": match_type,
            "species_count": int(sp_count),
            "np_class": np_class,
            "url": f"https://ibfi.ibios.org/compounds/{cid}",
        }


STATE = ModelState()
app = Flask(__name__, static_folder=None)


@lru_cache(maxsize=256)
def _cached_conformer_3d(smiles_std: str) -> dict | None:
    return generate_conformer_3d(smiles_std)


@lru_cache(maxsize=256)
def _cached_ibfi_species(compound_id: int) -> dict:
    try:
        resp = requests.get(f"https://ibfi.ibios.org/api/compounds/{compound_id}", timeout=4)
        if resp.status_code != 200:
            return {"ok": False, "plants": [], "error": f"HTTP {resp.status_code}"}
        sources = resp.json().get("plantSources", []) or []
        seen = set()
        plants = []
        for s in sources:
            sp = str(s.get("accepted_scientific_name") or "").strip()
            if not sp:
                continue
            part = str(s.get("plant_part") or "-").strip()
            key = (sp.lower(), part.lower())
            if key in seen:
                continue
            seen.add(key)
            plants.append(
                {
                    "species": sp,
                    "family": str(s.get("family") or "").strip(),
                    "part": "" if part == "-" else part,
                    "reference": str(s.get("evidence_note") or s.get("source_name") or "").strip(),
                }
            )
        return {"ok": True, "plants": plants, "error": None}
    except Exception as exc:
        return {"ok": False, "plants": [], "error": str(exc)}


@app.after_request
def add_headers(response):
    response.headers["Access-Control-Allow-Origin"] = "*"
    response.headers["Access-Control-Allow-Headers"] = "Content-Type"
    response.headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
    return response


@app.route("/api/health", methods=["GET", "OPTIONS"])
def api_health():
    if request.method == "OPTIONS":
        return ("", 204)
    return jsonify(
        {
            "ok": True,
            "engine": "project-sglt2-python",
            "primary_model": {
                "key": "final_multifp_svr",
                "label": "Multi-FP + MinMax-SVR (Project-SGLT2)",
                "features": "Multi-FP count + chirality (6.311)",
                "support_vectors": int(len(STATE.primary.sv_idx_)),
            },
            "comparison_models": [
                {
                    "key": m["key"],
                    "label": m["label"],
                    "features": m["features"],
                    "test_r2": m["test_r2"],
                    "test_rmse": m["test_rmse"],
                }
                for m in STATE.comparisons
            ],
            "n_reference": int(len(STATE.ref_y)),
            "ibfi_compounds": int(len(STATE.ibfi_entries)),
        }
    )


@app.route("/api/predict", methods=["POST", "OPTIONS"])
def api_predict():
    if request.method == "OPTIONS":
        return ("", 204)
    body = request.get_json(silent=True) or {}
    smiles = str(body.get("smiles") or "").strip()
    if not smiles:
        return jsonify({"ok": False, "error": "SMILES kosong"}), 400
    if len(smiles) > 600:
        return jsonify({"ok": False, "error": "SMILES terlalu panjang (maksimum 600 karakter)"}), 400

    smiles_std, inchikey = standardize(smiles)
    if smiles_std is None:
        return jsonify({"ok": False, "error": "SMILES tidak valid"}), 400

    mol = Chem.MolFromSmiles(smiles_std)
    if mol is None:
        return jsonify({"ok": False, "error": "SMILES tidak dapat dibaca RDKit"}), 400

    x_mfp = multi_fp(mol).reshape(1, -1)
    x_bit = morgan_bits(mol).reshape(1, -1)

    pic50_main = float(STATE.primary.predict(x_mfp)[0])
    sims = tanimoto_binary(x_bit, STATE.ref_x).ravel()
    pred = STATE.build_prediction(pic50_main, sims)

    comparisons = []
    for m in STATE.comparisons:
        val = float(max(2.0, min(12.0, float(m["estimator"].predict(x_bit)[0]))))
        comparisons.append(
            {
                "key": m["key"],
                "label": m["label"],
                "features": m["features"],
                "pic50": round(val, 4),
                "ic50nM": float(10 ** (9 - val)),
                "test_r2": m["test_r2"],
                "test_rmse": m["test_rmse"],
            }
        )

    all_vals = [pred["pic50"], *[c["pic50"] for c in comparisons]]
    consensus = {
        "n_models": len(all_vals),
        "mean_pic50": round(float(np.mean(all_vals)), 4),
        "std_pic50": round(float(np.std(all_vals, ddof=1)) if len(all_vals) > 1 else 0.0, 4),
        "min_pic50": round(float(min(all_vals)), 4),
        "max_pic50": round(float(max(all_vals)), 4),
    }

    ibfi_info = STATE.lookup_ibfi(inchikey)
    if ibfi_info and body.get("include_ibfi", True):
        live = _cached_ibfi_species(ibfi_info["id"])
        ibfi_info["live_ok"] = live["ok"]
        ibfi_info["plants"] = live["plants"]
        ibfi_info["live_error"] = live["error"]

    mol3d = None
    if body.get("include_3d", True):
        mol3d = _cached_conformer_3d(smiles_std)

    payload = {
        "ok": True,
        "engine": "project-sglt2-python",
        "smiles_std": smiles_std,
        "inchikey": inchikey,
        "salt_removed": "." in smiles,
        "prediction": pred,
        "comparisons": comparisons,
        "consensus": consensus,
        "ibfi": ibfi_info,
        "mol3d": mol3d,
    }
    if body.get("include_chem", False):
        payload["descriptors"] = compute_descriptors(mol)
        payload["tox_smarts"] = match_tox_smarts(mol)
        payload["svg"] = {
            "light": draw_svg_2d(mol, dark=False),
            "dark": draw_svg_2d(mol, dark=True),
        }

    return jsonify(payload)


@app.route("/api/predict/batch", methods=["POST", "OPTIONS"])
def api_predict_batch():
    if request.method == "OPTIONS":
        return ("", 204)
    body = request.get_json(silent=True) or {}
    items = body.get("items") or []
    if not isinstance(items, list) or not items:
        return jsonify({"ok": False, "error": "Daftar senyawa kosong"}), 400
    items = items[:2000]

    include_chem = bool(body.get("include_chem", False))
    results = [None] * len(items)
    valid_idx = []
    valid_mfp = []
    valid_bit = []
    valid_meta = []

    for idx, item in enumerate(items):
        smi = str((item or {}).get("smiles") or "").strip()
        if not smi:
            results[idx] = {"ok": False, "error": "SMILES kosong"}
            continue
        if len(smi) > 600:
            results[idx] = {"ok": False, "error": "SMILES terlalu panjang (maksimum 600 karakter)"}
            continue
        s_std, ik = standardize(smi)
        if s_std is None:
            results[idx] = {"ok": False, "error": "SMILES tidak valid"}
            continue
        mol = Chem.MolFromSmiles(s_std)
        if mol is None:
            results[idx] = {"ok": False, "error": "SMILES tidak dapat dibaca RDKit"}
            continue
        valid_idx.append(idx)
        valid_mfp.append(multi_fp(mol))
        valid_bit.append(morgan_bits(mol))
        valid_meta.append((s_std, ik, mol if include_chem else None))

    if valid_idx:
        X_mfp = np.vstack(valid_mfp)
        X_bit = np.vstack(valid_bit)
        main_preds = STATE.primary.predict(X_mfp)
        sim_mat = tanimoto_binary(X_bit, STATE.ref_x)

        comp_preds = {}
        for m in STATE.comparisons:
            comp_preds[m["key"]] = m["estimator"].predict(X_bit)

        for row_i, orig_i in enumerate(valid_idx):
            s_std, ik, mol_obj = valid_meta[row_i]
            pred = STATE.build_prediction(float(main_preds[row_i]), sim_mat[row_i])
            comp_map = {
                key: round(float(max(2.0, min(12.0, float(arr[row_i])))), 4)
                for key, arr in comp_preds.items()
            }
            row_out = {
                "ok": True,
                "smiles_std": s_std,
                "inchikey": ik,
                "prediction": pred,
                "comparisons": comp_map,
            }
            if include_chem and mol_obj is not None:
                row_out["descriptors"] = compute_descriptors(mol_obj)
                row_out["tox_smarts"] = match_tox_smarts(mol_obj)
            results[orig_i] = row_out

    return jsonify({"ok": True, "engine": "project-sglt2-python", "results": results})


@app.route("/")
def serve_index():
    return send_from_directory(ROOT, "index.html")


@app.route("/<path:filename>")
def serve_static(filename: str):
    clean = filename.lstrip("/").replace("\\", "/")
    lower = clean.lower()
    if any(lower == p.rstrip("/") or lower.startswith(p) for p in BLOCKED_PREFIXES) or lower.startswith("."):
        abort(404)
    target = (ROOT / clean).resolve()
    try:
        target.relative_to(ROOT)
    except ValueError:
        abort(404)
    if not target.is_file():
        abort(404)
    mimetype = "application/wasm" if target.suffix == ".wasm" else None
    return send_from_directory(ROOT, clean, mimetype=mimetype)


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "5000"))
    print(
        f"BioMoleX server siap di http://127.0.0.1:{port} | "
        f"Model utama: Multi-FP MinMax-SVR ({len(STATE.primary.sv_idx_)} SV) + "
        f"{len(STATE.comparisons)} pembanding | IBFI: {len(STATE.ibfi_entries)} senyawa"
    )
    app.run(host="0.0.0.0", port=port, debug=False)
