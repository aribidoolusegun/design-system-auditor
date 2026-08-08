import { describe, expect, it } from 'vitest';
import { createFigmaDouble } from './figma-double';
import { createBridgeServer, WINDOW, type Handlers, type MainToUi } from '../bridge/index';
import { DEFAULT_PROJECT_SETTINGS, DEFAULT_USER_SETTINGS, FREE_ENTITLEMENTS } from '../types/index';

/**
 * The double is exercised against the real bridge server rather than in
 * isolation. A double nobody drives is a second implementation to maintain; this
 * shows it is enough to test `main/`'s actual job, which is wiring requests to
 * handlers and persisting a window size.
 */
const handlers: Handlers = {
  ping: (request) => ({ sentAt: request.sentAt }),
  getEntitlements: () => ({ entitlements: FREE_ENTITLEMENTS }),
  getSettings: () => ({
    project: DEFAULT_PROJECT_SETTINGS,
    user: DEFAULT_USER_SETTINGS,
    canEditProject: true,
  }),
};

describe('figma test double', () => {
  it('records showUI and its options', () => {
    const double = createFigmaDouble();
    double.figma.showUI('<html>', { width: WINDOW.defaultWidth, height: WINDOW.defaultHeight });
    expect(double.shownHtml()).toBe('<html>');
    expect(double.shownOptions()).toEqual({
      width: WINDOW.defaultWidth,
      height: WINDOW.defaultHeight,
    });
  });

  it('drives a real bridge server end to end', async () => {
    const double = createFigmaDouble();
    const server = createBridgeServer({
      send: (message: MainToUi) => {
        double.figma.ui.postMessage(message);
      },
      handlers,
    });
    double.figma.ui.onmessage = (raw) => {
      server.receive(raw);
    };

    double.send({ type: 'ping', requestId: 'r1', sentAt: 99 });
    await Promise.resolve();
    await Promise.resolve();

    expect(double.posted).toEqual([{ type: 'pong', requestId: 'r1', sentAt: 99 }]);
  });

  it('fails loudly when nothing has registered a handler', () => {
    const double = createFigmaDouble();
    // Silence here would look like a dropped message and send the reader hunting
    // through the protocol instead of the test setup.
    expect(() => {
      double.send({ type: 'uiReady' });
    }).toThrow(/No figma.ui.onmessage handler/);
    expect(double.hasHandler()).toBe(false);
  });

  it('round-trips clientStorage and can be pre-seeded', async () => {
    const double = createFigmaDouble({ storage: { 'ui.windowSize': { width: 700, height: 800 } } });
    expect(await double.figma.clientStorage.getAsync('ui.windowSize')).toEqual({
      width: 700,
      height: 800,
    });
    await double.figma.clientStorage.setAsync('ui.windowSize', { width: 500, height: 600 });
    expect(double.storage.get('ui.windowSize')).toEqual({ width: 500, height: 600 });
  });

  it('reports Dev Mode, the one read-only state the API exposes', () => {
    // There is no permissions query, so this is the only edit-access signal
    // available before a write is attempted. See SETTINGS.md §2.
    expect(createFigmaDouble().figma.editorType).toBe('figma');
    expect(createFigmaDouble({ editorType: 'dev' }).figma.editorType).toBe('dev');
  });

  it('captures resizes and notifications in order', () => {
    const double = createFigmaDouble();
    double.figma.ui.resize(500, 600);
    double.figma.ui.resize(700, 800);
    double.figma.notify('done');
    expect(double.resizes).toEqual([
      { width: 500, height: 600 },
      { width: 700, height: 800 },
    ]);
    expect(double.notifications).toEqual(['done']);
  });
});
