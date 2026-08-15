/**
 * The health score — `HEALTH_SCORE.md` §2, §3, §4.
 *
 * **A pure function of the issue list, not of the snapshot.** `DATA_MODEL.md` §7
 * requires it: scoring has to be re-runnable without re-collecting, for heuristic
 * toggling, for suppression, and for the counterfactual behind every
 * `estimatedScoreGain`. Anything that needed the snapshot here would make the
 * recommendation engine impossible without a rescan.
 *
 * The model in one line, from §2:
 *
 * ```
 * categoryScore = 100 × (1 − min(1, density ÷ D))
 *      density  = weightedViolations ÷ eligibleNodes
 *      overall  = Σ(score × weight) ÷ Σ(weight)   over categories with eligibleNodes > 0
 * ```
 *
 * SPEC.md asked for *"start at 100, subtract points"*, and that story is preserved
 * exactly. What changed is that the subtraction is proportional to violation
 * **density** rather than count — otherwise a 40-issue file scores the same at 200
 * layers as at 200,000, every large file floors at zero, and the number stops
 * measuring quality and starts measuring headcount.
 */

import {
  ALL_CATEGORIES,
  getRule,
  type AuditCoverage,
  type CategoryOutcome,
  type EligibleNodeCounts,
  type HealthScore,
  type Issue,
  type ProjectSettings,
  type RuleCategory,
  type Severity,
} from '../../types/index';
import {
  CATEGORY_WEIGHT,
  gradeFor,
  occurrenceFactor,
  roundScore,
  SEVERITY_MULTIPLIER,
  ZERO_POINT,
} from './constants';

export interface ScoreOptions {
  /**
   * Which categories an analyser actually ran for.
   *
   * **Required, and deliberately not defaulted.** Defaulting to "all" is exactly the
   * assumption that produced `98 · A+` on a file where one category of six was
   * audited: the scorer saw five categories with eligible nodes and no violations and
   * concluded they were perfect. Making every call site state what ran means the
   * mistake cannot be made by omission.
   */
  readonly evaluated: ReadonlySet<RuleCategory>;
  /** Categories whose analyser was expected to run and threw. Never scored. */
  readonly failed?: ReadonlySet<RuleCategory>;
  /**
   * Severity overrides, read from `project.rules[ruleId].severity`.
   *
   * Optional so `score()` can be called with nothing but issues and denominators —
   * which is what the invariant tests and the counterfactual do.
   */
  readonly project?: ProjectSettings;
}

/**
 * The effective severity of an issue.
 *
 * The issue already carries one, and the override is applied here rather than trusted
 * from the issue, because §3.2 makes the *score* the thing overrides must reach. An
 * analyser that forgot to apply an override would otherwise silently score the file at
 * the registry default while the list showed the team's severity.
 */
export function effectiveSeverity(issue: Issue, project?: ProjectSettings): Severity {
  return project?.rules[issue.ruleId]?.severity ?? issue.severity;
}

/**
 * What one issue costs — §3: `ruleWeight × severityMultiplier × occurrenceFactor`.
 *
 * Advisory rules cost nothing. §3.4 lists them first among the exclusions from the
 * numerator: they are opinions, not defects, and `RULES.md` §1.1 is explicit that
 * `scores: false` is not a lesser rule but a different kind of one.
 */
export function issueCost(issue: Issue, project?: ProjectSettings): number {
  const rule = getRule(issue.ruleId);
  if (!rule.scoring.scores) return 0;

  const multiplier = SEVERITY_MULTIPLIER[effectiveSeverity(issue, project)];
  return rule.scoring.weight * multiplier * occurrenceFactor(issue.occurrenceCount);
}

/** §2 — one category, from its numerator and denominator. */
export function categoryScore(
  category: RuleCategory,
  weightedViolations: number,
  eligibleNodes: number,
): number {
  if (eligibleNodes <= 0) return 100;

  const density = weightedViolations / eligibleNodes;
  // `min(1, …)` is what makes the floor 0 rather than negative. A file can be far past
  // the zero point; it cannot be worse than nothing.
  return 100 * (1 - Math.min(1, density / ZERO_POINT[category]));
}

/**
 * Scores one issue list against one set of denominators.
 *
 * `includeSuppressed` produces the second of the pair §8.1 requires. Suppressed issues
 * leave the numerator and the denominator is untouched — the nodes still exist and
 * still count as eligible — so the suppressed score is always the higher of the two.
 * Both are always reported: suppression is a legitimate act, but a score that can be
 * silently inflated by dismissing everything is not a score.
 */
function computeCategories(
  issues: readonly Issue[],
  eligibleNodes: EligibleNodeCounts,
  options: ScoreOptions,
  includeSuppressed: boolean,
): readonly CategoryOutcome[] {
  const violations = new Map<RuleCategory, number>();

  for (const issue of issues) {
    if (!includeSuppressed && issue.suppressed) continue;
    violations.set(
      issue.category,
      (violations.get(issue.category) ?? 0) + issueCost(issue, options.project),
    );
  }

  const categories: CategoryOutcome[] = [];

  // Iterated over `ALL_CATEGORIES` rather than over the map, so the breakdown is in a
  // fixed order regardless of which rules happened to fire. A UI that lists categories
  // in issue-arrival order reorders itself between scans of the same file.
  for (const category of ALL_CATEGORIES) {
    const weight = CATEGORY_WEIGHT[category];

    // **Order matters.** Failure and absence are checked before eligibility, because a
    // category whose analyser never ran has no meaningful eligibility answer — the
    // denominator exists (the exclusion pipeline computes it for every category), and
    // reading it would be the same mistake in a new place.
    if (options.failed?.has(category) === true) {
      categories.push({ status: 'failed', category, weight });
      continue;
    }

    if (!options.evaluated.has(category)) {
      categories.push({ status: 'not-evaluated', category, weight, reason: 'no-analyser' });
      continue;
    }

    const eligible = eligibleNodes[category];

    // §4.1. An analyser ran and found nothing it could judge. Distinct from a score of
    // 100: a wireframe file with no text has not passed typography, it has no
    // typography. Dropped from both numerator and denominator.
    if (eligible <= 0) {
      categories.push({ status: 'not-applicable', category, weight });
      continue;
    }

    const weightedViolations = violations.get(category) ?? 0;

    categories.push({
      status: 'evaluated',
      category,
      weight,
      score: categoryScore(category, weightedViolations, eligible),
      eligibleNodes: eligible,
      weightedViolations,
    });
  }

  return categories;
}

/** Only `'evaluated'` carries a score, so only `'evaluated'` reaches the mean. */
function scored(
  categories: readonly CategoryOutcome[],
): readonly Extract<CategoryOutcome, { status: 'evaluated' }>[] {
  return categories.filter((one) => one.status === 'evaluated');
}

export function coverageOf(categories: readonly CategoryOutcome[]): AuditCoverage {
  const count = (status: CategoryOutcome['status']): number =>
    categories.filter((one) => one.status === status).length;

  const notEvaluated = count('not-evaluated');
  const failed = count('failed');

  return {
    configured: ALL_CATEGORIES.length,
    evaluated: count('evaluated'),
    notApplicable: count('not-applicable'),
    notEvaluated,
    failed,
    // `not-applicable` does not count against completeness: the analyser ran and
    // answered honestly. Only *absence* and *failure* leave the audit incomplete.
    complete: notEvaluated === 0 && failed === 0,
  };
}

/**
 * §2 — the weighted mean, over the categories that were actually scored.
 *
 * `null` when none were. Previously this returned 100 for an empty input, on the
 * reasoning that "nothing is wrong with it" — which is true of an empty *file* and
 * false of an *unaudited* one, and the two arrive here indistinguishable. A score
 * requires something to have been measured; where nothing was, there is no score.
 */
export function overallOf(categories: readonly CategoryOutcome[]): number | null {
  let weighted = 0;
  let weight = 0;

  for (const category of scored(categories)) {
    weighted += category.score * category.weight;
    weight += category.weight;
  }

  if (weight === 0) return null;

  return weighted / weight;
}

/**
 * The score, and the same score with suppressions ignored.
 *
 * **Rounded once, at the very end.** §2 is explicit, and the reason is arithmetic
 * rather than aesthetic: rounding each category and then averaging drifts by up to
 * half a point, which is enough to move a file across a grade boundary. `categories`
 * therefore carries unrounded scores; only `overall` and `overallUnsuppressed` are
 * integers.
 */
/**
 * The overall score **before** rounding.
 *
 * Exists for the recommendation counterfactual, and the reason is the same one §2
 * gives for rounding once at the end. A gain computed as `round(after) − round(before)`
 * double-rounds: §10's worked case moves 84.1 → 89.5, a gain of 5.4, but the rounded
 * pair is 84 → 90 and reports 6. One point of overstatement in a sentence promising a
 * user what a morning's work will buy them.
 */
export function exactOverall(
  issues: readonly Issue[],
  eligibleNodes: EligibleNodeCounts,
  options: ScoreOptions,
): number | null {
  return overallOf(computeCategories(issues, eligibleNodes, options, false));
}

export function score(
  issues: readonly Issue[],
  eligibleNodes: EligibleNodeCounts,
  options: ScoreOptions,
): HealthScore {
  const categories = computeCategories(issues, eligibleNodes, options, false);
  const unsuppressed = computeCategories(issues, eligibleNodes, options, true);
  const coverage = coverageOf(categories);

  const exact = overallOf(categories);
  const overall = exact === null ? null : roundScore(exact);
  const unsuppressedExact = overallOf(unsuppressed);

  return {
    overall,
    // **A grade only when the audit is whole.** The number is defensible on partial
    // coverage — it is an honest mean of what ran — but a letter is a verdict on the
    // system, and issuing one having audited a sixth of it invites a screenshot that
    // says something we did not measure.
    grade: overall === null || !coverage.complete ? null : gradeFor(overall),
    overallUnsuppressed: unsuppressedExact === null ? null : roundScore(unsuppressedExact),
    categories,
    coverage,
  };
}
