import { useEffect, useState } from 'react';
import { isMainToUi, type SpikeResultMessage, type UiToMain } from '../../bridge/index';

export type SpikeSection = SpikeResultMessage['section'];

export interface BridgeState {
  readonly status: 'waiting' | 'ok' | 'mismatch' | 'timeout';
  readonly latencyMs: number | null;
  readonly runtime: Readonly<Record<string, boolean>> | null;
  /** Session A spike output — TEMPORARY, removed at W4 close. */
  readonly spikes: readonly SpikeSection[];
}

/** How long to wait for the sandbox before reporting a dead bridge. */
const HANDSHAKE_TIMEOUT_MS = 3000;

/** Posts a message to the sandbox. Only `main/` can act on it. */
export function post(message: UiToMain): void {
  parent.postMessage({ pluginMessage: message }, '*');
}

/**
 * Drives the handshake and reports the result.
 *
 * **The UI initiates.** `figma.showUI()` returns before the iframe has loaded,
 * so a `ready` sent eagerly from the sandbox arrives at a window with no
 * listener and is dropped — the panel then waits forever with nothing in the
 * console. The order is: attach the listener, announce `uiReady`, and the
 * sandbox replies. See the note on `UiReadyMessage` in `bridge/index.ts`.
 *
 * The nonce is what makes the round trip a real check: without it, a sandbox
 * replying to everything with a constant would look identical to a working one.
 */
export function useBridge(): BridgeState {
  const [state, setState] = useState<BridgeState>({
    status: 'waiting',
    latencyMs: null,
    runtime: null,
    spikes: [],
  });

  useEffect(() => {
    const sent = Math.random().toString(36).slice(2, 10);

    const onMessage = (event: MessageEvent<{ pluginMessage?: unknown }>): void => {
      const msg = event.data.pluginMessage;
      if (!isMainToUi(msg)) return;

      if (msg.type === 'ready') {
        setState((prev) => ({ ...prev, runtime: msg.runtime }));
        post({ type: 'ping', nonce: sent, sentAt: Date.now() });
        return;
      }

      if (msg.type === 'spikeResult') {
        setState((prev) => ({ ...prev, spikes: [...prev.spikes, msg.section] }));
        return;
      }

      setState((prev) => ({
        ...prev,
        status: msg.nonce === sent ? 'ok' : 'mismatch',
        latencyMs: Date.now() - msg.sentAt,
      }));
    };

    window.addEventListener('message', onMessage);

    // Only now is it safe to announce. Posting before the listener exists
    // would lose the reply to exactly the race this fixes.
    post({ type: 'uiReady' });

    // A silent hang is the worst outcome — the panel looks alive and says
    // nothing. SPEC.md §6.2. Surface it instead.
    const timer = setTimeout(() => {
      setState((prev) => (prev.status === 'waiting' ? { ...prev, status: 'timeout' } : prev));
    }, HANDSHAKE_TIMEOUT_MS);

    return () => {
      clearTimeout(timer);
      window.removeEventListener('message', onMessage);
    };
  }, []);

  return state;
}
