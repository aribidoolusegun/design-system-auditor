/**
 * Persistent chrome and the non-result states — `UI_SPEC.md` §2.3, §12.
 *
 * §2.3 budgets 164px of persistent chrome in a 640px window and argues it earns its
 * place: scope and scan are needed from every screen, tabs prevent disorientation, and
 * the status bar is where honesty about truncation and staleness lives.
 */

import type { ScanScopeKind } from '../../types/index';

export type TabKey = 'overview' | 'issues';

const bar = {
  display: 'flex',
  alignItems: 'center',
  gap: 'var(--space-2)',
  padding: '0 var(--space-4)',
  borderBottom: '1px solid var(--border-subtle)',
  flex: '0 0 auto',
} as const;

export function Chrome(): React.JSX.Element {
  return (
    <header style={{ ...bar, height: 'var(--chrome-height)' }}>
      <span
        style={{
          font: "600 13px/1 'Inter', system-ui, sans-serif",
          color: 'var(--text-primary)',
        }}
      >
        Design System Auditor
      </span>
    </header>
  );
}

export interface ScopeBarProps {
  readonly scope: ScanScopeKind;
  readonly onScopeChange: (scope: ScanScopeKind) => void;
  readonly onScan: () => void;
  readonly running: boolean;
  readonly canScan: boolean;
}

/**
 * §2.3's scope bar. Also §14.2's guarantee that rescan never depends on a chord:
 * "the `[ Scan ]` button in the scope bar already satisfies this; the binding is an
 * accelerator, never the only route."
 */
export function ScopeBar({
  scope,
  onScopeChange,
  onScan,
  running,
  canScan,
}: ScopeBarProps): React.JSX.Element {
  return (
    <div style={{ ...bar, height: 'var(--scope-height)', justifyContent: 'space-between' }}>
      <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
        <span className="sr-only">Scan scope</span>
        <select
          value={scope}
          onChange={(event) => {
            onScopeChange(event.target.value as ScanScopeKind);
          }}
          style={{
            font: "400 12px/1 'Inter', system-ui, sans-serif",
            padding: '5px 7px',
            borderRadius: 6,
            border: '1px solid var(--border-strong)',
            background: 'var(--bg-base)',
            color: 'var(--text-primary)',
          }}
        >
          {/* `page` is absent: `ScanScope` needs an explicit pageId the iframe cannot
              obtain, and a stale one scans nothing while reporting success. Carried in
              TODO.md against the scope picker, which needs a real page list. */}
          <option value="file">Entire file</option>
          <option value="selection">Selection</option>
        </select>
      </label>

      <button
        type="button"
        onClick={onScan}
        disabled={running || !canScan}
        style={{
          font: "500 12px/1 'Inter', system-ui, sans-serif",
          padding: '7px 13px',
          borderRadius: 6,
          border: '1px solid var(--border-strong)',
          background: running ? 'var(--bg-raised)' : 'var(--accent)',
          color: running ? 'var(--text-secondary)' : '#fff',
          cursor: running ? 'default' : 'pointer',
          opacity: canScan ? 1 : 0.5,
        }}
      >
        {running ? 'Scanning…' : 'Scan'}
      </button>
    </div>
  );
}

export interface TabsProps {
  readonly active: TabKey;
  readonly onChange: (tab: TabKey) => void;
  readonly issueCount: number;
}

/**
 * §4 — counts live in the tabs "so the cost of not navigating is visible".
 *
 * Two tabs, not §4's three: Actions is the bulk-remediation surface and belongs to M7.
 * Adding an empty tab now would advertise a feature that does not exist.
 */
export function Tabs({ active, onChange, issueCount }: TabsProps): React.JSX.Element {
  const tabs: readonly { readonly key: TabKey; readonly label: string }[] = [
    { key: 'overview', label: 'Overview' },
    { key: 'issues', label: `Issues ${String(issueCount)}` },
  ];

  return (
    <div role="tablist" aria-label="Views" style={{ ...bar, height: 'var(--tabs-height)', gap: 0 }}>
      {tabs.map((tab) => (
        <button
          key={tab.key}
          type="button"
          role="tab"
          aria-selected={active === tab.key}
          onClick={() => {
            onChange(tab.key);
          }}
          style={{
            font: "500 12px/1 'Inter', system-ui, sans-serif",
            padding: '0 var(--space-3)',
            height: '100%',
            background: 'none',
            border: 'none',
            borderBottom: `2px solid ${active === tab.key ? 'var(--accent)' : 'transparent'}`,
            color: active === tab.key ? 'var(--text-primary)' : 'var(--text-secondary)',
            cursor: 'pointer',
          }}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}

export interface StatusBarProps {
  readonly message: string;
  /** §12.4 — a partial result is always labelled as partial. */
  readonly warning?: string | undefined;
}

export function StatusBar({ message, warning }: StatusBarProps): React.JSX.Element {
  return (
    <footer
      style={{
        ...bar,
        height: 'var(--status-height)',
        borderBottom: 'none',
        borderTop: '1px solid var(--border-subtle)',
        justifyContent: 'space-between',
      }}
    >
      <span className="mono" style={{ color: 'var(--text-tertiary)', fontSize: 11 }}>
        {message}
      </span>
      {warning !== undefined ? (
        <span style={{ color: 'var(--sev-high)', font: "400 11px/14px 'Inter', sans-serif" }}>
          {warning}
        </span>
      ) : null}
    </footer>
  );
}

/**
 * §12.1 — first run, before any scan.
 *
 * "The most important screen in the product, and the one most often treated as a
 * placeholder." One obvious action; no tour, no feature list, no carousel.
 *
 * The file-scope warning appears **before** the choice rather than after, because
 * `loadAllPagesAsync()` on a large file is slow enough that an unwarned user assumes
 * the plugin has hung.
 */
export function FirstRun({
  onScan,
  scope,
}: {
  readonly onScan: () => void;
  /** Kept in step with the scope bar above it — see the note on the button. */
  readonly scope: ScanScopeKind;
}): React.JSX.Element {
  const selection = scope === 'selection';

  return (
    <div style={{ padding: 'var(--space-8) var(--space-6)', textAlign: 'center' }}>
      <h2
        style={{
          font: "600 15px/22px 'Inter', system-ui, sans-serif",
          color: 'var(--text-primary)',
          margin: '0 0 var(--space-3)',
        }}
      >
        Audit this file&rsquo;s design system
      </h2>
      <p
        style={{
          color: 'var(--text-secondary)',
          font: "400 12px/18px 'Inter', system-ui, sans-serif",
          margin: '0 0 var(--space-6)',
        }}
      >
        Finds duplicate colours, hardcoded values and near-identical greys — then scores the result.
      </p>

      {/* The warning that applies. A selection scan loads no pages, so telling a user
          it might be slow is noise; a file scan genuinely can be, and an unwarned user
          assumes the plugin has hung. */}
      <p
        style={{
          color: 'var(--text-tertiary)',
          font: "400 11px/16px 'Inter', system-ui, sans-serif",
          margin: '0 0 var(--space-4)',
        }}
      >
        {selection
          ? 'Scans the layers you have selected on this page.'
          : 'Full-file scans load every page and may take a moment on large files.'}
      </p>

      <button
        type="button"
        onClick={onScan}
        style={{
          font: "500 13px/1 'Inter', system-ui, sans-serif",
          padding: '10px 18px',
          borderRadius: 8,
          border: 'none',
          background: 'var(--accent)',
          color: '#fff',
          cursor: 'pointer',
        }}
      >
        {/* **Followed the scope, which it previously did not.** The button read "Scan
            this file" while the selector above it said Selection — two controls
            disagreeing about what the primary action does. */}
        {selection ? 'Scan selection' : 'Scan this file'}
      </button>
    </div>
  );
}

export interface ScanningProps {
  readonly nodesVisited: number;
  readonly percent: number | null;
  readonly phase: string;
  readonly onCancel: () => void;
  /**
   * `true` once the user has asked to stop and the sandbox has not yet resolved.
   *
   * The request is sent immediately but the sandbox finishes its current chunk first, so
   * without this the panel kept a live Cancel button under a "Scanning" heading and gave
   * no evidence the click had registered.
   */
  readonly stopping?: boolean | undefined;
}

/** §12.2 — determinate where a denominator exists, and cancel always live. */
export function Scanning({
  nodesVisited,
  percent,
  phase,
  onCancel,
  stopping = false,
}: ScanningProps): React.JSX.Element {
  return (
    <div style={{ padding: 'var(--space-8) var(--space-6)', textAlign: 'center' }}>
      <p style={{ color: 'var(--text-primary)', margin: '0 0 var(--space-4)' }}>
        {stopping ? 'Stopping…' : 'Scanning'}
      </p>

      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        {...(percent === null ? {} : { 'aria-valuenow': percent })}
        style={{
          height: 4,
          borderRadius: 2,
          background: 'var(--bg-hover)',
          overflow: 'hidden',
          margin: '0 0 var(--space-3)',
        }}
      >
        <div
          style={{
            height: '100%',
            width: percent === null ? '35%' : `${String(percent)}%`,
            background: 'var(--accent)',
            transition: 'width 120ms linear',
            opacity: percent === null ? 0.5 : 1,
          }}
        />
      </div>

      {/* §14.4 — progress announces politely. The phase label is not decoration: on a
          long scan it is the only evidence the plugin has not hung. */}
      <p
        aria-live="polite"
        className="mono"
        style={{ color: 'var(--text-secondary)', margin: '0 0 var(--space-6)', fontSize: 11 }}
      >
        {nodesVisited.toLocaleString('en-GB')} nodes · {phase}
      </p>

      {/* Disabled rather than hidden once pressed: a control that vanishes reads as a
          crash, and a live one invites a second click that does nothing. */}
      <button
        type="button"
        onClick={onCancel}
        disabled={stopping}
        style={{
          font: "500 12px/1 'Inter', system-ui, sans-serif",
          padding: '7px 13px',
          borderRadius: 6,
          border: '1px solid var(--border-strong)',
          background: 'var(--bg-raised)',
          color: stopping ? 'var(--text-tertiary)' : 'var(--text-primary)',
          cursor: stopping ? 'default' : 'pointer',
        }}
      >
        {stopping ? 'Stopping…' : 'Cancel'}
      </button>
    </div>
  );
}

export interface EmptyStateProps {
  readonly title: string;
  readonly detail: string;
  readonly action?: { readonly label: string; readonly onClick: () => void } | undefined;
}

/**
 * §12.3 — the empty states, which are not one state.
 *
 * "The difference between *you're clean* and *you're not looking* must be
 * unmistakable." The caller chooses the wording; this only renders it.
 */
export function EmptyState({ title, detail, action }: EmptyStateProps): React.JSX.Element {
  return (
    <div style={{ padding: 'var(--space-8) var(--space-6)', textAlign: 'center' }}>
      <p
        style={{
          font: "500 13px/18px 'Inter', system-ui, sans-serif",
          color: 'var(--text-primary)',
          margin: '0 0 var(--space-2)',
        }}
      >
        {title}
      </p>
      <p
        style={{
          color: 'var(--text-secondary)',
          font: "400 12px/18px 'Inter', system-ui, sans-serif",
          margin: 0,
        }}
      >
        {detail}
      </p>
      {action !== undefined ? (
        <button
          type="button"
          onClick={action.onClick}
          style={{
            marginTop: 'var(--space-4)',
            font: "500 12px/1 'Inter', system-ui, sans-serif",
            padding: '7px 13px',
            borderRadius: 6,
            border: '1px solid var(--border-strong)',
            background: 'var(--bg-raised)',
            color: 'var(--text-primary)',
            cursor: 'pointer',
          }}
        >
          {action.label}
        </button>
      ) : null}
    </div>
  );
}
