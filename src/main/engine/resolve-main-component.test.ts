import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_PROJECT_SETTINGS } from '../../types/index';
import { analyse } from '../../analysis/index';
import { createResolver, RESOLUTION_CONCURRENCY } from './resolve-main-component';
import { walk } from './walk';
import type { CollectableNode, WalkablePage } from './walk-types';

/**
 * The `dynamic-page` production failure — 12 August 2026.
 *
 * A real Community design system terminated the entire audit with
 * `in get_mainComponent: Cannot call with documentAccess: dynamic-page`. Our own test
 * file scanned perfectly, because it contained no instances.
 *
 * These reproduce the failure *class*, not the message: one unresolvable resource must
 * degrade locally and leave the rest of the audit intact.
 */

function instance(
  id: string,
  main: (() => Promise<{ id?: unknown } | null>) | null,
): CollectableNode {
  return {
    id,
    name: `Instance ${id}`,
    type: 'INSTANCE',
    visible: true,
    width: 100,
    height: 40,
    ...(main === null ? {} : { getMainComponentAsync: main }),
  };
}

const page = (children: readonly CollectableNode[]): readonly WalkablePage[] => [
  { id: 'p1', name: 'Page 1', children },
];

async function collect(children: readonly CollectableNode[], resolver = createResolver()) {
  return walk(
    { fileName: 'Test', pages: () => Promise.resolve(page(children)) },
    { scope: { kind: 'file' }, resolveMainComponents: resolver },
  );
}

const componentOf = (snapshot: Awaited<ReturnType<typeof collect>>, index: number) =>
  snapshot.nodes[index]?.component;

describe('the node that used to crash the scan', () => {
  it('resolves a local instance', async () => {
    const snapshot = await collect([instance('1:1', () => Promise.resolve({ id: 'C:100' }))]);

    expect(componentOf(snapshot, 0)).toMatchObject({
      mainComponentId: 'C:100',
      mainComponentResolution: 'resolved',
    });
  });

  it('records a deleted main component as missing, and keeps going', async () => {
    const snapshot = await collect([
      instance('1:1', () => Promise.resolve(null)),
      instance('1:2', () => Promise.resolve({ id: 'C:200' })),
    ]);

    expect(componentOf(snapshot, 0)?.mainComponentResolution).toBe('missing');
    expect(componentOf(snapshot, 1)?.mainComponentResolution).toBe('resolved');
    expect(snapshot.nodes).toHaveLength(2);
  });

  it('records a rejection as error, and the scan still completes', async () => {
    // The exact production shape: the API rejects on one node.
    const snapshot = await collect([
      instance('1:1', () => Promise.reject(new Error('Cannot call with documentAccess'))),
      instance('1:2', () => Promise.resolve({ id: 'C:200' })),
    ]);

    expect(componentOf(snapshot, 0)?.mainComponentResolution).toBe('error');
    expect(componentOf(snapshot, 1)?.mainComponentResolution).toBe('resolved');
    expect(snapshot.stats.truncated).toBe(false);
  });

  it('never turns a failure into a missing component', async () => {
    // The invariant the whole fix exists for. `DSA-CMP-001` reports probable detached
    // instances; if a rejection read as `'missing'`, an unreadable component would
    // become evidence of a design-system violation on every affected node.
    const snapshot = await collect([instance('1:1', () => Promise.reject(new Error('nope')))]);
    expect(componentOf(snapshot, 0)?.mainComponentResolution).not.toBe('missing');
  });

  it('leaves an instance unresolved when no resolver is supplied', async () => {
    const snapshot = await walk(
      { fileName: 'T', pages: () => Promise.resolve(page([instance('1:1', null)])) },
      { scope: { kind: 'file' } },
    );

    // Truthful rather than degraded: nothing looked, so nothing is claimed.
    expect(componentOf(snapshot, 0)?.mainComponentResolution).toBe('unresolved');
  });

  it('leaves an instance unresolved when the node has no async API', async () => {
    const snapshot = await collect([instance('1:1', null)]);
    expect(componentOf(snapshot, 0)?.mainComponentResolution).toBe('unresolved');
  });

  it('does not mark non-instances', async () => {
    const snapshot = await collect([
      { id: 'c1', name: 'C', type: 'COMPONENT', visible: true, width: 10, height: 10 },
    ]);
    expect(componentOf(snapshot, 0)?.mainComponentResolution).toBe('not-applicable');
  });
});

describe('resolution is bounded and cached', () => {
  it('asks once per instance, however many times it appears', async () => {
    const lookup = vi.fn(() => Promise.resolve({ id: 'C:1' }));
    const resolver = createResolver();

    await resolver.resolve([{ id: 'same', getMainComponentAsync: lookup }]);
    await resolver.resolve([{ id: 'same', getMainComponentAsync: lookup }]);

    expect(lookup).toHaveBeenCalledTimes(1);
  });

  it('caches a rejection as a settled result, not as a poisoned promise', async () => {
    const lookup = vi.fn(() => Promise.reject(new Error('boom')));
    const resolver = createResolver();

    const first = await resolver.resolve([{ id: 'x', getMainComponentAsync: lookup }]);
    const second = await resolver.resolve([{ id: 'x', getMainComponentAsync: lookup }]);

    // Storing the Promise would surface an unhandled rejection at an unrelated await
    // much later. Storing the settled result keeps the failure inert.
    expect(first[0]?.resolution).toBe('error');
    expect(second[0]?.resolution).toBe('error');
    expect(lookup).toHaveBeenCalledTimes(1);
  });

  it('does not leak between scans', async () => {
    // Each scan builds its own resolver, so a component deleted between two scans
    // cannot report as present in the second.
    const one = createResolver();
    const two = createResolver();
    const lookup = vi.fn(() => Promise.resolve({ id: 'C:1' }));

    await one.resolve([{ id: 'x', getMainComponentAsync: lookup }]);
    await two.resolve([{ id: 'x', getMainComponentAsync: lookup }]);

    expect(lookup).toHaveBeenCalledTimes(2);
  });

  it('never runs more than the concurrency limit at once', async () => {
    let live = 0;
    let peak = 0;

    const resolver = createResolver();
    const instances = Array.from({ length: 200 }, (_, i) => ({
      id: `n${String(i)}`,
      getMainComponentAsync: async () => {
        live += 1;
        peak = Math.max(peak, live);
        await Promise.resolve();
        live -= 1;
        return { id: 'C:1' };
      },
    }));

    await resolver.resolve(instances);

    // Firing several thousand lookups at Figma's scheduler at once is the resource
    // pressure that turns a slow scan into an unresponsive editor.
    expect(peak).toBeLessThanOrEqual(RESOLUTION_CONCURRENCY);
  });

  it('returns results in input order regardless of completion order', async () => {
    // Determinism must not depend on which lookup happened to finish first.
    const resolver = createResolver();
    const instances = [
      { id: 'slow', getMainComponentAsync: () => delay(4).then(() => ({ id: 'C:slow' })) },
      { id: 'fast', getMainComponentAsync: () => Promise.resolve({ id: 'C:fast' }) },
    ];

    const results = await resolver.resolve(instances);
    expect(results.map((r) => r.mainComponentId)).toEqual(['C:slow', 'C:fast']);
  });

  it('is deterministic across identical runs', async () => {
    const build = () => [
      instance('1:1', () => Promise.resolve({ id: 'C:1' })),
      instance('1:2', () => Promise.reject(new Error('x'))),
      instance('1:3', () => Promise.resolve(null)),
    ];

    const first = await collect(build());
    const second = await collect(build());

    expect(first.nodes.map((n) => n.component?.mainComponentResolution)).toEqual(
      second.nodes.map((n) => n.component?.mainComponentResolution),
    );
  });
});

describe('one analyser failing does not lose the others', () => {
  it('records the failure and still returns a scored report', () => {
    // The error boundary in `analysis/report.ts`. An eligibility report whose `nodes`
    // accessor throws is the smallest faithful stand-in for a malformed input reaching
    // an analyser — and it throws on *access*, so the analyser is genuinely mid-flight
    // rather than rejected at the door.
    const exploding = {
      get nodes(): never {
        throw new Error('malformed eligibility');
      },
      eligibleNodes: { colour: 0, typography: 0, layout: 0, spacing: 0, component: 0, variable: 0 },
      excludedByReason: {},
    } as unknown as NonNullable<Parameters<typeof analyse>[1]['eligibility']>;

    const result = analyse(snapshotWithOneNode(), {
      project: DEFAULT_PROJECT_SETTINGS,
      performance: {
        maxNodes: 1,
        chunkSize: 1,
        scanTimeoutMs: 1,
        maxOccurrenceDetails: 1,
        deepScanInstances: false,
      },
      eligibility: exploding,
    });

    // All three registered analysers hit the same malformed input, and each is
    // isolated independently — which is the property the boundary exists to provide.
    // The list grows with every milestone; that it grows is the point.
    expect(result.failures.map((f) => f.analyser)).toEqual([
      'colour',
      'typography',
      'spacing',
      'layout',
      'component',
      'variable',
    ]);
    expect(result.failures[0]?.message).toContain('malformed eligibility');

    // A complete report rather than a thrown scan — and crucially **not** a healthy
    // one. A crashed analyser must never improve the score by disappearing into a
    // perfect category.
    expect(result.summary.score.overall).toBeNull();
    expect(result.summary.score.grade).toBeNull();
    expect(result.summary.score.categories.find((c) => c.category === 'colour')?.status).toBe(
      'failed',
    );
    // One per registered analyser — five at M8. A crashed analyser must never
    // improve the score by disappearing into a perfect category.
    expect(result.summary.score.coverage.failed).toBe(6);
    expect(result.summary.issues).toEqual([]);
  });
});

// ── helpers ────────────────────────────────────────────────────────────────

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * One node, so an analyser actually reaches the eligibility report.
 *
 * An empty snapshot never enters the per-node loop, so a throwing accessor is never
 * touched — the first version of this test passed without exercising the boundary at
 * all, which is the failure mode a test for an error path is most prone to.
 */
function snapshotWithOneNode() {
  const base = emptySnapshot();
  return {
    ...base,
    stats: { ...base.stats, nodesVisited: 1 },
    nodes: [
      {
        id: '1:1',
        name: 'Frame',
        type: 'FRAME',
        pageIndex: 0,
        depth: 0,
        visible: true,
        effectivelyHidden: false,
        locked: false,
        opacity: 1,
        effectiveOpacity: 1,
        width: 10,
        height: 10,
        fills: [],
        strokes: [],
        strokeWeights: null,
        corners: null,
        styles: { fill: null, stroke: null, text: null, effect: null, grid: null },
        boundVariables: {
          byField: {},
          cornerRadiusFullyBound: false,
          strokeWeightFullyBound: false,
        },
        autoLayout: null,
        text: null,
        component: null,
        insideInstance: false,
        childCount: 0,
      },
    ],
    parentIndex: [-1],
    pages: [{ id: 'p', name: 'Page 1', nodeCount: 1 }],
  };
}

function emptySnapshot() {
  return {
    schemaVersion: 1 as const,
    capturedAt: '2026-08-12T00:00:00.000Z',
    scope: { kind: 'file' } as const,
    fileName: 'Empty',
    stats: {
      nodesVisited: 0,
      pagesScanned: 0,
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
    pages: [],
    nodes: [],
    parentIndex: [],
    localStyles: [],
    localVariables: [],
    variableCollections: [],
  };
}
