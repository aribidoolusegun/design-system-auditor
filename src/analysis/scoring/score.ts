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
  type CategoryScore,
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
): readonly CategoryScore[] {
  const violations = new Map<RuleCategory, number>();

  for (const issue of issues) {
    if (!includeSuppressed && issue.suppressed) continue;
    violations.set(
      issue.category,
      (violations.get(issue.category) ?? 0) + issueCost(issue, options.project),
    );
  }

  const categories: CategoryScore[] = [];

  // Iterated over `ALL_CATEGORIES` rather than over the map, so the breakdown is in a
  // fixed order regardless of which rules happened to fire. A UI that lists categories
  // in issue-arrival order reorders itself between scans of the same file.
  for (const category of ALL_CATEGORIES) {
    const eligible = eligibleNodes[category];

    // §4.1 and invariant 7. A category with nothing to judge is **absent**, not
    // present at zero. A wireframe file with no text would otherwise score 0 on
    // typography and lose 20 points of overall for a category it cannot fail.
    if (eligible <= 0) continue;

    const weightedViolations = violations.get(category) ?? 0;

    categories.push({
      category,
      score: categoryScore(category, weightedViolations, eligible),
      weight: CATEGORY_WEIGHT[category],
      eligibleNodes: eligible,
      weightedViolations,
    });
  }

  return categories;
}

/** §2 — the weighted mean, over the categories that applied. */
export function overallOf(categories: readonly CategoryScore[]): number {
  let weighted = 0;
  let weight = 0;

  for (const category of categories) {
    weighted += category.score * category.weight;
    weight += category.weight;
  }

  // No applicable category at all — an empty file, or a scope with nothing in it.
  // 100 rather than 0: there is nothing wrong with it, which is a different statement
  // from "everything is wrong with it".
  if (weight === 0) return 100;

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
  options: ScoreOptions = {},
): number {
  return overallOf(computeCategories(issues, eligibleNodes, options, false));
}

export function score(
  issues: readonly Issue[],
  eligibleNodes: EligibleNodeCounts,
  options: ScoreOptions = {},
): HealthScore {
  const categories = computeCategories(issues, eligibleNodes, options, false);
  const unsuppressed = computeCategories(issues, eligibleNodes, options, true);

  const overall = roundScore(overallOf(categories));

  return {
    overall,
    grade: gradeFor(overall),
    overallUnsuppressed: roundScore(overallOf(unsuppressed)),
    categories,
  };
}
