/**
 * What every rule is given, and how every rule builds an issue.
 *
 * **Shared so the parts that must not vary do not vary.** Fingerprints, `NodeRef`
 * denormalisation and occurrence capping are identical across all 31 rules and are
 * exactly where a per-rule reimplementation goes quietly wrong — a fingerprint built
 * one way in one rule breaks suppressions only for that rule, and only after a user has
 * dismissed something.
 *
 * Rules themselves stay independent: each is a pure function of this context, and none
 * imports another.
 */

import type {
  EligibilityReport,
  FileSnapshot,
  Fingerprint,
  Issue,
  IssueId,
  NodeRef,
  NodeSnapshot,
  ProjectSettings,
  RuleId,
  UserSettings,
} from '../../types/index';
import { getRule } from '../../types/index';

export interface AnalyserContext {
  readonly snapshot: FileSnapshot;
  readonly eligibility: EligibilityReport;
  readonly project: ProjectSettings;
  /** `maxOccurrenceDetails` lives here — it is a performance setting, not a detection one. */
  readonly performance: UserSettings['performance'];
  /**
   * Distinguishes issues within one run.
   *
   * A counter rather than a random value: `HEALTH_SCORE.md` §11.8 requires identical
   * inputs to produce identical output, and `Math.random()` in an `id` would break that
   * for every diffing and snapshot test downstream.
   */
  nextIssueOrdinal(): number;
}

export function createOrdinals(): () => number {
  let next = 0;
  return () => {
    next += 1;
    return next;
  };
}

/**
 * A `NodeRef` for the UI — `DATA_MODEL.md` §3.2.
 *
 * Name, type and page name are denormalised deliberately: the iframe cannot query
 * Figma, so without this it would need a round trip per row. `path` is omitted — it is
 * expensive for every node and is populated lazily when a row is expanded.
 */
export function nodeRef(snapshot: FileSnapshot, nodeIndex: number): NodeRef | null {
  const node: NodeSnapshot | undefined = snapshot.nodes[nodeIndex];
  if (node === undefined) return null;

  const page = snapshot.pages[node.pageIndex];

  return {
    id: node.id,
    name: node.name,
    type: node.type,
    pageId: page?.id ?? '',
    pageName: page?.name ?? '',
  };
}

/** `ruleId + nodeId` — `DATA_MODEL.md` §2. */
export const nodeFingerprint = (ruleId: RuleId, nodeId: string): Fingerprint =>
  `${ruleId}|${nodeId}`;

/**
 * `ruleId + canonicalValue` — `DATA_MODEL.md` §2.
 *
 * The value must already be canonical. Normalising here would put a second
 * canonicaliser beside `utils/colour`, which §2 forbids for exactly the reason this
 * function exists.
 */
export const valueFingerprint = (ruleId: RuleId, canonicalValue: string): Fingerprint =>
  `${ruleId}|${canonicalValue}`;

export interface IssueDraft {
  readonly ruleId: RuleId;
  readonly title: string;
  readonly detail: string;
  readonly fingerprint: Fingerprint;
  /** Node indices, in document order. */
  readonly nodeIndices: readonly number[];
  /**
   * Overrides `nodeIndices.length`.
   *
   * Needed by cluster rules, where the issue is about a set of *values* and the
   * occurrence count is the total across all of them.
   */
  readonly occurrenceCount?: number;
  readonly evidence?: Issue['evidence'];
}

/**
 * Assembles an issue, applying the one cap that must be applied consistently.
 *
 * `occurrences` is truncated to `maxOccurrenceDetails`; `occurrenceCount` never is.
 * `DATA_MODEL.md` §8 is explicit — the count feeds `occurrenceFactor` in the score, so
 * deriving it from the truncated array would silently understate every large finding,
 * and a file with ten thousand duplicates would score better than one with six hundred.
 */
export function buildIssue(context: AnalyserContext, draft: IssueDraft): Issue {
  const rule = getRule(draft.ruleId);
  const ordinal = context.nextIssueOrdinal();

  const refs: NodeRef[] = [];
  for (const index of draft.nodeIndices) {
    if (refs.length >= context.performance.maxOccurrenceDetails) break;
    const ref = nodeRef(context.snapshot, index);
    if (ref !== null) refs.push(ref);
  }

  const id: IssueId = `${draft.ruleId}-${String(ordinal)}`;

  return {
    id,
    fingerprint: draft.fingerprint,
    ruleId: draft.ruleId,
    category: rule.category,
    // The rule's declared default. Per-rule severity overrides are a settings feature
    // and arrive with the settings tier in M6; reading a half-built override here would
    // be worse than reading the default.
    severity: rule.defaultSeverity,
    confidence: rule.confidence,
    title: draft.title,
    detail: draft.detail,
    occurrences: refs,
    occurrenceCount: draft.occurrenceCount ?? draft.nodeIndices.length,
    ...(draft.evidence === undefined ? {} : { evidence: draft.evidence }),
    // Suppression state is applied by the persistence layer against the fingerprint —
    // M6. A rule cannot know it, and guessing `false` here is the honest default rather
    // than a claim.
    suppressed: false,
  };
}

/** Plural-aware, so no issue title ever reads "1 layers". */
export const plural = (count: number, one: string, many = `${one}s`): string =>
  `${String(count)} ${count === 1 ? one : many}`;
