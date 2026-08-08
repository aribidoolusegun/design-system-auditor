import { describe, expect, it, vi } from 'vitest';
import { browserScheduler, postToSandbox } from './useBridge';
import { createBridgeClient, type MainToUi } from '../../bridge/index';

/**
 * The jsdom project exists for this: the pieces of `ui/` that genuinely depend on
 * a DOM. Everything else runs in the node project without one, so a stray
 * `document.querySelector` outside `ui/` fails here rather than in the sandbox.
 */
describe('browser scheduler', () => {
  it('schedules and cancels through the real window timer', async () => {
    const fired: string[] = [];
    browserScheduler.setTimeout(() => fired.push('kept'), 0);
    const cancelled = browserScheduler.setTimeout(() => fired.push('cancelled'), 0);
    browserScheduler.clearTimeout(cancelled);

    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(fired).toEqual(['kept']);
  });

  it('reports a real clock', () => {
    const before = Date.now();
    expect(browserScheduler.now()).toBeGreaterThanOrEqual(before);
  });
});

describe('window message plumbing', () => {
  it('wraps outbound messages in pluginMessage, as Figma requires', () => {
    const spy = vi.spyOn(window.parent, 'postMessage').mockImplementation(() => undefined);
    postToSandbox({ type: 'uiReady' });
    expect(spy).toHaveBeenCalledWith({ pluginMessage: { type: 'uiReady' } }, '*');
    spy.mockRestore();
  });

  /**
   * The handshake failure that cost a debugging session: the sandbox's reply is
   * dropped if the listener is not attached yet. This asserts the listener path
   * works against a real `window` rather than a simulated one.
   */
  it('routes an inbound window message into the client', async () => {
    const onEvent = vi.fn();
    const client = createBridgeClient({
      send: () => undefined,
      scheduler: browserScheduler,
      onEvent,
    });

    const listener = (event: MessageEvent<{ pluginMessage?: unknown }>): void => {
      client.receive(event.data.pluginMessage);
    };
    window.addEventListener('message', listener);

    const ready: MainToUi = { type: 'ready', protocolVersion: 1, runtime: { Intl: true } };
    window.postMessage({ pluginMessage: ready }, '*');

    await new Promise((resolve) => setTimeout(resolve, 5));
    window.removeEventListener('message', listener);

    expect(onEvent).toHaveBeenCalledWith(ready);
  });
});
