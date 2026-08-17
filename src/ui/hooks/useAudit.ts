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

/**
 * **`cancelling` is a real state, added at the v1 integration pass.**
 *
 * `cancel()` only *emits*; the sandbox then finishes its current chunk and resolves
 * normally with a partial snapshot. Between those two moments the panel showed a live
 * Cancel button on a "Scanning" screen with no acknowledgement, so a user who pressed it
 * had no evidence anything had happened and pressed again.
 */
export type AuditPhase = 'idle' | 'scanning' | 'cancelling' | 'ready' | 'error';

export interface AuditState {
  readonly phase: AuditPhase;
  readonly summary: ScanSummary | null;
  readonly error: string | null;
  /** Issue ID → the window of layers fetched for it. */
  readonly occurrences: Readonly<Record<string, readonly NodeRef[]>>;
  /**
   * Issue ID → the rule's own sentence, arriving with that issue's layers.
   *
   * **Keyed by issue, which is what makes stale guidance structurally impossible.**
   * Opening a different finding reads a different key, so the panel sees `undefined`
   * until the new response lands rather than the previous issue's text.
   */
  readonly details: Readonly<Record<string, string>>;
  /** §6.4 — reported honestly when the canvas could not select everything asked for. */
  readonly revealNote: string | null;
  /**
   * `true` when the result on screen came from a scan the user stopped.
   *
   * **The UI knows this and the payload does not.** A cancelled traversal returns a
   * genuine partial snapshot — `DATA_MODEL.md` §9, "stopping is data" — and `scan`
   * resolves normally, so `phase` reaches `ready` with a score computed over a fragment.
   * `stats.truncated` says the result is partial but not *why*: the protocol's
   * `ScanStats` carries no `truncatedReason`, so a cancellation and a max-nodes ceiling
   * are indistinguishable downstream.
   *
   * Tracked here rather than added to the payload, because the client is the only place
   * that already knows: it is the thing that asked to stop.
   */
  readonly cancelled: boolean;
}

export interface AuditActions {
  readonly scan: (scope: ScanScopeKind) => void;
  readonly cancel: () => void;
  readonly loadOccurrences: (issueId: string) => void;
  /** Appends the next window. Uses the `offset` the protocol has always accepted. */
  readonly loadMoreOccurrences: (issueId: string) => void;
  readonly reveal: (nodeIds: readonly string[], pageId: string) => void;
  readonly dismissRevealNote: () => void;
}

const IDLE: AuditState = {
  phase: 'idle',
  summary: null,
  error: null,
  occurrences: {},
  details: {},
  revealNote: null,
  cancelled: false,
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

  /**
   * **The raw message is no longer appended, and the comment above used to lie.**
   *
   * It said a user reading "Cannot call with documentAccess: dynamic-page" learns
   * nothing they can act on — and then the return statement concatenated exactly that
   * onto the headline. Caught by a lifecycle test asserting the panel shows no raw
   * exception text.
   *
   * The text is still preserved: `main/` logs every handler failure, and this echoes it
   * to the iframe console so the diagnostic survives without reaching the screen.
   */
  console.warn(`[scan] ${raw}`);
  return 'The scan could not be completed. Try again, or scan a smaller scope.';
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

      // Full reset. Every per-scan cache — occurrences, guidance, reveal notes, the
      // cancelled flag — belongs to the run that produced it, and carrying any of it
      // into the next scan is how a second scan shows the first one's layers.
      setState({ ...IDLE, phase: 'scanning' });

      const scope =
        scopeKind === 'selection' ? ({ kind: 'selection' } as const) : ({ kind: 'file' } as const);

      void (async () => {
        try {
          const response = await client.request(
            { type: 'scan', scope },
            { timeoutMs: SCAN_TIMEOUT_MS },
          );
          // `cancelled` is preserved from whatever `cancel()` latched. A scan that
          // finished before the cancel landed keeps `false` and is a complete result.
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

  /**
   * Asks the sandbox to stop, and says so immediately.
   *
   * The phase moves to `cancelling` on the spot rather than waiting for the sandbox:
   * the request is a fact as soon as it is sent, and the round trip can span a whole
   * chunk of traversal. `cancelled` is latched here so the result — which arrives as an
   * ordinary resolution — can be labelled for what it is.
   */
  const cancel = useCallback(() => {
    if (client === null) return;
    client.emit({ type: 'cancelScan' });
    setState((prev) =>
      // Only from a running scan. A cancel arriving after completion is the user's own
      // late click and must not relabel a complete result as cancelled.
      prev.phase === 'scanning' ? { ...prev, phase: 'cancelling', cancelled: true } : prev,
    );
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
            const detail = found?.detail;
            setState((next) => ({
              ...next,
              occurrences: { ...next.occurrences, [issueId]: found?.occurrences ?? [] },
              // Only when the rule wrote something. An absent key is what lets the panel
              // render no section rather than an empty heading.
              ...(detail === undefined || detail === ''
                ? {}
                : { details: { ...next.details, [issueId]: detail } }),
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

  /**
   * The next window of the same issue's layers.
   *
   * **Uses a protocol capability that already existed.** `requestOccurrences` has taken
   * `offset` since M1; `loadOccurrences` hard-coded it to `0`, which is why §8's
   * "… 28 more" line had nothing behind it. A rule with four hundred findings could
   * state the number and show fifty, with no route to the rest.
   *
   * Appends rather than replaces, so the rows already on screen do not move under the
   * cursor — and re-entrant calls are dropped by the in-flight set, because a
   * double-clicked "Show more" would otherwise request the same window twice and
   * append it twice.
   */
  const loadingMore = useRef<ReadonlySet<string>>(new Set());

  const loadMoreOccurrences = useCallback(
    (issueId: string) => {
      if (client === null) return;
      if (loadingMore.current.has(issueId)) return;

      setState((prev) => {
        const already = prev.occurrences[issueId];
        // Nothing to extend: the first window has not landed yet, and asking for
        // offset 0 twice would duplicate it.
        if (already === undefined) return prev;

        loadingMore.current = new Set([...loadingMore.current, issueId]);

        void (async () => {
          try {
            const response = await client.request({
              type: 'requestOccurrences',
              issueIds: [issueId],
              offset: already.length,
              limit: OCCURRENCE_WINDOW,
            });
            const found = response.issues.find((entry) => entry.issueId === issueId);
            const more = found?.occurrences ?? [];

            const detail = found?.detail;
            setState((next) => {
              const current = next.occurrences[issueId] ?? [];
              return {
                ...next,
                occurrences: { ...next.occurrences, [issueId]: [...current, ...more] },
                // Re-asserted rather than assumed: every window carries the same
                // sentence, and a later window must never blank the one on screen.
                ...(detail === undefined || detail === ''
                  ? {}
                  : { details: { ...next.details, [issueId]: detail } }),
              };
            });
          } catch {
            // The rows already fetched stay on screen and stay true. A failed *extra*
            // window is not a reason to discard a good one.
          } finally {
            const next = new Set(loadingMore.current);
            next.delete(issueId);
            loadingMore.current = next;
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

  return {
    ...state,
    scan,
    cancel,
    loadOccurrences,
    loadMoreOccurrences,
    reveal,
    dismissRevealNote,
  };
}
