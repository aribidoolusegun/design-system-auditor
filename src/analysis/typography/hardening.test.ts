import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PROJECT_SETTINGS,
  DEFAULT_USER_SETTINGS,
  NO_PARENT,
  type FileSnapshot,
  type NodeSnapshot,
  type StyleSnapshot,
  type TextSnapshot,
  type TextStyleSnapshot,
} from '../../types/index';
import { runExclusionPipeline } from '../exclusions/pipeline';
import { analyseTypography } from './index';

/**
 * Adversarial review of the typography analyser — 15 August 2026.
 *
 * A real Figma Community design system was scanned and the output examined finding by
 * finding. These pin what that review established, so a later change cannot quietly
 * undo it. Two defects were provable from the implementation alone:
 *
 * 1. **Mixed text styles read as no text style.** The collector flattens Figma's
 *    `mixed` sentinel to the same `null` it uses for `''`, so `DSA-TYP-001` reported
 *    "Text has no text style" about nodes that were partly styled. A falsehood, not a
 *    judgement call.
 *
 * 2. **`DSA-TYP-003` shadowed `DSA-TYP-001`.** When the scale comes from declared
 *    styles, a styled node's size *is* a scale value by construction — so the
 *    off-scale rule can only fire on nodes TYP-001 has already reported. On the real
 *    file, 15 of 15. Two rows, one action.
 *
 * The third thing the review established is what must **not** change: no suppression
 * by layer name. `Type@16` and `Style Guide` stay auditable.
 */

let counter = 0;

const m = (value: number, unit: string) => ({ value, unit });

function text(over: Partial<TextSnapshot> = {}): TextSnapshot {
  return {
    length: 10,
    fontFamily: 'Inter',
    fontStyle: 'Regular',
    fontSize: 16,
    lineHeight: m(24, 'PIXELS'),
    letterSpacing: m(0, 'PIXELS'),
    textAlignHorizontal: 'LEFT',
    textCase: 'ORIGINAL',
    textDecoration: 'NONE',
    paragraphSpacing: 0,
    paragraphIndent: 0,
    hasMixedStyling: false,
    ...over,
  };
}

function node(over: Partial<NodeSnapshot> = {}): NodeSnapshot {
  counter += 1;
  return {
    id: `n${String(counter)}`,
    name: 'Label',
    type: 'TEXT',
    pageIndex: 0,
    depth: 2,
    visible: true,
    effectivelyHidden: false,
    locked: false,
    opacity: 1,
    effectiveOpacity: 1,
    width: 100,
    height: 20,
    fills: [],
    strokes: [],
    strokeWeights: null,
    corners: null,
    styles: { fill: null, stroke: null, text: null, effect: null, grid: null },
    boundVariables: { byField: {}, cornerRadiusFullyBound: false, strokeWeightFullyBound: false },
    autoLayout: null,
    text: text(),
    component: null,
    insideInstance: false,
    childCount: 0,
    ...over,
  };
}

/** A text node bound to a variable on one field. */
const bound = (field: string, over: Partial<NodeSnapshot> = {}): NodeSnapshot =>
  node({
    ...over,
    boundVariables: {
      byField: { [field]: 'VariableID:1:1' },
      cornerRadiusFullyBound: false,
      strokeWeightFullyBound: false,
    },
  });

const styled = (id: string, over: Partial<NodeSnapshot> = {}): NodeSnapshot =>
  node({ ...over, styles: { fill: null, stroke: null, text: id, effect: null, grid: null } });

function textStyle(id: string, name: string, over: Partial<TextStyleSnapshot> = {}): StyleSnapshot {
  return {
    id,
    name,
    type: 'text',
    isRemote: false,
    text: {
      fontFamily: 'Inter',
      fontStyle: 'Regular',
      fontSize: 16,
      lineHeight: { value: 24, unit: 'PIXELS' },
      letterSpacing: { value: 0, unit: 'PIXELS' },
      textCase: 'ORIGINAL',
      textDecoration: 'NONE',
      paragraphSpacing: 0,
      paragraphIndent: 0,
      ...over,
    },
  };
}

function snapshot(
  nodes: readonly NodeSnapshot[],
  styles: readonly StyleSnapshot[] = [],
): FileSnapshot {
  return {
    schemaVersion: 1,
    capturedAt: '2026-08-15T00:00:00.000Z',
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
    pages: [{ id: 'p', name: 'Style Guide', nodeCount: nodes.length }],
    nodes,
    parentIndex: nodes.map(() => NO_PARENT),
    localStyles: styles,
    localVariables: [],
    variableCollections: [],
  };
}

const run = (file: FileSnapshot) =>
  analyseTypography(file, {
    project: DEFAULT_PROJECT_SETTINGS,
    performance: DEFAULT_USER_SETTINGS.performance,
    eligibility: runExclusionPipeline(file, DEFAULT_PROJECT_SETTINGS),
  });

const of = (file: FileSnapshot, ruleId: string) =>
  run(file).issues.filter((issue) => issue.ruleId === ruleId);

/** The five-size scale the fixtures below are judged against. */
const SCALE = [12, 16, 24, 32, 48];
/** `SCALE` cycled without a non-null assertion — `noUncheckedIndexedAccess` is on. */
function cycle(i: number): number {
  const size = SCALE[i % SCALE.length];
  if (size === undefined) throw new Error('SCALE is empty');
  return size;
}

const scaleStyles = SCALE.map((size, i) =>
  textStyle(`S:${String(i)}`, `Body/${String(size)}`, {
    fontSize: size,
    lineHeight: { value: size * 1.5, unit: 'PIXELS' },
  }),
);

// ── defect 1: mixed text styles ────────────────────────────────────────────

describe('a partly styled node is not an unstyled node', () => {
  const partly = node({ text: text({ textStyleMixed: true }) });

  it('DSA-TYP-001 does not claim it has no text style', () => {
    // The rule is scoped by `RULES.md` to nodes with *no* `textStyleId`. This node has
    // one on some of its characters, so the honest answer is silence.
    expect(of(snapshot([partly]), 'DSA-TYP-001')).toHaveLength(0);
  });

  it('still flags a node that genuinely has none', () => {
    // The guard must not have turned the rule off.
    expect(of(snapshot([node()]), 'DSA-TYP-001')).toHaveLength(1);
  });

  it('is excluded from the consistency rules too', () => {
    // TYP-004/005 are scoped to text where "no distinguishing text style is applied".
    // Two partly styled nodes differing in line height are not that population.
    const file = snapshot([
      node({ text: text({ textStyleMixed: true }) }),
      node({ text: text({ textStyleMixed: true, lineHeight: m(30, 'PIXELS') }) }),
    ]);
    expect(of(file, 'DSA-TYP-004')).toHaveLength(0);
  });

  it('cannot "exactly match" a style under DSA-TYP-006', () => {
    // Its characters do not share one definition, so there is nothing to match.
    const file = snapshot([partly], [textStyle('S:1', 'Body')]);
    expect(of(file, 'DSA-TYP-006')).toHaveLength(0);
  });

  it('a mixed style is distinguishable from mixed formatting', () => {
    // The two facts are independent: this node's family and size are single values.
    // If one flag ever stood in for the other, this is where it would show.
    const file = snapshot([node({ text: text({ textStyleMixed: true, hasMixedStyling: false }) })]);
    expect(of(file, 'DSA-TYP-001')).toHaveLength(0);
    expect(of(file, 'DSA-TYP-003')).toHaveLength(0);
  });
});

// ── defect 2: TYP-003 shadowing TYP-001 ────────────────────────────────────

describe('an off-scale size says what it can support', () => {
  const file = snapshot(
    [
      ...SCALE.map((size, i) =>
        styled(`S:${String(i)}`, {
          text: text({ fontSize: size, lineHeight: m(size * 1.5, 'PIXELS') }),
        }),
      ),
      node({ name: 'Caption', text: text({ fontSize: 6, lineHeight: m(9, 'PIXELS') }) }),
      node({ name: 'Caption', text: text({ fontSize: 6, lineHeight: m(9, 'PIXELS') }) }),
    ],
    scaleStyles,
  );

  it('names the overlap with DSA-TYP-001 instead of reading as a second problem', () => {
    const [issue] = of(file, 'DSA-TYP-003');
    expect(issue?.title).toBe('6px sits outside the type scale');
    expect(issue?.detail).toContain('no text style, so applying one resolves this too');
  });

  it('offers both readings rather than asserting the typography is wrong', () => {
    // `RULES.md` rates this rule `probable`. What the evidence supports is that no
    // style declares the size — which may mean the layers are stray, or the scale is.
    expect(of(file, 'DSA-TYP-003')[0]?.detail).toContain('or the scale is missing 6px');
  });

  it('reports a partial overlap honestly', () => {
    const mixedFile = snapshot(
      [
        ...SCALE.map((size, i) =>
          styled(`S:${String(i)}`, {
            text: text({ fontSize: size, lineHeight: m(size * 1.5, 'PIXELS') }),
          }),
        ),
        node({ text: text({ fontSize: 6 }) }),
        styled('S:0', { text: text({ fontSize: 6 }) }),
      ],
      scaleStyles,
    );
    expect(of(mixedFile, 'DSA-TYP-003')[0]?.detail).toContain('1 of them also has no text style');
  });
});

// ── variable-governed typography ───────────────────────────────────────────

describe('typography governed by variables', () => {
  it('a bound font size is not measured against the scale', () => {
    // The size is managed and changeable in one place. If the *variable* is wrong,
    // that is a `DSA-VAR-*` finding, not a typography one.
    const file = snapshot([bound('fontSize', { text: text({ fontSize: 7 }) })], scaleStyles);
    expect(of(file, 'DSA-TYP-003')).toHaveLength(0);
  });

  it('an unbound node at the same size still is', () => {
    const file = snapshot([node({ text: text({ fontSize: 7 }) })], scaleStyles);
    expect(of(file, 'DSA-TYP-003')).toHaveLength(1);
  });

  it('a bound line height is not an inconsistency', () => {
    const file = snapshot([
      bound('lineHeight'),
      bound('lineHeight', { text: text({ lineHeight: m(30, 'PIXELS') }) }),
    ]);
    expect(of(file, 'DSA-TYP-004')).toHaveLength(0);
  });

  it('a bound letter spacing is not an inconsistency', () => {
    const file = snapshot([
      bound('letterSpacing'),
      bound('letterSpacing', { text: text({ letterSpacing: m(2, 'PIXELS') }) }),
    ]);
    expect(of(file, 'DSA-TYP-005')).toHaveLength(0);
  });

  it('binding a variable does not excuse a missing text style', () => {
    // Deliberate. Variables and text styles are separate Figma primitives and
    // `RULES.md` asks only whether a style is applied. Treating a bound size as a
    // style would be the analyser inventing product policy.
    expect(of(snapshot([bound('fontSize')]), 'DSA-TYP-001')).toHaveLength(1);
  });
});

// ── what must never be added ───────────────────────────────────────────────

describe('no suppression by layer name', () => {
  it('audits documentation and specimen text like any other text', () => {
    // Name matching would be invisible, unfixable by the user, and wrong the moment a
    // team names a production layer `Example`. The exclusion mechanism that *does*
    // exist is `exclusions.ignoredNamePatterns` — user-owned, and empty by default.
    const names = ['Type@16', 'Style Guide', 'Documentation', 'Example', 'Specimen', 'Components'];
    const file = snapshot(names.map((name) => node({ name })));

    expect(of(file, 'DSA-TYP-001')).toHaveLength(names.length);
  });

  it('honours an explicit user pattern instead', () => {
    const file = snapshot([node({ name: 'Type@16' }), node({ name: 'Button' })]);
    const project = {
      ...DEFAULT_PROJECT_SETTINGS,
      exclusions: { ...DEFAULT_PROJECT_SETTINGS.exclusions, ignoredNamePatterns: ['Type@*'] },
    };

    const issues = analyseTypography(file, {
      project,
      performance: DEFAULT_USER_SETTINGS.performance,
      eligibility: runExclusionPipeline(file, project),
    }).issues.filter((issue) => issue.ruleId === 'DSA-TYP-001');

    expect(issues).toHaveLength(1);
    expect(issues[0]?.detail).toContain('Button');
  });
});

// ── evidence ───────────────────────────────────────────────────────────────

describe('a finding carries enough to act on', () => {
  it('states the typography, not just the layer name', () => {
    // `Type@16 — HIGH — Style Guide` is not actionable. Whether a style already exists
    // for `Inter Regular 16px/24px` is the question the user is actually asking.
    const detail = of(snapshot([node({ name: 'Type@16' })]), 'DSA-TYP-001')[0]?.detail;
    expect(detail).toContain('Inter Regular 16px/24px');
  });

  it('says so when the node has no single typography to state', () => {
    const mixed = node({ text: text({ hasMixedStyling: true, fontSize: null }) });
    expect(of(snapshot([mixed]), 'DSA-TYP-001')[0]?.detail).toContain('mixed formatting');
  });
});

// ── the population, at the edges ───────────────────────────────────────────

describe('populations the review asked about', () => {
  it('no text nodes at all produces nothing', () => {
    expect(run(snapshot([node({ type: 'FRAME', text: null })])).issues).toEqual([]);
  });

  it('one text node produces exactly one finding', () => {
    expect(of(snapshot([node()]), 'DSA-TYP-001')).toHaveLength(1);
  });

  it('a fully compliant file produces nothing at all', () => {
    const file = snapshot(
      SCALE.map((size, i) =>
        styled(`S:${String(i)}`, {
          text: text({ fontSize: size, lineHeight: m(size * 1.5, 'PIXELS') }),
        }),
      ),
      scaleStyles,
    );
    expect(run(file).issues).toEqual([]);
  });

  it('a wholly unmanaged file flags every node once, and only once', () => {
    const file = snapshot(Array.from({ length: 200 }, () => node()));
    const issues = of(file, 'DSA-TYP-001');

    expect(issues).toHaveLength(200);
    expect(new Set(issues.map((issue) => issue.fingerprint)).size).toBe(200);
  });

  it('a display size used once is legitimate when a style declares it', () => {
    // The isolated-size case. One 48px hero is not an outlier if the system says 48px
    // exists — declaration beats frequency, which is why the styles path comes first.
    const file = snapshot([styled('S:4', { text: text({ fontSize: 48 }) })], scaleStyles);
    expect(of(file, 'DSA-TYP-003')).toHaveLength(0);
  });

  it('component and instance text is audited as text', () => {
    // No instance-specific typography rule exists in `RULES.md`, and inventing one was
    // out of scope. What matters is that neither is silently dropped.
    const file = snapshot([
      node({ name: 'In component', depth: 3 }),
      node({ name: 'In instance', insideInstance: true, depth: 3 }),
    ]);
    expect(of(file, 'DSA-TYP-001')).toHaveLength(2);
  });
});

// ── the real file, reproduced ──────────────────────────────────────────────

describe('the shape of the real Community file', () => {
  it('reproduces 54 unstyled nodes and one off-scale size, and links them', () => {
    const nodes: NodeSnapshot[] = [];
    for (let i = 0; i < 346; i += 1) {
      const size = cycle(i);
      nodes.push(
        styled(`S:${String(i % 5)}`, {
          text: text({ fontSize: size, lineHeight: m(size * 1.5, 'PIXELS') }),
        }),
      );
    }
    // 39 unstyled at scale sizes, 15 unstyled at 6px — the observed split.
    for (let i = 0; i < 39; i += 1) {
      const size = cycle(i);
      nodes.push(node({ text: text({ fontSize: size, lineHeight: m(size * 1.5, 'PIXELS') }) }));
    }
    for (let i = 0; i < 15; i += 1) {
      nodes.push(node({ text: text({ fontSize: 6, lineHeight: m(9, 'PIXELS') }) }));
    }

    const result = run(snapshot(nodes, scaleStyles));
    const one = result.issues.filter((issue) => issue.ruleId === 'DSA-TYP-001');
    const three = result.issues.filter((issue) => issue.ruleId === 'DSA-TYP-003');

    expect(result.scale).toMatchObject({ sizes: SCALE, source: 'styles', usable: true });
    expect(one).toHaveLength(54);
    expect(three).toHaveLength(1);

    // The shadowing, measured rather than asserted: every layer the off-scale rule
    // reports is already reported by the missing-style rule.
    const reportedByOne = new Set(one.flatMap((issue) => issue.occurrences.map((o) => o.id)));
    const reportedByThree = three.flatMap((issue) => issue.occurrences.map((o) => o.id));

    expect(reportedByThree).toHaveLength(15);
    expect(reportedByThree.every((id) => reportedByOne.has(id))).toBe(true);
  });
});
