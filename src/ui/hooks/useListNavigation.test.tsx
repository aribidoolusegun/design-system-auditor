import { describe, expect, it, vi } from 'vitest';
import type { IssueHeader, RuleId } from '../../types/index';
import { flattenRows, groupByRule, type Row } from '../lib/rows';
import { useListNavigation, type ListNavigation } from './useListNavigation';
import { render } from '../test-utils';

/**
 * Keyboard navigation — `UI_SPEC.md` §14.2, §14.3.
 *
 * Driven through a real mounted component rather than by calling the hook, because a
 * hook that only works outside React is not the thing being shipped. The harness
 * exposes the hook's return value so assertions can read focus as a number rather than
 * inferring it from markup.
 */

let counter = 0;

function header(ruleId: RuleId): IssueHeader {
  counter += 1;
  return {
    id: `i${String(counter)}`,
    fingerprint: `fp${String(counter)}`,
    ruleId,
    category: 'colour',
    severity: 'medium',
    confidence: 'certain',
    suppressed: false,
    title: 'Duplicate raw colour',
    occurrenceCount: 1,
    representative: { id: '1:2', name: 'Button', type: 'FRAME', pageId: '0:1', pageName: 'P' },
    hasFix: false,
  };
}

/** Two groups of two. Four rows expanded, two collapsed. */
function makeRows(expanded: readonly string[]): readonly Row[] {
  const issues = [
    header('DSA-COL-001'),
    header('DSA-COL-001'),
    header('DSA-COL-002'),
    header('DSA-COL-002'),
  ];
  return flattenRows(groupByRule(issues), new Set(expanded));
}

interface Harness {
  readonly nav: ListNavigation;
  press: (key: string, target?: 'list' | 'input') => Promise<void>;
}

async function mount(
  rows: readonly Row[],
  handlers: {
    onToggleGroup?: (key: string) => void;
    onActivate?: (row: Row) => void;
  } = {},
): Promise<Harness & { unmount: () => void }> {
  let captured: ListNavigation | null = null;

  function Probe(): React.JSX.Element {
    const nav = useListNavigation({
      rows,
      onToggleGroup: handlers.onToggleGroup ?? (() => undefined),
      onActivate: handlers.onActivate ?? (() => undefined),
    });
    captured = nav;

    return (
      <div
        data-testid="list"
        onKeyDown={(event) => {
          nav.onKeyDown(event);
        }}
      >
        <input data-testid="input" />
      </div>
    );
  }

  const view = await render(<Probe />);

  return {
    get nav() {
      if (captured === null) throw new Error('hook did not run');
      return captured;
    },
    press: async (key, target = 'list') => {
      const element = view.container.querySelector(`[data-testid="${target}"]`);
      await view.flush(() => {
        element?.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true }));
      });
    },
    unmount: () => {
      view.unmount();
    },
  };
}

describe('§14.2 movement', () => {
  it('starts focused on the first row', async () => {
    const harness = await mount(makeRows([]));
    expect(harness.nav.focused).toBe(0);
    harness.unmount();
  });

  it('ArrowDown and ArrowUp move by one', async () => {
    const harness = await mount(makeRows([]));

    await harness.press('ArrowDown');
    expect(harness.nav.focused).toBe(1);

    await harness.press('ArrowUp');
    expect(harness.nav.focused).toBe(0);
    harness.unmount();
  });

  it('j and k move too', async () => {
    // §14.2: "not affectation — the users most likely to run a 400-issue triage pass
    // are the ones most likely to reach for them, and they cost nothing to support."
    const harness = await mount(makeRows([]));

    await harness.press('j');
    expect(harness.nav.focused).toBe(1);

    await harness.press('k');
    expect(harness.nav.focused).toBe(0);
    harness.unmount();
  });

  it('clamps at both ends rather than wrapping', async () => {
    const harness = await mount(makeRows([]));

    await harness.press('ArrowUp');
    expect(harness.nav.focused).toBe(0);

    await harness.press('End');
    expect(harness.nav.focused).toBe(1);

    await harness.press('ArrowDown');
    expect(harness.nav.focused).toBe(1);
    harness.unmount();
  });

  it('Home and End reach the true first and last', async () => {
    const harness = await mount(makeRows(['DSA-COL-001', 'DSA-COL-002']));

    await harness.press('End');
    expect(harness.nav.focused).toBe(5);

    await harness.press('Home');
    expect(harness.nav.focused).toBe(0);
    harness.unmount();
  });

  it('suppresses single-letter bindings while a text input holds focus', async () => {
    // §14.2. Without this, typing "junk" into the filter box walks the list.
    const harness = await mount(makeRows([]));

    await harness.press('j', 'input');
    expect(harness.nav.focused).toBe(0);

    // Arrows still work from an input — they are not text.
    await harness.press('ArrowDown', 'input');
    expect(harness.nav.focused).toBe(1);
    harness.unmount();
  });
});

describe('§14.2 expand and collapse', () => {
  it('ArrowRight expands a collapsed group', async () => {
    const onToggleGroup = vi.fn();
    const harness = await mount(makeRows([]), { onToggleGroup });

    await harness.press('ArrowRight');
    expect(onToggleGroup).toHaveBeenCalledWith('DSA-COL-001');
    harness.unmount();
  });

  it('ArrowRight on an expanded group moves to its first child', async () => {
    const onToggleGroup = vi.fn();
    const harness = await mount(makeRows(['DSA-COL-001']), { onToggleGroup });

    await harness.press('ArrowRight');
    expect(onToggleGroup).not.toHaveBeenCalled();
    expect(harness.nav.focused).toBe(1);
    harness.unmount();
  });

  it('ArrowLeft collapses an expanded group', async () => {
    const onToggleGroup = vi.fn();
    const harness = await mount(makeRows(['DSA-COL-001']), { onToggleGroup });

    await harness.press('ArrowLeft');
    expect(onToggleGroup).toHaveBeenCalledWith('DSA-COL-001');
    harness.unmount();
  });

  it('ArrowLeft on a child returns to its parent', async () => {
    const harness = await mount(makeRows(['DSA-COL-001']));

    await harness.press('ArrowDown');
    expect(harness.nav.focused).toBe(1);

    await harness.press('ArrowLeft');
    // Back to the header the user came from, not to row zero.
    expect(harness.nav.focused).toBe(0);
    harness.unmount();
  });
});

describe('§14.2 activation', () => {
  it('Enter activates the focused row and selects it', async () => {
    const onActivate = vi.fn();
    const rows = makeRows([]);
    const harness = await mount(rows, { onActivate });

    await harness.press('Enter');

    expect(onActivate).toHaveBeenCalledWith(rows[0]);
    expect(harness.nav.selectedKey).toBe(rows[0]?.key);
    harness.unmount();
  });

  it('selection survives a focus move', async () => {
    // Selection and focus are different things: the canvas keeps showing the layer you
    // chose while you keep reading down the list.
    const rows = makeRows([]);
    const harness = await mount(rows);

    await harness.press('Enter');
    await harness.press('ArrowDown');

    expect(harness.nav.focused).toBe(1);
    expect(harness.nav.selectedKey).toBe(rows[0]?.key);
    harness.unmount();
  });

  it('ignores keys it does not handle', async () => {
    const harness = await mount(makeRows([]));
    await harness.press('q');
    expect(harness.nav.focused).toBe(0);
    harness.unmount();
  });

  it('does nothing on an empty list rather than throwing', async () => {
    const harness = await mount([]);
    await harness.press('ArrowDown');
    expect(harness.nav.focused).toBe(0);
    harness.unmount();
  });
});

describe('§14.3 exactly one tab stop', () => {
  it('reports tabIndex 0 for the focused row and -1 for the rest', async () => {
    const harness = await mount(makeRows([]));

    expect(harness.nav.tabIndexFor(0)).toBe(0);
    expect(harness.nav.tabIndexFor(1)).toBe(-1);

    await harness.press('ArrowDown');

    expect(harness.nav.tabIndexFor(0)).toBe(-1);
    expect(harness.nav.tabIndexFor(1)).toBe(0);
    harness.unmount();
  });
});
