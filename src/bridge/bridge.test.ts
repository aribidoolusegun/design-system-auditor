import { describe, expect, it, vi } from 'vitest';
import {
  BridgeHandlerError,
  BridgeRequestError,
  createBridgeClient,
  createBridgeServer,
  isMainToUi,
  isUiToMain,
  PROTOCOL_VERSION,
  clampWindow,
  WINDOW,
  type Handlers,
  type MainToUi,
  type Scheduler,
  type UiToMain,
} from './index';
import { DEFAULT_PROJECT_SETTINGS, DEFAULT_USER_SETTINGS, FREE_ENTITLEMENTS } from '../types/index';

/**
 * `structuredClone` is a host global, not part of this project's `lib`. The
 * shared project has no DOM lib on purpose — that is the boundary doing its job.
 */
declare function structuredClone<T>(value: T): T;

/**
 * A scheduler under test control.
 *
 * The whole reason `bridge/` takes one rather than reaching for `setTimeout` is
 * this: timeouts are exercised by advancing a number, so there is no real waiting
 * and no fake-timer setup, and the result cannot flake on a slow machine.
 */
function testScheduler(): Scheduler & { advance(ms: number): void; pending(): number } {
  let clock = 1_000_000;
  let nextHandle = 1;
  const timers = new Map<number, { at: number; callback: () => void }>();

  return {
    setTimeout(callback, ms) {
      const handle = nextHandle++;
      timers.set(handle, { at: clock + ms, callback });
      return handle;
    },
    clearTimeout(handle) {
      timers.delete(handle);
    },
    now: () => clock,
    advance(ms) {
      clock += ms;
      for (const [handle, timer] of [...timers]) {
        if (timer.at <= clock) {
          timers.delete(handle);
          timer.callback();
        }
      }
    },
    pending: () => timers.size,
  };
}

/** Wires a client and a server directly to each other. */
function connect(handlers: Handlers, options: { timeoutMs?: number } = {}) {
  const scheduler = testScheduler();
  const toMain: UiToMain[] = [];
  const toUi: MainToUi[] = [];
  let deliver = true;

  const server = createBridgeServer({
    send: (message) => {
      toUi.push(message);
      if (deliver) client.receive(message);
    },
    handlers,
  });

  const client = createBridgeClient({
    send: (message) => {
      toMain.push(message);
      if (deliver) server.receive(message);
    },
    scheduler,
    ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
  });

  return {
    client,
    server,
    scheduler,
    toMain,
    toUi,
    /** Stops delivery in both directions, so a request can be left in flight. */
    cut: () => {
      deliver = false;
    },
  };
}

const handlers: Handlers = {
  ping: (request) => ({ sentAt: request.sentAt }),
  getEntitlements: () => ({ entitlements: FREE_ENTITLEMENTS }),
  getSettings: () => ({
    project: DEFAULT_PROJECT_SETTINGS,
    user: DEFAULT_USER_SETTINGS,
    canEditProject: true,
  }),
  setSettings: () => ({}),
  requestOccurrences: () => ({ issues: [], hasMore: false }),
};

describe('request/response correlation', () => {
  it('resolves with the response paired to the request', async () => {
    const { client } = connect(handlers);
    const pong = await client.request({ type: 'ping', sentAt: 42 });
    expect(pong.type).toBe('pong');
    expect(pong.sentAt).toBe(42);
  });

  it('mints a requestId and the response echoes it', async () => {
    const { client, toMain, toUi } = connect(handlers);
    await client.request({ type: 'ping', sentAt: 1 });
    const sent = toMain[0];
    const received = toUi[0];
    expect(sent && 'requestId' in sent ? sent.requestId : null).toBeTruthy();
    expect(received && 'requestId' in received ? received.requestId : null).toBe(
      sent && 'requestId' in sent ? sent.requestId : undefined,
    );
  });

  /**
   * The property that makes correlation worth having. With a single shared
   * channel and no IDs, concurrent requests are settled in arrival order — so
   * out-of-order replies hand each caller the wrong answer, which is worse than
   * an error because it looks like success.
   */
  it('pairs concurrent requests correctly when replies arrive out of order', async () => {
    const scheduler = testScheduler();
    const inbound: UiToMain[] = [];
    const client = createBridgeClient({
      send: (message) => inbound.push(message),
      scheduler,
    });

    const first = client.request({ type: 'ping', sentAt: 111 });
    const second = client.request({ type: 'ping', sentAt: 222 });
    expect(client.pendingCount()).toBe(2);

    const ids = inbound.map((m) => ('requestId' in m ? m.requestId : ''));

    // Reply to the second request first.
    client.receive({ type: 'pong', requestId: ids[1], sentAt: 222 });
    client.receive({ type: 'pong', requestId: ids[0], sentAt: 111 });

    expect((await first).sentAt).toBe(111);
    expect((await second).sentAt).toBe(222);
    expect(client.pendingCount()).toBe(0);
  });

  it('clears the pending entry once settled, so nothing leaks', async () => {
    const { client, scheduler } = connect(handlers);
    await client.request({ type: 'ping', sentAt: 1 });
    expect(client.pendingCount()).toBe(0);
    expect(scheduler.pending()).toBe(0);
  });

  it('reports a response that matches nothing pending', () => {
    const onUnroutable = vi.fn();
    const client = createBridgeClient({
      send: () => undefined,
      scheduler: testScheduler(),
      onUnroutable,
    });
    // A late reply to something already timed out, or one from a previous UI
    // instance. Dropping it in silence is how a stale reply gets mistaken for a
    // dead bridge.
    expect(client.receive({ type: 'pong', requestId: 'gone', sentAt: 1 })).toBe(false);
    expect(onUnroutable).toHaveBeenCalledWith('unmatched', expect.anything());
  });
});

describe('timeouts', () => {
  it('rejects rather than hanging when no reply arrives', async () => {
    const { client, scheduler, cut } = connect(handlers, { timeoutMs: 5_000 });
    cut();

    const promise = client.request({ type: 'getSettings' });
    expect(client.pendingCount()).toBe(1);

    scheduler.advance(5_000);

    await expect(promise).rejects.toBeInstanceOf(BridgeRequestError);
    await expect(promise).rejects.toMatchObject({ code: 'timeout' });
    expect(client.pendingCount()).toBe(0);
  });

  it('does not time out a request that was answered', async () => {
    const { client, scheduler } = connect(handlers, { timeoutMs: 5_000 });
    const pong = await client.request({ type: 'ping', sentAt: 7 });
    scheduler.advance(60_000);
    expect(pong.sentAt).toBe(7);
    expect(scheduler.pending()).toBe(0);
  });

  it('rejects everything in flight on dispose', async () => {
    const { client, cut } = connect(handlers);
    cut();
    const promise = client.request({ type: 'getEntitlements' });
    client.dispose();
    await expect(promise).rejects.toMatchObject({ code: 'timeout' });
    expect(client.pendingCount()).toBe(0);
  });
});

describe('errors', () => {
  it('rejects when a request has no handler', async () => {
    const { client } = connect(handlers);
    // Declared in the contract so it stays stable; implemented at M2.
    await expect(client.request({ type: 'scan', scope: { kind: 'file' } })).rejects.toMatchObject({
      code: 'not-implemented',
    });
  });

  it('turns a thrown handler into an error response, not a lost request', async () => {
    const { client } = connect({
      ...handlers,
      getSettings: () => {
        throw new Error('plugin data unavailable');
      },
    });
    await expect(client.request({ type: 'getSettings' })).rejects.toMatchObject({
      code: 'handler-failed',
      message: 'plugin data unavailable',
    });
  });

  it('preserves a handler-chosen error code', async () => {
    const { client } = connect({
      ...handlers,
      setSettings: () => {
        throw new BridgeHandlerError('no-edit-access', 'Dev Mode is read-only.');
      },
    });
    // Without this the UI cannot tell "you cannot edit this file" — actionable,
    // and not our fault — from "the plugin broke", which is.
    await expect(client.request({ type: 'setSettings' })).rejects.toMatchObject({
      code: 'no-edit-access',
      message: 'Dev Mode is read-only.',
    });
  });

  it('turns a rejected async handler into an error response', async () => {
    const { client } = connect({
      ...handlers,
      getEntitlements: () => Promise.reject(new Error('network refused')),
    });
    await expect(client.request({ type: 'getEntitlements' })).rejects.toMatchObject({
      code: 'handler-failed',
      message: 'network refused',
    });
  });
});

describe('malformed input crashes neither side', () => {
  const junk = [
    null,
    undefined,
    'a string',
    42,
    [],
    {},
    { type: 'nonsense' },
    { type: 'ping' }, // no requestId
    { type: 'ping', requestId: '' }, // empty requestId
    { type: 'ping', requestId: 'x' }, // no sentAt
    { type: 'resize', width: 'wide', height: null },
    { type: 'resize', width: NaN, height: NaN },
    { type: 'pong' }, // no requestId
  ];

  it.each(junk.map((v, i) => [i, v] as const))('server survives junk #%i', (_i, value) => {
    const onMalformed = vi.fn();
    const sent: MainToUi[] = [];
    const server = createBridgeServer({ send: (m) => sent.push(m), handlers, onMalformed });
    expect(() => server.receive(value)).not.toThrow();
    expect(sent).toHaveLength(0);
  });

  it.each(junk.map((v, i) => [i, v] as const))('client survives junk #%i', (_i, value) => {
    const client = createBridgeClient({ send: () => undefined, scheduler: testScheduler() });
    expect(() => client.receive(value)).not.toThrow();
  });

  it('validates spikeReport, which carries a UI-produced section', () => {
    // S2 is the one spike whose subject is the iframe, so the section travels
    // UI → main. The validator must accept it and reject a section-less report.
    expect(isUiToMain({ type: 'spikeReport', section: { id: 'S2', title: '', results: [] } })).toBe(
      true,
    );
    expect(isUiToMain({ type: 'spikeReport' })).toBe(false);
    expect(isUiToMain({ type: 'spikeReport', section: null })).toBe(false);
    expect(isUiToMain({ type: 'spikeReport', section: 'nope' })).toBe(false);
  });

  it('accepts a well-formed request and rejects a nearly-well-formed one', () => {
    expect(isUiToMain({ type: 'ping', requestId: 'r1', sentAt: 1 })).toBe(true);
    expect(isUiToMain({ type: 'ping', requestId: 'r1', sentAt: 'soon' })).toBe(false);
    expect(isMainToUi({ type: 'pong', requestId: 'r1', sentAt: 1 })).toBe(true);
    expect(isMainToUi({ type: 'pong', requestId: 1, sentAt: 1 })).toBe(false);
  });
});

describe('events take no reply', () => {
  it('routes an event to onEvent and answers nothing', () => {
    const onEvent = vi.fn();
    const sent: MainToUi[] = [];
    const server = createBridgeServer({ send: (m) => sent.push(m), handlers, onEvent });
    expect(server.receive({ type: 'uiReady' })).toBe(true);
    expect(onEvent).toHaveBeenCalledWith({ type: 'uiReady' });
    expect(sent).toHaveLength(0);
  });

  it('delivers a server-pushed event to the client', () => {
    const onEvent = vi.fn();
    const scheduler = testScheduler();
    const client = createBridgeClient({ send: () => undefined, scheduler, onEvent });
    const server = createBridgeServer({ send: (m) => client.receive(m), handlers });
    server.emit({ type: 'ready', protocolVersion: PROTOCOL_VERSION, runtime: { Intl: true } });
    expect(onEvent).toHaveBeenCalledWith({
      type: 'ready',
      protocolVersion: PROTOCOL_VERSION,
      runtime: { Intl: true },
    });
  });
});

/**
 * DATA_MODEL.md §1 makes structured-clone safety a hard constraint: every message
 * crosses the boundary by structured clone, and a violation fails at runtime, not
 * compile time. M1_PLAN W6 acceptance requires this be automated.
 */
describe('structured-clone safety over every message type', () => {
  const uiToMain: readonly UiToMain[] = [
    { type: 'uiReady' },
    { type: 'resize', width: 500, height: 700 },
    { type: 'runSpike', action: 'S3' },
    { type: 'spikeReport', section: { id: 'S2', title: 'S2', results: [] } },
    { type: 'ping', requestId: 'r', sentAt: 1 },
    { type: 'getEntitlements', requestId: 'r' },
    { type: 'getSettings', requestId: 'r' },
    { type: 'setSettings', requestId: 'r', project: DEFAULT_PROJECT_SETTINGS },
    { type: 'requestOccurrences', requestId: 'r', issueIds: ['i1'], offset: 0, limit: 50 },
    { type: 'scan', requestId: 'r', scope: { kind: 'page', pageId: '0:1' } },
    { type: 'applyFix', requestId: 'r', issueId: 'i1', nodeIds: ['1:2'] },
    { type: 'export', requestId: 'r', format: 'csv' },
  ];

  const mainToUi: readonly MainToUi[] = [
    { type: 'ready', protocolVersion: PROTOCOL_VERSION, runtime: { Intl: true } },
    { type: 'scanProgress', phase: 'collecting', nodesVisited: 10, percent: null },
    { type: 'spikeResult', section: { id: 'S3', title: 'S3', results: [] } },
    { type: 'pong', requestId: 'r', sentAt: 1 },
    { type: 'entitlements', requestId: 'r', entitlements: FREE_ENTITLEMENTS },
    {
      type: 'settings',
      requestId: 'r',
      project: DEFAULT_PROJECT_SETTINGS,
      user: DEFAULT_USER_SETTINGS,
      canEditProject: true,
    },
    { type: 'settingsSaved', requestId: 'r' },
    { type: 'occurrences', requestId: 'r', issues: [], hasMore: false },
    { type: 'fixApplied', requestId: 'r', applied: 40, skipped: 7 },
    { type: 'exportReady', requestId: 'r', filename: 'audit.csv', contents: 'a,b' },
    { type: 'error', requestId: 'r', error: { code: 'timeout', message: 'gone' } },
  ];

  it.each(uiToMain.map((m) => [m.type, m] as const))('clones UI→main %s', (_type, message) => {
    expect(structuredClone(message)).toEqual(message);
    expect(isUiToMain(message)).toBe(true);
  });

  it.each(mainToUi.map((m) => [m.type, m] as const))('clones main→UI %s', (_type, message) => {
    expect(structuredClone(message)).toEqual(message);
    expect(isMainToUi(message)).toBe(true);
  });

  /**
   * Pins coverage. A new message type added to a union without a sample here
   * would otherwise slip through the clone check unnoticed — which is the one
   * class of bug this suite exists to catch.
   */
  it('covers every declared message type', () => {
    expect(new Set(uiToMain.map((m) => m.type)).size).toBe(12);
    expect(new Set(mainToUi.map((m) => m.type)).size).toBe(11);
  });
});

describe('window bounds', () => {
  it('clamps to the UI_SPEC bounds', () => {
    expect(clampWindow(100, 100)).toEqual({ width: WINDOW.minWidth, height: WINDOW.minHeight });
    expect(clampWindow(5000, 5000)).toEqual({ width: WINDOW.maxWidth, height: WINDOW.maxHeight });
    expect(clampWindow(700, 800)).toEqual({ width: 700, height: 800 });
  });
});
