import { describe, expect, it } from 'vitest';
import { analyse, analyseColour, runExclusionPipeline } from '../src/analysis/index';
import {
  createCancellation,
  createScanSession,
  walk,
  type WalkablePage,
} from '../src/main/engine/index';
import {
  DEFAULT_PROJECT_SETTINGS,
  DEFAULT_USER_SETTINGS,
  type FileSnapshot,
} from '../src/types/index';
import { recordSnapshot } from '../src/main/recorder';
import { RULE_REGISTRY } from '../src/types/index';
import { GROUP_RENDER_CAP, filterIssues, flattenRows, groupByRule } from '../src/ui/lib/rows';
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

describe('the colour analyser over a collected snapshot — M3.1', () => {
  /**
   * `TODO.md` §M3: *"colour issues … from fixtures with zero Figma mocking."*
   *
   * The analyser's own suite builds snapshots by hand, which is right for asserting a
   * threshold. This asserts something that suite cannot: that the analyser reads what
   * the **collector actually writes**. A field the collector names differently, or a
   * paint shape it emits that the palette does not recognise, produces a clean bill of
   * health in every hand-built test and finds nothing on a real file.
   */
  async function analyse(nodeCount = 5_000) {
    const snapshot = await collect(pages(nodeCount));
    const eligibility = runExclusionPipeline(snapshot, DEFAULT_PROJECT_SETTINGS);

    return {
      snapshot,
      analysis: analyseColour(snapshot, {
        project: DEFAULT_PROJECT_SETTINGS,
        performance: DEFAULT_USER_SETTINGS.performance,
        eligibility,
      }),
    };
  }

  it('finds the palette the generator actually produced', async () => {
    const { analysis } = await analyse();

    // The generator circulates 40 colours. The palette must see them through the real
    // collector's `PaintSnapshot` shape — not through a hand-written double of it.
    expect(analysis.palette.byKey.size).toBeGreaterThan(1);
    expect(analysis.palette.paintsSeen).toBeGreaterThan(0);
    expect(analysis.palette.truncated).toBe(false);
  });

  it('produces issues, and every one is well-formed', async () => {
    const { analysis } = await analyse();
    expect(analysis.issues.length).toBeGreaterThan(0);

    for (const issue of analysis.issues) {
      expect(issue.id).not.toBe('');
      expect(issue.fingerprint).not.toBe('');
      expect(issue.category).toBe('colour');
      expect(issue.occurrenceCount).toBeGreaterThan(0);
      // §3.3: the count is exact and separate from the stored refs, which are capped.
      expect(issue.occurrences.length).toBeLessThanOrEqual(issue.occurrenceCount);
      expect(issue.title).not.toBe('');
      expect(issue.detail).not.toBe('');
    }
  });

  it('denormalises node references the UI can render without a round trip', async () => {
    const { analysis } = await analyse();
    const refs = analysis.issues.flatMap((issue) => [...issue.occurrences]);
    expect(refs.length).toBeGreaterThan(0);

    for (const ref of refs.slice(0, 200)) {
      // §3.2 denormalises these precisely so the iframe never has to ask Figma. An
      // empty name or page name here is a round trip the UI cannot make.
      expect(ref.id).not.toBe('');
      expect(ref.name).not.toBe('');
      expect(ref.type).not.toBe('');
      expect(ref.pageName).not.toBe('');
    }
  });

  it('never reports a node the exclusion pipeline made colour-exempt', async () => {
    // Opts into hidden rows. Without them nothing in the tree is colour-exempt and the
    // assertion below passes over an empty set — which is how a test comes to prove
    // nothing while looking thorough. The precondition is asserted for that reason.
    const snapshot = await collect(syntheticPages({ nodes: 5_000, pages: 3, hiddenEvery: 4 }));
    const eligibility = runExclusionPipeline(snapshot, DEFAULT_PROJECT_SETTINGS);
    const analysis = analyseColour(snapshot, {
      project: DEFAULT_PROJECT_SETTINGS,
      performance: DEFAULT_USER_SETTINGS.performance,
      eligibility,
    });

    const exemptIds = new Set(
      snapshot.nodes
        .filter((_, index) => eligibility.nodes[index]?.mask.colour !== true)
        .map((node) => node.id),
    );
    expect(exemptIds.size).toBeGreaterThan(0);

    // The invariant that keeps the score honest: numerator and denominator describe
    // the same population. A rule reporting an exempt node inflates the numerator
    // against a denominator that never counted it.
    for (const issue of analysis.issues) {
      for (const ref of issue.occurrences) expect(exemptIds.has(ref.id)).toBe(false);
    }
  });

  it('issue ids are unique across every rule in one run', async () => {
    const { analysis } = await analyse();
    const ids = analysis.issues.map((issue) => issue.id);
    // They key React rows. A collision drops a row silently rather than loudly.
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('is deterministic — same snapshot, identical issues', async () => {
    // `HEALTH_SCORE.md` §11.8 requires bit-identical results for identical inputs, and
    // a `Map` iteration order or an unstable sort is how that quietly stops being true.
    const first = await analyse(3_000);
    const second = await analyse(3_000);

    expect(JSON.stringify(first.analysis.issues)).toBe(JSON.stringify(second.analysis.issues));
  });

  it('reports nothing about an empty file rather than throwing', async () => {
    const snapshot = await collect([]);
    const analysis = analyseColour(snapshot, {
      project: DEFAULT_PROJECT_SETTINGS,
      performance: DEFAULT_USER_SETTINGS.performance,
      eligibility: runExclusionPipeline(snapshot, DEFAULT_PROJECT_SETTINGS),
    });

    expect(analysis.issues).toEqual([]);
    expect(analysis.palette.byKey.size).toBe(0);
  });
});

describe('M4 — how many rows the UI actually has to render', () => {
  /**
   * The evidence behind deferring virtualisation.
   *
   * `DEPENDENCIES.md` pencils in `@tanstack/react-virtual` for M4 and asks for it to be
   * evaluated against hand-rolled windowing. The brief for this milestone says to defer
   * the dependency *unless the expected volume makes non-virtualised rendering
   * genuinely unsafe* — so this measures the volume rather than assuming it.
   *
   * `UI_SPEC.md` §6.2's decision to group by rule is what makes the answer small: a
   * collapsed group is one row, and there are 31 rules in the whole registry.
   */
  async function issuesFor(nodes: number) {
    const snapshot = await collect(pages(nodes));
    const eligibility = runExclusionPipeline(snapshot, DEFAULT_PROJECT_SETTINGS);
    const { summary } = analyse(snapshot, {
      project: DEFAULT_PROJECT_SETTINGS,
      performance: DEFAULT_USER_SETTINGS.performance,
      eligibility,
    });
    return summary.issues;
  }

  it('renders at most one row per rule when everything is collapsed', async () => {
    const issues = await issuesFor(50_000);
    const groups = groupByRule(issues);
    const collapsed = flattenRows(groups, new Set());

    // The default state of the Issues tab on a 50,000-node file.
    expect(collapsed.length).toBe(groups.length);
    expect(collapsed.length).toBeLessThanOrEqual(RULE_REGISTRY.length);
  });

  it('stays inside a sane DOM budget with every group expanded', async () => {
    const issues = await issuesFor(50_000);
    const groups = groupByRule(issues);
    const everything = flattenRows(groups, new Set(groups.map((group) => group.key)));

    // **The cap bit for the first time when typography landed.** `DSA-TYP-001` is
    // node-scoped by specification — one issue per unstyled text node — and the
    // synthetic file's text carries no styles, so a single group holds thousands.
    //
    // This is `GROUP_RENDER_CAP` working exactly as designed, and it is why M4 bounded
    // the render instead of assuming the issue count would stay small. The earlier
    // assertion here was `issues.length + groups.length`, which was true only while no
    // group had ever exceeded 100.
    expect(issues.length).toBeGreaterThan(1_000);
    expect(everything.length).toBeLessThan(GROUP_RENDER_CAP * RULE_REGISTRY.length + 100);

    // Every capped group states what it withheld rather than silently truncating.
    const withheld = everything.filter((row) => row.kind === 'more');
    expect(withheld.length).toBeGreaterThan(0);
  });

  it('filters a full issue list well inside a frame', async () => {
    const issues = await issuesFor(50_000);

    const started = performance.now();
    for (let i = 0; i < 20; i += 1) {
      filterIssues(issues, {
        text: 'colour',
        categories: [],
        severities: [],
        showSuppressed: false,
      });
    }
    const perFilter = (performance.now() - started) / 20;

    // §7 specifies a 120 ms debounce on text search. This is the measurement that says
    // the debounce would only add latency to an operation that is already free.
    expect(perFilter).toBeLessThan(16);
  });
});
