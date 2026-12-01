"""
sglt2_core.py — Inti QSAR SGLT2 dari Project-SGLT2 untuk inferensi web & Railway.

Mencakup:
  - Standarisasi SMILES (RDKit Cleanup, fragmen terbesar, netralisasi, InChIKey)
  - Ekstraksi fitur Multi-FP (Morgan-count + AtomPair-count + TopologicalTorsion-count + MACCS = 6.311)
  - Ekstraksi Morgan-bit (2048 bit, chirality=True) untuk model pembanding & Tanimoto
  - Kelas MinMaxSVR dan TanimotoSVR agar model .joblib dari Project-SGLT2 dapat dimuat di Python & Gunicorn
  - Generator konformer 3D nyata (ETKDGv3 + MMFF94) untuk viewer3d.js
"""

from __future__ import annotations

import sys
from pathlib import Path

import joblib
import numpy as np
from rdkit import Chem, RDLogger
from rdkit.Chem import AllChem, MACCSkeys, rdFingerprintGenerator
from rdkit.Chem.MolStandardize import rdMolStandardize
from sklearn.base import BaseEstimator, RegressorMixin
from sklearn.svm import SVR

RDLogger.DisableLog("rdApp.*")

FP_BITS = 2048
_chooser = rdMolStandardize.LargestFragmentChooser()
_uncharger = rdMolStandardize.Uncharger()
_g_morgan = rdFingerprintGenerator.GetMorganGenerator(radius=2, fpSize=FP_BITS, includeChirality=True)
_g_ap = rdFingerprintGenerator.GetAtomPairGenerator(fpSize=FP_BITS, includeChirality=True)
_g_tt = rdFingerprintGenerator.GetTopologicalTorsionGenerator(fpSize=FP_BITS, includeChirality=True)
MULTIFP_DIM = FP_BITS * 3 + 167

CPK = {
    "C": "#7c6f9e",
    "N": "#4f7fe0",
    "O": "#e0576b",
    "S": "#e0b23c",
    "Cl": "#45c47d",
    "F": "#56d6a8",
    "Br": "#c0724a",
    "P": "#e08a3c",
    "H": "#c8c3dc",
    "I": "#9b59d0",
}
RADIUS = {
    "C": 0.70,
    "N": 0.65,
    "O": 0.63,
    "S": 1.02,
    "Cl": 0.99,
    "F": 0.57,
    "Br": 1.14,
    "P": 1.07,
    "H": 0.35,
    "I": 1.33,
}


def standardize(smi: str):
    """SMILES mentah -> (SMILES standar, InChIKey). (None, None) jika gagal."""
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


def morgan_bits(mol) -> np.ndarray:
    """Morgan biner 2048 bit dengan chirality aktif."""
    return _g_morgan.GetFingerprintAsNumPy(mol).astype(np.uint8)


def multi_fp(mol) -> np.ndarray:
    """Morgan-count + AtomPair-count + TopologicalTorsion-count + MACCS (6.311 fitur)."""
    return np.concatenate([
        _g_morgan.GetCountFingerprintAsNumPy(mol),
        _g_ap.GetCountFingerprintAsNumPy(mol),
        _g_tt.GetCountFingerprintAsNumPy(mol),
        np.array(list(MACCSkeys.GenMACCSKeys(mol)), dtype=np.float32),
    ]).astype(np.float32)


def minmax_kernel(A: np.ndarray, B: np.ndarray) -> np.ndarray:
    """Kernel MinMax (Tanimoto umum): sum(min) / sum(max)."""
    A = np.asarray(A, dtype=np.float32)
    B = np.asarray(B, dtype=np.float32)
    sa, sb = A.sum(1), B.sum(1)
    K = np.empty((len(A), len(B)), dtype=np.float32)
    for i in range(len(A)):
        mn = np.minimum(A[i], B).sum(1)
        K[i] = mn / np.maximum(sa[i] + sb - mn, 1e-9)
    return K


def tanimoto_binary(A: np.ndarray, B: np.ndarray) -> np.ndarray:
    """Tanimoto cepat untuk fingerprint biner."""
    A = A.astype(np.float32)
    B = B.astype(np.float32)
    inter = A @ B.T
    union = A.sum(1)[:, None] + B.sum(1)[None, :] - inter
    return np.divide(inter, union, out=np.zeros_like(inter), where=union > 0)


def tanimoto_matrix(A: np.ndarray, B: np.ndarray) -> np.ndarray:
    """Alias untuk kompatibilitas pickle TanimotoSVR dari Notebook 01."""
    return tanimoto_binary(A, B)


class MinMaxSVR(BaseEstimator, RegressorMixin):
    """SVR dengan kernel MinMax (precomputed). Hanya support vector yang disimpan."""

    def __init__(self, C: float = 3.0, epsilon: float = 0.1):
        self.C, self.epsilon = C, epsilon

    def fit(self, X, y):
        X = np.asarray(X, dtype=np.float32)
        self.m_ = SVR(kernel="precomputed", C=self.C, epsilon=self.epsilon).fit(minmax_kernel(X, X), y)
        self.sv_idx_ = self.m_.support_
        self.X_ = X[self.sv_idx_]
        return self

    def predict(self, X):
        K_sv = minmax_kernel(X, self.X_)
        dual = self.m_.dual_coef_.ravel()
        return K_sv @ dual + self.m_.intercept_[0]


class TanimotoSVR(BaseEstimator, RegressorMixin):
    """SVR baseline dari Notebook 01 dengan kernel Tanimoto biner."""

    def __init__(self, C: float = 10.0, epsilon: float = 0.1):
        self.C, self.epsilon = C, epsilon

    def fit(self, X, y):
        self.X_ = X
        self.svr_ = SVR(kernel="precomputed", C=self.C, epsilon=self.epsilon).fit(tanimoto_matrix(X, X), y)
        return self

    def predict(self, X):
        return self.svr_.predict(tanimoto_matrix(X, self.X_))


def load_project_model(path: str | Path):
    """Muat model .joblib Project-SGLT2 secara aman baik di Flask maupun Gunicorn."""
    sys.modules["sglt2_core"] = sys.modules[__name__]
    main_mod = sys.modules.get("__main__")
    if main_mod is not None:
        setattr(main_mod, "TanimotoSVR", TanimotoSVR)
        setattr(main_mod, "tanimoto_matrix", tanimoto_matrix)
        setattr(main_mod, "MinMaxSVR", MinMaxSVR)
    return joblib.load(path)


def generate_conformer_3d(smiles: str, seed: int = 42) -> dict | None:
    """Hasilkan konformer 3D (ETKDGv3 + MMFF94) dalam format viewer3d.js."""
    mol = Chem.MolFromSmiles(smiles)
    if mol is None:
        return None
    molh = Chem.AddHs(mol)
    params = AllChem.ETKDGv3()
    params.randomSeed = seed
    ids = AllChem.EmbedMultipleConfs(molh, numConfs=4, params=params)
    if not ids:
        if AllChem.EmbedMolecule(molh, randomSeed=seed, useRandomCoords=True) != 0:
            return None
        ids = [0]
    try:
        res = AllChem.MMFFOptimizeMoleculeConfs(molh, maxIters=400)
        best = int(np.argmin([e for _, e in res]))
    except Exception:
        best = 0
    molh = Chem.RemoveHs(molh)
    conf = molh.GetConformer(ids[best] if best < len(ids) else 0)

    pos = np.array(
        [[conf.GetAtomPosition(i).x, conf.GetAtomPosition(i).y, conf.GetAtomPosition(i).z]
         for i in range(molh.GetNumAtoms())]
    )
    if not len(pos):
        return None
    pos -= pos.mean(axis=0)
    scale = float(np.abs(pos).max()) or 1.0

    atoms = [
        {
            "e": a.GetSymbol(),
            "p": [round(float(v), 3) for v in pos[a.GetIdx()]],
            "r": RADIUS.get(a.GetSymbol(), 0.7),
            "c": CPK.get(a.GetSymbol(), "#9aa0b4"),
        }
        for a in molh.GetAtoms()
    ]
    bonds = [
        {
            "a": b.GetBeginAtomIdx(),
            "b": b.GetEndAtomIdx(),
            "o": 2 if b.GetBondTypeAsDouble() >= 2 else 1,
            "ar": bool(b.GetIsAromatic()),
        }
        for b in molh.GetBonds()
    ]
    return {
        "atoms": atoms,
        "bonds": bonds,
        "scale": round(scale, 3),
        "n_atoms": len(atoms),
        "n_bonds": len(bonds),
    }
