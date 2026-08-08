import { useEffect, useState } from 'react';
import { isMainToUi, type UiToMain } from '../../bridge/index';

export interface BridgeState {
  readonly status: 'waiting' | 'ok' | 'mismatch';
  readonly latencyMs: number | null;
  readonly runtime: Readonly<Record<string, boolean>> | null;
}

/** Posts a message to the sandbox. Only `main/` can act on it. */
export function post(message: UiToMain): void {
  parent.postMessage({ pluginMessage: message }, '*');
}

/**
 * Drives the handshake and reports the result.
 *
 * The nonce is what makes this a real check: without it, a sandbox replying to
 * everything with a constant would look identical to a working one.
 */
export function useBridge(): BridgeState {
  const [state, setState] = useState<BridgeState>({
    status: 'waiting',
    latencyMs: null,
    runtime: null,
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

      setState((prev) => ({
        ...prev,
        status: msg.nonce === sent ? 'ok' : 'mismatch',
        latencyMs: Date.now() - msg.sentAt,
      }));
    };

    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('message', onMessage);
    };
  }, []);

  return state;
}
