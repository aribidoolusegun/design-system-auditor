import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PROJECT_SETTINGS,
  DEFAULT_USER_SETTINGS,
  NO_PARENT,
  type AutoLayoutSnapshot,
  type BoundingBox,
  type FileSnapshot,
  type NodeSnapshot,
  type ProjectSettings,
} from '../../types/index';
import { runExclusionPipeline } from '../exclusions/pipeline';
import { analyseLayout } from './index';
import { childIndex, consistentGaps, sharesAlignment, stackEvidence } from './geometry';

/**
 * The layout analyser — `RULES.md` §4, M7.
 *
 * **Structural, not numeric.** §4 hands every padding and gap *value* to §5, so nothing
 * here compares against a scale; these rules ask what shape the tree is in.
 *
 * The rule that decides whether the category is trusted is `DSA-LAY-001`, and
 * `RULES.md` says why in its own words: a loose version "would flag half of every file
 * and destroy the tool's credibility in the first thirty seconds". Roughly half of
 * these tests exist to prove the two-condition test actually refuses.
 */

let counter = 0;

const box = (x: number, y: number, width: number, height: number): BoundingBox => ({
  x,
  y,
  width,
  height,
});

function layout(over: Partial<AutoLayoutSnapshot> = {}): AutoLayoutSnapshot {
  return {
    mode: 'VERTICAL',
    wrap: false,
    itemSpacing: 8,
    counterAxisSpacing: null,
    paddingTop: 0,
    paddingRight: 0,
    paddingBottom: 0,
    paddingLeft: 0,
    primaryAxisSizing: 'AUTO',
    counterAxisSizing: 'AUTO',
    ...over,
  };
}

function node(over: Partial<NodeSnapshot> = {}): NodeSnapshot {
  counter += 1;
  return {
    id: `n${String(counter)}`,
    name: 'Frame',
    type: 'FRAME',
    pageIndex: 0,
    depth: 1,
    visible: true,
    effectivelyHidden: false,
    locked: false,
    opacity: 1,
    effectiveOpacity: 1,
    width: 100,
    height: 100,
    fills: [],
    strokes: [],
    strokeWeights: null,
    corners: null,
    styles: { fill: null, stroke: null, text: null, effect: null, grid: null },
    boundVariables: { byField: {}, cornerRadiusFullyBound: false, strokeWeightFullyBound: false },
    autoLayout: null,
    text: null,
    component: null,
    insideInstance: false,
    childCount: 0,
    hasVisibleEffects: false,
    ...over,
  };
}

/**
 * Builds a parent with children and the `parentIndex` that ties them together.
 *
 * The parent is index 0 and children follow, which preserves the walk's `parentIndex[i]
 * < i` invariant — the property the reverse index relies on for document ordering.
 */
function tree(
  parent: Partial<NodeSnapshot>,
  children: readonly Partial<NodeSnapshot>[],
): FileSnapshot {
  const nodes: NodeSnapshot[] = [
    node({ ...parent, childCount: parent.childCount ?? children.length }),
    ...children.map((child) => node(child)),
  ];
  return snapshot(nodes, [NO_PARENT, ...children.map(() => 0)]);
}

function snapshot(nodes: readonly NodeSnapshot[], parentIndex: readonly number[]): FileSnapshot {
  return {
    schemaVersion: 1,
    capturedAt: '2026-08-16T00:00:00.000Z',
    scope: { kind: 'file' },
    fileName: 'Design System',
    stats: {
      nodesVisited: nodes.length,
      pagesScanned: 1,
      durationMs: 0,
      truncated: false,
      truncatedReason: null,
      excludedCount: 0,
    },
    eligibleNodes: { colour: 0, typography: 0, layout: 0, spacing: 0, component: 0, variable: 0 },
    pages: [{ id: 'p', name: 'Components', nodeCount: nodes.length }],
    nodes,
    parentIndex,
    localStyles: [],
    localVariables: [],
    variableCollections: [],
  };
}

const run = (file: FileSnapshot, project: ProjectSettings = DEFAULT_PROJECT_SETTINGS) =>
  analyseLayout(file, {
    project,
    performance: DEFAULT_USER_SETTINGS.performance,
    eligibility: runExclusionPipeline(file, project),
  });

const of = (
  file: FileSnapshot,
  ruleId: string,
  project: ProjectSettings = DEFAULT_PROJECT_SETTINGS,
) => run(file, project).issues.filter((issue) => issue.ruleId === ruleId);

/** Three cards in a left-aligned vertical stack, evenly spaced — the canonical case. */
const stackedChildren = [
  { absoluteBoundingBox: box(0, 0, 200, 50) },
  { absoluteBoundingBox: box(0, 60, 200, 50) },
  { absoluteBoundingBox: box(0, 120, 200, 50) },
];

// ── geometry ───────────────────────────────────────────────────────────────

describe('the geometry helpers', () => {
  it('inverts parentIndex in document order', () => {
    const file = tree({}, [{}, {}, {}]);
    expect(childIndex(file)[0]).toEqual([1, 2, 3]);
  });

  it('recognises leading, centre and trailing alignment — D1', () => {
    const leading = [box(0, 0, 10, 10), box(0, 20, 40, 10)];
    const centre = [box(0, 0, 40, 10), box(15, 20, 10, 10)];
    const trailing = [box(0, 0, 40, 10), box(30, 20, 10, 10)];

    expect(sharesAlignment(leading, 'x', 2)).toBe(true);
    expect(sharesAlignment(centre, 'x', 2)).toBe(true);
    expect(sharesAlignment(trailing, 'x', 2)).toBe(true);
  });

  it('refuses boxes that share no alignment at all', () => {
    expect(sharesAlignment([box(0, 0, 10, 10), box(37, 20, 22, 10)], 'x', 2)).toBe(false);
  });

  it('measures gaps in visual order, not document order', () => {
    // A reordered layer list must not change the answer.
    const forwards = [box(0, 0, 10, 10), box(0, 20, 10, 10), box(0, 40, 10, 10)];
    const shuffled = [forwards[2], forwards[0], forwards[1]] as BoundingBox[];

    expect(consistentGaps(forwards, 'y', 2)).toBe(10);
    expect(consistentGaps(shuffled, 'y', 2)).toBe(10);
  });

  it('rejects uneven gaps', () => {
    expect(
      consistentGaps([box(0, 0, 10, 10), box(0, 20, 10, 10), box(0, 60, 10, 10)], 'y', 2),
    ).toBeNull();
  });

  it('rejects consistently overlapping children as not separated', () => {
    // Auto Layout permits negative spacing, but `RULES.md` asks about children
    // "separated by consistent gaps". Vector paths stacked at one origin overlap
    // consistently and are not a distributed stack — admitting them made the rule
    // report icons, which is exactly the credibility damage the spec warns about.
    expect(
      consistentGaps([box(0, 0, 10, 10), box(0, 4, 10, 10), box(0, 8, 10, 10)], 'y', 2),
    ).toBeNull();
  });

  it('still accepts a flush stack with no gap at all', () => {
    expect(
      consistentGaps([box(0, 0, 10, 10), box(0, 10, 10, 10), box(0, 20, 10, 10)], 'y', 2),
    ).toBe(0);
  });

  it('requires both conditions, never one', () => {
    // Aligned but unevenly spaced — the single most likely false positive, and the
    // reason `RULES.md` insists on both.
    const alignedOnly = [box(0, 0, 10, 10), box(0, 20, 10, 10), box(0, 100, 10, 10)];
    expect(stackEvidence(alignedOnly, 2)).toBeNull();

    // Evenly spaced but not aligned on the other axis.
    const spacedOnly = [box(0, 0, 10, 10), box(50, 20, 10, 10), box(100, 40, 10, 10)];
    expect(stackEvidence(spacedOnly, 2)).toBeNull();
  });
});

// ── DSA-LAY-001 ────────────────────────────────────────────────────────────

describe('DSA-LAY-001 — frame should use Auto Layout', () => {
  it('flags an evenly distributed, aligned stack', () => {
    const [issue] = of(tree({ name: 'Section' }, stackedChildren), 'DSA-LAY-001');

    expect(issue?.title).toBe('Frame should use Auto Layout');
    expect(issue?.detail).toContain('vertical');
    expect(issue?.occurrenceCount).toBe(1);
  });

  it('D1 · a centre-aligned stack is eligible', () => {
    // The locked decision. Centred compositions are as deliberate as left-aligned ones
    // and are exactly what a literal reading of "edge" would have missed.
    const centred = tree({}, [
      { absoluteBoundingBox: box(50, 0, 100, 50) },
      { absoluteBoundingBox: box(25, 60, 150, 50) },
      { absoluteBoundingBox: box(75, 120, 50, 50) },
    ]);
    expect(of(centred, 'DSA-LAY-001')).toHaveLength(1);
  });

  it('says nothing about a frame that already has Auto Layout', () => {
    expect(of(tree({ autoLayout: layout() }, stackedChildren), 'DSA-LAY-001')).toHaveLength(0);
  });

  it('says nothing about a loose canvas frame', () => {
    // Scattered children are the ordinary structural frame the naive rule would have
    // destroyed the category with.
    const scattered = tree({}, [
      { absoluteBoundingBox: box(0, 0, 100, 40) },
      { absoluteBoundingBox: box(230, 91, 60, 60) },
      { absoluteBoundingBox: box(17, 400, 300, 20) },
    ]);
    expect(of(scattered, 'DSA-LAY-001')).toHaveLength(0);
  });

  it('says nothing below three children', () => {
    expect(of(tree({}, stackedChildren.slice(0, 2)), 'DSA-LAY-001')).toHaveLength(0);
  });

  it('D2 · an ignored child cannot push a frame over the threshold', () => {
    // Two real cards and one icon. The icon is layout-exempt, so this is a two-child
    // frame — and must stay silent even though `childCount` says three.
    const withIcon = tree({}, [
      { absoluteBoundingBox: box(0, 0, 200, 50) },
      { absoluteBoundingBox: box(0, 60, 200, 50) },
      {
        name: 'icon/chevron',
        type: 'FRAME',
        width: 24,
        height: 24,
        absoluteBoundingBox: box(0, 120, 24, 24),
      },
    ]);
    expect(of(withIcon, 'DSA-LAY-001')).toHaveLength(0);
  });

  it('D2 · an ignored child cannot establish the alignment either', () => {
    // Three real children that are *not* an even stack, plus an exempt icon that would
    // complete one. The evidence must come only from auditable children.
    const misled = tree({}, [
      { absoluteBoundingBox: box(0, 0, 200, 50) },
      { absoluteBoundingBox: box(0, 60, 200, 50) },
      { absoluteBoundingBox: box(0, 400, 200, 50) },
      {
        name: 'icon/star',
        type: 'FRAME',
        width: 24,
        height: 24,
        absoluteBoundingBox: box(0, 120, 200, 50),
      },
    ]);
    expect(of(misled, 'DSA-LAY-001')).toHaveLength(0);
  });

  it('ignores a child with no readable bounds rather than guessing', () => {
    const partial = tree({}, [
      { absoluteBoundingBox: box(0, 0, 200, 50) },
      { absoluteBoundingBox: box(0, 60, 200, 50) },
      { absoluteBoundingBox: null },
    ]);
    expect(of(partial, 'DSA-LAY-001')).toHaveLength(0);
  });

  it('never flags a GROUP — that is LAY-002 s job', () => {
    expect(of(tree({ type: 'GROUP' }, stackedChildren), 'DSA-LAY-001')).toHaveLength(0);
  });

  it('audits components and instances like any other frame', () => {
    expect(of(tree({ type: 'COMPONENT' }, stackedChildren), 'DSA-LAY-001')).toHaveLength(1);
    expect(of(tree({ type: 'INSTANCE' }, stackedChildren), 'DSA-LAY-001')).toHaveLength(1);
  });

  it('is hidden and unscored by default, being heuristic', () => {
    // `SETTINGS.md` §8.2: the analyser always evaluates it and tags the confidence;
    // `showHeuristicFindings` decides downstream. So the rule fires here while the
    // report withholds it — verified end to end in `test/m7-invariants.test.ts`.
    expect(DEFAULT_PROJECT_SETTINGS.showHeuristicFindings).toBe(false);
  });
});

// ── DSA-LAY-002 ────────────────────────────────────────────────────────────

describe('DSA-LAY-002 — group used instead of a frame', () => {
  it('flags a group holding an even stack', () => {
    const [issue] = of(tree({ type: 'GROUP', name: 'Rows' }, stackedChildren), 'DSA-LAY-002');
    expect(issue?.title).toBe('Group used instead of a frame');
    expect(issue?.detail).toContain('Groups cannot hold Auto Layout');
  });

  it('leaves a legitimate artwork group alone', () => {
    // Overlapping vector paths at one origin — what an icon actually is. No consistent
    // gaps, so no evidence, which is why the rule can afford to be low weight.
    const artwork = tree({ type: 'GROUP' }, [
      { absoluteBoundingBox: box(0, 0, 24, 24) },
      { absoluteBoundingBox: box(0, 0, 24, 24) },
      { absoluteBoundingBox: box(2, 2, 20, 20) },
    ]);
    expect(of(artwork, 'DSA-LAY-002')).toHaveLength(0);
  });

  it('applies the same threshold as LAY-001', () => {
    expect(of(tree({ type: 'GROUP' }, stackedChildren.slice(0, 2)), 'DSA-LAY-002')).toHaveLength(0);
  });
});

// ── DSA-LAY-003 ────────────────────────────────────────────────────────────

describe('DSA-LAY-003 — fixed sizing where hug fits', () => {
  const hugging = (
    over: Partial<AutoLayoutSnapshot> = {},
    parent: Partial<NodeSnapshot> = {},
    childSizing: {
      horizontal?: 'FIXED' | 'HUG' | 'FILL';
      vertical?: 'FIXED' | 'HUG' | 'FILL';
    } = {},
  ) => {
    const sizing = {
      ...(childSizing.horizontal === undefined
        ? {}
        : { layoutSizingHorizontal: childSizing.horizontal }),
      ...(childSizing.vertical === undefined ? {} : { layoutSizingVertical: childSizing.vertical }),
    };

    return tree(
      {
        ...parent,
        width: 232,
        height: 116,
        absoluteBoundingBox: box(0, 0, 232, 116),
        autoLayout: layout({
          mode: 'VERTICAL',
          paddingTop: 16,
          paddingBottom: 16,
          paddingLeft: 16,
          paddingRight: 16,
          counterAxisSizing: 'FIXED',
          primaryAxisSizing: 'FIXED',
          ...over,
        }),
      },
      [
        { ...sizing, absoluteBoundingBox: box(16, 16, 200, 40) },
        { ...sizing, absoluteBoundingBox: box(16, 60, 200, 40) },
      ],
    );
  };

  it('flags a frame whose content already fills its fixed size', () => {
    const [issue] = of(hugging(), 'DSA-LAY-003');
    expect(issue?.title).toBe('Fixed sizing where hug is appropriate');
    expect(issue?.detail).toContain('width and height');
  });

  it('says nothing when the frame already hugs', () => {
    expect(
      of(hugging({ counterAxisSizing: 'AUTO', primaryAxisSizing: 'AUTO' }), 'DSA-LAY-003'),
    ).toHaveLength(0);
  });

  it('says nothing when the fixed size genuinely exceeds the content', () => {
    // A frame with deliberate slack is not brittle — it is a decision.
    const roomy = tree(
      {
        width: 400,
        height: 300,
        absoluteBoundingBox: box(0, 0, 400, 300),
        autoLayout: layout({ counterAxisSizing: 'FIXED', primaryAxisSizing: 'FIXED' }),
      },
      [{ absoluteBoundingBox: box(0, 0, 100, 40) }],
    );
    expect(of(roomy, 'DSA-LAY-003')).toHaveLength(0);
  });

  it('excludes an absolutely-positioned child from the content bounds', () => {
    // The child is out of flow, so the frame does not size itself around it. Counting
    // it would make this correctly-slack frame look like it was hugging.
    const withAbsolute = tree(
      {
        width: 400,
        height: 300,
        absoluteBoundingBox: box(0, 0, 400, 300),
        autoLayout: layout({ counterAxisSizing: 'FIXED', primaryAxisSizing: 'FIXED' }),
      },
      [
        { absoluteBoundingBox: box(0, 0, 100, 40) },
        { layoutPositioning: 'ABSOLUTE', absoluteBoundingBox: box(0, 0, 400, 300) },
      ],
    );
    expect(of(withAbsolute, 'DSA-LAY-003')).toHaveLength(0);
  });

  it('says nothing about a frame with no Auto Layout', () => {
    expect(of(tree({}, stackedChildren), 'DSA-LAY-003')).toHaveLength(0);
  });

  it('says nothing when children fill both measured axes', () => {
    // Found on the real file, 16 August 2026. A filling child stretches to the
    // parent's inner box *by definition*, so content + padding equals the fixed
    // dimension always — it evidences nothing about hand-sizing. The rule fired on
    // every fixed-size Auto Layout frame with a filling child, which in a design
    // system is text fields, buttons, cards and list rows.
    expect(
      of(hugging({}, {}, { horizontal: 'FILL', vertical: 'FILL' }), 'DSA-LAY-003'),
    ).toHaveLength(0);
  });

  it('disqualifies one axis at a time, not the whole frame', () => {
    // A child filling horizontally says nothing about whether the *height* was
    // hand-sized, so the height must still be judged.
    const [issue] = of(hugging({}, {}, { horizontal: 'FILL' }), 'DSA-LAY-003');

    expect(issue?.detail).toContain('fixed height');
    expect(issue?.detail).not.toContain('width');
  });

  it('treats unknown sizing as unknown, not as filling', () => {
    // A snapshot from before this fix, or a node type Figma does not expose sizing
    // for. Absent must not silently disqualify the axis — that would turn a real
    // finding off for every older snapshot.
    expect(of(hugging(), 'DSA-LAY-003')).toHaveLength(1);
  });
});

// ── DSA-LAY-004 ────────────────────────────────────────────────────────────

describe('DSA-LAY-004 — redundant wrapper', () => {
  const wrapper = (over: Partial<NodeSnapshot> = {}) =>
    tree({ name: 'Wrapper', width: 200, absoluteBoundingBox: box(0, 0, 200, 100), ...over }, [
      { absoluteBoundingBox: box(0, 0, 200, 100) },
    ]);

  it('flags a wrapper that contributes nothing', () => {
    const [issue] = of(wrapper(), 'DSA-LAY-004');
    expect(issue?.title).toBe('Redundant wrapper frame');
    expect(issue?.detail).toContain('can be removed');
  });

  it('D3 · a wrapper carrying a visible drop shadow is not redundant', () => {
    // The locked decision, and the reason the collector gained `hasVisibleEffects`.
    // This wrapper is the only thing rendering the shadow — it is load-bearing.
    expect(of(wrapper({ hasVisibleEffects: true }), 'DSA-LAY-004')).toHaveLength(0);
  });

  it('D3 · unknown effect information is never treated as "no effects"', () => {
    // A snapshot from before M7, or a node whose effects were unreadable. The rule
    // requires an explicit `false`, so silence is the conservative answer.
    const parent: NodeSnapshot = {
      ...node({ name: 'Wrapper', childCount: 1, absoluteBoundingBox: box(0, 0, 200, 100) }),
    };
    delete (parent as { hasVisibleEffects?: boolean }).hasVisibleEffects;

    const child = node({ absoluteBoundingBox: box(0, 0, 200, 100) });
    expect(of(snapshot([parent, child], [NO_PARENT, 0]), 'DSA-LAY-004')).toHaveLength(0);
  });

  it('respects a fill, a stroke and padding as reasons to exist', () => {
    const filled = wrapper({
      fills: [{ kind: 'solid', visible: true, opacity: 1, colour: { r: 1, g: 1, b: 1, a: 1 } }],
    });
    const stroked = wrapper({
      strokes: [{ kind: 'solid', visible: true, opacity: 1, colour: { r: 0, g: 0, b: 0, a: 1 } }],
    });
    const padded = wrapper({ autoLayout: layout({ paddingTop: 8 }) });

    expect(of(filled, 'DSA-LAY-004')).toHaveLength(0);
    expect(of(stroked, 'DSA-LAY-004')).toHaveLength(0);
    expect(of(padded, 'DSA-LAY-004')).toHaveLength(0);
  });

  it('never sees a wholly transparent wrapper, because the pipeline removed it', () => {
    // A node whose only fill is invisible is excluded upstream as `transparent`
    // (`IGNORE_HEURISTICS.md` §9), so it reaches no rule in any category. Recorded
    // here because the rule's own fill test would otherwise look like the reason.
    const invisible = wrapper({
      fills: [{ kind: 'solid', visible: false, opacity: 1, colour: { r: 1, g: 0, b: 0, a: 1 } }],
    });
    expect(of(invisible, 'DSA-LAY-004')).toHaveLength(0);
  });

  it('says nothing when the geometry differs materially from the child', () => {
    const offset = tree({ width: 200, height: 100, absoluteBoundingBox: box(0, 0, 200, 100) }, [
      { absoluteBoundingBox: box(0, 0, 180, 60) },
    ]);
    expect(of(offset, 'DSA-LAY-004')).toHaveLength(0);
  });

  it('says nothing about a frame with more than one child', () => {
    expect(of(tree({}, stackedChildren), 'DSA-LAY-004')).toHaveLength(0);
  });

  it('reports a nested chain once, not once per frame', () => {
    // `RULES.md`: "Reported per chain, not per frame, so a five-deep nest is one issue."
    const nodes = [
      node({ name: 'Outer', childCount: 1, absoluteBoundingBox: box(0, 0, 200, 100) }),
      node({ name: 'Middle', childCount: 1, absoluteBoundingBox: box(0, 0, 200, 100) }),
      node({ name: 'Inner', childCount: 1, absoluteBoundingBox: box(0, 0, 200, 100) }),
      node({ name: 'Content', childCount: 0, absoluteBoundingBox: box(0, 0, 200, 100) }),
    ];
    const issues = of(snapshot(nodes, [NO_PARENT, 0, 1, 2]), 'DSA-LAY-004');

    expect(issues).toHaveLength(1);
    expect(issues[0]?.title).toBe('3 nested wrapper frames');
  });
});

// ── populations and interactions ───────────────────────────────────────────

describe('populations and edges', () => {
  it('an empty file produces nothing', () => {
    expect(run(snapshot([], [])).issues).toEqual([]);
  });

  it('a file with no layout-bearing nodes produces nothing', () => {
    expect(run(tree({ type: 'TEXT', childCount: 0 }, [])).issues).toEqual([]);
  });

  it('two layout rules may report the same node independently', () => {
    // A group of three evenly stacked children that is *also* a redundant wrapper is
    // impossible — but a group can be both LAY-002 and, at a different node, part of a
    // LAY-004 chain. What matters is that no rule suppresses another: `RULES.md`
    // defines no relationship between them, and the TYP-001/003 lock says detection
    // rules do not silence each other.
    const nodes = [
      node({ name: 'Wrapper', childCount: 1, absoluteBoundingBox: box(0, 0, 200, 170) }),
      node({
        name: 'Rows',
        type: 'GROUP',
        childCount: 3,
        absoluteBoundingBox: box(0, 0, 200, 170),
      }),
      node({ absoluteBoundingBox: box(0, 0, 200, 50) }),
      node({ absoluteBoundingBox: box(0, 60, 200, 50) }),
      node({ absoluteBoundingBox: box(0, 120, 200, 50) }),
    ];
    const file = snapshot(nodes, [NO_PARENT, 0, 1, 1, 1]);

    expect(of(file, 'DSA-LAY-004')).toHaveLength(1);
    expect(of(file, 'DSA-LAY-002')).toHaveLength(1);
  });

  it('all four rules are reachable from one snapshot — no rule is silently dead', () => {
    // The question the real-Figma pass raised: LAY-001 and LAY-002 reported zero, so
    // is that the file or a registration/filter failure? This builds one snapshot
    // that satisfies all four and asserts all four fire. If a rule ever stops being
    // registered, reachable, or able to produce evidence, this is what goes red —
    // and a zero on a real file can then be trusted as a fact about the file.
    const nodes = [
      // 0: LAY-001 — no Auto Layout, three evenly spaced aligned children
      node({ name: 'Section', childCount: 3, absoluteBoundingBox: box(0, 0, 200, 170) }),
      node({ absoluteBoundingBox: box(0, 0, 200, 50) }),
      node({ absoluteBoundingBox: box(0, 60, 200, 50) }),
      node({ absoluteBoundingBox: box(0, 120, 200, 50) }),
      // 4: LAY-002 — the same shape, as a GROUP
      node({
        name: 'Rows',
        type: 'GROUP',
        childCount: 3,
        absoluteBoundingBox: box(0, 0, 200, 170),
      }),
      node({ absoluteBoundingBox: box(500, 0, 200, 50) }),
      node({ absoluteBoundingBox: box(500, 60, 200, 50) }),
      node({ absoluteBoundingBox: box(500, 120, 200, 50) }),
      // 8: LAY-003 — fixed sizing that content already fills, nothing filling
      node({
        name: 'Card',
        childCount: 1,
        width: 232,
        height: 72,
        absoluteBoundingBox: box(0, 400, 232, 72),
        autoLayout: layout({
          paddingTop: 16,
          paddingBottom: 16,
          paddingLeft: 16,
          paddingRight: 16,
          counterAxisSizing: 'FIXED',
          primaryAxisSizing: 'FIXED',
        }),
      }),
      node({ absoluteBoundingBox: box(16, 416, 200, 40) }),
      // 10: LAY-004 — a bare single-child wrapper at the same size
      node({ name: 'Wrapper', childCount: 1, absoluteBoundingBox: box(0, 600, 200, 100) }),
      node({ absoluteBoundingBox: box(0, 600, 200, 100) }),
    ];
    const file = snapshot(nodes, [
      NO_PARENT,
      0,
      0,
      0,
      NO_PARENT,
      4,
      4,
      4,
      NO_PARENT,
      8,
      NO_PARENT,
      10,
    ]);

    for (const ruleId of ['DSA-LAY-001', 'DSA-LAY-002', 'DSA-LAY-003', 'DSA-LAY-004']) {
      expect({ ruleId, found: of(file, ruleId).length }).toEqual({ ruleId, found: 1 });
    }
  });

  it('is deterministic across identical runs', () => {
    // The counter is reset so both builds produce identical node ids — otherwise this
    // would test the fixture's id generator rather than the analyser.
    const build = () => {
      counter = 0;
      return tree({ name: 'Section' }, stackedChildren);
    };
    const fingerprints = (file: FileSnapshot) => run(file).issues.map((i) => i.fingerprint);

    expect(fingerprints(build())).toEqual(fingerprints(build()));
  });

  it('handles fractional geometry without splitting or crashing', () => {
    const fractional = tree({}, [
      { absoluteBoundingBox: box(0.5, 0.25, 200.75, 50.5) },
      { absoluteBoundingBox: box(0.5, 60.75, 200.75, 50.5) },
      { absoluteBoundingBox: box(0.5, 121.25, 200.75, 50.5) },
    ]);
    expect(of(fractional, 'DSA-LAY-001')).toHaveLength(1);
  });

  it('tolerates zero-size nodes', () => {
    const zero = tree({ width: 0, height: 0, absoluteBoundingBox: box(0, 0, 0, 0) }, [
      { width: 0, height: 0, absoluteBoundingBox: box(0, 0, 0, 0) },
    ]);
    expect(() => run(zero)).not.toThrow();
  });

  it('builds the child index for a very wide parent in order', () => {
    // 5,000 siblings. The reverse index makes this linear; scanning the node array
    // once per parent — the implementation this module exists to avoid — would not.
    const kids = Array.from({ length: 5_000 }, (_, i) =>
      node({ absoluteBoundingBox: box(0, i * 60, 200, 50) }),
    );
    const file = snapshot(
      [node({ childCount: kids.length }), ...kids],
      [NO_PARENT, ...kids.map(() => 0)],
    );

    const index = childIndex(file);
    expect(index[0]).toHaveLength(5_000);
    expect(index[0]?.[0]).toBe(1);
    expect(index[0]?.[4_999]).toBe(5_000);
    expect(() => run(file)).not.toThrow();
  });

  it('reports every eligible stack in a file full of them', () => {
    // 200 ordinary sections rather than one enormous parent: a single frame holding
    // thousands of children is classified as an *illustration* by the ignore pipeline
    // and never reaches the rule, which would have made this measure nothing.
    const nodes: NodeSnapshot[] = [];

    for (let section = 0; section < 200; section += 1) {
      nodes.push(
        node({ name: 'Section', childCount: 3, absoluteBoundingBox: box(0, 0, 200, 170) }),
      );
      for (let k = 0; k < 3; k += 1) {
        nodes.push(node({ absoluteBoundingBox: box(0, k * 60, 200, 50) }));
      }
    }

    // Groups of four: a section followed by its three children.
    const parentIndex = nodes.map((_, i) => (i % 4 === 0 ? NO_PARENT : i - (i % 4)));

    expect(of(snapshot(nodes, parentIndex), 'DSA-LAY-001')).toHaveLength(200);
  });
});
