import { describe, expect, it, vi } from 'vitest';
import type { IssueHeader } from '../../types/index';
import { PriorityCard } from './PriorityCard';
import { groupByRule, topPriority, type Priority } from '../lib/rows';
import { render } from '../test-utils';

/**
 * "Fix this first" — the one thing a 4,409-issue list could not tell you.
 *
 * The tests that matter are the refusals: no fabricated estimate when the recommender
 * has none, no "+0" when the gain rounds away, and severity never carried by colour
 * alone — which would be indefensible in a product that audits accessibility.
 */

let counter = 0;

function header(over: Partial<IssueHeader> = {}): IssueHeader {
  counter += 1;
  return {
    id: `i${String(counter)}`,
    fingerprint: `fp${String(counter)}`,
    ruleId: 'DSA-TYP-001',
    category: 'typography',
    severity: 'high',
    confidence: 'certain',
    suppressed: false,
    title: 'Text without a text style',
    occurrenceCount: 1_240,
    representative: { id: '1:2', name: 'Label', type: 'TEXT', pageId: 'p', pageName: 'Page 1' },
    hasFix: false,
    ...over,
  };
}

const priorityOf = (gain: number | null): Priority => {
  const groups = groupByRule([header()]);
  const priority = topPriority(
    groups,
    gain === null ? [] : [{ ruleIds: ['DSA-TYP-001'], estimatedScoreGain: gain }],
  );

  // A fixture that produced no priority would silently test nothing.
  if (priority === null) throw new Error('fixture produced no priority');
  return priority;
};

describe('PriorityCard', () => {
  it('states the title, severity, category and affected count', async () => {
    const view = await render(<PriorityCard priority={priorityOf(11.4)} onReview={vi.fn()} />);

    expect(view.text()).toContain('Fix this first');
    expect(view.text()).toContain('Text without a text style');
    expect(view.text()).toContain('high');
    expect(view.text()).toContain('Typography');
    expect(view.text()).toContain('1,240 layers');
    view.unmount();
  });

  it('shows the score impact when the recommender supplied one', async () => {
    const view = await render(<PriorityCard priority={priorityOf(11.4)} onReview={vi.fn()} />);
    expect(view.text()).toContain('+11 to score');
    view.unmount();
  });

  /** A missing estimate is stated by omission. Inventing one would be worse than silence. */
  it('omits the estimate when there is none', async () => {
    const view = await render(<PriorityCard priority={priorityOf(null)} onReview={vi.fn()} />);
    expect(view.text()).not.toContain('to score');
    view.unmount();
  });

  it('omits an estimate that rounds to zero rather than promising "+0"', async () => {
    const view = await render(<PriorityCard priority={priorityOf(0.2)} onReview={vi.fn()} />);
    expect(view.text()).not.toContain('to score');
    view.unmount();
  });

  it('offers Review with the affected count, and calls back with the rule', async () => {
    const onReview = vi.fn();
    const view = await render(<PriorityCard priority={priorityOf(4)} onReview={onReview} />);

    const button = view.container.querySelector('button');
    expect(button?.textContent).toBe('Review 1,240');

    await view.flush(() => {
      button?.click();
    });
    expect(onReview).toHaveBeenCalledWith('DSA-TYP-001');
    view.unmount();
  });

  it('is a real button inside a labelled region', async () => {
    const view = await render(<PriorityCard priority={priorityOf(4)} onReview={vi.fn()} />);

    // A `<section>` with an accessible name, so the card is reachable as a landmark
    // rather than as an unlabelled div of text.
    const section = view.container.querySelector('section');
    expect(section?.getAttribute('aria-labelledby')).not.toBeNull();
    expect(view.container.querySelector('button')?.getAttribute('type')).toBe('button');
    view.unmount();
  });

  /** WCAG 1.4.1 — the dot is decorative; the word carries the meaning. */
  it('never encodes severity by colour alone', async () => {
    const view = await render(<PriorityCard priority={priorityOf(4)} onReview={vi.fn()} />);

    const dots = [...view.container.querySelectorAll('[aria-hidden="true"]')];
    expect(dots.length).toBeGreaterThan(0);
    expect(view.text()).toContain('high');
    view.unmount();
  });
});
