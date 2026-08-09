/**
 * Roll-ups over an issue list — severity totals and per-rule counts.
 *
 * Not part of the score, and kept out of `score.ts` for that reason. The score answers
 * *how healthy is this file*; these answer *how much is there to do*, and the two
 * diverge more often than they agree — a file can score in the eighties and still hold
 * two hundred low-severity findings.
 *
 * Both are computed over the same list the score was computed from, so the headline
 * number and the breakdown can never describe different populations.
 */

import {
  getRule,
  type Issue,
  type RuleCount,
  type RuleId,
  type SeverityTotals,
  type ProjectSettings,
  type Severity,
} from '../../types/index';
import { effectiveSeverity, issueCost } from './score';

const NO_SEVERITIES: SeverityTotals = { critical: 0, high: 0, medium: 0, low: 0 };

/**
 * §8.1 — suppressed issues are excluded.
 *
 * The same choice the numerator makes, and for the same reason: these totals sit
 * beside the score, and a pair of numbers that disagree about whether a suppressed
 * issue counts is worse than either number alone.
 */
export function severityTotals(
  issues: readonly Issue[],
  project?: ProjectSettings,
): SeverityTotals {
  const totals: Record<Severity, number> = { ...NO_SEVERITIES };

  for (const issue of issues) {
    if (issue.suppressed) continue;
    totals[effectiveSeverity(issue, project)] += 1;
  }

  return totals;
}

/**
 * One entry per rule that fired, ordered by what it cost.
 *
 * **Suppressed issues are counted but not costed.** They appear in `suppressed` and in
 * `issues`, and contribute nothing to `weightedViolations` — so the row shows a team
 * both that the finding exists and that it is not being charged for it. Dropping them
 * entirely would make a heavily-suppressed rule look like a rule that never fires,
 * which is precisely the state someone reviewing suppressions needs to see.
 */
export function ruleCounts(
  issues: readonly Issue[],
  project?: ProjectSettings,
): readonly RuleCount[] {
  const byRule = new Map<RuleId, RuleCount>();

  for (const issue of issues) {
    const existing = byRule.get(issue.ruleId);
    const cost = issue.suppressed ? 0 : issueCost(issue, project);

    byRule.set(issue.ruleId, {
      ruleId: issue.ruleId,
      category: issue.category,
      // The effective severity of the *rule*, which is a property of the settings and
      // so identical across the rule's issues. Taken from the first one seen.
      severity: existing?.severity ?? effectiveSeverity(issue, project),
      issues: (existing?.issues ?? 0) + 1,
      occurrences: (existing?.occurrences ?? 0) + issue.occurrenceCount,
      suppressed: (existing?.suppressed ?? 0) + (issue.suppressed ? 1 : 0),
      weightedViolations: (existing?.weightedViolations ?? 0) + cost,
    });
  }

  // Descending by cost, then by rule ID. The tiebreak matters: advisory rules all cost
  // zero, and without it their order would follow `Map` insertion — which is issue
  // arrival order, which changes between two scans of the same unchanged file.
  return [...byRule.values()].sort(
    (a, b) => b.weightedViolations - a.weightedViolations || (a.ruleId < b.ruleId ? -1 : 1),
  );
}

/**
 * Whether a rule's findings should be in the list at all — `HEALTH_SCORE.md` §8.2.
 *
 * *"The score always reflects exactly what is in the issue list."* Heuristic rules are
 * hidden by default, and while hidden they contribute nothing to the score because
 * they are not in the list the score is computed from. Filtering here rather than
 * inside the scorer is what keeps that guarantee structural instead of a convention
 * two functions have to remember.
 *
 * Scoring findings a user cannot see means points disappearing for invisible reasons,
 * which is the fastest available way to make the number feel arbitrary.
 */
export function visibleIssues(
  issues: readonly Issue[],
  project: ProjectSettings,
): readonly Issue[] {
  if (project.showHeuristicFindings) return issues;
  return issues.filter((issue) => getRule(issue.ruleId).confidence !== 'heuristic');
}
