import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PROJECT_SETTINGS,
  DEFAULT_USER_SETTINGS,
  NO_PARENT,
  type FileSnapshot,
  type NodeSnapshot,
  type ProjectSettings,
  type StyleSnapshot,
  type TextSnapshot,
  type TextStyleSnapshot,
} from '../../types/index';
import { runExclusionPipeline } from '../exclusions/pipeline';
import { analyseTypography } from './index';
import { deriveTypeScale, isOnScale, nearestOnScale } from './scale';
import { describeMeasure, nodeSignature, styleSignature } from './signature';

/**
 * The typography analyser — `RULES.md` §3, M5.1.
 *
 * The governing principle is **precision over volume**, so roughly half of these assert
 * that something is *not* reported. A heading hierarchy, a bold word mid-paragraph, a
 * remote library style and an empty placeholder are all things a careless typography
 * auditor flags and a trustworthy one does not.
 */

let counter = 0;

function text(over: Partial<TextSnapshot> = {}): TextSnapshot {
  return {
    length: 12,
    fontFamily: 'Inter',
    fontStyle: 'Regular',
    fontSize: 16,
    lineHeight: { value: 24, unit: 'PIXELS' },
    letterSpacing: { value: 0, unit: 'PIXELS' },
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
    depth: 1,
    visible: true,
    effectivelyHidden: false,
    locked: false,
    opacity: 1,
    effectiveOpacity: 1,
    width: 120,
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

function styleProps(over: Partial<TextStyleSnapshot> = {}): TextStyleSnapshot {
  return {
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
  };
}

function textStyle(
  id: string,
  name: string,
  over: Partial<TextStyleSnapshot> = {},
  isRemote = false,
): StyleSnapshot {
  return { id, name, type: 'text', isRemote, text: styleProps(over) };
}

function snapshot(
  nodes: readonly NodeSnapshot[],
  styles: readonly StyleSnapshot[] = [],
): FileSnapshot {
  return {
    schemaVersion: 1,
    capturedAt: '2026-08-12T00:00:00.000Z',
    scope: { kind: 'file' },
    fileName: 'Test',
    stats: {
      nodesVisited: nodes.length,
      pagesScanned: 1,
      durationMs: 0,
      truncated: false,
      truncatedReason: null,
      excludedCount: 0,
    },
    eligibleNodes: {
      colour: 0,
      typography: 0,
      layout: 0,
      spacing: 0,
      component: 0,
      variable: 0,
    },
    pages: [{ id: 'p', name: 'Page 1', nodeCount: nodes.length }],
    nodes,
    parentIndex: nodes.map(() => NO_PARENT),
    localStyles: styles,
    localVariables: [],
    variableCollections: [],
  };
}

function analyse(file: FileSnapshot, project: ProjectSettings = DEFAULT_PROJECT_SETTINGS) {
  return analyseTypography(file, {
    project,
    performance: DEFAULT_USER_SETTINGS.performance,
    eligibility: runExclusionPipeline(file, project),
  });
}

const idsOf = (result: ReturnType<typeof analyse>, ruleId: string) =>
  result.issues.filter((issue) => issue.ruleId === ruleId);

// ── DSA-TYP-001 ────────────────────────────────────────────────────────────

describe('DSA-TYP-001 — text with no style', () => {
  it('positive · flags an unstyled text node', () => {
    expect(idsOf(analyse(snapshot([node()])), 'DSA-TYP-001')).toHaveLength(1);
  });

  it('negative · ignores text carrying a style', () => {
    const styled = node({
      styles: { fill: null, stroke: null, text: 'S:1', effect: null, grid: null },
    });
    expect(idsOf(analyse(snapshot([styled])), 'DSA-TYP-001')).toHaveLength(0);
  });

  it('boundary · ignores empty text', () => {
    // A placeholder layer carries configuration but has made no typographic decision.
    // Real files are full of them, and reporting each is noise, not an audit.
    expect(
      idsOf(analyse(snapshot([node({ text: text({ length: 0 }) })])), 'DSA-TYP-001'),
    ).toHaveLength(0);
  });

  it('mixed · still flags mixed-format text with no style', () => {
    // Mixed formatting is not a reason to skip *this* rule: the node has no style
    // whatever its ranges do, and that is a fact we can state with certainty.
    const mixed = node({ text: text({ hasMixedStyling: true, fontSize: null }) });
    expect(idsOf(analyse(snapshot([mixed])), 'DSA-TYP-001')).toHaveLength(1);
  });

  it('unknown · a remote style still counts as styled', () => {
    // Consuming a published library is the goal, not a defect.
    const remote = node({
      styles: { fill: null, stroke: null, text: 'S:remote', effect: null, grid: null },
    });
    expect(
      idsOf(analyse(snapshot([remote], [textStyle('S:remote', 'Body', {}, true)])), 'DSA-TYP-001'),
    ).toHaveLength(0);
  });

  it('ignores non-text nodes entirely', () => {
    const frame = node({ type: 'FRAME', text: null });
    expect(idsOf(analyse(snapshot([frame])), 'DSA-TYP-001')).toHaveLength(0);
  });
});

// ── DSA-TYP-002 ────────────────────────────────────────────────────────────

describe('DSA-TYP-002 — duplicate text styles', () => {
  it('positive · flags two styles with identical definitions', () => {
    const file = snapshot([], [textStyle('S:1', 'Body'), textStyle('S:2', 'Paragraph')]);
    const issues = idsOf(analyse(file), 'DSA-TYP-002');

    expect(issues).toHaveLength(1);
    // Name is ignored — that is the point of the rule.
    expect(issues[0]?.detail).toContain('Body');
    expect(issues[0]?.detail).toContain('Paragraph');
  });

  it('negative · ignores styles that differ in any compared property', () => {
    const file = snapshot(
      [],
      [textStyle('S:1', 'Body'), textStyle('S:2', 'Large', { fontSize: 18 })],
    );
    expect(idsOf(analyse(file), 'DSA-TYP-002')).toHaveLength(0);
  });

  it('boundary · units are part of equality', () => {
    // 24px and 150% render identically at 16px, and are not the same definition.
    const file = snapshot(
      [],
      [
        textStyle('S:1', 'A', { lineHeight: { value: 24, unit: 'PIXELS' } }),
        textStyle('S:2', 'B', { lineHeight: { value: 150, unit: 'PERCENT' } }),
      ],
    );
    expect(idsOf(analyse(file), 'DSA-TYP-002')).toHaveLength(0);
  });

  it('boundary · AUTO line height is not a number', () => {
    const file = snapshot(
      [],
      [
        textStyle('S:1', 'A', { lineHeight: { value: null, unit: 'AUTO' } }),
        textStyle('S:2', 'B', { lineHeight: { value: 0, unit: 'PIXELS' } }),
      ],
    );
    expect(idsOf(analyse(file), 'DSA-TYP-002')).toHaveLength(0);
  });

  it('unknown · a style with no readable properties is skipped', () => {
    const broken: StyleSnapshot = { id: 'S:x', name: 'Broken', type: 'text', isRemote: false };
    const file = snapshot([], [broken, textStyle('S:1', 'Body')]);
    expect(idsOf(analyse(file), 'DSA-TYP-002')).toHaveLength(0);
  });

  it('deterministic · same styles in a different order give the same report', () => {
    const a = analyse(snapshot([], [textStyle('S:1', 'Body'), textStyle('S:2', 'Paragraph')]));
    const b = analyse(snapshot([], [textStyle('S:2', 'Paragraph'), textStyle('S:1', 'Body')]));

    expect(a.issues.map((i) => i.title)).toEqual(b.issues.map((i) => i.title));
    expect(a.issues[0]?.fingerprint).toBe(b.issues[0]?.fingerprint);
  });
});

// ── DSA-TYP-003 ────────────────────────────────────────────────────────────

describe('DSA-TYP-003 — font size off the type scale', () => {
  const styles = [
    textStyle('S:h1', 'H1', { fontSize: 32 }),
    textStyle('S:h2', 'H2', { fontSize: 24 }),
    textStyle('S:body', 'Body', { fontSize: 16 }),
    textStyle('S:caption', 'Caption', { fontSize: 12 }),
  ];

  it('positive · flags a size the declared scale does not contain', () => {
    const file = snapshot([node({ text: text({ fontSize: 17 }) })], styles);
    const issues = idsOf(analyse(file), 'DSA-TYP-003');

    expect(issues).toHaveLength(1);
    expect(issues[0]?.detail).toContain('16');
  });

  it('negative · a heading hierarchy is not a violation', () => {
    // 12/16/24/32 are all declared. Different sizes are the *point* of a type scale.
    const file = snapshot(
      [32, 24, 16, 12].map((fontSize) => node({ text: text({ fontSize }) })),
      styles,
    );
    expect(idsOf(analyse(file), 'DSA-TYP-003')).toHaveLength(0);
  });

  it('boundary · reports nothing when no scale can be established', () => {
    // No styles, and too few nodes for a distribution. "Off scale" needs a scale.
    const file = snapshot([node({ text: text({ fontSize: 17 }) })]);
    expect(idsOf(analyse(file), 'DSA-TYP-003')).toHaveLength(0);
  });

  it('boundary · floating-point noise does not split one size into two', () => {
    const file = snapshot(
      [
        node({ text: text({ fontSize: 16.0000001 }) }),
        node({ text: text({ fontSize: 15.9999999 }) }),
      ],
      styles,
    );
    expect(idsOf(analyse(file), 'DSA-TYP-003')).toHaveLength(0);
  });

  it('mixed · a mixed-size node is not judged', () => {
    const mixed = node({ text: text({ hasMixedStyling: true, fontSize: null }) });
    expect(idsOf(analyse(snapshot([mixed], styles)), 'DSA-TYP-003')).toHaveLength(0);
  });

  it('groups every layer at one off-scale size into a single finding', () => {
    const file = snapshot(
      Array.from({ length: 40 }, () => node({ text: text({ fontSize: 17 }) })),
      styles,
    );
    const issues = idsOf(analyse(file), 'DSA-TYP-003');

    expect(issues).toHaveLength(1);
    expect(issues[0]?.occurrenceCount).toBe(40);
  });

  it('falls back to the distribution when the file declares no styles', () => {
    // 1 node in 201 is 0.5%, under the rule's 1% threshold. At 61 nodes a single use
    // is 1.6% and legitimately *on* the observed scale — the arithmetic matters, and
    // an earlier fixture here got it wrong in a way that looked right.
    const nodes = [
      ...Array.from({ length: 200 }, () => node({ text: text({ fontSize: 16 }) })),
      node({ text: text({ fontSize: 17 }) }),
    ];
    const result = analyse(snapshot(nodes));

    expect(result.scale.source).toBe('distribution');
    expect(idsOf(result, 'DSA-TYP-003')).toHaveLength(1);
  });
});

// ── DSA-TYP-004 / 005 ──────────────────────────────────────────────────────

describe('DSA-TYP-004 — inconsistent line height', () => {
  it('positive · flags one size carrying two line heights', () => {
    const file = snapshot([
      node({ text: text({ lineHeight: { value: 20, unit: 'PIXELS' } }) }),
      node({ text: text({ lineHeight: { value: 24, unit: 'PIXELS' } }) }),
    ]);
    expect(idsOf(analyse(file), 'DSA-TYP-004')).toHaveLength(1);
  });

  it('negative · one size with one line height is consistency', () => {
    const file = snapshot([node(), node()]);
    expect(idsOf(analyse(file), 'DSA-TYP-004')).toHaveLength(0);
  });

  it('negative · styled text is excluded, however it differs', () => {
    // The clause that protects every well-built system: a caption style and a body
    // style at the same size are supposed to differ.
    const styled = (lineHeight: number, id: string) =>
      node({
        styles: { fill: null, stroke: null, text: id, effect: null, grid: null },
        text: text({ lineHeight: { value: lineHeight, unit: 'PIXELS' } }),
      });

    const file = snapshot([styled(20, 'S:caption'), styled(24, 'S:body')]);
    expect(idsOf(analyse(file), 'DSA-TYP-004')).toHaveLength(0);
  });

  it('boundary · different units are different values, not one', () => {
    const file = snapshot([
      node({ text: text({ lineHeight: { value: 24, unit: 'PIXELS' } }) }),
      node({ text: text({ lineHeight: { value: 150, unit: 'PERCENT' } }) }),
    ]);
    const issues = idsOf(analyse(file), 'DSA-TYP-004');

    expect(issues).toHaveLength(1);
    expect(issues[0]?.detail).toContain('24px');
    expect(issues[0]?.detail).toContain('150%');
  });

  it('boundary · AUTO is a value, not a gap', () => {
    const file = snapshot([
      // The collector gives a node AUTO as `{ value: 0, unit: 'AUTO' }`.
      node({ text: text({ lineHeight: { value: 0, unit: 'AUTO' } }) }),
      node({ text: text({ lineHeight: { value: 24, unit: 'PIXELS' } }) }),
    ]);
    expect(idsOf(analyse(file), 'DSA-TYP-004')[0]?.detail).toContain('auto');
  });

  it('mixed · a node with mixed line height contributes nothing', () => {
    const file = snapshot([
      node({ text: text({ lineHeight: null }) }),
      node({ text: text({ lineHeight: { value: 24, unit: 'PIXELS' } }) }),
    ]);
    expect(idsOf(analyse(file), 'DSA-TYP-004')).toHaveLength(0);
  });

  it('does not group across different sizes', () => {
    const file = snapshot([
      node({ text: text({ fontSize: 16, lineHeight: { value: 24, unit: 'PIXELS' } }) }),
      node({ text: text({ fontSize: 24, lineHeight: { value: 32, unit: 'PIXELS' } }) }),
    ]);
    expect(idsOf(analyse(file), 'DSA-TYP-004')).toHaveLength(0);
  });
});

describe('DSA-TYP-005 — inconsistent letter spacing', () => {
  it('positive · flags one size and weight carrying two spacings', () => {
    const file = snapshot([
      node({ text: text({ letterSpacing: { value: 0, unit: 'PIXELS' } }) }),
      node({ text: text({ letterSpacing: { value: 0.5, unit: 'PIXELS' } }) }),
    ]);
    expect(idsOf(analyse(file), 'DSA-TYP-005')).toHaveLength(1);
  });

  it('negative · a different weight is a different group', () => {
    // Tracking at a display weight is a different decision from tracking at body weight.
    const file = snapshot([
      node({ text: text({ fontStyle: 'Regular', letterSpacing: { value: 0, unit: 'PIXELS' } }) }),
      node({ text: text({ fontStyle: 'Bold', letterSpacing: { value: 0.5, unit: 'PIXELS' } }) }),
    ]);
    expect(idsOf(analyse(file), 'DSA-TYP-005')).toHaveLength(0);
  });

  it('boundary · 0px and 0% are not assumed equivalent', () => {
    const file = snapshot([
      node({ text: text({ letterSpacing: { value: 0, unit: 'PIXELS' } }) }),
      node({ text: text({ letterSpacing: { value: 0, unit: 'PERCENT' } }) }),
    ]);
    // The spec defines no semantic equivalence between units, so they are two values.
    expect(idsOf(analyse(file), 'DSA-TYP-005')).toHaveLength(1);
  });
});

// ── DSA-TYP-006 ────────────────────────────────────────────────────────────

describe('DSA-TYP-006 — raw text matches an existing style', () => {
  const body = textStyle('S:body', 'Body');

  it('positive · flags unstyled text identical to a style', () => {
    const issues = idsOf(analyse(snapshot([node()], [body])), 'DSA-TYP-006');

    expect(issues).toHaveLength(1);
    expect(issues[0]?.title).toContain('Body');
  });

  it('negative · a near match is not a match', () => {
    const near = node({ text: text({ fontSize: 16.5 }) });
    expect(idsOf(analyse(snapshot([near], [body])), 'DSA-TYP-006')).toHaveLength(0);
  });

  it('negative · already-styled text is not reported', () => {
    const styled = node({
      styles: { fill: null, stroke: null, text: 'S:body', effect: null, grid: null },
    });
    expect(idsOf(analyse(snapshot([styled], [body])), 'DSA-TYP-006')).toHaveLength(0);
  });

  it('boundary · a unit difference defeats the match', () => {
    const percent = node({ text: text({ lineHeight: { value: 150, unit: 'PERCENT' } }) });
    expect(idsOf(analyse(snapshot([percent], [body])), 'DSA-TYP-006')).toHaveLength(0);
  });

  it('mixed · mixed-format text cannot exactly match one definition', () => {
    const mixed = node({ text: text({ hasMixedStyling: true }) });
    expect(idsOf(analyse(snapshot([mixed], [body])), 'DSA-TYP-006')).toHaveLength(0);
  });

  it('remote · matches against a remote style too', () => {
    const remote = textStyle('S:lib', 'Library/Body', {}, true);
    expect(idsOf(analyse(snapshot([node()], [remote])), 'DSA-TYP-006')).toHaveLength(1);
  });

  it('groups every matching layer into one finding', () => {
    const file = snapshot(
      Array.from({ length: 30 }, () => node()),
      [body],
    );
    const issues = idsOf(analyse(file), 'DSA-TYP-006');

    expect(issues).toHaveLength(1);
    expect(issues[0]?.occurrenceCount).toBe(30);
  });
});

// ── DSA-TYP-007 ────────────────────────────────────────────────────────────

describe('DSA-TYP-007 — excessive font families', () => {
  const families = (names: readonly string[]) =>
    snapshot(names.map((fontFamily) => node({ text: text({ fontFamily }) })));

  it('positive · flags more families than the threshold', () => {
    const issues = idsOf(
      analyse(families(['Inter', 'Roboto', 'Georgia', 'Courier'])),
      'DSA-TYP-007',
    );
    expect(issues).toHaveLength(1);
    expect(issues[0]?.title).toContain('4');
  });

  it('negative · three families is within the default limit', () => {
    expect(idsOf(analyse(families(['Inter', 'Roboto', 'Georgia'])), 'DSA-TYP-007')).toHaveLength(0);
  });

  it('boundary · exactly at the limit is not a violation', () => {
    const project: ProjectSettings = {
      ...DEFAULT_PROJECT_SETTINGS,
      detection: {
        ...DEFAULT_PROJECT_SETTINGS.detection,
        thresholds: { ...DEFAULT_PROJECT_SETTINGS.detection.thresholds, maxFontFamilies: 2 },
      },
    };
    expect(idsOf(analyse(families(['Inter', 'Roboto']), project), 'DSA-TYP-007')).toHaveLength(0);
  });

  it('does not merge names that differ only in case', () => {
    // Blind normalisation would silently merge two genuinely distinct font families.
    const issues = idsOf(analyse(families(['Inter', 'inter', 'Roboto', 'Georgia'])), 'DSA-TYP-007');
    expect(issues).toHaveLength(1);
  });

  it('mixed · a mixed-font node contributes no family', () => {
    const file = snapshot([
      node({ text: text({ fontFamily: 'Inter' }) }),
      node({ text: text({ fontFamily: null, hasMixedStyling: true }) }),
    ]);
    expect(idsOf(analyse(file), 'DSA-TYP-007')).toHaveLength(0);
  });
});

// ── the helpers ────────────────────────────────────────────────────────────

describe('signatures and scale', () => {
  it('a signature keeps units', () => {
    const px = styleSignature(styleProps({ lineHeight: { value: 24, unit: 'PIXELS' } }));
    const pct = styleSignature(styleProps({ lineHeight: { value: 150, unit: 'PERCENT' } }));
    expect(px).not.toBe(pct);
  });

  it('keys AUTO the same way for a node and a style', () => {
    // The false negative this test exists to prevent: node AUTO arrives as value 0,
    // style AUTO as value null, and DSA-TYP-006 would never match the two.
    expect(nodeSignature(text({ lineHeight: { value: 0, unit: 'AUTO' } }))).toBe(
      styleSignature(styleProps({ lineHeight: { value: null, unit: 'AUTO' } })),
    );
  });

  it('a node signature is null for mixed formatting', () => {
    expect(nodeSignature(text({ hasMixedStyling: true }))).toBeNull();
    expect(nodeSignature(text({ fontSize: null }))).toBeNull();
    expect(nodeSignature(text({ lineHeight: null }))).toBeNull();
  });

  it('a node and a style with the same definition share a signature', () => {
    expect(nodeSignature(text())).toBe(styleSignature(styleProps()));
  });

  it('describes measures readably', () => {
    expect(describeMeasure({ value: 24, unit: 'PIXELS' })).toBe('24px');
    expect(describeMeasure({ value: 150, unit: 'PERCENT' })).toBe('150%');
    expect(describeMeasure({ value: null, unit: 'AUTO' })).toBe('auto');
    expect(describeMeasure(null)).toBe('mixed');
  });

  it('prefers declared styles over the distribution', () => {
    const nodes = Array.from({ length: 60 }, () => node({ text: text({ fontSize: 17 }) }));
    const scale = deriveTypeScale(snapshot(nodes, [textStyle('S:1', 'Body')]), 'styles');

    // 17 is used by every node and is still not on the scale, because the file declared
    // 16. Absorbing the misuse into an inferred scale would call the defect correct.
    expect(scale.source).toBe('styles');
    expect(isOnScale(17, scale)).toBe(false);
  });

  it('offers the nearest scale values as evidence', () => {
    const scale = deriveTypeScale(
      snapshot(
        [],
        [textStyle('S:1', 'A', { fontSize: 16 }), textStyle('S:2', 'B', { fontSize: 24 })],
      ),
      'styles',
    );
    expect(nearestOnScale(17, scale)).toEqual([16, 24]);
  });
});

// ── integration ────────────────────────────────────────────────────────────

describe('a representative design system', () => {
  /**
   * The fixture the milestone asked for: five styles, correctly styled text, an
   * intentionally mixed bold run, one raw off-system size, an unresolved style, a
   * remote style, a component and an instance with a content override.
   *
   * The assertion that matters is what is **not** flagged.
   */
  const styles = [
    textStyle('S:h1', 'H1', { fontSize: 32, lineHeight: { value: 40, unit: 'PIXELS' } }),
    textStyle('S:h2', 'H2', { fontSize: 24, lineHeight: { value: 32, unit: 'PIXELS' } }),
    textStyle('S:body', 'Body', { fontSize: 16, lineHeight: { value: 24, unit: 'PIXELS' } }),
    textStyle('S:caption', 'Caption', { fontSize: 12, lineHeight: { value: 16, unit: 'PIXELS' } }),
    textStyle('S:button', 'Button', { fontSize: 14, fontStyle: 'Semi Bold' }, true),
  ];

  const styled = (id: string, fontSize: number, name: string) =>
    node({
      name,
      styles: { fill: null, stroke: null, text: id, effect: null, grid: null },
      text: text({ fontSize }),
    });

  const file = snapshot(
    [
      styled('S:h1', 32, 'Page title'),
      styled('S:h2', 24, 'Section'),
      styled('S:body', 16, 'Paragraph'),
      styled('S:caption', 12, 'Footnote'),
      styled('S:button', 14, 'Button label'),
      // Intentional emphasis inside a paragraph.
      node({
        name: 'Paragraph with bold',
        styles: { fill: null, stroke: null, text: 'S:body', effect: null, grid: null },
        text: text({ hasMixedStyling: true, fontSize: null }),
      }),
      // A style reference we cannot resolve — present, but not in `localStyles`.
      styled('S:deleted', 16, 'Orphaned heading'),
      // The one genuine defect: raw typography at a size the system does not define.
      node({ name: 'Pasted marketing line', text: text({ fontSize: 19 }) }),
      // Component and instance, the instance differing only in content length.
      node({
        name: 'Button/Label',
        type: 'TEXT',
        styles: { fill: null, stroke: null, text: 'S:button', effect: null, grid: null },
        text: text({ fontSize: 14, fontStyle: 'Semi Bold' }),
      }),
      node({
        name: 'Button/Label',
        type: 'TEXT',
        insideInstance: true,
        styles: { fill: null, stroke: null, text: 'S:button', effect: null, grid: null },
        text: text({ fontSize: 14, fontStyle: 'Semi Bold', length: 40 }),
      }),
    ],
    styles,
  );

  const result = analyse(file);

  it('flags the raw off-system line', () => {
    const offScale = idsOf(result, 'DSA-TYP-003');
    expect(offScale).toHaveLength(1);
    expect(offScale[0]?.title).toContain('19');
  });

  it('reports exactly one unstyled node — the pasted line', () => {
    const unstyled = idsOf(result, 'DSA-TYP-001');
    expect(unstyled).toHaveLength(1);
    expect(unstyled[0]?.detail).toContain('Pasted marketing line');
  });

  it('does not flag the heading hierarchy', () => {
    for (const issue of result.issues) {
      expect(issue.detail).not.toContain('Page title');
      expect(issue.detail).not.toContain('Section');
    }
  });

  it('does not flag intentional mixed emphasis', () => {
    for (const issue of result.issues) {
      expect(issue.detail).not.toContain('Paragraph with bold');
    }
  });

  it('does not flag the remote-styled button', () => {
    for (const issue of result.issues) {
      expect(issue.detail).not.toContain('Button label');
    }
  });

  it('does not treat an unresolved style reference as unstyled', () => {
    // `S:deleted` is not in `localStyles`. The node *has* a style reference, and
    // "we cannot resolve it" is not the same fact as "it has none".
    for (const issue of idsOf(result, 'DSA-TYP-001')) {
      expect(issue.detail).not.toContain('Orphaned heading');
    }
  });

  it('does not confuse a content override with a typography override', () => {
    // The instance differs only in how much text it holds.
    const instanceIssues = result.issues.filter((issue) => issue.detail.includes('Button/Label'));
    expect(instanceIssues).toHaveLength(0);
  });

  it('is deterministic', () => {
    const again = analyse(file);
    expect(JSON.stringify(again.issues)).toBe(JSON.stringify(result.issues));
  });
});

describe('volume and pathological shapes', () => {
  /**
   * `RULES.md` gives typography no finding cap, and the grouping is what keeps the
   * output usable instead: value- and cluster-scoped rules collapse thousands of nodes
   * into one row each. `DSA-TYP-001` is node-scoped by specification and does produce
   * one issue per node — M4's `GROUP_RENDER_CAP` bounds what is *rendered*, so a
   * ten-thousand-node file is a long list rather than a hung panel.
   */
  const many = (count: number, over: Partial<TextSnapshot> = {}) =>
    snapshot(Array.from({ length: count }, () => node({ text: text(over) })));

  it.each([0, 1, 100, 1_000, 10_000])('handles %i text nodes', (count) => {
    const result = analyse(many(count));

    expect(result.auditedNodes).toBe(count);
    expect(idsOf(result, 'DSA-TYP-001')).toHaveLength(count);
  });

  it('collapses thousands sharing one style into a single finding', () => {
    const file = snapshot(
      Array.from({ length: 5_000 }, () => node()),
      [textStyle('S:body', 'Body')],
    );
    const issues = idsOf(analyse(file), 'DSA-TYP-006');

    expect(issues).toHaveLength(1);
    expect(issues[0]?.occurrenceCount).toBe(5_000);
  });

  it('stays linear with many distinct text styles', () => {
    // Bucketed by signature rather than compared pairwise: 800 styles is 800 hashes,
    // not 320,000 comparisons.
    const styles = Array.from({ length: 800 }, (_, i) =>
      textStyle(`S:${String(i)}`, `Style ${String(i)}`, { fontSize: 8 + i * 0.5 }),
    );

    // No timing assertion: `analysis/` compiles without a DOM or Node lib, so it has
    // no `performance` — the boundary that keeps this layer environment-agnostic. The
    // structural claim is asserted instead: 800 distinct styles produce no duplicate
    // finding, which a pairwise implementation would also achieve but only after
    // 320,000 comparisons. Timing lives in the benchmark, which has a clock.
    const result = analyse(snapshot([], styles));
    expect(idsOf(result, 'DSA-TYP-002')).toHaveLength(0);
  });

  it('survives one enormous mixed-format node', () => {
    // A 200,000-character node with mixed ranges. Nothing here iterates characters —
    // the collector stores a count, never the copy — so length is irrelevant to cost.
    const huge = node({ text: text({ length: 200_000, hasMixedStyling: true, fontSize: null }) });
    const result = analyse(snapshot([huge]));

    expect(idsOf(result, 'DSA-TYP-003')).toHaveLength(0);
    expect(idsOf(result, 'DSA-TYP-006')).toHaveLength(0);
  });

  it('is deterministic at volume', () => {
    // Stable node ids. The shared `node()` helper mints a fresh id per call, so two
    // builds would differ in their node-scoped fingerprints for reasons that have
    // nothing to do with the analyser — a determinism test has to hold the input still.
    const build = () =>
      snapshot(
        Array.from({ length: 500 }, (_, i) =>
          node({ id: `fixed-${String(i)}`, text: text({ fontSize: i % 3 === 0 ? 17 : 16 }) }),
        ),
        [textStyle('S:body', 'Body')],
      );

    const a = analyse(build());
    const b = analyse(build());
    expect(a.issues.map((i) => i.fingerprint)).toEqual(b.issues.map((i) => i.fingerprint));
  });
});
