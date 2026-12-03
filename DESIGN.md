# BioMoleX — design record

Static site, no build step, no framework. Plain CSS with tokens, ES modules, one shared
`requestAnimationFrame` clock in `ticker.js`. The reason is the brief: this has to run from a
USB stick at a competition venue with no network, so every dependency is a file in the folder.

---

## Phase 0 — Brief

**Subject.** A model that estimates how tightly a compound blocks SGLT2, from its structure.
**Audience.** Pharmacy, chemistry and bioinformatics students and researchers in Indonesia,
on laptops and phones.
**Job of the page.** Someone pastes a SMILES string and understands the answer, including how
much of it to believe.
**Constraint.** The science modules (`model.js`, `chem.js`, `admet.js`, `tox.js`, `plants.js`,
`interpret.js`) and everything in `data/` are fixed. Only presentation moves.

---

## Phase 1 — Concept

Three concepts, from three territories.

### 1. "Figure 1" — the territory of the artifact the audience already publishes in

A result is not a dashboard, it is a **journal figure plate**: panels lettered A to F inside one
frame, and a figure legend underneath written in journal prose from the actual numbers.

- *Signature:* the legend writes itself. "Figure 1. Predicted SGLT2 affinity for phlorizin.
  (A) IC50 59.3 nM (interval 189 to 18.7 nM)..." with a button that copies it.
- *Emotion:* you are looking at evidence someone stands behind.
- *Screenshot frame:* the whole plate, panel letters down the left edge, legend set in italic
  underneath.
- *Anchor:* this app already carries n, per-band error, citations and an applicability domain
  for every claim. A figure legend is the one format that demands exactly those fields. The
  concept is not decoration; it is the honest container for what the app already computes.
- Originality **4** · Fit **5** · Feasibility **5** · Portability **2** (low is good)

### 2. "Root bark" — the territory of place and origin

The whole drug class descends from phlorizin, pulled out of apple root bark in 1835. Build the
site as a herbarium sheet: specimen, collector, locality, accession number.

- *Signature:* every compound gets a specimen label with its InChIKey as accession number.
- *Anchor:* the Indonesian plant index.
- Originality **4** · Fit **3** · Feasibility **4** · Portability **3**
- *Rejected:* it themes the 10% of the app that is plant sources and fights the other 90%.
  Someone pasting a synthetic SMILES gets a herbarium sheet for a compound no one collected.

### 3. "Dose response" — the territory of the measurement itself

Organise everything around the sigmoid curve an IC50 actually comes from; the page is one
titration.

- *Signature:* the curve redraws as the prediction lands on it.
- *Anchor:* IC50 is a curve parameter, not a number.
- Originality **3** · Fit **2** · Feasibility **3** · Portability **3**
- *Rejected:* the model predicts a single affinity value and never sees a curve. Drawing one
  would claim a measurement the app did not make, which is the exact failure this app is built
  to avoid.

**Chosen: 1.** It is the only one whose form is load-bearing. The other two decorate.

### Concept card

```
Idea:        the result page is a journal figure plate, and it writes its own legend
Metaphor:    a figure submitted with a paper, where every panel has to earn its caption
Signature:   the live figure legend under the plate, in journal prose, copyable
Emotion:     first three seconds should feel like opening a paper, not a product
Motion verb: register like a plate on a light table, square up and settle, never bounce
Screenshot:  the full plate with panel letters A to F and the italic legend beneath it
```

---

## Phase 2 — Art direction

### Palette

Three warm neutrals, one ink scale, one accent. Flat fills only. No gradient, glow, blur or
glass anywhere in the stylesheet.

| Role | Light | Dark | What it is |
|---|---|---|---|
| `--desk` | `#FFFFFF` | `#0B0B0B` | the page |
| `--plate` | `#FFFFFF` | `#141414` | the figure plate |
| `--sunk` | `#F1F1F0` | `#1E1E1E` | wells: code, inputs, hovered rows |
| `--ink` | `#121212` | `#EDEDED` | type and data marks |
| `--muted` | `#555555` | `#A3A3A3` | secondary prose |
| `--faint` | `#5C5C5C` | `#949494` | captions, axis ticks |
| `--rule` | `#E2E2E1` | `#2A2A2A` | the 1px line that replaces every shadow |
| `--rule-2` | `#C2C2C0` | `#3D3D3D` | axes and plate frame |
| `--accent` | `#73306F` | `#C79BD4` | the compound being read, and nothing else |

The accent is **mauveine**, the first synthetic organic dye, which Perkin pulled out of coal tar
in 1856 while failing to synthesise quinine. It is a purple with a chemistry story, and it leans
red rather than blue, which is what keeps it away from the indigo-violet that every template
reaches for.

In light mode the desk and the plate are the same white: the plate is drawn by its rule, not by
a tint, which is what a figure on paper actually is. Dark mode is neutral black rather than a
warm dark, so only the accent carries warmth and it stays the one marked thing on the page.

Every pair passes WCAG AA for text on every surface; the worst is 5.50:1. Checked with the
dataviz validator's `contrast()`, not by eye.

The old palette carried three accents (purple, amber, green) doing traffic-light duty. They are
gone. State is carried by **filled versus open**, which survives colour blindness, greyscale
printing and a bad projector.

### Type

| Role | Family | Why |
|---|---|---|
| Display | **Newsreader** Variable (200–800) | news-editorial serif with real character; sharp wedge serifs read as print, not product |
| Body | **IBM Plex Sans** Variable + italic | drawn for technical documentation; the italic sets species names, which is what italics are for here |
| Numbers | **IBM Plex Mono** 400/600 | true tabular figures for IC50, R2, RMSE, so columns align |

Self-hosted, 192 KB total, OFL licensed, no network call. Not Inter, Roboto, Arial or Plus
Jakarta Sans.

Scale is fluid between 375 and 1440. Display tracking is negative and set per size
(-0.035em at h1 down to -0.01em at h4). Body 16.5px / 1.55.

### Shape

**Radius 0 everywhere.** Buttons, inputs, tags, panels, the plate, the 3D viewer. A printed
figure has no rounded corners. One 1px rule replaces every shadow in the file; `box-shadow`
appears only as a focus ring.

Spacing is a strict 8px scale: 8 16 24 32 40 48 64 80 96.

### Grid and section rhythm

A 12 column grid, 24px gutter, 1240px max. Every section takes a different shape:

```
OVERVIEW
┌────────────────────────────────────────────────────────┐
│ h1 hangs at the left margin, 9 cols, no centring       │  masthead
├──────────────┬──────────────┬──────────────┬───────────┤
│ 1,284        │ 0.73         │ 0.61         │ 6,311     │  rule-divided band
├──────────────┴──────────────┴──────────────┴───────────┤
│ ████ the calibration rail, full bleed ████             │  signature, idle scan
├────────────────────────────────────────────────────────┤
│ 01 ──── Analyse a compound ──────────────────────── →  │  index list, not cards
│ 02 ──── Run a batch ─────────────────────────────── →  │
│ 03 ──── Screening result ────────────────────────── →  │
├─────────────────────────────────────────┬──────────────┤
│ mechanism figure, full plate            │ caption      │  hanging caption
└─────────────────────────────────────────┴──────────────┘

ANALYSE                                    RESULT PLATE
┌──────────┬─────────────────────────────────────────────┐
│ input    │ ┌ A ─ affinity ─────────────────────────┐   │  one frame,
│ rail     │ │   number · interval · rail · evidence │   │  internally
│ sticky   │ ├ B ─ structure ────────────────────────┤   │  divided,
│ 280px    │ ├ C ─ admet ───────────────────────────┤   │  not six cards
│          │ ├ D ─ alerts, 2D skeleton, hover ──────┤   │
│          │ ├ E ─ plant sources ───────────────────┤   │
│          │ ├ F ─ what to do next ─────────────────┤   │
│          │ └───────────────────────────────────────┘   │
│          │ Figure 1. Predicted SGLT2 affinity for ...  │  the legend
└──────────┴─────────────────────────────────────────────┘
```

Panel letters are not decoration: the legend text references them, the way a real legend does.

### Motion

One easing family, `cubic-bezier(.2, .8, .25, 1)`. Durations 160ms for small, 280ms for a tab
change, 420ms for the plate registering.

- **Tab change:** outgoing panel drops opacity and rises 8px; incoming settles down into place.
  No cross-page slide, nothing that fights scroll position.
- **The needle:** the prediction marker on the rail runs on the existing spring in `ticker.js`.
  Fast approach, damped arrival, no overshoot past 1.01.
- **Idle:** a thin scan marker crosses the hero rail, on the shared clock, paused off screen
  and off under reduced motion. This is the concept breathing, not a wobble.
- **Hover on an alert row** highlights the matching fragment in the 2D skeleton in panel D.
  That is the one hover that computes something.

### Icons

One set, 24px grid, 1.5px stroke, **square caps and joins**, no fills, no rounded terminals, to
match the plate's zero radius. Cut from 28 icons to the 8 the interface actually uses.

### Genericness test

> If I gave a similar prompt to a generic model, would it land here?

It would land on "scientific = white, blue, Inter, rounded cards with icons". It would not
land on radius 0, a vermilion spot colour, Newsreader, filled-versus-open instead of a status
palette, or a legend that writes itself. The one part that would have been generic was the
result page as a stack of six equal cards; that is why the plate is a single frame with
internal divisions and lettered panels.

---

## Decisions worth recording

- **One accent, no traffic lights.** Pass and fail, inside and outside the domain, high and low
  confidence are all filled versus open, with a word beside them. Colour never carries state
  alone, so the page survives greyscale and a dim projector.
- **Radius 0 and no shadows.** The file contains no `box-shadow` except focus rings, and no
  `border-radius` above 0. Depth is made with rules and spacing.
- **No loader theatrics.** RDKit WebAssembly really does take a second. The boot bar reports
  real stages and leaves when the engine is ready. The Run buttons stay disabled until then, so
  a half-loaded page cannot be demoed by accident.
- **Confidence thresholds carry their provenance.** The 0.30 and 0.50 Tanimoto cuts are this
  project's own choice, so the interface says so and shows the held-out error that justifies
  them, next to OECD Principle 3, Sheridan 2004 and Sahigara 2012.
- **The 2D depiction lives in the alerts panel, not the structure panel.** Panel B carries the
  3D conformer, panel D the flat skeleton. A flat skeleton exists to have substructures marked
  on it, which is exactly what panel D does on hover and on focus.
- **Idle motion is real, and the detector disagrees.** `shoot.mjs` reports `idleMotion: false`.
  Diffing two screenshots 2.5s apart shows the hero scan marker moving. The marker is a 2px
  line on a 1120px rail and the detector's threshold does not register it. Making it louder
  would read as a second needle competing with the prediction, so it stays and the check is
  recorded as a false negative.
- **Everything is in English.** The team is Indonesian, the competition is in Singapore. Every
  string, data label, code comment and document is English, including the keys inside
  `metrics.json`. Indonesian survives in one place where it is data rather than interface: the
  vernacular plant names, labelled as local names.
- **Long tab names abbreviate rather than scroll.** At 375px "Screening result" becomes
  "Screening" so all four tabs fit without a cut edge.

## Decisions taken during the build

- **The 2D depiction moved out of panel B into panel D.** A flat skeleton exists to have
  substructures marked on it. Putting it beside the alert list means pointing at an alert marks
  its atoms without the page scrolling or the 3D viewer being torn down; only the one `<svg>` is
  redrawn. Panel B keeps the 3D conformer, which answers a different question.
- **Chart widths are chosen from the viewport, not scaled down.** An SVG shrunk to a phone
  shrinks its own labels with it: the 1120px rail rendered at 343px put its tick numbers at about
  4px. `railW()`, `heroRailW()` and `scaleW()` draw a narrower chart instead, and the stylesheet
  reserves the matching aspect ratio at the same 760px breakpoint so nothing shifts after paint.
- **Hover moves, it does not only recolour.** The QA detector found three targets whose hover was
  a colour swap alone. The theme button now inverts entirely, the index rows and verification
  links translate 8px, the nav buttons and sort headers lift 1px. All of them use `transform`,
  never a layout property.
- **The eyebrow's trailing rule was cut.** Every section already has a `border-top`, so the line
  running out of the eyebrow label was a second rule doing the first one's job. This was the
  "remove one accessory" pass; hover, focus and press feedback were left alone.
- **En dashes survive in numeric ranges only.** No em dash appears in prose anywhere in the
  interface. `0.30-0.50` inside a chart tick stays an en dash, because that is what an en dash is
  for and writing "0.30 to 0.50" on an axis would be wrong.
- **Fallback fonts carry metric overrides.** `Plex Fallback` and `Newsreader Fallback` are
  `local()` faces with `size-adjust`, `ascent-override` and `descent-override` set, so the swap
  from fallback to webfont does not move the paragraph under it.
- **A 404 page, a sitemap and robots.txt ship with the site.** The 404 is the same index list as
  the front page, so a wrong address still lands somewhere useful. The production URL in them is
  `https://biomolex.vercel.app` and has to be replaced at deploy time.

## Measured

| | |
|---|---|
| Audit | 0 FAIL, 0 WARN |
| axe | 0 violations, 0 serious |
| Console | no errors, no failed requests |
| Mobile LCP | 1,288 ms |
| Mobile CLS | 0.049 |
| Scroll | 60 fps desktop and throttled mobile |
| Keyboard | skip link first, every focus stop visible |
| Hover | no target without a change, none colour-only |
| Page weight | 217 KB, of which 180 KB is the five self-hosted font files |
| Self-test | 44 of 44 passing |

## Second QA pass, after an outside critic scored it 7.3

The critic saw the screenshots and the reports, never the code or this file. Seven of its
findings were real and are fixed:

- **The interval printed backwards.** `189 nM to 18.7 nM`. `ic50High` derives from `pic50Low`,
  so printing it first inverted every interval on the result page, in the figure legend and in
  the interpretation sentence. Now low to high everywhere.
- **The step rows put the body in the stat column.** `.step` is a three-column grid and the
  overview's steps had three children, so the title took the wide column and the prose fell into
  the 15rem stat column. At 390px that set about one word per line. Title and body now share one
  column, and the model page's six decisions use the same component instead of a parallel inline
  grid.
- **The share bar read as broken.** Filled, half, open works on an 8px legend square. On a bar
  where the last segment is 91% of the width, "open" is a large empty rectangle that looks like a
  rendering fault. The bar now uses three ink steps and only the legend keys stay filled/half/open.
- **The kidney figure was shrunk, not restacked.** At 390px its leader labels rendered near 6px.
  `stackFigure()` rewrites the viewBox and panel B's transform so the two panels stack vertically;
  the stylesheet reserves the taller box at the same breakpoint so nothing shifts.
- **Table numbers were sliced mid-digit.** Columns now carry `drop: 2 | 3`, hiding the least
  needed ones below 520px and 720px, and a line of text says when there is more to the right.
- **Two primary targets had no real hover.** The wordmark only faded; the sort headers barely
  changed. The wordmark now draws a rule under itself and advances its X, and each sort header
  draws the same underline the nav uses.
- **One title for four views.** `document.title` now changes with the view.

One finding was declined: the critic read `contrastNeedsReview` as a contrast problem in the
small labels. Every token pair was measured with the dataviz validator's `contrast()` and the
worst is 4.98:1, so the labels pass. The small type was still raised from 10.5px to 11px and its
tracking loosened less, because a 10.5px label tracked to .16em is hard to read whatever its
ratio says.

**A finding of my own, from the same number.** `contrastNeedsReview` jumped from 34 to 190 when
a gradient scroll-cue was added to the table wrapper: a translucent element over the cells leaves
axe unable to resolve what the text sits on, so every cell became an unanswerable question.
Removing the overlay took it back to 35. The scroll cue is now a line of text, shown only when
the table actually overflows. An affordance that defeats a contrast checker is not worth the
gradient.

## Third QA pass, after a second critic scored it 7.1

A fresh critic, again given only screenshots and the reports. Six findings were real:

- **The scroll note repeated the table's caption**, printing it twice in a row. My own
  regression from the pass before. The note now says only what it is for.
- **Tables stack below 600px instead of scrolling.** Sliding a table sideways to read its main
  number is not a layout. Each row becomes a block: compound name on its own line, then every
  figure under it in mono with its own label. Nothing is dropped once stacked, because a stacked
  row has the width for all of it.
- **The nearest-neighbour table was clipped at 1440.** It sat in the 5fr half of a 7/5 split,
  about 290px for three columns. The evidence row is two equal halves now, and the similarity
  scale is drawn at 420 instead of 520 so it fits its half properly.
- **Definition rows broke badly at 375.** The gloss was bare text inside `<dd>`, so it inherited
  the mono used for values and set larger than its own label, orphaning the figure on a third
  line. The gloss is wrapped in `.u` now, and below 600px a row is three short left-aligned
  lines: label, value, gloss.
- **The sub-1% share segment was invisible.** Both the bar and the critic's misreading of it
  were evidence: 843 of 243,330 is 1.7px at any honest scale. A leader now rises from the
  sliver and carries its label, so the encoding stays proportional and the slice stays findable.
- **The step rows left half the grid empty, and read as machine-written.** `01 · READ`,
  `02 · COMPARE`, `03 · QUALIFY` were verb labels glossing what the surrounding copy already
  said. Each step now carries the number it is actually about in the column that was empty,
  and the prose says something the rest of the page does not.

One finding was checked and declined: the critic reported the share bar drawing its <1% segment
wider than the 8% one. Computed, the three segments are 1.7px, 41.8px and 456.4px of 500. The
bar is proportional; what the critic saw was the 8% segment sitting against a 1.7px sliver. The
reading was wrong and the problem it pointed at was real, which is why the leader was added.

**Two findings of my own from this pass.** A `<noscript>` block now describes what the app does
and why it needs scripts, with the model's figures in it, because the served HTML otherwise
carries no content at all. And the metric-override fallback faces added in the previous pass
were **removed**: with no `font-display` they default to `block`, so every text node waited out
the full three-second block period before falling through to the real stack. Mobile LCP was
3,096 ms with them and 1,412 ms without, and CLS was 0.049 either way. They cost 1.7 seconds
and bought nothing.

## Measured, final

| | |
|---|---|
| Audit | 0 FAIL, 0 WARN |
| axe | 0 violations, 0 serious |
| Console | no errors, no failed requests |
| Mobile LCP | 1,392 ms |
| Mobile CLS | 0.049 |
| Keyboard | skip link first, every focus stop visible |
| Hover | no target without a change, none colour-only |
| Reduced motion | nothing hidden, nothing moving |
| Page weight | 218 KB, of which 180 KB is the five self-hosted font files |
| Self-test | 44 of 44 passing |


## Fourth pass: white, mauveine, and less on screen at once

- **The palette went white and neutral.** Cream and warm dark both carried a tint that the work
  did not need. Light is `#FFFFFF` for both the desk and the plate, so the plate is drawn by its
  rule rather than by a tint, which is what a figure on paper is. Dark is neutral black. The
  worst contrast pair improved from 4.81:1 to 5.50:1.
- **The accent is mauveine.** Vermilion was replaced with `#73306F`, Perkin's 1856 coal-tar
  purple. The requirement was a purple that is not the indigo-violet of every AI template; the
  answer was to take one with a provenance in this app's own subject.
- **Evidence panels fold.** Panels C to F now open on request, and each summary carries its
  verdict: "Lipinski passes, 1 of 5 further rule sets", "nothing matched, of 30 patterns". The
  page still reports everything at a glance; it no longer expands all of it unasked. The three
  interpretive callouts that repeated those verdicts underneath were deleted.
- **The 30-row training table folds too.** The overview went from about 5,600px to 3,400px tall
  without losing a row of content.
- **The plate frame softened** from a 1px ink border to a hairline, so the page reads closer to a
  printed page than to a boxed interface.
