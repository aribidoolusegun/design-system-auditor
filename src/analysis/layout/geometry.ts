/**
 * Structural helpers for the Layout category — M7, `RULES.md` §4.
 *
 * All four `DSA-LAY-*` rules ask questions about a node's *children*, and the snapshot
 * is a flat array with a parent index. This module inverts that once, in O(n), and
 * every rule reads the result — the alternative, scanning the array per parent, is the
 * O(n²) this file exists to prevent.
 *
 * Pure. Nothing here touches Figma, and nothing decides whether something is a defect;
 * it answers geometric questions the rules then interpret.
 */

import {
  NO_PARENT,
  type BoundingBox,
  type FileSnapshot,
  type NodeSnapshot,
} from '../../types/index';
import type { EligibilityReport } from '../../types/index';

/** `children[i]` holds the indices of node `i`'s children, in document order. */
export type ChildIndex = readonly (readonly number[])[];

/**
 * Inverts `parentIndex` in one pass.
 *
 * **Document order comes free.** The walk is pre-order with children pushed in
 * reverse, which guarantees `parentIndex[i] < i` — so appending as we go yields each
 * child list already ordered, and no sort is needed to make the output deterministic.
 *
 * O(n) time, O(n) memory.
 */
export function childIndex(snapshot: FileSnapshot): ChildIndex {
  const children: number[][] = Array.from({ length: snapshot.nodes.length }, () => []);

  for (let i = 0; i < snapshot.parentIndex.length; i += 1) {
    const parent = snapshot.parentIndex[i];
    if (parent === undefined || parent === NO_PARENT) continue;
    children[parent]?.push(i);
  }

  return children;
}

/**
 * The children a Layout rule is allowed to reason about — **D2, 16 August 2026**.
 *
 * > *"Children excluded from analysis by existing specified scope/ignore behaviour
 * > must not contribute to the ≥ 3 child threshold, establish alignment, or establish
 * > spacing/geometry evidence."*
 *
 * So a frame holding two real cards and one ignored icon is a two-child frame here,
 * and `DSA-LAY-001` never sees it. The decision closes a specific hole: an ignored
 * child must not be able to push an otherwise ineligible frame over the threshold.
 *
 * Nodes with no readable bounds are dropped for the same reason — unknown geometry
 * cannot establish alignment, and treating it as though it could is how a heuristic
 * rule starts inventing evidence.
 */
export function auditableChildren(
  snapshot: FileSnapshot,
  eligibility: EligibilityReport,
  indices: readonly number[],
): readonly { readonly index: number; readonly node: NodeSnapshot; readonly box: BoundingBox }[] {
  const result: { index: number; node: NodeSnapshot; box: BoundingBox }[] = [];

  for (const index of indices) {
    if (eligibility.nodes[index]?.mask.layout !== true) continue;
    const node = snapshot.nodes[index];
    const box = node?.absoluteBoundingBox;
    if (node === undefined || box === undefined || box === null) continue;
    result.push({ index, node, box });
  }

  return result;
}

export interface Extent {
  readonly min: number;
  readonly max: number;
}

/** The union of a set of boxes on one axis. `null` when there is nothing to union. */
export function extentOf(boxes: readonly BoundingBox[], axis: 'x' | 'y'): Extent | null {
  if (boxes.length === 0) return null;

  let min = Infinity;
  let max = -Infinity;

  for (const box of boxes) {
    const start = axis === 'x' ? box.x : box.y;
    const size = axis === 'x' ? box.width : box.height;
    min = Math.min(min, start);
    max = Math.max(max, start + size);
  }

  return Number.isFinite(min) && Number.isFinite(max) ? { min, max } : null;
}

/**
 * Whether a set of boxes share an alignment on one axis — **D1, 16 August 2026**.
 *
 * > *"'Common edge alignment' should be interpreted as common geometric alignment,
 * > including centre alignment on the relevant axis."*
 *
 * Three candidates per axis — leading edge, centre, trailing edge — and any one of
 * them holding within tolerance is alignment. Centre had to be admitted explicitly: a
 * centred stack is as deliberately composed as a left-aligned one, and `RULES.md`'s
 * literal "edge" would have missed exactly the compositions most likely to want Auto
 * Layout.
 *
 * **Not proximity matching.** The tolerance is the specification's own
 * `autoLayoutAlignTolerance`, and every box must satisfy the *same* relationship —
 * spread is measured across the whole set, not pairwise between neighbours.
 */
export function sharesAlignment(
  boxes: readonly BoundingBox[],
  axis: 'x' | 'y',
  tolerance: number,
): boolean {
  if (boxes.length < 2) return false;

  const start = (box: BoundingBox) => (axis === 'x' ? box.x : box.y);
  const size = (box: BoundingBox) => (axis === 'x' ? box.width : box.height);

  const leading = boxes.map(start);
  const centre = boxes.map((box) => start(box) + size(box) / 2);
  const trailing = boxes.map((box) => start(box) + size(box));

  return [leading, centre, trailing].some(
    (values) => Math.max(...values) - Math.min(...values) <= tolerance,
  );
}

/**
 * Whether boxes are separated by consistent gaps along one axis.
 *
 * Sorted by position first, because document order is not visual order and a rule that
 * assumed it would report nonsense on any file where someone reordered the layer list.
 *
 * **Overlapping children are not separated.** Auto Layout does permit negative
 * spacing, but `RULES.md` asks whether children are "separated by consistent gaps",
 * and three vector paths stacked at one origin are consistently *overlapping* rather
 * than distributed. Admitting them made the rule report an icon as a mis-built stack —
 * caught by the artwork fixture below, and precisely the credibility damage `RULES.md`
 * warns about. Flush children (a zero gap) still count; genuine overlap does not.
 *
 * Returns `null` when there is no separation to measure, which is a different answer
 * from "inconsistent" and is why this is not a boolean.
 */
export function consistentGaps(
  boxes: readonly BoundingBox[],
  axis: 'x' | 'y',
  tolerance: number,
): number | null {
  if (boxes.length < 2) return null;

  const start = (box: BoundingBox) => (axis === 'x' ? box.x : box.y);
  const size = (box: BoundingBox) => (axis === 'x' ? box.width : box.height);

  const sorted = [...boxes].sort((a, b) => start(a) - start(b));
  const gaps: number[] = [];

  for (let i = 1; i < sorted.length; i += 1) {
    const previous = sorted[i - 1];
    const current = sorted[i];
    if (previous === undefined || current === undefined) return null;
    gaps.push(start(current) - (start(previous) + size(previous)));
  }

  if (gaps.length === 0) return null;
  if (Math.max(...gaps) - Math.min(...gaps) > tolerance) return null;
  // Negative beyond the tolerance is overlap, not separation. The tolerance is kept in
  // play so a flush stack whose edges round by a fraction is still flush.
  if (Math.min(...gaps) < -tolerance) return null;

  return gaps[0] ?? null;
}

export interface StackEvidence {
  /** The axis children are distributed along — the direction Auto Layout would run. */
  readonly axis: 'HORIZONTAL' | 'VERTICAL';
  readonly gap: number;
}

/**
 * `RULES.md` LAY-001's two-condition test, as one function.
 *
 * > *"children (a) share a common edge alignment on one axis and (b) are separated by
 * > consistent gaps on the other axis. **Both conditions required.**"*
 *
 * Returns `null` unless one of the two orientations satisfies both. That strictness is
 * the rule's whole design — `RULES.md` says a loose version "would flag half of every
 * file and destroy the tool's credibility in the first thirty seconds" — so three
 * children that happen to be aligned but unevenly spaced produce nothing.
 *
 * Vertical is tested first only for determinism when a set somehow satisfies both.
 */
export function stackEvidence(
  boxes: readonly BoundingBox[],
  tolerance: number,
): StackEvidence | null {
  // A vertical stack: children agree horizontally, and are spaced down the page.
  if (sharesAlignment(boxes, 'x', tolerance)) {
    const gap = consistentGaps(boxes, 'y', tolerance);
    if (gap !== null) return { axis: 'VERTICAL', gap };
  }

  if (sharesAlignment(boxes, 'y', tolerance)) {
    const gap = consistentGaps(boxes, 'x', tolerance);
    if (gap !== null) return { axis: 'HORIZONTAL', gap };
  }

  return null;
}

/** `RULES.md` LAY-003 and LAY-004 both compare dimensions "within 1px". */
export const DIMENSION_TOLERANCE = 1;

export const closeEnough = (a: number, b: number, tolerance = DIMENSION_TOLERANCE): boolean =>
  Math.abs(a - b) <= tolerance;
