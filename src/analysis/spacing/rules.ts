/**
 * The five spacing rules — `RULES.md` §5, M6.
 *
 * The category opens with "all numeric-versus-scale checks live here, wherever the
 * value occurs", which is why radius sits alongside gaps and padding rather than in a
 * geometry category of its own.
 *
 * The recurring guards, and each one is a decision rather than a defensive reflex:
 *
 * - **no scale, no findings** — a rule that grades a file against a scale nobody
 *   configured is inventing the standard it then enforces
 * - **zero is absence, not an off-scale value** — see `scale.ts`
 * - **space-between gaps are inert** — Figma ignores `itemSpacing` under it
 * - **variable-bound spacing is still audited** — the spec never says otherwise, and
 *   a bound value that is off the team's own scale is exactly worth knowing
 */

import {
  type FileSnapshot,
  type Issue,
  type NodeSnapshot,
  type ProjectSettings,
} from '../../types/index';
import { buildIssue, nodeFingerprint, plural, valueFingerprint } from '../rules/context';
import type { AnalyserContext } from '../rules/context';
import { isFullyRounded, type Scale } from './scale';

export interface SpacingInput {
  readonly context: AnalyserContext;
  readonly snapshot: FileSnapshot;
  readonly project: ProjectSettings;
  /** Eligible nodes, paired with their index. Gathered once for all five rules. */
  readonly nodes: readonly { readonly index: number; readonly node: NodeSnapshot }[];
  readonly spacing: Scale;
  readonly radius: Scale;
  /** The spacing denominator — `DSA-SPC-004` measures rarity against it. */
  readonly eligibleCount: number;
}

/** Three decimals, matching `scale.ts`. Keying only — never a tolerance. */
const round = (value: number): number => Math.round(value * 1000) / 1000;

/**
 * Whether a frame's gap is a real, effective value.
 *
 * Under `SPACE_BETWEEN` Figma distributes children across the frame and the stored
 * `itemSpacing` has no effect on anything rendered. `RULES.md` excludes it explicitly,
 * and reporting it would be a finding about a number the user cannot see.
 */
function gapIsMeaningful(node: NodeSnapshot): boolean {
  return node.autoLayout !== null && node.autoLayout.primaryAxisAlign !== 'SPACE_BETWEEN';
}

/** Notes that a value is variable-governed, so the user knows where the fix lives. */
function bindingNote(nodes: readonly NodeSnapshot[], fields: readonly string[]): string {
  const bound = nodes.filter((node) =>
    fields.some((field) => node.boundVariables.byField[field] !== undefined),
  ).length;

  if (bound === 0) return '';
  return bound === nodes.length
    ? 'Every one is bound to a variable, so the fix belongs in the variable rather than the frame. '
    : `${plural(bound, 'of them is', 'of them are')} bound to a variable. `;
}

/** Collects `index → value` pairs into one issue per distinct value. */
interface Bucket {
  readonly indices: number[];
  readonly nodes: NodeSnapshot[];
  readonly sides: Set<string>;
}

function bucketOf(map: Map<number, Bucket>, value: number): Bucket {
  const existing = map.get(value);
  if (existing !== undefined) return existing;
  const created: Bucket = { indices: [], nodes: [], sides: new Set() };
  map.set(value, created);
  return created;
}

function record(bucket: Bucket, index: number, node: NodeSnapshot, side?: string): void {
  // One node may carry the same off-scale value on several sides. It is one layer to
  // fix and must count once, or padding would outscore gaps four to one for free.
  if (bucket.indices[bucket.indices.length - 1] !== index) {
    bucket.indices.push(index);
    bucket.nodes.push(node);
  }
  if (side !== undefined) bucket.sides.add(side);
}

/** `DSA-SPC-001` — an Auto Layout gap that is not on the scale. */
export function ruleGapOffScale(input: SpacingInput): readonly Issue[] {
  if (!input.spacing.usable) return [];

  const buckets = new Map<number, Bucket>();

  for (const { index, node } of input.nodes) {
    const layout = node.autoLayout;
    if (layout === null || !gapIsMeaningful(node)) continue;

    // The counter-axis gap is only a real value on wrapped layouts, which is why the
    // collector stores `null` otherwise rather than `0`.
    const gaps: readonly (readonly [number, string])[] = [
      [layout.itemSpacing, 'gap'],
      ...(layout.wrap && layout.counterAxisSpacing !== null
        ? ([[layout.counterAxisSpacing, 'counter-axis gap']] as const)
        : []),
    ];

    for (const [value, side] of gaps) {
      if (input.spacing.test(value)) continue;
      record(bucketOf(buckets, round(value)), index, node, side);
    }
  }

  return [...buckets.entries()]
    .sort(([a], [b]) => a - b)
    .map(([value, bucket]) => {
      const nearest = input.spacing.nearest(value);
      return buildIssue(input.context, {
        ruleId: 'DSA-SPC-001',
        fingerprint: valueFingerprint('DSA-SPC-001', String(value)),
        title: `${String(value)}px gap is off the spacing scale`,
        detail:
          `${plural(bucket.indices.length, 'Auto Layout frame uses', 'Auto Layout frames use')} ` +
          `a ${String(value)}px ${[...bucket.sides].sort().join(' and ')}, which is not on ${input.spacing.describe}. ` +
          bindingNote(bucket.nodes, ['itemSpacing', 'counterAxisSpacing']) +
          (nearest.length > 0 ? `Nearest scale values: ${nearest.map(String).join(', ')}.` : ''),
        nodeIndices: bucket.indices,
        occurrenceCount: bucket.indices.length,
      });
    });
}

const PADDING_SIDES = [
  ['paddingTop', 'top'],
  ['paddingRight', 'right'],
  ['paddingBottom', 'bottom'],
  ['paddingLeft', 'left'],
] as const;

/**
 * `DSA-SPC-002` — a padding value that is not on the scale.
 *
 * **Grouped by value, not by frame.** `RULES.md`'s detection prose says "one issue per
 * frame listing all offending sides" while its own Fingerprint row — and the machine-
 * checked registry — say `value`. The two cannot both hold. Grouping by value is the
 * reading taken here: it is what the registry asserts and `verify:registry` enforces,
 * it matches `DSA-SPC-001` so gaps and padding read alike, and it is what `UI_SPEC.md`
 * asks for when it warns that node-scoped rules "swamp a genuinely more important
 * single-row finding".
 *
 * What the prose was protecting is kept: a frame with four bad sides is **one**
 * occurrence, not four. See `record`.
 */
export function rulePaddingOffScale(input: SpacingInput): readonly Issue[] {
  if (!input.spacing.usable) return [];

  const buckets = new Map<number, Bucket>();

  for (const { index, node } of input.nodes) {
    const layout = node.autoLayout;
    if (layout === null) continue;

    for (const [field, side] of PADDING_SIDES) {
      const value = layout[field];
      if (input.spacing.test(value)) continue;
      record(bucketOf(buckets, round(value)), index, node, side);
    }
  }

  return [...buckets.entries()]
    .sort(([a], [b]) => a - b)
    .map(([value, bucket]) => {
      const nearest = input.spacing.nearest(value);
      const sides = [...bucket.sides].sort().join(', ');

      return buildIssue(input.context, {
        ruleId: 'DSA-SPC-002',
        fingerprint: valueFingerprint('DSA-SPC-002', String(value)),
        title: `${String(value)}px padding is off the spacing scale`,
        detail:
          `${plural(bucket.indices.length, 'frame has', 'frames have')} ${String(value)}px padding ` +
          `(${sides}), which is not on ${input.spacing.describe}. ` +
          bindingNote(
            bucket.nodes,
            PADDING_SIDES.map(([field]) => field),
          ) +
          (nearest.length > 0 ? `Nearest scale values: ${nearest.map(String).join(', ')}.` : ''),
        nodeIndices: bucket.indices,
        occurrenceCount: bucket.indices.length,
      });
    });
}

/** `DSA-SPC-003` — a corner radius that is not on the radius scale. */
export function ruleRadiusOffScale(input: SpacingInput): readonly Issue[] {
  if (!input.radius.usable) return [];

  const buckets = new Map<number, Bucket>();

  for (const { index, node } of input.nodes) {
    const corners = node.corners;
    if (corners === null) continue;

    // `uniform` is `null` when the four corners differ, so the four are the truth and
    // the aggregate is a convenience. Reading only `uniform` would make every mixed-
    // corner node invisible to this rule.
    const radii =
      corners.uniform === null
        ? [corners.topLeft, corners.topRight, corners.bottomRight, corners.bottomLeft]
        : [corners.uniform];

    for (const radius of radii) {
      // A pill's radius tracks its height, not the scale, and always will.
      if (isFullyRounded(radius, node.width, node.height)) continue;
      if (input.radius.test(radius)) continue;
      record(bucketOf(buckets, round(radius)), index, node);
    }
  }

  return [...buckets.entries()]
    .sort(([a], [b]) => a - b)
    .map(([value, bucket]) => {
      const nearest = input.radius.nearest(value);
      return buildIssue(input.context, {
        ruleId: 'DSA-SPC-003',
        fingerprint: valueFingerprint('DSA-SPC-003', String(value)),
        title: `${String(value)}px radius is off the radius scale`,
        detail:
          `${plural(bucket.indices.length, 'layer uses', 'layers use')} a ${String(value)}px corner radius, ` +
          `which is not on ${input.radius.describe}. ` +
          (nearest.length > 0 ? `Nearest scale values: ${nearest.map(String).join(', ')}.` : ''),
        nodeIndices: bucket.indices,
        occurrenceCount: bucket.indices.length,
      });
    });
}

/** `RULES.md`: a value used on fewer than 1% of eligible nodes is rare. */
const RARE_SHARE = 0.01;
/** `RULES.md`: sprawl when rare values exceed 30% of the distinct set. */
const RARE_FRACTION = 0.3;

/**
 * `DSA-SPC-004` — the file uses too many distinct spacing values.
 *
 * **File-level, and deliberately so.** `RULES.md`: SPEC.md's "mixed spacing values" is
 * a property of the file, not of any one node, "and this is the honest way to express
 * it". It needs no scale — it counts what is there — so it is the one rule in the
 * category that still speaks when nothing is configured.
 */
export function ruleScaleSprawl(input: SpacingInput): readonly Issue[] {
  const counts = new Map<number, number>();
  const firstSeen = new Map<number, number>();

  for (const { index, node } of input.nodes) {
    const layout = node.autoLayout;
    if (layout === null) continue;

    const values = [
      ...(gapIsMeaningful(node) ? [layout.itemSpacing] : []),
      ...(layout.wrap && layout.counterAxisSpacing !== null && gapIsMeaningful(node)
        ? [layout.counterAxisSpacing]
        : []),
      layout.paddingTop,
      layout.paddingRight,
      layout.paddingBottom,
      layout.paddingLeft,
    ];

    // Zero is the absence of spacing, not a spacing value the system chose. Counting
    // it would put `0` in every file's distinct set and shift the sprawl threshold by
    // one for no information.
    for (const value of new Set(values.filter((value) => Math.abs(value) >= 0.0005))) {
      const key = round(value);
      counts.set(key, (counts.get(key) ?? 0) + 1);
      if (!firstSeen.has(key)) firstSeen.set(key, index);
    }
  }

  const distinct = counts.size;
  if (distinct === 0) return [];

  const limit = input.project.detection.thresholds.maxSpacingValues;
  const rareBelow = input.eligibleCount * RARE_SHARE;
  const rare = [...counts.values()].filter((count) => count < rareBelow).length;

  const overLimit = distinct > limit;
  const rareHeavy = rare > distinct * RARE_FRACTION;
  if (!overLimit && !rareHeavy) return [];

  const reason = overLimit
    ? `A healthy system typically uses 8–12; this file is over the configured limit of ${String(limit)}. `
    : `${plural(rare, 'of them is', 'of them are')} used on fewer than 1% of eligible layers, ` +
      'which is the signature of values that arrived one at a time rather than by design. ';

  // One representative node per value, sorted, so the finding is navigable without
  // carrying every frame in the file — and stable between two scans.
  const representatives = [...firstSeen.entries()]
    .sort(([a], [b]) => a - b)
    .map(([, index]) => index);

  return [
    buildIssue(input.context, {
      ruleId: 'DSA-SPC-004',
      fingerprint: valueFingerprint('DSA-SPC-004', String(distinct)),
      title: `${String(distinct)} distinct spacing values are in use`,
      detail:
        reason +
        `Values: ${[...counts.keys()]
          .sort((a, b) => a - b)
          .map(String)
          .join(', ')}.`,
      nodeIndices: representatives,
      // **One violation, not one per value.** `HEALTH_SCORE.md` scores this rule
      // "damped (n = 1)": it is a single observation about the file, and letting it
      // scale with the number of values would punish the same fact repeatedly.
      occurrenceCount: 1,
    }),
  ];
}

/** `RULES.md`: sides differing by no more than this are a nudge, not a decision. */
const NUDGE_TOLERANCE = 2;

/**
 * `DSA-SPC-005` — padding whose sides differ by ≤2px without being equal.
 *
 * `16/16/16/17` — "almost always an accidental nudge rather than intent". Node
 * fingerprinted, because the evidence is the specific frame rather than a value.
 *
 * Needs no scale: it compares the sides to each other, so it holds whatever the team's
 * scale is and even when they have not set one.
 */
export function ruleNearSymmetricPadding(input: SpacingInput): readonly Issue[] {
  const issues: Issue[] = [];

  for (const { index, node } of input.nodes) {
    const layout = node.autoLayout;
    if (layout === null) continue;

    const sides = [
      layout.paddingTop,
      layout.paddingRight,
      layout.paddingBottom,
      layout.paddingLeft,
    ];
    const min = Math.min(...sides);
    const max = Math.max(...sides);

    // Equal is symmetry, which is the intent. A spread beyond the tolerance is a
    // deliberate asymmetry — `24` top against `16` sides is a designed relationship,
    // and this rule has nothing to say about it.
    if (max - min <= 0.0005) continue;
    if (max - min > NUDGE_TOLERANCE) continue;

    issues.push(
      buildIssue(input.context, {
        ruleId: 'DSA-SPC-005',
        fingerprint: nodeFingerprint('DSA-SPC-005', node.id),
        title: 'Padding is nearly, but not quite, symmetric',
        detail:
          `${node.name} has padding ${sides.map(String).join('/')} (top/right/bottom/left). ` +
          `The sides differ by ${String(round(max - min))}px, which is usually a nudge rather than a decision.`,
        nodeIndices: [index],
        occurrenceCount: 1,
      }),
    );
  }

  return issues;
}

export const SPACING_RULES: readonly ((input: SpacingInput) => readonly Issue[])[] = [
  ruleGapOffScale,
  rulePaddingOffScale,
  ruleRadiusOffScale,
  ruleScaleSprawl,
  ruleNearSymmetricPadding,
];
