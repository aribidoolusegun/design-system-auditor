import { describe, expect, it, vi } from 'vitest';
import type { ScanSummary } from '../../bridge/index';
import type { CategoryOutcome } from '../../types/index';
import { Overview } from './Overview';
import { render } from '../test-utils';

/**
 * Category states in the Overview — the visual half of the `98 · A+` fix.
 *
 * A full progress bar and a `100` for a category nobody checked is the same untruth as
 * the number itself. Every state below asserts what a user actually reads.
 */

function summary(over: Partial<ScanSummary['score']> = {}): ScanSummary {
  return {
    runId: 'r',
    startedAt: '2026-08-12T00:00:00.000Z',
    durationMs: 100,
    scope: { kind: 'file' },
    settingsHash: 'abc12345',
    stats: {
      nodesVisited: 1_000,
      pagesScanned: 1,
      truncated: false,
      dismissedCount: 0,
      excluded: {},
      eligibleNodes: {
        colour: 100,
        typography: 100,
        layout: 100,
        spacing: 100,
        component: 100,
        variable: 100,
      },
    },
    score: {
      overall: 90,
      grade: null,
      overallUnsuppressed: 90,
      categories: [],
      coverage: {
        configured: 6,
        evaluated: 1,
        notApplicable: 0,
        notEvaluated: 5,
        failed: 0,
        complete: false,
      },
      ...over,
    },
    issues: [],
    recommendations: [],
    severityTotals: { critical: 0, high: 0, medium: 0, low: 0 },
    ruleCounts: [],
  };
}

const evaluated = (category: CategoryOutcome['category'], score: number): CategoryOutcome => ({
  status: 'evaluated',
  category,
  weight: 20,
  score,
  eligibleNodes: 100,
  weightedViolations: 1,
});

const show = (over: Partial<ScanSummary['score']>) =>
  render(<Overview summary={summary(over)} onReview={vi.fn()} />);

describe('category states', () => {
  it('shows a score for an evaluated category', async () => {
    const view = await show({ categories: [evaluated('colour', 90)] });

    expect(view.text()).toContain('Colour');
    expect(view.text()).toContain('90');
    view.unmount();
  });

  it('says Not checked, never a score, for a category with no analyser', async () => {
    const view = await show({
      categories: [
        evaluated('colour', 90),
        { status: 'not-evaluated', category: 'typography', weight: 20, reason: 'no-analyser' },
      ],
    });

    // Scoped to the row rather than to the whole panel: an earlier version asserted
    // the string "100" was absent anywhere, and passed only because the footer happened
    // to read "100 ms". A test that broad cannot tell a fixed bug from a lucky fixture.
    const rows = [...view.container.querySelectorAll('li')];
    const typography = rows.find((row) => row.textContent.includes('Typography'));

    expect(typography?.textContent).toContain('Not checked');
    expect(typography?.textContent).not.toMatch(/\d/u);
    // And no progress bar: a full bar is the visual half of the same untruth.
    expect(typography?.querySelectorAll('span[aria-hidden="true"]')).toHaveLength(0);
    view.unmount();
  });

  it("says Couldn't evaluate for a failed category", async () => {
    const view = await show({
      categories: [{ status: 'failed', category: 'variable', weight: 20 }],
    });

    expect(view.text()).toContain("Couldn't evaluate");
    view.unmount();
  });

  it('says None found for a not-applicable category', async () => {
    const view = await show({
      categories: [{ status: 'not-applicable', category: 'typography', weight: 20 }],
    });

    expect(view.text()).toContain('None found');
    view.unmount();
  });

  it('renders an evaluated 0 as 0, not as missing', async () => {
    const view = await show({ overall: 0, categories: [evaluated('colour', 0)] });

    expect(view.text()).toContain('0');
    expect(view.text()).not.toContain('Not checked');
    view.unmount();
  });

  it('renders an evaluated 100 as 100', async () => {
    const view = await show({
      overall: 100,
      grade: 'A+',
      categories: [evaluated('colour', 100)],
      coverage: {
        configured: 6,
        evaluated: 6,
        notApplicable: 0,
        notEvaluated: 0,
        failed: 0,
        complete: true,
      },
    });

    expect(view.text()).toContain('100');
    expect(view.text()).toContain('Grade A+');
    view.unmount();
  });
});

describe('coverage and grade', () => {
  it('shows Partial audit instead of a grade while coverage is incomplete', async () => {
    const view = await show({ categories: [evaluated('colour', 90)] });

    expect(view.text()).toContain('Partial audit');
    expect(view.text()).toContain('1 of 6 categories evaluated');
    expect(view.text()).not.toContain('Grade');
    view.unmount();
  });

  it('shows the grade and hides the coverage line when the audit is whole', async () => {
    const view = await show({
      grade: 'A',
      categories: [evaluated('colour', 90)],
      coverage: {
        configured: 6,
        evaluated: 6,
        notApplicable: 0,
        notEvaluated: 0,
        failed: 0,
        complete: true,
      },
    });

    expect(view.text()).toContain('Grade A');
    expect(view.text()).not.toContain('categories evaluated');
    view.unmount();
  });

  it('names failures in the coverage line', async () => {
    const view = await show({
      categories: [{ status: 'failed', category: 'colour', weight: 20 }],
      coverage: {
        configured: 6,
        evaluated: 0,
        notApplicable: 0,
        notEvaluated: 5,
        failed: 1,
        complete: false,
      },
    });

    expect(view.text()).toContain('1 could not be evaluated');
    view.unmount();
  });

  it('shows no score at all when nothing was evaluated', async () => {
    // Not 100, not 0, not A+ and not F. There is no health score for an unaudited file.
    const view = await show({
      overall: null,
      overallUnsuppressed: null,
      grade: null,
      categories: [
        { status: 'not-evaluated', category: 'colour', weight: 20, reason: 'no-analyser' },
      ],
      coverage: {
        configured: 6,
        evaluated: 0,
        notApplicable: 0,
        notEvaluated: 6,
        failed: 0,
        complete: false,
      },
    });

    expect(view.text()).toContain('No categories evaluated');
    expect(view.text()).toContain('—');
    view.unmount();
  });

  it('never renders undefined or NaN in any state', async () => {
    for (const categories of [
      [],
      [evaluated('colour', 0)],
      [
        {
          status: 'not-evaluated' as const,
          category: 'colour' as const,
          weight: 20,
          reason: 'no-analyser' as const,
        },
      ],
      [{ status: 'failed' as const, category: 'colour' as const, weight: 20 }],
      [{ status: 'not-applicable' as const, category: 'colour' as const, weight: 20 }],
    ]) {
      const view = await show({ categories });
      const text = view.text();

      expect(text).not.toContain('undefined');
      expect(text).not.toContain('NaN');
      expect(text).not.toContain('null');
      view.unmount();
    }
  });
});

describe('ordering', () => {
  it('puts scored categories before unscored ones', async () => {
    const view = await show({
      categories: [
        { status: 'not-evaluated', category: 'typography', weight: 20, reason: 'no-analyser' },
        evaluated('colour', 40),
      ],
    });
    const text = view.text();

    // A real problem must not sit below a row that says "Not checked".
    expect(text.indexOf('Colour')).toBeLessThan(text.indexOf('Typography'));
    view.unmount();
  });
});

// ── the M9 executive-summary pass ──────────────────────────────────────────

let volumeCounter = 0;

/** `count` headers for one rule, each carrying `per` occurrences. */
const bulk = (
  count: number,
  ruleId: string,
  category: CategoryOutcome['category'],
  per: number,
): ScanSummary['issues'] =>
  Array.from({ length: count }, () => {
    volumeCounter += 1;
    return {
      id: `v${String(volumeCounter)}`,
      fingerprint: `vf${String(volumeCounter)}`,
      ruleId: ruleId as ScanSummary['issues'][number]['ruleId'],
      category,
      severity: 'high' as const,
      confidence: 'certain' as const,
      suppressed: false,
      title: 'Finding',
      occurrenceCount: Math.round(per),
      representative: { id: '1:2', name: 'Layer', type: 'FRAME', pageId: 'p', pageName: 'Page 1' },
      hasFix: false,
    };
  });

/** A summary with real volume, so the counts under test are the ones a user sees. */
const withVolume = (over: Partial<ScanSummary> = {}): ScanSummary => {
  const base = summary({
    overall: 73,
    grade: 'C',
    categories: [evaluated('typography', 55), evaluated('colour', 90)],
    coverage: {
      configured: 6,
      evaluated: 6,
      notApplicable: 0,
      notEvaluated: 0,
      failed: 0,
      complete: true,
    },
  });

  return {
    ...base,
    // 58 typography issues over 5,875 layers, 2 more over 120, 10 colour over 40.
    issues: [
      ...bulk(58, 'DSA-TYP-001', 'typography', 100),
      ...bulk(2, 'DSA-TYP-003', 'typography', 100),
      ...bulk(10, 'DSA-COL-001', 'colour', 4),
    ],
    severityTotals: { critical: 0, high: 58, medium: 12, low: 0 },
    ...over,
  };
};

describe('counts and terminology', () => {
  /**
   * **The number that was missing.** A row reading `Typography 61` gave no way to tell
   * three issues from three thousand, so "what is driving the score" could not be
   * answered from this screen at all.
   */
  it('shows issues and findings per category, thousand-separated', async () => {
    const view = await render(<Overview summary={withVolume()} onReview={vi.fn()} />);
    const text = view.text();

    expect(text).toContain('60 issues · 6,000 findings');
    expect(text).toContain('10 issues · 40 findings');
    view.unmount();
  });

  /**
   * Rules, issues and findings are three different quantities. Presenting 31 rules as
   * though they were 31 problems is the under-reporting this product treats as its
   * worst failure.
   */
  it('names rules, issues and findings separately in the footer', async () => {
    const view = await render(<Overview summary={withVolume()} onReview={vi.fn()} />);
    const text = view.text();

    expect(text).toContain('3 rules');
    expect(text).toContain('70 issues');
    expect(text).toContain('6,040 findings');
    view.unmount();
  });

  it('singularises every count of one', async () => {
    const single = withVolume({ issues: bulk(1, 'DSA-COL-001', 'colour', 1) });
    const view = await render(<Overview summary={single} onReview={vi.fn()} />);
    const text = view.text();

    expect(text).toContain('1 rule ·');
    expect(text).toContain('1 issue · 1 finding');
    expect(text).not.toContain('1 findings');
    view.unmount();
  });

  it('formats the scan duration', async () => {
    const view = await render(
      <Overview summary={{ ...withVolume(), durationMs: 12_400 }} onReview={vi.fn()} />,
    );
    expect(view.text()).toContain('12,400 ms');
    view.unmount();
  });

  /** §12.4 — this is the surface people screenshot, so partiality is stated on it. */
  it('says so when the scan stopped early', async () => {
    const base = withVolume();
    const view = await render(
      <Overview
        summary={{ ...base, stats: { ...base.stats, truncated: true } }}
        onReview={vi.fn()}
      />,
    );

    expect(view.text()).toContain('covers part of the file');
    view.unmount();
  });
});

describe('severity summary', () => {
  it('shows the critical and high tiers already transported', async () => {
    const view = await render(<Overview summary={withVolume()} onReview={vi.fn()} />);
    const text = view.text();

    expect(text).toContain('58');
    expect(text).toContain('high');
    view.unmount();
  });

  /** A row of zeros is noise, and "0 critical" reads as reassurance nobody earned. */
  it('omits tiers at zero, and the whole line when nothing is severe', async () => {
    const view = await render(
      <Overview
        summary={withVolume({ severityTotals: { critical: 0, high: 0, medium: 5, low: 2 } })}
        onReview={vi.fn()}
      />,
    );

    expect(view.text()).not.toContain('critical');
    view.unmount();
  });
});

describe('top recommendation', () => {
  const recommended = (over: Partial<ScanSummary['recommendations'][number]> = {}) =>
    withVolume({
      recommendations: [
        {
          id: 'r1',
          title: 'Apply text styles',
          rationale: 'Because.',
          ruleIds: ['DSA-TYP-001'],
          estimatedScoreGain: 11.428571428571429,
          affectedNodeCount: 5_875,
          ...over,
        },
      ],
    });

  /**
   * `estimatedScoreGain` is unrounded on purpose — `scoring/recommend.ts` keeps it that
   * way because differencing two rounded overalls can overstate by a whole point. The
   * rounding therefore belongs here, at the last moment, and it was missing.
   */
  it('rounds the estimated gain and separates the counts', async () => {
    const view = await render(<Overview summary={recommended()} onReview={vi.fn()} />);
    const text = view.text();

    expect(text).toContain('+11 points');
    expect(text).not.toContain('11.428');
    expect(text).toContain('5,875 layers');
    expect(text).toContain('Review 5,875');
    view.unmount();
  });

  it('singularises a one-point, one-layer recommendation', async () => {
    const view = await render(
      <Overview
        summary={recommended({ estimatedScoreGain: 1, affectedNodeCount: 1 })}
        onReview={vi.fn()}
      />,
    );
    const text = view.text();

    expect(text).toContain('+1 point ·');
    expect(text).toContain('1 layer');
    view.unmount();
  });

  it('renders no section when the recommender produced nothing', async () => {
    const view = await render(<Overview summary={withVolume()} onReview={vi.fn()} />);
    expect(view.text()).not.toContain('Do this first');
    view.unmount();
  });

  it('routes to the recommended rule', async () => {
    const onReview = vi.fn();
    const view = await render(<Overview summary={recommended()} onReview={onReview} />);

    const button = [...view.container.querySelectorAll('button')].find((one) =>
      one.textContent.startsWith('Review '),
    );
    await view.flush(() => {
      button?.click();
    });

    expect(onReview).toHaveBeenCalledWith('DSA-TYP-001');
    view.unmount();
  });
});

describe('category navigation', () => {
  it('routes a category row to the Issues tab', async () => {
    const onCategory = vi.fn();
    const view = await render(
      <Overview summary={withVolume()} onReview={vi.fn()} onCategory={onCategory} />,
    );

    const row = [...view.container.querySelectorAll('button')].find((one) =>
      one.textContent.includes('Typography'),
    );
    await view.flush(() => {
      row?.click();
    });

    expect(onCategory).toHaveBeenCalledWith('typography');
    view.unmount();
  });

  /** Worst first, so the weakest category is the first thing reachable. */
  it('keeps worst-first order for the navigable rows', async () => {
    const view = await render(
      <Overview summary={withVolume()} onReview={vi.fn()} onCategory={vi.fn()} />,
    );

    const labels = [...view.container.querySelectorAll('li button')].map((one) => one.textContent);
    expect(labels[0]).toContain('Typography');
    expect(labels[1]).toContain('Colour');
    view.unmount();
  });

  /** A dead end dressed as an action is worse than no action. */
  it('does not make a category with no findings clickable', async () => {
    const view = await render(
      <Overview summary={withVolume({ issues: [] })} onReview={vi.fn()} onCategory={vi.fn()} />,
    );

    expect(view.container.querySelectorAll('li button')).toHaveLength(0);
    view.unmount();
  });

  it('adds no tab stops when no route is supplied', async () => {
    const view = await render(<Overview summary={withVolume()} onReview={vi.fn()} />);
    expect(view.container.querySelectorAll('li button')).toHaveLength(0);
    view.unmount();
  });
});

describe('accessibility', () => {
  /** "73" alone is a graphic. The sentence says what it measures and out of what. */
  it('gives the score an accessible sentence', async () => {
    const view = await render(<Overview summary={withVolume()} onReview={vi.fn()} />);

    expect(view.text()).toContain('Design system health score 73 out of 100');
    expect(view.text()).toContain('grade C');
    view.unmount();
  });

  it('says a partial audit has no grade', async () => {
    const view = await render(<Overview summary={summary({ grade: null })} onReview={vi.fn()} />);
    expect(view.text()).toContain('partial audit, no grade');
    view.unmount();
  });

  it('says outright when nothing was evaluated', async () => {
    const view = await render(
      <Overview summary={summary({ overall: null, grade: null })} onReview={vi.fn()} />,
    );
    expect(view.text()).toContain('no categories were evaluated');
    view.unmount();
  });

  /** A grid of four fragments reads as "Typography 58 issues 61 ⚠" without this. */
  it('labels a navigable row as one sentence', async () => {
    const view = await render(
      <Overview summary={withVolume()} onReview={vi.fn()} onCategory={vi.fn()} />,
    );

    const row = [...view.container.querySelectorAll('li button')][0];
    const label = row?.getAttribute('aria-label') ?? '';

    expect(label).toContain('Typography');
    expect(label).toContain('score 55 of 100');
    expect(label).toContain('60 issues');
    expect(label).toContain('Show in Issues');
    view.unmount();
  });

  it('carries the outlier warning in text, not colour alone', async () => {
    const view = await render(
      <Overview summary={withVolume()} onReview={vi.fn()} onCategory={vi.fn()} />,
    );

    // Typography at 55 is 18 below the overall 73 — past the 15-point outlier gap.
    expect(view.text()).toContain('needs attention');
    view.unmount();
  });
});
