/**
 * Filters — `UI_SPEC.md` §7.
 *
 * **Inline, never a separate screen.** §7: "a filter panel you navigate to is a filter
 * you forget is on — the leading cause of *the plugin says there are no issues*
 * support tickets."
 *
 * M4 ships the three filters the audit workflow needs: text, category and severity.
 * §7's page, fixable, suppressed and confidence filters are deferred — page needs the
 * page list that is still carried out of M2, fixable needs `FixDescriptor` (M7), and
 * the confidence toggle is a detection control that moves the score and belongs with
 * the settings tier at M6.
 */

import { useId } from 'react';
import type { RuleCategory, Severity } from '../../types/index';
import { ALL_CATEGORIES, SEVERITY_ORDER, hasActiveFilters, type Filters } from '../lib/rows';

export interface FilterBarProps {
  readonly filters: Filters;
  readonly onChange: (filters: Filters) => void;
  readonly visible: number;
  readonly total: number;
  readonly counts: Readonly<Partial<Record<RuleCategory, number>>>;
}

const CATEGORY_LABEL: Readonly<Record<RuleCategory, string>> = {
  colour: 'Colour',
  typography: 'Type',
  layout: 'Layout',
  spacing: 'Spacing',
  component: 'Cmp',
  variable: 'Var',
};

function chip(active: boolean) {
  return {
    font: "500 11px/1 'Inter', system-ui, sans-serif",
    padding: '6px 9px',
    borderRadius: 999,
    border: `1px solid ${active ? 'var(--accent)' : 'var(--border-subtle)'}`,
    background: active ? 'var(--accent-subtle)' : 'transparent',
    color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
    cursor: 'pointer',
    whiteSpace: 'nowrap' as const,
  };
}

/** Adds or removes one value. Empty means "all", so removing the last is a valid state. */
function toggle<T>(values: readonly T[], value: T): readonly T[] {
  return values.includes(value) ? values.filter((one) => one !== value) : [...values, value];
}

export function FilterBar({
  filters,
  onChange,
  visible,
  total,
  counts,
}: FilterBarProps): React.JSX.Element {
  const searchId = useId();
  const active = hasActiveFilters(filters);

  return (
    <div
      style={{
        padding: 'var(--space-3) var(--space-4)',
        borderBottom: '1px solid var(--border-subtle)',
        display: 'grid',
        gap: 'var(--space-2)',
      }}
    >
      <label htmlFor={searchId} className="sr-only">
        Filter issues
      </label>
      <input
        id={searchId}
        type="search"
        value={filters.text}
        placeholder="Filter issues…"
        onChange={(event) => {
          // §7: "Text search … runs against the in-memory report. No re-scan, ever."
          // Filtering a few thousand headers is well under a frame, so the 120 ms
          // debounce §7 mentions would only add latency to a cheap operation.
          onChange({ ...filters, text: event.target.value });
        }}
        style={{
          font: "400 12px/16px 'Inter', system-ui, sans-serif",
          padding: '7px 9px',
          borderRadius: 6,
          border: '1px solid var(--border-strong)',
          background: 'var(--bg-base)',
          color: 'var(--text-primary)',
          width: '100%',
        }}
      />

      <div
        role="group"
        aria-label="Filter by category"
        style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}
      >
        {ALL_CATEGORIES.filter((category) => (counts[category] ?? 0) > 0).map((category) => (
          <button
            key={category}
            type="button"
            aria-pressed={filters.categories.includes(category)}
            onClick={() => {
              onChange({ ...filters, categories: toggle(filters.categories, category) });
            }}
            style={chip(filters.categories.includes(category))}
          >
            {CATEGORY_LABEL[category]} {counts[category] ?? 0}
          </button>
        ))}
      </div>

      <div
        role="group"
        aria-label="Filter by severity"
        style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}
      >
        {SEVERITY_ORDER.map((severity: Severity) => (
          <button
            key={severity}
            type="button"
            aria-pressed={filters.severities.includes(severity)}
            onClick={() => {
              onChange({ ...filters, severities: toggle(filters.severities, severity) });
            }}
            style={chip(filters.severities.includes(severity))}
          >
            {severity}
          </button>
        ))}
      </div>

      {/* §7 — "Any active filter shows a persistent banner with the visible-versus-total
          count and a one-click clear. Non-dismissible while filters are active. The
          number on screen must never be able to masquerade as the whole truth." */}
      {active ? (
        <p
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 'var(--space-2)',
            margin: 0,
            padding: '6px 8px',
            borderRadius: 6,
            background: 'var(--accent-subtle)',
            color: 'var(--text-secondary)',
            font: "400 11px/14px 'Inter', system-ui, sans-serif",
          }}
        >
          <span>
            {visible} of {total} shown
          </span>
          <button
            type="button"
            onClick={() => {
              onChange({ text: '', categories: [], severities: [], showSuppressed: false });
            }}
            style={{
              font: "500 11px/1 'Inter', system-ui, sans-serif",
              background: 'none',
              border: 'none',
              color: 'var(--accent)',
              cursor: 'pointer',
              padding: 0,
            }}
          >
            Clear
          </button>
        </p>
      ) : null}
    </div>
  );
}
