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

import { useEffect, useRef, useState } from 'react';
import type { IssueHeader, NodeRef, RuleCategory, Severity } from '../../types/index';
import { getRule } from '../../types/index';

export interface IssueDetailProps {
  readonly issue: IssueHeader;
  /** Fetched through `requestOccurrences`; `null` while in flight. */
  readonly occurrences: readonly NodeRef[] | null;
  /**
   * The rule's own sentence for **this** issue, arriving with its layers.
   *
   * A prop rather than a field on `issue`, because it travels on `requestOccurrences`
   * rather than in the scan summary — carrying it on every `IssueHeader` cost the
   * 50,000-node benchmark a 51% larger payload for a sentence the panel reads one at a
   * time. `undefined` while the window is in flight, and `undefined` for good if the
   * rule wrote nothing; the section renders in neither case.
   */
  readonly detail?: string | undefined;
  readonly onClose: () => void;
  readonly onReveal: (nodeIds: readonly string[], pageId: string) => void;
  /**
   * Fetches the next window. Omitted where there is nothing more to fetch.
   *
   * The protocol has accepted `offset` since M1 and nothing used it, which is why §8's
   * "… 28 more" line had no route behind it.
   */
  readonly onLoadMore?: (() => void) | undefined;
}

/** How many fetched rows are rendered before the list asks rather than dumps. */
export const OCCURRENCE_RENDER_CAP = 25;

const CATEGORY_LABEL: Readonly<Record<RuleCategory, string>> = {
  colour: 'Colour',
  typography: 'Typography',
  layout: 'Layout',
  spacing: 'Spacing',
  component: 'Component',
  variable: 'Variables',
};

const SEVERITY_COLOUR: Readonly<Record<Severity, string>> = {
  critical: 'var(--sev-critical)',
  high: 'var(--sev-high)',
  medium: 'var(--sev-medium)',
  low: 'var(--sev-low)',
};

/** Shared by both "more" affordances, so they are indistinguishable to the eye. */
const moreButton = {
  display: 'block',
  width: '100%',
  textAlign: 'left',
  padding: '7px 0',
  background: 'none',
  border: 'none',
  color: 'var(--accent)',
  cursor: 'pointer',
  font: "500 11px/16px 'Inter', system-ui, sans-serif",
} as const;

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
  detail,
  onClose,
  onReveal,
  onLoadMore,
}: IssueDetailProps): React.JSX.Element {
  const closeRef = useRef<HTMLButtonElement>(null);
  const rule = getRule(issue.ruleId);

  /**
   * How many fetched rows to render.
   *
   * Two separate bounds, and conflating them is what made "… N more" dead. `shown`
   * bounds the **DOM**; `onLoadMore` bounds the **fetch**. A rule with 4,409 findings
   * fetches fifty at a time and renders twenty-five at a time, so neither the bridge nor
   * the browser is ever handed the whole set.
   */
  const [shown, setShown] = useState(OCCURRENCE_RENDER_CAP);

  // §14.4 — the detail panel is a dialogue and focus moves into it on open. Focus
  // returns to the originating row on close, which the list owns because it is the
  // only thing that knows which row that was.
  useEffect(() => {
    closeRef.current?.focus();
    // A different issue is a different list. Carrying the previous panel's expansion
    // over would open the next finding already scrolled into a state nobody chose.
    setShown(OCCURRENCE_RENDER_CAP);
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
        {/* One metadata line, not four. Rule ID, category and count answer "which rule",
            "which part of the system" and "how big" in the order a triaging user asks
            them — and severity is already in the header above, so it is not repeated. */}
        <p
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            flexWrap: 'wrap',
            margin: '0 0 var(--space-4)',
            color: 'var(--text-tertiary)',
            font: "400 11px/16px 'Inter', system-ui, sans-serif",
          }}
        >
          <span className="mono">{issue.ruleId}</span>
          <span aria-hidden="true">·</span>
          <span>{CATEGORY_LABEL[issue.category]}</span>
          <span aria-hidden="true">·</span>
          <span style={{ fontVariantNumeric: 'tabular-nums' }}>
            {issue.occurrenceCount.toLocaleString('en-GB')}{' '}
            {issue.occurrenceCount === 1 ? 'layer' : 'layers'}
          </span>
        </p>

        {/* **`rule.description` — present in the registry since M1 and never rendered.**
            It is the registry's own one-sentence answer to "what does this detect", which
            is the first question the panel owes the user and the one the title only hints
            at. `issue.title` carries the *value* for a value-fingerprinted rule; this
            carries the *rule*. Both are needed and neither substitutes. */}
        {rule.description !== '' ? (
          <>
            <h3 style={heading}>What&rsquo;s wrong</h3>
            <p
              style={{
                margin: '0 0 var(--space-4)',
                color: 'var(--text-secondary)',
                font: "400 12px/16px 'Inter', system-ui, sans-serif",
              }}
            >
              {rule.description}
            </p>
          </>
        ) : null}

        {/* §8 — "the difference between a linter and a teacher". Rendered only when the
            registry has it: `RULES_MISSING_RATIONALE` is a real, pinned set, and an empty
            heading over blank space reads as a bug rather than as an absence. */}
        {rule.rationale !== '' ? (
          <>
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
          </>
        ) : null}

        {/* **The finding's own sentence, verbatim.**
            Everything above comes from the registry and is identical for every occurrence
            of a rule; this is the only text that names *this* finding's value and what to
            do about it — "9px, which is not on the 8pt grid. Standardise the gap".

            **Headed "Guidance", not "How to fix".** Most details end in an instruction,
            but not all: `DSA-TYP-003` carries evidence only, after M5.1's Decision A
            removed its cross-rule advice. A heading promising a fix would overclaim on
            exactly those rules, and the wording underneath is the analyser's to write.

            Arrives with the layers rather than with the summary, so it appears when they
            do — no second spinner, and no layout jump, because the section is absent until
            there is something to put in it. */}
        {detail !== undefined && detail !== '' ? (
          <>
            <h3 style={heading}>Guidance</h3>
            <p
              style={{
                margin: '0 0 var(--space-4)',
                padding: 'var(--space-2) var(--space-3)',
                borderLeft: '2px solid var(--accent)',
                background: 'var(--bg-base)',
                color: 'var(--text-primary)',
                font: "400 12px/18px 'Inter', system-ui, sans-serif",
              }}
            >
              {detail}
            </p>
          </>
        ) : null}

        <h3 style={heading}>
          Affected · {issue.occurrenceCount.toLocaleString('en-GB')}{' '}
          {issue.occurrenceCount === 1 ? 'layer' : 'layers'}
        </h3>

        {occurrences === null ? (
          // §12.5 — skeletons matching the final row height, no shimmer.
          <p style={{ margin: 0, color: 'var(--text-tertiary)' }}>Loading layers…</p>
        ) : occurrences.length === 0 ? (
          /* Fetched and empty — a different fact from still loading. The count above is
             still true, so this says the layers could not be listed rather than implying
             the finding was withdrawn. */
          <p
            style={{
              margin: 0,
              color: 'var(--text-tertiary)',
              font: "400 12px/16px 'Inter', system-ui, sans-serif",
            }}
          >
            The affected layers could not be listed.
          </p>
        ) : (
          <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {occurrences.slice(0, shown).map((ref) => (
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
                    {/* The node type, which is identity the result already carries and
                        the panel was discarding. Two layers both called "Frame 12" are
                        told apart by their page and their type, not by their name. */}
                    {ref.type !== '' ? (
                      <span className="mono" style={{ color: 'var(--text-tertiary)' }}>
                        {' '}
                        {ref.type.toLowerCase()}
                      </span>
                    ) : null}
                  </span>
                  <span style={{ color: 'var(--text-tertiary)' }}>{ref.pageName} ›</span>
                </button>
              </li>
            ))}

            {/* §8's `… 28 more`, now with something behind it.
                Two bounds, in order. First render more of what was fetched; only then
                fetch another window. Stating the exact remainder against an inexact
                window is `DATA_MODEL.md` §3.3's whole point, and it is the same honesty
                rule §12.4 applies to truncation. */}
            {shown < occurrences.length ? (
              <li>
                <button
                  type="button"
                  onClick={() => {
                    setShown((previous) => previous + OCCURRENCE_RENDER_CAP);
                  }}
                  style={moreButton}
                >
                  Show {Math.min(OCCURRENCE_RENDER_CAP, occurrences.length - shown)} more ·{' '}
                  {(issue.occurrenceCount - shown).toLocaleString('en-GB')} not shown
                </button>
              </li>
            ) : issue.occurrenceCount > occurrences.length ? (
              <li>
                {onLoadMore === undefined ? (
                  <p
                    style={{
                      margin: 0,
                      padding: '7px 0',
                      color: 'var(--text-tertiary)',
                      font: "400 11px/14px 'Inter', system-ui, sans-serif",
                    }}
                  >
                    … {(issue.occurrenceCount - occurrences.length).toLocaleString('en-GB')} more
                  </p>
                ) : (
                  <button type="button" onClick={onLoadMore} style={moreButton}>
                    Load {(issue.occurrenceCount - occurrences.length).toLocaleString('en-GB')} more
                  </button>
                )}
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
            {/* Says what it will actually do. "Select all 31" over a fetched window of
                fifty out of four hundred would be the silent under-delivery §8 calls the
                fastest way to lose trust in an action. */}
            {occurrences.length < issue.occurrenceCount
              ? `Select these ${occurrences.length.toLocaleString('en-GB')} on canvas`
              : `Select all ${occurrences.length.toLocaleString('en-GB')} on canvas`}
          </button>
        ) : null}
      </div>
    </section>
  );
}
