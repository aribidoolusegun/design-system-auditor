import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PROJECT_SETTINGS,
  NO_PARENT,
  type FileSnapshot,
  type NodeSnapshot,
  type ProjectSettings,
} from '../../types/index';
import { iconScore, illustrationScore, isCandidate } from './classify';
import { runExclusionPipeline } from './pipeline';
import { computeSubtreeAggregates } from './subtree';

/**
 * The exclusion pipeline, and the classifier underneath it.
 *
 * **The worked cases in `IGNORE_HEURISTICS.md` §5 and §6 are asserted directly.**
 * Every weight and threshold in the classifier was chosen by that document, so the
 * tests check the code against the document rather than against the code's own
 * behaviour — a change to a weight fails here with the spec's own numbers.
 */

function node(over: Partial<NodeSnapshot> = {}): NodeSnapshot {
  return {
    id: over.id ?? 'n',
    name: over.name ?? 'Node',
    type: over.type ?? 'FRAME',
    pageIndex: 0,
    depth: 0,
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
    ...over,
  };
}

/** A snapshot from a flat list plus explicit parent indices. */
function snapshot(
  nodes: readonly NodeSnapshot[],
  parents?: readonly number[],
  over: Partial<FileSnapshot> = {},
): FileSnapshot {
  return {
    schemaVersion: 1,
    capturedAt: '2026-08-08T00:00:00.000Z',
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
    parentIndex: parents ?? nodes.map(() => NO_PARENT),
    localStyles: [],
    localVariables: [],
    variableCollections: [],
    ...over,
  };
}

const box = (x: number, y: number, width = 50, height = 50) => ({ x, y, width, height });

const solidFill = (r: number, g = 0, b = 0) => ({
  kind: 'solid' as const,
  visible: true,
  opacity: 1,
  colour: { r, g, b, a: 1 },
});

/** A vector group of `paths` paths at the given size — the shape of an icon. */
function vectorGroup(over: Partial<NodeSnapshot>, paths: number, distinctFills = 1) {
  const root = node({ type: 'GROUP', ...over, childCount: paths });
  const children = Array.from({ length: paths }, (_, i) =>
    node({
      id: `path-${String(i)}`,
      type: 'VECTOR',
      depth: 1,
      width: 8,
      height: 8,
      fills: [solidFill(i < distinctFills ? i / 20 : 0)],
    }),
  );
  return { nodes: [root, ...children], parents: [NO_PARENT, ...children.map(() => 0)] };
}

/** Reads a node by index, failing with a readable message rather than `!`. */
function at(nodes: readonly NodeSnapshot[], index: number): NodeSnapshot {
  const found = nodes[index];
  if (found === undefined) throw new Error(`no node at index ${String(index)}`);
  return found;
}

function settings(over: Partial<ProjectSettings['exclusions']> = {}): ProjectSettings {
  return {
    ...DEFAULT_PROJECT_SETTINGS,
    exclusions: { ...DEFAULT_PROJECT_SETTINGS.exclusions, ...over },
  };
}

describe('§4 classification gate', () => {
  it('rejects a subtree containing text', () => {
    const { nodes, parents } = vectorGroup({ width: 24, height: 24 }, 2);
    const withText = [...nodes, node({ id: 't', type: 'TEXT', depth: 1 })];
    const aggregates = computeSubtreeAggregates(snapshot(withText, [...parents, 0]));
    expect(isCandidate(0, aggregates)).toBe(false);
  });

  it('rejects a subtree containing Auto Layout', () => {
    // The strongest of the three signals: artwork does not use Auto Layout,
    // interfaces do. A vector-only subtree with a layout frame is a component
    // someone built out of shapes, and it should be audited as one.
    const { nodes, parents } = vectorGroup({ width: 24, height: 24 }, 2);
    const withLayout = [
      ...nodes,
      node({
        id: 'al',
        depth: 1,
        autoLayout: {
          mode: 'HORIZONTAL',
          wrap: false,
          itemSpacing: 0,
          counterAxisSpacing: null,
          paddingTop: 0,
          paddingRight: 0,
          paddingBottom: 0,
          paddingLeft: 0,
          primaryAxisSizing: 'FIXED',
          counterAxisSizing: 'FIXED',
        },
      }),
    ];
    const aggregates = computeSubtreeAggregates(snapshot(withLayout, [...parents, 0]));
    expect(isCandidate(0, aggregates)).toBe(false);
  });

  it('accepts a pure vector subtree', () => {
    const { nodes, parents } = vectorGroup({ width: 24, height: 24 }, 3);
    expect(isCandidate(0, computeSubtreeAggregates(snapshot(nodes, parents)))).toBe(true);
  });

  it('treats containers as transparent, so a group of paths still qualifies', () => {
    // Excluding GROUP outright would fail the gate for every icon, since icons are
    // almost always a group of paths.
    const { nodes, parents } = vectorGroup({ width: 24, height: 24 }, 3);
    const aggregates = computeSubtreeAggregates(snapshot(nodes, parents));
    expect(aggregates.hasNonVector[0]).toBe(0);
  });
});

describe('§5 icon — the worked cases from the specification', () => {
  const classifier = {
    iconMaxSize: 64,
    iconNamePatterns: [/^icon\/.*$/i],
    illustrationNamePatterns: [],
    logoNamePatterns: [],
  };

  it('scores a 24×24 unnamed vector group, 3 paths, depth 2 as 5 — Icon', () => {
    const { nodes, parents } = vectorGroup({ width: 24, height: 24 }, 3);
    const aggregates = computeSubtreeAggregates(snapshot(nodes, parents));
    // 2 (size) + 1 (ratio) + 1 (leaves) + 1 (depth) = 5
    expect(iconScore(at(nodes, 0), 0, aggregates, classifier)).toBe(5);
  });

  it('scores a 24×24 named icon/search as 7 — Icon', () => {
    const { nodes, parents } = vectorGroup({ width: 24, height: 24, name: 'icon/search' }, 3);
    const aggregates = computeSubtreeAggregates(snapshot(nodes, parents));
    expect(iconScore(at(nodes, 0), 0, aggregates, classifier)).toBe(7);
  });

  it('scores a 16×16 instance of Icons/Chevron as 9 — Icon', () => {
    const { nodes, parents } = vectorGroup({ width: 16, height: 16, name: 'icon/chevron' }, 2);
    const aggregates = computeSubtreeAggregates(snapshot(nodes, parents));
    // The component-name signal is the sixth, worth +2.
    expect(iconScore(at(nodes, 0), 0, aggregates, classifier, true)).toBe(9);
  });

  it('scores a 120×120 vector group, 4 paths, unnamed as 3 — not an icon', () => {
    const { nodes, parents } = vectorGroup({ width: 120, height: 120 }, 4);
    const aggregates = computeSubtreeAggregates(snapshot(nodes, parents));
    expect(iconScore(at(nodes, 0), 0, aggregates, classifier)).toBe(3);
  });

  it('scores a 200×40 vector wordmark as 2 — not an icon', () => {
    const { nodes, parents } = vectorGroup({ width: 200, height: 40 }, 3);
    const aggregates = computeSubtreeAggregates(snapshot(nodes, parents));
    expect(iconScore(at(nodes, 0), 0, aggregates, classifier)).toBe(2);
  });

  /**
   * §5's deliberate property: name signals are worth 2 of the required 5 and can
   * never carry a classification alone. Teams with unconventional naming are not
   * penalised, and the classifier cannot be tripped by a rename.
   */
  it('cannot reach the threshold on name signals alone', () => {
    // Every structural signal must fail for this to test what it claims: too large
    // (no +2), ratio 4:1 (no +1), 20 leaves (no +1), and a 6-deep chain (no +1).
    // Otherwise a structural signal contributes and the sum reaches 5 honestly.
    const big = node({ name: 'icon/huge', width: 400, height: 100, type: 'GROUP', childCount: 1 });
    const chain: NodeSnapshot[] = [];
    const parents: number[] = [NO_PARENT];
    for (let depth = 1; depth <= 6; depth += 1) {
      chain.push(node({ id: `d${String(depth)}`, type: 'GROUP', depth, childCount: 1 }));
      parents.push(chain.length - 1);
    }
    const leaves = Array.from({ length: 20 }, (_, i) =>
      node({ id: `leaf-${String(i)}`, type: 'VECTOR', depth: 7 }),
    );
    for (const _ of leaves) parents.push(chain.length);

    const aggregates = computeSubtreeAggregates(snapshot([big, ...chain, ...leaves], parents));

    // Both name signals fire: 2 + 2 = 4, still below the threshold of 5.
    expect(iconScore(big, 0, aggregates, classifier, true)).toBe(4);
  });

  it('does not divide by zero on a zero-height node', () => {
    // An infinite ratio must read as "not square", not as NaN — a NaN comparison is
    // silently false, which would look like a deliberate verdict.
    const flat = node({ width: 24, height: 0, type: 'GROUP' });
    const aggregates = computeSubtreeAggregates(snapshot([flat]));
    expect(Number.isFinite(iconScore(flat, 0, aggregates, classifier))).toBe(true);
  });
});

describe('§6 illustration — the worked cases', () => {
  const classifier = {
    iconMaxSize: 64,
    iconNamePatterns: [],
    illustrationNamePatterns: [/^spot\/.*$/i],
    logoNamePatterns: [],
  };

  it('scores a 300×200 vector scene, 40 paths, 15 fills as 6 — Illustration', () => {
    const { nodes, parents } = vectorGroup({ width: 300, height: 200 }, 40, 15);
    const aggregates = computeSubtreeAggregates(snapshot(nodes, parents));
    // 2 (leaves) + 2 (fills) + 2 (size) = 6
    expect(illustrationScore(at(nodes, 0), 0, aggregates, classifier)).toBe(6);
  });

  it('scores a 400×300 named Spot/Empty state, 9 paths, 4 fills as 4 — Illustration', () => {
    const { nodes, parents } = vectorGroup(
      { width: 400, height: 300, name: 'spot/empty state' },
      9,
      4,
    );
    const aggregates = computeSubtreeAggregates(snapshot(nodes, parents));
    // 2 (size) + 2 (name) = 4
    expect(illustrationScore(at(nodes, 0), 0, aggregates, classifier)).toBe(4);
  });

  it('scores a 120×120, 4 paths, 3 fills, unnamed as 2 — unclassified', () => {
    // §6's deliberate conservative failure. Probably a spot illustration, and left
    // fully eligible anyway: a user can see and dismiss noise, but cannot see an
    // omission — SETTINGS.md §1.2.
    const { nodes, parents } = vectorGroup({ width: 120, height: 120 }, 4, 3);
    const aggregates = computeSubtreeAggregates(snapshot(nodes, parents));
    expect(illustrationScore(at(nodes, 0), 0, aggregates, classifier)).toBe(2);
  });
});

describe('§8 the exemption matrix', () => {
  it('exempts an icon from layout, spacing and typography but not colour', () => {
    // The most consequential cell in the table, and the reason §1 rejects binary
    // exclusion: unbound icon fills are among the most common real defects.
    const { nodes, parents } = vectorGroup({ width: 24, height: 24, name: 'icon/search' }, 3);
    const report = runExclusionPipeline(snapshot(nodes, parents), settings());

    expect(report.nodes[0]?.mask).toEqual({
      colour: true,
      typography: false,
      layout: false,
      spacing: false,
      component: true,
      variable: true,
    });
    expect(report.nodes[0]?.reasons).toContain('icon');
  });

  it('exempts an illustration from colour and variable', () => {
    // One illustration can hold more distinct fills than an entire product UI, and
    // would dominate DSA-COL-001 and DSA-COL-002.
    const { nodes, parents } = vectorGroup({ width: 400, height: 300, name: 'spot/hero' }, 20, 10);
    const report = runExclusionPipeline(snapshot(nodes, parents), settings());

    expect(report.nodes[0]?.mask.colour).toBe(false);
    expect(report.nodes[0]?.mask.variable).toBe(false);
    // A duplicate illustration component is still a duplicate component.
    expect(report.nodes[0]?.mask.component).toBe(true);
  });

  it('classifies a logo by name alone and exempts colour', () => {
    const { nodes, parents } = vectorGroup({ width: 200, height: 40, name: 'logo/wordmark' }, 30);
    const report = runExclusionPipeline(snapshot(nodes, parents), settings());
    expect(report.nodes[0]?.reasons).toContain('logo');
    expect(report.nodes[0]?.mask.colour).toBe(false);
  });
});

describe('stages 3–6', () => {
  it('excludes a hidden node from every category', () => {
    const report = runExclusionPipeline(
      snapshot([node({ effectivelyHidden: true })]),
      settings({ ignoreHiddenLayers: true }),
    );
    expect(report.nodes[0]?.included).toBe(false);
    expect(report.nodes[0]?.reasons).toContain('hidden');
    expect(report.eligibleNodes.colour).toBe(0);
  });

  it('keeps a hidden node inside an instance when scanHiddenInsideComponents is on', () => {
    // A hidden layer inside a component is usually a real variant, not dead weight.
    const report = runExclusionPipeline(
      snapshot([node({ effectivelyHidden: true, insideInstance: true })]),
      settings({ ignoreHiddenLayers: true, scanHiddenInsideComponents: true }),
    );
    expect(report.nodes[0]?.included).toBe(true);
  });

  it('does not exclude locked layers by default', () => {
    // Locking is not a statement about correctness — SETTINGS.md §4.2.
    const locked = snapshot([node({ locked: true })]);
    expect(runExclusionPipeline(locked, settings()).nodes[0]?.included).toBe(true);
    expect(
      runExclusionPipeline(locked, settings({ ignoreLockedLayers: true })).nodes[0]?.included,
    ).toBe(false);
  });

  it('excludes the internals of a remote instance', () => {
    const report = runExclusionPipeline(
      snapshot([
        node({
          insideInstance: true,
          component: {
            mainComponentId: 'm',
            mainComponentResolution: 'resolved',
            isRemote: true,
            overrideCount: 0,
            isVariant: false,
            hasDescription: false,
          },
        }),
      ]),
      settings({ ignoreExternalInstanceInternals: true }),
    );
    expect(report.nodes[0]?.reasons).toContain('instance-internal');
  });

  it('excludes a node matching an ignored name pattern', () => {
    const report = runExclusionPipeline(
      snapshot([node({ name: '_scratch pad' })]),
      settings({ ignoredNamePatterns: ['_*'] }),
    );
    expect(report.nodes[0]?.reasons).toContain('name-pattern');
  });
});

describe('§9 structural exclusions', () => {
  it('excludes a zero-area node', () => {
    const report = runExclusionPipeline(snapshot([node({ width: 0, height: 40 })]), settings());
    expect(report.nodes[0]?.reasons).toContain('zero-area');
  });

  /**
   * §9.2 is called out separately because `ignoreHiddenLayers` does **not** catch
   * it. A node with `visible: true` and `opacity: 0` is common in prototypes, and
   * every rule would otherwise treat it as live UI.
   */
  it('excludes a fully transparent node that is not hidden', () => {
    const report = runExclusionPipeline(
      snapshot([node({ visible: true, effectiveOpacity: 0 })]),
      settings(),
    );
    expect(report.nodes[0]?.reasons).toContain('transparent');
    expect(report.nodes[0]?.reasons).not.toContain('hidden');
  });

  it('excludes a node whose every paint is at zero opacity', () => {
    const report = runExclusionPipeline(
      snapshot([node({ fills: [{ ...solidFill(1), opacity: 0 }] })]),
      settings(),
    );
    expect(report.nodes[0]?.reasons).toContain('transparent');
  });

  it('does not treat a node with no paints as transparent', () => {
    // A frame with no fill is ordinary structure, not an invisible node.
    const report = runExclusionPipeline(snapshot([node()]), settings());
    expect(report.nodes[0]?.included).toBe(true);
  });

  it('leaves loose canvas content alone by default', () => {
    // §9.5 defaults off: some teams legitimately work on the canvas, and for them
    // this would silently exclude the whole file.
    const nodes = [node({ id: 'frame', type: 'FRAME' }), node({ id: 'loose', type: 'VECTOR' })];
    expect(runExclusionPipeline(snapshot(nodes), settings()).nodes[1]?.included).toBe(true);
    expect(
      runExclusionPipeline(snapshot(nodes), settings({ excludeLooseCanvasContent: true })).nodes[1]
        ?.reasons,
    ).toContain('loose-canvas');
  });
});

describe('§10 never excluded', () => {
  /**
   * Without this, a file could improve its score by tokenising its icons — the exact
   * behaviour the score exists to reward, inverted into a way to leave the
   * denominator.
   */
  it('keeps a node with a bound variable fully eligible', () => {
    const { nodes, parents } = vectorGroup({ width: 24, height: 24, name: 'icon/search' }, 3);
    const root = at(nodes, 0);
    const bound = [
      { ...root, boundVariables: { ...root.boundVariables, byField: { fills: 'V:1' } } },
      ...nodes.slice(1),
    ];
    const report = runExclusionPipeline(snapshot(bound, parents), settings());

    expect(report.nodes[0]?.mask.layout).toBe(true);
    expect(report.nodes[0]?.reasons).toContain('participates-in-system');
    expect(report.nodes[0]?.reasons).not.toContain('icon');
  });

  it('keeps a node with an applied style fully eligible', () => {
    const { nodes, parents } = vectorGroup({ width: 24, height: 24, name: 'icon/x' }, 2);
    const root = at(nodes, 0);
    const styled = [{ ...root, styles: { ...root.styles, fill: 'S:1' } }, ...nodes.slice(1)];
    expect(runExclusionPipeline(snapshot(styled, parents), settings()).nodes[0]?.mask.colour).toBe(
      true,
    );
  });

  it('never exempts a component definition, however icon-like', () => {
    // Auditing the library is the entire point; only instances may be exempted.
    const { nodes, parents } = vectorGroup(
      { width: 24, height: 24, name: 'icon/search', type: 'COMPONENT' },
      3,
    );
    const report = runExclusionPipeline(snapshot(nodes, parents), settings());
    expect(report.nodes[0]?.mask.layout).toBe(true);
    expect(report.nodes[0]?.reasons).toContain('component-definition');
  });

  it('keeps an explicitly selected node eligible under selection scope', () => {
    // If a user selects an icon and scans the selection, they expect findings.
    const { nodes, parents } = vectorGroup({ width: 24, height: 24, name: 'icon/x' }, 3);
    const report = runExclusionPipeline(snapshot(nodes, parents), settings(), {
      isSelectionScope: true,
    });
    expect(report.nodes[0]?.mask.layout).toBe(true);
    expect(report.nodes[0]?.reasons).toContain('explicit-selection');
  });

  it('forceIncludePatterns overrides even a hidden exclusion', () => {
    const report = runExclusionPipeline(
      snapshot([node({ name: 'keep/me', effectivelyHidden: true, width: 0 })]),
      settings({
        ignoreHiddenLayers: true,
        heuristics: {
          ...DEFAULT_PROJECT_SETTINGS.exclusions.heuristics,
          forceIncludePatterns: ['keep/*'],
        },
      }),
    );
    // The user's own instruction, applied last and winning outright.
    expect(report.nodes[0]?.included).toBe(true);
    expect(report.nodes[0]?.reasons).toEqual(['force-included']);
  });
});

describe('eligibleNodes', () => {
  it('counts per category, so an icon lowers some denominators and not others', () => {
    const { nodes, parents } = vectorGroup({ width: 24, height: 24, name: 'icon/search' }, 3);
    const report = runExclusionPipeline(snapshot(nodes, parents), settings());

    // The group is the icon; its three paths are 8×8 vectors that also classify.
    // Colour and variable both keep every node; layout, spacing and typography lose them.
    expect(report.eligibleNodes.colour).toBeGreaterThan(report.eligibleNodes.layout);
    expect(report.eligibleNodes.layout).toBe(report.eligibleNodes.spacing);
    // Variable counts *slots*, so it tracks the three painted vectors rather than the
    // four eligible nodes — the group carries no bindable position at all.
    expect(report.eligibleNodes.variable).toBe(3);
  });

  /**
   * **Variable is the one category counted in slots** — `HEALTH_SCORE.md` §4,
   * decision D5.
   *
   * "A single frame may expose a dozen bindable properties, and counting it once would
   * make variable density wildly overstated." Two bare text nodes expose none, so the
   * honest count is zero — not two.
   */
  it('counts nodes for five categories and bindable slots for the sixth', () => {
    const report = runExclusionPipeline(
      snapshot([node({ type: 'TEXT' }), node({ type: 'TEXT', id: 'b' })]),
      settings({
        heuristics: { ...DEFAULT_PROJECT_SETTINGS.exclusions.heuristics, enabled: false },
      }),
    );
    expect(report.eligibleNodes).toEqual({
      colour: 2,
      typography: 2,
      layout: 2,
      spacing: 2,
      component: 2,
      variable: 0,
    });
  });

  it('counts every bindable position on a frame, not the frame', () => {
    const frame = node({
      type: 'FRAME',
      fills: [{ kind: 'solid', visible: true, opacity: 1, colour: { r: 1, g: 0, b: 0, a: 1 } }],
      autoLayout: {
        mode: 'HORIZONTAL',
        wrap: false,
        itemSpacing: 8,
        counterAxisSpacing: null,
        paddingTop: 8,
        paddingRight: 8,
        paddingBottom: 8,
        paddingLeft: 8,
        primaryAxisSizing: 'AUTO',
        counterAxisSizing: 'FIXED',
      },
      corners: { uniform: 4, topLeft: 4, topRight: 4, bottomRight: 4, bottomLeft: 4 },
    });

    const report = runExclusionPipeline(
      snapshot([frame]),
      settings({
        heuristics: { ...DEFAULT_PROJECT_SETTINGS.exclusions.heuristics, enabled: false },
      }),
    );

    // 1 fill + gap + 4 padding + 4 corners.
    expect(report.eligibleNodes.variable).toBe(10);
    expect(report.eligibleNodes.colour).toBe(1);
  });

  /**
   * **A slot nobody can inspect must not count as healthy.**
   *
   * Including it would raise the denominator without ever being able to raise the
   * numerator, which is arithmetic that turns an unreadable file into a good one.
   */
  it('leaves uninspectable slots out of the denominator', () => {
    const mixed = node({
      type: 'TEXT',
      text: {
        length: 5,
        fontFamily: null,
        fontStyle: null,
        fontSize: null,
        lineHeight: null,
        letterSpacing: null,
        textAlignHorizontal: 'LEFT',
        textCase: null,
        textDecoration: null,
        paragraphSpacing: 0,
        paragraphIndent: 0,
        hasMixedStyling: true,
      },
    });

    const report = runExclusionPipeline(
      snapshot([mixed]),
      settings({
        heuristics: { ...DEFAULT_PROJECT_SETTINGS.exclusions.heuristics, enabled: false },
      }),
    );

    expect(report.eligibleNodes.variable).toBe(0);
    expect(report.eligibleNodes.typography).toBe(1);
  });

  it('reports counts per reason for the UI’s disclosure', () => {
    const report = runExclusionPipeline(
      snapshot([node({ width: 0 }), node({ id: 'b', width: 0 }), node({ id: 'c' })]),
      settings(),
    );
    expect(report.excludedByReason['zero-area']).toBe(2);
  });

  it('is re-runnable with different settings and no re-scan', () => {
    // The reason the pipeline is pure and separate: toggling a setting recomputes
    // denominators over an array we already hold rather than costing a traversal.
    const file = snapshot([node({ locked: true }), node({ id: 'b' })]);
    expect(runExclusionPipeline(file, settings()).eligibleNodes.colour).toBe(2);
    expect(
      runExclusionPipeline(file, settings({ ignoreLockedLayers: true })).eligibleNodes.colour,
    ).toBe(1);
  });

  it('produces a report parallel to the snapshot', () => {
    const file = snapshot([node(), node({ id: 'b' }), node({ id: 'c' })]);
    expect(runExclusionPipeline(file, settings()).nodes).toHaveLength(file.nodes.length);
  });

  it('handles an empty snapshot', () => {
    const report = runExclusionPipeline(snapshot([]), settings());
    expect(report.nodes).toEqual([]);
    expect(report.eligibleNodes.colour).toBe(0);
  });
});

describe('heuristics disabled', () => {
  it('classifies nothing when exclusions.heuristics.enabled is false', () => {
    const { nodes, parents } = vectorGroup({ width: 24, height: 24, name: 'icon/search' }, 3);
    const report = runExclusionPipeline(
      snapshot(nodes, parents),
      settings({
        heuristics: { ...DEFAULT_PROJECT_SETTINGS.exclusions.heuristics, enabled: false },
      }),
    );
    expect(report.nodes[0]?.mask.layout).toBe(true);
    expect(report.nodes[0]?.reasons).not.toContain('icon');
  });
});

describe('§9.3 clipped out', () => {
  /**
   * A clipping frame at (0,0)–(100,100), one child. The child's box is the variable
   * under test; everything else is held constant.
   */
  function clipped(child: Partial<NodeSnapshot>, clipper: Partial<NodeSnapshot> = {}) {
    const nodes = [
      node({
        id: 'clip',
        clipsContent: true,
        absoluteBoundingBox: box(0, 0, 100, 100),
        childCount: 1,
        ...clipper,
      }),
      node({ id: 'child', depth: 1, ...child }),
    ];
    return snapshot(nodes, [NO_PARENT, 0]);
  }

  const childOf = (file: FileSnapshot, over: Partial<ProjectSettings['exclusions']> = {}) =>
    runExclusionPipeline(file, settings(over)).nodes[1];

  it('excludes a node parked entirely outside its clipping ancestor', () => {
    const report = childOf(clipped({ absoluteBoundingBox: box(4000, 0) }));
    expect(report?.included).toBe(false);
    expect(report?.reasons).toContain('clipped-out');
  });

  it('keeps a node that overlaps the clip even partially', () => {
    // Half-visible content still renders, and a designer looking at the file can see
    // it. Excluding it would drop a finding the user can point at on screen.
    const report = childOf(clipped({ absoluteBoundingBox: box(80, 80) }));
    expect(report?.included).toBe(true);
    expect(report?.reasons).not.toContain('clipped-out');
  });

  it('keeps a node fully inside the clip', () => {
    expect(childOf(clipped({ absoluteBoundingBox: box(10, 10) }))?.included).toBe(true);
  });

  it('treats edge-to-edge adjacency as outside', () => {
    // The clip is 0–100; a box starting at exactly 100 shares an edge and no area.
    const report = childOf(clipped({ absoluteBoundingBox: box(100, 0) }));
    expect(report?.reasons).toContain('clipped-out');
  });

  it('keeps a node whose own bounds were never collected', () => {
    // The decisive case. `absoluteBoundingBox` is optional, so a snapshot from an
    // older collector has none — and "cannot tell" must never read as "outside".
    expect(childOf(clipped({}))?.included).toBe(true);
  });

  it('keeps a node when the clipping ancestor has no readable bounds', () => {
    const file = clipped({ absoluteBoundingBox: box(4000, 0) }, { absoluteBoundingBox: null });
    expect(childOf(file)?.included).toBe(true);
  });

  it('ignores an ancestor that does not clip', () => {
    const file = clipped({ absoluteBoundingBox: box(4000, 0) }, { clipsContent: false });
    expect(childOf(file)?.included).toBe(true);
  });

  it('respects the nearest clipping ancestor only', () => {
    // Outer clips tightly and would exclude the leaf; inner is generous and is the
    // one that governs. Walking past the nearest clipper would invert the answer.
    const nodes = [
      node({ id: 'outer', clipsContent: true, absoluteBoundingBox: box(0, 0, 100, 100) }),
      node({
        id: 'inner',
        depth: 1,
        clipsContent: true,
        absoluteBoundingBox: box(0, 0, 9000, 9000),
      }),
      node({ id: 'leaf', depth: 2, absoluteBoundingBox: box(4000, 0) }),
    ];
    const report = runExclusionPipeline(snapshot(nodes, [NO_PARENT, 0, 1]), settings());
    expect(report.nodes[2]?.included).toBe(true);
  });

  it('is off when excludeClippedOut is false', () => {
    const file = clipped({ absoluteBoundingBox: box(4000, 0) });
    expect(childOf(file, { excludeClippedOut: false })?.included).toBe(true);
  });

  /**
   * §9.3 caps the ancestor walk at **12 levels**. Both sides of the cap are asserted:
   * a cap that is never reached and a cap that is off by one look identical if only
   * the excluding case is tested.
   *
   * A straight chain — clipping frame at the root, plain frames between, the leaf
   * parked far outside — with the clipper exactly `levels` above the leaf.
   */
  function chainWithClipperAt(levels: number): FileSnapshot {
    const nodes: NodeSnapshot[] = [
      node({ id: 'clip', clipsContent: true, absoluteBoundingBox: box(0, 0, 100, 100) }),
    ];
    const parents: number[] = [NO_PARENT];

    for (let i = 1; i < levels; i += 1) {
      nodes.push(node({ id: `mid-${String(i)}`, depth: i, absoluteBoundingBox: box(10, 10) }));
      parents.push(i - 1);
    }

    nodes.push(node({ id: 'leaf', depth: levels, absoluteBoundingBox: box(4000, 0) }));
    parents.push(levels - 1);

    return snapshot(nodes, parents);
  }

  const leafOf = (file: FileSnapshot) =>
    runExclusionPipeline(file, settings()).nodes[file.nodes.length - 1];

  it('finds a clipping ancestor exactly 12 levels up', () => {
    expect(leafOf(chainWithClipperAt(12))?.reasons).toContain('clipped-out');
  });

  it('gives up beyond 12 levels and treats the node as visible', () => {
    const report = leafOf(chainWithClipperAt(13));
    expect(report?.included).toBe(true);
    expect(report?.reasons).not.toContain('clipped-out');
  });
});

describe('§9.4 cover frame', () => {
  /** A cover frame with one child, plus an unrelated sibling frame. */
  function withCover(thumbnailNodeId: string | null | undefined) {
    const nodes = [
      node({ id: 'cover', name: 'Cover', childCount: 1 }),
      node({ id: 'inside', depth: 1 }),
      node({ id: 'other' }),
    ];
    return snapshot(nodes, [NO_PARENT, 0, NO_PARENT], {
      ...(thumbnailNodeId === undefined ? {} : { thumbnailNodeId }),
    });
  }

  it('exempts the thumbnail node', () => {
    const report = runExclusionPipeline(withCover('cover'), settings());
    expect(report.nodes[0]?.included).toBe(false);
    expect(report.nodes[0]?.reasons).toContain('cover-frame');
  });

  it('exempts everything inside the cover frame', () => {
    // A cover frame's contents are the same marketing artwork as the frame. Exempting
    // the frame while auditing its children would report the findings §9.4 suppresses.
    const report = runExclusionPipeline(withCover('cover'), settings());
    expect(report.nodes[1]?.included).toBe(false);
    expect(report.nodes[1]?.reasons).toContain('cover-frame');
  });

  it('leaves nodes outside the cover frame alone', () => {
    expect(runExclusionPipeline(withCover('cover'), settings()).nodes[2]?.included).toBe(true);
  });

  /**
   * These two lock in behaviour rather than prove a guard: no node id equals `null` or
   * `undefined`, so both pass with the early-out in `coverFrameSubtree` removed. Kept
   * deliberately, because the states are documented as distinct in `DATA_MODEL.md`
   * §9.2 and a future change that conflates them should fail here.
   */
  it('exempts nothing when the file uses the default thumbnail', () => {
    // `null` — read, and there is no cover frame to exempt.
    const report = runExclusionPipeline(withCover(null), settings());
    expect(report.nodes.every((n) => n.included)).toBe(true);
  });

  it('exempts nothing when the thumbnail was never collected', () => {
    // `undefined` — the field is optional, so an older snapshot has none. Nothing may
    // be exempted on the strength of a fact that was never gathered.
    const report = runExclusionPipeline(withCover(undefined), settings());
    expect(report.nodes.every((n) => n.included)).toBe(true);
  });

  it('is off when excludeCoverFrame is false', () => {
    const report = runExclusionPipeline(withCover('cover'), settings({ excludeCoverFrame: false }));
    expect(report.nodes.every((n) => n.included)).toBe(true);
  });

  it('exempts nothing when the thumbnail id matches no node', () => {
    const report = runExclusionPipeline(withCover('missing'), settings());
    expect(report.nodes.every((n) => n.included)).toBe(true);
  });
});
