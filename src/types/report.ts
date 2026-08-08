/**
 * Scan output — DATA_MODEL.md §6, §7.
 */

import type { Issue } from './issue';
import type { RuleCategory, RuleId } from './rules';
import type { ScanScope } from './scope';
import type { ExclusionReason } from './suppression';

/** Bumped whenever {@link AuditReport} changes shape. */
export const REPORT_SCHEMA_VERSION = 1;

export type Grade = 'A+' | 'A' | 'B' | 'C' | 'D' | 'F';

export interface CategoryScore {
  readonly category: RuleCategory;
  /** 0–100. */
  readonly score: number;
  /** Contribution to {@link HealthScore.overall}. */
  readonly weight: number;
  /**
   * The denominator, and {@link weightedViolations} the numerator.
   *
   * Both are exposed deliberately. Users *will* challenge the number, and a
   * score you cannot explain is a score nobody trusts — the UI has to be able to
   * show the working.
   */
  readonly eligibleNodes: number;
  readonly weightedViolations: number;
}

export interface HealthScore {
  /** 0–100, integer. */
  readonly overall: number;
  readonly grade: Grade;
  /**
   * The same score with suppressions ignored.
   *
   * Shown alongside `overall` always, so a free user opening a file with team
   * suppressions sees the same pair a paid colleague sees — entitlement changes
   * what you can do, never the number. MONETISATION.md §2.1.
   */
  readonly overallUnsuppressed: number;
  readonly categories: readonly CategoryScore[];
}

export interface ScanStats {
  readonly nodesVisited: number;
  readonly pagesScanned: number;
  /**
   * Honesty about limits. Stopping at a safety ceiling on a pathological file
   * must be reported rather than quietly under-reported: under-reporting that
   * looks like a clean bill of health is the worst failure available to an audit
   * tool.
   */
  readonly truncated: boolean;
  /** Session dismissals — DATA_MODEL.md §5.1. */
  readonly dismissedCount: number;
  readonly excluded: Readonly<Record<ExclusionReason, number>>;
  /**
   * First-class data, not a derived convenience.
   *
   * Scoring must be re-runnable **without the snapshot** — for heuristic
   * toggling, for suppression and dismissal, for the suppressed/unsuppressed
   * pair, and for the counterfactual behind every `estimatedScoreGain`. Carrying
   * the denominators here is what makes
   * `score(issues, eligibleNodes, projectSettings)` possible as a pure function.
   */
  readonly eligibleNodes: Readonly<Record<RuleCategory, number>>;
}

export interface Recommendation {
  readonly id: string;
  readonly title: string;
  readonly rationale: string;
  readonly ruleIds: readonly RuleId[];
  /**
   * Present because the question users actually ask is "what should I fix
   * first", and the answer is best value per unit of effort — not highest
   * severity.
   */
  readonly estimatedScoreGain: number;
  readonly affectedNodeCount: number;
}

export interface AuditReport {
  readonly schemaVersion: number;
  readonly runId: string;
  /** ISO 8601. */
  readonly startedAt: string;
  readonly durationMs: number;
  readonly scope: ScanScope;
  /**
   * Hash of the score-affecting settings.
   *
   * Two reports are only comparable if this matches. A scan at ΔE 2.0 against
   * one at ΔE 8.0 is not a trend, it is noise, and the UI must be able to detect
   * that and say so rather than drawing a line between them.
   */
  readonly settingsHash: string;

  readonly stats: ScanStats;
  readonly score: HealthScore;
  readonly issues: readonly Issue[];
  readonly recommendations: readonly Recommendation[];
}
