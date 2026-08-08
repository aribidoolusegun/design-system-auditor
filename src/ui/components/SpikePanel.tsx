import { useRef, useState } from 'react';
import type { SpikeSection } from '../hooks/useBridge';
import { postToSandbox } from '../hooks/useBridge';
import type { SpikeAction } from '../../bridge/index';
import { runS2 } from '../spikes/s2-download';
import { CANDIDATES, createChordRecorder, runS1, type ChordRecorder } from '../spikes/s1-shortcut';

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

  const [s2Busy, setS2Busy] = useState(false);

  /**
   * S2 runs here, not in the sandbox: whether a sandboxed iframe may start a
   * download is a property of this frame.
   *
   * Kept inside the click handler rather than moved behind an `await` first — the
   * download attempt has to stay within the user's gesture, or the browser blocks
   * it for reasons unrelated to the sandbox and the spike answers the wrong
   * question.
   */
  const runDownloadProbe = () => {
    setS2Busy(true);
    void runS2()
      .then((section) => {
        postToSandbox({ type: 'spikeReport', section });
      })
      .catch((error: unknown) => {
        postToSandbox({
          type: 'spikeReport',
          section: {
            id: 'S2',
            title: 'S2 · iframe download — threw',
            results: [
              {
                label: 'probe failed',
                ok: false,
                detail: error instanceof Error ? error.message : String(error),
              },
            ],
          },
        });
      })
      .finally(() => {
        setS2Busy(false);
      });
  };

  /**
   * S1 is a capture session rather than a one-shot probe: the user presses chords
   * and the panel records which arrive.
   *
   * The recorder is held in a ref, not state — it owns a window listener, and
   * re-creating it on every render would drop chords between renders.
   */
  const recorderRef = useRef<ChordRecorder | null>(null);
  const [captured, setCaptured] = useState<readonly string[]>([]);
  const [capturing, setCapturing] = useState(false);

  const startCapture = () => {
    recorderRef.current?.stop();
    const recorder = createChordRecorder(() => {
      setCaptured(recorder.arrivals().map((a) => a.chord));
    });
    recorderRef.current = recorder;
    setCaptured([]);
    setCapturing(true);
  };

  const finishCapture = () => {
    const recorder = recorderRef.current;
    if (recorder === null) return;
    const section = runS1(recorder);
    recorder.stop();
    recorderRef.current = null;
    setCapturing(false);
    postToSandbox({ type: 'spikeReport', section });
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
        S2 needs you too: it attempts a real download, and a blocked one throws nothing. Run it on{' '}
        <strong>both</strong> the desktop app and the browser, then check your Downloads folder.
      </p>
      <div>
        <button type="button" style={btn} onClick={runDownloadProbe} disabled={s2Busy}>
          {s2Busy ? 'Running…' : 'Run S2 · download'}
        </button>
        <button type="button" style={btn} onClick={run('S2:textnode')}>
          Run S2 · text-node fallback
        </button>
      </div>

      <p style={{ color: 'var(--text-secondary)', margin: '10px 0 8px' }}>
        S1: click <strong>Start</strong>, then press each chord below{' '}
        <em>with this panel focused</em>. Then click Finish.
      </p>
      <div>
        <button type="button" style={btn} onClick={startCapture}>
          {capturing ? 'Restart S1 capture' : 'Start S1 · shortcut capture'}
        </button>
        <button type="button" style={btn} onClick={finishCapture} disabled={!capturing}>
          Finish &amp; report
        </button>
      </div>
      {capturing ? (
        <ul
          className="mono"
          style={{ listStyle: 'none', margin: '0 0 8px', padding: 0, fontSize: 11 }}
        >
          {CANDIDATES.map((candidate) => {
            const seen = captured.includes(candidate.chord);
            return (
              <li
                key={candidate.chord}
                style={{ color: seen ? 'var(--text-secondary)' : 'var(--text-tertiary)' }}
              >
                {seen ? '✓' : '○'} {candidate.chord} · {candidate.action}{' '}
                <span style={{ color: 'var(--text-tertiary)' }}>— {candidate.keys}</span>
                {candidate.risk === 'session-fatal' ? (
                  <span style={{ color: '#e5944d' }}> · session-fatal if lost</span>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}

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
