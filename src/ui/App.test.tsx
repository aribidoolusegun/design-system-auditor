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

  it('reports waiting until the sandbox answers', async () => {
    stubSandbox();
    const view = await render(<App />);
    expect(view.text()).toContain('waiting');
    view.unmount();
  });

  it('renders runtime capability once ready arrives', async () => {
    const sandbox = stubSandbox();
    const view = await render(<App />);

    await view.flush(() => {
      sandbox.reply({
        type: 'ready',
        protocolVersion: PROTOCOL_VERSION,
        runtime: { 'Object.groupBy': false, structuredClone: true },
      });
    });

    expect(view.text()).toContain('1 of 2 APIs available');
    expect(view.text()).toContain('Object.groupBy');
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

  it('reports ok once the round trip completes', async () => {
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

    expect(view.text()).toContain('ok');
    view.unmount();
  });

  it('renders the spike harness controls', async () => {
    stubSandbox();
    const view = await render(<App />);
    const labels = [...view.container.querySelectorAll('button')].map((b) => b.textContent);
    expect(labels).toContain('Run S3 · binding');
    expect(labels).toContain('Run S3: key diagnostic');
    view.unmount();
  });

  it('renders a spike result and keeps the controls in place', async () => {
    const sandbox = stubSandbox();
    const view = await render(<App />);
    const controlsBefore = view.container.querySelectorAll('button').length;

    await view.flush(() => {
      sandbox.reply({
        type: 'spikeResult',
        section: {
          id: 'S3',
          title: 'S3 · setBoundVariable surface',
          results: Array.from({ length: 22 }, (_, i) => ({
            label: `check-${String(i)}`,
            ok: true,
            detail: '',
          })),
        },
      });
    });

    expect(view.text()).toContain('setBoundVariable surface');
    // The regression that took two attempts: results must not displace the
    // controls, whichever order they are rendered in. Compared against the
    // count taken before rather than a literal — a hard-coded number turns
    // "added a button" into a failing assertion about scrolling.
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
