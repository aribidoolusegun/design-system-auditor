import { describe, expect, it, vi } from 'vitest';
import type { IssueHeader } from '../../types/index';
import { IssueList } from './IssueList';
import { flattenRows, groupByRule, type Row } from '../lib/rows';
import { render } from '../test-utils';

/**
 * The issue list and its roving tabindex — `UI_SPEC.md` §6, §14.3.
 *
 * §14.3's rules are the ones most likely to regress silently: a second `tabIndex={0}`
 * or an `aria-setsize` counting rendered rows breaks the list for keyboard and screen
 * reader users while looking completely fine on screen.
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
    occurrenceCount: 3,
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

function rowsFor(expanded: readonly string[] = []): readonly Row[] {
  const issues = [
    header({ ruleId: 'DSA-COL-001', severity: 'high' }),
    header({ ruleId: 'DSA-COL-001', severity: 'high' }),
    header({ ruleId: 'DSA-COL-002', severity: 'low' }),
  ];
  return flattenRows(groupByRule(issues), new Set(expanded));
}

function list(rows: readonly Row[], focused = 0, selectedKey: string | null = null) {
  return (
    <IssueList
      rows={rows}
      focused={focused}
      selectedKey={selectedKey}
      tabIndexFor={(index) => (index === focused ? 0 : -1)}
      onKeyDown={() => false}
      onActivate={vi.fn()}
      onFocus={vi.fn()}
    />
  );
}

const items = (container: HTMLElement) => [...container.querySelectorAll('[role="treeitem"]')];

describe('§14.3 roving tabindex', () => {
  it('is a tree with a single tab stop', async () => {
    const view = await render(list(rowsFor()));

    expect(view.container.querySelector('[role="tree"]')).not.toBeNull();
    const focusable = items(view.container).filter((el) => el.getAttribute('tabindex') === '0');
    expect(focusable).toHaveLength(1);
    view.unmount();
  });

  it('moves the single tab stop with the focused index', async () => {
    const view = await render(list(rowsFor(), 1));
    const tabIndexes = items(view.container).map((el) => el.getAttribute('tabindex'));

    expect(tabIndexes).toEqual(['-1', '0']);
    view.unmount();
  });

  it('every other row is removed from tab order', async () => {
    const view = await render(list(rowsFor(['DSA-COL-001'])));
    const minusOne = items(view.container).filter((el) => el.getAttribute('tabindex') === '-1');

    // Four rows: two headers plus two children. One carries 0, so three carry -1.
    expect(minusOne).toHaveLength(3);
    view.unmount();
  });
});

describe('§14.3 announced counts are logical', () => {
  it('aria-setsize counts the model, not the DOM', async () => {
    const rows = rowsFor(['DSA-COL-001']);
    const view = await render(list(rows));

    for (const item of items(view.container)) {
      expect(item.getAttribute('aria-setsize')).toBe(String(rows.length));
    }
    view.unmount();
  });

  it('aria-posinset is one-based and sequential', async () => {
    const view = await render(list(rowsFor(['DSA-COL-001'])));
    const positions = items(view.container).map((el) => el.getAttribute('aria-posinset'));

    expect(positions).toEqual(['1', '2', '3', '4']);
    view.unmount();
  });

  it('nests children one level deeper than their group', async () => {
    const view = await render(list(rowsFor(['DSA-COL-001'])));
    const levels = items(view.container).map((el) => el.getAttribute('aria-level'));

    expect(levels).toEqual(['1', '2', '2', '1']);
    view.unmount();
  });

  it('marks groups expanded or collapsed, and never marks a leaf', async () => {
    const view = await render(list(rowsFor(['DSA-COL-001'])));
    const expandedAttrs = items(view.container).map((el) => el.getAttribute('aria-expanded'));

    // Group, child, child, group. A leaf with `aria-expanded` announces as a
    // collapsed branch that never opens.
    expect(expandedAttrs).toEqual(['true', null, null, 'false']);
    view.unmount();
  });
});

describe('§3.3 severity is never colour alone', () => {
  it('pairs every dot with a text label', async () => {
    const view = await render(list(rowsFor()));

    // WCAG 1.4.1, and it would be indefensible to fail it in a product that audits
    // accessibility. The label is the assertion; the dot is decoration.
    expect(view.text()).toContain('high');
    expect(view.text()).toContain('low');
    view.unmount();
  });

  it('shows the rule id on a group header', async () => {
    const view = await render(list(rowsFor()));
    expect(view.text()).toContain('DSA-COL-001');
    view.unmount();
  });
});

describe('§6.3 rows', () => {
  it('shows the summed occurrence count on a group', async () => {
    // Two issues at three occurrences each.
    const view = await render(list(rowsFor()));
    expect(view.text()).toContain('6');
    view.unmount();
  });

  it('marks the selected row for assistive technology, not just visually', async () => {
    const rows = rowsFor();
    const key = rows[0]?.key ?? '';
    const view = await render(list(rows, 0, key));

    expect(items(view.container)[0]?.getAttribute('aria-selected')).toBe('true');
    expect(items(view.container)[1]?.getAttribute('aria-selected')).toBe('false');
    view.unmount();
  });

  it('renders nothing but the tree for an empty row list', async () => {
    const view = await render(list([]));
    expect(items(view.container)).toHaveLength(0);
    view.unmount();
  });
});

describe('large lists', () => {
  /**
   * The measurement behind deferring virtualisation.
   *
   * `GROUP_RENDER_CAP` bounds a fully expanded 31-group list at roughly 3,100 rows, so
   * that is the worst case a user can reach. This renders it and times it.
   *
   * **jsdom is not a browser** — it has no layout, no paint and no compositor, so this
   * measures React's reconciliation and DOM construction rather than what a user
   * feels. That is still the half that scales with row count, and a regression that
   * makes it ten times slower here would make it worse in Chrome, not better.
   */
  function bigRows(count: number): readonly Row[] {
    const issues = Array.from({ length: count }, (_, i) =>
      header({ id: `big-${String(i)}`, ruleId: 'DSA-COL-001' }),
    );
    const groups = groupByRule(issues);
    return flattenRows(
      groups,
      new Set(groups.map((g) => g.key)),
      new Map([['DSA-COL-001', count]]),
    );
  }

  it('renders the capped worst case without pathological cost', async () => {
    const rows = bigRows(3_100);

    const started = performance.now();
    const view = await render(list(rows));
    const elapsed = performance.now() - started;

    // 3,100 issues plus the one group header they sit under.
    expect(items(view.container)).toHaveLength(3_101);
    // Generous by design: the assertion is against a pathological regression — an
    // accidental O(n²) in the row model, say — not a frame budget jsdom cannot model.
    expect(elapsed).toBeLessThan(5_000);
    view.unmount();
  });

  it('keeps aria-setsize correct at scale', async () => {
    // The property most likely to be quietly broken by a future windowing change:
    // announcing the rendered count instead of the logical one.
    const rows = bigRows(1_200);
    const view = await render(list(rows));

    expect(items(view.container)[0]?.getAttribute('aria-setsize')).toBe(String(rows.length));
    expect(items(view.container).at(-1)?.getAttribute('aria-posinset')).toBe(String(rows.length));
    view.unmount();
  });

  it('still has exactly one tab stop in a long list', async () => {
    const view = await render(list(bigRows(1_200), 900));
    const stops = items(view.container).filter((el) => el.getAttribute('tabindex') === '0');

    expect(stops).toHaveLength(1);
    view.unmount();
  });
});

/**
 * The `annotation / Components` ambiguity — found on the real Community file,
 * 16 August 2026.
 *
 * `DSA-SPC-002` is value-fingerprinted, so one rule group holds one issue per distinct
 * off-scale padding value. The row rendered the *representative node's* name, and two
 * findings whose first-seen layer happened to share a name became two identical rows
 * with different counts and nothing to explain the difference.
 *
 * The analyser was right; the row was hiding the only field that distinguished them.
 */
describe('two findings under one rule are distinguishable', () => {
  const sameNode = {
    id: '9:9',
    name: 'annotation',
    type: 'FRAME',
    pageId: '0:2',
    pageName: 'Components',
  };

  const rows = flattenRows(
    groupByRule([
      header({
        ruleId: 'DSA-SPC-002',
        category: 'spacing',
        title: '4px padding is off the spacing scale',
        occurrenceCount: 7,
        representative: sameNode,
      }),
      header({
        ruleId: 'DSA-SPC-002',
        category: 'spacing',
        title: '12px padding is off the spacing scale',
        occurrenceCount: 1,
        representative: sameNode,
      }),
    ]),
    new Set(['DSA-SPC-002']),
  );

  it('shows the value that separates them', async () => {
    const text = (await render(list(rows))).text();

    expect(text).toContain('4px padding is off the spacing scale');
    expect(text).toContain('12px padding is off the spacing scale');
  });

  it('still says which layer and page each one points at', async () => {
    // The node did not disappear — it moved to the secondary line. Losing it would
    // trade one ambiguity for another, because a node-fingerprinted rule like
    // `DSA-TYP-001` gives every issue the same title and needs the name to tell rows
    // apart.
    expect((await render(list(rows))).text()).toContain('annotation · Components');
  });

  it('keeps each row′s own occurrence count', async () => {
    const text = (await render(list(rows))).text();

    expect(text).toContain('7');
    expect(text).toContain('1');
  });
});

// ── the M9 hierarchy pass ──────────────────────────────────────────────────

describe('group rows scan without being read', () => {
  const groupRows = (over: Partial<IssueHeader> = {}): readonly Row[] =>
    flattenRows(groupByRule([header(over)]), new Set());

  it('shows the category on the group, so the rule ID is not the only clue', async () => {
    const view = await render(
      <IssueList
        rows={groupRows({ category: 'typography', ruleId: 'DSA-TYP-001' })}
        focused={0}
        selectedKey={null}
        tabIndexFor={() => 0}
        onKeyDown={() => false}
        onActivate={vi.fn()}
        onFocus={vi.fn()}
      />,
    );

    expect(view.text()).toContain('Typography');
    expect(view.text()).toContain('DSA-TYP-001');
    view.unmount();
  });

  it('offers Review on a collapsed group and Hide on an expanded one', async () => {
    const collapsed = await render(
      <IssueList
        rows={groupRows()}
        focused={0}
        selectedKey={null}
        tabIndexFor={() => 0}
        onKeyDown={() => false}
        onActivate={vi.fn()}
        onFocus={vi.fn()}
      />,
    );
    expect(collapsed.text()).toContain('Review');
    collapsed.unmount();

    const expanded = await render(
      <IssueList
        rows={flattenRows(groupByRule([header()]), new Set(['DSA-COL-001']))}
        focused={0}
        selectedKey={null}
        tabIndexFor={() => 0}
        onKeyDown={() => false}
        onActivate={vi.fn()}
        onFocus={vi.fn()}
      />,
    );
    expect(expanded.text()).toContain('Hide');
    expanded.unmount();
  });

  /**
   * **The affordance must not become a second tab stop.** §14.3 requires exactly one
   * per composite widget, and a nested `<button>` inside a `treeitem` would break the
   * roving tabindex while looking perfectly fine on screen.
   */
  it('adds no focusable control inside a row', async () => {
    const view = await render(
      <IssueList
        rows={groupRows()}
        focused={0}
        selectedKey={null}
        tabIndexFor={(index) => (index === 0 ? 0 : -1)}
        onKeyDown={() => false}
        onActivate={vi.fn()}
        onFocus={vi.fn()}
      />,
    );

    expect(view.container.querySelectorAll('button')).toHaveLength(0);
    expect(view.container.querySelectorAll('[tabindex="0"]')).toHaveLength(1);
    view.unmount();
  });

  it('thousand-separates large counts', async () => {
    const view = await render(
      <IssueList
        rows={groupRows({ occurrenceCount: 4409 })}
        focused={0}
        selectedKey={null}
        tabIndexFor={() => 0}
        onKeyDown={() => false}
        onActivate={vi.fn()}
        onFocus={vi.fn()}
      />,
    );

    expect(view.text()).toContain('4,409');
    view.unmount();
  });
});
