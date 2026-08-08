/**
 * Suppressions and exclusions — DATA_MODEL.md §5, IGNORE_HEURISTICS.md.
 *
 * Two mechanisms split along the free/paid line. Session dismissal keys on the
 * ephemeral {@link IssueId}, lives in memory and dies with the run, so it needs
 * no type here at all. Persistent suppression outlives the run and travels with
 * the file, which is what everything below is for.
 */

import type { Fingerprint } from './core';
import type { RuleId } from './rules';

/**
 * Why a node never reached an analyser.
 *
 * Counted per reason in `ScanStats.excluded` so the UI can be honest about what
 * was skipped. A tool that silently ignores half a file and reports a clean
 * bill of health is worse than one that finds nothing.
 */
export type ExclusionReason =
  | 'page'
  | 'hidden'
  | 'locked'
  | 'instance-internal'
  | 'name-pattern'
  | 'icon'
  | 'illustration'
  | 'logo'
  | 'zero-area'
  | 'transparent'
  | 'clipped'
  | 'cover'
  | 'loose-canvas';

/** Bumped whenever {@link EncodedSuppression} changes shape. */
export const SUPPRESSION_SCHEMA_VERSION = 1;

/**
 * A persisted statement that a finding is intentional.
 *
 * Stored in **document** plugin data, not client storage: a suppression is a
 * claim about *this file* — "we know these two greys differ, it is deliberate" —
 * and must travel with the file across the team. Per-user storage would mean
 * every collaborator rediscovering the same 400 accepted exceptions.
 *
 * `fingerprint` and `members` are mutually exclusive. Node- and value-scoped
 * rules use `fingerprint`; cluster-scoped rules use `members`, holding the
 * pairwise keys from DATA_MODEL.md §2.1 — never a cluster key, because cluster
 * membership is a function of a user-adjustable threshold and a cluster-keyed
 * suppression silently stops matching the moment that threshold moves.
 *
 * This is the **in-memory** shape. What reaches plugin data is
 * {@link EncodedSuppression}.
 */
export interface SuppressionRecord {
  readonly schemaVersion: number;
  readonly ruleId: RuleId;
  /** `null` for cluster-scoped rules. */
  readonly fingerprint: Fingerprint | null;
  /** Pairwise keys; cluster-scoped rules only, `null` otherwise. */
  readonly members: readonly string[] | null;
  /** ISO 8601. */
  readonly suppressedAt: string;
  readonly note?: string;
}

/**
 * The on-disk form — DATA_MODEL.md §5.3.
 *
 * Positional, because the named form spends roughly two thirds of every record
 * restating field names the reader already knows: 141 B against 45 B, 3.13×,
 * taking a 100 kB entry from ~709 records to ~2222. Persistent suppression is a
 * paid entitlement whose value scales with how many exceptions a team can bank,
 * so that headroom is worth a codec.
 *
 * **The schema version is element zero and must stay there.** A reader has to
 * dispatch on version *before* it knows the layout, which it cannot do if the
 * version's own position depends on the layout it has not yet identified.
 *
 * **Field order is append-only.** New fields go on the end. Reordering or
 * removing one reinterprets every record already written, and the result is
 * still a structurally valid record — so the corruption is silent. Adding a
 * field means a new {@link SUPPRESSION_SCHEMA_VERSION} and a reader that
 * handles both.
 *
 * `suppressedAt` is a Unix timestamp in seconds here and an ISO string in
 * memory. DATA_MODEL.md §1 requires ISO strings in the shared vocabulary
 * because they survive structured clone unambiguously; that governs the wire
 * and the in-memory shape, not the bytes at rest.
 */
export type EncodedSuppression = readonly [
  schemaVersion: number,
  ruleId: string,
  fingerprint: string | null,
  members: readonly string[] | null,
  suppressedAtUnixSeconds: number,
  note?: string,
];
