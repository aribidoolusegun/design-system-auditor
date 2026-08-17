import { describe, expect, it } from 'vitest';
import type { IssueHeader } from '../../types/index';
import {
  GROUP_RENDER_CAP,
  NO_FILTERS,
  filterIssues,
  flattenRows,
  groupByRule,
  hasActiveFilters,
  matches,
  topPriority,
  visibleRange,
  type Filters,
} from './rows';

/**
 * The list model — `UI_SPEC.md` §6, §7.
 *
 * Every rule here is a pure function, which is the point of `lib/rows.ts` existing at
 * all: the interesting bugs in a filtered, grouped, keyboard-navigable list are in the
 * arithmetic, and testing them through rendered markup would be testing the markup.
 */

let counter = 0;

function header(over: Partial<IssueHeader> = {}): IssueHeader {
  counter += 1;
  return {
    id: `i${String(counter)}`,
    fingerprint: `fp${String(counter)}`,
    ruleId: 'DSA-COL-001',
    category: 'colour',
    severity: 'medium',
    confidence: 'certain',
    suppressed: false,
    title: 'Duplicate raw colour',
    occurrenceCount: 1,
    representative: {
      id: '1:2',
      name: 'Button',
      type: 'FRAME',
      pageId: '0:1',
      pageName: 'Product',
    },
    hasFix: false,
    ...over,
  };
}

const filters = (over: Partial<Filters> = {}): Filters => ({ ...NO_FILTERS, ...over });

describe('filtering — §7', () => {
  it('an empty selection means all, never none', () => {
    // §7 names the opposite reading as "the leading cause of *the plugin says there
    // are no issues* support tickets". Asserted rather than trusted.
    const issues = [header(), header({ category: 'typography' })];
    expect(filterIssues(issues, NO_FILTERS)).toHaveLength(2);
  });

  it('matches on rule id', () => {
    expect(matches(header(), filters({ text: 'col-001' }))).toBe(true);
  });

  it('matches on the layer name', () => {
    expect(matches(header(), filters({ text: 'butt' }))).toBe(true);
  });

  it('matches on the title', () => {
    expect(matches(header(), filters({ text: 'duplicate' }))).toBe(true);
  });

  it('is case-insensitive and trims', () => {
    expect(matches(header(), filters({ text: '  BUTTON  ' }))).toBe(true);
  });

  it('rejects text that matches nothing', () => {
    expect(matches(header(), filters({ text: 'zzz' }))).toBe(false);
  });

  it('filters by category', () => {
    const issues = [header(), header({ category: 'typography' })];
    expect(filterIssues(issues, filters({ categories: ['typography'] }))).toHaveLength(1);
  });

  it('filters by severity', () => {
    const issues = [header({ severity: 'high' }), header({ severity: 'low' })];
    expect(filterIssues(issues, filters({ severities: ['high'] }))).toHaveLength(1);
  });

  it('accepts multiple categories at once', () => {
    const issues = [header(), header({ category: 'typography' }), header({ category: 'layout' })];
    expect(filterIssues(issues, filters({ categories: ['colour', 'layout'] }))).toHaveLength(2);
  });

  it('hides suppressed issues by default and shows them on request', () => {
    const issues = [header(), header({ suppressed: true })];
    expect(filterIssues(issues, NO_FILTERS)).toHaveLength(1);
    expect(filterIssues(issues, filters({ showSuppressed: true }))).toHaveLength(2);
  });

  it('combines filters with AND, not OR', () => {
    const issues = [
      header({ category: 'colour', severity: 'high' }),
      header({ category: 'colour', severity: 'low' }),
      header({ category: 'typography', severity: 'high' }),
    ];
    const both = filterIssues(issues, filters({ categories: ['colour'], severities: ['high'] }));
    expect(both).toHaveLength(1);
  });

  it('knows when filters are active', () => {
    expect(hasActiveFilters(NO_FILTERS)).toBe(false);
    expect(hasActiveFilters(filters({ text: '  ' }))).toBe(false);
    expect(hasActiveFilters(filters({ text: 'a' }))).toBe(true);
    expect(hasActiveFilters(filters({ categories: ['colour'] }))).toBe(true);
    expect(hasActiveFilters(filters({ severities: ['low'] }))).toBe(true);
  });
});

describe('grouping — §6.2', () => {
  it('groups by rule, the unit of action', () => {
    const issues = [
      header({ ruleId: 'DSA-COL-001' }),
      header({ ruleId: 'DSA-COL-001' }),
      header({ ruleId: 'DSA-COL-002' }),
    ];
    const groups = groupByRule(issues);

    expect(groups).toHaveLength(2);
    expect(groups.find((g) => g.ruleId === 'DSA-COL-001')?.issues).toHaveLength(2);
  });

  it('sums occurrences rather than counting issues', () => {
    // `DATA_MODEL.md` §3.3 — two issues can cover seventeen layers, and a header
    // reading "2" would make the widest problem in the file look like the smallest.
    const issues = [header({ occurrenceCount: 12 }), header({ occurrenceCount: 5 })];
    expect(groupByRule(issues)[0]?.occurrences).toBe(17);
  });

  it('takes the worst severity in the group, not the first', () => {
    // A group headed LOW containing a critical finding is worse than no label at all.
    const issues = [header({ severity: 'low' }), header({ severity: 'critical' })];
    expect(groupByRule(issues)[0]?.severity).toBe('critical');
  });

  it('orders by severity, then by breadth', () => {
    const groups = groupByRule([
      header({ ruleId: 'DSA-COL-001', severity: 'low', occurrenceCount: 90 }),
      header({ ruleId: 'DSA-COL-002', severity: 'critical', occurrenceCount: 1 }),
      header({ ruleId: 'DSA-COL-004', severity: 'critical', occurrenceCount: 40 }),
    ]);

    expect(groups.map((g) => g.ruleId)).toEqual(['DSA-COL-004', 'DSA-COL-002', 'DSA-COL-001']);
  });

  it('is stable for the same input in a different order', () => {
    // Without the rule-ID tiebreak, ties fall back to Map insertion — which is analyser
    // arrival order, and reorders the list between two scans of an unchanged file.
    const a = header({ ruleId: 'DSA-COL-001', severity: 'medium', occurrenceCount: 4 });
    const b = header({ ruleId: 'DSA-COL-002', severity: 'medium', occurrenceCount: 4 });

    expect(groupByRule([a, b]).map((g) => g.ruleId)).toEqual(
      groupByRule([b, a]).map((g) => g.ruleId),
    );
  });
});

describe('flattening — §6.5', () => {
  const groups = groupByRule([
    header({ ruleId: 'DSA-COL-001' }),
    header({ ruleId: 'DSA-COL-001' }),
    header({ ruleId: 'DSA-COL-002' }),
  ]);

  it('a collapsed group is exactly one row', () => {
    // The property that bounds the default render: 31 rules in the registry means at
    // most 31 rows, however many findings the file holds.
    expect(flattenRows(groups, new Set())).toHaveLength(2);
  });

  it('an expanded group contributes its children', () => {
    const rows = flattenRows(groups, new Set(['DSA-COL-001']));
    expect(rows).toHaveLength(4);
    expect(rows[1]?.kind).toBe('issue');
  });

  it('expands only the groups asked for', () => {
    const rows = flattenRows(groups, new Set(['DSA-COL-002']));
    expect(rows.filter((row) => row.kind === 'issue')).toHaveLength(1);
  });

  it('gives every row a unique key', () => {
    const rows = flattenRows(groups, new Set(['DSA-COL-001', 'DSA-COL-002']));
    expect(new Set(rows.map((row) => row.key)).size).toBe(rows.length);
  });

  it('keeps children immediately after their header', () => {
    const rows = flattenRows(groups, new Set(['DSA-COL-001']));
    expect(rows[0]?.kind).toBe('group');
    expect(rows[1]).toMatchObject({ kind: 'issue', groupKey: 'DSA-COL-001' });
  });
});

describe('the render cap — the reason virtualisation could be deferred', () => {
  /**
   * `DISTINCT_COLOUR_CAP` lets one value-scoped rule reach 20,000 issues, so a single
   * expanded group could put 20,001 rows in the DOM. The cap is what makes an
   * unvirtualised list safe, and these are the assertions that keep it true.
   */
  const many = groupByRule(
    Array.from({ length: 450 }, (_, i) => header({ id: `x${String(i)}`, ruleId: 'DSA-COL-001' })),
  );

  it('renders at most the cap, plus a row saying what is withheld', () => {
    const rows = flattenRows(many, new Set(['DSA-COL-001']));

    expect(rows.filter((row) => row.kind === 'issue')).toHaveLength(GROUP_RENDER_CAP);
    expect(rows.at(-1)).toMatchObject({ kind: 'more', hidden: 450 - GROUP_RENDER_CAP });
  });

  it('states the withheld count rather than implying it', () => {
    // §12.4 — under-reporting that looks complete is this product's worst failure.
    const rows = flattenRows(many, new Set(['DSA-COL-001']));
    const more = rows.find((row) => row.kind === 'more');
    expect(more?.kind === 'more' ? more.hidden : 0).toBe(350);
  });

  it('raises the cap for one group without affecting the others', () => {
    const groups = groupByRule([
      ...Array.from({ length: 450 }, (_, i) => header({ id: `a${String(i)}` })),
      ...Array.from({ length: 450 }, (_, i) =>
        header({ id: `b${String(i)}`, ruleId: 'DSA-COL-002' }),
      ),
    ]);
    const rows = flattenRows(
      groups,
      new Set(['DSA-COL-001', 'DSA-COL-002']),
      new Map([['DSA-COL-001', 300]]),
    );

    const first = rows.filter((row) => row.kind === 'issue' && row.groupKey === 'DSA-COL-001');
    const second = rows.filter((row) => row.kind === 'issue' && row.groupKey === 'DSA-COL-002');

    expect(first).toHaveLength(300);
    expect(second).toHaveLength(GROUP_RENDER_CAP);
  });

  it('adds no more row when the group fits', () => {
    const small = groupByRule([header(), header()]);
    const rows = flattenRows(small, new Set(['DSA-COL-001']));
    expect(rows.some((row) => row.kind === 'more')).toBe(false);
  });

  it('bounds a fully expanded 31-group list', () => {
    // The worst case a user can reach in one pass: every group expanded, every one of
    // them enormous. 31 × 100 headers and caps is a DOM every browser renders.
    const groups = groupByRule(
      Array.from({ length: 20_000 }, (_, i) => header({ id: `z${String(i)}` })),
    );
    const rows = flattenRows(groups, new Set(groups.map((g) => g.key)));
    expect(rows.length).toBeLessThanOrEqual(GROUP_RENDER_CAP + 2);
  });
});

describe('visibleRange — the virtualisation seam', () => {
  /**
   * Unused by the current list, and tested anyway.
   *
   * The claim made in `lib/rows.ts` is that windowing is a later *slice* rather than a
   * later *rewrite*. A seam nobody has exercised is a claim, not a seam.
   */
  it('covers the viewport plus overscan', () => {
    const range = visibleRange(0, 440, 44, 1_000);
    expect(range.start).toBe(0);
    expect(range.end).toBeGreaterThanOrEqual(10);
  });

  it('offsets by the scroll position', () => {
    const range = visibleRange(4_400, 440, 44, 1_000, 0);
    expect(range.start).toBe(100);
    expect(range.padTop).toBe(4_400);
  });

  it('pads so the scrollbar reflects the whole list', () => {
    const range = visibleRange(0, 440, 44, 1_000, 0);
    expect(range.padTop + (range.end - range.start) * 44 + range.padBottom).toBe(1_000 * 44);
  });

  it('never runs past the end', () => {
    const range = visibleRange(99_999, 440, 44, 20);
    expect(range.end).toBeLessThanOrEqual(20);
    expect(range.padBottom).toBe(0);
  });

  it('handles an empty list without dividing by zero', () => {
    expect(visibleRange(0, 440, 44, 0)).toEqual({ start: 0, end: 0, padTop: 0, padBottom: 0 });
    expect(visibleRange(0, 440, 0, 10)).toEqual({ start: 0, end: 0, padTop: 0, padBottom: 0 });
  });
});

// ── topPriority ────────────────────────────────────────────────────────────

describe('topPriority — what to fix first', () => {
  const groups = () =>
    groupByRule([
      header({ ruleId: 'DSA-TYP-001', severity: 'high', occurrenceCount: 900 }),
      header({ ruleId: 'DSA-COL-001', severity: 'medium', occurrenceCount: 40 }),
    ]);

  /**
   * **The recommender decides, not this function.** Walking `recommendations` in their
   * own order is what keeps the card and the Overview's headline recommendation from
   * ever disagreeing — re-sorting here would be a second ranking policy.
   */
  it('follows the recommender’s order, not the list’s', () => {
    const priority = topPriority(groups(), [
      { ruleIds: ['DSA-COL-001'], estimatedScoreGain: 11.4 },
      { ruleIds: ['DSA-TYP-001'], estimatedScoreGain: 3.2 },
    ]);

    // `DSA-TYP-001` heads the list — higher severity, 900 occurrences — but the
    // recommender says the colour rule is worth more, and it wins.
    expect(priority?.group.ruleId).toBe('DSA-COL-001');
    expect(priority?.estimatedScoreGain).toBe(11.4);
  });

  it('skips a recommendation whose rule the filters have hidden', () => {
    const priority = topPriority(groupByRule([header({ ruleId: 'DSA-COL-001' })]), [
      { ruleIds: ['DSA-SPC-001'], estimatedScoreGain: 20 },
      { ruleIds: ['DSA-COL-001'], estimatedScoreGain: 2 },
    ]);

    expect(priority?.group.ruleId).toBe('DSA-COL-001');
  });

  /** No estimate is honest; a fabricated one is not. */
  it('falls back to the first group with no estimate', () => {
    const priority = topPriority(groups(), []);

    expect(priority?.group.ruleId).toBe('DSA-TYP-001');
    expect(priority?.estimatedScoreGain).toBeNull();
  });

  it('returns null when nothing is visible, so no card renders', () => {
    expect(topPriority([], [{ ruleIds: ['DSA-COL-001'], estimatedScoreGain: 5 }])).toBeNull();
  });

  it('is stable across calls', () => {
    const list = groups();
    const recommendations = [{ ruleIds: ['DSA-TYP-001'], estimatedScoreGain: 1 }];
    expect(topPriority(list, recommendations)).toEqual(topPriority(list, recommendations));
  });
});
