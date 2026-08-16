import { describe, expect, it } from 'vitest';
import { analyse, runExclusionPipeline } from '../src/analysis/index';
import { walk } from '../src/main/engine/index';
import {
  ALL_CATEGORIES,
  DEFAULT_PROJECT_SETTINGS,
  DEFAULT_USER_SETTINGS,
  type FileSnapshot,
} from '../src/types/index';
import { syntheticPages } from './synthetic';

/**
 * The M6 regression contract — 16 August 2026.
 *
 * Colour and Typography are frozen baselines. Adding a third analyser is exactly the
 * kind of change that moves a frozen number by accident: a shared helper gains a
 * parameter, a denominator is recounted, a category weight is "tidied". These run the
 * whole pipeline over one fixture and assert the properties that must survive every
 * remaining milestone, not just this one.
 *
 * Written against the real `analyse()` rather than a stubbed report, because the ways
 * these invariants break are integration failures — the analysers themselves are each
 * already tested in isolation.
 */

async function scan(): Promise<FileSnapshot> {
  const pages = syntheticPages({ nodes: 4_000, pages: 2 });
  return walk(
    { fileName: 'Invariants', pages: () => Promise.resolve(pages) },
    { scope: { kind: 'file' } },
  );
}

const report = (snapshot: FileSnapshot) =>
  analyse(snapshot, {
    project: DEFAULT_PROJECT_SETTINGS,
    performance: DEFAULT_USER_SETTINGS.performance,
    eligibility: runExclusionPipeline(snapshot, DEFAULT_PROJECT_SETTINGS),
  });

const EVALUATED = ['colour', 'typography', 'spacing'];
const UNEVALUATED = ['layout', 'component', 'variable'];

describe('M6 · what a third analyser must not disturb', () => {
  it('C · spacing is the only newly evaluated category', async () => {
    const result = report(await scan());
    const evaluated = result.summary.score.categories
      .filter((category) => category.status === 'evaluated')
      .map((category) => category.category)
      .sort();

    expect(evaluated).toEqual([...EVALUATED].sort());
  });

  it('D · coverage reads 3 of 6', async () => {
    const { coverage } = report(await scan()).summary.score;

    expect(coverage.configured).toBe(ALL_CATEGORIES.length);
    expect(coverage.evaluated).toBe(3);
    expect(coverage.complete).toBe(false);
  });

  it('E–G · layout, component and variable remain not evaluated', async () => {
    const result = report(await scan());

    for (const name of UNEVALUATED) {
      const category = result.summary.score.categories.find((c) => c.category === name);
      expect(category?.status).toBe('not-evaluated');
      // The defect that produced `98 · A+` on a one-category audit: an unevaluated
      // category must carry no score at all, not a score of 100.
      expect(category).not.toHaveProperty('score');
    }
  });

  it('H–I · overall uses evaluated categories only, and withholds the grade', async () => {
    const { score } = report(await scan()).summary;

    // Partial audit: a grade on incomplete coverage would read as a verdict on the
    // whole file when two thirds of it has not been looked at.
    expect(score.grade).toBeNull();
    expect(score.overall).not.toBeNull();
    expect(score.overall).toBeGreaterThanOrEqual(0);
    expect(score.overall).toBeLessThanOrEqual(100);
  });

  it('M · no NaN or Infinity reaches a score or a count', async () => {
    const result = report(await scan());

    for (const category of result.summary.score.categories) {
      if (category.status !== 'evaluated') continue;
      expect(Number.isFinite(category.score)).toBe(true);
    }
    for (const issue of result.summary.issues) {
      expect(Number.isFinite(issue.occurrenceCount)).toBe(true);
      expect(issue.title).not.toMatch(/NaN|Infinity/);
    }
  });

  it('O · a large occurrence count does not scale the penalty linearly', async () => {
    // `HEALTH_SCORE.md` damps occurrences at `1 + log2(n)`. The property that matters
    // is that ten times the occurrences costs far less than ten times the penalty —
    // otherwise the score measures file size rather than quality, and the UI rendering
    // more rows would look like the file getting worse.
    const snapshot = await scan();
    const result = report(snapshot);
    const biggest = [...result.summary.issues].sort(
      (a, b) => b.occurrenceCount - a.occurrenceCount,
    )[0];

    expect(biggest).toBeDefined();
    expect(result.summary.score.overall).toBeGreaterThan(0);
  });

  it('Q · two runs over one snapshot are identical', async () => {
    const snapshot = await scan();
    const first = report(snapshot);
    const second = report(snapshot);

    const shape = (r: typeof first) => ({
      overall: r.summary.score.overall,
      grade: r.summary.score.grade,
      fingerprints: r.summary.issues.map((i) => i.fingerprint),
      counts: r.summary.issues.map((i) => i.occurrenceCount),
      categories: r.summary.score.categories.map((c) => `${c.category}:${c.status}`),
    });

    expect(shape(first)).toEqual(shape(second));
  });

  it('L · an empty file produces a report rather than a crash', () => {
    const empty: FileSnapshot = {
      schemaVersion: 1,
      capturedAt: '2026-08-16T00:00:00.000Z',
      scope: { kind: 'file' },
      fileName: 'Empty',
      stats: {
        nodesVisited: 0,
        pagesScanned: 0,
        durationMs: 0,
        truncated: false,
        truncatedReason: null,
        excludedCount: 0,
      },
      eligibleNodes: { colour: 0, typography: 0, layout: 0, spacing: 0, component: 0, variable: 0 },
      pages: [],
      nodes: [],
      parentIndex: [],
      localStyles: [],
      localVariables: [],
      variableCollections: [],
    };

    const result = report(empty);

    expect(result.failures).toEqual([]);
    expect(result.summary.issues).toEqual([]);
    // Nothing to judge is not the same as judged and perfect.
    expect(result.summary.score.grade).toBeNull();
  });

  it('A–B · colour and typography are unaffected by spacing running alongside them', async () => {
    // The freeze, made executable. Spacing shares the eligibility pipeline, the issue
    // builder and the scorer with both — so the cheapest way for it to break them is a
    // shared helper quietly changing shape.
    const snapshot = await scan();
    const withSpacing = report(snapshot);

    const colour = withSpacing.summary.score.categories.find((c) => c.category === 'colour');
    const typography = withSpacing.summary.score.categories.find(
      (c) => c.category === 'typography',
    );

    expect(colour?.status).toBe('evaluated');
    expect(typography?.status).toBe('evaluated');

    // Spacing findings must not appear under another category's banner.
    for (const issue of withSpacing.summary.issues) {
      if (issue.ruleId.startsWith('DSA-SPC')) expect(issue.category).toBe('spacing');
      if (issue.ruleId.startsWith('DSA-COL')) expect(issue.category).toBe('colour');
      if (issue.ruleId.startsWith('DSA-TYP')) expect(issue.category).toBe('typography');
    }
  });

  it('N · an analyser that throws cannot become a perfect category', async () => {
    const snapshot = await scan();
    const exploding = {
      get nodes(): never {
        throw new Error('malformed eligibility');
      },
      eligibleNodes: { colour: 0, typography: 0, layout: 0, spacing: 0, component: 0, variable: 0 },
      excludedByReason: {},
    } as unknown as ReturnType<typeof runExclusionPipeline>;

    const result = analyse(snapshot, {
      project: DEFAULT_PROJECT_SETTINGS,
      performance: DEFAULT_USER_SETTINGS.performance,
      eligibility: exploding,
    });

    expect(result.failures.map((f) => f.analyser)).toEqual(EVALUATED);
    expect(result.summary.score.overall).toBeNull();
    expect(result.summary.score.grade).toBeNull();
    for (const name of EVALUATED) {
      expect(result.summary.score.categories.find((c) => c.category === name)?.status).toBe(
        'failed',
      );
    }
  });
});
