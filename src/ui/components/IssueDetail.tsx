/**
 * Issue detail — `UI_SPEC.md` §8.
 *
 * The last step of the M4 workflow before the canvas: what the finding is, why it
 * matters, and which layers carry it.
 *
 * **"Why this matters" is the rule's `rationale`, surfaced verbatim.** §8: "It is the
 * difference between a linter and a teacher, and for a commercial product aimed at
 * teams levelling up their system, the education *is* part of what's being bought."
 *
 * Deferred from §8 with reasons: rich per-rule evidence (swatches, specimens) needs
 * `IssueEvidence` variants, which `DATA_MODEL.md` §3.3 anticipates and no analyser
 * populates yet; the fix and suppress buttons are M7 and M6.
 */

import { useEffect, useRef } from 'react';
import type { IssueHeader, NodeRef, Severity } from '../../types/index';
import { getRule } from '../../types/index';

export interface IssueDetailProps {
  readonly issue: IssueHeader;
  /** Fetched through `requestOccurrences`; `null` while in flight. */
  readonly occurrences: readonly NodeRef[] | null;
  readonly onClose: () => void;
  readonly onReveal: (nodeIds: readonly string[], pageId: string) => void;
}

const SEVERITY_COLOUR: Readonly<Record<Severity, string>> = {
  critical: 'var(--sev-critical)',
  high: 'var(--sev-high)',
  medium: 'var(--sev-medium)',
  low: 'var(--sev-low)',
};

const heading = {
  font: "600 11px/16px 'Inter', system-ui, sans-serif",
  letterSpacing: '0.06em',
  textTransform: 'uppercase',
  color: 'var(--text-tertiary)',
  margin: '0 0 var(--space-2)',
} as const;

export function IssueDetail({
  issue,
  occurrences,
  onClose,
  onReveal,
}: IssueDetailProps): React.JSX.Element {
  const closeRef = useRef<HTMLButtonElement>(null);
  const rule = getRule(issue.ruleId);

  // §14.4 — the detail panel is a dialogue and focus moves into it on open. Focus
  // returns to the originating row on close, which the list owns because it is the
  // only thing that knows which row that was.
  useEffect(() => {
    closeRef.current?.focus();
  }, [issue.id]);

  return (
    <section
      role="dialog"
      aria-modal="false"
      aria-label={issue.title}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          onClose();
        }
      }}
      style={{
        borderTop: '1px solid var(--border-strong)',
        background: 'var(--bg-raised)',
      }}
    >
      <header
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: 'var(--space-3) var(--space-4)',
          borderBottom: '1px solid var(--border-subtle)',
        }}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <span
            aria-hidden="true"
            style={{
              width: 6,
              height: 6,
              borderRadius: '50%',
              background: SEVERITY_COLOUR[issue.severity],
            }}
          />
          <span
            style={{
              font: "400 11px/14px 'Inter', system-ui, sans-serif",
              textTransform: 'uppercase',
              letterSpacing: '0.04em',
              color: 'var(--text-secondary)',
            }}
          >
            {issue.severity} · {issue.confidence}
          </span>
        </span>

        <button
          ref={closeRef}
          type="button"
          onClick={onClose}
          aria-label="Close detail"
          style={{
            background: 'none',
            border: 'none',
            color: 'var(--text-secondary)',
            cursor: 'pointer',
            font: "400 14px/1 'Inter', system-ui, sans-serif",
            padding: 4,
          }}
        >
          ✕
        </button>
      </header>

      <div style={{ padding: 'var(--space-4)' }}>
        <h2
          style={{
            font: "500 13px/18px 'Inter', system-ui, sans-serif",
            color: 'var(--text-primary)',
            margin: '0 0 var(--space-1)',
          }}
        >
          {issue.title}
        </h2>
        <p className="mono" style={{ margin: '0 0 var(--space-4)', color: 'var(--text-tertiary)' }}>
          {issue.ruleId}
        </p>

        <h3 style={heading}>Why this matters</h3>
        <p
          style={{
            margin: '0 0 var(--space-4)',
            color: 'var(--text-secondary)',
            font: "400 12px/16px 'Inter', system-ui, sans-serif",
          }}
        >
          {rule.rationale}
        </p>

        <h3 style={heading}>
          Affected · {issue.occurrenceCount.toLocaleString('en-GB')}{' '}
          {issue.occurrenceCount === 1 ? 'layer' : 'layers'}
        </h3>

        {occurrences === null ? (
          // §12.5 — skeletons matching the final row height, no shimmer.
          <p style={{ margin: 0, color: 'var(--text-tertiary)' }}>Loading layers…</p>
        ) : (
          <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {occurrences.map((ref) => (
              <li key={ref.id}>
                <button
                  type="button"
                  onClick={() => {
                    onReveal([ref.id], ref.pageId);
                  }}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '1fr auto',
                    gap: 'var(--space-2)',
                    width: '100%',
                    textAlign: 'left',
                    padding: '7px 0',
                    background: 'none',
                    border: 'none',
                    borderBottom: '1px solid var(--border-subtle)',
                    color: 'var(--text-primary)',
                    cursor: 'pointer',
                    font: "400 12px/16px 'Inter', system-ui, sans-serif",
                  }}
                >
                  <span
                    style={{
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {ref.name}
                  </span>
                  <span style={{ color: 'var(--text-tertiary)' }}>{ref.pageName} ›</span>
                </button>
              </li>
            ))}

            {/* §8's `… 28 more`. The count is exact even though the window is not — the
                difference between the two is `DATA_MODEL.md` §3.3's whole point. */}
            {issue.occurrenceCount > occurrences.length ? (
              <li
                style={{
                  padding: '7px 0',
                  color: 'var(--text-tertiary)',
                  font: "400 11px/14px 'Inter', system-ui, sans-serif",
                }}
              >
                … {(issue.occurrenceCount - occurrences.length).toLocaleString('en-GB')} more
              </li>
            ) : null}
          </ul>
        )}

        {occurrences !== null && occurrences.length > 1 ? (
          <button
            type="button"
            onClick={() => {
              onReveal(
                occurrences.map((ref) => ref.id),
                occurrences[0]?.pageId ?? '',
              );
            }}
            style={{
              marginTop: 'var(--space-3)',
              font: "500 12px/1 'Inter', system-ui, sans-serif",
              padding: '7px 11px',
              borderRadius: 6,
              border: '1px solid var(--border-strong)',
              background: 'var(--bg-base)',
              color: 'var(--text-primary)',
              cursor: 'pointer',
            }}
          >
            Select all {occurrences.length} on canvas
          </button>
        ) : null}
      </div>
    </section>
  );
}
