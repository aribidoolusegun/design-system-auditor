import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PROJECT_SETTINGS,
  DEFAULT_USER_SETTINGS,
  NO_PARENT,
  type AutoLayoutSnapshot,
  type CornerSnapshot,
  type FileSnapshot,
  type NodeSnapshot,
  type ProjectSettings,
} from '../../types/index';
import { runExclusionPipeline } from '../exclusions/pipeline';
import { analyseSpacing } from './index';
import { isFullyRounded, radiusScale, spacingScale } from './scale';

/**
 * The spacing analyser — `RULES.md` §5, M6.
 *
 * **The scale is configured, not inferred.** That is the load-bearing difference from
 * typography, and roughly a third of these tests exist to keep it that way: a value is
 * off scale because the team's settings say so, never because the file uses it rarely.
 * `RULES.md` §5 opens by naming `settings.spacing` as the authority.
 *
 * The two failure modes worth more than the rest:
 *
 * - **grading a file against a scale nobody set** — `custom` mode with an empty list
 * - **treating zero as a value** — `0` padding is the absence of padding, and flagging
 *   it under a custom ramp would put a finding on nearly every frame in every file
 */

let counter = 0;

function layout(over: Partial<AutoLayoutSnapshot> = {}): AutoLayoutSnapshot {
  return {
    mode: 'VERTICAL',
    wrap: false,
    itemSpacing: 8,
    counterAxisSpacing: null,
    paddingTop: 16,
    paddingRight: 16,
    paddingBottom: 16,
    paddingLeft: 16,
    primaryAxisSizing: 'AUTO',
    counterAxisSizing: 'FIXED',
    ...over,
  };
}

const corners = (over: Partial<CornerSnapshot> = {}): CornerSnapshot => ({
  uniform: 8,
  topLeft: 8,
  topRight: 8,
  bottomRight: 8,
  bottomLeft: 8,
  ...over,
});

function node(over: Partial<NodeSnapshot> = {}): NodeSnapshot {
  counter += 1;
  return {
    id: `n${String(counter)}`,
    name: 'Card',
    type: 'FRAME',
    pageIndex: 0,
    depth: 1,
    visible: true,
    effectivelyHidden: false,
    locked: false,
    opacity: 1,
    effectiveOpacity: 1,
    width: 320,
    height: 200,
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
    childCount: 2,
    ...over,
  };
}

/** A frame with Auto Layout — the population three of the five rules read. */
const frame = (over: Partial<AutoLayoutSnapshot> = {}, rest: Partial<NodeSnapshot> = {}) =>
  node({ ...rest, autoLayout: layout(over) });

const boundTo = (field: string, over: Partial<NodeSnapshot> = {}): NodeSnapshot =>
  node({
    ...over,
    boundVariables: {
      byField: { [field]: 'VariableID:1:2' },
      cornerRadiusFullyBound: false,
      strokeWeightFullyBound: false,
    },
  });

function snapshot(nodes: readonly NodeSnapshot[]): FileSnapshot {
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
    parentIndex: nodes.map(() => NO_PARENT),
    localStyles: [],
    localVariables: [],
    variableCollections: [],
  };
}

const settings = (spacing: Partial<ProjectSettings['detection']['spacing']>): ProjectSettings => ({
  ...DEFAULT_PROJECT_SETTINGS,
  detection: {
    ...DEFAULT_PROJECT_SETTINGS.detection,
    spacing: { ...DEFAULT_PROJECT_SETTINGS.detection.spacing, ...spacing },
  },
});

const run = (file: FileSnapshot, project: ProjectSettings = DEFAULT_PROJECT_SETTINGS) =>
  analyseSpacing(file, {
    project,
    performance: DEFAULT_USER_SETTINGS.performance,
    eligibility: runExclusionPipeline(file, project),
  });

const of = (
  file: FileSnapshot,
  ruleId: string,
  project: ProjectSettings = DEFAULT_PROJECT_SETTINGS,
) => run(file, project).issues.filter((issue) => issue.ruleId === ruleId);

const RAMP = [4, 8, 12, 16, 24, 32, 48, 64];

// ── the scale itself ───────────────────────────────────────────────────────

describe('the configured scale', () => {
  it('linear accepts every multiple of the base', () => {
    const scale = spacingScale(settings({ mode: 'linear', base: 8 }));
    expect([8, 16, 24, 400].every((v) => scale.test(v))).toBe(true);
    expect([7, 10, 13].some((v) => scale.test(v))).toBe(false);
  });

  it('linear on a 4pt base accepts what an 8pt base rejects', () => {
    // `SETTINGS.md` §3.2 states this plainly: 4pt is strictly more permissive, which
    // is the argument for defaulting to 8. If this ever inverts, the default is wrong.
    const four = spacingScale(settings({ mode: 'linear', base: 4 }));
    const eight = spacingScale(settings({ mode: 'linear', base: 8 }));

    expect(four.test(12)).toBe(true);
    expect(eight.test(12)).toBe(false);
  });

  it('custom accepts only the listed values, including the gaps linear would allow', () => {
    // The reason `custom` exists: `linear: 4` wrongly accepts 36, 44 and 52 on a ramp
    // that stops listing multiples of 4 after 32.
    const scale = spacingScale(settings({ mode: 'custom', scale: RAMP }));
    expect(scale.test(48)).toBe(true);
    expect(scale.test(36)).toBe(false);
    expect(spacingScale(settings({ mode: 'linear', base: 4 })).test(36)).toBe(true);
  });

  it('tolerance admits a value near the scale, and no further', () => {
    const scale = spacingScale(settings({ mode: 'linear', base: 8, tolerance: 1 }));
    expect(scale.test(9)).toBe(true);
    expect(scale.test(10)).toBe(false);
  });

  it('is unusable when custom mode has no scale', () => {
    // The trap this guard exists for: `custom` with `scale: []` matches nothing, so a
    // naive implementation reports every value in the file against a scale nobody set.
    expect(spacingScale(settings({ mode: 'custom', scale: [] })).usable).toBe(false);
  });

  it('is unusable on a zero or negative base', () => {
    expect(spacingScale(settings({ mode: 'linear', base: 0 })).usable).toBe(false);
    expect(spacingScale(settings({ mode: 'linear', base: -8 })).usable).toBe(false);
  });

  it('keeps the radius scale separate from the spacing scale', () => {
    // `SETTINGS.md` §3.3: a system on 8pt spacing routinely uses a 2px radius.
    // Sharing one scale would manufacture a finding on every such layer.
    expect(radiusScale(DEFAULT_PROJECT_SETTINGS).test(2)).toBe(true);
    expect(spacingScale(DEFAULT_PROJECT_SETTINGS).test(2)).toBe(false);
  });

  it('treats a fully rounded shape as a pill', () => {
    expect(isFullyRounded(100, 320, 40)).toBe(true);
    expect(isFullyRounded(20, 320, 40)).toBe(true);
    expect(isFullyRounded(19, 320, 40)).toBe(false);
    expect(isFullyRounded(10, 0, 0)).toBe(false);
  });
});

// ── DSA-SPC-001 ────────────────────────────────────────────────────────────

describe('DSA-SPC-001 — gap off scale', () => {
  it('flags a gap that is not a multiple of the base', () => {
    const [issue] = of(snapshot([frame({ itemSpacing: 10 })]), 'DSA-SPC-001');
    expect(issue?.title).toBe('10px gap is off the spacing scale');
    expect(issue?.detail).toContain('Nearest scale values: 8, 16');
  });

  it('says nothing about a gap on the scale', () => {
    expect(of(snapshot([frame({ itemSpacing: 24 })]), 'DSA-SPC-001')).toHaveLength(0);
  });

  it('ignores a space-between gap, whose value Figma does not render', () => {
    // `RULES.md` excludes "AUTO / space-between". `itemSpacing` is typed `number` and
    // keeps its last value, so without the alignment field this is unknowable — and
    // the finding would be about a number with no effect on the frame.
    const file = snapshot([frame({ itemSpacing: 10, primaryAxisAlign: 'SPACE_BETWEEN' })]);
    expect(of(file, 'DSA-SPC-001')).toHaveLength(0);
  });

  it('still audits a gap under any other alignment', () => {
    const file = snapshot([frame({ itemSpacing: 10, primaryAxisAlign: 'CENTER' })]);
    expect(of(file, 'DSA-SPC-001')).toHaveLength(1);
  });

  it('audits the counter-axis gap only on a wrapped layout', () => {
    const wrapped = snapshot([
      frame({ mode: 'HORIZONTAL', wrap: true, itemSpacing: 8, counterAxisSpacing: 10 }),
    ]);
    expect(of(wrapped, 'DSA-SPC-001')[0]?.detail).toContain('counter-axis gap');

    // Unwrapped layouts carry `null`, so there is no value to judge.
    const flat = snapshot([frame({ wrap: false, counterAxisSpacing: null, itemSpacing: 8 })]);
    expect(of(flat, 'DSA-SPC-001')).toHaveLength(0);
  });

  it('groups one off-scale value across every frame using it', () => {
    const file = snapshot(Array.from({ length: 40 }, () => frame({ itemSpacing: 10 })));
    const issues = of(file, 'DSA-SPC-001');

    expect(issues).toHaveLength(1);
    expect(issues[0]?.occurrenceCount).toBe(40);
  });

  it('separates two distinct off-scale values', () => {
    const file = snapshot([frame({ itemSpacing: 10 }), frame({ itemSpacing: 14 })]);
    expect(of(file, 'DSA-SPC-001').map((issue) => issue.title)).toEqual([
      '10px gap is off the spacing scale',
      '14px gap is off the spacing scale',
    ]);
  });

  it('reports nothing when no scale is configured', () => {
    const project = settings({ mode: 'custom', scale: [] });
    expect(of(snapshot([frame({ itemSpacing: 10 })]), 'DSA-SPC-001', project)).toHaveLength(0);
  });

  it('audits a variable-bound gap, and says where the fix lives', () => {
    // Deliberately **not** excluded. `RULES.md` never says a bound value is exempt,
    // and a variable holding 10px on an 8pt system is precisely worth knowing. The
    // binding changes the advice, not the verdict.
    const file = snapshot([boundTo('itemSpacing', { autoLayout: layout({ itemSpacing: 10 }) })]);
    const [issue] = of(file, 'DSA-SPC-001');

    expect(issue).toBeDefined();
    expect(issue?.detail).toContain('bound to a variable');
  });

  it('handles a fractional gap without splitting it in two', () => {
    const file = snapshot([frame({ itemSpacing: 10.5 }), frame({ itemSpacing: 10.5000001 })]);
    expect(of(file, 'DSA-SPC-001')).toHaveLength(1);
  });

  it('accepts a negative gap that lands on the scale', () => {
    // Figma permits negative gaps for overlapping stacks. `-8` is as much a multiple
    // of 8 as `8`, and whether the overlap is intended is `DSA-LAY-*`'s question.
    expect(of(snapshot([frame({ itemSpacing: -8 })]), 'DSA-SPC-001')).toHaveLength(0);
    expect(of(snapshot([frame({ itemSpacing: -10 })]), 'DSA-SPC-001')).toHaveLength(1);
  });
});

// ── DSA-SPC-002 ────────────────────────────────────────────────────────────

describe('DSA-SPC-002 — padding off scale', () => {
  it('flags an off-scale side and names it', () => {
    const [issue] = of(snapshot([frame({ paddingTop: 10 })]), 'DSA-SPC-002');
    expect(issue?.title).toBe('10px padding is off the spacing scale');
    expect(issue?.detail).toContain('top');
  });

  it('counts a frame once however many sides are wrong', () => {
    // What `RULES.md`'s "one issue per frame listing all offending sides" protects:
    // four bad sides is one layer to fix, and counting it four times would let padding
    // outscore gaps four to one for nothing.
    const file = snapshot([
      frame({ paddingTop: 10, paddingRight: 10, paddingBottom: 10, paddingLeft: 10 }),
    ]);
    const [issue] = of(file, 'DSA-SPC-002');

    expect(issue?.occurrenceCount).toBe(1);
    expect(issue?.detail).toContain('bottom, left, right, top');
  });

  it('says nothing about uniform on-scale padding', () => {
    expect(of(snapshot([frame({})]), 'DSA-SPC-002')).toHaveLength(0);
  });

  it('accepts deliberate asymmetry that lands on the scale', () => {
    const file = snapshot([
      frame({ paddingTop: 24, paddingBottom: 24, paddingLeft: 16, paddingRight: 16 }),
    ]);
    expect(of(file, 'DSA-SPC-002')).toHaveLength(0);
  });

  it('never treats zero padding as an off-scale value', () => {
    // The single largest false-positive risk in the category. Under a custom ramp of
    // [4,8,12,…], a literal reading flags `0` — which is most frames in most files.
    const project = settings({ mode: 'custom', scale: RAMP });
    const file = snapshot([
      frame({ paddingTop: 0, paddingRight: 0, paddingBottom: 0, paddingLeft: 0 }),
    ]);
    expect(of(file, 'DSA-SPC-002', project)).toHaveLength(0);
  });

  it('reports nothing when no scale is configured', () => {
    const project = settings({ mode: 'custom', scale: [] });
    expect(of(snapshot([frame({ paddingTop: 10 })]), 'DSA-SPC-002', project)).toHaveLength(0);
  });

  it('ignores a frame with no Auto Layout', () => {
    // Padding is an Auto Layout property; a plain frame has none to judge.
    expect(of(snapshot([node()]), 'DSA-SPC-002')).toHaveLength(0);
  });
});

// ── DSA-SPC-003 ────────────────────────────────────────────────────────────

describe('DSA-SPC-003 — radius off scale', () => {
  it('flags a radius outside the radius scale', () => {
    const [issue] = of(snapshot([node({ corners: corners({ uniform: 5 }) })]), 'DSA-SPC-003');
    expect(issue?.title).toBe('5px radius is off the radius scale');
  });

  it('accepts a radius on the scale', () => {
    expect(of(snapshot([node({ corners: corners() })]), 'DSA-SPC-003')).toHaveLength(0);
  });

  it('excludes a pill', () => {
    // A pill's radius tracks its height, not the scale, and always will.
    const pill = node({ width: 200, height: 40, corners: corners({ uniform: 20 }) });
    expect(of(snapshot([pill]), 'DSA-SPC-003')).toHaveLength(0);
  });

  it('reads the four corners when they differ', () => {
    // `uniform` is `null` for mixed corners. Reading only the aggregate would make
    // every mixed-corner node invisible to this rule.
    const mixed = node({
      corners: corners({ uniform: null, topLeft: 8, topRight: 5, bottomRight: 8, bottomLeft: 8 }),
    });
    expect(of(snapshot([mixed]), 'DSA-SPC-003')).toHaveLength(1);
  });

  it('counts a node once when two corners share the same off-scale value', () => {
    const mixed = node({
      corners: corners({ uniform: null, topLeft: 5, topRight: 5, bottomRight: 8, bottomLeft: 8 }),
    });
    expect(of(snapshot([mixed]), 'DSA-SPC-003')[0]?.occurrenceCount).toBe(1);
  });

  it('ignores a node with no corners', () => {
    expect(of(snapshot([node({ corners: null })]), 'DSA-SPC-003')).toHaveLength(0);
  });

  it('is silent when the radius scale is empty', () => {
    const project: ProjectSettings = {
      ...DEFAULT_PROJECT_SETTINGS,
      detection: { ...DEFAULT_PROJECT_SETTINGS.detection, radius: { scale: [] } },
    };
    const file = snapshot([node({ corners: corners({ uniform: 5 }) })]);
    expect(of(file, 'DSA-SPC-003', project)).toHaveLength(0);
  });
});

// ── DSA-SPC-004 ────────────────────────────────────────────────────────────

describe('DSA-SPC-004 — spacing scale sprawl', () => {
  const spread = (count: number) =>
    snapshot(
      Array.from({ length: count }, (_, i) =>
        frame({
          itemSpacing: (i + 1) * 8,
          paddingTop: 16,
          paddingRight: 16,
          paddingBottom: 16,
          paddingLeft: 16,
        }),
      ),
    );

  it('stays quiet on a file within the configured limit', () => {
    expect(of(spread(4), 'DSA-SPC-004')).toHaveLength(0);
  });

  it('flags a file past the limit', () => {
    const [issue] = of(spread(20), 'DSA-SPC-004');
    expect(issue?.title).toContain('distinct spacing values are in use');
    expect(issue?.detail).toContain('8–12');
  });

  it('is one observation about the file, not one per value', () => {
    // `HEALTH_SCORE.md` scores this rule "damped (n = 1)". Letting the occurrence
    // count track the number of values would punish one fact repeatedly.
    expect(of(spread(20), 'DSA-SPC-004')[0]?.occurrenceCount).toBe(1);
  });

  it('does not count zero as a spacing value the system chose', () => {
    const file = snapshot([
      frame({ itemSpacing: 0, paddingTop: 0, paddingRight: 0, paddingBottom: 0, paddingLeft: 0 }),
    ]);
    expect(run(file).issues.filter((i) => i.ruleId === 'DSA-SPC-004')).toHaveLength(0);
  });

  it('runs even when no scale is configured', () => {
    // It counts what is there rather than measuring against anything, so it is the one
    // rule in the category that still speaks to a team who have not set their scale.
    const project = settings({ mode: 'custom', scale: [] });
    expect(of(spread(20), 'DSA-SPC-004', project)).toHaveLength(1);
  });

  it('says nothing about a file with no Auto Layout at all', () => {
    expect(of(snapshot([node(), node()]), 'DSA-SPC-004')).toHaveLength(0);
  });
});

// ── DSA-SPC-005 ────────────────────────────────────────────────────────────

describe('DSA-SPC-005 — near-symmetric padding', () => {
  it('flags the nudge in the specification', () => {
    const file = snapshot([
      frame({ paddingTop: 16, paddingRight: 16, paddingBottom: 16, paddingLeft: 17 }),
    ]);
    const [issue] = of(file, 'DSA-SPC-005');

    expect(issue?.title).toBe('Padding is nearly, but not quite, symmetric');
    expect(issue?.detail).toContain('16/16/16/17');
  });

  it('says nothing about perfectly symmetric padding', () => {
    expect(of(snapshot([frame({})]), 'DSA-SPC-005')).toHaveLength(0);
  });

  it('says nothing about deliberate asymmetry', () => {
    // 24 top against 16 sides is a designed relationship, not a nudge.
    const file = snapshot([
      frame({ paddingTop: 24, paddingBottom: 24, paddingLeft: 16, paddingRight: 16 }),
    ]);
    expect(of(file, 'DSA-SPC-005')).toHaveLength(0);
  });

  it('holds at the 2px boundary and releases past it', () => {
    const at = snapshot([frame({ paddingTop: 16, paddingLeft: 18 })]);
    const past = snapshot([frame({ paddingTop: 16, paddingLeft: 19 })]);

    expect(of(at, 'DSA-SPC-005')).toHaveLength(1);
    expect(of(past, 'DSA-SPC-005')).toHaveLength(0);
  });

  it('needs no scale to work', () => {
    const project = settings({ mode: 'custom', scale: [] });
    const file = snapshot([frame({ paddingTop: 16, paddingLeft: 17 })]);
    expect(of(file, 'DSA-SPC-005', project)).toHaveLength(1);
  });
});

// ── the populations the gate asked for ─────────────────────────────────────

describe('populations and edges', () => {
  it('an empty file produces nothing and does not throw', () => {
    expect(run(snapshot([])).issues).toEqual([]);
  });

  it('a file with no spacing-bearing nodes produces nothing', () => {
    expect(run(snapshot([node(), node()])).issues).toEqual([]);
  });

  it('one Auto Layout container is enough to produce a finding', () => {
    expect(of(snapshot([frame({ itemSpacing: 10 })]), 'DSA-SPC-001')).toHaveLength(1);
  });

  it('audits horizontal, vertical and grid layouts alike', () => {
    const file = snapshot([
      frame({ mode: 'HORIZONTAL', itemSpacing: 10 }),
      frame({ mode: 'VERTICAL', itemSpacing: 10 }),
      frame({ mode: 'GRID', itemSpacing: 10 }),
    ]);
    expect(of(file, 'DSA-SPC-001')[0]?.occurrenceCount).toBe(3);
  });

  it('audits nested Auto Layout at every depth', () => {
    const file = snapshot([
      frame({ itemSpacing: 10 }, { depth: 1 }),
      frame({ itemSpacing: 10 }, { depth: 4 }),
    ]);
    expect(of(file, 'DSA-SPC-001')[0]?.occurrenceCount).toBe(2);
  });

  it('audits component and instance frames as frames', () => {
    // No component-specific spacing rule exists in `RULES.md`, so none was invented.
    const file = snapshot([
      frame({ itemSpacing: 10 }, { type: 'COMPONENT' }),
      frame({ itemSpacing: 10 }, { type: 'INSTANCE' }),
      frame({ itemSpacing: 10 }, { type: 'FRAME', insideInstance: true }),
    ]);
    expect(of(file, 'DSA-SPC-001')[0]?.occurrenceCount).toBe(3);
  });

  it('lets two rules report the same frame independently', () => {
    // 17px padding is both off the 8pt scale and a near-symmetric nudge. Neither rule
    // suppresses the other — the same principle locked for TYP-001 and TYP-003.
    const only = frame({ paddingTop: 16, paddingRight: 16, paddingBottom: 16, paddingLeft: 17 });
    const file = snapshot([only]);

    const reportedBy = (ruleId: string) =>
      of(file, ruleId).flatMap((issue) => issue.occurrences.map((o) => o.id));

    expect(reportedBy('DSA-SPC-002')).toContain(only.id);
    expect(reportedBy('DSA-SPC-005')).toContain(only.id);
  });

  it('is deterministic across identical runs', () => {
    const build = () =>
      snapshot([
        frame({ itemSpacing: 10 }),
        frame({ itemSpacing: 14, paddingTop: 10 }),
        node({ corners: corners({ uniform: 5 }) }),
      ]);

    const fingerprints = (file: FileSnapshot) => run(file).issues.map((i) => i.fingerprint);
    expect(fingerprints(build())).toEqual(fingerprints(build()));
  });

  it('holds up at volume without collapsing distinct values', () => {
    const nodes = Array.from({ length: 5_000 }, (_, i) =>
      frame({ itemSpacing: i % 2 === 0 ? 10 : 14 }),
    );
    const issues = of(snapshot(nodes), 'DSA-SPC-001');

    expect(issues).toHaveLength(2);
    expect(issues.reduce((sum, issue) => sum + issue.occurrenceCount, 0)).toBe(5_000);
  });

  it('never emits a NaN or Infinity into a title or count', () => {
    const file = snapshot([
      frame({ itemSpacing: 10 }),
      node({ corners: corners({ uniform: 5 }), width: 0, height: 0 }),
    ]);

    for (const issue of run(file).issues) {
      expect(issue.title).not.toMatch(/NaN|Infinity/);
      expect(Number.isFinite(issue.occurrenceCount)).toBe(true);
    }
  });
});
