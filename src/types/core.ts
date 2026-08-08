/**
 * Identity, severity and confidence — DATA_MODEL.md §2, §3.1.
 *
 * Everything here crosses the sandbox/iframe boundary via structured clone, so
 * it is plain data only: no classes, no functions, no `Date`. DATA_MODEL.md §1.
 */

/** Ephemeral, per-run. React keys and UI selection. DATA_MODEL.md §2. */
export type IssueId = string;

/**
 * Stable across runs, sessions and collaborators. Suppressions key on this.
 *
 * Computed from what a finding is *about*, never from every node it touches —
 * hashing the node set means adding one layer silently breaks every suppression
 * on it. DATA_MODEL.md §2.
 */
export type Fingerprint = string;

/** How much it matters. Independent of {@link Confidence}. */
export type Severity = 'critical' | 'high' | 'medium' | 'low';

/**
 * How sure we are. Independent of {@link Severity}; conflating the two is the
 * common mistake in this category of tool.
 *
 * The UI hides `heuristic` findings behind a toggle by default, which is what
 * lets an occasionally-wrong rule ship at all. DATA_MODEL.md §3.1.
 */
export type Confidence = 'certain' | 'probable' | 'heuristic';

/**
 * A node, denormalised for display.
 *
 * `name`, `type` and `pageName` are copied deliberately: the UI lives in the
 * iframe and cannot query Figma, so without them a ten-thousand-row list would
 * need a round trip per row. The cost is staleness until rescan.
 * DATA_MODEL.md §3.2.
 */
export interface NodeRef {
  readonly id: string;
  readonly name: string;
  readonly type: string;
  readonly pageId: string;
  readonly pageName: string;
  /** Ancestor names, root-first. Populated lazily — expensive for every node. */
  readonly path?: readonly string[];
}
