# Five-minute demo script

The run builds one argument: **the problem → the natural compound → the prediction
→ the honesty → what it means for Indonesia.** Each step hands the judges one
obvious question, and the answer is already on screen.

---

## Before you start

1. Open the app and let it finish loading. RDKit takes a second or two on a first
   visit; the Run button stays disabled until the engine is ready, so you cannot
   demo a half-loaded page by accident.
2. Keep two tabs open: the production URL and `localhost` as a fallback.
3. Check the Model page reads *trained model*.
4. Bright room, light mode. Dim projector, dark mode. The toggle is top right.

---

## Minute 1 — The problem, and the compound that started it

Open **Overview**. Point at the two-panel figure.

> "SGLT2 is a door in the kidney that pulls glucose back into the blood. Close
> that door and the excess sugar leaves in the urine instead. That is how a whole
> class of modern diabetes drugs works. What is interesting is where the class came
> from: one natural compound, phlorizin, from apple root bark."

Scroll to the 3D molecules. Drag one.

> "This is not a picture. The three-dimensional coordinates were computed with
> RDKit using the MMFF94 force field, then redrawn in the browser. It turns."

---

## Minute 2 — The first prediction

Go to **Analyse** and click **Phlorizin**.

Point at the headline number.

> "About 59 nanomolar. The measured laboratory value is 47 nanomolar, and that
> value sits inside the interval we show."

Scroll to section 03.

> "Notice we never give a bare number. Every prediction arrives with how similar
> the compound is to anything the model has actually seen, and with the error
> measured for compounds that similar."

Point at the two marks engraved on the scale.

> "Phlorizin and dapagliflozin are both on that scale, at their measured values.
> Every reading is placed against compounds the judges can check."

---

## Minute 3 — The honesty (the strongest part)

Click the **Caffeine** example.

> "Caffeine is obviously not a diabetes drug. The model does not invent a high
> number for it: 1.4 micromolar, flagged low confidence, because its shape is
> nothing like anything in the training set."

Click **Malformed input**.

> "When the input is wrong, the app says it is wrong. A bad SMILES never gets
> quietly reported as an inactive compound."

Open the **Model** page and point at the scatter.

> "These 256 test compounds have scaffolds completely separated from the training
> data. A random split would make these numbers look considerably better, and the
> improvement would be fictional."

Point at the bar chart beside it.

> "And this is why the confidence labels exist at all. The error is nearly half
> as large for molecules close to the training set as for those at its edge."

---

## Minute 4 — From hundreds of thousands down to a shortlist

Open **Screening result**.

> "The same model was run across 243,330 natural products. 277 cleared the
> threshold, and none of them is drug-class potency. We report that as it is."

Point at the domain bar.

> "And we point out ourselves that 91% of the library falls outside what the model
> can vouch for. This is a shortlist to test, not a discovery claim."

Point at the candidate table, then sort it by similarity.

> "The chemistry is consistent: nearly all of them are phenolic glycosides and
> flavonoid C-glycosides, the family phlorizin belongs to. The model rediscovered
> the chemistry the field already follows. That is reassurance, not discovery, and
> we would rather say so."

---

## Minute 5 — What it means for Indonesia

Back to **Analyse**, click **Mangiferin**, scroll to section 06.

> "Mangiferin, characteristic of mango leaves. The app looks up the compound's
> identity code and finds the Indonesian plants it has been reported from."

Try **Quercetin** too: moringa, red onion, guava, tea.

Close with:

> "All of it runs inside the browser. No server, no cost, anyone can open it from
> a single link, and it keeps working when the connection does not."

---

## Questions you should expect

**"Does this actually call SwissADME and ProTox?"**
Open **Model** and point at the table of what BioMoleX does not claim.
> "No, and we say so on the page. None of those services has a public API a browser
> can call. So we compute the rules whose definitions are published — Lipinski,
> Ghose, Veber, Egan, Muegge, the WLOGP–TPSA space, and 30 structural-alert
> patterns — and link out with the SMILES prefilled for the rest. We never invent
> an LD₅₀."

**"How accurate is it?"**
> "R² 0.73 and RMSE 0.61 pIC₅₀ units on a test set with fully separated scaffolds.
> RMSE 0.61 means an IC₅₀ uncertainty of roughly fourfold, because pIC₅₀ is a
> logarithm. That is exactly why we always show an interval rather than one number."

**"Why a scaffold split rather than random?"**
> "A random split lets two compounds from the same paper land on opposite sides, so
> the model scores well by recognising a scaffold it has already memorised. We
> separated 392 Bemis–Murcko scaffolds and verified that zero are shared."

**"Where does the model run? Do you need a server?"**
> "No. The SVR was exported as its support vectors and coefficients, and the
> decision function is evaluated again in JavaScript. We verified that RDKit's
> fingerprint bit indices are identical between the Python and WebAssembly builds,
> so the results match to about one part in 10¹⁴."

**"What is its biggest weakness?"**
Open the limitations list on **Model**.
> "The model reads 2D structure only. No protein shape, no binding pose, no
> conformational energy. And the training data is dominated by C-aryl glucosides,
> so an unrelated scaffold falls outside the domain by construction. That is why
> every result carries a confidence label instead of a bare number."

**"What would you do next?"**
Point at section 07 of any result.
> "Docking the top candidates against the SGLT2 structure, a counter-screen against
> SGLT1 for selectivity, then a glucose-uptake inhibition assay — starting with the
> compounds whose plant sources grow here."
