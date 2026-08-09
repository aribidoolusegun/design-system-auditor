import { describe, expect, it } from 'vitest';
import { runExclusionPipeline } from '../src/analysis/index';
import {
  createCancellation,
  createScanSession,
  walk,
  type WalkablePage,
} from '../src/main/engine/index';
import { DEFAULT_PROJECT_SETTINGS, type FileSnapshot } from '../src/types/index';
import { recordSnapshot } from '../src/main/recorder';
import { countNodes, syntheticPages } from './synthetic';

/**
 * The whole collection path, end to end, with nothing stubbed but Figma itself — M2.4.
 *
 * The unit suites each verify one module against injected collaborators. This one
 * checks that the real walk, the real collectors, the real exclusion pipeline and the
 * real recorder compose: every module can be individually correct and still disagree
 * about, say, who owns `eligibleNodes`.
 *
 * It also pins the synthetic generator. The benchmark's numbers are only meaningful if
 * the tree it measures is the shape it claims to be, and a generator that silently
 * stopped producing icons would make the classifier look free.
 */

const pages = (nodes: number, pageCount = 3): readonly WalkablePage[] =>
  syntheticPages({ nodes, pages: pageCount });

async function collect(
  input: readonly WalkablePage[],
  options: Parameters<typeof walk>[1] = { scope: { kind: 'file' } },
): Promise<FileSnapshot> {
  return walk({ fileName: 'Synthetic', pages: () => Promise.resolve(input) }, options);
}

describe('the synthetic generator', () => {
  it('is deterministic for a given seed', () => {
    expect(JSON.stringify(pages(2_000))).toBe(JSON.stringify(pages(2_000)));
  });

  it('differs between seeds', () => {
    const a = syntheticPages({ nodes: 2_000, pages: 3, seed: 1 });
    const b = syntheticPages({ nodes: 2_000, pages: 3, seed: 2 });
    expect(JSON.stringify(a)).not.toBe(JSON.stringify(b));
  });

  it('respects the node target', () => {
    // "Approximately", by contract — subtrees are built whole — but it must never
    // exceed the target, or a 50,000-node benchmark is silently measuring 60,000.
    const built = countNodes(pages(10_000));
    expect(built).toBeLessThanOrEqual(10_000);
    expect(built).toBeGreaterThan(9_000);
  });

  it('spreads across the requested pages', () => {
    const built = pages(6_000, 3);
    expect(built).toHaveLength(3);
    for (const page of built) expect(page.children.length).toBeGreaterThan(0);
  });

  it('produces a tree deep enough to need the explicit stack', async () => {
    // `walk` is iterative rather than recursive because deep nesting is common in real
    // files. A flat generator would leave that decision untested.
    const snapshot = await collect(pages(5_000));
    const deepest = Math.max(...snapshot.nodes.map((n) => n.depth));
    expect(deepest).toBeGreaterThanOrEqual(4);
  });

  it('produces the node variety the benchmark claims', async () => {
    const snapshot = await collect(pages(5_000));
    const types = new Set(snapshot.nodes.map((n) => n.type));

    // Each of these exercises a different collector path and a different rule family.
    // Losing one would make the benchmark cheaper and less meaningful at once.
    expect(types).toContain('FRAME');
    expect(types).toContain('TEXT');
    expect(types).toContain('VECTOR');
    expect(types).toContain('GROUP');
    expect(types).toContain('INSTANCE');
  });

  it('produces Auto Layout, fills, text and bound variables', async () => {
    const snapshot = await collect(pages(5_000));

    expect(snapshot.nodes.some((n) => n.autoLayout !== null)).toBe(true);
    expect(snapshot.nodes.some((n) => n.fills.length > 0)).toBe(true);
    expect(snapshot.nodes.some((n) => n.text !== null)).toBe(true);
    expect(snapshot.nodes.some((n) => Object.keys(n.boundVariables.byField).length > 0)).toBe(true);
  });

  it('produces subtrees the classifier actually classifies', async () => {
    // The positive path. If nothing classifies, the benchmark measures §4's gate and
    // stops — which would report the classifier as nearly free.
    const snapshot = await collect(pages(5_000));
    const report = runExclusionPipeline(snapshot, DEFAULT_PROJECT_SETTINGS);

    expect(report.excludedByReason.icon ?? 0).toBeGreaterThan(0);
  });
});

describe('collection composes with analysis', () => {
  it('holds parentIndex[i] < i across a large synthetic tree', async () => {
    // The invariant every backwards pass in `analysis/` depends on. Asserted here on a
    // realistically shaped tree rather than only on hand-built fixtures — a break
    // surfaces as an infinite loop in an analyser, not as a wrong number.
    const snapshot = await collect(pages(20_000));

    for (const [index, parent] of snapshot.parentIndex.entries()) {
      expect(parent).toBeLessThan(index);
    }
  });

  it('reaches every node from a page root by following parentIndex', async () => {
    const snapshot = await collect(pages(5_000));

    for (const [index] of snapshot.nodes.entries()) {
      let cursor = index;
      let steps = 0;
      while (cursor !== -1 && steps < 100) {
        cursor = snapshot.parentIndex[cursor] ?? -1;
        steps += 1;
      }
      // Terminates without a visited set, which is the property `parentIndex[i] < i`
      // buys and the reason no ancestry walk in `analysis/` carries one.
      expect(cursor).toBe(-1);
    }
  });

  it('gives the session the pipeline denominators, not the walk placeholder', async () => {
    const input = pages(3_000);
    const result = await createScanSession().run({
      scope: { kind: 'file' },
      settings: DEFAULT_PROJECT_SETTINGS,
      run: () => collect(input),
    });

    const direct = runExclusionPipeline(await collect(input), DEFAULT_PROJECT_SETTINGS);
    expect(result.snapshot.eligibleNodes).toEqual(direct.eligibleNodes);
  });

  it('exempts icons from layout while keeping them eligible for colour', async () => {
    // `IGNORE_HEURISTICS.md` §1 on a realistic tree: exemption is per category, never
    // binary. An icon that lost colour eligibility would cost the highest-value check
    // in the product.
    const snapshot = await collect(pages(5_000));
    const report = runExclusionPipeline(snapshot, DEFAULT_PROJECT_SETTINGS);

    const icons = report.nodes.filter((n) => n.reasons.includes('icon'));
    expect(icons.length).toBeGreaterThan(0);
    for (const icon of icons) {
      expect(icon.mask.layout).toBe(false);
      expect(icon.mask.colour).toBe(true);
    }
  });
});

describe('stopping', () => {
  it('stops at the node ceiling and says so', async () => {
    const snapshot = await collect(pages(10_000), {
      scope: { kind: 'file' },
      limits: { maxNodes: 500 },
    });

    expect(snapshot.stats.truncated).toBe(true);
    expect(snapshot.stats.truncatedReason).toBe('max-nodes');
    expect(snapshot.nodes.length).toBeLessThanOrEqual(500 + 1);
  });

  it('returns a partial snapshot when cancelled mid-traversal', async () => {
    const controller = createCancellation();
    let chunks = 0;

    const snapshot = await collect(pages(20_000), {
      scope: { kind: 'file' },
      limits: { chunkSize: 500 },
      token: controller.token,
      // Cancelled from outside the walk, exactly as a `cancelScan` message does.
      yieldToEventLoop: async () => {
        chunks += 1;
        if (chunks === 2) controller.cancel();
        await Promise.resolve();
      },
    });

    expect(snapshot.stats.truncated).toBe(true);
    expect(snapshot.stats.truncatedReason).toBe('cancelled');
    expect(snapshot.nodes.length).toBeGreaterThan(0);
    expect(snapshot.nodes.length).toBeLessThan(20_000);
  });

  it('refuses to record a cancelled traversal as a fixture', async () => {
    const controller = createCancellation();
    controller.cancel();

    const snapshot = await collect(pages(2_000), {
      scope: { kind: 'file' },
      token: controller.token,
    });

    // End to end: the cancellation reaches the walk, the walk reports it in stats, and
    // the recorder reads that and declines. Three modules, one rule.
    expect(recordSnapshot(snapshot, 100_000).omitted).toBe('cancelled');
  });

  it('still names the catalogues after a cancellation', async () => {
    // `scan()` reads catalogues before the walk for this reason. Asserted at the walk
    // level here: a cancelled snapshot is still a well-formed one.
    const controller = createCancellation();
    controller.cancel();

    const snapshot = await collect(pages(2_000), {
      scope: { kind: 'file' },
      token: controller.token,
    });

    expect(snapshot.fileName).toBe('Synthetic');
    expect(snapshot.schemaVersion).toBe(1);
    expect(Array.isArray(snapshot.localStyles)).toBe(true);
  });
});
