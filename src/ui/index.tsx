/**
 * Iframe entry point — UI_SPEC.md.
 *
 * Smoke-test slice: prove the boundary works and show the result. No design
 * system, no theme, no views. Those are M4.
 */

import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { isMainToUi, type PingMessage } from '../bridge/index';

interface Exchange {
  readonly status: 'waiting' | 'ok' | 'mismatch';
  readonly latencyMs: number | null;
  readonly runtime: Readonly<Record<string, boolean>> | null;
}

function nonce(): string {
  return Math.random().toString(36).slice(2, 10);
}

function post(message: PingMessage): void {
  parent.postMessage({ pluginMessage: message }, '*');
}

function App(): React.JSX.Element {
  const [exchange, setExchange] = useState<Exchange>({
    status: 'waiting',
    latencyMs: null,
    runtime: null,
  });

  useEffect(() => {
    const sent = nonce();

    const onMessage = (event: MessageEvent<{ pluginMessage?: unknown }>): void => {
      const msg = event.data.pluginMessage;
      if (!isMainToUi(msg)) return;

      if (msg.type === 'ready') {
        setExchange((prev) => ({ ...prev, runtime: msg.runtime }));
        post({ type: 'ping', nonce: sent, sentAt: Date.now() });
        return;
      }

      setExchange((prev) => ({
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

  const supported = exchange.runtime
    ? Object.entries(exchange.runtime).filter(([, v]) => v).length
    : 0;
  const total = exchange.runtime ? Object.keys(exchange.runtime).length : 0;

  return (
    <main style={{ font: '13px/1.5 sans-serif', padding: 16 }}>
      <h1 style={{ font: '600 15px/1.4 sans-serif', margin: '0 0 12px' }}>Design System Auditor</h1>
      <p style={{ margin: '0 0 4px' }}>
        Bridge:{' '}
        <strong>
          {exchange.status === 'waiting'
            ? 'waiting…'
            : exchange.status === 'ok'
              ? 'round trip ok'
              : 'nonce mismatch'}
        </strong>
        {exchange.latencyMs !== null ? ` · ${String(exchange.latencyMs)} ms` : ''}
      </p>
      <p style={{ margin: 0 }}>
        Runtime: {String(supported)} of {String(total)} APIs available
      </p>
      {exchange.runtime ? (
        <ul style={{ margin: '8px 0 0', paddingLeft: 18 }}>
          {Object.entries(exchange.runtime).map(([name, ok]) => (
            <li key={name} style={{ opacity: ok ? 1 : 0.45 }}>
              {ok ? '✓' : '✗'} {name}
            </li>
          ))}
        </ul>
      ) : null}
    </main>
  );
}

const container = document.getElementById('root');
if (container) {
  createRoot(container).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
