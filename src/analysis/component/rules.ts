/**
 * The six component rules — `RULES.md` §6, M8.
 *
 * The category carries the registry's highest weight (`DSA-CMP-001`, weight 4) and its
 * least certain evidence: Figma keeps **no record that a node was ever detached**, so
 * two of the six work by structural inference. `RULES.md` says so itself — "detachment
 * is unrecoverable metadata".
 *
 * The recurring guards:
 *
 * - **inference is labelled as inference** — CMP-001 says "may be", and ships hidden
 *   behind `showHeuristicFindings` until real evidence earns it a promotion
 * - **unknown is never clean** — an unreadable override or property count silences a
 *   rule rather than satisfying it
 * - **a variant set is one thing, not a dozen** — CMP-005 and CMP-004 both defer to
 *   the set rather than reporting every member
 * - **bucket before comparing** — `DESIGN_REVIEW.md` §E1; see `signature.ts`
 */

import {
  type FileSnapshot,
  type Issue,
  type NodeSnapshot,
  type ProjectSettings,
} from '../../types/index';
import { buildIssue, nodeFingerprint, plural, valueFingerprint } from '../rules/context';
import type { AnalyserContext } from '../rules/context';
import type { ChildIndex } from '../layout/index';
import {
  bucketBy,
  bucketKey,
  childScores,
  looksLikeACopy,
  namePrefix,
  nameTokens,
  similarity,
  withoutCopySuffix,
} from './signature';

export interface ComponentInput {
  readonly context: AnalyserContext;
  readonly snapshot: FileSnapshot;
  readonly project: ProjectSettings;
  /** Eligible nodes, paired with their index. Gathered once for all six rules. */
  readonly nodes: readonly { readonly index: number; readonly node: NodeSnapshot }[];
  readonly children: ChildIndex;
  /** `detection.thresholds.componentSimilarity`, 0–1. */
  readonly similarityThreshold: number;
  /** `detection.thresholds.overrideSprawlCount`. */
  readonly overrideLimit: number;
}

/**
 * A cluster fingerprint, built the way colour and typography build theirs.
 *
 * `DATA_MODEL.md` §2 prescribes `cluster` fingerprints for `DSA-CMP-002` and `-004`,
 * and the established convention is a canonical key through `valueFingerprint` rather
 * than a separate helper. Sorted, so the same set of components fingerprints
 * identically however the traversal happened to reach them.
 */
const clusterKey = (ids: readonly string[]): string => [...ids].sort().join('+');

const isDefinition = (node: NodeSnapshot): boolean =>
  node.type === 'COMPONENT' || node.type === 'COMPONENT_SET';

/** Whether a node's parent is a component set — its variants belong to the set. */
function insideSet(input: ComponentInput, index: number): boolean {
  const parent = input.snapshot.parentIndex[index];
  if (parent === undefined || parent < 0) return false;
  return input.snapshot.nodes[parent]?.type === 'COMPONENT_SET';
}

/**
 * `DSA-CMP-005` — a component definition with no description.
 *
 * > *"Component-set members are not evaluated individually — the set carries the
 * > description, so evaluating each variant would report the same omission a dozen
 * > times."*
 *
 * **Non-scoring.** `RULES.md`: "plenty of excellent systems document outside Figma,
 * and penalising them would be the tool imposing a workflow."
 */
export function ruleMissingDescription(input: ComponentInput): readonly Issue[] {
  const issues: Issue[] = [];

  for (const { index, node } of input.nodes) {
    if (!isDefinition(node) || node.component === null) continue;
    if (node.component.hasDescription) continue;
    // A variant's description lives on its set. Reporting each member would turn one
    // omission into a dozen identical rows.
    if (node.type === 'COMPONENT' && insideSet(input, index)) continue;

    issues.push(
      buildIssue(input.context, {
        ruleId: 'DSA-CMP-005',
        fingerprint: nodeFingerprint('DSA-CMP-005', node.id),
        title: 'Component has no description',
        detail:
          `${node.name} has no description. ` +
          'Add one so consumers know when to use this component.',
        nodeIndices: [index],
        occurrenceCount: 1,
      }),
    );
  }

  return issues;
}

/**
 * `DSA-CMP-006` — a component with editable content but nothing exposed.
 *
 * > *"A component with text or instance children but no exposed component properties."*
 *
 * **Advisory and non-scoring**, because "should this component be parameterised" is a
 * design judgement the plugin cannot make. Surfacing it helps; scoring it would be
 * presumptuous — `RULES.md`'s words, and the reason this is `heuristic`.
 */
export function ruleNoComponentProperties(input: ComponentInput): readonly Issue[] {
  const issues: Issue[] = [];

  for (const { index, node } of input.nodes) {
    if (node.type !== 'COMPONENT' || node.component === null) continue;
    // Variants expose their properties through the set, so a member has none of its
    // own and reporting it would be reporting the API rather than the file.
    if (insideSet(input, index)) continue;

    // **Absent, not zero.** `componentPropertyDefinitions` throws when read on a
    // variant, so the collector may have been unable to ask. A component we could not
    // ask is never reported as exposing nothing.
    const exposed = node.component.exposedPropertyCount;
    if (exposed === undefined || exposed > 0) continue;

    const editable = countEditableDescendants(input, index);
    if (editable === 0) continue;

    issues.push(
      buildIssue(input.context, {
        ruleId: 'DSA-CMP-006',
        fingerprint: nodeFingerprint('DSA-CMP-006', node.id),
        title: 'Component has no component properties',
        detail:
          `${node.name} contains ${plural(editable, 'editable layer', 'editable layers')} ` +
          'but exposes no component properties. Exposing them would let consumers ' +
          'configure it without overriding.',
        nodeIndices: [index],
        occurrenceCount: 1,
      }),
    );
  }

  return issues;
}

/** Text and instance descendants — what a component property would parameterise. */
function countEditableDescendants(input: ComponentInput, root: number): number {
  let count = 0;
  const stack = [...(input.children[root] ?? [])];

  while (stack.length > 0) {
    const index = stack.pop();
    if (index === undefined) continue;
    const node = input.snapshot.nodes[index];
    if (node === undefined) continue;

    if (node.type === 'TEXT' || node.type === 'INSTANCE') count += 1;
    // Nested components define their own properties; their internals are not this
    // component's to expose.
    if (node.type !== 'COMPONENT' && node.type !== 'COMPONENT_SET') {
      stack.push(...(input.children[index] ?? []));
    }
  }

  return count;
}

/**
 * `DSA-CMP-003` — an instance overridden past the point of being an instance.
 *
 * > *"Instances with more than N property overrides (default 5) diverging from the
 * > main component, excluding text content and intended component properties."*
 *
 * **Fields, not nodes** — locked 16 August 2026. Several qualifying overridden fields
 * on one descendant count individually. The two exclusions are applied in the
 * collector, where the raw `overrides` array lives.
 */
export function ruleOverrideSprawl(input: ComponentInput): readonly Issue[] {
  const issues: Issue[] = [];

  for (const { index, node } of input.nodes) {
    if (node.type !== 'INSTANCE' || node.component === null) continue;

    // Unknown fails conservatively: an instance whose overrides we could not read is
    // not an instance we accuse of sprawl.
    const overridden = node.component.overriddenFieldCount;
    if (overridden === undefined || overridden <= input.overrideLimit) continue;

    issues.push(
      buildIssue(input.context, {
        ruleId: 'DSA-CMP-003',
        fingerprint: nodeFingerprint('DSA-CMP-003', node.id),
        title: `${String(overridden)} overrides on one instance`,
        detail:
          `${node.name} overrides ${plural(overridden, 'field', 'fields')} from its main ` +
          `component, past the limit of ${String(input.overrideLimit)}. Text content and ` +
          'declared component properties are not counted. Heavy overriding is usually a ' +
          'missing variant or property rather than a mistake.',
        nodeIndices: [index],
        occurrenceCount: 1,
      }),
    );
  }

  return issues;
}

/**
 * `DSA-CMP-002` — two components that are the same component.
 *
 * > *"Components whose structural signature … matches above threshold, **or** whose
 * > names differ only by a copy suffix."*
 *
 * Two independent kinds of evidence, and either suffices. The name path costs nothing
 * and catches the copy-paste fork the rule was written for; the structural path costs
 * a bucketed comparison and catches the fork that was renamed afterwards.
 */
export function ruleDuplicateComponents(input: ComponentInput): readonly Issue[] {
  const definitions = input.nodes.filter(
    ({ index, node }) => node.type === 'COMPONENT' && !insideSet(input, index),
  );
  if (definitions.length < 2) return [];

  const pairs = new Map<string, { readonly members: number[]; readonly why: string }>();

  const record = (a: number, b: number, why: string): void => {
    const key = [a, b].sort((x, y) => x - y).join(':');
    if (!pairs.has(key)) pairs.set(key, { members: [a, b].sort((x, y) => x - y), why });
  };

  // ── name evidence — `Button` against `Button 2` ──
  const byBaseName = new Map<string, number[]>();
  for (const { index, node } of definitions) {
    const base = withoutCopySuffix(node.name).toLowerCase();
    const existing = byBaseName.get(base);
    if (existing === undefined) byBaseName.set(base, [index]);
    else existing.push(index);
  }

  for (const group of byBaseName.values()) {
    if (group.length < 2) continue;
    // At least one of the pair must actually carry a copy marker, or two deliberately
    // distinct components that happen to share a name would be reported as forks.
    for (let i = 0; i < group.length; i += 1) {
      for (let j = i + 1; j < group.length; j += 1) {
        const a = group[i];
        const b = group[j];
        if (a === undefined || b === undefined) continue;
        const names = [input.snapshot.nodes[a]?.name ?? '', input.snapshot.nodes[b]?.name ?? ''];
        if (names.some(looksLikeACopy)) record(a, b, 'their names differ only by a copy suffix');
      }
    }
  }

  // ── structural evidence — bucketed, per `DESIGN_REVIEW.md` §E1 ──
  const buckets = bucketBy(
    input.snapshot,
    input.children,
    definitions.map(({ index }) => index),
  );

  for (const bucket of buckets.values()) {
    if (bucket.length < 2) continue;
    for (let i = 0; i < bucket.length; i += 1) {
      for (let j = i + 1; j < bucket.length; j += 1) {
        const a = bucket[i];
        const b = bucket[j];
        if (a === undefined || b === undefined) continue;
        const match = similarity(input.snapshot, input.children, a, b);
        // `structural`, not `score` — CMP-002's signature is structure and styles, and
        // name evidence is the *other* path. See `Similarity.structural`.
        if (match.structural >= input.similarityThreshold) {
          record(
            a,
            b,
            `their structure and dimensions match (${String(Math.round(match.structural * 100))}%)`,
          );
        }
      }
    }
  }

  return [...pairs.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([, { members, why }]) => {
      const names = members.map((index) => input.snapshot.nodes[index]?.name ?? '?');
      return buildIssue(input.context, {
        ruleId: 'DSA-CMP-002',
        fingerprint: valueFingerprint(
          'DSA-CMP-002',
          clusterKey(members.map((index) => input.snapshot.nodes[index]?.id ?? '?')),
        ),
        title: `${names.join(' and ')} may be duplicates`,
        detail: `${names.join(' and ')} look like the same component — ${why}. Consolidate them.`,
        nodeIndices: members,
        occurrenceCount: members.length,
      });
    });
}

/**
 * `DSA-CMP-004` — a variant family that never became a variant set.
 *
 * > *"Two or more standalone components sharing a slash-delimited name prefix
 * > (`Button/Primary`, `Button/Secondary`) that are not members of a component set,
 * > with comparable structure."*
 *
 * All three conditions matter. Slash-naming alone is how many teams organise a library
 * without intending variants, so requiring comparable structure is what separates
 * "these should be one component with a property" from "these share a folder".
 */
export function ruleShouldBeVariantSet(input: ComponentInput): readonly Issue[] {
  const families = new Map<string, number[]>();

  for (const { index, node } of input.nodes) {
    if (node.type !== 'COMPONENT') continue;
    // A member of a set has already done the thing this rule asks for.
    if (insideSet(input, index)) continue;

    const prefix = namePrefix(node.name);
    if (prefix === null) continue;

    const existing = families.get(prefix);
    if (existing === undefined) families.set(prefix, [index]);
    else existing.push(index);
  }

  const issues: Issue[] = [];

  for (const [prefix, members] of [...families.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (members.length < 2) continue;

    // "with comparable structure" — every member is compared against the first, so a
    // folder holding genuinely different components is not reported as a variant set.
    const anchor = members[0];
    if (anchor === undefined) continue;

    const comparable = members.filter(
      (index) =>
        index === anchor ||
        similarity(input.snapshot, input.children, anchor, index).structure >=
          input.similarityThreshold,
    );
    if (comparable.length < 2) continue;

    const names = comparable.map((index) => input.snapshot.nodes[index]?.name ?? '?');

    issues.push(
      buildIssue(input.context, {
        ruleId: 'DSA-CMP-004',
        fingerprint: valueFingerprint(
          'DSA-CMP-004',
          clusterKey(comparable.map((index) => input.snapshot.nodes[index]?.id ?? '?')),
        ),
        title: `${prefix} should be a variant set`,
        detail:
          `${plural(comparable.length, 'component shares', 'components share')} the ${prefix} ` +
          `prefix and a comparable structure — ${names.join(', ')} — but ${prefix} is not a ` +
          'component set. Combining them gives consumers one component with a property.',
        nodeIndices: comparable,
        occurrenceCount: comparable.length,
      }),
    );
  }

  return issues;
}

/**
 * Where every candidate went — M8 field diagnostics, 16 August 2026.
 *
 * The heuristic pass on a real 1,938-node design system returned **zero** `DSA-CMP-001`
 * findings, and a zero is the one result an inferential rule cannot be trusted on: it
 * looks identical whether the rule is working perfectly, silently disabled, or blocked
 * at a gate nobody thought to check.
 *
 * These counts separate those cases without loosening anything. They are returned
 * rather than logged, because `analysis/` cannot reach a console — the same reason
 * analyser failures are returned for the sandbox to print.
 */
/**
 * One frame/component pair, with the scoring taken apart — M8 deeper diagnostics.
 *
 * The first round of counts established that candidate generation is healthy on a real
 * file (138 bucket hits, 818 comparisons) and that every candidate is rejected at
 * scoring, with `bestName` **zero across all 818**. A count cannot say *why* two names
 * failed to overlap, so this carries the pair itself and each term of the blend.
 */
export interface DetachedCandidate {
  readonly frameName: string;
  readonly componentName: string;
  /** The structural bucket both landed in — child count and child type sequence. */
  readonly bucket: string;
  readonly shape: number;
  readonly size: number;
  readonly name: number;
  readonly score: number;
  /** What the names reduce to before comparison. An empty overlap is visible here. */
  readonly frameTokens: readonly string[];
  readonly componentTokens: readonly string[];
  /**
   * The per-child scores behind `shape` — which comparison failed, and by how much.
   *
   * A single `shape` number cannot say whether one child diverged completely or every
   * child diverged slightly, and those call for opposite conclusions. The control
   * experiment needed exactly this distinction: `shape 0.000` turned out to be *both*
   * children scoring zero on a one-word text edit, not one child being wrong.
   */
  readonly childScores: readonly number[];
}

export interface DetachedScanStats {
  /** Local `COMPONENT` definitions available to match against. Library ones are invisible. */
  readonly components: number;
  /** Distinct structural buckets those components fall into. */
  readonly buckets: number;
  /** `FRAME` and `GROUP` nodes considered at all. */
  readonly frames: number;
  /** Of those, how many had at least one child. */
  readonly framesWithChildren: number;
  /** Of those, how many landed in a bucket containing at least one component. */
  readonly bucketHits: number;
  /** Pairwise comparisons actually performed. */
  readonly compared: number;
  /** The highest similarity seen, whether or not it cleared the threshold. */
  readonly bestScore: number;
  /** The name term of that best pair — the one that most often decides. */
  readonly bestName: number;
  readonly threshold: number;
  readonly findings: number;
  /**
   * The strongest candidates, best-first, **one per candidate frame**.
   *
   * Keyed by frame rather than by component, because the frame is what `DSA-CMP-001`
   * reports and what a reader can go and look at. Each frame contributes only its own
   * best match, so one frame cannot fill the sample with thirty-eight near-misses
   * against every component in the file.
   *
   * The earlier keying was per *component*, which collapsed a positive-control file —
   * five deliberately different frames all matched against one component would have
   * produced a single row, hiding the four the experiment exists to compare.
   */
  readonly topCandidates: readonly DetachedCandidate[];
  /**
   * **Every** comparison, best-first — not deduplicated at all.
   *
   * `topCandidates` keeps one row per frame, which is right for reading a large file
   * but wrong for a positive-control fixture: there, several deliberately different
   * frames are compared against the *same* component and every one of those pairs is
   * the evidence. This carries them all.
   *
   * Capped, because a real file produced 818 of them and this is a diagnostic rather
   * than a payload.
   */
  readonly comparisons: readonly DetachedCandidate[];
}

/** One row per frame. Bounded, because this crosses the bridge. */
const TOP_CANDIDATES = 10;

/** Every pair. A larger cap, since the small-file case is the one that needs them all. */
const MAX_COMPARISONS = 50;

export interface DetachedScan {
  readonly issues: readonly Issue[];
  readonly stats: DetachedScanStats;
}

/**
 * `DSA-CMP-001` — a frame that looks like it used to be an instance.
 *
 * > *"⚠️ **The Figma API provides no 'was detached' flag.** Detachment is unrecoverable
 * > metadata — once detached, the node is an ordinary frame. Detection is therefore
 * > structural inference."*
 *
 * **Hidden by default.** Confidence was lowered to `heuristic` at M8: this is the
 * registry's highest-weighted rule working on inference that has never been validated
 * against a real file, and M7 demonstrated what shipping that costs.
 *
 * **A match cannot happen on structure alone.** `score = shape × 0.5 + size × 0.25 +
 * name × 0.25`, so with no name overlap the ceiling is `0.75` against an `0.85`
 * threshold. That is a floor on precision — a frame called `Frame 427` is never
 * reported against `Card` — and equally a ceiling on recall, because a detached
 * instance someone renamed is invisible.
 *
 * **Ceiling worth knowing:** only *local* components can be matched. A library
 * component's definition is not in the node tree.
 */
export function detachedInstanceScan(input: ComponentInput): DetachedScan {
  const components = input.nodes
    .filter(({ node }) => node.type === 'COMPONENT')
    .map(({ index }) => index);

  const byBucket = bucketBy(input.snapshot, input.children, components);

  let frames = 0;
  let framesWithChildren = 0;
  let bucketHits = 0;
  let compared = 0;
  let bestScore = 0;
  let bestName = 0;

  // Best match per candidate frame, so the sample shows range rather than repetition.
  const bestPerFrame = new Map<number, DetachedCandidate>();
  // And every pair, undeduplicated, for the positive-control case.
  const everyComparison: DetachedCandidate[] = [];
  const issues: Issue[] = [];

  for (const { index, node } of input.nodes) {
    // "which is not an instance" — an instance is attached by definition, and a
    // component or set is the thing being matched against.
    if (node.type !== 'FRAME' && node.type !== 'GROUP') continue;
    frames += 1;

    if (node.childCount === 0) continue;
    framesWithChildren += 1;

    // Shared with the bucket builder rather than reconstructed. The two used to be
    // written out separately, and a key that drifted would have made every lookup miss
    // while looking entirely reasonable.
    const bucket = byBucket.get(bucketKey(input.snapshot, input.children, index));
    if (bucket === undefined) continue;
    bucketHits += 1;

    let best: { index: number; score: number } | null = null;
    for (const candidate of bucket) {
      compared += 1;
      const match = similarity(input.snapshot, input.children, index, candidate);
      if (match.score > bestScore) {
        bestScore = match.score;
        bestName = match.name;
      }

      const componentNode = input.snapshot.nodes[candidate];
      const row: DetachedCandidate = {
        frameName: node.name,
        componentName: componentNode?.name ?? '?',
        bucket: bucketKey(input.snapshot, input.children, index),
        shape: match.shape,
        size: match.size,
        name: match.name,
        score: match.score,
        frameTokens: nameTokens(node.name),
        componentTokens: nameTokens(componentNode?.name ?? ''),
        childScores: childScores(input.snapshot, input.children, index, candidate),
      };
      everyComparison.push(row);

      const previous = bestPerFrame.get(index);
      if (previous === undefined || match.score > previous.score) bestPerFrame.set(index, row);
      if (match.score >= input.similarityThreshold && (best === null || match.score > best.score)) {
        best = { index: candidate, score: match.score };
      }
    }

    if (best === null) continue;
    const component = input.snapshot.nodes[best.index];
    if (component === undefined) continue;

    issues.push(
      buildIssue(input.context, {
        ruleId: 'DSA-CMP-001',
        fingerprint: nodeFingerprint('DSA-CMP-001', node.id),
        title: 'Probable detached instance',
        detail:
          `${node.name} closely matches ${component.name} (${String(Math.round(best.score * 100))}%). ` +
          'It may be a detached instance. Figma keeps no record of detachment, so this is ' +
          'inferred from structure, size and name rather than known.',
        nodeIndices: [index],
        occurrenceCount: 1,
      }),
    );
  }

  return {
    issues,
    stats: {
      components: components.length,
      buckets: byBucket.size,
      frames,
      framesWithChildren,
      bucketHits,
      compared,
      bestScore,
      bestName,
      threshold: input.similarityThreshold,
      findings: issues.length,
      topCandidates: [...bestPerFrame.values()]
        .sort((a, b) => b.score - a.score || (a.frameName < b.frameName ? -1 : 1))
        .slice(0, TOP_CANDIDATES),
      comparisons: [...everyComparison]
        .sort((a, b) => b.score - a.score || (a.frameName < b.frameName ? -1 : 1))
        .slice(0, MAX_COMPARISONS),
    },
  };
}

/** The registry entry point. See {@link detachedInstanceScan} for the whole rule. */
export function ruleProbableDetachedInstance(input: ComponentInput): readonly Issue[] {
  return detachedInstanceScan(input).issues;
}

export const COMPONENT_RULES: readonly ((input: ComponentInput) => readonly Issue[])[] = [
  ruleProbableDetachedInstance,
  ruleDuplicateComponents,
  ruleOverrideSprawl,
  ruleShouldBeVariantSet,
  ruleMissingDescription,
  ruleNoComponentProperties,
];
