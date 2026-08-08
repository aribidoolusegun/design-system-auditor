import type { SpikeSection } from '../hooks/useBridge';
import { post } from '../hooks/useBridge';
import type { SpikeAction } from '../../bridge/index';

/**
 * Session A harness UI — TEMPORARY.
 *
 * Delete with `src/main/spikes/` when W4 closes. SPIKE_RECOMMENDATIONS.md §7.
 *
 * S3 and S6 run unattended. S4 cannot: Figma gives a plugin no way to observe
 * an undo, so the sequence is mutate → the user presses ⌘Z once → the plugin
 * counts how many nodes reverted.
 */
export function SpikePanel({ sections }: { readonly sections: readonly SpikeSection[] }) {
  const run = (action: SpikeAction) => () => {
    post({ type: 'runSpike', action });
  };

  const btn: React.CSSProperties = {
    background: 'var(--bg-raised)',
    border: '1px solid var(--border-subtle)',
    borderRadius: 4,
    color: 'var(--text-primary)',
    cursor: 'pointer',
    font: 'inherit',
    marginRight: 6,
    marginBottom: 6,
    padding: '5px 10px',
  };

  return (
    <section style={{ borderTop: '1px solid var(--border-subtle)', marginTop: 16, paddingTop: 12 }}>
      <h2 style={{ font: '600 12px/1.4 Inter, system-ui, sans-serif', margin: '0 0 8px' }}>
        Session A — spike harness
      </h2>

      {/* Results sit above the controls, newest first. Appended at the bottom
          they began around 612px in a 640px panel — just past the fold, and
          Figma's panel shows no scrollbar to suggest there is more. A result
          has to land where the eye already is. */}
      {sections
        .map((section, i) => (
          <div key={`${section.id}-${String(i)}`} style={{ marginBottom: 12 }}>
            <h3 style={{ font: '600 12px/1.4 Inter, system-ui, sans-serif', margin: '0 0 4px' }}>
              {section.title}
            </h3>
            <ul className="mono" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
              {section.results.map((r, j) => (
                <li
                  key={`${r.label}-${String(j)}`}
                  style={{ color: r.ok ? 'var(--text-secondary)' : '#e5944d', marginBottom: 2 }}
                >
                  {r.ok ? '✓' : '✗'} {r.label}
                  {r.detail ? (
                    <span style={{ color: 'var(--text-tertiary)' }}> — {r.detail}</span>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        ))
        .reverse()}

      <p style={{ color: 'var(--text-secondary)', margin: '0 0 8px' }}>
        Run S3 and S6 first. They are unattended.
      </p>
      <div>
        <button type="button" style={btn} onClick={run('S3')}>
          Run S3 · binding
        </button>
        <button type="button" style={btn} onClick={run('S6')}>
          Run S6 · plugin data
        </button>
        <button type="button" style={btn} onClick={run('S3:keys')}>
          Run S3 · key diagnostic
        </button>
      </div>

      <p style={{ color: 'var(--text-secondary)', margin: '10px 0 8px' }}>
        S4: click <strong>Run</strong>, press <strong>⌘Z once</strong> in Figma, then{' '}
        <strong>Check</strong>. Repeat per variant.
      </p>
      {(['sync', 'async', 'per-node-commit'] as const).map((v) => (
        <div key={v} style={{ marginBottom: 4 }}>
          <button type="button" style={btn} onClick={run(`S4:${v}` as SpikeAction)}>
            Run {v}
          </button>
          <button type="button" style={btn} onClick={run(`S4:check:${v}` as SpikeAction)}>
            Check {v}
          </button>
        </div>
      ))}

      <button type="button" style={{ ...btn, marginTop: 8 }} onClick={run('cleanup')}>
        Clean up fixture
      </button>
    </section>
  );
}
