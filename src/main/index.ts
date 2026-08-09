/**
 * Figma sandbox entry point — ARCHITECTURE.md §1.1.
 *
 * M2.4 slice: create the UI, persist its size, answer a ping, report runtime
 * capability, and run a real traversal with live progress and a working cancel.
 * No analysers and no mutation — M3 and M7.
 */

import {
  BridgeHandlerError,
  clampWindow,
  createBridgeServer,
  DEFAULT_SERIALISE_CEILING,
  PROTOCOL_VERSION,
  WINDOW,
  type Handlers,
  type MainToUi,
  type SpikeAction,
  type SpikeResultEvent,
} from '../bridge/index';
import { DEFAULT_PROJECT_SETTINGS, DEFAULT_USER_SETTINGS, FREE_ENTITLEMENTS } from '../types/index';
import { createScanSession, ScanInProgressError } from './engine/session';
import { recordSnapshot } from './recorder';
// TEMPORARY — Session A harness. Delete with src/main/spikes/ at W4 close.
import { runS2TextNode } from './spikes/s2-textnode';
import { runS3 } from './spikes/s3-binding';
import { runS3Keys } from './spikes/s3-keys';
import { sweepAll } from './spikes/fixtures';
import { checkS4, cleanupS4, runS4Mutation, type Variant } from './spikes/s4-undo';
import { runS6 } from './spikes/s6-plugindata';

/**
 * Window size is a property of the person, not the file — SETTINGS.md §2.
 * `clientStorage` is per-user and per-machine, which is exactly right for a
 * preference about how big someone likes their panel.
 */
const SIZE_KEY = 'ui.windowSize';

interface StoredSize {
  readonly width: number;
  readonly height: number;
}

function isStoredSize(value: unknown): value is StoredSize {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return typeof v.width === 'number' && typeof v.height === 'number';
}

/**
 * Feature detection for spike S5 — SPIKES.md.
 *
 * Answered on 8 Aug 2026: everything through ES2022 is present, `Object.groupBy`
 * (ES2024) is not. The probe stays because Figma's sandbox is versioned by their
 * client, so the reading is a snapshot rather than a contract. Re-checking costs
 * one plugin launch.
 *
 * Every lookup is untyped on purpose — a direct reference would only compile at
 * a `lib` level we are trying to verify, which is circular.
 */
function detectRuntime(): Record<string, boolean> {
  const g = globalThis as unknown as Record<string, unknown>;
  const fn = (owner: unknown, key: string): boolean =>
    typeof (owner as Record<string, unknown> | null)?.[key] === 'function';

  return {
    'Object.hasOwn': fn(Object, 'hasOwn'),
    'Object.groupBy': fn(Object, 'groupBy'),
    'Object.fromEntries': fn(Object, 'fromEntries'),
    'Array.prototype.at': fn(Array.prototype, 'at'),
    'Array.prototype.flat': fn(Array.prototype, 'flat'),
    'String.prototype.replaceAll': fn(String.prototype, 'replaceAll'),
    structuredClone: fn(g, 'structuredClone'),
    'Promise.allSettled': fn(Promise, 'allSettled'),
    Intl: typeof g.Intl === 'object',
    WeakRef: fn(g, 'WeakRef'),
  };
}

function send(message: MainToUi): void {
  figma.ui.postMessage(message);
}

/**
 * Persisting is debounced because a drag emits a message per pointer move, and
 * `clientStorage` writes are asynchronous. Without this, one drag queues dozens
 * of writes that all resolve after the user has stopped.
 */
let saveTimer: ReturnType<typeof setTimeout> | undefined;

function persistSize(size: StoredSize): void {
  if (saveTimer !== undefined) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    void figma.clientStorage.setAsync(SIZE_KEY, size).catch(() => {
      // A failed preference write is not worth interrupting the user for.
      // The size still applies for this session; it just will not be restored.
    });
  }, 300);
}

// The UI is created immediately at the default size rather than waiting on
// storage. Reading first would delay the panel appearing on every launch to
// save a single resize on some of them.
figma.showUI(__html__, {
  width: WINDOW.defaultWidth,
  height: WINDOW.defaultHeight,
  themeColors: true,
});

/**
 * Request handlers.
 *
 * Every request produces exactly one response. A request with no handler here
 * answers `not-implemented` rather than nothing at all — silence would leave the
 * UI waiting for its timeout, which reads as a frozen panel.
 *
 * `scan`, `applyFix` and `export` are deliberately absent: they are declared in
 * the contract so it stays stable, and M3 and M7 fill them in. `scan` is *not*
 * answered at M2 on purpose — see the note on `RecordSnapshotRequest` in
 * bridge/protocol.ts: with no rules registered the honest score is 100/100 on
 * every file, and shipping that is worse than answering `not-implemented`.
 */
const perf = DEFAULT_USER_SETTINGS.performance;

const handlers: Handlers = {
  ping: (request) => ({ sentAt: request.sentAt }),

  // Settings and entitlements return their defaults at M1. Persistence is M6;
  // what matters now is that the shapes and the round trip are real, so the UI
  // can be built against them rather than against a mock.
  getEntitlements: () => ({ entitlements: FREE_ENTITLEMENTS }),

  getSettings: () => ({
    project: DEFAULT_PROJECT_SETTINGS,
    user: DEFAULT_USER_SETTINGS,
    // Project settings live in document plugin data and need edit access.
    //
    // Dev Mode is the only read-only state the API exposes ahead of a write —
    // there is no permissions query. A view-only *file* is indistinguishable
    // from an editable one until the write is attempted, so `setSettings`
    // surfaces `no-edit-access` when it fails rather than pretending to know
    // in advance. SETTINGS.md §2.
    canEditProject: figma.editorType !== 'dev',
  }),

  setSettings: () => {
    if (figma.editorType === 'dev') {
      throw new BridgeHandlerError(
        'no-edit-access',
        'Dev Mode is read-only. Project settings cannot be written here.',
      );
    }
    // Persistence is M6. The round trip is real now so the UI can be built
    // against it rather than against a mock.
    return {};
  },

  requestOccurrences: () => ({ issues: [], hasMore: false }),

  recordSnapshot: async (request) => {
    // Progress is emitted from inside the handler, so the events interleave with
    // the traversal rather than arriving in a burst after it. That is the whole
    // point of the exercise: `server.emit` posts immediately, and the walk yields
    // to the event loop every chunk, which is what keeps the editor responsive.
    let result;
    try {
      result = await session.run({
        scope: request.scope,
        settings: DEFAULT_PROJECT_SETTINGS,
        // From the settings tier that owns them, not from `DEFAULT_LIMITS`. The two
        // hold the same three numbers today, and taking them from here means a
        // change in SETTINGS.md reaches the traversal instead of quietly disagreeing
        // with it. Persistence is M6; the wiring is right now.
        limits: {
          maxNodes: perf.maxNodes,
          chunkSize: perf.chunkSize,
          scanTimeoutMs: perf.scanTimeoutMs,
        },
        onProgress: (progress) => {
          server.emit({
            type: 'scanProgress',
            phase: progress.phase,
            nodesVisited: progress.nodesVisited,
            percent: progress.percent,
          });
        },
      });
    } catch (thrown) {
      // Translated rather than left to the generic `handler-failed`, so the UI can
      // say "a scan is already running" instead of showing a stack trace for a
      // double-click.
      if (thrown instanceof ScanInProgressError) {
        throw new BridgeHandlerError('handler-failed', thrown.message);
      }
      throw thrown;
    }

    const { snapshot } = result;
    const recorded = recordSnapshot(
      snapshot,
      request.maxSerialisedNodes ?? DEFAULT_SERIALISE_CEILING,
    );

    return {
      stats: snapshot.stats,
      eligibleNodes: snapshot.eligibleNodes,
      exclusions: result.exclusions,
      pages: snapshot.pages,
      durationMs: result.durationMs,
      ...recorded,
    };
  },
};

/**
 * The one in-flight traversal.
 *
 * Module scope, because a `cancelScan` event arrives on a different message than
 * the `recordSnapshot` request it interrupts. Anything narrower than this would
 * mean the cancel had nothing to reach.
 */
const session = createScanSession();

const server = createBridgeServer({
  send,
  handlers,
  onEvent: (event) => {
    switch (event.type) {
      case 'uiReady':
        // The UI announces itself once its listener exists. Replying here rather
        // than sending eagerly at startup is the whole fix for the dropped
        // handshake — see the note on UiReadyEvent in bridge/protocol.ts.
        server.emit({
          type: 'ready',
          protocolVersion: PROTOCOL_VERSION,
          runtime: detectRuntime(),
        });
        return;

      case 'resize': {
        const size = clampWindow(event.width, event.height);
        figma.ui.resize(size.width, size.height);
        persistSize(size);
        return;
      }

      case 'cancelScan':
        // Tolerant of arriving with nothing running — the button is live whenever
        // the panel is, and a cancel one frame after a scan completed is a race the
        // user cannot avoid and should not be punished for.
        session.cancel();
        return;

      case 'runSpike':
        void runSpike(event.action);
        return;

      case 'spikeReport': {
        // S2 runs in the iframe — whether a sandboxed frame may download is a
        // property of the frame, not of this process. The section is echoed back
        // so every spike result renders through one path, and the toast is raised
        // here because the iframe has no figma.notify.
        server.emit({ type: 'spikeResult', section: event.section });
        const failed = event.section.results.filter((r) => !r.ok).length;
        figma.notify(
          `${event.section.id}: ${String(event.section.results.length)} checks, ${String(failed)} failed`,
        );
        return;
      }
    }
  },
  onMalformed: () => {
    // Ignored, never thrown on. A crash here takes the whole plugin down.
    // M1_PLAN W6 acceptance.
  },
});

figma.ui.onmessage = (raw: unknown): void => {
  server.receive(raw);
};

/** TEMPORARY — Session A harness. SPIKE_RECOMMENDATIONS.md §7. */
async function runSpike(action: SpikeAction): Promise<void> {
  try {
    if (action === 'cleanup') {
      // Sweeps every harness-owned node from both spikes, plus the variable
      // collections. cleanupS4 additionally catches fixtures created before
      // tagging existed.
      const legacy = cleanupS4();
      const swept = await sweepAll();
      const total = swept.nodes + legacy;
      figma.notify(
        `Removed ${String(total)} node${total === 1 ? '' : 's'}` +
          (swept.collections > 0
            ? ` and ${String(swept.collections)} variable collection${swept.collections === 1 ? '' : 's'}`
            : ''),
      );
      return;
    }

    // `S3:keys` is tested before the bare `S3`, and before the `S4:` prefix
    // branches: the final arm is an unguarded fallthrough that assumes an
    // `S4:` prefix, so any new action must be matched above it.
    const section =
      action === 'S2:textnode'
        ? await runS2TextNode()
        : action === 'S3:keys'
          ? await runS3Keys()
          : action === 'S3'
            ? await runS3()
            : action === 'S6'
              ? runS6()
              : action.startsWith('S4:check:')
                ? checkS4(action.slice('S4:check:'.length) as Variant)
                : await runS4Mutation(action.slice('S4:'.length) as Variant);

    const message: SpikeResultEvent = { type: 'spikeResult', section };
    send(message);

    // A result rendered below the fold is indistinguishable from one that never
    // ran. The toast makes completion observable wherever the panel is scrolled.
    const failed = section.results.filter((r) => !r.ok).length;
    figma.notify(
      `${section.id}: ${String(section.results.length)} checks, ${String(failed)} failed`,
    );
  } catch (err) {
    const message: SpikeResultEvent = {
      type: 'spikeResult',
      section: {
        id: action,
        title: `${action} — threw`,
        results: [{ label: 'unhandled error', ok: false, detail: String(err) }],
      },
    };
    send(message);
  }
}

// No eager `ready` here. The iframe is not listening yet, and Figma drops
// messages sent to a UI with no handler — the send would succeed silently and
// the panel would wait forever. The reply is sent from the `uiReady` branch
// above instead.

// Restore the persisted size after the panel is already up.
void figma.clientStorage
  .getAsync(SIZE_KEY)
  .then((stored: unknown) => {
    if (!isStoredSize(stored)) return;
    const size = clampWindow(stored.width, stored.height);
    figma.ui.resize(size.width, size.height);
  })
  .catch(() => {
    // Corrupt or unreadable preference — the default size is already applied.
  });
