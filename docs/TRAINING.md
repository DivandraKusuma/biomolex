# Retraining the model on your own laptop

The model in this package is **already trained**, from your own `IC50s_ChEMBL.csv`.
The app runs as it stands; nothing here is required to demo it.

Follow this guide if you want to:

* retrain from scratch, for example after downloading fresher ChEMBL data,
* point the pipeline at a different protein target, or
* run the screen across the COCONUT natural-product database.

---

## 0. One-time setup

```bash
cd biomolex
python -m venv .venv
source .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install -r requirements.txt
```

Check the install took:

```bash
python -c "from rdkit import Chem; print('RDKit ready')"
```

---

## 1. Where the data lives

Everything sits in `data/`. What is there now:

| File | Where it came from | Status |
|---|---|---|
| `IC50s_ChEMBL.csv` | your ChEMBL download | **present** (2,323 rows) |
| `SGLT2_cleaned.csv` | step 1 | present (1,284 compounds) |
| `SGLT2_excluded.csv` | step 1 | present (every dropped row and why) |
| `SGLT2_scaffold_groups.csv` | step 1 | present (the train/test assignment) |
| `SGLT2_cv_folds.csv` | step 1 | present (the five folds) |
| `model.json` | step 2 | present (3 MB, what the browser runs) |
| `metrics.json` | step 2 | present (every number the Model page shows) |
| `test_predictions.json` | step 2 | present (the validation scatter) |
| `molecules3d.json` | step 3 | present (real 3D conformers) |
| `plants_id.json` | step 3 | present (the plant index) |
| `compound_names.json` | step 3 | present (ChEMBL names and phase) |
| `NaturalCompounds_COCONUT.csv` | **you download this** | not shipped, about 1.5 GB |
| `screening_top.json` | step 4 | not shipped; the app falls back to the figures from notebook 03 |

Two files are not in the package because of their size: the COCONUT database and
the screening output derived from it. The app handles both absences without
complaint — the Screening result tab shows the summary that ships with it, and
says so.

---

## 2. Replacing the training data

Download a fresh export from
<https://www.ebi.ac.uk/chembl/explore/target/CHEMBL3884>, choosing the IC₅₀
activities, and save it over `data/IC50s_ChEMBL.csv`.

The web export format is what the script expects: semicolons between fields, every
value quoted, human-readable column names. An older comma-separated file works too;
the script detects which it has.

For a different protein target, swap the ChEMBL target ID in the URL above and
keep the filename. Nothing else in the pipeline is SGLT2-specific except the
copy on the Overview page and the two comparator compounds in `app.js`.

---

## 3. The three steps

```bash
python tools/01_prepare_data.py
```

Cleans the export: drops rows with a qualifier instead of a value (`>` or `<`),
wrong units, a ChEMBL validity comment, or a duplicate flag — 612 rows last time.
Collapses repeat measurements of the same compound to their median, because the
same molecule measured in two labs is one data point, not two. Then standardises
every structure with RDKit, computes Bemis–Murcko scaffolds, and splits by
scaffold so no scaffold appears on both sides.

Every dropped row lands in `SGLT2_excluded.csv` with its reason, so the cleaning
is auditable rather than assumed.

```bash
python tools/02_train_model.py
```

Trains the MinMax-SVR, runs five-fold scaffold cross-validation on the training
data alone, evaluates once on the held-out test set, measures the error in each
similarity band, then retrains on every compound and exports `model.json`.

It prints two sets of numbers: the notebook variant (count fingerprints with
chirality) and the web variant (binary, no chirality). The web variant is the one
exported, because RDKit WebAssembly offers binary fingerprints only. Printing both
lets you report the gap honestly rather than hide it.

Expect 2 to 5 minutes on an ordinary laptop.

```bash
python tools/03_build_assets.py
```

Generates the 3D conformers (ETKDG, then MMFF94 optimisation, lowest-energy
conformer kept) and rebuilds the plant index. These are real coordinates, which is
why the viewer in the browser turns an actual molecule rather than an animation.

---

## 4. Screening COCONUT (optional)

1. Open <https://coconut.naturalproducts.net/download>
2. Download the full CSV (about 700,000 compounds, roughly 1.5 GB unpacked)
3. Save it as `data/NaturalCompounds_COCONUT.csv`

Then:

```bash
python tools/04_screen_coconut.py --limit 20000    # try it on a slice first
python tools/04_screen_coconut.py                  # the whole database
```

Expect 30 to 60 minutes for the full run. `--jobs` sets how many cores to spend.

It writes `results/SGLT2_screening_results.csv` (the full table, which the app can
also load from the Screening result tab) and `data/screening_top.json` (the summary
the app reads on load).

---

## 5. Checking the retrained model

```bash
node tools/selftest.mjs
```

44 checks. The ones that matter most after retraining:

* the feature count in `model.json` still matches `chem.js` (6,311)
* training compounds come back at similarity 1.00 and close to their measured value
* caffeine, the negative control, is not promoted to potent
* every data file's InChIKeys agree with its SMILES

If the feature count ever disagrees, the browser is computing different bits from
the ones the model was trained on, and every prediction would be quietly wrong.
That check is the reason the suite exists.

Then open the app and look at the model badge: it should read
*trained model (n=1284)*, or whatever your new compound count is.

---

## What to change if a number moves

The Model page reads every figure from `metrics.json`. Retraining updates that
file, and the page follows — the R², the MAE, the confidence cut-offs' evidence
table, the scatter. Nothing on that page is typed in by hand, which is deliberate:
a reported number that cannot drift out of step with the model is one less thing
to check before a demo.
