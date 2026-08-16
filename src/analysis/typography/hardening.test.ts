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
import { getRule } from '../../types/index';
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
 * 2. **`DSA-TYP-003`'s wording claimed more than its evidence.** It called a size
 *    "not part of the declared scale" as though that settled the matter, when the
 *    same fact reads two ways — a stray size, or a scale short one entry.
 *
 * The review also surfaced the TYP-001/TYP-003 overlap: when the scale comes from
 * declared styles a styled node's size *is* a scale value by construction, so the
 * off-scale rule fires almost entirely on nodes TYP-001 also reports. **That overlap
 * is intended and locked** (Decision A, 15 August 2026) — the two are independent
 * evidence, and a detection rule that silenced another to tidy the list would be
 * hiding a fact. De-duplication and ordering belong to presentation.
 *
 * Locked alongside it (Decision B): documentation and specimen content is auditable.
 * The auditor audits the scope the user chose, and no default silently excludes it.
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

  it('says whether the affected layers are styled, as evidence of intent', () => {
    // 6px on styled layers means the system declares 6px somewhere; on unstyled
    // layers it means someone typed it. A property of these layers — not a claim
    // about another rule, which Decision A keeps out of detection.
    const [issue] = of(file, 'DSA-TYP-003');
    expect(issue?.title).toBe('6px sits outside the type scale');
    expect(issue?.detail).toContain('None of them carry a text style');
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
    expect(of(mixedFile, 'DSA-TYP-003')[0]?.detail).toContain('1 of them carries no text style');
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
    const names = [
      'Style Guide',
      'Documentation',
      'Example',
      'Specimen',
      'Type@16',
      'Components',
      'Foundation',
      'Tokens',
      'Playground',
      'Sandbox',
      'Demo',
    ];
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

// ── Decision A, 15 August 2026 ─────────────────────────────────────────────

describe('one node may carry evidence for both TYP-001 and TYP-003', () => {
  /**
   * The lock, pinned. Neither rule may suppress the other: "missing text style" and
   * "outside the type scale" are independent facts about the same layer, and a
   * detection rule that hid one to shorten the list would be hiding evidence.
   *
   * If a later change ever adds such a suppression — however reasonable it looks in
   * a diff — this test is what goes red.
   */
  const only = node({ name: 'Caption', text: text({ fontSize: 6, lineHeight: m(9, 'PIXELS') }) });
  const file = snapshot(
    [
      ...SCALE.map((size, i) =>
        styled(`S:${String(i)}`, {
          text: text({ fontSize: size, lineHeight: m(size * 1.5, 'PIXELS') }),
        }),
      ),
      only,
    ],
    scaleStyles,
  );

  it('reports the same node under both rules', () => {
    const reportedBy = (ruleId: string) =>
      of(file, ruleId).flatMap((issue) => issue.occurrences.map((o) => o.id));

    expect(reportedBy('DSA-TYP-001')).toContain(only.id);
    expect(reportedBy('DSA-TYP-003')).toContain(only.id);
  });

  it('keeps both findings distinct, with their own severities', () => {
    const [one] = of(file, 'DSA-TYP-001');
    const [three] = of(file, 'DSA-TYP-003');

    expect(one?.severity).toBe('high');
    expect(three?.severity).toBe('medium');
    expect(one?.fingerprint).not.toBe(three?.fingerprint);
  });

  it('does not tell the user which to fix first', () => {
    // Prioritisation is presentation's job. Detection states facts.
    const detail = of(file, 'DSA-TYP-003')[0]?.detail ?? '';
    expect(detail).not.toMatch(/resolves this|fix .* first|instead of/i);
  });
});

// ── remaining §6 cases ─────────────────────────────────────────────────────

describe('cases the verification gate asked for by name', () => {
  it('groups letter spacing by weight, so two weights are not an inconsistency', () => {
    // TYP-005 is "as TYP-004, grouped by size *and weight*". Tracking a Bold display
    // line differently from Regular body text at the same size is a real decision.
    const file = snapshot([
      node({ text: text({ fontStyle: 'Regular', letterSpacing: m(0, 'PIXELS') }) }),
      node({ text: text({ fontStyle: 'Bold', letterSpacing: m(-1, 'PIXELS') }) }),
    ]);
    expect(of(file, 'DSA-TYP-005')).toHaveLength(0);
  });

  it('flags two spacings at the same size and weight', () => {
    const file = snapshot([
      node({ text: text({ letterSpacing: m(0, 'PIXELS') }) }),
      node({ text: text({ letterSpacing: m(-1, 'PIXELS') }) }),
    ]);
    expect(of(file, 'DSA-TYP-005')).toHaveLength(1);
  });

  it('treats a fractional size as its own value, not a rounded neighbour', () => {
    // 15.5px is not 16px. Keying rounds to three decimals to absorb resize noise,
    // which is a floating-point guard and never a tolerance.
    const file = snapshot([node({ text: text({ fontSize: 15.5 }) })], scaleStyles);
    const [issue] = of(file, 'DSA-TYP-003');

    expect(issue?.title).toBe('15.5px sits outside the type scale');
    expect(issue?.detail).toContain('Nearest scale values: 12, 16');
  });

  it('does not split one fractional size into two by floating-point noise', () => {
    const file = snapshot(
      [node({ text: text({ fontSize: 15.5 }) }), node({ text: text({ fontSize: 15.5000001 }) })],
      scaleStyles,
    );
    expect(of(file, 'DSA-TYP-003')).toHaveLength(1);
  });

  it('counts more than three families as a finding, and does not score it', () => {
    const file = snapshot(
      ['Inter', 'Roboto', 'Georgia', 'Courier'].map((fontFamily) =>
        node({ text: text({ fontFamily }) }),
      ),
    );
    const [issue] = of(file, 'DSA-TYP-007');

    expect(issue?.title).toBe('4 font families in use');
    // Advisory means **non-scoring**, which is the property that matters — not a
    // particular severity label. `RULES.md`: "some brands legitimately run three or
    // four families and the tool has no business ruling on that."
    expect(issue?.severity).toBe('low');
    expect(getRule('DSA-TYP-007').scoring.scores).toBe(false);
  });

  it('audits text in a detached instance as ordinary text', () => {
    // A detached instance is a plain frame, so its text arrives with `insideInstance`
    // false and no component record. There is nothing to distinguish and nothing to
    // special-case — which is the assertion.
    const file = snapshot([node({ name: 'Was an instance', insideInstance: false })]);
    expect(of(file, 'DSA-TYP-001')).toHaveLength(1);
  });

  it('survives ten thousand unstyled nodes without collapsing them', () => {
    const file = snapshot(Array.from({ length: 10_000 }, () => node()));
    const issues = of(file, 'DSA-TYP-001');

    expect(issues).toHaveLength(10_000);
    expect(issues.every((issue) => issue.occurrenceCount === 1)).toBe(true);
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
