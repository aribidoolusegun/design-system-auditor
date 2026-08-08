/**
 * Shared fixture lifecycle for the Session A harness — TEMPORARY.
 *
 * This is the find-and-remove pattern `cleanupS4()` already used, generalised:
 * name-prefix matching, scoped by owner.
 *
 * **No plugin data of any kind.** An earlier version tagged nodes with private
 * plugin data, which throws when the manifest has no plugin ID — and took S3
 * down with it on the very first line. Shared plugin data avoids the ID
 * requirement but still couples cleanup to an API that can refuse.
 *
 * Cleanup must not be able to fail. Node names always work, need no manifest
 * field, and cost nothing: these nodes exist for milliseconds before the sweep
 * removes them, so "harness bookkeeping visible on the canvas" was a weaker
 * objection than "the sweep stopped running".
 *
 * **Scoped by owner** because S4's fixture has to survive between `Run` and
 * `Check` — the user presses ⌘Z in between. An unscoped sweep run by S3 would
 * delete it mid-test.
 */

/** Every harness-owned node and collection name begins with this. */
export const COLLECTION_PREFIX = 'DSA Spike';

export type Owner = 'S2' | 'S3' | 'S4';

/** Name prefix for one owner's nodes. */
export function prefixFor(owner: Owner): string {
  return `${COLLECTION_PREFIX} · ${owner} · `;
}

let counter = 0;

/** Marks a node as harness-owned so a later sweep can find it. */
export function tag<T extends SceneNode>(node: T, owner: Owner, label?: string): T {
  counter += 1;
  node.name = `${prefixFor(owner)}${label ?? String(counter)}`;
  return node;
}

/**
 * Removes every node this owner created. Returns how many went.
 *
 * Sweeping by marker rather than by held reference is deliberate: a reference
 * is only as good as the code path that reaches it, and the leak this replaces
 * was caused by exactly that — a `remove()` after a call designed to throw.
 */
export function sweepNodes(owner: Owner): number {
  const prefix = prefixFor(owner);
  const doomed = figma.currentPage.findAll((n) => n.name.startsWith(prefix));
  for (const node of doomed) node.remove();
  return doomed.length;
}

/** Removes the harness's variable collections. */
export async function sweepCollections(): Promise<number> {
  const all = await figma.variables.getLocalVariableCollectionsAsync();
  const doomed = all.filter((c) => c.name.startsWith(COLLECTION_PREFIX));
  for (const collection of doomed) collection.remove();
  return doomed.length;
}

/** Everything the harness has ever created on this page. */
export async function sweepAll(): Promise<{ nodes: number; collections: number }> {
  const nodes = sweepNodes('S2') + sweepNodes('S3') + sweepNodes('S4');
  const collections = await sweepCollections();
  return { nodes, collections };
}
