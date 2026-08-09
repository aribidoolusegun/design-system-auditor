/**
 * Every calibrated number in the score — `HEALTH_SCORE.md` §3.2, §5, §6, §9.
 *
 * Separated from the arithmetic on purpose. §6 says the constants are provisional and
 * that M6 retunes them against a corpus of fifteen real files: *"If the corpus shows
 * clustering, the constants move — the formula does not."* Keeping them in their own
 * module makes that a data edit rather than a surgery on the scorer, and makes the
 * diff of a recalibration readable.
 *
 * Nothing here is inferred. Every value is transcribed from the specification, and the
 * tests assert the tables rather than the behaviour that happens to follow from them.
 */

import type { Grade, RuleCategory, Severity } from '../../types/index';

/**
 * §3.2 — severity multiplier.
 *
 * `medium` is the neutral point at 1.00, so the default calibration reads directly off
 * rule weight. The multiplier exists so a team's severity override moves the score
 * without anyone shipping a new build: weight is the product's opinion, severity is
 * the team's, and collapsing them into one number would lose that.
 */
export const SEVERITY_MULTIPLIER: Readonly<Record<Severity, number>> = {
  critical: 1.5,
  high: 1.25,
  medium: 1.0,
  low: 0.6,
};

/**
 * §5 — category weights. Sum to 100.
 *
 * Colour, typography and variables carry the most because they are what a design
 * system fundamentally *is*. Layout carries the least because its rules are the most
 * inferential — two of its four are heuristic, and the category we are least certain
 * about should have the smallest vote.
 */
export const CATEGORY_WEIGHT: Readonly<Record<RuleCategory, number>> = {
  colour: 20,
  typography: 20,
  variable: 20,
  component: 15,
  spacing: 15,
  layout: 10,
};

/**
 * §6 — zero-point constants. `D` is the density at which a category scores 0.
 *
 * Calibrated from one target: a file where 10% of eligible nodes carry a
 * medium-severity, weight-2 violation should score ≈ 75 in that category. That gives
 * density = 0.10 × 2 × 1.00 = 0.20, and a score of 75 needs `density ÷ D = 0.25`,
 * so `D = 0.80`. The others adjust for how many rules a category holds and how heavily
 * they are weighted — typography sits higher because six scoring rules, two of them
 * weight-3 and node-scoped, accumulate density fast.
 *
 * **Provisional.** §6 commits M6 to validating them against a real corpus.
 */
export const ZERO_POINT: Readonly<Record<RuleCategory, number>> = {
  colour: 0.8,
  typography: 1.2,
  layout: 0.6,
  spacing: 0.8,
  component: 0.8,
  variable: 1.0,
};

/**
 * §9 — grade bands, applied to the **rounded** integer.
 *
 * Ordered high to low and read by the first match, so the bands cannot overlap or
 * leave a gap by accident — which a chain of `if (x >= a && x < b)` comparisons can,
 * and does, when someone later edits one boundary.
 *
 * A+ is deliberately narrow: a top grade most files reach tells nobody anything.
 */
export const GRADE_BANDS: readonly { readonly min: number; readonly grade: Grade }[] = [
  { min: 95, grade: 'A+' },
  { min: 85, grade: 'A' },
  { min: 75, grade: 'B' },
  { min: 65, grade: 'C' },
  { min: 50, grade: 'D' },
  { min: 0, grade: 'F' },
];

export function gradeFor(overall: number): Grade {
  for (const band of GRADE_BANDS) {
    if (overall >= band.min) return band.grade;
  }
  // Unreachable while the last band starts at 0, and cheaper than an assertion:
  // a negative score is a bug upstream, and 'F' is the honest answer to it.
  return 'F';
}

/**
 * §3.3 — occurrence factor. `1 + log₂(n)`.
 *
 * Every doubling of occurrences costs the same as the first occurrence. Node-scoped
 * rules never reach this: they produce one issue per node, each with a single
 * occurrence, and `f(1) = 1` leaves their cost linear in the number of nodes, which is
 * correct — forty unstyled text nodes really are forty separate omissions.
 *
 * Value- and cluster-scoped rules do reach it, and must. Forty-seven layers sharing
 * one hardcoded red is one bad decision replicated, fixable in one action — worse than
 * the same mistake on two layers, but not twenty-three times worse.
 *
 * Guarded at `n < 1`: `log₂(0)` is `-Infinity`, which would turn one malformed issue
 * into a negative numerator and a score above 100.
 */
export function occurrenceFactor(occurrences: number): number {
  if (!Number.isFinite(occurrences) || occurrences < 1) return 1;
  return 1 + Math.log2(occurrences);
}

/**
 * Round half-up, once, at the very end — §2.
 *
 * `Math.round` is already half-up for positives, so this exists to be *named*: §2 is
 * explicit that intermediate values are never rounded, because rounding per category
 * and then averaging drifts by up to half a point, which is enough to flip a grade.
 */
export function roundScore(value: number): number {
  return Math.round(value);
}
