/**
 * A **stub** scorer — M1_PLAN.md W7 task 7.5.
 *
 * It lives in `test/`, not in `src/analysis/`, and that placement is the point:
 * scoring is M3 work and out of scope for M1 (`M1_PLAN.md` §7). What task 7.5
 * asks for is proof that the test harness can express a `HEALTH_SCORE.md` §11
 * invariant *before* M3 depends on it. Putting a scorer in `src/` would suggest
 * scoring is built, and would then be the thing M3 has to argue its way past.
 *
 * So this implements the shape of the formula and nothing clever: density
 * normalisation from `HEALTH_SCORE.md`, per-category, weighted. The real one adds
 * the tolerance curve, occurrence damping and calibrated `D`.
 */

import type { CategoryScore, Grade, HealthScore, Issue, RuleCategory } from '../src/types/index';
import { getRule } from '../src/types/index';

/** Density at which a category scores zero. Calibrated at M6; a placeholder here. */
const D = 0.25;

/** Grade bands — HEALTH_SCORE.md. */
export function gradeFor(overall: number): Grade {
  if (overall >= 97) return 'A+';
  if (overall >= 90) return 'A';
  if (overall >= 80) return 'B';
  if (overall >= 70) return 'C';
  if (overall >= 60) return 'D';
  return 'F';
}

export type EligibleNodes = Readonly<Record<RuleCategory, number>>;

/**
 * `score(issues, eligibleNodes, …)` — a pure function of the report, not of the
 * snapshot.
 *
 * That signature is required by `DATA_MODEL.md` §7: scoring must be re-runnable
 * without re-collecting, for heuristic toggling, for suppression, and for the
 * counterfactual behind every `estimatedScoreGain`.
 */
export function stubScore(
  issues: readonly Issue[],
  eligibleNodes: EligibleNodes,
  options: { readonly includeSuppressed?: boolean } = {},
): HealthScore {
  const includeSuppressed = options.includeSuppressed ?? false;
  const counted = issues.filter((issue) => includeSuppressed || !issue.suppressed);

  const categories: CategoryScore[] = [];

  for (const [category, eligible] of Object.entries(eligibleNodes) as [RuleCategory, number][]) {
    // Invariant 7: a category with nothing to judge is absent, not present with
    // zero. Reporting 0/100 for a file with no text would be a lie about the
    // file rather than a fact about it.
    if (eligible === 0) continue;

    let weightedViolations = 0;
    for (const issue of counted) {
      if (issue.category !== category) continue;
      const rule = getRule(issue.ruleId);
      // Invariant 9: advisory rules never move a score. If the number moves
      // because the tool disagrees with a team's conventions, it becomes an
      // argument rather than a measurement.
      if (!rule.scoring.scores) continue;
      weightedViolations += rule.scoring.weight * issue.occurrenceCount;
    }

    const density = weightedViolations / eligible;
    const score = Math.round(100 * (1 - Math.min(1, density / D)));

    categories.push({ category, score, weight: 1, eligibleNodes: eligible, weightedViolations });
  }

  const overall =
    categories.length === 0
      ? 100
      : Math.round(categories.reduce((sum, c) => sum + c.score, 0) / categories.length);

  const unsuppressed =
    includeSuppressed || counted.length === issues.length
      ? overall
      : stubScore(issues, eligibleNodes, { includeSuppressed: true }).overall;

  return {
    overall,
    grade: gradeFor(overall),
    overallUnsuppressed: unsuppressed,
    categories,
  };
}
