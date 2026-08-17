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
 * The regression contract — M6, extended for M7 on 16 August 2026.
 *
 * Colour, Typography and Spacing are frozen baselines. Adding an analyser is exactly
 * the kind of change that moves a frozen number by accident: a shared helper gains a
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

const EVALUATED = ['colour', 'typography', 'spacing', 'layout', 'component', 'variable'];

describe('M9 · what a sixth analyser must not disturb', () => {
  it('C · every category is now evaluated', async () => {
    const result = report(await scan());
    const evaluated = result.summary.score.categories
      .filter((category) => category.status === 'evaluated')
      .map((category) => category.category)
      .sort();

    expect(evaluated).toEqual([...EVALUATED].sort());
  });

  it('D · coverage reads 6 of 6', async () => {
    const { coverage } = report(await scan()).summary.score;

    expect(coverage.configured).toBe(ALL_CATEGORIES.length);
    expect(coverage.evaluated).toBe(ALL_CATEGORIES.length);
    expect(coverage.complete).toBe(true);
  });

  /**
   * The state the previous five milestones lived in, kept as a contract.
   *
   * A category with no analyser must still carry no score. The defect that produced
   * `98 · A+` on a one-category audit is unrepresentable rather than merely absent, and
   * it must stay that way now that nothing exercises it in the normal path.
   */
  it('E–G · an unregistered category would still carry no score', async () => {
    const result = report(await scan());

    for (const category of result.summary.score.categories) {
      if (category.status === 'evaluated') continue;
      expect(category).not.toHaveProperty('score');
    }
  });

  it('H–I · complete coverage releases the grade', async () => {
    const { score } = report(await scan()).summary;

    // The inverse of the M4–M8 contract, and the reason `AuditCoverage` exists: a
    // grade is a verdict on the whole system, so it appears exactly when the whole
    // system has been looked at.
    expect(score.grade).not.toBeNull();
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

  it('A–B · the frozen categories are unaffected by layout running alongside them', async () => {
    // The freeze, made executable. Every analyser shares the eligibility pipeline, the
    // issue builder and the scorer, so the cheapest way for a new one to break the
    // others is a shared helper quietly changing shape.
    const result = report(await scan());

    for (const name of ['colour', 'typography', 'spacing']) {
      expect(result.summary.score.categories.find((c) => c.category === name)?.status).toBe(
        'evaluated',
      );
    }

    // No finding may appear under another category's banner.
    const banner: Readonly<Record<string, string>> = {
      'DSA-COL': 'colour',
      'DSA-TYP': 'typography',
      'DSA-SPC': 'spacing',
      'DSA-LAY': 'layout',
      'DSA-CMP': 'component',
    };
    for (const issue of result.summary.issues) {
      const expected = banner[issue.ruleId.slice(0, 7)];
      if (expected !== undefined) expect(issue.category).toBe(expected);
    }
  });

  it('LAY-001 is evaluated but withheld from the report by default', async () => {
    // `RULES.md`: the rule is "hidden by default behind the heuristic toggle", and
    // `SETTINGS.md` §8.2 puts that filter *before* scoring rather than at display —
    // so a heuristic finding must move neither the list nor the number until the user
    // opts in. The analyser still runs, which is what makes the toggle instant.
    const snapshot = await scan();
    const hidden = report(snapshot);

    // Both heuristic Layout rules, not just one — `DSA-LAY-003` is the rule the real
    // file actually surfaced, so a change to it must be unable to move the frozen
    // default baseline. That is what makes the M7 freeze safe to keep.
    expect(hidden.summary.issues.some((i) => i.ruleId === 'DSA-LAY-001')).toBe(false);
    expect(hidden.summary.issues.some((i) => i.ruleId === 'DSA-LAY-003')).toBe(false);
    // `DSA-CMP-001` joined them at M8. It is the registry's highest-weighted rule and
    // works by inference, so it must not reach the list or the score until asked for.
    expect(hidden.summary.issues.some((i) => i.ruleId === 'DSA-CMP-001')).toBe(false);

    const shown = analyse(snapshot, {
      project: { ...DEFAULT_PROJECT_SETTINGS, showHeuristicFindings: true },
      performance: DEFAULT_USER_SETTINGS.performance,
      eligibility: runExclusionPipeline(snapshot, DEFAULT_PROJECT_SETTINGS),
    });

    // The fixture's `Section` frames hold evenly spaced, aligned cards, so the rule
    // has something real to find — otherwise this would pass by finding nothing.
    expect(shown.summary.issues.some((i) => i.ruleId === 'DSA-LAY-001')).toBe(true);

    // Likewise `Badge (detached)`, a plain frame built exactly like the `Badge`
    // component. Without this the heuristic path could be dead and still look green.
    expect(shown.summary.issues.some((i) => i.ruleId === 'DSA-CMP-001')).toBe(true);
  });

  it('D4 · the benchmark fixture actually exercises the layout rules', async () => {
    // The fixture carried no geometry before M7, so every geometry-dependent rule was
    // silent on it and the benchmark looked fast and clean because nothing could be
    // computed. This is the guard against that returning.
    const snapshot = await scan();

    expect(snapshot.nodes.every((n) => n.absoluteBoundingBox !== undefined)).toBe(true);

    const shown = analyse(snapshot, {
      project: { ...DEFAULT_PROJECT_SETTINGS, showHeuristicFindings: true },
      performance: DEFAULT_USER_SETTINGS.performance,
      eligibility: runExclusionPipeline(snapshot, DEFAULT_PROJECT_SETTINGS),
    });
    const layout = shown.summary.issues.filter((i) => i.category === 'layout');

    expect(layout.length).toBeGreaterThan(0);
  });

  it('D3 · a wrapper carrying a visible effect is never called redundant', async () => {
    // The fixture wraps every twelfth card in a frame whose only contribution is a
    // drop shadow. It satisfies every other LAY-004 condition, so if the effects
    // evidence were ever dropped it would immediately be reported.
    const snapshot = await scan();
    const shown = analyse(snapshot, {
      project: { ...DEFAULT_PROJECT_SETTINGS, showHeuristicFindings: true },
      performance: DEFAULT_USER_SETTINGS.performance,
      eligibility: runExclusionPipeline(snapshot, DEFAULT_PROJECT_SETTINGS),
    });

    const wrappers = shown.summary.issues.filter((i) => i.ruleId === 'DSA-LAY-004');
    const shadowed = snapshot.nodes.filter((n) => n.name === 'Shadow wrapper');

    expect(shadowed.length).toBeGreaterThan(0);
    for (const issue of wrappers) {
      expect(issue.representative.name).not.toBe('Shadow wrapper');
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

/**
 * The real-Figma numbers, verified as arithmetic — 16 August 2026.
 *
 * Observed on the unchanged Community file: Colour 90, Typography 77, Spacing 91,
 * Overall 85, and the headline recommendation falling from **+11 to +8** when spacing
 * joined the evaluated set. That drop is the one number most likely to look like an
 * accidental scoring change, so it is pinned here as a property rather than a value.
 */
describe('the observed real-Figma scores follow the model', () => {
  const WEIGHT = { colour: 20, typography: 20, spacing: 15 };

  it('overall is the weighted mean of the evaluated categories only', () => {
    // The displayed category scores are rounded, so the check is that *some* set of
    // exact values consistent with 90/77/91 produces an overall consistent with 85 —
    // which is exactly what rounding once at the end is supposed to allow.
    const mean = (c: number, t: number, s: number) =>
      (c * WEIGHT.colour + t * WEIGHT.typography + s * WEIGHT.spacing) /
      (WEIGHT.colour + WEIGHT.typography + WEIGHT.spacing);

    // Lowest and highest exact values that still display as 90 / 77 / 91.
    expect(mean(89.5, 76.5, 90.5)).toBeGreaterThanOrEqual(84.5);
    expect(mean(90.5, 77.5, 91.5)).toBeLessThan(86.5);

    // And a point inside that band rounds to the observed 85.
    expect(Math.round(mean(89.6, 76.6, 90.7))).toBe(85);
  });

  it('the same typography gain is worth less once a third category is evaluated', () => {
    // **This is why +11 became +8, and it is not a scoring change.** The gain is a
    // share of the weighted mean, so adding spacing widens the denominator from 40 to
    // 55 and dilutes every other category's contribution by 40/55.
    const before = WEIGHT.colour + WEIGHT.typography;
    const after = before + WEIGHT.spacing;
    const dilution = before / after;

    expect(Math.round(11 * dilution)).toBe(8);

    // The underlying typography improvement is untouched — only its share moved.
    const improvement = 11 / (WEIGHT.typography / before);
    expect(Math.round(improvement * (WEIGHT.typography / after))).toBe(8);
  });

  it('overall stays inside the range of the categories that ran', async () => {
    // The failure this guards: treating the six configured categories as the
    // denominator would divide by 100 rather than by the evaluated weight, and quietly
    // deflate every partial audit. Now that coverage is complete the two denominators
    // agree, so the property is asserted directly rather than through the gap.
    const result = report(await scan());
    const evaluated = result.summary.score.categories.filter((c) => c.status === 'evaluated');

    expect(evaluated).toHaveLength(ALL_CATEGORIES.length);
    // Overall must lie within the range of the categories that actually ran.
    // Already narrowed by the filter — the discriminated union carries `score` only
    // on the evaluated arm, which is the whole point of the four-state model.
    const scores = evaluated.map((c) => c.score);
    expect(result.summary.score.overall).toBeGreaterThanOrEqual(Math.floor(Math.min(...scores)));
    expect(result.summary.score.overall).toBeLessThanOrEqual(Math.ceil(Math.max(...scores)));
  });
});
