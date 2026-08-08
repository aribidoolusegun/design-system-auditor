/**
 * Findings — DATA_MODEL.md §3.3.
 */

import type { Confidence, Fingerprint, IssueId, NodeRef, Severity } from './core';
import type { FixDescriptor } from './fixes';
import type { RuleCategory, RuleId } from './rules';

/**
 * Rule-specific structured data the UI needs for rich rendering — colour
 * swatches for a duplicate-colour finding, measured gaps for a spacing finding,
 * the contrast ratio for an accessibility one.
 *
 * **Variants are deliberately deferred** to M3–M5, one per analyser as each is
 * built — DATA_MODEL.md §10. Inventing thirty-one shapes before a single
 * analyser exists would guess wrong about most of them. `category` is present
 * now so the UI can switch on it exhaustively from the first variant onward.
 */
export interface IssueEvidence {
  readonly category: RuleCategory;
}

export interface Issue {
  /** Ephemeral. React keys and selection only — never persist this. */
  readonly id: IssueId;
  /** Stable across runs. What suppressions key on. */
  readonly fingerprint: Fingerprint;
  readonly ruleId: RuleId;
  readonly category: RuleCategory;
  /** The rule's default, or the project override if one is set. */
  readonly severity: Severity;
  readonly confidence: Confidence;

  /** Short, human, specific. */
  readonly title: string;
  /** Why this is a problem. */
  readonly detail: string;

  /**
   * **An array, never a single node.** Many of the most valuable findings are
   * inherently about a *set* — "these 47 layers use a hardcoded red that matches
   * your `colour/danger` variable" is one issue, not 47. One-issue-per-node
   * produces a list nobody can act on and a score that punishes large files
   * arbitrarily. Single-node rules simply have one occurrence.
   *
   * May be capped by `performance.maxOccurrenceDetails`. The cap never applies
   * to {@link occurrenceCount}.
   */
  readonly occurrences: readonly NodeRef[];

  /**
   * Always exact, never capped, even when `occurrences` has been truncated.
   *
   * It feeds `occurrenceFactor` in the score, so capping it would silently
   * understate every cluster finding — DATA_MODEL.md §8.
   */
  readonly occurrenceCount: number;

  readonly evidence?: IssueEvidence;
  readonly fix?: FixDescriptor;
  readonly suppressed: boolean;
}

/**
 * What crosses the bridge on scan completion — DATA_MODEL.md §8.
 *
 * The full report is not one message. Denormalising `name`, `type` and
 * `pageName` onto every `NodeRef` is what makes list rendering possible without
 * a round trip per row, but taken naively it is unbounded: eight thousand issues
 * averaging twelve occurrences is ~96,000 refs, on the order of 12 MB, and
 * structured-cloning that blocks *both* processes on exactly the files where the
 * user has already waited longest.
 *
 * So a header carries what a collapsed row renders and nothing more. Full
 * occurrences and evidence are fetched for a bounded window on demand.
 */
export interface IssueHeader {
  readonly id: IssueId;
  readonly fingerprint: Fingerprint;
  readonly ruleId: RuleId;
  readonly category: RuleCategory;
  readonly severity: Severity;
  readonly confidence: Confidence;
  readonly suppressed: boolean;
  readonly title: string;
  readonly occurrenceCount: number;
  /** One example, for the collapsed row. */
  readonly representative: NodeRef;
  readonly hasFix: boolean;
}
