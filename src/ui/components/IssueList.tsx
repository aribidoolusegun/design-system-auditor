/**
 * The issue list — `UI_SPEC.md` §6, §14.3.
 *
 * **The working surface. Everything else in the product exists to get people here and
 * keep them moving.**
 *
 * Three separations, each so that virtualisation is a later slice rather than a later
 * rewrite (`lib/rows.ts` carries the argument):
 *
 * - the **container** renders a flat `Row[]` and owns scrolling
 * - a **row** is a pure function of one `Row` and two booleans
 * - **navigation and selection** live in `useListNavigation`, addressing rows by index
 *
 * Introducing windowing touches the container only.
 */

import type { Severity } from '../../types/index';
import type { Row } from '../lib/rows';
import { CATEGORY_LABEL } from './PriorityCard';

const SEVERITY_COLOUR: Readonly<Record<Severity, string>> = {
  critical: 'var(--sev-critical)',
  high: 'var(--sev-high)',
  medium: 'var(--sev-medium)',
  low: 'var(--sev-low)',
};

/**
 * §3.3 — a dot and a label, always both, always in the same position.
 *
 * "Severity is never encoded by colour alone." A WCAG 1.4.1 requirement, and it would
 * be indefensible to fail it in a product that audits accessibility — but it is also
 * simply better here, because a designer's eye arrives already colour-saturated from
 * the canvas.
 */
function SeverityTag({ severity }: { readonly severity: Severity }): React.JSX.Element {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
      <span
        aria-hidden="true"
        style={{
          width: 6,
          height: 6,
          borderRadius: '50%',
          background: SEVERITY_COLOUR[severity],
          flex: '0 0 auto',
        }}
      />
      <span
        style={{
          font: "400 11px/14px 'Inter', system-ui, sans-serif",
          letterSpacing: '0.04em',
          color: 'var(--text-secondary)',
          textTransform: 'uppercase',
        }}
      >
        {severity}
      </span>
    </span>
  );
}

export interface IssueRowProps {
  readonly row: Row;
  readonly focused: boolean;
  readonly selected: boolean;
  readonly index: number;
  /** Logical total — `aria-setsize` must reflect the model, not what is rendered. */
  readonly setSize: number;
  readonly tabIndex: 0 | -1;
  readonly onActivate: (row: Row) => void;
  readonly onFocus: (index: number) => void;
}

export function IssueRow({
  row,
  focused,
  selected,
  index,
  setSize,
  tabIndex,
  onActivate,
  onFocus,
}: IssueRowProps): React.JSX.Element {
  const isGroup = row.kind === 'group';

  // §12.4 — the withheld count is stated, never implied. A group that quietly showed
  // its first hundred of four hundred would be under-reporting that looks complete.
  if (row.kind === 'more') {
    return (
      <div
        role="treeitem"
        aria-setsize={setSize}
        aria-posinset={index + 1}
        aria-level={2}
        aria-selected={false}
        tabIndex={tabIndex}
        onClick={() => {
          onFocus(index);
          onActivate(row);
        }}
        onFocus={() => {
          onFocus(index);
        }}
        style={{
          minHeight: 'var(--row-height)',
          display: 'flex',
          alignItems: 'center',
          padding: '0 var(--space-4) 0 var(--space-8)',
          background: focused ? 'var(--bg-hover)' : 'transparent',
          borderBottom: '1px solid var(--border-subtle)',
          color: 'var(--accent)',
          cursor: 'pointer',
          font: "500 12px/16px 'Inter', system-ui, sans-serif",
        }}
      >
        Show more · {row.hidden.toLocaleString('en-GB')} not shown
      </div>
    );
  }

  const background = selected
    ? 'var(--bg-active)'
    : focused
      ? 'var(--bg-hover)'
      : isGroup
        ? 'var(--bg-raised)'
        : 'transparent';

  return (
    <div
      role="treeitem"
      // §14.3 — logical counts, not rendered ones. Under virtualisation the rendered
      // count is a dozen; announcing "1 of 12" for a list of four thousand is worse
      // than announcing nothing.
      aria-setsize={setSize}
      aria-posinset={index + 1}
      aria-level={row.depth + 1}
      {...(isGroup ? { 'aria-expanded': row.expanded } : {})}
      aria-selected={selected}
      tabIndex={tabIndex}
      onClick={() => {
        onFocus(index);
        onActivate(row);
      }}
      onFocus={() => {
        onFocus(index);
      }}
      style={{
        display: 'grid',
        gridTemplateColumns: '1fr auto',
        alignItems: 'center',
        gap: 'var(--space-2)',
        minHeight: 'var(--row-height)',
        padding: `0 var(--space-4) 0 ${isGroup ? 'var(--space-4)' : 'var(--space-8)'}`,
        background,
        borderBottom: '1px solid var(--border-subtle)',
        cursor: 'pointer',
      }}
    >
      <span style={{ minWidth: 0 }}>
        <span
          style={{
            display: 'block',
            // A group is the unit of action, an issue is one instance of it. Weight and
            // size carry that difference so the eye can skim group headers without
            // reading them — the flat list's core failure was that every line looked
            // equally important.
            font: isGroup
              ? "600 13px/18px 'Inter', system-ui, sans-serif"
              : "400 12px/18px 'Inter', system-ui, sans-serif",
            color: isGroup ? 'var(--text-primary)' : 'var(--text-secondary)',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {isGroup ? (
            <>
              <span aria-hidden="true" style={{ color: 'var(--text-tertiary)', marginRight: 6 }}>
                {row.expanded ? '▾' : '▸'}
              </span>
              {row.group.title}
            </>
          ) : (
            /**
             * **The issue title, not the node name** — found on the real Community
             * file, 16 August 2026.
             *
             * Under one rule group the rows are separate *issues*, and for a
             * value-fingerprinted rule what separates them is the value: `4px padding`
             * against `12px padding`. Showing the representative node's name instead
             * discarded exactly that, so two SPC-002 findings whose first-seen layer
             * happened to share a name rendered as two identical rows with different
             * counts and no way to tell why.
             *
             * The node has not been lost — it moved to the line below, beside the
             * page. For a node-fingerprinted rule like `DSA-TYP-001`, where every
             * title is the same sentence, that line is what distinguishes the rows.
             */
            row.issue.title
          )}
        </span>

        {/* §6.3 — hover reveals actions, never information. Everything needed to
            decide is visible at rest. */}
        <span
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 'var(--space-2)',
            minWidth: 0,
            overflow: 'hidden',
          }}
        >
          <SeverityTag severity={isGroup ? row.group.severity : row.issue.severity} />
          {/* The category, on the group only. It answers "which part of the system is
              this" without the user reading the rule ID, and it is the third thing the
              hierarchy owes them after *what matters* and *how many*. */}
          {isGroup ? (
            <span
              style={{
                font: "400 11px/1 'Inter', system-ui, sans-serif",
                padding: '3px 6px',
                borderRadius: 4,
                background: 'var(--bg-hover)',
                color: 'var(--text-secondary)',
                flex: '0 0 auto',
              }}
            >
              {CATEGORY_LABEL[row.group.category]}
            </span>
          ) : null}
          <span
            className="mono"
            style={{
              color: 'var(--text-tertiary)',
              fontSize: 11,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {isGroup
              ? row.group.ruleId
              : [row.issue.representative.name, row.issue.representative.pageName]
                  .filter((part) => part !== '')
                  .join(' · ')}
          </span>
        </span>
      </span>

      {/* §6.3 — right-aligned in a fixed column, so the eye can run down it. In a tool
          about consistency, 31 / 18 / 7 should form a column rather than scatter. */}
      <span
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'flex-end',
          gap: 'var(--space-2)',
          flex: '0 0 auto',
        }}
      >
        <span
          className="mono"
          style={{
            minWidth: 36,
            textAlign: 'right',
            color: isGroup ? 'var(--text-primary)' : 'var(--text-secondary)',
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          {(isGroup ? row.group.occurrences : row.issue.occurrenceCount).toLocaleString('en-GB')}
        </span>

        {/* An affordance, not a control. Adding a nested `<button>` would put a second
            tab stop inside a composite widget that `UI_SPEC.md` §14.3 requires to have
            exactly one — so this is `aria-hidden` decoration and the row's own
            activation does the work, which is also what Enter and Space already do. */}
        {isGroup ? (
          <span
            aria-hidden="true"
            style={{
              font: "500 11px/1 'Inter', system-ui, sans-serif",
              color: focused || selected ? 'var(--accent)' : 'var(--text-tertiary)',
              minWidth: 46,
              textAlign: 'right',
            }}
          >
            {row.expanded ? 'Hide' : 'Review'}
          </span>
        ) : null}
      </span>
    </div>
  );
}

export interface IssueListProps {
  readonly rows: readonly Row[];
  readonly focused: number;
  readonly selectedKey: string | null;
  readonly tabIndexFor: (index: number) => 0 | -1;
  readonly onKeyDown: (event: React.KeyboardEvent) => boolean;
  readonly onActivate: (row: Row) => void;
  readonly onFocus: (index: number) => void;
}

export function IssueList({
  rows,
  focused,
  selectedKey,
  tabIndexFor,
  onKeyDown,
  onActivate,
  onFocus,
}: IssueListProps): React.JSX.Element {
  return (
    <div
      role="tree"
      aria-label="Issues"
      // §14.3 — one composite widget with a single tab stop. The container itself is
      // not focusable; exactly one row carries `tabIndex={0}` and the rest `-1`.
      onKeyDown={(event) => {
        if (onKeyDown(event)) event.preventDefault();
      }}
      style={{ outline: 'none' }}
    >
      {rows.map((row, index) => (
        <IssueRow
          key={row.key}
          row={row}
          index={index}
          setSize={rows.length}
          focused={index === focused}
          selected={row.key === selectedKey}
          tabIndex={tabIndexFor(index)}
          onActivate={onActivate}
          onFocus={onFocus}
        />
      ))}
    </div>
  );
}
