import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PROJECT_SETTINGS,
  NO_PARENT,
  type FileSnapshot,
  type NodeSnapshot,
} from '../../types/index';
import { runExclusionPipeline } from '../exclusions/pipeline';
import { buildColourIndex, buildComponentIndex, colourKey, structuralSignature } from './index';

/**
 * The two indexes that keep `DSA-COL-002` and `DSA-CMP-001/002` out of quadratic
 * time — `ARCHITECTURE.md` §6.3.
 */
function node(over: Partial<NodeSnapshot> = {}): NodeSnapshot {
  return {
    id: 'n',
    name: 'Node',
    type: 'FRAME',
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

function snapshot(nodes: readonly NodeSnapshot[], parents?: readonly number[]): FileSnapshot {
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
    eligibleNodes: { colour: 0, typography: 0, layout: 0, spacing: 0, component: 0, variable: 0 },
    pages: [{ id: 'p', name: 'Page 1', nodeCount: nodes.length }],
    nodes,
    parentIndex: parents ?? nodes.map(() => NO_PARENT),
    localStyles: [],
    localVariables: [],
    variableCollections: [],
  };
}

const solid = (r: number, g = 0, b = 0, bound?: string) => ({
  kind: 'solid' as const,
  visible: true,
  opacity: 1,
  colour: { r, g, b, a: 1 },
  ...(bound === undefined ? {} : { boundVariableId: bound }),
});

const eligibilityFor = (file: FileSnapshot) =>
  runExclusionPipeline(file, {
    ...DEFAULT_PROJECT_SETTINGS,
    exclusions: {
      ...DEFAULT_PROJECT_SETTINGS.exclusions,
      heuristics: { ...DEFAULT_PROJECT_SETTINGS.exclusions.heuristics, enabled: false },
    },
  });

describe('colour index', () => {
  it('groups identical colours across nodes', () => {
    // §6.3: convert once per *distinct colour*, not per node. On 3,000 distinct
    // colours the pairwise CIEDE2000 cost is 4.5M evaluations; per node it is
    // orders of magnitude worse.
    const file = snapshot([
      node({ id: 'a', fills: [solid(1)] }),
      node({ id: 'b', fills: [solid(1)] }),
      node({ id: 'c', fills: [solid(0.5)] }),
    ]);
    const index = buildColourIndex(file, eligibilityFor(file));

    expect(index.colours.size).toBe(2);
    expect(index.occurrences.get(colourKey({ r: 1, g: 0, b: 0, a: 1 }))).toHaveLength(2);
  });

  it('does not merge near-equal colours', () => {
    // DSA-COL-002 exists to find colours that are close but not equal. Pre-merging
    // them here would destroy the finding it is built to make.
    const file = snapshot([
      node({ id: 'a', fills: [solid(0.1)] }),
      node({ id: 'b', fills: [solid(0.105)] }),
    ]);
    expect(buildColourIndex(file, eligibilityFor(file)).colours.size).toBe(2);
  });

  it('merges colours differing only in the fourth decimal place', () => {
    // Figma stores 0–1 floats; keying on the raw value would split one swatch into
    // several groups on rounding noise and report duplicates that are not there.
    const file = snapshot([
      node({ id: 'a', fills: [solid(0.10001)] }),
      node({ id: 'b', fills: [solid(0.10002)] }),
    ]);
    expect(buildColourIndex(file, eligibilityFor(file)).colours.size).toBe(1);
  });

  it('records fills and strokes separately, with the applied style', () => {
    const file = snapshot([
      node({
        id: 'a',
        fills: [solid(1)],
        strokes: [solid(1)],
        styles: { fill: 'S:1', stroke: 'S:2', text: null, effect: null, grid: null },
      }),
    ]);
    const occurrences = buildColourIndex(file, eligibilityFor(file)).occurrences.get(
      colourKey({ r: 1, g: 0, b: 0, a: 1 }),
    );

    expect(occurrences?.map((o) => [o.on, o.styleId])).toEqual([
      ['fill', 'S:1'],
      ['stroke', 'S:2'],
    ]);
  });

  it('marks an already-bound paint', () => {
    const file = snapshot([node({ fills: [solid(1, 0, 0, 'V:1')] })]);
    const index = buildColourIndex(file, eligibilityFor(file));
    expect(index.occurrences.get(colourKey({ r: 1, g: 0, b: 0, a: 1 }))?.[0]?.bound).toBe(true);
  });

  it('skips gradients, invisible paints and colourless paints', () => {
    const file = snapshot([
      node({ id: 'a', fills: [{ kind: 'gradient', visible: true, opacity: 1 }] }),
      node({ id: 'b', fills: [{ ...solid(1), visible: false }] }),
    ]);
    expect(buildColourIndex(file, eligibilityFor(file)).colours.size).toBe(0);
  });

  /**
   * Eligibility is applied in the index, not by the rule. If the index carried
   * illustration fills, DSA-COL-001 and DSA-COL-002 would report them however
   * carefully the rule filtered afterwards — one illustration can hold more
   * distinct fills than an entire product UI.
   */
  it('excludes colours from nodes the colour category may not judge', () => {
    const file = snapshot([
      node({ id: 'kept', fills: [solid(1)] }),
      node({ id: 'hidden', effectivelyHidden: true, fills: [solid(0.5)] }),
    ]);
    const eligibility = runExclusionPipeline(file, DEFAULT_PROJECT_SETTINGS);

    const index = buildColourIndex(file, eligibility);
    expect(index.colours.size).toBe(1);
    expect(index.colours.has(colourKey({ r: 1, g: 0, b: 0, a: 1 }))).toBe(true);
  });

  it('handles an empty snapshot', () => {
    const file = snapshot([]);
    expect(buildColourIndex(file, eligibilityFor(file)).colours.size).toBe(0);
  });
});

describe('component index', () => {
  /** A component root with `paths` vector children. */
  function component(id: string, paths: number, width = 40, height = 40) {
    const root = node({ id, type: 'COMPONENT', width, height, childCount: paths });
    const children = Array.from({ length: paths }, (_, i) =>
      node({ id: `${id}-c${String(i)}`, type: 'VECTOR', depth: 1 }),
    );
    return { root, children };
  }

  it('buckets two structurally identical components together', () => {
    // The pre-filter that turns 12M subtree comparisons into a handful.
    const a = component('a', 3);
    const b = component('b', 3);
    const nodes = [a.root, ...a.children, b.root, ...b.children];
    const parents = [NO_PARENT, 0, 0, 0, NO_PARENT, 4, 4, 4];

    const index = buildComponentIndex(snapshot(nodes, parents));
    const signature = index.signatures.get(0);
    expect(index.signatures.get(4)).toBe(signature);
    expect(index.buckets.get(signature ?? '')).toEqual([0, 4]);
  });

  it('separates components of different shape', () => {
    const a = component('a', 2);
    const b = component('b', 9);
    const nodes = [a.root, ...a.children, b.root, ...b.children];
    const parents = [NO_PARENT, 0, 0, NO_PARENT, ...b.children.map(() => 3)];

    const index = buildComponentIndex(snapshot(nodes, parents));
    expect(index.signatures.get(0)).not.toBe(index.signatures.get(3));
  });

  /**
   * The pre-filter must never separate two things that *are* similar, because
   * anything it separates is never compared. Grouping dissimilar things costs a
   * comparison; splitting similar ones loses the finding, silently.
   */
  it('tolerates a small size difference', () => {
    const a = component('a', 3, 40, 40);
    const b = component('b', 3, 41, 41);
    const nodes = [a.root, ...a.children, b.root, ...b.children];
    const parents = [NO_PARENT, 0, 0, 0, NO_PARENT, 4, 4, 4];

    const index = buildComponentIndex(snapshot(nodes, parents));
    expect(index.signatures.get(0)).toBe(index.signatures.get(4));
  });

  it('ignores child order', () => {
    // Moving an icon from the left of a button to the right does not make it a
    // different component, so order must not split the bucket.
    const left = [
      node({ id: 'l', type: 'COMPONENT', childCount: 2, width: 40, height: 40 }),
      node({ id: 'l1', type: 'VECTOR', depth: 1 }),
      node({ id: 'l2', type: 'TEXT', depth: 1 }),
    ];
    const right = [
      node({ id: 'r', type: 'COMPONENT', childCount: 2, width: 40, height: 40 }),
      node({ id: 'r1', type: 'TEXT', depth: 1 }),
      node({ id: 'r2', type: 'VECTOR', depth: 1 }),
    ];
    const index = buildComponentIndex(
      snapshot([...left, ...right], [NO_PARENT, 0, 0, NO_PARENT, 3, 3]),
    );
    expect(index.signatures.get(0)).toBe(index.signatures.get(3));
  });

  it('separates a chip from a page', () => {
    const chip = component('chip', 2, 80, 32);
    const page = component('page', 2, 1440, 900);
    const index = buildComponentIndex(
      snapshot(
        [chip.root, ...chip.children, page.root, ...page.children],
        [NO_PARENT, 0, 0, NO_PARENT, 3, 3],
      ),
    );
    expect(index.signatures.get(0)).not.toBe(index.signatures.get(3));
  });

  it('groups instances by their main component — DSA-CMP-003', () => {
    const main = {
      mainComponentId: 'M:1',
      mainComponentResolution: 'resolved' as const,
      isRemote: false,
      overrideCount: 0,
      isVariant: false,
      hasDescription: false,
    };
    const file = snapshot([
      node({ id: 'i1', type: 'INSTANCE', component: main }),
      node({ id: 'i2', type: 'INSTANCE', component: main }),
      node({ id: 'i3', type: 'INSTANCE', component: { ...main, mainComponentId: 'M:2' } }),
    ]);

    const index = buildComponentIndex(file);
    expect(index.instancesByMain.get('M:1')).toEqual([0, 1]);
    expect(index.instancesByMain.get('M:2')).toEqual([2]);
  });

  it('ignores a detached instance with no readable main component', () => {
    const file = snapshot([
      node({
        type: 'INSTANCE',
        component: {
          mainComponentId: null,
          mainComponentResolution: 'resolved',
          isRemote: false,
          overrideCount: 0,
          isVariant: false,
          hasDescription: false,
        },
      }),
    ]);
    expect(buildComponentIndex(file).instancesByMain.size).toBe(0);
  });

  it('signs only component-ish roots, not every node', () => {
    // Holding a descendant array for all 250,000 nodes is the memory §6.4 warns
    // about, and only component-ish nodes are ever asked about.
    const file = snapshot(
      [
        node({ id: 'root', type: 'COMPONENT', childCount: 1 }),
        node({ id: 'txt', type: 'TEXT', depth: 1 }),
      ],
      [NO_PARENT, 0],
    );
    const index = buildComponentIndex(file);
    expect([...index.signatures.keys()]).toEqual([0]);
  });

  it('produces a stable signature for the same input', () => {
    const file = snapshot(
      [node({ type: 'COMPONENT', childCount: 1 }), node({ id: 'c', type: 'VECTOR', depth: 1 })],
      [NO_PARENT, 0],
    );
    expect(structuralSignature(file, 0, [1])).toBe(structuralSignature(file, 0, [1]));
  });

  it('handles an empty snapshot', () => {
    expect(buildComponentIndex(snapshot([])).buckets.size).toBe(0);
  });
});
