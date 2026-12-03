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
from rdkit.Chem import AllChem, Crippen, Descriptors, MACCSkeys, rdDepictor, rdFingerprintGenerator, rdMolDescriptors
from rdkit.Chem.Draw import rdMolDraw2D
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


_TOX_SMARTS_DEFS = [
    ("nitroaro", "a[$([NX3](=O)=O),$([NX3+](=O)[O-])]"),
    ("nitroali", "[CX4][$([NX3](=O)=O),$([NX3+](=O)[O-])]"),
    ("anilin", "c[NX3;H2,H1;!$(N[!#6]);!$(NC=O)]"),
    ("nnitroso", "[NX3][NX2]=[OX1]"),
    ("azo", "[#6]N=N[#6]"),
    ("hidrazin", "[NX3;!$(N=*)][NX3;!$(N=*)]"),
    ("hidroksilamin", "[NX3][OX2H1]"),
    ("epoksida", "[OX2r3]1[#6r3][#6r3]1"),
    ("aziridin", "[NX3r3]1[#6r3][#6r3]1"),
    ("aldehid", "[CX3H1](=O)[#6]"),
    ("michael", "[C;!$(C=O)]=[C;!$(C=O)][CX3]=[OX1]"),
    ("kuinon", "O=C1C=CC(=O)C=C1"),
    ("kuinon-o", "O=C1C(=O)C=CC=C1"),
    ("katekol", "[OX2H]c1ccccc1[OX2H]"),
    ("hidrokuinon", "[OX2H]c1ccc([OX2H])cc1"),
    ("furan", "c1ccoc1"),
    ("tiofen", "c1ccsc1"),
    ("alkilhalida", "[CX4][Cl,Br,I]"),
    ("asilhalida", "[CX3](=[OX1])[F,Cl,Br,I]"),
    ("isosianat", "[NX2]=[CX2]=[OX1,SX1]"),
    ("sulfonilhalida", "S(=O)(=O)[F,Cl,Br,I]"),
    ("tiourea", "[NX3][CX3](=[SX1])[NX3]"),
    ("azida", "N=[N+]=[N-]"),
    ("peroksida", "[OX2][OX2]"),
    ("betalaktam", "[NX3]1[CX3](=[OX1])[CX4][CX4]1"),
    ("pah", "c1ccc2cc3ccccc3cc2c1"),
    ("fenantren", "c1ccc2c(c1)ccc1ccccc12"),
    ("organofosfat", "[PX4](=[OX1])([OX2])([OX2])[OX2]"),
    ("rodanin", "O=C1CSC(=S)N1"),
    ("enonpanjang", "[#6]=[#6][#6]=[#6][CX3]=[OX1]"),
]
_TOX_QUERIES = [(k, Chem.MolFromSmarts(s)) for k, s in _TOX_SMARTS_DEFS]
_BASIC_AMINE_Q = Chem.MolFromSmarts("[NX3;H0,H1,H2;!$(N[#6]=[O,N,S]);!$(Na);!$(N[SX4]);!$(NO)]")


def compute_descriptors(mol) -> dict:
    """Hitung deskriptor fisikokimia dengan kunci identik ke assets/js/chem.js."""
    heavy = int(mol.GetNumHeavyAtoms())
    hetero = int(rdMolDescriptors.CalcNumHeteroatoms(mol))
    return {
        "mw": float(Descriptors.MolWt(mol)),
        "exactMw": float(Descriptors.ExactMolWt(mol)),
        "logp": float(Crippen.MolLogP(mol)),
        "mr": float(Crippen.MolMR(mol)),
        "tpsa": float(rdMolDescriptors.CalcTPSA(mol)),
        "hba": int(rdMolDescriptors.CalcNumHBA(mol)),
        "hbd": int(rdMolDescriptors.CalcNumHBD(mol)),
        "lipinskiHba": int(rdMolDescriptors.CalcNumLipinskiHBA(mol)),
        "lipinskiHbd": int(rdMolDescriptors.CalcNumLipinskiHBD(mol)),
        "rotb": int(rdMolDescriptors.CalcNumRotatableBonds(mol)),
        "heavyAtoms": heavy,
        "numAtoms": int(mol.GetNumAtoms()),
        "heteroatoms": hetero,
        "rings": int(rdMolDescriptors.CalcNumRings(mol)),
        "aromaticRings": int(rdMolDescriptors.CalcNumAromaticRings(mol)),
        "aliphaticRings": int(rdMolDescriptors.CalcNumAliphaticRings(mol)),
        "saturatedRings": int(rdMolDescriptors.CalcNumSaturatedRings(mol)),
        "heterocycles": int(rdMolDescriptors.CalcNumHeterocycles(mol)),
        "spiro": int(rdMolDescriptors.CalcNumSpiroAtoms(mol)),
        "bridgehead": int(rdMolDescriptors.CalcNumBridgeheadAtoms(mol)),
        "stereocenters": int(rdMolDescriptors.CalcNumAtomStereoCenters(mol)),
        "unspecifiedStereo": int(rdMolDescriptors.CalcNumUnspecifiedAtomStereoCenters(mol)),
        "amideBonds": int(rdMolDescriptors.CalcNumAmideBonds(mol)),
        "fractionCsp3": float(rdMolDescriptors.CalcFractionCSP3(mol)),
        "labuteAsa": float(rdMolDescriptors.CalcLabuteASA(mol)),
        "carbons": max(0, heavy - hetero),
    }


def match_tox_smarts(mol) -> dict:
    """Cocokkan 30 pola SMARTS tanda bahaya + amina basa (identik dengan tox.js)."""
    counts = {}
    for key, q in _TOX_QUERIES:
        if q is None:
            continue
        matches = mol.GetSubstructMatches(q)
        if matches:
            counts[key] = len(matches)
    basic = bool(_BASIC_AMINE_Q is not None and mol.HasSubstructMatch(_BASIC_AMINE_Q))
    return {"counts": counts, "basicAmine": basic}


def draw_svg_2d(mol, width: int = 460, height: int = 350, dark: bool = False) -> str:
    """Gambar struktur 2D SVG lewat RDKit Python untuk mode tanpa WebAssembly."""
    try:
        try:
            rdDepictor.SetPreferCoordGen(True)
        except Exception:
            pass
        m = Chem.Mol(mol)
        rdDepictor.Compute2DCoords(m)
        drawer = rdMolDraw2D.MolDraw2DSVG(width, height)
        opts = drawer.drawOptions()
        opts.clearBackground = False
        opts.addStereoAnnotation = True
        if dark:
            opts.symbolColour = (0.94, 0.94, 0.94, 1.0)
            opts.annotationColour = (0.61, 0.61, 0.61, 1.0)
            opts.legendColour = (0.61, 0.61, 0.61, 1.0)
            opts.setAtomPalette({
                6: (0.88, 0.88, 0.88),
                7: (0.35, 0.62, 0.95),
                8: (0.95, 0.42, 0.42),
                9: (0.40, 0.85, 0.60),
                16: (0.95, 0.78, 0.25),
                17: (0.35, 0.85, 0.45),
                35: (0.85, 0.55, 0.30),
                53: (0.75, 0.50, 0.90),
                15: (0.95, 0.60, 0.25),
            })
        drawer.DrawMolecule(m)
        drawer.FinishDrawing()
        return drawer.GetDrawingText()
    except Exception:
        return ""
