/**
 * The variable catalogue, indexed once — M9.
 *
 * Every `DSA-VAR-*` rule asks the same question of a different slot: *"is there a
 * variable that holds this value, here, for this node?"* Answering it by scanning the
 * catalogue per slot would be O(slots × variables × modes); the 50,000-node benchmark
 * carries ~93,000 slots, so that is not a micro-optimisation.
 *
 * Three facts shape the index:
 *
 * - **the effective mode is the node's, not "any"** — decision D4. A variable holding
 *   white in Light and `#111` in Dark is a match for a white layer *only where Light
 *   applies*. Recommending it elsewhere would bind a token that renders differently
 *   from the colour it replaced, which is a fix that silently changes the design.
 * - **aliases resolve, cycles do not hang** — a chain can cross collections and can
 *   loop. An unresolvable chain is **unknown**, never a mismatch.
 * - **scope decides eligibility, not name** — decision D3, in `slots.ts`.
 *
 * Pure. No Figma, no React, no `main/`.
 */

import {
  isVariableAlias,
  type FileSnapshot,
  type NodeSnapshot,
  type RgbaSnapshot,
  type VariableCollectionSnapshot,
  type VariableSnapshot,
  type VariableValueSnapshot,
} from '../../types/index';
import { canonicalKey } from '../../utils/colour';

/** Depth cap on alias chains. Well past anything a design system builds. */
export const MAX_ALIAS_DEPTH = 16;

export interface Catalogue {
  readonly byId: ReadonlyMap<string, VariableSnapshot>;
  readonly collections: ReadonlyMap<string, VariableCollectionSnapshot>;
  /** Every variable, local first, in deterministic order. */
  readonly all: readonly VariableSnapshot[];
  /** How often each variable is already bound in this file — ranking rule 3. */
  readonly usage: ReadonlyMap<string, number>;
}

/**
 * Local and observable-remote variables, merged.
 *
 * Local first and remote second so that when a local and a remote variable are
 * otherwise indistinguishable the file's own token wins — the team's copy is the one
 * they can edit.
 */
export function buildCatalogue(snapshot: FileSnapshot): Catalogue {
  const all = [...snapshot.localVariables, ...(snapshot.remoteVariables ?? [])];

  const byId = new Map<string, VariableSnapshot>();
  for (const variable of all) if (!byId.has(variable.id)) byId.set(variable.id, variable);

  const collections = new Map<string, VariableCollectionSnapshot>();
  for (const collection of [
    ...snapshot.variableCollections,
    ...(snapshot.remoteVariableCollections ?? []),
  ]) {
    if (!collections.has(collection.id)) collections.set(collection.id, collection);
  }

  const usage = new Map<string, number>();
  const count = (id: string): void => {
    usage.set(id, (usage.get(id) ?? 0) + 1);
  };

  for (const node of snapshot.nodes) {
    for (const id of Object.values(node.boundVariables.byField)) count(id);
    for (const paint of [...node.fills, ...node.strokes]) {
      if (paint.boundVariableId !== undefined) count(paint.boundVariableId);
    }
  }

  return { byId, collections, all, usage };
}

/**
 * The mode a node reads a collection in — decision D4.
 *
 * `resolvedVariableModes` already accounts for inheritance, so a node that sets
 * nothing still reports whatever its ancestors chose. Falling back to the collection
 * default is correct for the overwhelmingly common case of a file that has never
 * overridden a mode.
 *
 * `null` when the collection is unknown: without its default mode there is no mode to
 * read, and guessing the first key of `valuesByMode` would pick by object order.
 */
export function effectiveMode(
  node: NodeSnapshot,
  collection: VariableCollectionSnapshot | undefined,
): string | null {
  if (collection === undefined) return null;
  return node.resolvedVariableModes?.[collection.id] ?? collection.defaultModeId;
}

export type Resolved =
  | { readonly kind: 'value'; readonly value: Exclude<VariableValueSnapshot, { alias: string }> }
  | { readonly kind: 'unknown'; readonly reason: 'cycle' | 'missing' | 'depth' | 'no-mode' };

/**
 * Follows a variable to a concrete value, for one node.
 *
 * **Each hop uses its own collection's effective mode.** An alias may point into a
 * different collection with different modes, and reading the target in the *source's*
 * mode would read a mode the target does not have.
 *
 * Cycle-safe by construction: a variable already on the path terminates the walk as
 * `unknown`, and the depth cap catches a chain long enough to be pathological even
 * without a loop.
 */
export function resolve(
  variable: VariableSnapshot,
  node: NodeSnapshot,
  catalogue: Catalogue,
  seen: ReadonlySet<string> = new Set(),
  depth = 0,
): Resolved {
  if (seen.has(variable.id)) return { kind: 'unknown', reason: 'cycle' };
  if (depth >= MAX_ALIAS_DEPTH) return { kind: 'unknown', reason: 'depth' };

  const mode = effectiveMode(node, catalogue.collections.get(variable.collectionId));
  if (mode === null) return { kind: 'unknown', reason: 'no-mode' };

  const value = variable.valuesByMode[mode];
  // A mode the variable has no entry for is not a zero and not an empty string.
  if (value === undefined) return { kind: 'unknown', reason: 'no-mode' };

  if (!isVariableAlias(value)) return { kind: 'value', value };

  const target = catalogue.byId.get(value.alias);
  // The chain leaves what we can observe — a remote variable this file has never
  // used. Unknown, never a mismatch: decision D2 is explicit that absence from the
  // observable catalogue proves nothing.
  if (target === undefined) return { kind: 'unknown', reason: 'missing' };

  return resolve(target, node, catalogue, new Set([...seen, variable.id]), depth + 1);
}

/** Canonical key for a resolved value, so matching is one string comparison. */
export function valueKey(value: Resolved): string | null {
  if (value.kind !== 'value') return null;
  const raw = value.value;

  if (typeof raw === 'number') return `f:${String(raw)}`;
  if (typeof raw === 'string') return `s:${raw}`;
  if (typeof raw === 'boolean') return `b:${String(raw)}`;
  return `c:${canonicalKey(raw)}`;
}

export const colourSlotKey = (colour: RgbaSnapshot): string => `c:${canonicalKey(colour)}`;
export const numberSlotKey = (value: number): string => `f:${String(value)}`;
export const textSlotKey = (value: string): string => `s:${value}`;

/**
 * A node's mode assignment, as one canonical string.
 *
 * Two nodes with the same assignment resolve every variable identically, so the value
 * index can be built once for both. In practice a file has one assignment — the empty
 * one — and files with a themed section have two or three. Sorted, so the key does not
 * depend on property order.
 */
export function modeSignature(node: NodeSnapshot): string {
  const modes = node.resolvedVariableModes;
  if (modes === undefined) return '';
  return Object.entries(modes)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([collection, mode]) => `${collection}=${mode}`)
    .join(',');
}

export interface MatchIndex {
  /** Canonical value key → the variables holding it, in catalogue order. */
  readonly byValue: ReadonlyMap<string, readonly VariableSnapshot[]>;
  /** Variables whose value could not be resolved in this mode assignment. */
  readonly unresolved: ReadonlySet<string>;
}

/**
 * Builds — and caches — the value index for one mode assignment.
 *
 * **Why cached rather than computed per slot.** The 50,000-node benchmark carries
 * ~93,000 slots; resolving the catalogue at each would multiply the alias walk by five
 * orders of magnitude. Keyed by {@link modeSignature} because that is exactly what
 * changes the answer.
 */
export class ModeIndex {
  private readonly cache = new Map<string, MatchIndex>();

  constructor(private readonly catalogue: Catalogue) {}

  forNode(node: NodeSnapshot): MatchIndex {
    const key = modeSignature(node);
    const cached = this.cache.get(key);
    if (cached !== undefined) return cached;

    const byValue = new Map<string, VariableSnapshot[]>();
    const unresolved = new Set<string>();

    for (const variable of this.catalogue.all) {
      const resolved = resolve(variable, node, this.catalogue);
      const valueId = valueKey(resolved);
      if (valueId === null) {
        unresolved.add(variable.id);
        continue;
      }
      const bucket = byValue.get(valueId);
      if (bucket === undefined) byValue.set(valueId, [variable]);
      else bucket.push(variable);
    }

    const built: MatchIndex = { byValue, unresolved };
    this.cache.set(key, built);
    return built;
  }

  /** Distinct mode assignments seen. Reported, so the cost is visible. */
  get size(): number {
    return this.cache.size;
  }
}
