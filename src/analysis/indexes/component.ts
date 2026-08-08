/**
 * Structural signatures, bucketed — `ARCHITECTURE.md` §6.3.
 *
 * **The quadratic this avoids.** `DSA-CMP-001` and `DSA-CMP-002` look for duplicate
 * and near-duplicate components. Comparing every frame against every component on a
 * file with 20,000 frames and 600 components is 12 million subtree comparisons, and
 * each comparison is itself a tree walk.
 *
 * §6.3's strategy: hash each subtree into a signature, bucket by signature, and run
 * the expensive similarity only *within* a bucket. Two components that differ in
 * shape cannot be duplicates, so most of the 12 million pairs never need looking at.
 *
 * **The signature is deliberately coarse.** It captures shape — the multiset of
 * descendant types and the subtree's dimensions — and nothing about content. That is
 * the right trade for a pre-filter: it must never separate two things that *are*
 * similar, because anything it separates is never compared. Grouping a few
 * dissimilar components together only costs a comparison; splitting two similar ones
 * loses the finding entirely, and silently.
 */

import { NO_PARENT, type FileSnapshot, type NodeSnapshot } from '../../types/index';

export interface ComponentIndex {
  /** Signature → indices of the component-ish nodes carrying it. */
  readonly buckets: ReadonlyMap<string, readonly number[]>;
  /** Node index → its signature, for a rule that has a node and wants its bucket. */
  readonly signatures: ReadonlyMap<number, string>;
  /** Main component ID → indices of instances referencing it. `DSA-CMP-003`. */
  readonly instancesByMain: ReadonlyMap<string, readonly number[]>;
}

const COMPONENT_ISH = new Set(['COMPONENT', 'COMPONENT_SET', 'FRAME', 'GROUP', 'INSTANCE']);

/**
 * A signature for the subtree rooted at `index`.
 *
 * Types are counted and then sorted, so two subtrees with the same shapes in a
 * different order share a signature. Order is a weak signal for similarity — moving
 * an icon from the left of a button to the right does not make it a different
 * component — and treating it as significant would split exactly the pairs
 * `DSA-CMP-002` exists to find.
 *
 * Dimensions are bucketed to 8px. Exact sizes would split a 40px button from a 41px
 * one; unbucketed omission would group a chip with a page.
 */
export function structuralSignature(
  snapshot: FileSnapshot,
  index: number,
  descendants: readonly number[],
): string {
  const node = snapshot.nodes[index];
  if (node === undefined) return '';

  const typeCounts = new Map<string, number>();
  const bump = (type: string): void => {
    typeCounts.set(type, (typeCounts.get(type) ?? 0) + 1);
  };

  for (const descendant of descendants) {
    const child = snapshot.nodes[descendant];
    if (child !== undefined) bump(child.type);
  }

  const shape = [...typeCounts.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([type, count]) => `${type}:${String(count)}`)
    .join('|');

  const bucket = (value: number): number => Math.round(value / 8) * 8;

  return `${String(descendants.length)}#${String(bucket(node.width))}x${String(bucket(node.height))}#${shape}`;
}

/**
 * Descendant lists for every node, in one backwards pass.
 *
 * Same mechanism the subtree aggregates use: `parentIndex[i] < i` means iterating
 * backwards folds each child into its parent before the parent is reached.
 *
 * **Only component-ish roots keep their list.** Holding a descendant array for all
 * 250,000 nodes is the memory `ARCHITECTURE.md` §6.4 warns about; the rules only ask
 * about component-ish nodes, so everything else is folded upward and dropped.
 */
function collectDescendants(snapshot: FileSnapshot): Map<number, number[]> {
  const count = snapshot.nodes.length;
  const pending = new Map<number, number[]>();
  const kept = new Map<number, number[]>();

  for (let i = count - 1; i >= 0; i -= 1) {
    const node: NodeSnapshot | undefined = snapshot.nodes[i];
    if (node === undefined) continue;

    const own = pending.get(i) ?? [];
    if (COMPONENT_ISH.has(node.type)) kept.set(i, own);

    const parent = snapshot.parentIndex[i];
    pending.delete(i);
    if (parent === undefined || parent === NO_PARENT) continue;

    const intoParent = pending.get(parent) ?? [];
    intoParent.push(i, ...own);
    pending.set(parent, intoParent);
  }

  return kept;
}

export function buildComponentIndex(snapshot: FileSnapshot): ComponentIndex {
  const descendantsByRoot = collectDescendants(snapshot);

  const buckets = new Map<string, number[]>();
  const signatures = new Map<number, string>();
  const instancesByMain = new Map<string, number[]>();

  // Ascending. `collectDescendants` iterates backwards, so its map is in reverse
  // document order — and a rule reporting "these components are duplicates" should
  // list them in the order a user would find them on the canvas.
  const roots = [...descendantsByRoot.keys()].sort((a, b) => a - b);

  for (const index of roots) {
    const descendants = descendantsByRoot.get(index) ?? [];
    const signature = structuralSignature(snapshot, index, descendants);
    signatures.set(index, signature);

    const bucket = buckets.get(signature);
    if (bucket === undefined) buckets.set(signature, [index]);
    else bucket.push(index);
  }

  for (const [index, node] of snapshot.nodes.entries()) {
    const mainId = node.component?.mainComponentId;
    if (node.type !== 'INSTANCE' || mainId === null || mainId === undefined) continue;

    const list = instancesByMain.get(mainId);
    if (list === undefined) instancesByMain.set(mainId, [index]);
    else list.push(index);
  }

  return { buckets, signatures, instancesByMain };
}
