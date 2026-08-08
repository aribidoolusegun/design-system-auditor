import { useEffect, useState } from 'react';
import {
  BridgeRequestError,
  createBridgeClient,
  PROTOCOL_VERSION,
  type BridgeClient,
  type Scheduler,
  type SpikeResultEvent,
  type UiToMain,
} from '../../bridge/index';

export type SpikeSection = SpikeResultEvent['section'];

export interface BridgeState {
  readonly status: 'waiting' | 'ok' | 'mismatch' | 'timeout';
  readonly latencyMs: number | null;
  readonly runtime: Readonly<Record<string, boolean>> | null;
  /** Non-null when the sandbox reports a protocol version we do not speak. */
  readonly protocolMismatch: number | null;
  /** Session A spike output — TEMPORARY, removed at W4 close. */
  readonly spikes: readonly SpikeSection[];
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
export function useBridge(): BridgeState {
  const [state, setState] = useState<BridgeState>({
    status: 'waiting',
    latencyMs: null,
    runtime: null,
    protocolMismatch: null,
    spikes: [],
  });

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
            // Declared in the contract; nothing emits it until M2.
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

    window.addEventListener('message', onMessage);

    // Only now is it safe to announce. Posting before the listener exists would
    // lose the reply to exactly the race this fixes.
    client.emit({ type: 'uiReady' });

    return () => {
      window.removeEventListener('message', onMessage);
      // Rejects anything still in flight, so a pending request cannot resolve
      // into an unmounted component.
      client.dispose();
    };
  }, []);

  return state;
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
