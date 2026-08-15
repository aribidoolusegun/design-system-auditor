/**
 * Recommendations — `HEALTH_SCORE.md` §10, `DATA_MODEL.md` §6.
 *
 * **The counterfactual is the whole idea.** §10 works it through: typography sits at
 * 69.4, driven almost entirely by eighteen unstyled text nodes; removing that one rule
 * takes the category to 96.2 and the file from 84 to 90. So the recommendation reads
 * *"Apply text styles to 18 unstyled text nodes — estimated +5 points, Grade B → A"*.
 *
 * That is only computable because `score()` is a pure function of the issue list. Take
 * the list, drop one rule's issues, score it again, and the difference is the gain. No
 * rescan, no snapshot, no estimate — the actual arithmetic, run twice.
 *
 * Ranked by **gain**, not by severity. §10: *"the question users actually ask is what
 * should I fix first, and the answer is best value per unit of effort — not highest
 * severity."* A single `critical` affecting one node loses to forty `medium` findings
 * that share one fix, and it should.
 */

import {
  getRule,
  type EligibleNodeCounts,
  type Issue,
  type ProjectSettings,
  type Recommendation,
  type RuleCategory,
  type RuleId,
} from '../../types/index';
import { gradeFor } from './constants';
import { exactOverall, type ScoreOptions } from './score';

/**
 * How many recommendations to produce.
 *
 * `UI_SPEC.md` shows a short prioritised list, and the tail is not useful: past the
 * top few, "fix this for +0.2 points" is noise that makes the first three look less
 * important than they are.
 */
export const MAX_RECOMMENDATIONS = 5;

/** Below this, saying nothing is more useful than saying something. */
const MIN_GAIN = 0.5;

export interface RecommendationOptions extends ScoreOptions {
  readonly limit?: number;
}

/**
 * What the file would score if this rule's findings were all fixed.
 *
 * **Unrounded**, and that matters. A gain taken as the difference of two rounded
 * overalls double-rounds and can overstate by a whole point — §10's worked case is
 * 84.1 → 89.5, a gain of 5.4, which the rounded pair reports as 6.
 *
 * Suppressed issues are left in place: they are already outside the numerator, so
 * "fixing" them changes nothing, and including them would inflate the estimate with
 * work the team has explicitly declined.
 */
function scoreWithout(
  ruleId: RuleId,
  issues: readonly Issue[],
  eligibleNodes: EligibleNodeCounts,
  options: ScoreOptions,
): number | null {
  return exactOverall(
    issues.filter((issue) => issue.ruleId !== ruleId),
    eligibleNodes,
    options,
  );
}

export function recommend(
  issues: readonly Issue[],
  eligibleNodes: EligibleNodeCounts,
  options: RecommendationOptions,
): readonly Recommendation[] {
  const baseline = exactOverall(issues, eligibleNodes, options);

  // Nothing was scored, so there is no baseline to improve on. Recommending a gain
  // against a score that does not exist would be inventing the very number the
  // category-outcome model was built to stop us inventing.
  if (baseline === null) return [];

  const byRule = new Map<RuleId, Issue[]>();

  // **Both of these are cost guards, not correctness ones.** A suppressed issue is
  // already outside the numerator and an advisory rule already costs nothing, so
  // either would produce a zero gain and be dropped by `MIN_GAIN` below. Skipping
  // them here avoids a full rescore of the whole issue list per rule — `scoreWithout`
  // is O(issues), and a file with a dozen advisory findings would otherwise pay for a
  // dozen rescores to learn that nothing changes.
  for (const issue of issues) {
    if (issue.suppressed) continue;
    if (!getRule(issue.ruleId).scoring.scores) continue;

    const existing = byRule.get(issue.ruleId);
    if (existing === undefined) byRule.set(issue.ruleId, [issue]);
    else existing.push(issue);
  }

  const recommendations: Recommendation[] = [];

  for (const [ruleId, ruleIssues] of byRule) {
    const after = scoreWithout(ruleId, issues, eligibleNodes, options);
    if (after === null) continue;

    // **Measured against the categories that actually ran**, not against five
    // unevaluated ones sitting at a notional 100. Removing them from the mean changes
    // this arithmetic, which is why the estimate is recomputed rather than preserved.
    const gain = after - baseline;
    if (gain < MIN_GAIN) continue;

    const rule = getRule(ruleId);
    const affected = ruleIssues.reduce((sum, issue) => sum + issue.occurrenceCount, 0);

    recommendations.push({
      id: `rec-${ruleId}`,
      title: rule.name,
      rationale: rule.rationale,
      ruleIds: [ruleId],
      // Whole points, because the number appears in a sentence a human reads. "+5
      // points" is a claim; "+5.37 points" is a claim to a precision the provisional
      // constants in §6 do not support.
      estimatedScoreGain: Math.round(gain),
      affectedNodeCount: affected,
    });
  }

  return recommendations
    .sort(
      (a, b) =>
        b.estimatedScoreGain - a.estimatedScoreGain ||
        b.affectedNodeCount - a.affectedNodeCount ||
        (a.id < b.id ? -1 : 1),
    )
    .slice(0, options.limit ?? MAX_RECOMMENDATIONS);
}

/**
 * The grade a fix would move the file to, or `null` if it would not move it.
 *
 * Exported because the sentence §10 writes — *"Grade B → A"* — is the part users
 * actually respond to, and the UI should not be re-deriving band boundaries to build
 * it.
 */
export function gradeAfter(
  current: number,
  gain: number,
): { readonly from: string; readonly to: string } | null {
  const before = gradeFor(current);
  const after = gradeFor(Math.min(100, current + gain));
  return before === after ? null : { from: before, to: after };
}

export function recommendationsFor(
  issues: readonly Issue[],
  eligibleNodes: EligibleNodeCounts,
  project: ProjectSettings,
  evaluated: ReadonlySet<RuleCategory>,
): readonly Recommendation[] {
  return recommend(issues, eligibleNodes, { project, evaluated });
}
