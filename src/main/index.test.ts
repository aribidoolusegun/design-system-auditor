import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createFigmaDouble, type FigmaDouble } from './figma-double';
import { PROTOCOL_VERSION, WINDOW } from '../bridge/index';

/**
 * `main/` booted against the test double — the reason task 7.3 exists.
 *
 * The module runs on import: it calls `showUI`, reads the stored size and
 * registers `figma.ui.onmessage`. So the double has to be installed as the global
 * *before* the dynamic import, and the module registry reset between tests, or
 * the first test's sandbox answers the second test's messages.
 */
async function boot(double: FigmaDouble): Promise<void> {
  vi.resetModules();
  (globalThis as unknown as Record<string, unknown>).figma = double.figma;
  (globalThis as unknown as Record<string, unknown>).__html__ = '<html>ui</html>';
  await import('./index');
}

/** Handlers reply on a microtask, sync and async alike. */
const settle = (): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, 0);
  });

describe('sandbox entry point', () => {
  let double: FigmaDouble;

  beforeEach(async () => {
    double = createFigmaDouble();
    await boot(double);
  });

  it('creates the UI at the specified size', () => {
    expect(double.shownHtml()).toBe('<html>ui</html>');
    expect(double.shownOptions()).toMatchObject({
      width: WINDOW.defaultWidth,
      height: WINDOW.defaultHeight,
    });
  });

  it('registers a message handler during synchronous startup', () => {
    // This is what makes the handshake unraceable in *this* direction: the
    // handler exists before the iframe can post anything at all.
    expect(double.hasHandler()).toBe(true);
  });

  it('sends nothing before the UI announces itself', () => {
    // A `ready` sent eagerly reaches a window with no listener and is dropped
    // silently, and the panel then waits forever. This is the regression guard.
    expect(double.posted).toHaveLength(0);
  });

  it('answers uiReady with ready, carrying the protocol version', () => {
    double.send({ type: 'uiReady' });
    expect(double.posted).toHaveLength(1);
    expect(double.posted[0]).toMatchObject({
      type: 'ready',
      protocolVersion: PROTOCOL_VERSION,
    });
  });

  it('reports runtime capability so the UI need not guess', () => {
    double.send({ type: 'uiReady' });
    const ready = double.posted[0] as { runtime: Record<string, boolean> };
    expect(Object.keys(ready.runtime).length).toBeGreaterThan(5);
    expect(ready.runtime['Object.hasOwn']).toBe(true);
  });

  it('answers a ping with a correlated pong', async () => {
    double.send({ type: 'ping', requestId: 'r1', sentAt: 1234 });
    await settle();
    expect(double.posted).toEqual([{ type: 'pong', requestId: 'r1', sentAt: 1234 }]);
  });

  it('returns both settings tiers and reports edit access', async () => {
    double.send({ type: 'getSettings', requestId: 'r2' });
    await settle();
    expect(double.posted[0]).toMatchObject({
      type: 'settings',
      requestId: 'r2',
      canEditProject: true,
    });
  });

  it('answers a declared-but-unhandled request with not-implemented', async () => {
    // Never nothing: a request that produces no response leaves the UI waiting for its
    // timeout, which reads as a frozen panel rather than a limitation.
    //
    // `applyFix` stands in for `scan` here since M3 — `scan` is answered now, and this
    // property is about the *shape* of the reply to anything that is not.
    double.send({ type: 'applyFix', requestId: 'r3', issueId: 'i1', nodeIds: [] });
    await settle();
    expect(double.posted[0]).toMatchObject({
      type: 'error',
      requestId: 'r3',
      error: { code: 'not-implemented' },
    });
  });

  it('clamps and applies a resize', () => {
    double.send({ type: 'resize', width: 100, height: 100 });
    expect(double.resizes.at(-1)).toEqual({ width: WINDOW.minWidth, height: WINDOW.minHeight });

    double.send({ type: 'resize', width: 5000, height: 5000 });
    expect(double.resizes.at(-1)).toEqual({ width: WINDOW.maxWidth, height: WINDOW.maxHeight });
  });

  it('debounces the size write to one per burst', async () => {
    double.send({ type: 'resize', width: 500, height: 600 });
    double.send({ type: 'resize', width: 600, height: 700 });
    double.send({ type: 'resize', width: 700, height: 800 });
    // A drag emits a message per pointer move; without debouncing one drag
    // queues dozens of asynchronous writes that all land after the user stops.
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(double.storage.size).toBe(1);
    expect(double.storage.get('ui.windowSize')).toEqual({ width: 700, height: 800 });
  });

  /**
   * A stale iframe against a fresh sandbox is a real state, not a hypothetical.
   *
   * Figma caches plugin bundles and the two halves are separate files, so a UI built
   * before the M2 close can still be posting `runSpike` and `spikeReport` at a sandbox
   * that no longer declares them. The `ready` handshake carries `protocolVersion` to
   * *detect* the mismatch; this asserts the sandbox survives it in the meantime rather
   * than acting on a message it no longer understands.
   */
  it('ignores message types that were removed from the contract', () => {
    for (const removed of [
      { type: 'runSpike', action: 'S3' },
      { type: 'spikeReport', section: { id: 'S2', title: 'S2', results: [] } },
    ]) {
      double.send(removed);
    }

    expect(double.posted).toHaveLength(0);
    expect(double.notifications).toHaveLength(0);
  });

  it('ignores malformed messages rather than crashing the plugin', () => {
    for (const junk of [null, 'text', 42, {}, { type: 'nope' }, { type: 'ping' }]) {
      expect(() => {
        double.send(junk);
      }).not.toThrow();
    }
    expect(double.posted).toHaveLength(0);
  });
});

describe('sandbox entry point in Dev Mode', () => {
  it('reports that project settings cannot be written', async () => {
    const double = createFigmaDouble({ editorType: 'dev' });
    await boot(double);
    double.send({ type: 'getSettings', requestId: 'r1' });
    await settle();
    expect(double.posted[0]).toMatchObject({ canEditProject: false });
  });

  it('refuses setSettings with no-edit-access rather than a generic failure', async () => {
    const double = createFigmaDouble({ editorType: 'dev' });
    await boot(double);
    double.send({ type: 'setSettings', requestId: 'r2' });
    await settle();
    // The UI can act on this — it is the user's file permissions, not our bug.
    expect(double.posted[0]).toMatchObject({
      type: 'error',
      error: { code: 'no-edit-access' },
    });
  });
});

describe('restoring a persisted window size', () => {
  it('applies a stored size on startup', async () => {
    const double = createFigmaDouble({ storage: { 'ui.windowSize': { width: 720, height: 820 } } });
    await boot(double);
    await settle();
    // The UI opens at the default first rather than waiting on storage: reading
    // before showing would delay the panel on every launch to save one resize on
    // some of them.
    expect(double.resizes.at(-1)).toEqual({ width: 720, height: 820 });
  });

  it('ignores a corrupt stored size', async () => {
    const double = createFigmaDouble({ storage: { 'ui.windowSize': { width: 'wide' } } });
    await boot(double);
    await settle();
    expect(double.resizes).toHaveLength(0);
  });
});

/**
 * The scan path through the sandbox — M2.4, kept after the harness was deleted.
 *
 * `session.test.ts` covers the orchestrator with an injected traversal, and
 * `scan-e2e.test.ts` covers the engine with no bridge. Neither covers the *wiring*:
 * that `recordSnapshot` reaches the session, that progress is emitted through
 * `server.emit` while the traversal runs rather than in a burst afterwards, and that a
 * `cancelScan` arriving on a separate message reaches the token.
 */
describe('recordSnapshot through the sandbox', () => {
  /** A tiny document: one page, two frames, one of them nested. */
  const document = [
    {
      id: '0:1',
      name: 'Page 1',
      children: [
        {
          id: '1:1',
          name: 'Card',
          type: 'FRAME',
          visible: true,
          width: 200,
          height: 100,
          children: [
            { id: '1:2', name: 'Label', type: 'TEXT', visible: true, width: 80, height: 20 },
          ],
        },
        { id: '2:1', name: 'Loose', type: 'RECTANGLE', visible: true, width: 40, height: 40 },
      ],
    },
  ];

  const posted = <T>(double: FigmaDouble, type: string): T[] =>
    double.posted.filter((m): m is T => (m as { type?: string }).type === type);

  it('answers with a snapshot and its counts', async () => {
    const double = createFigmaDouble({ pages: document, fileName: 'Doc' });
    await boot(double);

    double.send({ type: 'recordSnapshot', requestId: 'r1', scope: { kind: 'file' } });
    await settle();

    const [response] = posted<{ stats: { nodesVisited: number }; json: string | null }>(
      double,
      'snapshotRecorded',
    );
    expect(response?.stats.nodesVisited).toBe(3);
    expect(response?.json).toContain('"Card"');
  });

  it('loads every page before a file-scope traversal', async () => {
    const double = createFigmaDouble({ pages: document });
    await boot(double);

    double.send({ type: 'recordSnapshot', requestId: 'r1', scope: { kind: 'file' } });
    await settle();

    // Skipping this does not fail loudly under `documentAccess: "dynamic-page"` — every
    // page reports no children, which reads as a clean file.
    expect(double.loadAllPagesCalls()).toBe(1);
  });

  it('emits progress before the response, not after', async () => {
    const double = createFigmaDouble({ pages: document });
    await boot(double);

    double.send({ type: 'recordSnapshot', requestId: 'r1', scope: { kind: 'file' } });
    await settle();

    const types = double.posted.map((m) => (m as { type?: string }).type);
    const firstProgress = types.indexOf('scanProgress');
    const response = types.indexOf('snapshotRecorded');

    expect(firstProgress).toBeGreaterThanOrEqual(0);
    expect(firstProgress).toBeLessThan(response);
  });

  it('scans a selection when asked for one', async () => {
    const double = createFigmaDouble({
      pages: document,
      selection: [document[0]?.children[1]],
    });
    await boot(double);

    double.send({ type: 'recordSnapshot', requestId: 'r1', scope: { kind: 'selection' } });
    await settle();

    const [response] = posted<{ stats: { nodesVisited: number } }>(double, 'snapshotRecorded');
    expect(response?.stats.nodesVisited).toBe(1);
    // A selection is not a page, and it must not trigger a whole-file load.
    expect(double.loadAllPagesCalls()).toBe(0);
  });

  it('rejects a second scan while one is running, with a usable message', async () => {
    const double = createFigmaDouble({ pages: document });
    await boot(double);

    // Both sent before settling, so the second arrives mid-traversal.
    double.send({ type: 'recordSnapshot', requestId: 'r1', scope: { kind: 'file' } });
    double.send({ type: 'recordSnapshot', requestId: 'r2', scope: { kind: 'file' } });
    await settle();

    const errors = posted<{ requestId: string; error: { message: string } }>(double, 'error');
    expect(errors).toHaveLength(1);
    expect(errors[0]?.requestId).toBe('r2');
    expect(errors[0]?.error.message).toContain('already running');
    // The first one still completes. A rejected duplicate must not take the real scan
    // down with it.
    expect(posted(double, 'snapshotRecorded')).toHaveLength(1);
  });

  it('routes a cancelScan event to the running traversal', async () => {
    /*
     * Big enough to yield. `performance.chunkSize` is 2,000, and the walk only hands
     * control back at a chunk boundary — on a three-node document the whole traversal
     * runs to completion inside one synchronous burst, so there is no moment at which a
     * cancel could arrive. That is not a bug to fix; it is what "cancel the traversal in
     * flight" means. But it does mean this test needs a document with a flight.
     */
    const many = {
      id: '0:1',
      name: 'Big',
      children: Array.from({ length: 2_500 }, (_, i) => ({
        id: `9:${String(i)}`,
        name: 'Rect',
        type: 'RECTANGLE',
        visible: true,
        width: 10,
        height: 10,
      })),
    };

    const double = createFigmaDouble({ pages: [many] });
    await boot(double);

    double.send({ type: 'recordSnapshot', requestId: 'r1', scope: { kind: 'file' } });
    // Let the handler start and the walk reach its first yield. Sending the cancel
    // synchronously would arrive before the traversal existed, and `session.cancel()`
    // is deliberately a no-op then — see the note on CancelScanEvent in protocol.ts.
    await settle();
    double.send({ type: 'cancelScan' });
    await settle();

    const [response] = posted<{
      stats: { truncated: boolean; truncatedReason: string | null; nodesVisited: number };
      json: string | null;
      omitted: string | null;
    }>(double, 'snapshotRecorded');

    // Cancelling is not failing: a response arrives, it says why it stopped, it carries
    // what was collected, and it declines to be recorded as a fixture.
    expect(response?.stats.truncated).toBe(true);
    expect(response?.stats.truncatedReason).toBe('cancelled');
    expect(response?.stats.nodesVisited).toBeGreaterThan(0);
    expect(response?.stats.nodesVisited).toBeLessThan(2_500);
    expect(response?.json).toBeNull();
    expect(response?.omitted).toBe('cancelled');
  });

  it('drops a cancel that arrives before the traversal starts', async () => {
    /*
     * The window is one microtask wide and unreachable from the UI, which cannot render
     * a live Cancel button before the request is posted. Pinned anyway, because the
     * alternative design — remembering the cancel for whichever scan starts next —
     * would let a stray click kill an unrelated later scan.
     */
    const double = createFigmaDouble({ pages: document });
    await boot(double);

    double.send({ type: 'recordSnapshot', requestId: 'r1', scope: { kind: 'file' } });
    double.send({ type: 'cancelScan' });
    await settle();

    const [response] = posted<{ stats: { truncated: boolean } }>(double, 'snapshotRecorded');
    expect(response?.stats.truncated).toBe(false);
  });

  it('ignores a cancelScan with nothing running', async () => {
    const double = createFigmaDouble({ pages: document });
    await boot(double);

    expect(() => {
      double.send({ type: 'cancelScan' });
    }).not.toThrow();
    await settle();
    expect(posted(double, 'error')).toHaveLength(0);
  });

  it('answers scan with a real summary — M3', async () => {
    // Through M2 this asserted `not-implemented`, deliberately: with no rules
    // registered the honest arithmetic was 100/100 on every file. The colour analyser
    // and the scoring engine changed that, and this is the assertion that says so.
    const double = createFigmaDouble({ pages: document });
    await boot(double);

    double.send({ type: 'scan', requestId: 'r1', scope: { kind: 'file' } });
    await settle();

    expect(posted(double, 'error')).toHaveLength(0);

    const [complete] = posted<{
      summary: {
        score: {
          overall: number | null;
          grade: string | null;
          categories: { status: string; category: string }[];
          coverage: { configured: number; evaluated: number; notEvaluated: number };
        };
        stats: { nodesVisited: number };
        settingsHash: string;
        issues: unknown[];
        severityTotals: Record<string, number>;
        ruleCounts: unknown[];
      };
    }>(double, 'scanComplete');

    expect(complete).toBeDefined();

    // Five categories have no analyser, so coverage is incomplete — no letter grade,
    // and every unevaluated category says so rather than reporting a clean 100.
    expect(complete?.summary.score.grade).toBeNull();
    expect(complete?.summary.score.coverage.configured).toBe(6);
    // One, not two: component landed at M8. Variables alone remains genuinely
    // unaudited, and must keep saying so rather than reporting a clean 100.
    expect(complete?.summary.score.coverage.notEvaluated).toBe(1);

    for (const category of complete?.summary.score.categories ?? []) {
      // The evaluated set grows one analyser per milestone; everything outside it
      // must still say so rather than reporting a clean 100.
      const evaluated = ['colour', 'typography', 'spacing', 'layout', 'component'];
      if (evaluated.includes(category.category)) continue;
      expect(category.status).toBe('not-evaluated');
    }
    expect(complete?.summary.settingsHash).toMatch(/^[0-9a-f]{8}$/u);
    expect(Array.isArray(complete?.summary.issues)).toBe(true);
    expect(Array.isArray(complete?.summary.ruleCounts)).toBe(true);
    expect(complete?.summary.severityTotals).toHaveProperty('critical');
  });

  it('rejects a second scan while one is running', async () => {
    // The session guard, reached through the bridge rather than in isolation. A user
    // double-clicking Run is the case, and it must produce a message rather than two
    // full traversals of a large file.
    const double = createFigmaDouble({ pages: document });
    await boot(double);

    double.send({ type: 'scan', requestId: 'a', scope: { kind: 'file' } });
    double.send({ type: 'scan', requestId: 'b', scope: { kind: 'file' } });
    await settle();

    const errors = posted<{ requestId: string }>(double, 'error');
    expect(errors).toHaveLength(1);
    expect(errors[0]?.requestId).toBe('b');
  });
});
