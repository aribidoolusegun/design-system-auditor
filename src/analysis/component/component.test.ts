import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PROJECT_SETTINGS,
  DEFAULT_USER_SETTINGS,
  NO_PARENT,
  getRule,
  type ComponentSnapshot,
  type FileSnapshot,
  type NodeSnapshot,
  type ProjectSettings,
} from '../../types/index';
import { runExclusionPipeline } from '../exclusions/pipeline';
import { childIndex } from '../layout/index';
import { createOrdinals } from '../rules/context';
import { analyseComponent } from './index';
import { detachedInstanceScan } from './rules';
import {
  bucketBy,
  bucketKey,
  childScores,
  looksLikeACopy,
  namePrefix,
  similarity,
  withoutCopySuffix,
} from './signature';

/**
 * The component analyser — `RULES.md` §6, M8.
 *
 * This category carries the registry's **highest weight** and its **least certain
 * evidence**. Figma keeps no record that a node was ever detached — `RULES.md` calls it
 * "unrecoverable metadata" — so `DSA-CMP-001` infers, and is `heuristic` for it.
 *
 * The tests that matter most are the refusals: a variant set reported once rather than
 * a dozen times, two deliberately distinct components not called forks, an instance
 * whose only overrides are text content left alone, and unknown data producing silence
 * rather than a confident wrong answer.
 */

let counter = 0;

function component(over: Partial<ComponentSnapshot> = {}): ComponentSnapshot {
  return {
    mainComponentId: null,
    mainComponentResolution: 'not-applicable',
    isRemote: false,
    overrideCount: 0,
    isVariant: false,
    hasDescription: true,
    ...over,
  };
}

function node(over: Partial<NodeSnapshot> = {}): NodeSnapshot {
  counter += 1;
  return {
    id: `n${String(counter)}`,
    name: 'Layer',
    type: 'FRAME',
    pageIndex: 0,
    depth: 1,
    visible: true,
    effectivelyHidden: false,
    locked: false,
    opacity: 1,
    effectiveOpacity: 1,
    width: 120,
    height: 40,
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

/** A component definition with two children — the shape most fixtures reuse. */
const definition = (name: string, over: Partial<NodeSnapshot> = {}): readonly NodeSnapshot[] => [
  node({
    name,
    type: 'COMPONENT',
    childCount: 2,
    component: component({ exposedPropertyCount: 1 }),
    ...over,
  }),
  node({ type: 'TEXT' }),
  node({ type: 'FRAME' }),
];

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

/** Two definitions side by side, each with its own two children. */
function twoDefinitions(a: string, b: string, over: Partial<NodeSnapshot> = {}): FileSnapshot {
  const nodes = [...definition(a), ...definition(b, over)];
  return snapshot(nodes, [NO_PARENT, 0, 0, NO_PARENT, 3, 3]);
}

const run = (file: FileSnapshot, project: ProjectSettings = DEFAULT_PROJECT_SETTINGS) =>
  analyseComponent(file, {
    project,
    performance: DEFAULT_USER_SETTINGS.performance,
    eligibility: runExclusionPipeline(file, project),
  });

const of = (
  file: FileSnapshot,
  ruleId: string,
  project: ProjectSettings = DEFAULT_PROJECT_SETTINGS,
) => run(file, project).issues.filter((issue) => issue.ruleId === ruleId);

// ── the signature helpers ──────────────────────────────────────────────────

describe('name helpers', () => {
  it.each([
    ['Button 2', 'Button'],
    ['Button Copy', 'Button'],
    ['Button copy 3', 'Button'],
    ['Button (copy)', 'Button'],
    ['Button (2)', 'Button'],
  ])('strips the copy marker from %s', (input, expected) => {
    expect(withoutCopySuffix(input)).toBe(expected);
    expect(looksLikeACopy(input)).toBe(true);
  });

  it('leaves a name that merely ends in a word alone', () => {
    expect(withoutCopySuffix('Button Primary')).toBe('Button Primary');
    expect(looksLikeACopy('Button Primary')).toBe(false);
  });

  it('reads a slash-delimited family', () => {
    expect(namePrefix('Button/Primary')).toBe('Button');
    expect(namePrefix('Form/Field/Text')).toBe('Form/Field');
    expect(namePrefix('Button')).toBeNull();
    expect(namePrefix('/Orphan')).toBeNull();
  });
});

// ── DSA-CMP-005 ────────────────────────────────────────────────────────────

describe('DSA-CMP-005 — missing description', () => {
  it('flags a component with no description', () => {
    const file = snapshot(
      definition('Button', { component: component({ hasDescription: false }) }).slice(),
      [NO_PARENT, 0, 0],
    );
    expect(of(file, 'DSA-CMP-005')).toHaveLength(1);
  });

  it('says nothing when a description is set', () => {
    const file = snapshot(definition('Button').slice(), [NO_PARENT, 0, 0]);
    expect(of(file, 'DSA-CMP-005')).toHaveLength(0);
  });

  it('reports a variant set once, not once per member', () => {
    // `RULES.md`: "the set carries the description, so evaluating each variant would
    // report the same omission a dozen times."
    const nodes = [
      node({
        name: 'Button',
        type: 'COMPONENT_SET',
        childCount: 3,
        component: component({ hasDescription: false }),
      }),
      node({
        name: 'Button/Primary',
        type: 'COMPONENT',
        component: component({ hasDescription: false, isVariant: true }),
      }),
      node({
        name: 'Button/Secondary',
        type: 'COMPONENT',
        component: component({ hasDescription: false, isVariant: true }),
      }),
      node({
        name: 'Button/Tertiary',
        type: 'COMPONENT',
        component: component({ hasDescription: false, isVariant: true }),
      }),
    ];
    const issues = of(snapshot(nodes, [NO_PARENT, 0, 0, 0]), 'DSA-CMP-005');

    expect(issues).toHaveLength(1);
    expect(issues[0]?.detail).toContain('Button');
  });

  it('does not score — advisory only', () => {
    expect(getRule('DSA-CMP-005').scoring.scores).toBe(false);
  });
});

// ── DSA-CMP-006 ────────────────────────────────────────────────────────────

describe('DSA-CMP-006 — no component properties', () => {
  const withEditable = (exposed: number | undefined) => {
    const parent = node({
      name: 'Card',
      type: 'COMPONENT',
      childCount: 2,
      component: component(exposed === undefined ? {} : { exposedPropertyCount: exposed }),
    });
    return snapshot(
      [parent, node({ type: 'TEXT' }), node({ type: 'INSTANCE' })],
      [NO_PARENT, 0, 0],
    );
  };

  it('flags a component with editable content and nothing exposed', () => {
    const [issue] = of(withEditable(0), 'DSA-CMP-006');
    expect(issue?.title).toBe('Component has no component properties');
    expect(issue?.detail).toContain('2 editable layers');
  });

  it('says nothing when properties are exposed', () => {
    expect(of(withEditable(3), 'DSA-CMP-006')).toHaveLength(0);
  });

  it('unknown property data is silence, never an accusation', () => {
    // `componentPropertyDefinitions` throws when read on a variant, so the collector
    // may have been unable to ask. Absent must not read as "exposes none".
    expect(of(withEditable(undefined), 'DSA-CMP-006')).toHaveLength(0);
  });

  it('says nothing about a component with no editable content', () => {
    const parent = node({
      name: 'Divider',
      type: 'COMPONENT',
      childCount: 1,
      component: component({ exposedPropertyCount: 0 }),
    });
    const file = snapshot([parent, node({ type: 'RECTANGLE' })], [NO_PARENT, 0]);
    expect(of(file, 'DSA-CMP-006')).toHaveLength(0);
  });

  it('does not score, and is heuristic', () => {
    expect(getRule('DSA-CMP-006').scoring.scores).toBe(false);
    expect(getRule('DSA-CMP-006').confidence).toBe('heuristic');
  });
});

// ── DSA-CMP-003 ────────────────────────────────────────────────────────────

describe('DSA-CMP-003 — override sprawl', () => {
  const instance = (overridden: number | undefined) =>
    snapshot(
      [
        node({
          name: 'Card',
          type: 'INSTANCE',
          component: component(
            overridden === undefined ? {} : { overriddenFieldCount: overridden },
          ),
        }),
      ],
      [NO_PARENT],
    );

  it('flags an instance past the limit', () => {
    const [issue] = of(instance(9), 'DSA-CMP-003');
    expect(issue?.title).toBe('9 overrides on one instance');
    expect(issue?.detail).toContain(
      'Text content and declared component properties are not counted',
    );
  });

  it('holds at the limit and fires past it', () => {
    // Default `overrideSprawlCount` is 5, and the rule says "more than N".
    expect(of(instance(5), 'DSA-CMP-003')).toHaveLength(0);
    expect(of(instance(6), 'DSA-CMP-003')).toHaveLength(1);
  });

  it('counts fields, not overridden descendants', () => {
    // Locked 16 August 2026. The collector sums qualifying fields across every
    // overridden descendant, so six fields on one child is sprawl.
    expect(of(instance(6), 'DSA-CMP-003')[0]?.title).toBe('6 overrides on one instance');
  });

  it('unknown override data is silence', () => {
    expect(of(instance(undefined), 'DSA-CMP-003')).toHaveLength(0);
  });

  it('says nothing about a component definition', () => {
    const file = snapshot(definition('Button').slice(), [NO_PARENT, 0, 0]);
    expect(of(file, 'DSA-CMP-003')).toHaveLength(0);
  });
});

// ── DSA-CMP-002 ────────────────────────────────────────────────────────────

describe('DSA-CMP-002 — duplicate components', () => {
  it('flags a copy-suffixed pair', () => {
    const [issue] = of(twoDefinitions('Button', 'Button 2'), 'DSA-CMP-002');
    expect(issue?.title).toContain('Button');
    expect(issue?.detail).toContain('copy suffix');
  });

  it('flags a structural match even when the names differ', () => {
    // The fork that was renamed afterwards — the case name evidence alone misses.
    const [issue] = of(twoDefinitions('Button', 'Btn'), 'DSA-CMP-002');
    expect(issue?.detail).toContain('structure and dimensions match');
  });

  it('leaves two genuinely different components alone', () => {
    const file = twoDefinitions('Button', 'Avatar', { width: 640, height: 480 });
    expect(of(file, 'DSA-CMP-002')).toHaveLength(0);
  });

  it('does not report two components that merely share a name', () => {
    // Same base name but neither carries a copy marker, and their structures differ.
    const file = twoDefinitions('Button', 'Button', { width: 900, height: 700 });
    expect(of(file, 'DSA-CMP-002')).toHaveLength(0);
  });

  it('ignores members of a variant set, which are supposed to be alike', () => {
    const nodes = [
      node({ name: 'Button', type: 'COMPONENT_SET', childCount: 2, component: component() }),
      node({ name: 'Button/Primary', type: 'COMPONENT', component: component() }),
      node({ name: 'Button/Primary 2', type: 'COMPONENT', component: component() }),
    ];
    expect(of(snapshot(nodes, [NO_PARENT, 0, 0]), 'DSA-CMP-002')).toHaveLength(0);
  });

  it('produces a stable cluster fingerprint whatever the order', () => {
    const build = () => {
      counter = 0;
      return twoDefinitions('Button', 'Button 2');
    };
    expect(of(build(), 'DSA-CMP-002')[0]?.fingerprint).toBe(
      of(build(), 'DSA-CMP-002')[0]?.fingerprint,
    );
  });

  it('reports a pair once, not twice', () => {
    expect(of(twoDefinitions('Button', 'Button Copy'), 'DSA-CMP-002')).toHaveLength(1);
  });
});

// ── DSA-CMP-004 ────────────────────────────────────────────────────────────

describe('DSA-CMP-004 — should be a variant set', () => {
  it('flags a slash family of comparable standalone components', () => {
    const [issue] = of(twoDefinitions('Button/Primary', 'Button/Secondary'), 'DSA-CMP-004');
    expect(issue?.title).toBe('Button should be a variant set');
    expect(issue?.occurrenceCount).toBe(2);
  });

  it('says nothing when the family is already a set', () => {
    const nodes = [
      node({ name: 'Button', type: 'COMPONENT_SET', childCount: 2, component: component() }),
      node({ name: 'Button/Primary', type: 'COMPONENT', component: component() }),
      node({ name: 'Button/Secondary', type: 'COMPONENT', component: component() }),
    ];
    expect(of(snapshot(nodes, [NO_PARENT, 0, 0]), 'DSA-CMP-004')).toHaveLength(0);
  });

  it('says nothing about a folder of genuinely different components', () => {
    // Slash-naming is how many teams organise a library without intending variants.
    // "with comparable structure" is what separates the two cases.
    const nodes = [
      node({ name: 'Icons/Chevron', type: 'COMPONENT', childCount: 1, component: component() }),
      node({ type: 'VECTOR' }),
      node({
        name: 'Icons/Illustration',
        type: 'COMPONENT',
        childCount: 3,
        width: 800,
        height: 600,
        component: component(),
      }),
      node({ type: 'RECTANGLE' }),
      node({ type: 'TEXT' }),
      node({ type: 'FRAME' }),
    ];
    const file = snapshot(nodes, [NO_PARENT, 0, NO_PARENT, 2, 2, 2]);
    expect(of(file, 'DSA-CMP-004')).toHaveLength(0);
  });

  it('needs at least two members', () => {
    const file = snapshot(definition('Button/Primary').slice(), [NO_PARENT, 0, 0]);
    expect(of(file, 'DSA-CMP-004')).toHaveLength(0);
  });
});

// ── DSA-CMP-001 ────────────────────────────────────────────────────────────

describe('DSA-CMP-001 — probable detached instance', () => {
  /** A component, and a plain frame built exactly like it. */
  const detachedLike = (frameName: string, over: Partial<NodeSnapshot> = {}) => {
    const nodes = [
      ...definition('Card'),
      node({ name: frameName, type: 'FRAME', childCount: 2, ...over }),
      node({ type: 'TEXT' }),
      node({ type: 'FRAME' }),
    ];
    return snapshot(nodes, [NO_PARENT, 0, 0, NO_PARENT, 3, 3]);
  };

  it('flags a frame that closely matches a component', () => {
    const [issue] = of(detachedLike('Card'), 'DSA-CMP-001');
    expect(issue?.title).toBe('Probable detached instance');
    expect(issue?.detail).toContain('may be a detached instance');
  });

  it('hedges, because Figma keeps no record of detachment', () => {
    // `RULES.md` is explicit that this is inference. The wording is what keeps an
    // inferential rule trustworthy, so it is pinned rather than left to drift.
    expect(of(detachedLike('Card'), 'DSA-CMP-001')[0]?.detail).toContain(
      'Figma keeps no record of detachment',
    );
  });

  it('leaves an unrelated frame alone', () => {
    expect(of(detachedLike('Sidebar', { width: 900, height: 700 }), 'DSA-CMP-001')).toHaveLength(0);
  });

  it('never flags an instance — an instance is attached by definition', () => {
    const file = detachedLike('Card', { type: 'INSTANCE', component: component() });
    expect(of(file, 'DSA-CMP-001')).toHaveLength(0);
  });

  it('never flags the component it matched against', () => {
    const issues = of(detachedLike('Card'), 'DSA-CMP-001');
    expect(issues.length).toBeGreaterThan(0);
    for (const issue of issues) {
      for (const occurrence of issue.occurrences) expect(occurrence.type).not.toBe('COMPONENT');
    }
  });

  it('is heuristic, so it is withheld from list and score by default', () => {
    // Lowered from `probable` at M8: the registry's highest-weighted rule, working on
    // inference that has never been validated against a real file.
    expect(getRule('DSA-CMP-001').confidence).toBe('heuristic');
    expect(getRule('DSA-CMP-001').scoring).toEqual({ scores: true, weight: 4 });
  });
});

// ── populations, determinism, volume ───────────────────────────────────────

describe('populations and edges', () => {
  it('an empty file produces nothing', () => {
    expect(run(snapshot([], [])).issues).toEqual([]);
  });

  it('a file with no components produces nothing', () => {
    expect(run(snapshot([node(), node()], [NO_PARENT, NO_PARENT])).issues).toEqual([]);
  });

  it('two rules may report the same component independently', () => {
    // A description-less component that also exposes no properties is two separate
    // facts. `RULES.md` defines no relationship, and detection rules do not suppress
    // each other — the locked TYP-001/003 principle.
    const parent = node({
      name: 'Card',
      type: 'COMPONENT',
      childCount: 1,
      component: component({ hasDescription: false, exposedPropertyCount: 0 }),
    });
    const file = snapshot([parent, node({ type: 'TEXT' })], [NO_PARENT, 0]);

    expect(of(file, 'DSA-CMP-005')).toHaveLength(1);
    expect(of(file, 'DSA-CMP-006')).toHaveLength(1);
  });

  it('is deterministic across identical runs', () => {
    const build = () => {
      counter = 0;
      return twoDefinitions('Button', 'Button 2');
    };
    const fingerprints = (file: FileSnapshot) => run(file).issues.map((i) => i.fingerprint);
    expect(fingerprints(build())).toEqual(fingerprints(build()));
  });

  it('bucketing keeps a large library linear rather than quadratic', () => {
    // 400 components across 40 distinct shapes. Compared naively that is 80,000 pairs;
    // bucketed it is 40 buckets of 10, so 1,800 — the point of `DESIGN_REVIEW.md` §E1.
    const nodes: NodeSnapshot[] = [];
    const parents: number[] = [];

    for (let i = 0; i < 400; i += 1) {
      const shape = i % 40;
      parents.push(nodes.length);
      nodes.push(
        node({
          name: `Component ${String(i)}`,
          type: 'COMPONENT',
          width: 100 + shape * 10,
          height: 40 + shape,
          childCount: 1 + (shape % 3),
          component: component({ exposedPropertyCount: 1 }),
        }),
      );
      for (let k = 0; k <= shape % 3; k += 1) {
        nodes.push(node({ type: k % 2 === 0 ? 'TEXT' : 'FRAME' }));
      }
    }

    const parentIndex = nodes.map(() => NO_PARENT);
    let current = -1;
    for (let i = 0; i < nodes.length; i += 1) {
      if (parents.includes(i)) current = i;
      else parentIndex[i] = current;
    }

    const started = Date.now();
    const result = run(snapshot(nodes, parentIndex));

    expect(Date.now() - started).toBeLessThan(2_000);
    expect(result.issues.every((issue) => Number.isFinite(issue.occurrenceCount))).toBe(true);
  });
});

/**
 * The degenerate inputs.
 *
 * Every one of these is a shape a real file can produce — a zero-size node, an
 * unnamed layer, a component with no children — and each takes a branch the happy
 * path never reaches. They are pinned because an inference rule that throws or
 * returns `NaN` on a malformed node is worse than one that says nothing.
 */
describe('the similarity metric under degenerate input', () => {
  const pair = (a: Partial<NodeSnapshot>, b: Partial<NodeSnapshot>, kids = 0) => {
    const nodes = [node({ type: 'COMPONENT', childCount: kids, ...a })];
    for (let i = 0; i < kids; i += 1) nodes.push(node({ type: 'TEXT' }));
    const offset = nodes.length;
    nodes.push(node({ type: 'COMPONENT', childCount: kids, ...b }));
    for (let i = 0; i < kids; i += 1) nodes.push(node({ type: 'TEXT' }));

    const parentIndex = nodes.map((_, i) =>
      i === 0 || i === offset ? NO_PARENT : i < offset ? 0 : offset,
    );
    return { file: snapshot(nodes, parentIndex), a: 0, b: offset };
  };

  it('treats two childless components as structurally identical', () => {
    const { file, a, b } = pair({ name: 'One' }, { name: 'Two' });
    const match = similarity(file, childIndex(file), a, b);

    expect(match.structure).toBe(1);
    expect(Number.isFinite(match.score)).toBe(true);
  });

  it('does not divide by zero on a zero-size node', () => {
    const { file, a, b } = pair(
      { name: 'A', width: 0, height: 0 },
      { name: 'B', width: 0, height: 0 },
    );
    const match = similarity(file, childIndex(file), a, b);

    expect(match.size).toBe(1);
    expect(Number.isFinite(match.score)).toBe(true);
  });

  it('scores a large size difference near zero rather than negative', () => {
    const { file, a, b } = pair({ width: 10, height: 10 }, { width: 10_000, height: 10_000 });
    expect(similarity(file, childIndex(file), a, b).size).toBeGreaterThanOrEqual(0);
  });

  it('treats two unnamed layers as name-identical', () => {
    const { file, a, b } = pair({ name: '' }, { name: '' });
    expect(similarity(file, childIndex(file), a, b).name).toBe(1);
  });

  it('returns a zero score for an index that is not in the snapshot', () => {
    const { file, a } = pair({}, {});
    const match = similarity(file, childIndex(file), a, 9_999);

    expect(match).toEqual({
      score: 0,
      structural: 0,
      shapeExact: 0,
      discriminable: false,
      structure: 0,
      shape: 0,
      size: 0,
      name: 0,
    });
  });

  it('separates two components whose children are styled differently', () => {
    // The "resolved styles" element of CMP-002's signature. Same skeleton, same size,
    // different fills — which is a badge and a chip, not a fork.
    const nodes = [
      node({ name: 'Badge', type: 'COMPONENT', childCount: 1 }),
      node({
        type: 'FRAME',
        fills: [{ kind: 'solid', visible: true, opacity: 1, colour: { r: 1, g: 0, b: 0, a: 1 } }],
      }),
      node({ name: 'Chip', type: 'COMPONENT', childCount: 1 }),
      node({
        type: 'FRAME',
        fills: [{ kind: 'solid', visible: true, opacity: 1, colour: { r: 0, g: 0, b: 1, a: 1 } }],
      }),
    ];
    const file = snapshot(nodes, [NO_PARENT, 0, NO_PARENT, 2]);
    const match = similarity(file, childIndex(file), 0, 2);

    expect(match.structure).toBe(1);
    // `shape` is graded since the M8 fix, so a fill difference costs part of the child
    // score rather than all of it. `DSA-CMP-002` reads `shapeExact`, which still says
    // zero — a badge and a chip are two components, not one drifting copy.
    expect(match.shape).toBeLessThan(1);
    expect(match.shapeExact).toBe(0);
    expect(match.structural).toBeLessThan(
      DEFAULT_PROJECT_SETTINGS.detection.thresholds.componentSimilarity,
    );
  });

  it('matches children that share a fill style id', () => {
    const styled = (id: string) =>
      node({
        type: 'FRAME',
        styles: { fill: id, stroke: null, text: null, effect: null, grid: null },
      });
    const nodes = [
      node({ name: 'A', type: 'COMPONENT', childCount: 1 }),
      styled('S:1'),
      node({ name: 'B', type: 'COMPONENT', childCount: 1 }),
      styled('S:1'),
    ];
    const file = snapshot(nodes, [NO_PARENT, 0, NO_PARENT, 2]);

    expect(similarity(file, childIndex(file), 0, 2).shape).toBe(1);
  });
});

describe('rules under degenerate input', () => {
  it('ignores a definition whose component payload is missing', () => {
    // `component` is `null` on anything that is not componentish. A rule reaching for
    // it must not assume the collector filled it in.
    const file = snapshot([node({ type: 'COMPONENT', component: null })], [NO_PARENT]);
    expect(run(file).issues).toEqual([]);
  });

  it('flags a top-level component set with no description', () => {
    const file = snapshot(
      [
        node({
          name: 'Button',
          type: 'COMPONENT_SET',
          component: component({ hasDescription: false }),
        }),
      ],
      [NO_PARENT],
    );
    expect(of(file, 'DSA-CMP-005')).toHaveLength(1);
  });

  it('treats a parent index outside the snapshot as no parent', () => {
    const file = snapshot(
      [
        node({
          name: 'Orphan',
          type: 'COMPONENT',
          component: component({ hasDescription: false }),
        }),
      ],
      [42],
    );
    expect(() => run(file)).not.toThrow();
  });

  it('says nothing about a single component with a slash name', () => {
    const file = snapshot(
      [node({ name: 'Button/Only', type: 'COMPONENT', component: component() })],
      [NO_PARENT],
    );
    expect(of(file, 'DSA-CMP-004')).toHaveLength(0);
  });
});

/**
 * The `Icons/Mono/Search` vs `Icons/Email` blocker — real Figma, 16 August 2026.
 *
 * On the 1,938-node Community file `DSA-CMP-002` reported **102** findings, including
 * a magnifying glass and an envelope as probable duplicates, plus clusters like
 * Search/Email/Success and Error/Close/Resize.
 *
 * The cause was total: two icon components are structurally identical *wrappers* —
 * one vector child each, same fill, same 24×24 box — and everything the matcher read
 * was equal, because the one field that differed was the path data, which the snapshot
 * did not carry. They matched at 100%.
 */
describe('two icons are not duplicates just because they are both icons', () => {
  /** A component wrapping a single vector, exactly as an icon set is built. */
  const icon = (name: string, geometryHash: string | undefined): readonly NodeSnapshot[] => [
    node({
      name,
      type: 'COMPONENT',
      width: 24,
      height: 24,
      childCount: 1,
      component: component({ exposedPropertyCount: 0 }),
    }),
    node({
      name: 'Vector',
      type: 'VECTOR',
      width: 20,
      height: 20,
      ...(geometryHash === undefined ? {} : { geometryHash }),
      fills: [{ kind: 'solid', visible: true, opacity: 1, colour: { r: 0, g: 0, b: 0, a: 1 } }],
    }),
  ];

  const library = (...icons: readonly (readonly NodeSnapshot[])[]) => {
    const nodes: NodeSnapshot[] = [];
    const parents: number[] = [];
    for (const set of icons) {
      parents.push(nodes.length);
      nodes.push(...set);
    }
    const parentIndex = nodes.map((_, i) => (parents.includes(i) ? NO_PARENT : i - 1));
    return snapshot(nodes, parentIndex);
  };

  it('does not report Search and Email as duplicates', () => {
    const file = library(icon('Icons/Mono/Search', 'a1b2c3d4'), icon('Icons/Email', 'deadbeef'));
    expect(of(file, 'DSA-CMP-002')).toHaveLength(0);
  });

  it('does not cluster six different icons', () => {
    // Search / Email / Success / Error / Close / Resize — the shape of the clusters
    // the real file produced. Fifteen pairs, all of which used to match.
    const file = library(
      icon('Icons/Search', '11111111'),
      icon('Icons/Email', '22222222'),
      icon('Icons/Success', '33333333'),
      icon('Icons/Error', '44444444'),
      icon('Icons/Close', '55555555'),
      icon('Icons/Resize', '66666666'),
    );
    expect(of(file, 'DSA-CMP-002')).toHaveLength(0);
  });

  it('still reports two icons that really are the same artwork', () => {
    // The recall that must survive. Same geometry, different names — a genuine
    // duplicate, and the case the structural path exists for.
    const file = library(icon('Icons/Search', 'a1b2c3d4'), icon('Icons/Magnify', 'a1b2c3d4'));
    expect(of(file, 'DSA-CMP-002')).toHaveLength(1);
  });

  it('abstains when no geometry is readable at all', () => {
    // An older snapshot, or artwork Figma exposes no paths for. Type, size and fill are
    // all that is left, and every icon in a library shares those — so the honest answer
    // is silence rather than a confident hundred findings.
    const file = library(icon('Icons/Search', undefined), icon('Icons/Email', undefined));
    const match = similarity(file, childIndex(file), 0, 2);

    expect(match.discriminable).toBe(false);
    expect(match.structural).toBe(0);
    expect(of(file, 'DSA-CMP-002')).toHaveLength(0);
  });

  it('still catches a copy-suffixed icon by name, geometry or not', () => {
    // The name path is independent of all this, and must keep working when the
    // structural path abstains.
    const file = library(icon('Icons/Search', undefined), icon('Icons/Search 2', undefined));
    expect(of(file, 'DSA-CMP-002')).toHaveLength(1);
  });

  it('a component with text is discriminable even without geometry', () => {
    // Text, instances and nested frames all distinguish components on their own, so
    // abstention applies only to bare artwork.
    const file = twoDefinitions('Button', 'Btn');
    expect(similarity(file, childIndex(file), 0, 3).discriminable).toBe(true);
  });
});

/**
 * What `DSA-CMP-001` structurally cannot do — established 16 August 2026.
 *
 * The concern raised before the heuristic pass was whether the rule merely matches
 * generic structures: a plain frame holding a text and an icon looks like half the
 * components in any library.
 *
 * It cannot. `score = shape × 0.5 + size × 0.25 + name × 0.25`, so with **zero** name
 * overlap the ceiling is `0.75` — below the `0.85` threshold however perfect the shape
 * and size. A match therefore *requires* the frame's name to overlap the component's:
 * at least 0.40 token similarity even in the best case, and around 0.65 at realistic
 * shape and size.
 *
 * That is a floor on precision rather than an estimate. The cost is recall: a detached
 * instance renamed to `Frame 427` is invisible to the rule, which is recorded in
 * `TODO.md` rather than papered over.
 */
describe('DSA-CMP-001 cannot match on structure alone', () => {
  const threshold = DEFAULT_PROJECT_SETTINGS.detection.thresholds.componentSimilarity;

  it('a perfect shape and size match still falls short without a name', () => {
    const ceiling = 1 * 0.5 + 1 * 0.25 + 0 * 0.25;
    expect(ceiling).toBeLessThan(threshold);
  });

  it('a generically named frame is not reported against a component', () => {
    // `Frame 427` shares no token with `Card`, so the name term contributes nothing.
    const nodes = [
      node({ name: 'Card', type: 'COMPONENT', childCount: 2, component: component() }),
      node({ type: 'TEXT' }),
      node({ type: 'FRAME' }),
      node({ name: 'Frame 427', type: 'FRAME', childCount: 2 }),
      node({ type: 'TEXT' }),
      node({ type: 'FRAME' }),
    ];
    const file = snapshot(nodes, [NO_PARENT, 0, 0, NO_PARENT, 3, 3]);

    expect(similarity(file, childIndex(file), 3, 0).name).toBe(0);
    expect(of(file, 'DSA-CMP-001')).toHaveLength(0);
  });

  it('the same frame is reported once it carries the component name', () => {
    // The recall side of the same coin: naming is what makes the inference possible.
    const nodes = [
      node({ name: 'Card', type: 'COMPONENT', childCount: 2, component: component() }),
      node({ type: 'TEXT' }),
      node({ type: 'FRAME' }),
      node({ name: 'Card', type: 'FRAME', childCount: 2 }),
      node({ type: 'TEXT' }),
      node({ type: 'FRAME' }),
    ];
    const file = snapshot(nodes, [NO_PARENT, 0, 0, NO_PARENT, 3, 3]);

    expect(of(file, 'DSA-CMP-001')).toHaveLength(1);
  });
});

/**
 * Why `DSA-CMP-001` found nothing — M8 field diagnostics, 16 August 2026.
 *
 * The heuristic pass on a real 1,938-node design system returned **zero** findings.
 * A zero from an inferential rule is the one result that cannot be read on its own:
 * it looks identical whether the rule worked perfectly, never executed, or was stopped
 * at a gate nobody thought to check.
 *
 * `detachedInstanceScan` returns counts at each gate so the answer comes from the file.
 * These tests build a snapshot for each possible stopping point and assert the counts
 * name it — otherwise the diagnostics would be as unfalsifiable as the zero they exist
 * to explain.
 */
describe('the CMP-001 diagnostics distinguish every way of finding nothing', () => {
  const scan = (file: FileSnapshot) =>
    analyseComponent(file, {
      project: DEFAULT_PROJECT_SETTINGS,
      performance: DEFAULT_USER_SETTINGS.performance,
      eligibility: runExclusionPipeline(file, DEFAULT_PROJECT_SETTINGS),
    }).detached;

  it('names "no local components to match against"', () => {
    // The documented library ceiling. A file whose components all live in a shared
    // library has nothing in its own tree to compare a frame with.
    const nodes = [node({ name: 'Card', type: 'FRAME', childCount: 1 }), node({ type: 'TEXT' })];
    const stats = scan(snapshot(nodes, [NO_PARENT, 0]));

    expect(stats.components).toBe(0);
    expect(stats.compared).toBe(0);
    expect(stats.findings).toBe(0);
  });

  it('names "no candidate frames"', () => {
    const file = snapshot(definition('Card').slice(), [NO_PARENT, 0, 0]);
    const stats = scan(file);

    expect(stats.components).toBe(1);
    // The component's own children are frames, so `frames` is not zero — what matters
    // is that nothing reached a comparison.
    expect(stats.compared).toBe(0);
  });

  it('names "rejected by the structural bucket"', () => {
    // A frame with a different child-type sequence never reaches scoring at all.
    const nodes = [
      node({ name: 'Card', type: 'COMPONENT', childCount: 2, component: component() }),
      node({ type: 'TEXT' }),
      node({ type: 'FRAME' }),
      node({ name: 'Card', type: 'FRAME', childCount: 1 }),
      node({ type: 'ELLIPSE' }),
    ];
    const stats = scan(snapshot(nodes, [NO_PARENT, 0, 0, NO_PARENT, 3]));

    expect(stats.components).toBe(1);
    expect(stats.framesWithChildren).toBeGreaterThan(0);
    expect(stats.bucketHits).toBe(0);
    expect(stats.compared).toBe(0);
  });

  it('names "compared but under threshold", and says how far under', () => {
    // The case the real file is most likely in: same shape, unrelated name. The score
    // ceiling without name overlap is 0.75, so `bestScore` should sit at or below it
    // while `bestName` is zero — which is the whole explanation in two numbers.
    const nodes = [
      node({ name: 'Card', type: 'COMPONENT', childCount: 2, component: component() }),
      node({ type: 'TEXT' }),
      node({ type: 'FRAME' }),
      node({ name: 'Frame 427', type: 'FRAME', childCount: 2 }),
      node({ type: 'TEXT' }),
      node({ type: 'FRAME' }),
    ];
    const stats = scan(snapshot(nodes, [NO_PARENT, 0, 0, NO_PARENT, 3, 3]));

    expect(stats.compared).toBeGreaterThan(0);
    expect(stats.findings).toBe(0);
    expect(stats.bestName).toBe(0);
    expect(stats.bestScore).toBeLessThan(stats.threshold);
    expect(stats.bestScore).toBeLessThanOrEqual(0.75);
  });

  it('names "found", and the finding count agrees with the issues', () => {
    const nodes = [
      node({ name: 'Card', type: 'COMPONENT', childCount: 2, component: component() }),
      node({ type: 'TEXT' }),
      node({ type: 'FRAME' }),
      node({ name: 'Card', type: 'FRAME', childCount: 2 }),
      node({ type: 'TEXT' }),
      node({ type: 'FRAME' }),
    ];
    const file = snapshot(nodes, [NO_PARENT, 0, 0, NO_PARENT, 3, 3]);

    expect(scan(file).findings).toBe(1);
    expect(of(file, 'DSA-CMP-001')).toHaveLength(1);
  });

  it('the rule and its instrumented scan cannot disagree', () => {
    // Two entry points, one implementation. If they ever diverge, the diagnostics
    // would describe a different run from the one that produced the findings.
    const nodes = [
      node({ name: 'Card', type: 'COMPONENT', childCount: 2, component: component() }),
      node({ type: 'TEXT' }),
      node({ type: 'FRAME' }),
      node({ name: 'Card', type: 'FRAME', childCount: 2 }),
      node({ type: 'TEXT' }),
      node({ type: 'FRAME' }),
    ];
    const file = snapshot(nodes, [NO_PARENT, 0, 0, NO_PARENT, 3, 3]);
    const eligibility = runExclusionPipeline(file, DEFAULT_PROJECT_SETTINGS);
    const input = {
      context: {
        snapshot: file,
        eligibility,
        project: DEFAULT_PROJECT_SETTINGS,
        performance: DEFAULT_USER_SETTINGS.performance,
        nextIssueOrdinal: createOrdinals(),
      },
      snapshot: file,
      project: DEFAULT_PROJECT_SETTINGS,
      nodes: file.nodes.map((n, i) => ({ index: i, node: n })),
      children: childIndex(file),
      similarityThreshold: DEFAULT_PROJECT_SETTINGS.detection.thresholds.componentSimilarity,
      overrideLimit: DEFAULT_PROJECT_SETTINGS.detection.thresholds.overrideSprawlCount,
    };

    const scanned = detachedInstanceScan(input);
    expect(scanned.stats.findings).toBe(scanned.issues.length);
  });

  it('the bucket key the rule looks up is the key the buckets were built with', () => {
    // These were written out separately once. A key that drifted would make every
    // lookup miss while looking entirely reasonable, and the rule would report zero
    // on every file forever.
    const nodes = [
      node({ name: 'Card', type: 'COMPONENT', childCount: 2, component: component() }),
      node({ type: 'TEXT' }),
      node({ type: 'FRAME' }),
    ];
    const file = snapshot(nodes, [NO_PARENT, 0, 0]);
    const children = childIndex(file);

    expect(bucketKey(file, children, 0)).toBe('2|TEXT,FRAME');
    expect([...bucketBy(file, children, [0]).keys()]).toEqual([bucketKey(file, children, 0)]);
  });
});

/**
 * What a detached frame is actually called — M8, the question the field data raised.
 *
 * The real file produced `bestName: 0` across **all 818** comparisons: not one frame
 * shared a single token with any component. That makes the name term worth examining
 * rather than assuming.
 *
 * Detaching an instance in Figma leaves a frame carrying the *instance's* name, which
 * defaults to the component's. So the name survives detachment **at that moment** — but
 * only until someone renames it, and Figma auto-names new frames `Frame 427`. These
 * pin what the rule does in each case so the trade-off is legible rather than argued.
 *
 * They deliberately do **not** assert what Figma does, which this suite cannot observe.
 * They assert what `DSA-CMP-001` does given each naming shape.
 */
describe('detached-instance naming, and what the name term costs', () => {
  /** A component and a look-alike frame, identical but for the frame's name. */
  const pairNamed = (frameName: string) => {
    const nodes = [
      node({ name: 'Card', type: 'COMPONENT', childCount: 2, component: component() }),
      node({ type: 'TEXT' }),
      node({ type: 'FRAME' }),
      node({ name: frameName, type: 'FRAME', childCount: 2 }),
      node({ type: 'TEXT' }),
      node({ type: 'FRAME' }),
    ];
    const file = snapshot(nodes, [NO_PARENT, 0, 0, NO_PARENT, 3, 3]);
    return { file, match: similarity(file, childIndex(file), 3, 0) };
  };

  it('name fully preserved — detected', () => {
    // The moment after detaching, before anyone renames anything.
    const { file, match } = pairNamed('Card');
    expect(match.name).toBe(1);
    expect(of(file, 'DSA-CMP-001')).toHaveLength(1);
  });

  it('name partially preserved — still detected', () => {
    // `Card` plus a qualifier is the common half-renamed case.
    const { file, match } = pairNamed('Card Featured');
    expect(match.name).toBeCloseTo(0.5, 3);
    expect(of(file, 'DSA-CMP-001')).toHaveLength(1);
  });

  it('generic auto-name — NOT detected, and this is the recall cost', () => {
    // Figma's default for a new frame. The name term contributes nothing, and the
    // remaining terms cannot reach 0.85 however perfect the match.
    const { file, match } = pairNamed('Frame 427');
    expect(match.name).toBe(0);
    expect(match.score).toBeLessThanOrEqual(0.75);
    expect(of(file, 'DSA-CMP-001')).toHaveLength(0);
  });

  it('user-renamed to something meaningful — NOT detected', () => {
    // A designer detaches a `Card` and renames it `Promo panel`. Structurally
    // identical, semantically unrelated by name, and therefore invisible.
    const { file, match } = pairNamed('Promo panel');
    expect(match.name).toBe(0);
    expect(of(file, 'DSA-CMP-001')).toHaveLength(0);
  });

  it('an identical frame is missed on name alone, not on evidence', () => {
    // The heart of the question. Shape and size are *perfect* — the only thing missing
    // is a shared word. If the name term is dropped, this pair is indistinguishable
    // from a true detachment; if it is kept, this pair is silently unreportable.
    const { match } = pairNamed('Frame 427');

    expect(match.shape).toBe(1);
    expect(match.size).toBe(1);
    expect(match.name).toBe(0);
    // Renormalised without the name term it would clear the threshold comfortably.
    expect((match.shape * 0.5 + match.size * 0.25) / 0.75).toBeGreaterThan(0.85);
  });

  it('a copy suffix does not defeat the name match', () => {
    const { file } = pairNamed('Card 2');
    expect(of(file, 'DSA-CMP-001')).toHaveLength(1);
  });

  it('reports the top candidates with the scoring taken apart', () => {
    const { file } = pairNamed('Frame 427');
    const stats = analyseComponent(file, {
      project: DEFAULT_PROJECT_SETTINGS,
      performance: DEFAULT_USER_SETTINGS.performance,
      eligibility: runExclusionPipeline(file, DEFAULT_PROJECT_SETTINGS),
    }).detached;

    const [top] = stats.topCandidates;
    expect(top?.frameName).toBe('Frame 427');
    expect(top?.componentName).toBe('Card');
    expect(top?.name).toBe(0);
    // `['frame']`, not `['frame', '427']` — the copy-suffix stripper treats Figma's
    // auto-numbering as a copy marker, so `Frame 427` normalises to `Frame`. Harmless
    // here, and worth knowing: a component actually named `Frame` would partially
    // match every auto-named frame in the file.
    expect(top?.frameTokens).toEqual(['frame']);
    expect(top?.componentTokens).toEqual(['card']);
    expect(top?.bucket).toBe('2|TEXT,FRAME');
  });

  it('keeps one candidate per frame, so every candidate frame is visible', () => {
    // Ten frames against one component yields ten rows — one per frame. Keying by
    // component instead would collapse a positive-control file to a single row and
    // hide the very cases the experiment exists to compare.
    const nodes: NodeSnapshot[] = [
      node({ name: 'Card', type: 'COMPONENT', childCount: 2, component: component() }),
      node({ type: 'TEXT' }),
      node({ type: 'FRAME' }),
    ];
    const parents = [NO_PARENT, 0, 0];
    for (let i = 0; i < 10; i += 1) {
      const at = nodes.length;
      nodes.push(node({ name: `Frame ${String(i)}`, type: 'FRAME', childCount: 2 }));
      nodes.push(node({ type: 'TEXT' }), node({ type: 'FRAME' }));
      parents.push(NO_PARENT, at, at);
    }
    const file = snapshot(nodes, parents);
    const stats = analyseComponent(file, {
      project: DEFAULT_PROJECT_SETTINGS,
      performance: DEFAULT_USER_SETTINGS.performance,
      eligibility: runExclusionPipeline(file, DEFAULT_PROJECT_SETTINGS),
    }).detached;

    expect(stats.compared).toBe(10);
    expect(stats.topCandidates).toHaveLength(10);
    expect(new Set(stats.topCandidates.map((c) => c.frameName)).size).toBe(10);
  });
});

/**
 * The positive-control matrix, simulated — M8, 16 August 2026.
 *
 * The verification file gave `DSA-CMP-001` 818 comparisons and zero findings, best
 * score 0.453. That is consistent with two very different worlds: a detector too strict
 * to recognise a real detachment, or a file containing none. One zero cannot separate
 * them, so the next evidence has to be a file where the ground truth is known.
 *
 * These model the five cases that experiment will build and record what the current
 * detector does with each. **A prediction, not a result** — the Figma file is the
 * measurement, and if it disagrees with these rows, that disagreement is the finding.
 *
 * Nothing here tunes the detector. The fixture is built from what a detach actually
 * produces, and each assertion records the outcome whatever it turned out to be.
 */
describe('positive-control matrix — a known detach, five ways', () => {
  const build = () => {
    const nodes: NodeSnapshot[] = [];
    const parents: number[] = [];

    const push = (parent: NodeSnapshot, kids: readonly NodeSnapshot[]) => {
      const at = nodes.length;
      nodes.push({ ...parent, childCount: kids.length });
      parents.push(NO_PARENT);
      for (const kid of kids) {
        nodes.push(kid);
        parents.push(at);
      }
      return at;
    };

    const label = () => node({ name: 'Label', type: 'TEXT', width: 80, height: 16 });
    const dot = (r = 0) =>
      node({
        name: 'Dot',
        type: 'ELLIPSE',
        width: 8,
        height: 8,
        fills: [{ kind: 'solid', visible: true, opacity: 1, colour: { r, g: 0, b: 0, a: 1 } }],
      });

    const at: Record<string, number> = {};
    at.component = push(
      node({ name: 'Card', type: 'COMPONENT', width: 120, height: 40, component: component() }),
      [label(), dot()],
    );

    // 1 · exact detach — an identical clone under the original name.
    at.exact = push(node({ name: 'Card', width: 120, height: 40 }), [label(), dot()]);
    // 2 · renamed detach — identical, unrelated name.
    at.renamed = push(node({ name: 'Promo panel', width: 120, height: 40 }), [label(), dot()]);
    // 3 · content edit — one child recoloured, name kept.
    at.content = push(node({ name: 'Card', width: 120, height: 40 }), [label(), dot(1)]);
    // 4 · structure edit — one child added, name kept.
    at.structure = push(node({ name: 'Card', width: 120, height: 40 }), [
      label(),
      dot(),
      node({ name: 'Badge', type: 'RECTANGLE', width: 12, height: 12 }),
    ]);
    // 5 · negative control — never an instance, unrelated in every term.
    at.negative = push(node({ name: 'Sidebar', width: 300, height: 600 }), [
      node({ name: 'Nav', type: 'TEXT', width: 200, height: 24 }),
      node({ name: 'Rule', type: 'RECTANGLE', width: 280, height: 1 }),
    ]);

    return { file: snapshot(nodes, parents), at };
  };

  const { file, at } = build();
  const stats = analyseComponent(file, {
    project: DEFAULT_PROJECT_SETTINGS,
    performance: DEFAULT_USER_SETTINGS.performance,
    eligibility: runExclusionPipeline(file, DEFAULT_PROJECT_SETTINGS),
  }).detached;
  const reported = new Set(
    of(file, 'DSA-CMP-001').flatMap((issue) => issue.occurrences.map((o) => o.id)),
  );
  const idOf = (key: string) => file.nodes[at[key] ?? -1]?.id ?? '?';

  it('1 · an exact detach is detected — the case that must not fail', () => {
    // If a byte-identical clone under the original name is missed, the detector has a
    // fundamental problem and nothing else about it is worth tuning.
    expect(reported.has(idOf('exact'))).toBe(true);
  });

  it('2 · a renamed detach is missed — the name dependence, quantified', () => {
    expect(reported.has(idOf('renamed'))).toBe(false);
  });

  it('3 · a content edit is detected — the M8 shape fix, in one case', () => {
    // This used to be a miss, and the real Figma control was worse than the model:
    // editing one word of text scored `shape 0.000`, because the frame resized and
    // *both* children's keys changed at once. An ordinary edit was indistinguishable
    // from a completely different component.
    //
    // Grading each child instead of comparing one concatenated key fixes it — a
    // recolour or a resize now costs part of that child's score rather than all of it.
    expect(reported.has(idOf('content'))).toBe(true);
  });

  it('4 · a structure edit never reaches comparison', () => {
    // An added child changes the bucket key, so the pair is rejected before scoring.
    // This isolates the near-bucket question from the scoring question.
    expect(stats.topCandidates.some((c) => c.bucket.startsWith('3'))).toBe(false);
    expect(reported.has(idOf('structure'))).toBe(false);
  });

  it('5 · the negative control is rejected', () => {
    expect(reported.has(idOf('negative'))).toBe(false);
  });

  it('the diagnostics show one row per candidate frame', () => {
    // Three frames share the component's bucket: exact, renamed, content-edited. The
    // structure-edited frame and the negative control sit in different buckets and
    // never reach comparison — itself part of the result.
    expect(stats.topCandidates).toHaveLength(3);

    // **Two rows will read `Card`** — the exact detach and the content-edited one,
    // because case 3 deliberately keeps the name. They are told apart by `shape`
    // (1.000 against 0.500), not by name, and the console table must be read that way.
    const cards = stats.topCandidates.filter((c) => c.frameName === 'Card');
    expect(cards).toHaveLength(2);
    // 1.000 for the exact detach, 0.875 for the content edit — graded, not collapsed.
    expect(new Set(cards.map((c) => c.shape))).toEqual(new Set([1, 0.875]));
  });
});

/**
 * The diagnostics must survive a console filter — M8, 16 August 2026.
 *
 * The positive-control run printed the header and no rows. The rows were not missing:
 * they were indented continuation lines carrying **no prefix**, so filtering the Figma
 * console for `DSA-CMP-001 top candidates` matched the header alone and hid the four
 * comparisons underneath it.
 *
 * Two faults, one symptom. The rows were also deduplicated per frame, which is right
 * for reading a large file and wrong here — the control fixture compares several
 * deliberately different frames against the *same* component, and every one of those
 * pairs is the evidence.
 */
describe('every comparison is retained and individually addressable', () => {
  /** Four frames sharing one component's bucket — the control fixture's shape. */
  const fourAgainstOne = () => {
    const nodes: NodeSnapshot[] = [];
    const parents: number[] = [];
    const push = (parent: NodeSnapshot, kids: readonly NodeSnapshot[]) => {
      const at = nodes.length;
      nodes.push({ ...parent, childCount: kids.length });
      parents.push(NO_PARENT);
      for (const kid of kids) {
        nodes.push(kid);
        parents.push(at);
      }
    };
    const label = () => node({ name: 'Label', type: 'TEXT', width: 80, height: 16 });
    const dot = (r = 0) =>
      node({
        name: 'Dot',
        type: 'ELLIPSE',
        width: 8,
        height: 8,
        fills: [{ kind: 'solid', visible: true, opacity: 1, colour: { r, g: 0, b: 0, a: 1 } }],
      });

    push(node({ name: 'Card', type: 'COMPONENT', component: component() }), [label(), dot()]);
    push(node({ name: 'Card' }), [label(), dot()]); // exact
    push(node({ name: 'Promo panel' }), [label(), dot()]); // renamed
    push(node({ name: 'Card' }), [label(), dot(1)]); // content-edited
    push(node({ name: 'Card copy' }), [label(), dot()]); // a fourth, same component

    return snapshot(nodes, parents);
  };

  const stats = analyseComponent(fourAgainstOne(), {
    project: DEFAULT_PROJECT_SETTINGS,
    performance: DEFAULT_USER_SETTINGS.performance,
    eligibility: runExclusionPipeline(fourAgainstOne(), DEFAULT_PROJECT_SETTINGS),
  }).detached;

  it('four comparisons produce four retained rows', () => {
    expect(stats.compared).toBe(4);
    expect(stats.comparisons).toHaveLength(4);
  });

  it('keeps several rows targeting the same component', () => {
    // The dedup that hid the evidence. All four point at `Card`, and all four survive.
    expect(stats.comparisons.every((c) => c.componentName === 'Card')).toBe(true);
    expect(new Set(stats.comparisons.map((c) => c.componentName)).size).toBe(1);
  });

  it('carries every field a row must print', () => {
    for (const c of stats.comparisons) {
      expect(Number.isFinite(c.score)).toBe(true);
      expect(Number.isFinite(c.shape)).toBe(true);
      expect(Number.isFinite(c.size)).toBe(true);
      expect(Number.isFinite(c.name)).toBe(true);
      expect(c.frameName).not.toBe('');
      expect(c.componentName).not.toBe('');
      expect(c.bucket).toMatch(/^\d+\|/u);
      expect(Array.isArray(c.frameTokens)).toBe(true);
      expect(Array.isArray(c.componentTokens)).toBe(true);
    }
  });

  it('orders rows best-first so the strongest evidence reads first', () => {
    const scores = stats.comparisons.map((c) => c.score);
    expect([...scores].sort((a, b) => b - a)).toEqual(scores);
  });

  it('distinguishes two frames that share a name by their scores', () => {
    // `Card` appears twice — the exact detach and the content-edited one. They are the
    // same string and different evidence, which is why the row carries the blend.
    const cards = stats.comparisons.filter((c) => c.frameName === 'Card');
    expect(cards).toHaveLength(2);
    // 1.000 for the exact detach, 0.875 for the content edit — graded, not collapsed.
    expect(new Set(cards.map((c) => c.shape))).toEqual(new Set([1, 0.875]));
  });

  it('stays bounded when a file produces hundreds of comparisons', () => {
    // The real file made 818. This is a diagnostic, not a payload.
    const nodes: NodeSnapshot[] = [];
    const parents: number[] = [];
    nodes.push(node({ name: 'Card', type: 'COMPONENT', childCount: 1, component: component() }));
    parents.push(NO_PARENT);
    nodes.push(node({ type: 'TEXT' }));
    parents.push(0);
    for (let i = 0; i < 120; i += 1) {
      const at = nodes.length;
      nodes.push(node({ name: `Card ${String(i)}`, childCount: 1 }));
      parents.push(NO_PARENT);
      nodes.push(node({ type: 'TEXT' }));
      parents.push(at);
    }
    const file = snapshot(nodes, parents);
    const big = analyseComponent(file, {
      project: DEFAULT_PROJECT_SETTINGS,
      performance: DEFAULT_USER_SETTINGS.performance,
      eligibility: runExclusionPipeline(file, DEFAULT_PROJECT_SETTINGS),
    }).detached;

    expect(big.compared).toBe(120);
    expect(big.comparisons.length).toBeLessThanOrEqual(50);
    expect(big.topCandidates.length).toBeLessThanOrEqual(10);
  });
});

/**
 * The real-Figma control cases, locked — M8 shape fix, 16 August 2026.
 *
 * Measured in Figma before the fix:
 *
 * ```
 *   Card         -> Card   score 1.000  shape 1.000  size 1.000  name 1.000
 *   JARD         -> Card   score 0.750  shape 1.000  size 1.000  name 0.000
 *   Promo Panel  -> Card   score 0.750  shape 1.000  size 1.000  name 0.000
 *   Card (edited)-> Card   score 0.495  shape 0.000  size 0.981  name 1.000
 * ```
 *
 * The fourth row is the defect. Editing one word of text resized the frame slightly
 * (`size 0.981`) and, because `contentKey` folded every attribute into one string
 * compared for equality, **both** children's keys changed at once and `shape`
 * collapsed to zero. A one-word edit scored lower than a completely renamed clone.
 *
 * These pin all four, plus the two properties the fix must not break: an unrelated
 * frame is still rejected, and two icons differing only in artwork are still not
 * duplicates.
 */
describe('the Figma control cases survive the shape fix', () => {
  const text = (name: string, width: number) =>
    node({ name, type: 'TEXT', width, height: 16, text: null });

  /** Component plus one candidate, sized so the frame resize is modelled faithfully. */
  const control = (frameName: string, editedWidth: number | null) => {
    const nodes = [
      node({
        name: 'Card',
        type: 'COMPONENT',
        width: 120,
        height: 40,
        childCount: 2,
        component: component(),
      }),
      text('Title', 80),
      text('Body', 60),
      node({
        name: frameName,
        childCount: 2,
        // The measured frame-level size term was 0.981 on the edited case.
        width: editedWidth === null ? 120 : 118,
        height: 40,
      }),
      text('Title', editedWidth ?? 80),
      text('Body', 60),
    ];
    const file = snapshot(nodes, [NO_PARENT, 0, 0, NO_PARENT, 3, 3]);
    return { file, match: similarity(file, childIndex(file), 3, 0) };
  };

  it('exact detach — unchanged at 1.000', () => {
    const { match } = control('Card', null);
    expect(match.shape).toBe(1);
    expect(match.name).toBe(1);
    expect(match.score).toBe(1);
  });

  it('renamed detach — still 0.750, still missed', () => {
    // Untouched by this change: `shape` and `size` were already perfect, and the name
    // weight was explicitly out of scope.
    for (const name of ['JARD', 'Promo Panel']) {
      const { file, match } = control(name, null);
      expect(match.shape).toBe(1);
      expect(match.name).toBe(0);
      expect(match.score).toBe(0.75);
      expect(of(file, 'DSA-CMP-001')).toHaveLength(0);
    }
  });

  it('content-edited detach — shape no longer collapses to zero', () => {
    // The fix. One narrower text child and a slightly narrower frame used to score
    // `shape 0.000`; each child is now graded, so the divergence is proportionate.
    const { file, match } = control('Card', 68);

    expect(match.shape).toBeGreaterThan(0.8);
    expect(match.size).toBeGreaterThan(0.95);
    expect(match.score).toBeGreaterThan(0.85);
    expect(of(file, 'DSA-CMP-001')).toHaveLength(1);
  });

  it('the per-child scores say which child diverged', () => {
    // The instrumentation that made the diagnosis possible: one number per child, so
    // "one child is wrong" and "every child is slightly off" are distinguishable.
    const { file } = control('Card', 68);
    const scores = childScores(file, childIndex(file), 3, 0);

    expect(scores).toHaveLength(2);
    expect(scores[1]).toBe(1); // the untouched child
    expect(scores[0]).toBeLessThan(1); // the edited one
    expect(scores[0]).toBeGreaterThan(0.5); // but not collapsed
  });

  it('an unrelated frame is still rejected — precision holds', () => {
    const nodes = [
      node({
        name: 'Card',
        type: 'COMPONENT',
        width: 120,
        height: 40,
        childCount: 2,
        component: component(),
      }),
      text('Title', 80),
      text('Body', 60),
      node({ name: 'Sidebar', width: 300, height: 600, childCount: 2 }),
      text('Nav', 200),
      text('Footer', 180),
    ];
    const file = snapshot(nodes, [NO_PARENT, 0, 0, NO_PARENT, 3, 3]);
    expect(of(file, 'DSA-CMP-001')).toHaveLength(0);
  });

  it('two icons differing only in artwork are still not duplicates', () => {
    // The CMP-002 fix must survive. Geometry stayed a **gate** inside the per-child
    // score for exactly this reason — grading it would have let a magnifying glass and
    // an envelope agree on type, fill and size and slip back over the threshold.
    const icon = (name: string, hash: string) => [
      node({
        name,
        type: 'COMPONENT',
        width: 24,
        height: 24,
        childCount: 1,
        component: component(),
      }),
      node({ name: 'Vector', type: 'VECTOR', width: 20, height: 20, geometryHash: hash }),
    ];
    const nodes = [...icon('Icons/Search', 'aaaa'), ...icon('Icons/Email', 'bbbb')];
    const file = snapshot(nodes, [NO_PARENT, 0, NO_PARENT, 2]);

    expect(similarity(file, childIndex(file), 0, 2).shape).toBe(0);
    expect(of(file, 'DSA-CMP-002')).toHaveLength(0);
  });
});
