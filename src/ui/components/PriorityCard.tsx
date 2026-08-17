/**
 * "Fix this first" — the answer to the only question a 4,409-issue list cannot answer.
 *
 * **Why this exists.** The Issues tab was a flat list sorted correctly and read
 * hopelessly: severity-then-volume ordering is right, but on a large file the first row
 * looks like the other four thousand, so the user has to *infer* that it matters. The
 * data to say so outright already existed — `ScanSummary.recommendations` carries an
 * unrounded `estimatedScoreGain` per rule, and it was only ever shown on Overview, which
 * is the one tab a user is not on while triaging.
 *
 * **One card, never a list.** A ranked stack of five recommendations is the flat-dump
 * problem again at smaller scale. The whole value is that exactly one thing is obviously
 * next; everything else is a row below.
 *
 * Nothing here computes. It renders a `Priority` chosen in `lib/rows.ts` and calls back.
 */

import type { RuleCategory, Severity } from '../../types/index';
import type { Priority } from '../lib/rows';

const SEVERITY_COLOUR: Readonly<Record<Severity, string>> = {
  critical: 'var(--sev-critical)',
  high: 'var(--sev-high)',
  medium: 'var(--sev-medium)',
  low: 'var(--sev-low)',
};

export const CATEGORY_LABEL: Readonly<Record<RuleCategory, string>> = {
  colour: 'Colour',
  typography: 'Typography',
  layout: 'Layout',
  spacing: 'Spacing',
  component: 'Component',
  variable: 'Variables',
};

export interface PriorityCardProps {
  readonly priority: Priority;
  /** Jumps to this rule's group, expanded. The same route the Overview already uses. */
  readonly onReview: (ruleId: string) => void;
}

export function PriorityCard({ priority, onReview }: PriorityCardProps): React.JSX.Element {
  const { group, estimatedScoreGain } = priority;
  // Rounded for display only — the underlying number stays unrounded, and a gain that
  // rounds to zero is not worth a claim, so it is omitted rather than shown as "+0".
  const gain = estimatedScoreGain === null ? null : Math.round(estimatedScoreGain);

  return (
    <section
      aria-labelledby="dsa-priority-heading"
      style={{
        padding: 'var(--space-3) var(--space-4)',
        borderBottom: '1px solid var(--border-subtle)',
        background: 'var(--bg-raised)',
        display: 'grid',
        gap: 'var(--space-2)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
        <h2
          id="dsa-priority-heading"
          style={{
            margin: 0,
            font: "600 11px/14px 'Inter', system-ui, sans-serif",
            letterSpacing: '0.06em',
            textTransform: 'uppercase',
            color: 'var(--text-tertiary)',
          }}
        >
          Fix this first
        </h2>
        {gain !== null && gain > 0 ? (
          <span
            style={{
              font: "500 11px/1 'Inter', system-ui, sans-serif",
              padding: '3px 7px',
              borderRadius: 999,
              background: 'var(--accent-subtle)',
              color: 'var(--accent)',
            }}
          >
            +{gain} to score
          </span>
        ) : null}
      </div>

      <p
        style={{
          margin: 0,
          font: "500 13px/18px 'Inter', system-ui, sans-serif",
          color: 'var(--text-primary)',
        }}
      >
        {group.title}
      </p>

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 'var(--space-2)',
        }}
      >
        {/* Severity carries a dot *and* a word — WCAG 1.4.1, and indefensible to fail in
            a product that audits accessibility. */}
        <span
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            minWidth: 0,
            font: "400 11px/16px 'Inter', system-ui, sans-serif",
            color: 'var(--text-secondary)',
          }}
        >
          <span
            aria-hidden="true"
            style={{
              width: 6,
              height: 6,
              borderRadius: '50%',
              background: SEVERITY_COLOUR[group.severity],
              flex: '0 0 auto',
            }}
          />
          <span style={{ textTransform: 'uppercase', letterSpacing: '0.04em' }}>
            {group.severity}
          </span>
          <span aria-hidden="true" style={{ color: 'var(--text-tertiary)' }}>
            ·
          </span>
          <span>{CATEGORY_LABEL[group.category]}</span>
          <span aria-hidden="true" style={{ color: 'var(--text-tertiary)' }}>
            ·
          </span>
          <span style={{ fontVariantNumeric: 'tabular-nums' }}>
            {group.occurrences.toLocaleString('en-GB')} layers
          </span>
        </span>

        <button
          type="button"
          onClick={() => {
            onReview(group.ruleId);
          }}
          style={{
            flex: '0 0 auto',
            font: "500 12px/1 'Inter', system-ui, sans-serif",
            padding: '8px 13px',
            borderRadius: 6,
            border: 'none',
            background: 'var(--accent)',
            color: '#fff',
            cursor: 'pointer',
          }}
        >
          Review {group.occurrences.toLocaleString('en-GB')}
        </button>
      </div>
    </section>
  );
}
