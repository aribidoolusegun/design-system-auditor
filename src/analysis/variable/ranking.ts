/**
 * Choosing between candidates — `COLOUR_SIMILARITY.md` §8.3, M9.
 *
 * When several variables hold the value a slot needs, the rule must name one, and it
 * must name the same one every run. §8.3 fixes the order and this implements it
 * unchanged:
 *
 * 1. exact match in the collection's **default mode** beats a match elsewhere
 * 2. a **semantic alias** beats the primitive it resolves to
 * 3. higher **existing usage count in this file** — the team's own convention
 * 4. **shorter variable path** — fewer segments suggests a more general token
 * 5. **lexicographic on full name** — the final tie-break, so ordering is total
 *
 * **Ambiguity is ranked, not refused** — decision D1. Figma's own
 * `inferredVariables` returns nothing when candidates tie, which would make the rule
 * quieter on a *more* duplicated token set. Our catalogue carries enough to decide, so
 * it decides, and the runners-up travel in the issue's evidence.
 */

import { isVariableAlias, type NodeSnapshot, type VariableSnapshot } from '../../types/index';
import { effectiveMode, type Catalogue } from './catalogue';

export interface Candidate {
  readonly variable: VariableSnapshot;
  /** Whether the match was found in the collection's default mode. */
  readonly inDefaultMode: boolean;
  /** Whether this variable aliases another — the semantic layer a team built. */
  readonly isAlias: boolean;
  readonly usage: number;
  /** Slash-delimited depth. `colour/danger` is 2. */
  readonly depth: number;
  /** Figma's own inference agreed. Evidence, never the deciding vote. */
  readonly inferred: boolean;
}

export function describe(
  variable: VariableSnapshot,
  node: NodeSnapshot,
  catalogue: Catalogue,
  inferred: boolean,
): Candidate {
  const collection = catalogue.collections.get(variable.collectionId);
  const mode = effectiveMode(node, collection);
  const value = mode === null ? undefined : variable.valuesByMode[mode];

  return {
    variable,
    inDefaultMode: collection?.defaultModeId === mode,
    isAlias: value === undefined ? false : isVariableAlias(value),
    usage: catalogue.usage.get(variable.id) ?? 0,
    depth: variable.name.split('/').length,
    inferred,
  };
}

/**
 * §8.3's order, as a comparator. Negative means `a` wins.
 *
 * Every step is a total order on its own key and the last is lexicographic on a
 * unique-in-practice string, so `sort` is stable regardless of the engine's own
 * stability guarantees. That matters: `HEALTH_SCORE.md` §11.8 requires identical
 * inputs to produce identical output, and a comparator that returns 0 for two distinct
 * candidates would leave the winner to insertion order.
 */
export function compareCandidates(a: Candidate, b: Candidate): number {
  if (a.inDefaultMode !== b.inDefaultMode) return a.inDefaultMode ? -1 : 1;
  if (a.isAlias !== b.isAlias) return a.isAlias ? -1 : 1;
  if (a.usage !== b.usage) return b.usage - a.usage;
  if (a.depth !== b.depth) return a.depth - b.depth;
  if (a.variable.name !== b.variable.name) return a.variable.name < b.variable.name ? -1 : 1;
  // Two variables sharing a name in different collections. Not a tie-break §8.3
  // anticipated, and the ID is the only remaining distinguisher.
  return a.variable.id < b.variable.id ? -1 : a.variable.id > b.variable.id ? 1 : 0;
}

export const rank = (candidates: readonly Candidate[]): readonly Candidate[] =>
  [...candidates].sort(compareCandidates);
