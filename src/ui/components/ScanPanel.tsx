/**
 * Scan controls and the recorder — M2.4.
 *
 * **Superseded as the product UI at M4**, and kept for the one job it still does:
 * recording a real file to a JSON fixture. `ARCHITECTURE.md` §9 calls that a permanent
 * debugging tool, and `analysis/` tests run against exactly these fixtures — so
 * deleting the only way to produce one would cost a documented capability to tidy up a
 * panel. It now lives behind a collapsed disclosure rather than being the first thing
 * a user sees.
 *
 * The download uses the blob-anchor technique verified by spike S2 in the real
 * sandboxed iframe on both clients, with the payload confirmed byte-identical. See
 * `SPIKES.md` S2 — this is the first production use of that finding.
 */

import { useState } from 'react';
import type { ScanScope, ScanScopeKind } from '../../types/index';
import type { ScanState } from '../hooks/useBridge';

/**
 * Declared explicitly rather than by extending `BridgeActions` — M4.
 *
 * `BridgeActions` gained the bridge client when the product UI needed it, and a panel
 * that inherits every action the bridge happens to expose acquires props it does not
 * use each time that interface grows. The three it actually needs are named here.
 */
export interface ScanPanelProps {
  readonly scan: ScanState;
  readonly startScan: (scope: ScanScope) => void;
  readonly cancelScan: () => void;
}

/**
 * `page` is absent, and deliberately.
 *
 * `ScanScope`'s page variant requires an explicit `pageId` (`DATA_MODEL.md` §3.5) and
 * the iframe has no way to learn one — it cannot reach `figma.currentPage`. The
 * tempting shortcuts are both bad: a magic empty id, or a value captured at handshake
 * that goes stale the moment the user changes page. `resolveScope` answers an unknown
 * page id with *no pages*, so a stale id would scan nothing and report success — the
 * one failure mode this product cannot afford.
 *
 * M4 builds the scope picker, and it needs a page **list** with names for that anyway.
 * Page scope arrives with it. Recorded in `TODO.md` §M4.
 */
const SCOPES: readonly ScanScopeKind[] = ['selection', 'file'];

const button = {
  font: '500 12px/1 Inter, system-ui, sans-serif',
  padding: '7px 11px',
  borderRadius: 6,
  border: '1px solid var(--border)',
  background: 'var(--bg-secondary)',
  color: 'var(--text-primary)',
  cursor: 'pointer',
} as const;

/**
 * Writes the fixture to the user's disk.
 *
 * `URL.revokeObjectURL` matters more than it looks: a snapshot blob is megabytes,
 * and without the revoke every recording leaks that much until the iframe is closed.
 * A user chasing a bug records the same file repeatedly, so the leak compounds
 * exactly when memory is already the thing under investigation.
 */
function download(filename: string, json: string): void {
  const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

function ProgressBar({ percent }: { readonly percent: number | null }): React.JSX.Element {
  return (
    <div
      // Indeterminate when there is no honest denominator, rather than a bar sitting
      // at zero — which reads as "stuck" instead of "working".
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      {...(percent === null ? {} : { 'aria-valuenow': percent })}
      style={{
        height: 4,
        borderRadius: 2,
        background: 'var(--bg-secondary)',
        overflow: 'hidden',
        margin: '8px 0',
      }}
    >
      <div
        style={{
          height: '100%',
          width: percent === null ? '35%' : `${String(percent)}%`,
          background: 'var(--accent, #4c8dff)',
          transition: 'width 120ms linear',
          opacity: percent === null ? 0.5 : 1,
        }}
      />
    </div>
  );
}

export function ScanPanel({ scan, startScan, cancelScan }: ScanPanelProps): React.JSX.Element {
  const [scopeKind, setScopeKind] = useState<'selection' | 'file'>('file');

  const scope: ScanScope = scopeKind === 'selection' ? { kind: 'selection' } : { kind: 'file' };

  const { progress, result } = scan;

  return (
    <section style={{ marginTop: 16, borderTop: '1px solid var(--border)', paddingTop: 12 }}>
      <h2 style={{ font: '600 12px/1.4 Inter, system-ui, sans-serif', margin: '0 0 8px' }}>Scan</h2>

      <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
        {SCOPES.map((kind) => (
          <button
            key={kind}
            type="button"
            onClick={() => {
              setScopeKind(kind === 'selection' ? 'selection' : 'file');
            }}
            aria-pressed={scopeKind === kind}
            style={{
              ...button,
              borderColor: scopeKind === kind ? 'var(--accent, #4c8dff)' : 'var(--border)',
            }}
          >
            {kind}
          </button>
        ))}

        <button
          type="button"
          disabled={scan.running}
          onClick={() => {
            startScan(scope);
          }}
          style={{ ...button, opacity: scan.running ? 0.5 : 1 }}
        >
          Run scan
        </button>

        {/* Live only while a scan is. A permanently enabled cancel invites a click
            that does nothing and teaches the user the button is broken. */}
        <button
          type="button"
          disabled={!scan.running}
          onClick={cancelScan}
          style={{ ...button, opacity: scan.running ? 1 : 0.5 }}
        >
          Cancel
        </button>
      </div>

      {scan.running ? (
        <>
          <ProgressBar percent={progress?.percent ?? null} />
          <p className="mono" style={{ margin: 0, color: 'var(--text-secondary)' }}>
            {progress === null
              ? 'starting…'
              : `${progress.phase} · ${progress.nodesVisited.toLocaleString('en-GB')} nodes`}
          </p>
        </>
      ) : null}

      {scan.error !== null ? (
        <p style={{ color: '#e5944d', margin: '8px 0 0' }}>{scan.error}</p>
      ) : null}

      {result !== null ? (
        <div style={{ marginTop: 10 }}>
          <ul
            className="mono"
            style={{ listStyle: 'none', margin: 0, padding: 0, color: 'var(--text-secondary)' }}
          >
            <li>{result.stats.nodesVisited.toLocaleString('en-GB')} nodes visited</li>
            <li>{result.stats.pagesScanned} pages</li>
            <li>{result.stats.excludedCount.toLocaleString('en-GB')} excluded</li>
            <li>{result.durationMs.toLocaleString('en-GB')} ms</li>
            {/* Truncation is stated, never implied by a smaller number. UI_SPEC.md
                §560 — a partial scan must never be presented as a complete one. */}
            {result.stats.truncated ? (
              <li style={{ color: '#e5944d' }}>
                stopped early — {result.stats.truncatedReason ?? 'unknown'}
              </li>
            ) : null}
          </ul>

          {result.exclusions.length > 0 ? (
            <p
              className="mono"
              style={{ margin: '6px 0 0', color: 'var(--text-tertiary)', fontSize: 11 }}
            >
              {result.exclusions.map((e) => `${e.reason} ${String(e.count)}`).join(' · ')}
            </p>
          ) : null}

          {result.json !== null ? (
            <button
              type="button"
              onClick={() => {
                download(`snapshot-${String(result.stats.nodesVisited)}.json`, result.json ?? '');
              }}
              style={{ ...button, marginTop: 8 }}
            >
              Download fixture ({Math.round((result.bytes ?? 0) / 1024).toLocaleString('en-GB')} kB)
            </button>
          ) : (
            <p style={{ margin: '8px 0 0', color: 'var(--text-tertiary)', fontSize: 11 }}>
              {result.omitted === 'above-ceiling'
                ? 'Too large to record as a fixture. Scan a page or a selection instead.'
                : 'Cancelled scans are not recorded — a partial fixture is indistinguishable from a complete one.'}
            </p>
          )}
        </div>
      ) : null}
    </section>
  );
}
