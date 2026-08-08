import type { SpikeSection } from '../hooks/useBridge';
import { postToSandbox } from '../hooks/useBridge';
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
    postToSandbox({ type: 'runSpike', action });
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
          Run S3: key diagnostic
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

      {/* Results scroll inside their own bounded box, newest first.
          Two failed arrangements got us here: appended below the controls they
          started past the fold, and moved above the controls they pushed the
          controls past it instead — the diagnostic's 35 rows would have pushed
          them a long way. Anything unbounded between the top of the panel and
          the buttons trades one problem for the other, so the results are
          capped by construction and the controls cannot move. */}
      {sections.length > 0 ? (
        <div
          style={{
            marginTop: 12,
            maxHeight: 300,
            overflowY: 'auto',
            borderTop: '1px solid var(--border-subtle)',
            paddingTop: 8,
          }}
        >
          {sections
            .map((section, i) => (
              <div key={`${section.id}-${String(i)}`} style={{ marginBottom: 12 }}>
                <h3
                  style={{ font: '600 12px/1.4 Inter, system-ui, sans-serif', margin: '0 0 4px' }}
                >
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
        </div>
      ) : null}
    </section>
  );
}
