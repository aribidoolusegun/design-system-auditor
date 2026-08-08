/**
 * Shared fixture lifecycle for the Session A harness — TEMPORARY.
 *
 * Extends the find-and-remove pattern `cleanupS4()` already used, with two
 * changes: the identifier is plugin data rather than a node name, and it is
 * scoped by owner.
 *
 * **Plugin data rather than name** because S3 creates unnamed nodes, and
 * naming a dozen throwaway frames would put harness bookkeeping on the canvas
 * where a user can see and accidentally edit it.
 *
 * **Scoped by owner** because S4's fixture has to survive between `Run` and
 * `Check` — the user presses ⌘Z in between. An unscoped sweep run by S3 would
 * delete it mid-test.
 *
 * **Shared plugin data, not private.** `getPluginData` is namespaced by plugin
 * ID and throws outright when the manifest has none — which is exactly what
 * broke here. `getSharedPluginData` takes an explicit namespace and needs no
 * ID at all. That is also the honest semantic: a marker saying "this node is a
 * throwaway test fixture" is not private information, and nothing is lost if
 * another plugin can read it.
 *
 * Suppressions keep using **private** plugin data — `DATA_MODEL.md` §5.2 — and
 * so does S6, which exists to measure that exact API.
 */

const NAMESPACE = 'dsa';
const TAG = 'spike';

/** Variable collections are not nodes, so they are swept by name prefix. */
export const COLLECTION_PREFIX = 'DSA Spike';

export type Owner = 'S3' | 'S4';

/** Marks a node as harness-owned so a later sweep can find it. */
export function tag<T extends SceneNode>(node: T, owner: Owner): T {
  node.setSharedPluginData(NAMESPACE, TAG, owner);
  return node;
}

/**
 * Removes every node this owner created. Returns how many went.
 *
 * Sweeping by tag rather than by held reference is deliberate: a reference is
 * only as good as the code path that reaches it, and the leak this replaces
 * was caused by exactly that — a `remove()` after a call designed to throw.
 */
export function sweepNodes(owner: Owner): number {
  const doomed = figma.currentPage.findAll((n) => n.getSharedPluginData(NAMESPACE, TAG) === owner);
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
  const nodes = sweepNodes('S3') + sweepNodes('S4');
  const collections = await sweepCollections();
  return { nodes, collections };
}
