/**
 * Scan output — DATA_MODEL.md §6, §7.
 */

import type { ExclusionReasonCode } from './eligibility';
import type { Issue } from './issue';
import type { Severity } from './core';
import type { RuleCategory, RuleId } from './rules';
import type { ScanScope } from './scope';

/**
 * Bumped whenever {@link AuditReport} changes shape.
 *
 * **2 — category outcomes replaced bare category scores**, 12 Aug 2026. A version-1
 * report cannot be upgraded: it records a number per category with no way to say
 * whether anyone looked, so every unevaluated category in it reads as a verified 100.
 * Anything persisted at version 1 must be discarded and rescanned rather than migrated,
 * because the missing information cannot be recovered from what was written.
 *
 * Nothing persists a report today — only the window size reaches `clientStorage` — so
 * there is no stored data to discard. The version exists so that the first thing which
 * *does* persist one cannot silently inherit the defect.
 */
export const REPORT_SCHEMA_VERSION = 2;

export type Grade = 'A+' | 'A' | 'B' | 'C' | 'D' | 'F';

/** Why a category carries no score. Serialisable, and safe to show a user. */
export type NotEvaluatedReason =
  /** No analyser is registered for this category in this build. */
  | 'no-analyser'
  /** An analyser exists but was switched off. */
  | 'disabled';

/**
 * What happened to one category — the fix for the `98 · A+` defect, 12 Aug 2026.
 *
 * **A real Community file reported 98 and Grade A+ having audited exactly one of six
 * categories.** The scoring engine saw five categories with eligible nodes and zero
 * violations and concluded, correctly given what it was told, that they were perfect.
 * It had no way to know nobody had looked.
 *
 * A discriminated union rather than `score?: number` plus `hasRun?: boolean`, because
 * the defect was precisely a state that should not have been representable: a category
 * with a score and no analyser. Only `'evaluated'` carries a score, so no arrangement
 * of these fields can express that again.
 *
 * > **`not evaluated` ≠ `100`. `failed` ≠ `passed`.**
 */
export type CategoryOutcome =
  | {
      readonly status: 'evaluated';
      readonly category: RuleCategory;
      readonly weight: number;
      /** 0–100, unrounded. `0` and `100` are both legitimate results. */
      readonly score: number;
      /**
       * The denominator, and {@link weightedViolations} the numerator.
       *
       * Both exposed deliberately. Users *will* challenge the number, and a score you
       * cannot explain is a score nobody trusts.
       */
      readonly eligibleNodes: number;
      readonly weightedViolations: number;
    }
  | {
      /**
       * An analyser ran and found nothing it could judge — `HEALTH_SCORE.md` §4.1.
       *
       * Distinct from `'evaluated'` with a score of 100: a wireframe file with no text
       * has not *passed* typography, it has no typography. §4.1 drops it from both
       * numerator and denominator and renormalises the remaining weights.
       */
      readonly status: 'not-applicable';
      readonly category: RuleCategory;
      readonly weight: number;
    }
  | {
      /** Nobody looked. Never a score, never a pass. */
      readonly status: 'not-evaluated';
      readonly category: RuleCategory;
      readonly weight: number;
      readonly reason: NotEvaluatedReason;
    }
  | {
      /**
       * An analyser was expected to produce a result and could not.
       *
       * Carries no message: the exception text is a developer artefact and goes to the
       * plugin console through `AnalyserFailure`. A user needs to know the category is
       * missing, not what threw.
       */
      readonly status: 'failed';
      readonly category: RuleCategory;
      readonly weight: number;
    };

/**
 * How much of the intended audit actually ran.
 *
 * Derived from category outcomes, never from the number of findings — zero findings is
 * a perfectly good result for a fully evaluated category, and counting findings would
 * make a clean file look unaudited.
 */
export interface AuditCoverage {
  /** Every category the product defines. Six today. */
  readonly configured: number;
  readonly evaluated: number;
  readonly notApplicable: number;
  readonly notEvaluated: number;
  readonly failed: number;
  /**
   * `true` when nothing was skipped and nothing failed.
   *
   * The gate on presenting a letter grade. A user must not be able to screenshot an
   * `A+` that looks like a complete audit when one category ran.
   */
  readonly complete: boolean;
}

export interface HealthScore {
  /**
   * 0–100, integer — or `null` when no category could be evaluated at all.
   *
   * `null` rather than `0` or `100`: with nothing evaluated there is no health score,
   * and both numbers would be assertions about a file nobody examined.
   */
  readonly overall: number | null;
  /**
   * The letter grade, or `null` when coverage is incomplete.
   *
   * `HEALTH_SCORE.md` §9 defines the bands and says nothing about partial coverage,
   * because it was written assuming all six analysers exist. The conservative reading
   * is the one adopted here: **a grade is a claim about the whole system**, and issuing
   * one having audited a sixth of it is the kind of thing a user screenshots and a
   * competitor quotes back. The number survives; the letter waits.
   */
  readonly grade: Grade | null;
  /**
   * The same score with suppressions ignored.
   *
   * Shown alongside `overall` always, so a free user opening a file with team
   * suppressions sees the same pair a paid colleague sees — entitlement changes what
   * you can do, never the number. MONETISATION.md §2.1.
   */
  readonly overallUnsuppressed: number | null;
  readonly categories: readonly CategoryOutcome[];
  readonly coverage: AuditCoverage;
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
  /**
   * Exclusion reason → how many nodes carried it. Sparse: a reason nothing triggered
   * is absent rather than present at zero.
   *
   * **Converged on `ExclusionReasonCode` at M3.** This field previously used a second
   * vocabulary, `ExclusionReason` in `types/suppression.ts`, which named the same
   * concept with different spellings (`clipped` against `clipped-out`, `cover` against
   * `cover-frame`) and lacked the three override reasons the pipeline emits. Two names
   * for one idea in a persisted shape is a migration waiting to happen, so the
   * duplicate is deleted rather than mapped.
   */
  readonly excluded: Readonly<Partial<Record<ExclusionReasonCode, number>>>;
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

/**
 * How many issues carry each severity — after suppression, before display filters.
 *
 * Separate from the score because they answer different questions. The score asks how
 * healthy the file is; this asks how much there is to do. A file can score well and
 * still hold two hundred `low` findings, and someone planning an afternoon's work
 * wants the second number.
 */
export type SeverityTotals = Readonly<Record<Severity, number>>;

/**
 * Per-rule roll-up — one entry per rule that produced at least one issue.
 *
 * **`issues` and `occurrences` are different numbers**, and the gap between them is
 * the point of `DATA_MODEL.md` §2's fingerprint strategy: a value-scoped rule can
 * produce a single issue covering four hundred nodes. Reporting only the issue count
 * would make the most widespread problem in a file look like the smallest.
 */
export interface RuleCount {
  readonly ruleId: RuleId;
  readonly category: RuleCategory;
  /** Effective severity — the user's override where set, else the registry default. */
  readonly severity: Severity;
  readonly issues: number;
  readonly occurrences: number;
  readonly suppressed: number;
  /** Contribution to this category's numerator. Always `0` for an advisory rule. */
  readonly weightedViolations: number;
}
