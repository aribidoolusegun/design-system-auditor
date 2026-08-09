import { ResizeHandle } from './components/ResizeHandle';
import { ScanPanel } from './components/ScanPanel';
import { SpikePanel } from './components/SpikePanel';
import { useBridge } from './hooks/useBridge';
import { useTheme } from './hooks/useTheme';

/**
 * M2.4 panel — UI_SPEC.md.
 *
 * Proves the foundation, runs a real traversal, and carries the spike S5 probe
 * readout. No issue list and no design system beyond the token subset — M4 owns the
 * dashboard, and anything built here that looked finished would be thrown away.
 */
export function App(): React.JSX.Element {
  const theme = useTheme();
  const bridge = useBridge();

  const entries = bridge.runtime ? Object.entries(bridge.runtime) : [];
  const supported = entries.filter(([, ok]) => ok).length;

  const status =
    bridge.status === 'waiting'
      ? 'waiting…'
      : bridge.status === 'ok'
        ? 'round trip ok'
        : bridge.status === 'timeout'
          ? 'no reply from the sandbox'
          : 'nonce mismatch';

  return (
    <>
      <main style={{ padding: 'var(--space-4)' }}>
        <h1 style={{ font: '600 15px/1.4 Inter, system-ui, sans-serif', margin: '0 0 12px' }}>
          Design System Auditor
        </h1>

        <p style={{ margin: '0 0 4px' }}>
          Bridge: <strong>{status}</strong>
          {bridge.latencyMs !== null ? (
            <span className="mono" style={{ color: 'var(--text-secondary)' }}>
              {' '}
              · {bridge.latencyMs} ms
            </span>
          ) : null}
        </p>

        <p style={{ color: 'var(--text-secondary)', margin: '0 0 4px' }}>
          Runtime: {supported} of {entries.length} APIs available
        </p>

        {bridge.status === 'timeout' ? (
          <p style={{ color: '#e5944d', margin: '0 0 4px' }}>
            The sandbox did not answer within 3 s. Check the plugin console.
          </p>
        ) : null}

        <p style={{ color: 'var(--text-tertiary)', margin: 0 }}>Theme: {theme}</p>

        {/* The harness comes before the runtime list. The list is ten rows of
            reference material that never changes; putting it above the
            controls spent ~190px of a 640px panel pushing the active task
            towards the fold. */}
        {/* Above the spike harness and above the runtime list, because it is the
            only active control on the panel and both of those are reference
            material that never changes. */}
        <ScanPanel scan={bridge.scan} startScan={bridge.startScan} cancelScan={bridge.cancelScan} />

        <SpikePanel sections={bridge.spikes} />

        {entries.length > 0 ? (
          <ul className="mono" style={{ listStyle: 'none', margin: '12px 0 0', padding: 0 }}>
            {entries.map(([name, ok]) => (
              <li
                key={name}
                style={{ color: ok ? 'var(--text-secondary)' : 'var(--text-tertiary)' }}
              >
                {ok ? '✓' : '✗'} {name}
              </li>
            ))}
          </ul>
        ) : null}
      </main>

      <ResizeHandle />
    </>
  );
}
