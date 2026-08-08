/**
 * Whole-subtree aggregates, in one backwards pass.
 *
 * **This module is why stage 7 cannot run during traversal.**
 * `IGNORE_HEURISTICS.md` §4's classification gate is
 * `¬subtreeHasText ∧ ¬subtreeHasNonVector ∧ ¬subtreeHasAutoLayout`, and §5 and §6
 * need `subtreeLeafCount`, `subtreeMaxDepth` and `subtreeDistinctFills`. Every one
 * is a property of a node's *entire* subtree.
 *
 * A pre-order walk visits a node **before** its descendants, so at the moment it
 * would have to classify, it knows nothing about what is beneath. No ordering of a
 * single pre-order pass fixes that; it needs post-order accumulation.
 *
 * `DATA_MODEL.md` §9's flat array plus `parentIndex[i] < i` makes that one loop:
 * iterate **backwards** and every child is already folded before its parent is
 * reached. `ARCHITECTURE.md` §5's "applied during traversal" is achievable for
 * stages 3–6 and not for stage 7 — see §5's amendment note.
 *
 * **Cost.** One pass over a contiguous array of plain objects. `ARCHITECTURE.md`
 * §6.3 warns against "a second walk", and the cost it feared is re-crossing the
 * Figma API boundary — the expensive thing. Iterating an array we already hold is
 * not that.
 */

import { NO_PARENT, type FileSnapshot, type NodeSnapshot } from '../../types/index';

export interface SubtreeAggregates {
  /** Text anywhere beneath, inclusive of the node itself. */
  readonly hasText: Uint8Array;
  /** Any node that is not a vector-ish shape, inclusive. */
  readonly hasNonVector: Uint8Array;
  /** Any Auto Layout frame, inclusive. */
  readonly hasAutoLayout: Uint8Array;
  /** Nodes with no children, inclusive. */
  readonly leafCount: Uint32Array;
  /** Deepest descendant, measured from this node. A leaf is 0. */
  readonly maxDepth: Uint32Array;
  /** Distinct solid fill colours beneath, inclusive. Capped — see below. */
  readonly distinctFills: Uint32Array;
}

/**
 * Node types that count as vector artwork for §4's gate.
 *
 * A `GROUP` and a `FRAME` are containers rather than artwork, but excluding them
 * outright would fail the gate for every icon — icons are almost always a group of
 * paths. So containers are transparent here and their *contents* decide, which is
 * what §4 means by "its entire subtree".
 */
const VECTOR_TYPES = new Set([
  'VECTOR',
  'ELLIPSE',
  'POLYGON',
  'STAR',
  'LINE',
  'RECTANGLE',
  'BOOLEAN_OPERATION',
]);

const TRANSPARENT_CONTAINERS = new Set(['GROUP', 'FRAME', 'COMPONENT', 'INSTANCE', 'SECTION']);

/**
 * Distinct-fill counting stops here.
 *
 * §6 only asks whether the count reaches 8. Tracking exact distinct colours for
 * every subtree on a large file means a set per node — the memory §6.4 warns
 * about — and the answer above the threshold is never read. Counting to a small
 * ceiling gives the same classification for a fraction of the cost.
 */
const DISTINCT_FILL_CAP = 16;

/** A stable key for a solid colour. Rounded, because equality here is "same swatch". */
function fillKey(node: NodeSnapshot): readonly string[] {
  const keys: string[] = [];
  for (const paint of node.fills) {
    if (paint.kind !== 'solid' || paint.colour === undefined || !paint.visible) continue;
    const { r, g, b, a } = paint.colour;
    // Three decimal places: Figma stores 0–1 floats, and two colours differing in
    // the fourth place are the same swatch to any eye and to any rule.
    keys.push(`${r.toFixed(3)},${g.toFixed(3)},${b.toFixed(3)},${a.toFixed(3)}`);
  }
  return keys;
}

export function computeSubtreeAggregates(snapshot: FileSnapshot): SubtreeAggregates {
  const count = snapshot.nodes.length;

  const hasText = new Uint8Array(count);
  const hasNonVector = new Uint8Array(count);
  const hasAutoLayout = new Uint8Array(count);
  const leafCount = new Uint32Array(count);
  const maxDepth = new Uint32Array(count);
  const distinctFills = new Uint32Array(count);

  // Typed arrays rather than objects: six parallel arrays over 250,000 nodes is
  // roughly 4 MB, against tens of megabytes for a record per node. This is the
  // columnar layout ARCHITECTURE.md §6.4 holds in reserve, applied where it costs
  // nothing to adopt.
  const fillSets: (Set<string> | null)[] = new Array<Set<string> | null>(count).fill(null);

  // Backwards. `parentIndex[i] < i` guarantees every child is folded before its
  // parent is reached, which is what makes this one pass rather than a recursion.
  for (let i = count - 1; i >= 0; i -= 1) {
    const node = snapshot.nodes[i];
    if (node === undefined) continue;

    // Own contribution.
    if (node.type === 'TEXT') hasText[i] = 1;
    if (node.autoLayout !== null) hasAutoLayout[i] = 1;
    if (!VECTOR_TYPES.has(node.type) && !TRANSPARENT_CONTAINERS.has(node.type)) {
      hasNonVector[i] = 1;
    }
    if (node.childCount === 0) leafCount[i] = (leafCount[i] ?? 0) + 1;

    const ownFills = fillKey(node);
    if (ownFills.length > 0) {
      const set = fillSets[i] ?? new Set<string>();
      for (const key of ownFills) {
        if (set.size >= DISTINCT_FILL_CAP) break;
        set.add(key);
      }
      fillSets[i] = set;
    }

    const set = fillSets[i];
    distinctFills[i] = set?.size ?? 0;

    // Fold into the parent.
    const parent = snapshot.parentIndex[i];
    if (parent === undefined || parent === NO_PARENT) {
      // Top of a page. Release the set — nothing above reads it, and holding every
      // set until the end would defeat the point of capping them.
      fillSets[i] = null;
      continue;
    }

    if (hasText[i] === 1) hasText[parent] = 1;
    if (hasNonVector[i] === 1) hasNonVector[parent] = 1;
    if (hasAutoLayout[i] === 1) hasAutoLayout[parent] = 1;
    leafCount[parent] = (leafCount[parent] ?? 0) + (leafCount[i] ?? 0);

    const childDepth = (maxDepth[i] ?? 0) + 1;
    if (childDepth > (maxDepth[parent] ?? 0)) maxDepth[parent] = childDepth;

    if (set !== null && set !== undefined) {
      const parentSet = fillSets[parent] ?? new Set<string>();
      for (const key of set) {
        if (parentSet.size >= DISTINCT_FILL_CAP) break;
        parentSet.add(key);
      }
      fillSets[parent] = parentSet;
      distinctFills[parent] = parentSet.size;
    }

    fillSets[i] = null;
  }

  return { hasText, hasNonVector, hasAutoLayout, leafCount, maxDepth, distinctFills };
}
