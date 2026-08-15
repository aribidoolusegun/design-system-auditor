/**
 * The scan lifecycle and the report — the UI's single source of audit state.
 *
 * Separated from `useBridge` (which owns the handshake) and from the components
 * (which own rendering), so the state machine a scan actually is — idle, running,
 * cancelled, complete, failed — lives in one testable place rather than being spread
 * across three `useState` calls in a panel.
 *
 * `useBridge` keeps the M2.4 recorder path untouched. This adds the product path.
 *
 * **Progress is deliberately not held here.** `scanProgress` is a transport-level event
 * that `useBridge` already tracks, and it is emitted for the recorder as well as for
 * `scan`. Duplicating it would give the panel two sources for one number, which is
 * exactly how a progress bar and a node count end up disagreeing.
 */

import { useCallback, useRef, useState } from 'react';
import { BridgeRequestError, type BridgeClient, type ScanSummary } from '../../bridge/index';
import { DEFAULT_USER_SETTINGS, type NodeRef, type ScanScopeKind } from '../../types/index';

/**
 * Derived from the sandbox's own wall-clock ceiling, plus headroom for the analysis
 * and scoring that follow. A client deadline below the sandbox's would abandon a scan
 * that was about to succeed and report a timeout for work that completed.
 */
const SCAN_TIMEOUT_MS = DEFAULT_USER_SETTINGS.performance.scanTimeoutMs + 15_000;

/** §8's affected list. One window is enough for a 480px panel; §8 shows three rows. */
export const OCCURRENCE_WINDOW = 50;

export type AuditPhase = 'idle' | 'scanning' | 'ready' | 'error';

export interface AuditState {
  readonly phase: AuditPhase;
  readonly summary: ScanSummary | null;
  readonly error: string | null;
  /** Issue ID → the window of layers fetched for it. */
  readonly occurrences: Readonly<Record<string, readonly NodeRef[]>>;
  /** §6.4 — reported honestly when the canvas could not select everything asked for. */
  readonly revealNote: string | null;
}

export interface AuditActions {
  readonly scan: (scope: ScanScopeKind) => void;
  readonly cancel: () => void;
  readonly loadOccurrences: (issueId: string) => void;
  readonly reveal: (nodeIds: readonly string[], pageId: string) => void;
  readonly dismissRevealNote: () => void;
}

const IDLE: AuditState = {
  phase: 'idle',
  summary: null,
  error: null,
  occurrences: {},
  revealNote: null,
};

/**
 * Turns a failure into something a person can act on.
 *
 * Raw exception text is preserved on the console — `main/` already logs it — but it is
 * not the headline. §12.4's principle applies to errors as much as to partial results:
 * the user needs to know what to do, and an implementation detail tells them nothing.
 */
function userFacingError(error: unknown): string {
  if (error instanceof BridgeRequestError && error.code === 'timeout') {
    return 'The scan did not finish in time. Try scanning a single page or selection.';
  }

  const raw = error instanceof Error ? error.message : String(error);

  // A concurrent scan is the user's own double-click, and saying so is more useful
  // than any generic wording.
  if (raw.includes('already running')) return raw;

  return `The scan could not be completed. ${raw}`;
}

export function useAudit(client: BridgeClient | null): AuditState & AuditActions {
  const [state, setState] = useState<AuditState>(IDLE);

  // Guards a double-click without a round trip. The sandbox rejects a concurrent scan
  // too, but not sending it means the user never sees an error for something they
  // cannot reasonably be blamed for.
  const running = useRef(false);

  const scan = useCallback(
    (scopeKind: ScanScopeKind) => {
      if (client === null || running.current) return;
      running.current = true;

      setState({ ...IDLE, phase: 'scanning' });

      const scope =
        scopeKind === 'selection' ? ({ kind: 'selection' } as const) : ({ kind: 'file' } as const);

      void (async () => {
        try {
          const response = await client.request(
            { type: 'scan', scope },
            { timeoutMs: SCAN_TIMEOUT_MS },
          );
          setState((prev) => ({ ...prev, phase: 'ready', summary: response.summary }));
        } catch (error) {
          setState((prev) => ({
            ...prev,
            phase: 'error',
            // §12.4 — a product-level message, with the raw exception kept for the
            // console rather than shown as the headline. A user reading
            // "Cannot call with documentAccess: dynamic-page" learns nothing they can
            // act on, and it reads as the tool being broken rather than as one file
            // being unusual.
            error: userFacingError(error),
          }));
        } finally {
          running.current = false;
        }
      })();
    },
    [client],
  );

  const cancel = useCallback(() => {
    client?.emit({ type: 'cancelScan' });
  }, [client]);

  /**
   * §8's affected list, through `DATA_MODEL.md` §8 part 2.
   *
   * Cached per issue: reopening a detail panel must not re-cross the boundary for data
   * that has not changed, and a user stepping through findings opens the same one
   * repeatedly.
   */
  const loadOccurrences = useCallback(
    (issueId: string) => {
      if (client === null) return;

      setState((prev) => {
        if (issueId in prev.occurrences) return prev;

        void (async () => {
          try {
            const response = await client.request({
              type: 'requestOccurrences',
              issueIds: [issueId],
              offset: 0,
              limit: OCCURRENCE_WINDOW,
            });
            const found = response.issues.find((entry) => entry.issueId === issueId);
            setState((next) => ({
              ...next,
              occurrences: { ...next.occurrences, [issueId]: found?.occurrences ?? [] },
            }));
          } catch {
            // An empty window renders as "no layers" rather than a spinner that never
            // resolves. The finding and its count are still on screen and still true.
            setState((next) => ({
              ...next,
              occurrences: { ...next.occurrences, [issueId]: [] },
            }));
          }
        })();

        return prev;
      });
    },
    [client],
  );

  const reveal = useCallback(
    (nodeIds: readonly string[], pageId: string) => {
      if (client === null || nodeIds.length === 0) return;

      void (async () => {
        try {
          const response = await client.request({
            type: 'revealNodes',
            nodeIds,
            ...(pageId === '' ? {} : { pageId }),
          });

          // §6.4 and §12.4 — say what actually happened. A node deleted since the scan
          // is a normal event, and absorbing it silently teaches the user the list is
          // unreliable without ever telling them why.
          const note =
            response.missing.length === 0
              ? null
              : response.selected === 0
                ? 'Those layers no longer exist. Rescan to refresh.'
                : `${String(response.selected)} selected · ${String(response.missing.length)} no longer exist`;

          setState((prev) => ({ ...prev, revealNote: note }));
        } catch (error) {
          setState((prev) => ({
            ...prev,
            revealNote: error instanceof Error ? error.message : 'Could not select on canvas.',
          }));
        }
      })();
    },
    [client],
  );

  const dismissRevealNote = useCallback(() => {
    setState((prev) => ({ ...prev, revealNote: null }));
  }, []);

  return { ...state, scan, cancel, loadOccurrences, reveal, dismissRevealNote };
}
