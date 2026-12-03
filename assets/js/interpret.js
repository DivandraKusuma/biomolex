/**
 * interpret.js, turning numbers into sentences
 *
 * Written to be read by a judge with a chemistry background and by a student
 * without one. Every sentence is built from a stated threshold, so any claim
 * here can be traced back to a number on screen.
 */

import { formatIC50 } from './model.js';
import { ALERTS } from './tox.js';

const n2 = (v) => (Number.isFinite(v) ? v.toFixed(2) : ',');

/* ───────────────────────────────────────────────── the one-line verdict */

export function verdict(pred, admet, tox) {
  const k = pred.potencyClass.key;
  const clean = !tox || tox.overall.level <= 1;
  const lipinski = admet.lipinski.pass;

  if (k === 'drug-like' || k === 'potent') {
    if (pred.confidence === 'low') {
      return {
        tone: 'warn',
        text: 'Predicted potent, but the structure sits outside the chemistry this model has seen. Treat the number as a lead to verify, not a result.',
      };
    }
    if (lipinski && clean) {
      return {
        tone: 'good',
        text: 'Worth following up: potent prediction, close enough to known chemistry to be credible, and no structural liabilities flagged.',
      };
    }
    return {
      tone: 'warn',
      text: 'Potency looks promising, but the physicochemical profile or the structural alerts need resolving first.',
    };
  }
  if (k === 'moderate') {
    return { tone: 'neutral', text: 'Moderate activity. Useful as a starting point for modification rather than as a candidate.' };
  }
  return { tone: 'neutral', text: 'Not a priority for SGLT2 on this prediction.' };
}

/* ─────────────────────────────────────────────────────────── potency */

export function potency(pred, anchors = []) {
  const k = pred.potencyClass.key;
  const meaning = {
    'drug-like': 'That is the range approved gliflozins occupy. A compound this tight blocks half the transporter at single-digit nanomolar concentrations.',
    potent: 'That clears the 100 nM cut-off this study uses to shortlist a compound for laboratory testing.',
    moderate: 'Active, but ten to a hundred times weaker than the marketed drugs. Compounds in this range are usually modified before they are tested.',
    weak: 'Weak for an SGLT2 inhibitor. It would need substantial structural change to be useful.',
    inactive: 'The model does not expect meaningful SGLT2 inhibition.',
  }[k];

  const comparison = anchors.length === 2
    ? `For scale, ${anchors[0].label.toLowerCase()} measures ${formatIC50(10 ** (9 - anchors[0].pic50))} and ${anchors[1].label.toLowerCase()} measures ${formatIC50(10 ** (9 - anchors[1].pic50))} in the same assay data.`
    : '';

  return {
    meaning,
    comparison,
    range: `Typical error at this similarity is ${n2(pred.sd)} log units, so the useful reading is the interval ${formatIC50(pred.ic50Low)} to ${formatIC50(pred.ic50High)} rather than a single figure.`,
    whatIsIc50: 'IC₅₀ is the concentration that blocks half the transporter. Lower means more potent. pIC₅₀ is its negative logarithm, so each whole step is a tenfold change in potency.',
  };
}

/* ──────────────────────────────────────────────────────── confidence */

export function confidence(pred) {
  const nearest = pred.nearest;
  const who = nearest
    ? `The closest training compound is ${nearest.named ? nearest.display : `an unnamed research compound (${nearest.id})`}${Number.isFinite(nearest.pic50) ? `, measured at pIC₅₀ ${n2(nearest.pic50)}` : ''}.`
    : '';

  if (pred.confidence === 'high') {
    return {
      heading: 'Inside the model domain',
      body: `Nearest-neighbour similarity is ${n2(pred.similarity)}, above the 0.50 cut-off. Across the held-out test set, predictions in this band carried the smallest error. ${who}`,
    };
  }
  if (pred.confidence === 'moderate') {
    return {
      heading: 'At the edge of the domain',
      body: `Nearest-neighbour similarity is ${n2(pred.similarity)}, between the 0.30 and 0.50 cut-offs. Error in this band ran noticeably higher than for close analogues. ${who}`,
    };
  }
  return {
    heading: 'Outside the model domain',
    body: `Nearest-neighbour similarity is only ${n2(pred.similarity)}, below the 0.30 cut-off. The model has not seen this kind of scaffold, so the prediction is an extrapolation. ${who}`,
  };
}

/* ────────────────────────────────────────────────────────────── ADMET */

export function admetSummary(a) {
  const parts = [];
  parts.push(a.lipinski.pass
    ? `Passes the rule of five${a.lipinski.violations ? ` with ${a.lipinski.violations} violation, within the one allowed` : ' outright'}.`
    : `Fails the rule of five with ${a.lipinski.violations} violations.`);
  parts.push(`${a.others.passed} of the ${a.others.total} further rule sets are satisfied.`);
  parts.push(`Gastrointestinal absorption is estimated ${a.absorption.level.toLowerCase()}, ${a.absorption.basis}.`);
  parts.push(a.bbb.level === 'Unlikely'
    ? 'Brain penetration is unlikely, which suits a target that sits in the kidney.'
    : 'Brain penetration is possible, which is worth watching for a kidney-targeted drug.');
  parts.push(`Aqueous solubility is estimated at log S ${n2(a.solubility.logS)} (${a.solubility.level.toLowerCase()}).`);
  return parts.join(' ');
}

/* ─────────────────────────────────────────────────────────── alerts */

export function toxSummary(tox) {
  if (!tox) return '';
  if (tox.clean) {
    return `None of the ${ALERTS.length} substructure patterns matched, and the hERG screen stayed quiet. That is a good sign for a first pass, though many toxicity mechanisms leave no structural trace.`;
  }
  const names = tox.alerts.map((a) => a.name);
  const severe = tox.alerts.filter((a) => a.severity === 3).map((a) => a.name);
  const parts = [`${tox.nAlerts} substructure ${tox.nAlerts === 1 ? 'pattern' : 'patterns'} matched: ${names.join(', ')}.`];
  if (severe.length) parts.push(`${severe.join(' and ')} ${severe.length === 1 ? 'carries' : 'carry'} the heaviest weight in the toxicology literature.`);
  if (tox.alerts.some((a) => ['katekol', 'hidrokuinon', 'tiofen'].includes(a.key))) {
    parts.push('Some of these are common in natural products and in marketed drugs, so they flag a question rather than a failure.');
  }
  if (tox.herg.flagged) parts.push('The hERG screen also fired.');
  parts.push('All of this is structural pattern matching and needs confirming in ProTox.');
  return parts.join(' ');
}

/* ──────────────────────────────────────────────────────────── plants */

export function plantSummary(plant, inchikey) {
  if (!plant) return '';
  if (plant.status === 'no_key') {
    return 'The InChIKey could not be computed, so the source lookup could not run. That is different from finding nothing.';
  }
  if (plant.status === 'not_in_index') {
    return `No record for InChIKey ${inchikey} in the local index. That means it is not catalogued here, not that it is absent from nature. The verification links search KNApSAcK and COCONUT directly.`;
  }
  const rec = plant.record;
  const local = rec.plants.filter((p) => p.indonesia);
  const abroad = rec.plants.filter((p) => !p.indonesia);
  const head = plant.status === 'skeleton'
    ? `The skeleton matches ${rec.compound}; the stereochemistry differs.`
    : `Identified as ${rec.compound}${rec.class ? `, a ${rec.class.toLowerCase()}` : ''}.`;
  if (local.length) {
    return `${head} Recorded in ${local.length} ${local.length === 1 ? 'species' : 'species'} growing in Indonesia: ${local.map((p) => `${p.local || p.species}`).join(', ')}. Local supply matters here, because it decides whether the compound can realistically be sourced and tested in-country.`;
  }
  if (abroad.length) {
    return `${head} The recorded sources are all outside Indonesia (${abroad.map((p) => p.species).join(', ')}).`;
  }
  return head;
}

/* ──────────────────────────────────────────────────── what comes next */

/**
 * Next steps are split by who does them. The brief asked for the post-assay
 * path to be explicit, so wet-lab work is named as wet-lab work rather than
 * folded into a single list of suggestions.
 */
export function nextSteps(pred, admet, tox) {
  const computational = [];
  const laboratory = [];

  if (pred.pic50 >= 7 && pred.confidence !== 'low') {
    computational.push('Dock the compound against the SGLT2 structure (PDB 7VSI) to check the binding pose is consistent with the predicted affinity.');
    laboratory.push('Run a cell-based glucose uptake assay to measure IC₅₀ directly.');
    laboratory.push('Counter-screen against SGLT1, selectivity over the intestinal transporter is what separates a usable inhibitor from a liability.');
  } else if (pred.pic50 >= 7) {
    computational.push('Find measured analogues of this scaffold before trusting the number; the model is extrapolating.');
    computational.push('Use docking as an independent second opinion.');
  } else if (pred.pic50 >= 6) {
    computational.push('Explore modifications around the sugar and aryl positions, the two features that drive binding in this class.');
  } else {
    computational.push('Deprioritise for SGLT2. If the compound is interesting for other reasons, test it against a different target.');
  }

  if (!admet.lipinski.pass || admet.absorption.level === 'Low') {
    computational.push('Address the physicochemical properties that failed before investing in synthesis.');
  }
  if (tox && tox.nAlerts > 0) {
    laboratory.push('Confirm the flagged substructures in ProTox, then in an Ames test if mutagenicity endpoints were raised.');
  }
  computational.push('Cross-check the ADMET profile against SwissADME.');

  if (laboratory.length) {
    laboratory.push('Confirm the compound is actually present in the proposed plant source, and at a workable yield, before planning isolation.');
  }

  return { computational, laboratory };
}

/** One line per row for the batch table title attribute. */
export function rowSummary(row) {
  if (!row.ok) return 'SMILES could not be parsed.';
  return [
    `pIC50 ${n2(row.pic50)} (${formatIC50(row.ic50nM)})`,
    `${row.confidence} confidence`,
    row.lipinski ? 'passes Lipinski' : 'fails Lipinski',
    row.nAlerts === 0 ? 'no structural alerts' : `${row.nAlerts} structural alerts`,
  ].join(' · ');
}
