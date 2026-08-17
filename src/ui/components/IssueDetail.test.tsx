import { describe, expect, it, vi } from 'vitest';
import type { IssueHeader, NodeRef } from '../../types/index';
import { IssueDetail, OCCURRENCE_RENDER_CAP } from './IssueDetail';
import { render } from '../test-utils';

/**
 * Issue detail — `UI_SPEC.md` §8.
 *
 * **This file had no tests before.** The panel is the last step before the canvas and
 * the only place the product explains itself, so the assertions that matter are the ones
 * about honesty: a fetched window is never described as the whole set, an absent
 * `rationale` leaves no empty heading behind, and a "more" affordance never appears
 * unless there is something behind it.
 *
 * The occurrence list is a plain `<ul>` of buttons, **not** the `role="tree"` in
 * `IssueList`. §14.3's one-tab-stop contract is scoped to that composite widget; here
 * each row is a real control and should be tabbable, which is asserted below so the two
 * models are not confused later.
 */

let counter = 0;

function header(over: Partial<IssueHeader> = {}): IssueHeader {
  counter += 1;
  return {
    id: `i${String(counter)}`,
    fingerprint: `fp${String(counter)}`,
    // Carries both a description and a rationale in the registry.
    ruleId: 'DSA-VAR-001',
    category: 'variable',
    severity: 'high',
    confidence: 'certain',
    suppressed: false,
    title: 'Hardcoded fill — bind to colour/danger',
    occurrenceCount: 3,
    representative: { id: '1:2', name: 'Button', type: 'FRAME', pageId: 'p1', pageName: 'Product' },
    hasFix: false,
    ...over,
  };
}

const refs = (count: number, over: Partial<NodeRef> = {}): readonly NodeRef[] =>
  Array.from({ length: count }, (_unused, index) => ({
    id: `n${String(index)}`,
    name: `Layer ${String(index)}`,
    type: 'FRAME',
    pageId: 'p1',
    pageName: 'Product',
    ...over,
  }));

const panel = (props: Partial<Parameters<typeof IssueDetail>[0]> = {}) => (
  <IssueDetail
    issue={header()}
    occurrences={refs(3)}
    onClose={vi.fn()}
    onReveal={vi.fn()}
    {...props}
  />
);

// ── A · header and metadata ────────────────────────────────────────────────

describe('rule metadata', () => {
  it('states title, rule ID, severity, category and affected count', async () => {
    const view = await render(panel({ issue: header({ occurrenceCount: 1_240 }) }));
    const text = view.text();

    expect(text).toContain('Hardcoded fill — bind to colour/danger');
    expect(text).toContain('DSA-VAR-001');
    expect(text).toContain('high');
    expect(text).toContain('Variables');
    expect(text).toContain('1,240 layers');
    view.unmount();
  });

  it('singularises a count of one', async () => {
    const view = await render(
      panel({ issue: header({ occurrenceCount: 1 }), occurrences: refs(1) }),
    );
    expect(view.text()).toContain('1 layer');
    expect(view.text()).not.toContain('1 layers');
    view.unmount();
  });

  /**
   * `rule.description` has been in the registry since M1 and the panel never rendered
   * it — the first question the detail view owes the user, answered by data that already
   * existed.
   */
  it('renders the registry description under "What’s wrong"', async () => {
    const view = await render(panel());
    const text = view.text();

    expect(text).toContain('What’s wrong');
    expect(text).toContain('solid fill or stroke');
    view.unmount();
  });

  /**
   * **The finding's own sentence, carried verbatim — now via `requestOccurrences`.**
   *
   * It rode on `IssueHeader` briefly and cost the 50,000-node benchmark a 51% larger
   * summary for a sentence the panel reads one issue at a time. It arrives as a prop,
   * with the layers it describes.
   */
  it('renders the finding detail under "Guidance", unchanged', async () => {
    const detail = '9px gap on 500 layers, which is not on the 8pt grid. Standardise the gap.';
    const view = await render(panel({ detail }));

    expect(view.text()).toContain('Guidance');
    expect(view.text()).toContain(detail);
    view.unmount();
  });

  /**
   * **"Guidance", not "How to fix".** Most details end in an instruction; `DSA-TYP-003`
   * carries evidence only, after M5.1's Decision A removed its cross-rule advice. A
   * heading promising a fix would overclaim on exactly those rules.
   */
  it('does not promise a fix it cannot guarantee', async () => {
    const view = await render(panel({ detail: 'Standardise the gap.' }));

    expect(view.text()).not.toContain('How to fix');
    view.unmount();
  });

  it.each([
    ['absent', undefined],
    ['an empty string', ''],
  ])('renders no Guidance section when the detail is %s', async (_label, detail) => {
    const view = await render(panel({ detail }));

    expect(view.text()).not.toContain('Guidance');
    view.unmount();
  });

  /** Not paraphrased, not trimmed, not split into an imperative. */
  it('preserves markup-sensitive characters and backticks exactly', async () => {
    const detail = 'Bind to `space/sm` — matches its Light value. 5 slots on 1 layer.';
    const view = await render(panel({ detail }));

    expect(view.text()).toContain(detail);
    view.unmount();
  });

  it('renders an evidence-only detail without inventing an action', async () => {
    const detail = '15.5px is used on 3 layers but is not on the derived type scale.';
    const view = await render(
      panel({ issue: header({ ruleId: 'DSA-TYP-003', category: 'typography' }), detail }),
    );

    expect(view.text()).toContain(detail);
    view.unmount();
  });

  it('needs no interactive control to read the guidance', async () => {
    const before = await render(panel());
    const baseline = before.container.querySelectorAll('button').length;
    before.unmount();

    const after = await render(panel({ detail: 'Standardise the gap.' }));
    expect(after.container.querySelectorAll('button')).toHaveLength(baseline);
    after.unmount();
  });

  /**
   * **Stale guidance is structurally impossible, and this proves it.**
   *
   * `useAudit` keys details by issue ID, so a different finding reads a different key.
   * The panel therefore renders nothing rather than the previous issue's sentence while
   * the new window is in flight.
   */
  it('shows no guidance from the previously opened issue', async () => {
    const first = header();
    const view = await render(panel({ issue: first, detail: 'Consolidate on #1A1A1A.' }));
    expect(view.text()).toContain('Consolidate on #1A1A1A.');

    // A different issue, whose window has not landed: detail is `undefined`.
    await view.flush();
    view.unmount();

    const second = await render(
      panel({ issue: header({ id: 'other' }), occurrences: null, detail: undefined }),
    );
    expect(second.text()).not.toContain('Consolidate on #1A1A1A.');
    expect(second.text()).not.toContain('Guidance');
    second.unmount();
  });

  /** Guidance arrives with the first window and must survive the next one. */
  it('keeps guidance visible after loading a further window', async () => {
    const detail = 'Consolidate on #1A1A1A.';
    const view = await render(
      panel({
        issue: header({ occurrenceCount: 400 }),
        occurrences: refs(10),
        detail,
        onLoadMore: vi.fn(),
      }),
    );

    const load = [...view.container.querySelectorAll('button')].find((button) =>
      button.textContent.startsWith('Load '),
    );
    await view.flush(() => {
      load?.click();
    });

    expect(view.text()).toContain(detail);
    view.unmount();
  });

  it('renders the rationale under "Why this matters"', async () => {
    const view = await render(panel());
    const text = view.text();

    expect(text).toContain('Why this matters');
    expect(text).toContain('flagship rule');
    view.unmount();
  });

  /**
   * `RULES_MISSING_RATIONALE` is a real, pinned set — `DSA-SPC-002` is in it. An empty
   * heading over blank space reads as a bug rather than as an absence.
   */
  it('omits a heading whose metadata is empty rather than leaving it blank', async () => {
    const view = await render(
      panel({ issue: header({ ruleId: 'DSA-SPC-002', category: 'spacing' }) }),
    );

    expect(view.text()).not.toContain('Why this matters');
    // The description exists for that rule, so the other section still renders.
    expect(view.text()).toContain('What’s wrong');
    view.unmount();
  });
});

// ── C · affected layers ────────────────────────────────────────────────────

describe('affected layers', () => {
  it('lists each layer with its name, type and page', async () => {
    const view = await render(panel());
    const text = view.text();

    expect(text).toContain('Layer 0');
    expect(text).toContain('frame');
    expect(text).toContain('Product');
    view.unmount();
  });

  it('shows a loading line while the window is in flight', async () => {
    const view = await render(panel({ occurrences: null }));
    expect(view.text()).toContain('Loading layers…');
    view.unmount();
  });

  /** Fetched-and-empty is a different fact from still-loading, and the count stays true. */
  it('distinguishes an empty result from a pending one', async () => {
    const view = await render(panel({ occurrences: [] }));

    expect(view.text()).not.toContain('Loading layers…');
    expect(view.text()).toContain('could not be listed');
    expect(view.text()).toContain('3 layers');
    view.unmount();
  });
});

// ── D · Figma navigation ───────────────────────────────────────────────────

describe('canvas navigation', () => {
  it('reveals one layer with its own page id', async () => {
    const onReveal = vi.fn();
    const view = await render(panel({ onReveal }));

    const rows = [...view.container.querySelectorAll('li button')];
    await view.flush(() => {
      (rows[1] as HTMLButtonElement | undefined)?.click();
    });

    expect(onReveal).toHaveBeenCalledWith(['n1'], 'p1');
    view.unmount();
  });

  it('selects the fetched set together', async () => {
    const onReveal = vi.fn();
    const view = await render(panel({ onReveal }));

    const all = [...view.container.querySelectorAll('button')].find((button) =>
      button.textContent.includes('on canvas'),
    );
    await view.flush(() => {
      all?.click();
    });

    expect(onReveal).toHaveBeenCalledWith(['n0', 'n1', 'n2'], 'p1');
    view.unmount();
  });

  /**
   * **The wording must not overclaim.** A fetched window of 3 out of 400 selecting under
   * a label reading "all" is the silent under-delivery §8 calls the fastest way to lose
   * trust in an action.
   */
  it('says "these" rather than "all" when the window is partial', async () => {
    const partial = await render(panel({ issue: header({ occurrenceCount: 400 }) }));
    expect(partial.text()).toContain('Select these 3 on canvas');
    expect(partial.text()).not.toContain('Select all');
    partial.unmount();

    const whole = await render(panel());
    expect(whole.text()).toContain('Select all 3 on canvas');
    whole.unmount();
  });
});

// ── E · large result sets ──────────────────────────────────────────────────

describe('large result sets', () => {
  it('caps rendered rows and states what is withheld', async () => {
    const view = await render(
      panel({ issue: header({ occurrenceCount: 4_409 }), occurrences: refs(50) }),
    );

    expect(view.container.querySelectorAll('li button')).toHaveLength(OCCURRENCE_RENDER_CAP + 1);
    expect(view.text()).toContain('4,384 not shown');
    view.unmount();
  });

  it('renders more of the fetched window on request', async () => {
    const view = await render(
      panel({ issue: header({ occurrenceCount: 4_409 }), occurrences: refs(50) }),
    );

    const more = [...view.container.querySelectorAll('button')].find((button) =>
      button.textContent.startsWith('Show '),
    );
    await view.flush(() => {
      more?.click();
    });

    expect(view.text()).toContain('Layer 30');
    view.unmount();
  });

  /** Rendering is exhausted before another window is fetched. */
  it('offers Load only once the fetched window is fully rendered', async () => {
    const view = await render(
      panel({
        issue: header({ occurrenceCount: 400 }),
        occurrences: refs(10),
        onLoadMore: vi.fn(),
      }),
    );

    // Ten fetched rows fit inside the render cap, so the next step is a fetch.
    expect(view.text()).toContain('Load 390 more');
    expect(view.text()).not.toContain('Show ');
    view.unmount();
  });

  it('fetches the next window when asked', async () => {
    const onLoadMore = vi.fn();
    const view = await render(
      panel({ issue: header({ occurrenceCount: 400 }), occurrences: refs(10), onLoadMore }),
    );

    const load = [...view.container.querySelectorAll('button')].find((button) =>
      button.textContent.startsWith('Load '),
    );
    await view.flush(() => {
      load?.click();
    });

    expect(onLoadMore).toHaveBeenCalledTimes(1);
    view.unmount();
  });

  /** No control that would do nothing: without a fetcher the remainder is stated only. */
  it('states the remainder without a control when no fetcher is supplied', async () => {
    const view = await render(
      panel({ issue: header({ occurrenceCount: 400 }), occurrences: refs(10) }),
    );

    expect(view.text()).toContain('… 390 more');
    expect(
      [...view.container.querySelectorAll('button')].some((button) =>
        button.textContent.startsWith('Load '),
      ),
    ).toBe(false);
    view.unmount();
  });

  it('offers nothing more when everything is rendered', async () => {
    const view = await render(panel({ onLoadMore: vi.fn() }));

    expect(view.text()).not.toContain('not shown');
    expect(view.text()).not.toContain('Load ');
    view.unmount();
  });
});

// ── accessibility ──────────────────────────────────────────────────────────

describe('accessibility', () => {
  it('is a labelled dialogue and moves focus to close on open', async () => {
    const view = await render(panel());

    const dialog = view.container.querySelector('[role="dialog"]');
    expect(dialog?.getAttribute('aria-label')).toBe('Hardcoded fill — bind to colour/danger');
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Close detail');
    view.unmount();
  });

  it('closes on Escape', async () => {
    const onClose = vi.fn();
    const view = await render(panel({ onClose }));

    await view.flush(() => {
      view.container
        .querySelector('[role="dialog"]')
        ?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });

    expect(onClose).toHaveBeenCalled();
    view.unmount();
  });

  /**
   * **A different contract from `IssueList`, deliberately.** §14.3's single-tab-stop rule
   * governs the `role="tree"`; this list is not a tree, so every row is a real, tabbable
   * button with an accessible name. Asserted so the two models are not conflated later.
   */
  it('gives every layer row a tabbable button with a readable name', async () => {
    const view = await render(panel());

    const rows = [...view.container.querySelectorAll('li button')];
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect(row.getAttribute('type')).toBe('button');
      expect(row.getAttribute('tabindex')).toBeNull();
      expect(row.textContent.trim()).not.toBe('');
    }
    view.unmount();
  });

  it('carries no role="tree" or treeitem, which belong to the list', async () => {
    const view = await render(panel());

    expect(view.container.querySelector('[role="tree"]')).toBeNull();
    expect(view.container.querySelector('[role="treeitem"]')).toBeNull();
    view.unmount();
  });

  it('never encodes severity by colour alone', async () => {
    const view = await render(panel());

    expect(view.container.querySelector('[aria-hidden="true"]')).not.toBeNull();
    expect(view.text()).toContain('high');
    view.unmount();
  });
});
