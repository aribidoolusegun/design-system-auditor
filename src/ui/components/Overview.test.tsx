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
