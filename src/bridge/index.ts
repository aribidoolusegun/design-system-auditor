/**
 * Typed message contract across the sandbox/iframe boundary.
 *
 * ARCHITECTURE.md §4, DATA_MODEL.md §8. This is the M1 slice — handshake,
 * round trip, resize. The full contract, including the summary-plus-window
 * payload, lands at M1 task 6.
 *
 * Everything here must be structured-clone safe: plain objects, no classes,
 * no functions, no Date. DATA_MODEL.md §1.
 */

/**
 * Sent by the UI as soon as its message listener is attached.
 *
 * **The handshake is UI-initiated, and it has to be.** `figma.showUI()` returns
 * immediately, but the iframe still has to load, parse, execute React, mount
 * and reach `addEventListener`. The sandbox script finishes long before that.
 * Figma does not queue `postMessage` for a UI that is not yet listening, so a
 * `ready` sent eagerly at startup is silently dropped.
 *
 * This direction cannot race: `figma.ui.onmessage` is installed during the
 * synchronous plugin startup, before the iframe can post anything at all.
 */
export interface UiReadyMessage {
  readonly type: 'uiReady';
}

/** Sent by the sandbox in reply to `uiReady`. Never sent unprompted. */
export interface ReadyMessage {
  readonly type: 'ready';
  /** Feature detection for spike S5 — which library APIs the sandbox provides. */
  readonly runtime: Readonly<Record<string, boolean>>;
}

/** Sent by the UI to prove the boundary works, and to measure its latency. */
export interface PingMessage {
  readonly type: 'ping';
  readonly nonce: string;
  /** UI-side timestamp, milliseconds. Echoed back so the UI can measure. */
  readonly sentAt: number;
}

/** The sandbox's reply. The nonce must match, or the transport is unreliable. */
export interface PongMessage {
  readonly type: 'pong';
  readonly nonce: string;
  readonly sentAt: number;
}

/**
 * Sent while the user drags the resize handle.
 *
 * Only the sandbox can resize the plugin window, so the iframe cannot do this
 * itself — it reports the size it wants and `main/` clamps and applies it.
 */
export interface ResizeMessage {
  readonly type: 'resize';
  readonly width: number;
  readonly height: number;
}

/**
 * Session A spike harness — TEMPORARY. Removed with `src/main/spikes/` when
 * W4 closes. SPIKE_RECOMMENDATIONS.md §7.
 */
export type SpikeAction =
  | 'S3'
  | 'S6'
  | 'S4:sync'
  | 'S4:async'
  | 'S4:per-node-commit'
  | 'S4:check:sync'
  | 'S4:check:async'
  | 'S4:check:per-node-commit'
  | 'S3:keys'
  | 'cleanup';

export interface RunSpikeMessage {
  readonly type: 'runSpike';
  readonly action: SpikeAction;
}

export interface SpikeResultMessage {
  readonly type: 'spikeResult';
  readonly section: {
    readonly id: string;
    readonly title: string;
    readonly results: readonly {
      readonly label: string;
      readonly ok: boolean;
      readonly detail: string;
    }[];
  };
}

export type UiToMain = UiReadyMessage | PingMessage | ResizeMessage | RunSpikeMessage;
export type MainToUi = ReadyMessage | PongMessage | SpikeResultMessage;

/** Window bounds. UI_SPEC.md §2.1. Shared so the UI can clamp while dragging. */
export const WINDOW = {
  defaultWidth: 480,
  defaultHeight: 640,
  minWidth: 380,
  minHeight: 440,
  maxWidth: 900,
  maxHeight: 900,
} as const;

/** Clamps a requested size into the bounds above. */
export function clampWindow(width: number, height: number): { width: number; height: number } {
  return {
    width: Math.round(Math.min(WINDOW.maxWidth, Math.max(WINDOW.minWidth, width))),
    height: Math.round(Math.min(WINDOW.maxHeight, Math.max(WINDOW.minHeight, height))),
  };
}

/**
 * Narrows an unknown inbound value to a UI→main message.
 *
 * Messages arrive as `unknown` from `postMessage`. Validating at the boundary
 * rather than trusting the type is what stops a malformed message crashing the
 * sandbox — M1_PLAN W6 acceptance.
 */
export function isUiToMain(value: unknown): value is UiToMain {
  if (typeof value !== 'object' || value === null) return false;
  const m = value as Record<string, unknown>;

  if (m.type === 'uiReady') return true;
  if (m.type === 'ping') {
    return typeof m.nonce === 'string' && typeof m.sentAt === 'number';
  }
  if (m.type === 'runSpike') {
    return typeof m.action === 'string';
  }
  if (m.type === 'resize') {
    return (
      typeof m.width === 'number' &&
      typeof m.height === 'number' &&
      Number.isFinite(m.width) &&
      Number.isFinite(m.height)
    );
  }
  return false;
}

/** Narrows an unknown inbound value to a main→UI message. */
export function isMainToUi(value: unknown): value is MainToUi {
  if (typeof value !== 'object' || value === null) return false;
  const m = value as Record<string, unknown>;
  if (m.type === 'ready') return typeof m.runtime === 'object' && m.runtime !== null;
  if (m.type === 'spikeResult') return typeof m.section === 'object' && m.section !== null;
  return m.type === 'pong' && typeof m.nonce === 'string' && typeof m.sentAt === 'number';
}
