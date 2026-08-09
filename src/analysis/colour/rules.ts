/**
 * The four colour rules — `RULES.md` §2.
 *
 * One exported function each, all pure, none importing another. Each takes the palette
 * and the clusters that were computed once for the whole category, so adding a fifth
 * rule costs a function and no extra pass over anything.
 */

import type { Issue } from '../../types/index';
import type { ColourThresholds } from '../../utils/index';
import {
  buildIssue,
  nodeFingerprint,
  plural,
  valueFingerprint,
  type AnalyserContext,
} from '../rules/context';
import type { ColourCluster } from './cluster';
import type { PaintUse, Palette, PaletteEntry } from './palette';

export interface ColourRuleInput {
  readonly context: AnalyserContext;
  readonly palette: Palette;
  readonly clusters: readonly ColourCluster[];
  readonly stylesByKey: ReadonlyMap<
    string,
    readonly { readonly id: string; readonly name: string }[]
  >;
  readonly thresholds: ColourThresholds;
}

/**
 * Node indices for a colour's unbound uses, deduplicated, in document order.
 *
 * Takes the entry rather than a key. An earlier version looked the key up and guarded the
 * miss — a branch no caller could reach, since every caller is already iterating entries.
 * An unreachable guard is not free: it reads as a case that happens.
 */
function unboundNodes(entry: PaletteEntry): readonly number[] {
  const seen = new Set<number>();
  const indices: number[] = [];

  for (const use of entry.uses) {
    // A node with the same raw colour on both its fill and its stroke is *one* layer to
    // fix, not two. Counting it twice would inflate every finding on a bordered
    // component and make the threshold in `duplicateColourMinNodes` mean something
    // different from what the setting says.
    if (use.styleId !== null || use.boundVariableId !== null) continue;
    if (seen.has(use.nodeIndex)) continue;
    seen.add(use.nodeIndex);
    indices.push(use.nodeIndex);
  }

  return indices;
}

/**
 * The uses of a colour that is known to be in the palette.
 *
 * The empty fallback is a type obligation rather than a reachable case: `ReadonlyMap.get`
 * is nullable and every key passed here came out of the same map.
 */
const usesOf = (palette: Palette, key: string): readonly PaintUse[] =>
  palette.byKey.get(key)?.uses ?? [];

/**
 * `DSA-COL-001` — duplicate raw colour.
 *
 * The identical colour on at least `duplicateColourMinNodes` nodes with no paint style
 * and no variable bound on **any** of them.
 *
 * **"Any" is load-bearing.** A colour used on forty layers where thirty carry a style is
 * a team mid-migration, and telling them they have a duplicate-colour problem is telling
 * them off for work in progress. `RULES.md` says "no paint style or variable is bound on
 * any of them", so a single bound use disqualifies the whole value — which also means
 * the rule reports fewer, better findings as a file improves.
 */
export function ruleDuplicateRawColour(input: ColourRuleInput): readonly Issue[] {
  const minimum = input.context.project.detection.thresholds.duplicateColourMinNodes;
  const issues: Issue[] = [];

  for (const entry of input.palette.byKey.values()) {
    // Any bound use at all disqualifies the value.
    if (entry.unboundOccurrences !== entry.occurrences) continue;

    const nodes = unboundNodes(entry);
    if (nodes.length < minimum) continue;

    issues.push(
      buildIssue(input.context, {
        ruleId: 'DSA-COL-001',
        fingerprint: valueFingerprint('DSA-COL-001', entry.key),
        title: `${entry.key} is used on ${plural(nodes.length, 'layer')} with no style or variable`,
        detail:
          'A raw colour repeated across layers has no single place to change it. ' +
          `Create a colour style or variable for ${entry.key} and apply it to all ${String(nodes.length)} layers.`,
        nodeIndices: nodes,
      }),
    );
  }

  return sortByOccurrences(issues);
}

/**
 * `DSA-COL-002` — near-duplicate colour.
 *
 * Clusters of two or more distinct values within `similarityThreshold`. The clustering
 * itself, the diameter cap and the representative choice all live in `cluster.ts`; this
 * function only turns a cluster into a finding.
 *
 * **No cluster-level fingerprint.** `DATA_MODEL.md` §2.1 — cluster membership depends on
 * a setting the UI encourages users to adjust, so a cluster key would silently stop
 * matching the moment they adjust it. The `fingerprint` here is the *representative*
 * value, which is stable enough to key a row; suppression expands to pairwise member
 * keys in the persistence layer, and `clusterSuppressionKeys` produces them.
 */
export function ruleNearDuplicateColour(input: ColourRuleInput): readonly Issue[] {
  const issues: Issue[] = [];

  for (const cluster of input.clusters) {
    const nodes: number[] = [];
    const seen = new Set<number>();
    let total = 0;

    for (const member of cluster.members) {
      total += member.occurrences;
      // Every cluster member came from this palette, so the entry is present by
      // construction — `clusterPalette` only emits keys it was given. Iterating the map
      // once and indexing by member would add a branch nothing can take.
      for (const use of usesOf(input.palette, member.key)) {
        if (seen.has(use.nodeIndex)) continue;
        seen.add(use.nodeIndex);
        nodes.push(use.nodeIndex);
      }
    }

    const values = cluster.members.map((m) => `${m.key} (${String(m.occurrences)})`).join(', ');

    issues.push(
      buildIssue(input.context, {
        ruleId: 'DSA-COL-002',
        fingerprint: valueFingerprint('DSA-COL-002', cluster.representative),
        title: `${plural(cluster.members.length, 'colour')} are visually indistinguishable`,
        detail:
          `${values}. These differ by at most ΔE ${cluster.diameter.toFixed(2)}, below the ` +
          `configured threshold of ${String(input.thresholds.t)}. Consolidate on ${cluster.representative}, ` +
          'which is already the most used.',
        nodeIndices: nodes.sort((one, two) => one - two),
        // The total across every member, not the deduplicated node count. The finding is
        // about how much of the file the drift touches.
        occurrenceCount: total,
      }),
    );
  }

  return issues;
}

/**
 * `DSA-COL-003` — unused local colour style. Advisory; does not score.
 *
 * **Two hard guards, both from `RULES.md`.** The rule never runs outside `file` scope,
 * because a selection or a page cannot support the conclusion — a style used on page
 * four is not unused, and saying so from a one-page scan is simply wrong. And it is
 * disabled entirely for a published library, where local usage says nothing at all:
 * confidently telling a design-system owner to delete a live token consumed by two
 * hundred other files is the fastest available way to lose their trust.
 *
 * Remote styles are never reported — they are not this file's to remove.
 */
export function ruleUnusedColourStyle(input: ColourRuleInput): readonly Issue[] {
  if (input.context.snapshot.scope.kind !== 'file') return [];

  const used = new Set<string>();
  for (const entry of input.palette.byKey.values()) {
    for (const use of entry.uses) {
      if (use.styleId !== null) used.add(use.styleId);
    }
  }

  // Styles applied to a slot whose paints were all filtered out — an invisible fill, or
  // one below `ignoreAlphaBelow` — never reach the palette. Counting them as unused
  // would be a finding produced by our own filter rather than by the file.
  for (const node of input.context.snapshot.nodes) {
    if (node.styles.fill !== null) used.add(node.styles.fill);
    if (node.styles.stroke !== null) used.add(node.styles.stroke);
  }

  const issues: Issue[] = [];

  for (const style of input.context.snapshot.localStyles) {
    if (style.type !== 'paint' || style.isRemote) continue;
    if (used.has(style.id)) continue;

    issues.push(
      buildIssue(input.context, {
        ruleId: 'DSA-COL-003',
        fingerprint: nodeFingerprint('DSA-COL-003', style.id),
        title: `"${style.name}" is not used in this file`,
        detail:
          `The colour style "${style.name}" has no references in this file. ` +
          'Verify before removing — external files may consume it.',
        // A style is not a node. No occurrences, and the count is what the finding is
        // about: one style.
        nodeIndices: [],
        occurrenceCount: 1,
      }),
    );
  }

  return issues;
}

/**
 * `DSA-COL-004` — raw colour exactly matches an existing style.
 *
 * The highest-value, lowest-risk finding in the category: the team already made the
 * decision and the layer did not get the memo.
 *
 * **Exact equality, no tolerance** — §8.1. Claiming `#E5484D` "is" `colour/danger` when
 * the style holds `#E5484E` would produce an auto-fix that silently changes the design.
 * Near-matches are `DSA-VAR-002`'s job and it only ever suggests.
 */
export function ruleRawColourMatchesStyle(input: ColourRuleInput): readonly Issue[] {
  const issues: Issue[] = [];

  for (const entry of input.palette.byKey.values()) {
    const styles = input.stylesByKey.get(entry.key);
    const style = styles?.[0];
    if (style === undefined) continue;

    // Uses that already carry *this* style are not findings. A use carrying a different
    // style is also excluded: that is a deliberate choice by someone, and second-guessing
    // it would make the rule an opinion rather than an observation.
    const nodes = unboundNodes(entry);
    if (nodes.length === 0) continue;

    const alternatives =
      styles !== undefined && styles.length > 1
        ? ` (${plural(styles.length - 1, 'other style')} share this value)`
        : '';

    issues.push(
      buildIssue(input.context, {
        ruleId: 'DSA-COL-004',
        fingerprint: valueFingerprint('DSA-COL-004', entry.key),
        title: `${plural(nodes.length, 'layer')} could use the "${style.name}" style`,
        detail:
          `${entry.key} exactly matches the existing colour style "${style.name}"${alternatives}. ` +
          'Applying it means future changes to the style reach these layers.',
        nodeIndices: nodes,
      }),
    );
  }

  return sortByOccurrences(issues);
}

/**
 * Most-affected first, ties broken by fingerprint.
 *
 * The order the UI shows before any user sorting, and it has to be deterministic —
 * `HEALTH_SCORE.md` §11.8 requires identical output for identical input, and Map
 * iteration order here depends on which node happened to be visited first.
 */
function sortByOccurrences(issues: readonly Issue[]): readonly Issue[] {
  // Two-way, not three-way. Both rules that sort here fingerprint by canonical value, so
  // two issues from one rule cannot share a fingerprint and the equal case is unreachable.
  return [...issues].sort(
    (one, two) =>
      two.occurrenceCount - one.occurrenceCount || (one.fingerprint < two.fingerprint ? -1 : 1),
  );
}
