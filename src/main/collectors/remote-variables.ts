/**
 * Remote variables the file already uses — M9, decision D2.
 *
 * **Why this exists at all.** `getLocalVariablesAsync()` returns local variables only.
 * A team consuming a shared token library would therefore present an empty catalogue,
 * `DSA-VAR-001` would find nothing to bind to, and `DSA-VAR-002` would tell them to
 * create tokens they already have — the worst false positive this product can produce,
 * because it lands on precisely the teams who did the work.
 *
 * **Why it cannot go further.** The library catalogue
 * (`figma.teamLibrary.getVariablesInLibraryCollectionAsync`) returns `LibraryVariable`,
 * which carries a name, a key and a type and **no value**. Reading a value requires
 * `importVariableByKeyAsync`, which subscribes the variable into the user's document.
 * A scan does not write to the document, so an unused library token is outside
 * observable coverage and stays there. `VariableCoverageSnapshot` records that rather
 * than papering over it.
 *
 * **Why it runs after the walk.** Which remote variables matter is a fact about the
 * file's bindings, and those are not known until the bindings have been collected.
 */

import type {
  FileSnapshot,
  VariableCollectionSnapshot,
  VariableSnapshot,
  VariableCoverageSnapshot,
} from '../../types/index';
import { collectVariables, collectCollections } from './document';

/**
 * The API surface this module reads. Structural, like `DocumentSource`, so a test
 * supplies plain objects and the compiler still checks every access.
 */
export interface VariableSource {
  getVariableByIdAsync(id: string): Promise<unknown>;
  getVariableCollectionByIdAsync(id: string): Promise<unknown>;
}

/**
 * A ceiling on per-ID lookups.
 *
 * Each is a round trip, and a pathological file could reference thousands. Reaching
 * the ceiling is recorded in `unresolvedRemote` rather than silently truncating —
 * `SPEC.md` §6.2's honesty requirement applies to catalogues as much as to traversal.
 */
export const MAX_REMOTE_LOOKUPS = 2000;

export interface RemoteVariableCatalogue {
  readonly remoteVariables: readonly VariableSnapshot[];
  readonly remoteVariableCollections: readonly VariableCollectionSnapshot[];
  readonly variableCoverage: VariableCoverageSnapshot;
}

/**
 * Every variable ID the snapshot points at, from any direction.
 *
 * Bindings, Figma's own inferences, and paint styles' bindings all name variables,
 * and a rule that resolves an alias needs any of them to be findable. Deterministic
 * order: insertion follows document order, so the lookup sequence — and therefore any
 * truncation at the ceiling — is reproducible.
 */
export function referencedVariableIds(snapshot: FileSnapshot): readonly string[] {
  const ids = new Set<string>();

  for (const node of snapshot.nodes) {
    for (const id of Object.values(node.boundVariables.byField)) ids.add(id);

    for (const paint of [...node.fills, ...node.strokes]) {
      if (paint.boundVariableId !== undefined) ids.add(paint.boundVariableId);
    }

    const inferred = node.inferredVariables;
    if (inferred === undefined) continue;
    for (const id of Object.values(inferred.byField)) ids.add(id);
    for (const list of [inferred.fills ?? [], inferred.strokes ?? []]) {
      for (const id of list) if (id !== null) ids.add(id);
    }
  }

  for (const style of snapshot.localStyles) {
    for (const id of style.paintBoundVariableIds ?? []) if (id !== null) ids.add(id);
  }

  return [...ids];
}

/**
 * Resolves every referenced ID the local catalogue does not already hold.
 *
 * An ID that resolves to nothing counts as **unresolved**, never as absent: a
 * binding pointing at a variable we cannot read makes an alias chain through it
 * unknown, and an analyser must be able to tell that from a chain that ends.
 */
export async function collectRemoteVariables(
  snapshot: FileSnapshot,
  source: VariableSource,
): Promise<RemoteVariableCatalogue> {
  const local = new Set(snapshot.localVariables.map((variable) => variable.id));
  const referenced = referencedVariableIds(snapshot);
  const missing = referenced.filter((id) => !local.has(id));

  const raw: unknown[] = [];
  let unresolved = Math.max(0, missing.length - MAX_REMOTE_LOOKUPS);

  for (const id of missing.slice(0, MAX_REMOTE_LOOKUPS)) {
    // Sequential rather than a single `Promise.all`: a file referencing two thousand
    // remote variables would otherwise open two thousand concurrent requests, and the
    // catalogue is not on the critical path for the rest of the scan.
    let value: unknown;
    try {
      value = await source.getVariableByIdAsync(id);
    } catch {
      // A lookup that throws is a lookup that did not answer. Recorded, not fatal —
      // the rest of the catalogue is still worth having.
      value = null;
    }
    if (value === null || value === undefined) unresolved += 1;
    else raw.push(value);
  }

  const remoteVariables = collectVariables(raw);

  const collectionIds = new Set(remoteVariables.map((variable) => variable.collectionId));
  for (const collection of snapshot.variableCollections) collectionIds.delete(collection.id);

  const rawCollections: unknown[] = [];
  for (const id of collectionIds) {
    if (id === '') continue;
    try {
      const value = await source.getVariableCollectionByIdAsync(id);
      if (value !== null && value !== undefined) rawCollections.push(value);
    } catch {
      // Same reasoning: a collection we cannot read leaves its variables without a
      // default mode, which the analyser already treats as unknown.
    }
  }

  return {
    remoteVariables,
    remoteVariableCollections: collectCollections(rawCollections),
    variableCoverage: {
      referencedIds: referenced.length,
      referencedRemoteIds: missing.length,
      resolvedRemote: remoteVariables.length,
      unresolvedRemote: unresolved,
      // Observed, not inferred. `false` says nothing about whether a library exists.
      usesRemoteVariables: remoteVariables.length > 0,
    },
  };
}
