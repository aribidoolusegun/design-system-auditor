/**
 * The four layout rules — `RULES.md` §4, M7.
 *
 * The category is **structural**: `RULES.md` §4 opens by saying so, and hands every
 * numeric padding and gap question to §5. So nothing here compares a value to a scale;
 * these rules ask what shape the tree is in.
 *
 * The recurring guards:
 *
 * - **evidence before volume** — LAY-001 requires two independent geometric conditions,
 *   because a rule that fired on every unlaid frame would flag half of any real file
 * - **ignored children are not evidence** (D2) — they cannot reach a threshold or
 *   establish an alignment they were excluded from
 * - **unknown geometry is not compliance and not a defect** — a node with no readable
 *   bounds simply drops out of the population
 * - **no name, page or size heuristics** — the ignore pipeline owns exclusions
 */

import {
  type BoundingBox,
  type FileSnapshot,
  type Issue,
  type NodeSnapshot,
  type ProjectSettings,
} from '../../types/index';
import type { EligibilityReport } from '../../types/index';
import { buildIssue, nodeFingerprint, plural } from '../rules/context';
import type { AnalyserContext } from '../rules/context';
import {
  auditableChildren,
  closeEnough,
  extentOf,
  stackEvidence,
  type ChildIndex,
} from './geometry';

export interface LayoutInput {
  readonly context: AnalyserContext;
  readonly snapshot: FileSnapshot;
  readonly project: ProjectSettings;
  readonly eligibility: EligibilityReport;
  /** Eligible nodes, paired with their index. Gathered once for all four rules. */
  readonly nodes: readonly { readonly index: number; readonly node: NodeSnapshot }[];
  readonly children: ChildIndex;
  /** `detection.thresholds.autoLayoutAlignTolerance`, in pixels. */
  readonly tolerance: number;
}

/** `RULES.md` LAY-001 and LAY-002: "≥ 3 children". */
const MIN_CHILDREN = 3;

const kidsOf = (input: LayoutInput, index: number) =>
  auditableChildren(input.snapshot, input.eligibility, input.children[index] ?? []);

const readable = (node: NodeSnapshot): BoundingBox | null => node.absoluteBoundingBox ?? null;

/**
 * The shared body of `DSA-LAY-001` and `DSA-LAY-002`.
 *
 * `RULES.md` defines LAY-002 as "GROUP nodes with ≥ 3 children meeting **LAY-001's
 * alignment test**", so the test lives in one place. The rules differ in which nodes
 * they consider and in what they say, not in what counts as evidence.
 */
function stacks(
  input: LayoutInput,
  accepts: (node: NodeSnapshot) => boolean,
): readonly {
  index: number;
  node: NodeSnapshot;
  axis: 'HORIZONTAL' | 'VERTICAL';
  count: number;
}[] {
  const found: {
    index: number;
    node: NodeSnapshot;
    axis: 'HORIZONTAL' | 'VERTICAL';
    count: number;
  }[] = [];

  for (const { index, node } of input.nodes) {
    if (!accepts(node)) continue;

    // Cheap gate first: `childCount` is on the node, so most candidates are rejected
    // without touching the index at all. It counts *all* children, so it can only
    // over-admit here — D2's filtering below is what decides.
    if (node.childCount < MIN_CHILDREN) continue;

    const kids = kidsOf(input, index);
    if (kids.length < MIN_CHILDREN) continue;

    const evidence = stackEvidence(
      kids.map((kid) => kid.box),
      input.tolerance,
    );
    if (evidence === null) continue;

    found.push({ index, node, axis: evidence.axis, count: kids.length });
  }

  return found;
}

/** `DSA-LAY-001` — a frame whose children are already laid out by hand. */
export function ruleFrameShouldUseAutoLayout(input: LayoutInput): readonly Issue[] {
  const candidates = stacks(
    input,
    (node) => node.autoLayout === null && node.type !== 'GROUP' && node.type !== 'PAGE',
  );

  return candidates.map(({ index, node, axis, count }) =>
    buildIssue(input.context, {
      ruleId: 'DSA-LAY-001',
      fingerprint: nodeFingerprint('DSA-LAY-001', node.id),
      title: 'Frame should use Auto Layout',
      detail:
        `${node.name} arranges ${plural(count, 'child', 'children')} in an evenly distributed ` +
        `${axis === 'VERTICAL' ? 'vertical' : 'horizontal'} stack without Auto Layout. ` +
        'Auto Layout would make this resilient to content change.',
      nodeIndices: [index],
      occurrenceCount: 1,
    }),
  );
}

/** `DSA-LAY-002` — a group doing a frame's job. */
export function ruleGroupInsteadOfFrame(input: LayoutInput): readonly Issue[] {
  const candidates = stacks(input, (node) => node.type === 'GROUP');

  return candidates.map(({ index, node, axis, count }) =>
    buildIssue(input.context, {
      ruleId: 'DSA-LAY-002',
      fingerprint: nodeFingerprint('DSA-LAY-002', node.id),
      title: 'Group used instead of a frame',
      detail:
        `${node.name} arranges ${plural(count, 'child', 'children')} in an evenly distributed ` +
        `${axis === 'VERTICAL' ? 'vertical' : 'horizontal'} stack. Groups cannot hold Auto Layout, ` +
        'padding, fills or constraints — replace it with a frame.',
      nodeIndices: [index],
      occurrenceCount: 1,
    }),
  );
}

/**
 * `DSA-LAY-003` — an Auto Layout frame that is already hugging, but by hand.
 *
 * > *"fixed width or height where content bounds plus padding equal the fixed
 * > dimension within 1px — i.e. it is already hugging, but brittlely."*
 *
 * The point is that it *looks* right and stops being right the moment the content
 * changes, which no static review catches.
 *
 * **A filling child disqualifies its axis** — found by the real-Figma heuristic pass,
 * 16 August 2026. A child with `layoutSizing* === 'FILL'` stretches to the parent's
 * inner box *by definition*, so `content + padding === parentSize` holds always and
 * evidences nothing about hand-sizing. It also makes the frame's hug size
 * indeterminate, because the child's intrinsic minimum is not observable.
 *
 * Left in, the rule fired on every fixed-size Auto Layout frame with a filling child —
 * text fields, buttons, cards, list rows, the dominant pattern in a design system —
 * and told the user to set it to hug, which would collapse the frame to the child's
 * intrinsic width and change the design. Advice that breaks the file is worse than no
 * advice at all.
 */
export function ruleFixedWhereHugFits(input: LayoutInput): readonly Issue[] {
  const issues: Issue[] = [];

  for (const { index, node } of input.nodes) {
    const layout = node.autoLayout;
    if (layout === null) continue;

    const kids = kidsOf(input, index).filter(
      // An absolutely-positioned child sits outside the layout flow, so the frame does
      // not size itself around it. Counting one would make a correctly hugging frame
      // look wrong — and its absence is why this needed a collector field.
      (kid) => kid.node.layoutPositioning !== 'ABSOLUTE',
    );
    if (kids.length === 0) continue;

    const boxes = kids.map((kid) => kid.box);
    const offenders: string[] = [];

    if (layout.counterAxisSizing === 'FIXED' || layout.primaryAxisSizing === 'FIXED') {
      // An axis with a filling child cannot be judged: the equality is guaranteed by
      // the fill rather than earned by hand-sizing, and the hug size is unknowable.
      const fillsWidth = kids.some((kid) => kid.node.layoutSizingHorizontal === 'FILL');
      const fillsHeight = kids.some((kid) => kid.node.layoutSizingVertical === 'FILL');

      const horizontal = extentOf(boxes, 'x');
      const vertical = extentOf(boxes, 'y');

      const fixedWidth =
        layout.mode === 'HORIZONTAL' ? layout.primaryAxisSizing : layout.counterAxisSizing;
      const fixedHeight =
        layout.mode === 'HORIZONTAL' ? layout.counterAxisSizing : layout.primaryAxisSizing;

      if (
        fixedWidth === 'FIXED' &&
        !fillsWidth &&
        horizontal !== null &&
        closeEnough(
          horizontal.max - horizontal.min + layout.paddingLeft + layout.paddingRight,
          node.width,
        )
      ) {
        offenders.push('width');
      }

      if (
        fixedHeight === 'FIXED' &&
        !fillsHeight &&
        vertical !== null &&
        closeEnough(
          vertical.max - vertical.min + layout.paddingTop + layout.paddingBottom,
          node.height,
        )
      ) {
        offenders.push('height');
      }
    }

    if (offenders.length === 0) continue;

    issues.push(
      buildIssue(input.context, {
        ruleId: 'DSA-LAY-003',
        fingerprint: nodeFingerprint('DSA-LAY-003', node.id),
        title: 'Fixed sizing where hug is appropriate',
        detail:
          `${node.name} has a fixed ${offenders.join(' and ')}, but its content plus padding ` +
          'already fills it exactly. It looks correct and stops being correct the moment the ' +
          `content changes — set the ${offenders.join(' and ')} to hug instead.`,
        nodeIndices: [index],
        occurrenceCount: 1,
      }),
    );
  }

  return issues;
}

/**
 * `DSA-LAY-004` — a wrapper frame that contributes nothing.
 *
 * > *"exactly one child, no fill, no stroke, no effects, no padding, and dimensions
 * > matching the child within 1px. **Reported per chain, not per frame**, so a
 * > five-deep nest is one issue."*
 *
 * **The effects condition is why the collector gained `hasVisibleEffects`.** A frame
 * whose only job is to carry a drop shadow satisfies every other condition, and
 * calling it redundant would be exactly backwards — it is the thing rendering the
 * shadow. Unknown effect information is treated as "cannot say", never as "none".
 */
export function ruleRedundantWrapper(input: LayoutInput): readonly Issue[] {
  const isWrapper = new Set<number>();

  for (const { index, node } of input.nodes) {
    if (node.type !== 'FRAME' && node.type !== 'GROUP') continue;
    if (node.childCount !== 1) continue;

    // `=== false` deliberately, not `!== true`. An absent flag means the effects were
    // not readable, and a wrapper we cannot clear is a wrapper we do not report.
    if (node.hasVisibleEffects !== false) continue;
    if (node.fills.some((paint) => paint.visible)) continue;
    if (node.strokes.some((paint) => paint.visible)) continue;

    const layout = node.autoLayout;
    if (
      layout !== null &&
      (layout.paddingTop !== 0 ||
        layout.paddingRight !== 0 ||
        layout.paddingBottom !== 0 ||
        layout.paddingLeft !== 0)
    ) {
      continue;
    }

    const kids = kidsOf(input, index);
    const only = kids[0];
    if (kids.length !== 1 || only === undefined) continue;

    const box = readable(node);
    if (box === null) continue;
    if (!closeEnough(box.width, only.box.width) || !closeEnough(box.height, only.box.height)) {
      continue;
    }

    isWrapper.add(index);
  }

  if (isWrapper.size === 0) return [];

  /**
   * One issue per **chain**, not per frame.
   *
   * A wrapper whose parent is also a wrapper is not the top of anything, so it is
   * reported through its ancestor. Because `parentIndex[i] < i`, walking up terminates
   * and the whole collapse stays O(n).
   */
  const issues: Issue[] = [];

  for (const index of [...isWrapper].sort((a, b) => a - b)) {
    const parent = input.snapshot.parentIndex[index];
    if (parent !== undefined && isWrapper.has(parent)) continue;

    let depth = 1;
    let cursor = index;
    for (;;) {
      const next = input.children[cursor]?.[0];
      if (next === undefined || !isWrapper.has(next)) break;
      depth += 1;
      cursor = next;
    }

    const node = input.snapshot.nodes[index];
    if (node === undefined) continue;

    issues.push(
      buildIssue(input.context, {
        ruleId: 'DSA-LAY-004',
        fingerprint: nodeFingerprint('DSA-LAY-004', node.id),
        title: depth > 1 ? `${String(depth)} nested wrapper frames` : 'Redundant wrapper frame',
        detail:
          `${node.name} holds a single child at the same size, with no fill, stroke, effect ` +
          `or padding of its own. ` +
          (depth > 1
            ? `${String(depth)} such frames are nested here and can be removed together.`
            : 'It can be removed without changing anything on the canvas.'),
        nodeIndices: [index],
        occurrenceCount: 1,
      }),
    );
  }

  return issues;
}

export const LAYOUT_RULES: readonly ((input: LayoutInput) => readonly Issue[])[] = [
  ruleFrameShouldUseAutoLayout,
  ruleGroupInsteadOfFrame,
  ruleFixedWhereHugFits,
  ruleRedundantWrapper,
];
