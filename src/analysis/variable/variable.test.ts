import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PROJECT_SETTINGS,
  DEFAULT_USER_SETTINGS,
  NO_PARENT,
  getRule,
  type FileSnapshot,
  type NodeSnapshot,
  type PaintSnapshot,
  type ProjectSettings,
  type RuleId,
  type VariableCollectionSnapshot,
  type VariableSnapshot,
} from '../../types/index';
import { runExclusionPipeline } from '../exclusions/pipeline';
import { analyseVariable } from './index';
import { buildCatalogue, ModeIndex, modeSignature, resolve } from './catalogue';
import { compareCandidates } from './ranking';
import { formatDiagnostics } from './diagnostics';
import { allowedScopes, countBindableSlots, scopePermits, slotsOf } from './slots';

/**
 * The variable analyser — `RULES.md` §7, M9.
 *
 * This category knows least about what it cannot see, so most of these tests are
 * about **refusals**: a token whose scope cannot be read is not offered, an alias
 * chain that loops does not hang, a partially bound text field is neither bound nor
 * unbound, and "no match" is never phrased as "no such token exists".
 *
 * The four locked decisions are each pinned by name, so a later change that quietly
 * reverses one fails here rather than in a real file.
 */

const CORE = 'C:core';

const collection = (
  over: Partial<VariableCollectionSnapshot> = {},
): VariableCollectionSnapshot => ({
  id: CORE,
  name: 'Core',
  isRemote: false,
  modeIds: ['light', 'dark'],
  defaultModeId: 'light',
  modeNames: { light: 'Light', dark: 'Dark' },
  ...over,
});

/** A collection whose modes are unnamed — mode names are optional. */
const unnamedModes = (): VariableCollectionSnapshot => {
  const { modeNames: _dropped, ...rest } = collection();
  return rest;
};

/** A variable with no readable `scopes` — the D3 disqualification case. */
const scopeless = (over: Partial<VariableSnapshot> & { id: string }): VariableSnapshot => {
  const { scopes: _dropped, ...rest } = variable(over);
  return rest;
};

const variable = (over: Partial<VariableSnapshot> & { id: string }): VariableSnapshot => ({
  name: over.name ?? over.id,
  collectionId: CORE,
  resolvedType: 'FLOAT',
  isRemote: false,
  valuesByMode: {},
  scopes: ['ALL_SCOPES'],
  ...over,
});

const paint = (r: number, g = 0, b = 0, over: Partial<PaintSnapshot> = {}): PaintSnapshot => ({
  kind: 'solid',
  visible: true,
  opacity: 1,
  colour: { r, g, b, a: 1 },
  ...over,
});

let counter = 0;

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
    ...over,
  };
}

const autoLayout = (over: Partial<NonNullable<NodeSnapshot['autoLayout']>> = {}) => ({
  mode: 'HORIZONTAL' as const,
  wrap: false,
  itemSpacing: 8,
  counterAxisSpacing: null,
  paddingTop: 8,
  paddingRight: 8,
  paddingBottom: 8,
  paddingLeft: 8,
  primaryAxisSizing: 'AUTO' as const,
  counterAxisSizing: 'FIXED' as const,
  ...over,
});

const text = (over: Partial<NonNullable<NodeSnapshot['text']>> = {}) => ({
  length: 5,
  fontFamily: 'Inter',
  fontStyle: 'Regular',
  fontSize: 16,
  lineHeight: { value: 24, unit: 'PIXELS' },
  letterSpacing: { value: 0, unit: 'PIXELS' },
  textAlignHorizontal: 'LEFT',
  textCase: null,
  textDecoration: null,
  paragraphSpacing: 0,
  paragraphIndent: 0,
  hasMixedStyling: false,
  ...over,
});

function snapshot(nodes: readonly NodeSnapshot[], over: Partial<FileSnapshot> = {}): FileSnapshot {
  return {
    schemaVersion: 1,
    capturedAt: '2026-08-17T00:00:00.000Z',
    scope: { kind: 'file' },
    fileName: 'Tokens',
    stats: {
      nodesVisited: nodes.length,
      pagesScanned: 1,
      durationMs: 0,
      truncated: false,
      truncatedReason: null,
      excludedCount: 0,
    },
    eligibleNodes: { colour: 0, typography: 0, layout: 0, spacing: 0, component: 0, variable: 0 },
    pages: [{ id: 'p', name: 'Page 1', nodeCount: nodes.length }],
    nodes,
    parentIndex: nodes.map(() => NO_PARENT),
    localStyles: [],
    localVariables: [],
    variableCollections: [collection()],
    ...over,
  };
}

const run = (file: FileSnapshot, project: ProjectSettings = DEFAULT_PROJECT_SETTINGS) =>
  analyseVariable(file, {
    project,
    performance: DEFAULT_USER_SETTINGS.performance,
    eligibility: runExclusionPipeline(file, project),
  });

const of = (file: FileSnapshot, ruleId: RuleId) =>
  run(file).issues.filter((issue) => issue.ruleId === ruleId);

// ── D3 · scope gating ──────────────────────────────────────────────────────

describe('decision D3 — scope decides eligibility, never the name', () => {
  it('maps every audited field to an exact scope list', () => {
    expect(allowedScopes('itemSpacing', 'FRAME')).toEqual(['ALL_SCOPES', 'GAP']);
    expect(allowedScopes('paddingTop', 'FRAME')).toEqual(['ALL_SCOPES', 'GAP']);
    expect(allowedScopes('topLeftRadius', 'FRAME')).toEqual(['ALL_SCOPES', 'CORNER_RADIUS']);
    expect(allowedScopes('fontSize', 'TEXT')).toEqual(['ALL_SCOPES', 'FONT_SIZE']);
    expect(allowedScopes('stroke', 'FRAME')).toEqual(['ALL_SCOPES', 'STROKE_COLOR']);
  });

  it('branches fill scope on node type, as Figma does', () => {
    expect(allowedScopes('fill', 'TEXT')).toContain('TEXT_FILL');
    expect(allowedScopes('fill', 'FRAME')).toContain('FRAME_FILL');
    expect(allowedScopes('fill', 'RECTANGLE')).toContain('SHAPE_FILL');
    expect(allowedScopes('fill', 'RECTANGLE')).not.toContain('FRAME_FILL');
  });

  it('accepts ALL_SCOPES everywhere and a matching scope in place', () => {
    expect(
      scopePermits(variable({ id: 'a', scopes: ['ALL_SCOPES'] }), 'itemSpacing', 'FRAME'),
    ).toBe(true);
    expect(scopePermits(variable({ id: 'a', scopes: ['GAP'] }), 'itemSpacing', 'FRAME')).toBe(true);
  });

  /**
   * **The rule this decision exists for.** A `FLOAT` holding 8 is equally a gap token
   * and a radius token; without scopes the analyser would offer `radius/sm` for an
   * Auto Layout gap on numeric equality alone.
   */
  it('refuses a token scoped to a different purpose', () => {
    const radius = variable({ id: 'r', scopes: ['CORNER_RADIUS'] });
    expect(scopePermits(radius, 'itemSpacing', 'FRAME')).toBe(false);
    expect(scopePermits(radius, 'topLeftRadius', 'FRAME')).toBe(true);
  });

  /** Unknown disqualifies. Defaulting to `ALL_SCOPES` would invent permission. */
  it('refuses a token whose scopes could not be read', () => {
    expect(scopePermits(scopeless({ id: 'a' }), 'itemSpacing', 'FRAME')).toBe(false);
  });

  it('does not report a slot only a scopeless token matched', () => {
    const file = snapshot([node({ autoLayout: autoLayout() })], {
      localVariables: [scopeless({ id: 'V:1', name: 'space/sm', valuesByMode: { light: 8 } })],
    });

    expect(of(file, 'DSA-VAR-003')).toHaveLength(0);
    // Counted, not silently dropped — a zero from this rule must stay readable.
    expect(run(file).unknown.noScopeMetadata).toBeGreaterThan(0);
  });
});

// ── D4 · modes ─────────────────────────────────────────────────────────────

describe('decision D4 — the node’s effective mode decides', () => {
  const themed = (mode: string | undefined) =>
    snapshot(
      [
        node({
          fills: [paint(1, 1, 1)],
          ...(mode === undefined ? {} : { resolvedVariableModes: { [CORE]: mode } }),
        }),
      ],
      {
        localVariables: [
          variable({
            id: 'V:bg',
            name: 'colour/bg',
            resolvedType: 'COLOR',
            scopes: ['ALL_FILLS'],
            valuesByMode: {
              light: { r: 1, g: 1, b: 1, a: 1 },
              dark: { r: 0.067, g: 0.067, b: 0.067, a: 1 },
            },
          }),
        ],
      },
    );

  it('matches a white layer against the Light value by default', () => {
    const issues = of(themed(undefined), 'DSA-VAR-001');
    expect(issues).toHaveLength(1);
    expect(issues[0]?.detail).toContain('colour/bg');
    // The mode is named, per COLOUR_SIMILARITY.md §8.3.
    expect(issues[0]?.detail).toContain('Light');
  });

  /**
   * **The whole point of D4.** Under "equal in any mode" this white layer would be
   * told to bind `colour/bg` even inside a Dark section — a fix that changes what the
   * layer looks like. The node's own mode is the only reading that cannot do that.
   */
  it('does not offer a token whose effective value differs for this node', () => {
    expect(of(themed('dark'), 'DSA-VAR-001')).toHaveLength(0);
  });

  it('matches in the second mode when the node actually resolves there', () => {
    const file = snapshot(
      [node({ fills: [paint(0.067, 0.067, 0.067)], resolvedVariableModes: { [CORE]: 'dark' } })],
      {
        localVariables: [
          variable({
            id: 'V:bg',
            name: 'colour/bg',
            resolvedType: 'COLOR',
            scopes: ['ALL_FILLS'],
            valuesByMode: {
              light: { r: 1, g: 1, b: 1, a: 1 },
              dark: { r: 0.067, g: 0.067, b: 0.067, a: 1 },
            },
          }),
        ],
      },
    );

    const issues = of(file, 'DSA-VAR-001');
    expect(issues).toHaveLength(1);
    expect(issues[0]?.detail).toContain('Dark');
  });

  it('signs mode assignments canonically, so property order cannot leak', () => {
    const a = node({ resolvedVariableModes: { x: '1', y: '2' } });
    const b = node({ resolvedVariableModes: { y: '2', x: '1' } });
    expect(modeSignature(a)).toBe(modeSignature(b));
    expect(modeSignature(node())).toBe('');
  });
});

// ── alias resolution ───────────────────────────────────────────────────────

describe('alias resolution is cycle-safe and never guesses', () => {
  const chain = (variables: readonly VariableSnapshot[]) =>
    buildCatalogue(snapshot([node()], { localVariables: variables }));

  /** Fails the test rather than asserting non-null — a missing fixture is a bug here. */
  const must = (catalogue: ReturnType<typeof chain>, id: string): VariableSnapshot => {
    const found = catalogue.byId.get(id);
    if (found === undefined) throw new Error(`fixture is missing ${id}`);
    return found;
  };

  it('resolves through an alias to the concrete value', () => {
    const catalogue = chain([
      variable({ id: 'V:a', valuesByMode: { light: { alias: 'V:b' } } }),
      variable({ id: 'V:b', valuesByMode: { light: 8 } }),
    ]);
    expect(resolve(must(catalogue, 'V:a'), node(), catalogue)).toEqual({
      kind: 'value',
      value: 8,
    });
  });

  it('terminates a cycle as unknown rather than hanging', () => {
    const catalogue = chain([
      variable({ id: 'V:a', valuesByMode: { light: { alias: 'V:b' } } }),
      variable({ id: 'V:b', valuesByMode: { light: { alias: 'V:a' } } }),
    ]);
    expect(resolve(must(catalogue, 'V:a'), node(), catalogue)).toEqual({
      kind: 'unknown',
      reason: 'cycle',
    });
  });

  /**
   * A chain leaving the observable catalogue is a **remote token this file has not
   * used** — decision D2. Unknown, never a mismatch.
   */
  it('treats a dangling alias as unknown, not as a non-match', () => {
    const catalogue = chain([
      variable({ id: 'V:a', valuesByMode: { light: { alias: 'V:elsewhere' } } }),
    ]);
    expect(resolve(must(catalogue, 'V:a'), node(), catalogue)).toEqual({
      kind: 'unknown',
      reason: 'missing',
    });
  });

  it('treats a mode the variable has no entry for as unknown, not as zero', () => {
    const catalogue = chain([variable({ id: 'V:a', valuesByMode: { dark: 8 } })]);
    expect(resolve(must(catalogue, 'V:a'), node(), catalogue)).toEqual({
      kind: 'unknown',
      reason: 'no-mode',
    });
  });

  it('never offers an unresolvable token as a match', () => {
    const file = snapshot([node({ autoLayout: autoLayout() })], {
      localVariables: [
        variable({
          id: 'V:a',
          name: 'loop/a',
          scopes: ['GAP'],
          valuesByMode: { light: { alias: 'V:b' } },
        }),
        variable({
          id: 'V:b',
          name: 'loop/b',
          scopes: ['GAP'],
          valuesByMode: { light: { alias: 'V:a' } },
        }),
      ],
    });

    expect(of(file, 'DSA-VAR-003')).toHaveLength(0);
    expect(run(file).unknown.unresolvableAlias).toBe(2);
  });
});

// ── DSA-VAR-001 ────────────────────────────────────────────────────────────

describe('DSA-VAR-001 — hardcoded colour with a matching variable', () => {
  const withPalette = (nodes: readonly NodeSnapshot[]) =>
    snapshot(nodes, {
      localVariables: [
        variable({
          id: 'V:red',
          name: 'colour/danger',
          resolvedType: 'COLOR',
          scopes: ['ALL_FILLS'],
          valuesByMode: { light: { r: 1, g: 0, b: 0, a: 1 } },
        }),
      ],
    });

  it('flags an unbound fill that exactly equals a token', () => {
    expect(of(withPalette([node({ fills: [paint(1)] })]), 'DSA-VAR-001')).toHaveLength(1);
  });

  it('says nothing when the paint is already bound', () => {
    const file = withPalette([node({ fills: [paint(1, 0, 0, { boundVariableId: 'V:red' })] })]);
    expect(of(file, 'DSA-VAR-001')).toHaveLength(0);
  });

  /**
   * **Exactness is the reason this rule is `certain` and auto-fixable** —
   * `COLOUR_SIMILARITY.md` §8.1. Claiming `#E5484D` "is" `colour/danger` when the
   * token holds `#E5484E` would produce a fix that silently changes the design.
   */
  it('does not match a near miss', () => {
    expect(of(withPalette([node({ fills: [paint(0.99)] })]), 'DSA-VAR-001')).toHaveLength(0);
  });

  it('ignores an invisible paint', () => {
    const file = withPalette([node({ fills: [paint(1, 0, 0, { visible: false })] })]);
    expect(of(file, 'DSA-VAR-001')).toHaveLength(0);
  });

  /**
   * A node wearing a paint style did not choose its colour, so telling its owner to
   * bind it would point at the wrong place; the binding belongs on the style, which
   * `DSA-COL-004` already owns.
   */
  it('defers a style-governed fill rather than reporting it', () => {
    const styled = node({
      fills: [paint(1)],
      styles: { fill: 'S:1', stroke: null, text: null, effect: null, grid: null },
    });
    const file = withPalette([styled]);

    expect(of(file, 'DSA-VAR-001')).toHaveLength(0);
    expect(run(file).unknown.styleGoverned).toBe(1);
  });

  it('groups one colour on many layers into a single row', () => {
    const file = withPalette([
      node({ fills: [paint(1)] }),
      node({ fills: [paint(1)] }),
      node({ fills: [paint(1)] }),
    ]);

    const issues = of(file, 'DSA-VAR-001');
    expect(issues).toHaveLength(1);
    expect(issues[0]?.occurrenceCount).toBe(3);
  });
});

// ── DSA-VAR-002 ────────────────────────────────────────────────────────────

describe('DSA-VAR-002 — no observable variable match', () => {
  const unmatched = (count: number) =>
    snapshot(
      Array.from({ length: count }, () => node({ fills: [paint(0.5, 0.25, 0.75)] })),
      { localVariables: [] },
    );

  it('flags a colour appearing on at least the threshold of layers', () => {
    expect(of(unmatched(2), 'DSA-VAR-002')).toHaveLength(1);
  });

  it('stays silent below the threshold', () => {
    expect(of(unmatched(1), 'DSA-VAR-002')).toHaveLength(0);
  });

  /**
   * **Decision D2, in the sentence the user reads.**
   *
   * An unused library token never enters the file and cannot be enumerated without
   * `importVariableByKeyAsync`, which writes to the document. So the rule reports what
   * it *observed* and says so; "no such token exists" is a claim it cannot support.
   */
  it('never claims that no token exists', () => {
    const detail = of(unmatched(2), 'DSA-VAR-002')[0]?.detail ?? '';

    expect(detail).toContain('no variable observable in this file');
    expect(detail).toContain('check your library');
    expect(detail).not.toMatch(/no (matching )?variable exists/iu);
  });

  it('sharpens the caveat when the file is known to use library variables', () => {
    const file = snapshot(
      [node({ fills: [paint(0.5, 0.25, 0.75)] }), node({ fills: [paint(0.5, 0.25, 0.75)] })],
      {
        variableCoverage: {
          referencedIds: 1,
          referencedRemoteIds: 1,
          resolvedRemote: 1,
          unresolvedRemote: 0,
          usesRemoteVariables: true,
        },
      },
    );

    expect(of(file, 'DSA-VAR-002')[0]?.detail).toContain('This file uses library variables');
  });

  it('offers the nearest token when one is close enough', () => {
    // Far enough apart to quantise differently — otherwise this is an exact match and
    // `DSA-VAR-001` owns it — but well inside `T_nearest`.
    const file = snapshot(
      [node({ fills: [paint(0.9, 0.1, 0.1)] }), node({ fills: [paint(0.9, 0.1, 0.1)] })],
      {
        localVariables: [
          variable({
            id: 'V:red',
            name: 'colour/danger',
            resolvedType: 'COLOR',
            scopes: ['ALL_FILLS'],
            valuesByMode: { light: { r: 0.885, g: 0.105, b: 0.105, a: 1 } },
          }),
        ],
      },
    );

    const issues = of(file, 'DSA-VAR-002');
    expect(issues).toHaveLength(1);
    expect(issues[0]?.detail).toContain('colour/danger');
    expect(issues[0]?.detail).toContain('ΔE');
  });

  it('does not report a colour VAR-001 already owns', () => {
    const file = snapshot([node({ fills: [paint(1)] }), node({ fills: [paint(1)] })], {
      localVariables: [
        variable({
          id: 'V:red',
          name: 'colour/danger',
          resolvedType: 'COLOR',
          scopes: ['ALL_FILLS'],
          valuesByMode: { light: { r: 1, g: 0, b: 0, a: 1 } },
        }),
      ],
    });

    expect(of(file, 'DSA-VAR-002')).toHaveLength(0);
    expect(of(file, 'DSA-VAR-001')).toHaveLength(1);
  });
});

// ── DSA-VAR-003 ────────────────────────────────────────────────────────────

describe('DSA-VAR-003 — hardcoded spacing', () => {
  const gap = (over: Partial<NodeSnapshot> = {}) =>
    snapshot([node({ autoLayout: autoLayout(), ...over })], {
      localVariables: [
        variable({ id: 'V:8', name: 'space/sm', scopes: ['GAP'], valuesByMode: { light: 8 } }),
      ],
    });

  it('flags an unbound gap and padding matching a GAP token', () => {
    const issues = of(gap(), 'DSA-VAR-003');
    expect(issues).toHaveLength(1);
    // Gap plus four padding sides, all 8.
    expect(issues[0]?.occurrenceCount).toBe(5);
  });

  it('says nothing about a slot already bound', () => {
    const file = gap({
      boundVariables: {
        byField: {
          itemSpacing: 'V:8',
          paddingTop: 'V:8',
          paddingRight: 'V:8',
          paddingBottom: 'V:8',
          paddingLeft: 'V:8',
        },
        cornerRadiusFullyBound: false,
        strokeWeightFullyBound: false,
      },
    });
    expect(of(file, 'DSA-VAR-003')).toHaveLength(0);
  });

  it('does not treat zero as a value worth tokenising a token for', () => {
    const file = snapshot(
      [
        node({
          autoLayout: autoLayout({
            itemSpacing: 0,
            paddingTop: 0,
            paddingRight: 0,
            paddingBottom: 0,
            paddingLeft: 0,
          }),
        }),
      ],
      {
        localVariables: [
          variable({ id: 'V:8', name: 'space/sm', scopes: ['GAP'], valuesByMode: { light: 8 } }),
        ],
      },
    );
    expect(of(file, 'DSA-VAR-003')).toHaveLength(0);
  });
});

// ── DSA-VAR-004 ────────────────────────────────────────────────────────────

describe('DSA-VAR-004 — hardcoded radius', () => {
  const corners = { uniform: 8, topLeft: 8, topRight: 8, bottomRight: 8, bottomLeft: 8 };
  const radiusFile = (over: Partial<NodeSnapshot> = {}) =>
    snapshot([node({ corners, ...over })], {
      localVariables: [
        variable({
          id: 'V:r',
          name: 'radius/sm',
          scopes: ['CORNER_RADIUS'],
          valuesByMode: { light: 8 },
        }),
      ],
    });

  it('flags four unbound corners as one finding', () => {
    const issues = of(radiusFile(), 'DSA-VAR-004');
    expect(issues).toHaveLength(1);
    expect(issues[0]?.occurrenceCount).toBe(4);
  });

  /**
   * **Partial binding is the state worth reporting** — `RULES.md` `DSA-VAR-004`:
   * three corners bound and one hardcoded has no aggregate reading at all.
   */
  it('reports the one unbound corner of four, and only that one', () => {
    const issues = of(
      radiusFile({
        boundVariables: {
          byField: { topLeftRadius: 'V:r', topRightRadius: 'V:r', bottomLeftRadius: 'V:r' },
          cornerRadiusFullyBound: false,
          strokeWeightFullyBound: false,
        },
      }),
      'DSA-VAR-004',
    );

    expect(issues).toHaveLength(1);
    expect(issues[0]?.occurrenceCount).toBe(1);
    expect(issues[0]?.title).toContain('bottom-right radius');
  });

  it('says nothing when all four are bound', () => {
    const file = radiusFile({
      boundVariables: {
        byField: {
          topLeftRadius: 'V:r',
          topRightRadius: 'V:r',
          bottomLeftRadius: 'V:r',
          bottomRightRadius: 'V:r',
        },
        cornerRadiusFullyBound: true,
        strokeWeightFullyBound: false,
      },
    });
    expect(of(file, 'DSA-VAR-004')).toHaveLength(0);
  });

  /** A pill's radius is a consequence of its height, matching `DSA-SPC-003`. */
  it('excludes a fully rounded shape', () => {
    const pill = {
      uniform: 20,
      topLeft: 20,
      topRight: 20,
      bottomRight: 20,
      bottomLeft: 20,
    };
    const file = snapshot([node({ width: 120, height: 40, corners: pill })], {
      localVariables: [
        variable({
          id: 'V:r',
          name: 'radius/pill',
          scopes: ['CORNER_RADIUS'],
          valuesByMode: { light: 20 },
        }),
      ],
    });
    expect(of(file, 'DSA-VAR-004')).toHaveLength(0);
  });
});

// ── DSA-VAR-005 ────────────────────────────────────────────────────────────

describe('DSA-VAR-005 — hardcoded typography', () => {
  const typeFile = (over: Partial<NodeSnapshot> = {}) =>
    snapshot([node({ type: 'TEXT', text: text(), ...over })], {
      localVariables: [
        variable({
          id: 'V:s',
          name: 'type/body',
          scopes: ['FONT_SIZE'],
          valuesByMode: { light: 16 },
        }),
        variable({
          id: 'V:f',
          name: 'font/sans',
          resolvedType: 'STRING',
          scopes: ['FONT_FAMILY'],
          valuesByMode: { light: 'Inter' },
        }),
      ],
    });

  it('flags an unbound font size and family', () => {
    const issues = of(typeFile(), 'DSA-VAR-005');
    expect(issues).toHaveLength(2);
    expect(issues.map((issue) => issue.title).join(' ')).toContain('font size');
  });

  it('will not offer a FLOAT token for a STRING field', () => {
    const file = snapshot([node({ type: 'TEXT', text: text() })], {
      localVariables: [
        // A FLOAT whose *value* would never match a family anyway, plus a STRING
        // scoped to font size — neither is admissible, for different reasons.
        variable({ id: 'V:a', name: 'x', scopes: ['FONT_FAMILY'], valuesByMode: { light: 16 } }),
      ],
    });
    expect(of(file, 'DSA-VAR-005')).toHaveLength(0);
  });

  /**
   * **The lossy representation this milestone fixed.** A node bound on half its
   * character ranges used to read as bound throughout; now the field belongs to
   * neither answer, so the rule abstains rather than guessing either way.
   */
  it('abstains on a partially bound field', () => {
    const file = typeFile({
      boundVariables: {
        byField: {},
        cornerRadiusFullyBound: false,
        strokeWeightFullyBound: false,
        mixedFields: ['fontSize'],
      },
    });

    const issues = of(file, 'DSA-VAR-005');
    expect(issues.some((issue) => issue.title.includes('font size'))).toBe(false);
    expect(run(file).unknown.mixedOrUnreadable).toBeGreaterThan(0);
  });

  /**
   * `24px` and `150%` are different line heights that share no numeric relationship.
   * A `FLOAT` holding 24 is not the percentage, and matching across units would agree
   * roughly at random — the call M5.1 already made for the type scale.
   */
  it('does not match a non-pixel measure against a FLOAT token', () => {
    const file = snapshot(
      [node({ type: 'TEXT', text: text({ lineHeight: { value: 150, unit: 'PERCENT' } }) })],
      {
        localVariables: [
          variable({
            id: 'V:lh',
            name: 'type/leading',
            scopes: ['LINE_HEIGHT'],
            valuesByMode: { light: 150 },
          }),
        ],
      },
    );
    expect(of(file, 'DSA-VAR-005')).toHaveLength(0);
  });

  it('audits numeric weight rather than the style string', () => {
    const file = snapshot([node({ type: 'TEXT', text: text({ fontWeight: 500 }) })], {
      localVariables: [
        variable({
          id: 'V:w',
          name: 'type/medium',
          scopes: ['FONT_WEIGHT'],
          valuesByMode: { light: 500 },
        }),
      ],
    });
    expect(of(file, 'DSA-VAR-005')).toHaveLength(1);
  });
});

// ── D1 · ambiguity and inference ───────────────────────────────────────────

describe('decision D1 — Figma’s inference is evidence, not authority', () => {
  const ambiguous = (over: Partial<NodeSnapshot> = {}) =>
    snapshot([node({ autoLayout: autoLayout(), ...over })], {
      localVariables: [
        variable({ id: 'V:b', name: 'space/gutter', scopes: ['GAP'], valuesByMode: { light: 8 } }),
        variable({ id: 'V:a', name: 'space/sm', scopes: ['GAP'], valuesByMode: { light: 8 } }),
      ],
    });

  /**
   * Figma returns **no** inference when candidates tie, so a rule depending on it
   * exclusively would find fewer problems in a more duplicated token set. Our
   * catalogue carries enough to decide, so it decides — and says it did.
   */
  it('resolves a tie rather than refusing it', () => {
    const issues = of(ambiguous(), 'DSA-VAR-003');
    expect(issues).toHaveLength(1);
    // Lexicographic, the last tie-break in §8.3: `space/gutter` before `space/sm`.
    expect(issues[0]?.detail).toContain('space/gutter');
    expect(issues[0]?.detail).toContain('other variable');
  });

  it('records agreement with Figma without letting it decide', () => {
    const issues = of(
      ambiguous({ inferredVariables: { byField: { itemSpacing: 'V:a' } } }),
      'DSA-VAR-003',
    );
    // The winner is still the one ranking chose; inference did not override it.
    expect(issues[0]?.detail).toContain('space/gutter');
  });

  it('orders candidates by the documented §8.3 sequence', () => {
    const base = {
      variable: variable({ id: 'x', name: 'a/b' }),
      inDefaultMode: true,
      isAlias: false,
      usage: 0,
      depth: 2,
      inferred: false,
    };

    // 1 · default mode beats another mode
    expect(compareCandidates(base, { ...base, inDefaultMode: false })).toBeLessThan(0);
    // 2 · a semantic alias beats the primitive it resolves to
    expect(compareCandidates({ ...base, isAlias: true }, base)).toBeLessThan(0);
    // 3 · higher usage in this file
    expect(compareCandidates({ ...base, usage: 5 }, base)).toBeLessThan(0);
    // 4 · shorter path
    expect(compareCandidates(base, { ...base, depth: 3 })).toBeLessThan(0);
    // 5 · lexicographic, so no pair is ever a tie
    expect(
      compareCandidates(base, { ...base, variable: variable({ id: 'y', name: 'z/z' }) }),
    ).toBeLessThan(0);
  });

  it('prefers the semantic alias over the primitive it resolves to', () => {
    const file = snapshot([node({ fills: [paint(1)] })], {
      localVariables: [
        variable({
          id: 'V:prim',
          name: 'red/500',
          resolvedType: 'COLOR',
          scopes: ['ALL_FILLS'],
          valuesByMode: { light: { r: 1, g: 0, b: 0, a: 1 } },
        }),
        variable({
          id: 'V:sem',
          name: 'colour/danger',
          resolvedType: 'COLOR',
          scopes: ['ALL_FILLS'],
          valuesByMode: { light: { alias: 'V:prim' } },
        }),
      ],
    });

    expect(of(file, 'DSA-VAR-001')[0]?.detail).toContain('colour/danger');
  });
});

// ── slots and the denominator ──────────────────────────────────────────────

describe('the bindable-slot denominator — decision D5', () => {
  it('counts every bindable position on a frame', () => {
    const frame = node({
      fills: [paint(1)],
      autoLayout: autoLayout(),
      corners: { uniform: 4, topLeft: 4, topRight: 4, bottomRight: 4, bottomLeft: 4 },
    });
    // 1 fill + gap + 4 padding + 4 corners.
    expect(countBindableSlots(frame)).toBe(10);
  });

  it('counts a wrap gap only when the frame wraps', () => {
    expect(countBindableSlots(node({ autoLayout: autoLayout() }))).toBe(5);
    expect(
      countBindableSlots(node({ autoLayout: autoLayout({ wrap: true, counterAxisSpacing: 12 }) })),
    ).toBe(6);
  });

  it('excludes slots nobody can inspect', () => {
    const mixed = node({ type: 'TEXT', text: text({ fontSize: null, fontFamily: null }) });
    const slots = slotsOf(mixed, 0);

    expect(slots.filter((slot) => slot.state === 'unknown').length).toBeGreaterThan(0);
    expect(countBindableSlots(mixed)).toBeLessThan(slots.length);
  });

  it('counts an already-bound slot as inspectable', () => {
    const bound = node({
      autoLayout: autoLayout(),
      boundVariables: {
        byField: { itemSpacing: 'V:1' },
        cornerRadiusFullyBound: false,
        strokeWeightFullyBound: false,
      },
    });
    // Bound is a judgement, not an absence — it belongs in the denominator.
    expect(countBindableSlots(bound)).toBe(5);
  });

  it('reports the denominator it actually used', () => {
    const file = snapshot([node({ fills: [paint(1)], autoLayout: autoLayout() })]);
    expect(run(file).bindableSlots).toBe(6);
  });
});

// ── determinism ────────────────────────────────────────────────────────────

describe('determinism', () => {
  const busy = () =>
    snapshot(
      [
        node({ fills: [paint(1)], autoLayout: autoLayout() }),
        node({
          fills: [paint(1)],
          corners: { uniform: 8, topLeft: 8, topRight: 8, bottomRight: 8, bottomLeft: 8 },
        }),
        node({ type: 'TEXT', text: text() }),
      ],
      {
        localVariables: [
          variable({ id: 'V:8', name: 'space/sm', scopes: ['GAP'], valuesByMode: { light: 8 } }),
          variable({
            id: 'V:r',
            name: 'radius/sm',
            scopes: ['CORNER_RADIUS'],
            valuesByMode: { light: 8 },
          }),
          variable({
            id: 'V:t',
            name: 'type/body',
            scopes: ['FONT_SIZE'],
            valuesByMode: { light: 16 },
          }),
          variable({
            id: 'V:c',
            name: 'colour/danger',
            resolvedType: 'COLOR',
            scopes: ['ALL_FILLS'],
            valuesByMode: { light: { r: 1, g: 0, b: 0, a: 1 } },
          }),
        ],
      },
    );

  it('two runs over one snapshot agree exactly', () => {
    const file = busy();
    const shape = (result: ReturnType<typeof run>) => ({
      fingerprints: result.issues.map((issue) => issue.fingerprint),
      titles: result.issues.map((issue) => issue.title),
      counts: result.issues.map((issue) => issue.occurrenceCount),
      slots: result.bindableSlots,
    });

    expect(shape(run(file))).toEqual(shape(run(file)));
  });

  it('builds one index per distinct mode assignment, not per slot', () => {
    const catalogue = buildCatalogue(busy());
    const index = new ModeIndex(catalogue);

    index.forNode(node());
    index.forNode(node());
    index.forNode(node({ resolvedVariableModes: { [CORE]: 'dark' } }));

    expect(index.size).toBe(2);
  });
});

// ── the edges where the analyser must refuse to answer ─────────────────────

describe('edges — every one of these must produce silence, not a guess', () => {
  it('says nothing about a variable whose collection is unknown', () => {
    // No collection means no default mode, and guessing the first key of
    // `valuesByMode` would pick a mode by object property order.
    const file = snapshot([node({ autoLayout: autoLayout() })], {
      localVariables: [
        variable({
          id: 'V:1',
          collectionId: 'C:missing',
          scopes: ['GAP'],
          valuesByMode: { light: 8 },
        }),
      ],
      variableCollections: [],
    });

    expect(of(file, 'DSA-VAR-003')).toHaveLength(0);
  });

  it('gives up on an alias chain longer than the depth cap', () => {
    const chain = Array.from({ length: 20 }, (_unused, i) =>
      variable({
        id: `V:${String(i)}`,
        scopes: ['GAP'],
        valuesByMode: { light: { alias: `V:${String(i + 1)}` } },
      }),
    );
    const catalogue = buildCatalogue(snapshot([node()], { localVariables: chain }));
    const first = catalogue.byId.get('V:0');

    expect(first).toBeDefined();
    if (first !== undefined) {
      expect(resolve(first, node(), catalogue).kind).toBe('unknown');
    }
  });

  it('keeps the first of two variables sharing an ID', () => {
    // Local before remote, so a team's own copy of a token wins over the library's.
    const file = snapshot([node()], {
      localVariables: [variable({ id: 'V:1', name: 'local/one' })],
      remoteVariables: [variable({ id: 'V:1', name: 'remote/one', isRemote: true })],
    });

    expect(buildCatalogue(file).byId.get('V:1')?.name).toBe('local/one');
  });

  it('reads a remote collection when the local ones do not cover a token', () => {
    const file = snapshot([node({ fills: [paint(1)] })], {
      localVariables: [],
      variableCollections: [],
      remoteVariables: [
        variable({
          id: 'V:r',
          name: 'lib/danger',
          collectionId: 'C:lib',
          resolvedType: 'COLOR',
          isRemote: true,
          scopes: ['ALL_FILLS'],
          valuesByMode: { m: { r: 1, g: 0, b: 0, a: 1 } },
        }),
      ],
      remoteVariableCollections: [
        {
          id: 'C:lib',
          name: 'Library',
          isRemote: true,
          modeIds: ['m'],
          defaultModeId: 'm',
        },
      ],
    });

    expect(of(file, 'DSA-VAR-001')).toHaveLength(1);
  });

  it('names the token without a mode when the mode has no name', () => {
    const file = snapshot([node({ fills: [paint(1)] })], {
      localVariables: [
        variable({
          id: 'V:c',
          name: 'colour/danger',
          resolvedType: 'COLOR',
          scopes: ['ALL_FILLS'],
          valuesByMode: { light: { r: 1, g: 0, b: 0, a: 1 } },
        }),
      ],
      variableCollections: [unnamedModes()],
    });

    const detail = of(file, 'DSA-VAR-001')[0]?.detail ?? '';
    expect(detail).toContain('colour/danger');
    expect(detail).not.toContain('matches its');
  });

  it('offers nothing when there is no palette to search', () => {
    // `DSA-VAR-002` still reports; it simply has no nearest token to suggest.
    const file = snapshot([node({ fills: [paint(0.3)] }), node({ fills: [paint(0.3)] })], {
      localVariables: [],
    });
    expect(of(file, 'DSA-VAR-002')[0]?.detail).not.toContain('Closest');
  });

  it('reports a stroke as well as a fill', () => {
    const file = snapshot([node({ strokes: [paint(1)] })], {
      localVariables: [
        variable({
          id: 'V:c',
          name: 'colour/border',
          resolvedType: 'COLOR',
          scopes: ['STROKE_COLOR'],
          valuesByMode: { light: { r: 1, g: 0, b: 0, a: 1 } },
        }),
      ],
    });

    const issues = of(file, 'DSA-VAR-001');
    expect(issues).toHaveLength(1);
    expect(issues[0]?.title).toContain('stroke');
  });

  it('reads Figma’s inference for a stroke positionally', () => {
    const file = snapshot(
      [
        node({
          strokes: [paint(1)],
          inferredVariables: { byField: {}, strokes: ['V:c'] },
        }),
      ],
      {
        localVariables: [
          variable({
            id: 'V:c',
            name: 'colour/border',
            resolvedType: 'COLOR',
            scopes: ['STROKE_COLOR'],
            valuesByMode: { light: { r: 1, g: 0, b: 0, a: 1 } },
          }),
        ],
      },
    );

    expect(of(file, 'DSA-VAR-001')[0]?.detail).toContain('Figma infers the same variable');
  });

  it('keeps two tokens holding one value in separate rows', () => {
    // Same number, different recommendation. Merging them would produce one row whose
    // advice is wrong for half its occurrences.
    const file = snapshot(
      [
        node({ autoLayout: autoLayout() }),
        node({ corners: { uniform: 8, topLeft: 8, topRight: 8, bottomRight: 8, bottomLeft: 8 } }),
      ],
      {
        localVariables: [
          variable({ id: 'V:g', name: 'space/sm', scopes: ['GAP'], valuesByMode: { light: 8 } }),
          variable({
            id: 'V:r',
            name: 'radius/sm',
            scopes: ['CORNER_RADIUS'],
            valuesByMode: { light: 8 },
          }),
        ],
      },
    );

    expect(of(file, 'DSA-VAR-003')[0]?.detail).toContain('space/sm');
    expect(of(file, 'DSA-VAR-004')[0]?.detail).toContain('radius/sm');
  });

  /**
   * **The M6 presentation lesson, applied before it could bite.**
   *
   * A file with two spacing tokens produces two `DSA-VAR-003` rows whose field lists
   * overlap — "gap, left padding" and "gap, top padding" — and `IssueList` leads with
   * the title. Without the token in the title the two read as duplicates, which is
   * exactly the defect `DSA-SPC-002` hit at M6. Found by reading benchmark output,
   * not by review.
   */
  it('names the target token in the title, so two rows are never look-alikes', () => {
    const file = snapshot(
      [node({ autoLayout: autoLayout({ itemSpacing: 8, paddingTop: 12, paddingBottom: 12 }) })],
      {
        localVariables: [
          variable({ id: 'V:8', name: 'space/sm', scopes: ['GAP'], valuesByMode: { light: 8 } }),
          variable({ id: 'V:12', name: 'space/md', scopes: ['GAP'], valuesByMode: { light: 12 } }),
        ],
      },
    );

    const titles = of(file, 'DSA-VAR-003').map((issue) => issue.title);
    expect(titles).toHaveLength(2);
    expect(new Set(titles).size).toBe(2);
    expect(titles.join(' ')).toContain('space/sm');
    expect(titles.join(' ')).toContain('space/md');
  });

  it('breaks a candidate tie on ID when even the names collide', () => {
    const same = { name: 'dup', collectionId: CORE };
    const a = {
      variable: variable({ id: 'V:a', ...same }),
      inDefaultMode: true,
      isAlias: false,
      usage: 0,
      depth: 1,
      inferred: false,
    };
    const b = { ...a, variable: variable({ id: 'V:b', ...same }) };

    expect(compareCandidates(a, b)).toBeLessThan(0);
    expect(compareCandidates(b, a)).toBeGreaterThan(0);
    expect(compareCandidates(a, a)).toBe(0);
  });

  it('ignores a boolean token, which no slot can hold', () => {
    const file = snapshot([node({ autoLayout: autoLayout() })], {
      localVariables: [
        variable({
          id: 'V:b',
          name: 'flag/on',
          resolvedType: 'BOOLEAN',
          scopes: ['ALL_SCOPES'],
          valuesByMode: { light: true },
        }),
      ],
    });

    expect(of(file, 'DSA-VAR-003')).toHaveLength(0);
  });

  it('audits a wrap gap as its own slot', () => {
    const file = snapshot(
      [node({ autoLayout: autoLayout({ wrap: true, counterAxisSpacing: 12 }) })],
      {
        localVariables: [
          variable({ id: 'V:12', name: 'space/md', scopes: ['GAP'], valuesByMode: { light: 12 } }),
        ],
      },
    );

    const issues = of(file, 'DSA-VAR-003');
    expect(issues).toHaveLength(1);
    expect(issues[0]?.title).toContain('wrap gap');
  });

  it('does not treat a zero-sized node as fully rounded', () => {
    // `min(width, height) / 2` is 0, so the pill test has no threshold to apply and
    // must not swallow the finding.
    const file = snapshot(
      [
        node({
          width: 0,
          height: 0,
          corners: { uniform: 8, topLeft: 8, topRight: 8, bottomRight: 8, bottomLeft: 8 },
        }),
      ],
      {
        localVariables: [
          variable({
            id: 'V:r',
            name: 'radius/sm',
            scopes: ['CORNER_RADIUS'],
            valuesByMode: { light: 8 },
          }),
        ],
      },
    );

    // Zero-area nodes are excluded upstream by the pipeline, so the rule is never
    // reached — which is the correct outcome, reached by the correct route.
    expect(of(file, 'DSA-VAR-004')).toHaveLength(0);
  });

  /**
   * The L\* pruning bound from `COLOUR_SIMILARITY.md` §9.2, exercised in both
   * directions. A token far lighter and one far darker must both be skipped without
   * a ΔE evaluation, and neither may be suggested.
   */
  it('prunes tokens outside the lightness band rather than suggesting them', () => {
    const file = snapshot(
      [node({ fills: [paint(0.5, 0.5, 0.5)] }), node({ fills: [paint(0.5, 0.5, 0.5)] })],
      {
        localVariables: [
          variable({
            id: 'V:white',
            name: 'colour/white',
            resolvedType: 'COLOR',
            scopes: ['ALL_FILLS'],
            valuesByMode: { light: { r: 1, g: 1, b: 1, a: 1 } },
          }),
          variable({
            id: 'V:black',
            name: 'colour/black',
            resolvedType: 'COLOR',
            scopes: ['ALL_FILLS'],
            valuesByMode: { light: { r: 0, g: 0, b: 0, a: 1 } },
          }),
        ],
      },
    );

    const detail = of(file, 'DSA-VAR-002')[0]?.detail ?? '';
    expect(detail).not.toContain('Closest');
  });

  it('breaks a nearest-token tie on name, so the palette order cannot decide', () => {
    const near = { r: 0.885, g: 0.105, b: 0.105, a: 1 };
    const file = snapshot(
      [node({ fills: [paint(0.9, 0.1, 0.1)] }), node({ fills: [paint(0.9, 0.1, 0.1)] })],
      {
        localVariables: [
          variable({
            id: 'V:z',
            name: 'zeta/red',
            resolvedType: 'COLOR',
            scopes: ['ALL_FILLS'],
            valuesByMode: { light: near },
          }),
          variable({
            id: 'V:a',
            name: 'alpha/red',
            resolvedType: 'COLOR',
            scopes: ['ALL_FILLS'],
            valuesByMode: { light: near },
          }),
        ],
      },
    );

    expect(of(file, 'DSA-VAR-002')[0]?.detail).toContain('alpha/red');
  });

  it('keeps a FLOAT token out of the colour palette', () => {
    const file = snapshot(
      [node({ fills: [paint(0.3, 0.3, 0.3)] }), node({ fills: [paint(0.3, 0.3, 0.3)] })],
      {
        localVariables: [
          variable({ id: 'V:n', name: 'space/sm', scopes: ['GAP'], valuesByMode: { light: 8 } }),
        ],
      },
    );

    expect(of(file, 'DSA-VAR-002')[0]?.detail).not.toContain('Closest');
  });

  it('produces nothing at all for a file with no eligible nodes', () => {
    const result = run(snapshot([]));

    expect(result.issues).toEqual([]);
    expect(result.bindableSlots).toBe(0);
    expect(result.auditedNodes).toBe(0);
  });
});

// ── field diagnostics ──────────────────────────────────────────────────────

describe('field diagnostics — absence must be diagnosed, never assumed to be a pass', () => {
  it('says outright when a rule could not have fired', () => {
    // No COLOR variables at all. `DSA-VAR-001` reporting zero here is not evidence
    // that the file is clean, and the diagnostics must say so in those words.
    const file = snapshot([node({ fills: [paint(1)] })], {
      localVariables: [
        variable({ id: 'V:8', name: 'space/sm', scopes: ['GAP'], valuesByMode: { light: 8 } }),
      ],
    });

    const notes = run(file).diagnostics.notes;
    expect(notes.join(' ')).toContain('VAR-001 CANNOT FIRE');
    expect(notes.join(' ')).toContain('no COLOR variables');
  });

  it('names every untested risk when the catalogue is trivial', () => {
    const file = snapshot([node({ autoLayout: autoLayout() })], {
      localVariables: [
        variable({ id: 'V:8', name: 'space/sm', scopes: ['GAP'], valuesByMode: { light: 8 } }),
      ],
    });

    const notes = run(file).diagnostics.notes.join(' ');
    expect(notes).toContain('D4 UNTESTED');
    expect(notes).toContain('ALIASES UNTESTED');
    expect(notes).toContain('D1 UNTESTED');
    expect(notes).toContain('REMOTE UNTESTED');
  });

  it('stays quiet when the file exercises everything', () => {
    const file = snapshot(
      [
        // `paddingTop: 24` is the scope-refusal control: `size/icon` holds 24 but is
        // scoped to width and height, so it is the only value match and it is refused.
        // Without it the file exercises no D3 decision at all.
        node({ fills: [paint(1)], autoLayout: autoLayout({ paddingTop: 24 }) }),
        node({
          type: 'TEXT',
          text: text({ fontWeight: 500 }),
          corners: { uniform: 8, topLeft: 8, topRight: 8, bottomRight: 8, bottomLeft: 8 },
        }),
      ],
      {
        localVariables: [
          variable({
            id: 'V:p',
            name: 'red/500',
            resolvedType: 'COLOR',
            scopes: ['ALL_FILLS'],
            valuesByMode: { light: { r: 1, g: 0, b: 0, a: 1 }, dark: { r: 0.5, g: 0, b: 0, a: 1 } },
          }),
          variable({
            id: 'V:s',
            name: 'colour/danger',
            resolvedType: 'COLOR',
            scopes: ['ALL_FILLS'],
            valuesByMode: { light: { alias: 'V:p' } },
          }),
          variable({ id: 'V:8', name: 'space/sm', scopes: ['GAP'], valuesByMode: { light: 8 } }),
          variable({
            id: 'V:8b',
            name: 'space/gutter',
            scopes: ['GAP'],
            valuesByMode: { light: 8 },
          }),
          variable({
            id: 'V:r',
            name: 'radius/sm',
            scopes: ['CORNER_RADIUS'],
            valuesByMode: { light: 8 },
          }),
          variable({
            id: 'V:t',
            name: 'type/body',
            scopes: ['FONT_SIZE'],
            valuesByMode: { light: 16 },
          }),
          scopeless({ id: 'V:x', name: 'legacy/thing', valuesByMode: { light: 99 } }),
          variable({
            id: 'V:icon',
            name: 'size/icon',
            scopes: ['WIDTH_HEIGHT'],
            valuesByMode: { light: 24 },
          }),
          variable({
            id: 'V:rem',
            name: 'lib/tone',
            resolvedType: 'COLOR',
            isRemote: true,
            scopes: ['ALL_FILLS'],
            valuesByMode: { light: { r: 0, g: 1, b: 0, a: 1 } },
          }),
        ],
      },
    );

    expect(run(file).diagnostics.notes).toEqual([]);
  });

  /**
   * **D3 sufficiency, corrected from field evidence — 17 August 2026.**
   *
   * The condition used to read `withoutScopes === 0` — "every token has scopes" —
   * which measured whether a variable's `scopes` array was *unreadable*.
   * `Variable.scopes` is a non-optional array in the Plugin API, so that count is
   * always zero on a real file and the warning was unconditional. The control run
   * proved it: `scopes readable 7`, `scopeBlockedSlots 123`, warning still printed.
   *
   * What D3 actually claims is that a value-matching candidate gets **refused on
   * scope**, and that is what `scopeBlockedSlots` counts.
   */
  it('treats D3 as exercised when a candidate was refused on scope', () => {
    const withRefusal = snapshot([node({ autoLayout: autoLayout() })], {
      localVariables: [
        // Holds 8, but scoped to width and height — the only value match for the gap,
        // and it must be refused.
        variable({
          id: 'V:icon',
          name: 'size/icon',
          scopes: ['WIDTH_HEIGHT'],
          valuesByMode: { light: 8 },
        }),
      ],
    });

    const result = run(withRefusal);
    expect(result.diagnostics.risky.scopeBlockedSlots).toBeGreaterThan(0);
    expect(result.diagnostics.notes.join(' ')).not.toContain('D3 UNTESTED');
    // And the refusal is real: no finding recommended the wrong token.
    expect(result.issues.filter((issue) => issue.ruleId === 'DSA-VAR-003')).toHaveLength(0);
  });

  it('reports D3 untested when nothing was refused on scope', () => {
    // Every token is admissible here, so no scope decision was ever taken.
    const noRefusal = snapshot([node({ autoLayout: autoLayout() })], {
      localVariables: [
        variable({ id: 'V:8', name: 'space/sm', scopes: ['GAP'], valuesByMode: { light: 8 } }),
      ],
    });

    const result = run(noRefusal);
    expect(result.diagnostics.risky.scopeBlockedSlots).toBe(0);
    expect(result.diagnostics.notes.join(' ')).toContain('D3 UNTESTED');
  });

  /** An unreadable-scopes token can no longer stand in for a scope decision. */
  it('does not count a scopeless token as exercising D3 on its own', () => {
    const file = snapshot([node({ autoLayout: autoLayout() })], {
      // Value 99 matches nothing, so no candidate is ever refused.
      localVariables: [scopeless({ id: 'V:x', name: 'legacy', valuesByMode: { light: 99 } })],
    });

    const result = run(file);
    expect(result.diagnostics.census.withoutScopes).toBe(1);
    expect(result.diagnostics.notes.join(' ')).toContain('D3 UNTESTED');
  });

  it('counts the audit’s risky cases rather than asserting them', () => {
    const file = snapshot(
      [
        node({
          corners: { uniform: 8, topLeft: 8, topRight: 8, bottomRight: 8, bottomLeft: 8 },
          boundVariables: {
            byField: { topLeftRadius: 'V:r', topRightRadius: 'V:r', bottomLeftRadius: 'V:r' },
            cornerRadiusFullyBound: false,
            strokeWeightFullyBound: false,
            mixedFields: ['fontSize'],
          },
        }),
      ],
      {
        localVariables: [
          variable({
            id: 'V:r',
            name: 'radius/sm',
            scopes: ['CORNER_RADIUS'],
            valuesByMode: { light: 8 },
          }),
        ],
      },
    );

    const { risky } = run(file).diagnostics;
    expect(risky.partialCornerNodes).toBe(1);
    expect(risky.partialTextNodes).toBe(1);
  });

  /**
   * **The VAR-005 / text-style question, answered with evidence rather than policy.**
   *
   * Current behaviour is deliberately unchanged — a text style does not suppress the
   * finding. The count is recorded so the decision can be made from real numbers.
   */
  it('counts VAR-005 occurrences on nodes that already wear a text style', () => {
    const file = snapshot(
      [
        node({ type: 'TEXT', text: text() }),
        node({
          type: 'TEXT',
          text: text(),
          styles: { fill: null, stroke: null, text: 'S:1', effect: null, grid: null },
        }),
      ],
      {
        localVariables: [
          variable({
            id: 'V:t',
            name: 'type/body',
            scopes: ['FONT_SIZE'],
            valuesByMode: { light: 16 },
          }),
        ],
      },
    );

    const result = run(file);
    // Both are reported — the rule is unchanged.
    expect(result.issues.filter((issue) => issue.ruleId === 'DSA-VAR-005')).toHaveLength(1);
    // And exactly one of them wears a style.
    expect(result.diagnostics.var005WithTextStyle).toBe(1);
  });

  /**
   * The M8 lesson, paid for once already: a continuation line carrying no prefix is
   * invisible to a console filter, and the `DSA-CMP-001` rows appeared empty for a
   * whole round trip because of it.
   */
  it('prefixes every line, so a console filter shows all of them', () => {
    const lines = formatDiagnostics(run(snapshot([node()])).diagnostics, '[M9]');

    expect(lines.length).toBeGreaterThan(10);
    for (const line of lines) expect(line.startsWith('[M9] ')).toBe(true);
  });

  it('reports a positive and a negative case per rule', () => {
    const file = snapshot(
      [
        node({ autoLayout: autoLayout() }),
        node({
          autoLayout: autoLayout(),
          boundVariables: {
            byField: { itemSpacing: 'V:8' },
            cornerRadiusFullyBound: false,
            strokeWeightFullyBound: false,
          },
        }),
      ],
      {
        localVariables: [
          variable({ id: 'V:8', name: 'space/sm', scopes: ['GAP'], valuesByMode: { light: 8 } }),
        ],
      },
    );

    const rule = run(file).diagnostics.rules.find((r) => r.ruleId === 'DSA-VAR-003');
    expect(rule?.positive).toContain('space/sm');
    expect(rule?.positive).toContain('Core');
    expect(rule?.positive).toContain('Light');
    expect(rule?.negative).toContain('already bound');
    expect(rule?.alreadyBound).toBe(1);
  });
});

// ── registry agreement ─────────────────────────────────────────────────────

describe('the registry and the rules agree', () => {
  it.each<RuleId>(['DSA-VAR-001', 'DSA-VAR-002', 'DSA-VAR-003', 'DSA-VAR-004', 'DSA-VAR-005'])(
    '%s scores and is enabled by default',
    (ruleId) => {
      const rule = getRule(ruleId);
      expect(rule.category).toBe('variable');
      expect(rule.scoring.scores).toBe(true);
      expect(rule.enabledByDefault).toBe(true);
    },
  );

  /**
   * **Certainty must be earned** — the M9 scoring policy.
   *
   * The four matching rules assert an equality they measured, so `certain` is honest.
   * `DSA-VAR-002` asserts only that nothing *observable* matched, which is also
   * something it measured — which is why the rule was renamed rather than downgraded.
   */
  it('only claims certainty about what was observed', () => {
    const exact: readonly RuleId[] = ['DSA-VAR-001', 'DSA-VAR-003', 'DSA-VAR-004', 'DSA-VAR-005'];
    for (const ruleId of exact) {
      expect(getRule(ruleId).confidence).toBe('certain');
    }
    expect(getRule('DSA-VAR-002').name).toContain('observable');
  });
});
