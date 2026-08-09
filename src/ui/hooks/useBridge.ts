import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BridgeRequestError,
  createBridgeClient,
  PROTOCOL_VERSION,
  type BridgeClient,
  type Scheduler,
  type ScanProgressEvent,
  type SnapshotRecordedResponse,
  type SpikeResultEvent,
  type UiToMain,
} from '../../bridge/index';
import { DEFAULT_USER_SETTINGS, type ScanScope } from '../../types/index';

export type SpikeSection = SpikeResultEvent['section'];

/**
 * The scan as the panel needs to render it — M2.4.
 *
 * `progress` is the last event received and `result` the completed response, and
 * both are kept: after a scan finishes the panel shows the outcome, and after a
 * *cancelled* scan it shows the outcome plus how far it got. Clearing progress on
 * completion would throw away the more interesting half of a cancellation.
 */
export interface ScanState {
  readonly running: boolean;
  readonly progress: Omit<ScanProgressEvent, 'type'> | null;
  readonly result: SnapshotRecordedResponse | null;
  readonly error: string | null;
}

const IDLE_SCAN: ScanState = { running: false, progress: null, result: null, error: null };

export interface BridgeState {
  readonly status: 'waiting' | 'ok' | 'mismatch' | 'timeout';
  readonly latencyMs: number | null;
  readonly runtime: Readonly<Record<string, boolean>> | null;
  /** Non-null when the sandbox reports a protocol version we do not speak. */
  readonly protocolMismatch: number | null;
  /** Session A spike output — TEMPORARY, removed at W4 close. */
  readonly spikes: readonly SpikeSection[];
  readonly scan: ScanState;
}

export interface BridgeActions {
  /** Starts a traversal. Ignored while one is already running. */
  startScan: (scope: ScanScope) => void;
  /** Asks the sandbox to stop. Safe at any time, including when nothing is running. */
  cancelScan: () => void;
}

/**
 * The browser's timer and clock, in the shape `bridge/` asks for.
 *
 * `bridge/` cannot reach these itself — it compiles with no DOM lib, which is
 * what keeps it environment-agnostic — so the host supplies them.
 */
export const browserScheduler: Scheduler = {
  setTimeout: (callback, ms) => window.setTimeout(callback, ms),
  clearTimeout: (handle) => {
    window.clearTimeout(handle);
  },
  now: () => Date.now(),
};

/** Posts to the sandbox. Only `main/` can act on it. */
function post(message: UiToMain): void {
  parent.postMessage({ pluginMessage: message }, '*');
}

/** How long to wait for the handshake before reporting a dead bridge. */
const HANDSHAKE_TIMEOUT_MS = 3000;

/**
 * How long to wait for a traversal.
 *
 * Derived from the sandbox's own wall-clock ceiling rather than picked, plus 15 s of
 * headroom for the exclusion pass and the serialisation that follow it. The two
 * numbers must not be independent: a client deadline below the sandbox's would abandon
 * a scan that was about to succeed, and the user would be shown a timeout for work
 * that completed.
 */
const SCAN_TIMEOUT_MS = DEFAULT_USER_SETTINGS.performance.scanTimeoutMs + 15_000;

/**
 * Drives the handshake and reports the result.
 *
 * **The UI initiates.** `figma.showUI()` returns before the iframe has loaded, so
 * a `ready` sent eagerly from the sandbox arrives at a window with no listener
 * and is dropped — the panel then waits forever with nothing in the console. The
 * order is: attach the listener, announce `uiReady`, and the sandbox replies.
 *
 * The ping that follows is a real request now rather than a bespoke message pair,
 * so its correlation, its timeout and its typing are the same machinery every
 * other request uses. There is one mechanism to get right instead of two.
 */
export function useBridge(): BridgeState & BridgeActions {
  const [state, setState] = useState<BridgeState>({
    status: 'waiting',
    latencyMs: null,
    runtime: null,
    protocolMismatch: null,
    spikes: [],
    scan: IDLE_SCAN,
  });

  /**
   * The client, so the scan actions can use the same correlated request machinery
   * the handshake does.
   *
   * A ref rather than state: it is created once and never rendered, and holding it
   * in state would re-run every consumer on mount for no visible change.
   */
  const clientRef = useRef<BridgeClient | null>(null);

  useEffect(() => {
    const client: BridgeClient = createBridgeClient({
      send: post,
      scheduler: browserScheduler,
      timeoutMs: HANDSHAKE_TIMEOUT_MS,
      onEvent: (event) => {
        switch (event.type) {
          case 'ready':
            setState((prev) => ({
              ...prev,
              runtime: event.runtime,
              protocolMismatch:
                event.protocolVersion === PROTOCOL_VERSION ? null : event.protocolVersion,
            }));
            // Only now is a round trip meaningful — before `ready`, a timeout
            // would be measuring the sandbox's startup rather than the bridge.
            void measure();
            return;

          case 'spikeResult':
            setState((prev) => ({ ...prev, spikes: [...prev.spikes, event.section] }));
            return;

          case 'scanProgress':
            setState((prev) => ({
              ...prev,
              scan: {
                ...prev.scan,
                progress: {
                  phase: event.phase,
                  nodesVisited: event.nodesVisited,
                  percent: event.percent,
                },
              },
            }));
            return;
        }
      },
    });

    async function measure(): Promise<void> {
      const sentAt = Date.now();
      try {
        const pong = await client.request({ type: 'ping', sentAt });
        setState((prev) => ({
          ...prev,
          // The echoed timestamp is what proves the reply belongs to this ping.
          // Correlation is already guaranteed by requestId; this catches a
          // sandbox that echoes a constant.
          status: pong.sentAt === sentAt ? 'ok' : 'mismatch',
          latencyMs: Date.now() - pong.sentAt,
        }));
      } catch (error) {
        // A silent hang is the worst outcome — the panel looks alive and says
        // nothing. SPEC.md §6.2. Surface it instead.
        setState((prev) => ({
          ...prev,
          status:
            error instanceof BridgeRequestError && error.code === 'timeout'
              ? 'timeout'
              : 'mismatch',
        }));
      }
    }

    const onMessage = (event: MessageEvent<{ pluginMessage?: unknown }>): void => {
      client.receive(event.data.pluginMessage);
    };

    clientRef.current = client;
    window.addEventListener('message', onMessage);

    // Only now is it safe to announce. Posting before the listener exists would
    // lose the reply to exactly the race this fixes.
    client.emit({ type: 'uiReady' });

    return () => {
      window.removeEventListener('message', onMessage);
      // Rejects anything still in flight, so a pending request cannot resolve
      // into an unmounted component.
      client.dispose();
      clientRef.current = null;
    };
  }, []);

  const startScan = useCallback((scope: ScanScope): void => {
    const client = clientRef.current;
    if (client === null) return;

    setState((prev) =>
      // Guarded here as well as in the sandbox. The sandbox rejects a concurrent
      // scan with a message; not sending it at all means the user never sees an
      // error for a double-click they cannot be blamed for.
      prev.scan.running ? prev : { ...prev, scan: { ...IDLE_SCAN, running: true } },
    );

    void (async () => {
      try {
        const result = await client.request(
          { type: 'recordSnapshot', scope },
          { timeoutMs: SCAN_TIMEOUT_MS },
        );
        setState((prev) => ({ ...prev, scan: { ...prev.scan, running: false, result } }));
      } catch (error) {
        setState((prev) => ({
          ...prev,
          scan: {
            ...prev.scan,
            running: false,
            error: error instanceof Error ? error.message : String(error),
          },
        }));
      }
    })();
  }, []);

  const cancelScan = useCallback((): void => {
    clientRef.current?.emit({ type: 'cancelScan' });
  }, []);

  return { ...state, startScan, cancelScan };
}

/**
 * The client for imperative callers — the spike panel, and later the scan and
 * fix actions.
 *
 * Separate from {@link useBridge} because the panel needs to *send* without
 * subscribing to state, and a hook that returned both would re-render every
 * caller on every inbound event.
 */
export function postToSandbox(message: UiToMain): void {
  post(message);
}
