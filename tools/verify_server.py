#!/usr/bin/env python3
"""Verify Flask backend (server.py) parity against ../Project-SGLT2 models."""

import pathlib
import sys
import joblib
from rdkit import Chem

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
import server  # noqa: E402

sys.path.insert(0, str((ROOT.parent / "Project-SGLT2" / "src").resolve()))
import sglt2_core as orig_core  # noqa: E402


def main() -> None:
    m_orig = joblib.load(ROOT.parent / "Project-SGLT2" / "models" / "final_multifp_svr.joblib")
    client = server.app.test_client()

    h = client.get("/api/health")
    print("GET /api/health:", h.status_code, h.get_json())
    assert h.status_code == 200 and h.get_json()["ok"] is True
    assert len(h.get_json()["comparison_models"]) == 4

    cases = [
        ("Phlorizin", "OC[C@H]1O[C@@H](Oc2cc(O)cc(O)c2C(=O)CCc2ccc(O)cc2)[C@H](O)[C@@H](O)[C@@H]1O"),
        ("Mangiferin", "OC[C@H]1O[C@H](c2c(O)cc(O)c3c2oc2cc(O)c(O)cc2c3=O)[C@H](O)[C@@H](O)[C@@H]1O"),
        ("Isobiflorin", "Cc1cc(=O)c2c(O)cc(O)c([C@@H]3O[C@H](CO)[C@@H](O)[C@H](O)[C@H]3O)c2o1"),
        ("Kafeina", "Cn1cnc2c1c(=O)n(C)c(=O)n2C"),
    ]
    for name, smi in cases:
        r = client.post("/api/predict", json={"smiles": smi, "include_3d": True, "include_ibfi": False})
        assert r.status_code == 200, (name, r.get_json())
        d = r.get_json()
        s_std, _ = orig_core.standardize(smi)
        expected = float(m_orig.predict(orig_core.multi_fp(Chem.MolFromSmiles(s_std))[None, :])[0])
        api_val = d["prediction"]["pic50"]
        diff = abs(api_val - expected)
        n_comp = len(d["comparisons"])
        n_atoms = d["mol3d"]["n_atoms"] if d["mol3d"] else 0
        ibfi_id = d["ibfi"]["id"] if d["ibfi"] else None
        print(f"  {name:12s} api={api_val:.4f} orig={expected:.4f} diff={diff:.2e} comps={n_comp} 3d_atoms={n_atoms} ibfi={ibfi_id}")
        assert diff < 1e-4, f"Mismatch for {name}: {diff}"
        assert n_comp == 4
        assert n_atoms > 0

    bad = client.post("/api/predict", json={"smiles": "C1CCCC"})
    print("Invalid SMILES:", bad.status_code, bad.get_json())
    assert bad.status_code == 400 and bad.get_json()["ok"] is False

    batch = client.post(
        "/api/predict/batch",
        json={
            "items": [
                {"id": "1", "smiles": cases[0][1]},
                {"id": "2", "smiles": "C1CCCC"},
                {"id": "3", "smiles": cases[1][1]},
                {"id": "4", "smiles": cases[2][1]},
                {"id": "5", "smiles": cases[3][1]},
            ]
        },
    )
    bd = batch.get_json()
    ok_count = sum(1 for x in bd["results"] if x["ok"])
    fail_count = sum(1 for x in bd["results"] if not x["ok"])
    print(f"Batch: {batch.status_code} ok_count={ok_count} fail_count={fail_count}")
    assert batch.status_code == 200 and ok_count == 4 and fail_count == 1

    wasm = client.get("/assets/vendor/RDKit_minimal.wasm")
    print("WASM:", wasm.status_code, wasm.mimetype)
    assert wasm.status_code == 200 and "wasm" in wasm.mimetype

    sec = client.get("/models/final_multifp_svr.joblib")
    print("Blocked model download:", sec.status_code)
    assert sec.status_code in (403, 404)

    # No-WASM / include_chem checks
    q = client.post(
        "/api/predict",
        json={
            "smiles": "O=c1c(O)c(-c2ccc(O)c(O)c2)oc2cc(O)cc(O)c12",
            "include_3d": False,
            "include_ibfi": False,
            "include_chem": True,
        },
    )
    assert q.status_code == 200
    qd = q.get_json()
    assert qd["salt_removed"] is False
    assert abs(qd["descriptors"]["mw"] - 302.24) < 0.2
    assert qd["tox_smarts"]["counts"].get("katekol") == 1
    assert "<svg" in qd["svg"]["light"] and "<svg" in qd["svg"]["dark"]

    ibu = client.post(
        "/api/predict",
        json={"smiles": "CC(C)Cc1ccc(cc1)C(C)C(=O)O", "include_3d": False, "include_ibfi": False, "include_chem": True},
    )
    assert ibu.status_code == 200
    assert ibu.get_json()["tox_smarts"]["counts"] == {}

    bchem = client.post(
        "/api/predict/batch",
        json={"items": [{"id": "q", "smiles": "O=c1c(O)c(-c2ccc(O)c(O)c2)oc2cc(O)cc(O)c12"}], "include_chem": True},
    )
    assert bchem.status_code == 200
    brow = bchem.get_json()["results"][0]
    assert brow["ok"] and brow["descriptors"]["heavyAtoms"] == 22 and brow["tox_smarts"]["counts"].get("katekol") == 1
    print("No-WASM include_chem checks PASSED!")

    print("ALL BACKEND ASSERTIONS PASSED!")


if __name__ == "__main__":
    main()
