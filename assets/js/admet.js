/**
 * admet.js, physicochemical profile and drug-likeness
 *
 * Everything here is computed in the browser from RDKit descriptors using
 * published rules, each named. This is not a trained ADMET model: there is no
 * CYP, P-gp, clearance or half-life prediction, because those need models
 * fitted to experimental data. The interface says so and links out for them.
 *
 * Reporting depth is deliberate. Lipinski's rule of five is shown criterion by
 * criterion with its threshold and the compound's value, because it is the one
 * chemists read line by line. The other four rule sets are reported as overall
 * compliance, because their value here is the count, not the arithmetic.
 */

const r1 = (v) => Math.round(v * 10) / 10;
const r2 = (v) => Math.round(v * 100) / 100;

/* ───────────────────────────────────────── Lipinski, in full ─────────── */

/**
 * Lipinski CA, Lombardo F, Dominy BW, Feeney PJ.
 * Adv Drug Deliv Rev 1997;23:3-25. Poor absorption is more likely when two or
 * more criteria are broken, so one violation is allowed.
 */
function lipinski(d) {
  const criteria = [
    { key: 'mw', label: 'Molecular weight', value: r1(d.mw), unit: 'Da', limit: '≤ 500', ok: d.mw <= 500 },
    { key: 'logp', label: 'Lipophilicity (WLOGP)', value: r2(d.logp), unit: 'log units', limit: '≤ 5', ok: d.logp <= 5 },
    { key: 'hbd', label: 'H-bond donors', value: d.lipinskiHbd, unit: 'count', limit: '≤ 5', ok: d.lipinskiHbd <= 5 },
    { key: 'hba', label: 'H-bond acceptors', value: d.lipinskiHba, unit: 'count', limit: '≤ 10', ok: d.lipinskiHba <= 10 },
  ];
  const broken = criteria.filter((c) => !c.ok);
  return {
    name: 'Lipinski rule of five',
    criteria,
    violations: broken.length,
    pass: broken.length <= 1,
    allowance: 'one violation allowed',
    citation: 'Lipinski et al. 1997',
  };
}

/* ─────────────────────────── the other rule sets, as a count ─────────── */

function otherRuleSets(d) {
  const sets = [
    {
      name: 'Ghose',
      citation: 'Ghose et al. 1999',
      pass: d.mw >= 160 && d.mw <= 480 && d.logp >= -0.4 && d.logp <= 5.6
        && d.mr >= 40 && d.mr <= 130 && d.heavyAtoms >= 20 && d.heavyAtoms <= 70,
      summary: 'MW 160-480 Da, WLOGP −0.4 to 5.6, molar refractivity 40-130, 20-70 heavy atoms',
    },
    {
      name: 'Veber',
      citation: 'Veber et al. 2002',
      pass: d.rotb <= 10 && d.tpsa <= 140,
      summary: '≤ 10 rotatable bonds and TPSA ≤ 140 Å²',
    },
    {
      name: 'Egan',
      citation: 'Egan et al. 2000',
      pass: d.logp <= 5.88 && d.tpsa <= 131.6,
      summary: 'WLOGP ≤ 5.88 and TPSA ≤ 131.6 Å²',
    },
    {
      name: 'Muegge',
      citation: 'Muegge et al. 2001',
      pass: d.mw >= 200 && d.mw <= 600 && d.logp >= -2 && d.logp <= 5 && d.tpsa <= 150
        && d.rings <= 7 && d.carbons > 4 && d.heteroatoms > 1 && d.rotb <= 15
        && d.hba <= 10 && d.hbd <= 5,
      summary: 'ten-part filter on size, lipophilicity, polarity, rings and heteroatoms',
    },
    {
      name: 'Lead-likeness',
      citation: 'Teague et al. 1999',
      pass: d.mw >= 250 && d.mw <= 350 && d.logp <= 3.5 && d.rotb <= 7,
      summary: 'MW 250-350 Da, WLOGP ≤ 3.5, ≤ 7 rotatable bonds, room to grow during optimisation',
    },
  ];
  return { sets, passed: sets.filter((s) => s.pass).length, total: sets.length };
}

/* ─────────────────────────────────────────── derived estimates ───────── */

function giAbsorption(d) {
  const inEgan = d.logp <= 5.88 && d.tpsa <= 131.6;
  if (inEgan && d.tpsa <= 90) {
    return { level: 'High', tone: 'good', basis: 'inside the Egan region with TPSA ≤ 90 Å²' };
  }
  if (inEgan) {
    return { level: 'Moderate', tone: 'good', basis: 'inside the Egan region, but high polar surface area slows passive diffusion' };
  }
  const why = [];
  if (d.logp > 5.88) why.push(`WLOGP ${r2(d.logp)} above 5.88`);
  if (d.tpsa > 131.6) why.push(`TPSA ${r1(d.tpsa)} Å² above 131.6`);
  return { level: 'Low', tone: 'warn', basis: `outside the Egan region, ${why.join(' and ')}` };
}

/**
 * Blood-brain barrier. For SGLT2 the target sits in the kidney, so staying out
 * of the brain is the desirable answer, not the disappointing one.
 */
function bbb(d) {
  const likely = d.tpsa <= 90 && d.logp >= 1 && d.logp <= 4 && d.mw <= 400;
  if (likely) return { level: 'Possible', tone: 'warn', basis: 'TPSA ≤ 90 Å², WLOGP 1-4, MW ≤ 400 Da' };
  const why = [];
  if (d.tpsa > 90) why.push(`TPSA ${r1(d.tpsa)} Å² above 90`);
  if (d.logp < 1) why.push(`WLOGP ${r2(d.logp)} below 1`);
  if (d.logp > 4) why.push(`WLOGP ${r2(d.logp)} above 4`);
  if (d.mw > 400) why.push(`MW ${r1(d.mw)} Da above 400`);
  return { level: 'Unlikely', tone: 'good', basis: why.join(', ') };
}

/** Delaney JS. J Chem Inf Comput Sci 2004;44:1000-5 (ESOL). */
function solubility(d) {
  const aromaticProportion = Math.min(1, (d.aromaticRings * 6) / Math.max(1, d.heavyAtoms));
  const logS = 0.16 - 0.63 * d.logp - 0.0062 * d.mw + 0.066 * d.rotb - 0.74 * aromaticProportion;
  let level = 'Soluble'; let tone = 'good';
  if (logS < -6) { level = 'Poorly soluble'; tone = 'bad'; }
  else if (logS < -4) { level = 'Moderately soluble'; tone = 'warn'; }
  else if (logS > -2) { level = 'Very soluble'; tone = 'good'; }
  return {
    logS: r2(logS), level, tone,
    mgPerMl: r2(10 ** logS * d.mw * 1000) / 1000,
    citation: 'ESOL, Delaney 2004',
  };
}

/**
 * Abbott-style bioavailability score, approximated from the rule outcomes.
 * Martin YC. J Med Chem 2005;48:3164-70.
 */
function bioavailability(d, lip) {
  if (lip.violations === 0 && d.tpsa <= 140) {
    return { value: 0.55, tone: 'good', basis: 'no Lipinski violation and TPSA ≤ 140 Å²' };
  }
  if (lip.violations <= 1 && d.tpsa <= 150) {
    return { value: 0.17, tone: 'warn', basis: 'one Lipinski violation or elevated polar surface area' };
  }
  return { value: 0.11, tone: 'bad', basis: 'several properties outside the oral drug range' };
}

/**
 * Synthetic complexity proxy. Not Ertl's SAscore, which needs a fragment
 * contribution table; this is a transparent index over rings, stereocentres and
 * bridged or spiro atoms, and the interface labels it as an estimate.
 */
function complexity(d) {
  const raw = 1 + 0.35 * d.rings + 0.45 * d.stereocenters + 0.8 * d.spiro
    + 0.5 * d.bridgehead + 0.012 * d.heavyAtoms + (d.heterocycles > 2 ? 1.2 : 0);
  const value = r1(Math.max(1, Math.min(10, raw)));
  let level = 'Straightforward'; let tone = 'good';
  if (value >= 6) { level = 'Demanding'; tone = 'warn'; }
  if (value >= 7.5) { level = 'Difficult'; tone = 'bad'; }
  return { value, level, tone };
}

/* ─────────────────────────────────────────────────── public API ──────── */

export function computeAdmet(parsed) {
  const d = parsed.descriptors;
  const lip = lipinski(d);
  const others = otherRuleSets(d);

  return {
    lipinski: lip,
    others,
    rulesSummary: { pass: (lip.pass ? 1 : 0) + others.passed, total: 1 + others.total },

    /** Every row carries its unit, because a bare number is not a measurement. */
    properties: [
      { label: 'Molecular weight', value: r1(d.mw), unit: 'Da' },
      { label: 'Lipophilicity, WLOGP', value: r2(d.logp), unit: 'log units' },
      { label: 'Topological polar surface area', value: r1(d.tpsa), unit: 'Å²' },
      { label: 'H-bond donors', value: d.lipinskiHbd, unit: 'count' },
      { label: 'H-bond acceptors', value: d.lipinskiHba, unit: 'count' },
      { label: 'Rotatable bonds', value: d.rotb, unit: 'count' },
      { label: 'Rings', value: d.rings, unit: `count (${d.aromaticRings} aromatic)` },
      { label: 'Heavy atoms', value: d.heavyAtoms, unit: 'count' },
      { label: 'Fraction sp³ carbon', value: r2(d.fractionCsp3), unit: 'ratio 0-1' },
      { label: 'Molar refractivity', value: r1(d.mr), unit: 'cm³·mol⁻¹' },
      { label: 'Defined stereocentres', value: d.stereocenters, unit: 'count' },
    ],

    absorption: giAbsorption(d),
    bbb: bbb(d),
    solubility: solubility(d),
    bioavailability: bioavailability(d, lip),
    complexity: complexity(d),
    point: { tpsa: d.tpsa, logp: d.logp },
  };
}

/**
 * Outbound checks. The Indonesian plant index IBFI has no public API and its
 * deep links are unstable, so compound-to-species lookups go to KNApSAcK, a
 * long-running species-metabolite database, and to COCONUT.
 */
export function verificationLinks(smiles, name) {
  const q = encodeURIComponent(smiles);
  const links = [
    { name: 'SwissADME', url: `http://www.swissadme.ch/index.php?smiles=${q}`, what: 'full ADME profile and the official BOILED-Egg' },
    { name: 'ProTox 3.0', url: 'https://tox.charite.de/protox3/', what: 'LD50, toxicity class, organ endpoints' },
    { name: 'ADMETlab 3.0', url: 'https://admetlab3.scbdd.com/server/evaluation', what: 'machine-learned ADMET endpoints' },
    { name: 'COCONUT', url: `https://coconut.naturalproducts.net/search?q=${q}`, what: 'natural product occurrence records' },
  ];
  if (name) {
    links.push({
      name: 'KNApSAcK',
      url: `http://www.knapsackfamily.com/knapsack_core/result.php?sname=metabolite&word=${encodeURIComponent(name)}`,
      what: 'which species this compound has been isolated from',
    });
  }
  return links;
}
