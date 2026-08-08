/**
 * Figma sandbox entry point — ARCHITECTURE.md §1.1.
 *
 * M1 slice: create the UI, persist its size, answer a ping, report runtime
 * capability. No traversal, no analysers, no mutation. Those are M2 onwards.
 */

import {
  clampWindow,
  isUiToMain,
  WINDOW,
  type MainToUi,
  type PongMessage,
  type ReadyMessage,
  type SpikeAction,
  type SpikeResultMessage,
} from '../bridge/index';
// TEMPORARY — Session A harness. Delete with src/main/spikes/ at W4 close.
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

figma.ui.onmessage = (raw: unknown): void => {
  if (!isUiToMain(raw)) {
    // Malformed inbound messages are ignored, never thrown on. A crash here
    // takes the whole plugin down. M1_PLAN W6 acceptance.
    return;
  }

  if (raw.type === 'uiReady') {
    // The UI announces itself once its listener exists. Replying here rather
    // than sending eagerly at startup is the whole fix for the dropped
    // handshake — see the note on UiReadyMessage in bridge/index.ts.
    const ready: ReadyMessage = { type: 'ready', runtime: detectRuntime() };
    send(ready);
    return;
  }

  if (raw.type === 'resize') {
    const size = clampWindow(raw.width, raw.height);
    figma.ui.resize(size.width, size.height);
    persistSize(size);
    return;
  }

  if (raw.type === 'runSpike') {
    void runSpike(raw.action);
    return;
  }

  const pong: PongMessage = { type: 'pong', nonce: raw.nonce, sentAt: raw.sentAt };
  send(pong);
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
      action === 'S3:keys'
        ? await runS3Keys()
        : action === 'S3'
          ? await runS3()
          : action === 'S6'
            ? runS6()
            : action.startsWith('S4:check:')
              ? checkS4(action.slice('S4:check:'.length) as Variant)
              : await runS4Mutation(action.slice('S4:'.length) as Variant);

    const message: SpikeResultMessage = { type: 'spikeResult', section };
    send(message);

    // A result rendered below the fold is indistinguishable from one that never
    // ran. The toast makes completion observable wherever the panel is scrolled.
    const failed = section.results.filter((r) => !r.ok).length;
    figma.notify(
      `${section.id}: ${String(section.results.length)} checks, ${String(failed)} failed`,
    );
  } catch (err) {
    const message: SpikeResultMessage = {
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
