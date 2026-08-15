import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { render } from './test-utils';
import { PROTOCOL_VERSION, type MainToUi, type UiToMain } from '../bridge/index';

/**
 * The panel rendered against a real DOM, with a stubbed sandbox.
 *
 * This is what the jsdom project is for. It covers the handshake as the user
 * experiences it — the sequence that has produced three separate bugs so far: a
 * dropped `ready`, results rendering off-screen, and controls pushed past the
 * fold.
 */
function stubSandbox(): { sent: UiToMain[]; reply: (message: MainToUi) => void } {
  const sent: UiToMain[] = [];

  vi.spyOn(window.parent, 'postMessage').mockImplementation(((message: unknown) => {
    const wrapped = message as { pluginMessage?: UiToMain };
    if (wrapped.pluginMessage !== undefined) sent.push(wrapped.pluginMessage);
  }) as typeof window.parent.postMessage);

  return {
    sent,
    reply: (message) => {
      window.dispatchEvent(
        new window.MessageEvent('message', { data: { pluginMessage: message } }),
      );
    },
  };
}

describe('App', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('announces uiReady as soon as it mounts', async () => {
    const sandbox = stubSandbox();
    const view = await render(<App />);
    // Attach the listener, *then* announce. The reverse loses the reply, because
    // Figma does not queue postMessage for a window with no listener.
    expect(sandbox.sent).toEqual([{ type: 'uiReady' }]);
    view.unmount();
  });

  /**
   * These two used to assert the M1 diagnostic readout — "waiting", and a list of
   * which runtime APIs the sandbox provides. The product UI replaced that surface at
   * M4, so they now assert the same *property* through what a user can actually see:
   * the panel says it is connecting, and Scan is unavailable until the handshake lands.
   *
   * The runtime detection itself is untouched — the sandbox still runs it and still
   * sends it on `ready`. What is gone is a debug readout, not a capability.
   */
  it('says it is connecting until the sandbox answers', async () => {
    stubSandbox();
    const view = await render(<App />);

    expect(view.text()).toContain('Connecting');
    const scan = [...view.container.querySelectorAll('button')].find(
      (b) => b.textContent === 'Scan',
    );
    expect(scan?.disabled).toBe(true);
    view.unmount();
  });

  it('enables scanning once ready arrives', async () => {
    const sandbox = stubSandbox();
    const view = await render(<App />);

    await view.flush(() => {
      sandbox.reply({
        type: 'ready',
        protocolVersion: PROTOCOL_VERSION,
        runtime: { structuredClone: true },
      });
    });

    const scan = [...view.container.querySelectorAll('button')].find(
      (b) => b.textContent === 'Scan',
    );
    expect(scan?.disabled).toBe(false);
    view.unmount();
  });

  it('sends a ping after ready, not before', async () => {
    const sandbox = stubSandbox();
    const view = await render(<App />);
    expect(sandbox.sent.some((m) => m.type === 'ping')).toBe(false);

    await view.flush(() => {
      sandbox.reply({ type: 'ready', protocolVersion: PROTOCOL_VERSION, runtime: {} });
    });

    // Pinging before `ready` would time the sandbox's startup rather than the
    // bridge, and report a healthy channel as dead.
    expect(sandbox.sent.some((m) => m.type === 'ping')).toBe(true);
    view.unmount();
  });

  it('reports ready once the round trip completes', async () => {
    const sandbox = stubSandbox();
    const view = await render(<App />);

    await view.flush(() => {
      sandbox.reply({ type: 'ready', protocolVersion: PROTOCOL_VERSION, runtime: {} });
    });

    const ping = sandbox.sent.find((m) => m.type === 'ping');
    if (ping === undefined || !('requestId' in ping)) throw new Error('no ping was sent');

    await view.flush(() => {
      sandbox.reply({ type: 'pong', requestId: ping.requestId, sentAt: ping.sentAt });
    });

    expect(view.text()).toContain('Ready');
    view.unmount();
  });

  it('shows the first-run screen before any scan', async () => {
    // §12.1 — "the most important screen in the product, and the one most often
    // treated as a placeholder". One obvious action, and the file-scope warning
    // *before* the choice rather than after it.
    stubSandbox();
    const view = await render(<App />);

    // The rendered apostrophe is U+2019, not U+0027 — `&rsquo;` in the markup.
    expect(view.text()).toContain('Audit this file\u2019s design system');
    expect(view.text()).toContain('may take a moment on large files');
    view.unmount();
  });

  it('renders the scan controls', async () => {
    stubSandbox();
    const view = await render(<App />);
    const labels = [...view.container.querySelectorAll('button')].map((b) => b.textContent);
    expect(labels).toContain('Run scan');
    expect(labels).toContain('Cancel');
    view.unmount();
  });

  it('keeps the controls in place while a scan reports progress', async () => {
    /*
     * Inherited from the spike harness, which is gone: the regression this guards
     * took two attempts to fix. Results rendered above the controls pushed them
     * past the fold of a 640px panel, and the panel looked like it had a dead
     * button. The property is not about spikes — it is about anything that appears
     * mid-scan — so it moved here rather than being deleted with the harness.
     */
    const sandbox = stubSandbox();
    const view = await render(<App />);
    const controlsBefore = view.container.querySelectorAll('button').length;

    await view.flush(() => {
      sandbox.reply({
        type: 'scanProgress',
        phase: 'collecting',
        nodesVisited: 12_345,
        percent: 40,
      });
    });

    // Compared against the count taken before rather than a literal — a hard-coded
    // number turns "added a button" into a failing assertion about scrolling.
    expect(view.container.querySelectorAll('button')).toHaveLength(controlsBefore);
    expect(controlsBefore).toBeGreaterThan(0);
    view.unmount();
  });

  it('stops listening when unmounted', async () => {
    const sandbox = stubSandbox();
    const view = await render(<App />);
    view.unmount();
    // A pending request resolving into an unmounted tree is a React warning and a
    // leak; dispose() in the effect cleanup is what prevents it.
    expect(() => {
      sandbox.reply({ type: 'ready', protocolVersion: PROTOCOL_VERSION, runtime: {} });
    }).not.toThrow();
  });
});
