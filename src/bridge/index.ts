/**
 * Typed message contract across the sandbox/iframe boundary.
 *
 * ARCHITECTURE.md §4, DATA_MODEL.md §8. This is the smoke-test slice only —
 * `ready`, `ping`, `pong`. The full contract, including the summary-plus-window
 * payload, lands at M1 task 6.
 *
 * Everything here must be structured-clone safe: plain objects, no classes,
 * no functions, no Date. DATA_MODEL.md §1.
 */

/** Sent by the sandbox once the UI has been created. */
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

export type UiToMain = PingMessage;
export type MainToUi = ReadyMessage | PongMessage;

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
  return m.type === 'ping' && typeof m.nonce === 'string' && typeof m.sentAt === 'number';
}

/** Narrows an unknown inbound value to a main→UI message. */
export function isMainToUi(value: unknown): value is MainToUi {
  if (typeof value !== 'object' || value === null) return false;
  const m = value as Record<string, unknown>;
  if (m.type === 'ready') return typeof m.runtime === 'object' && m.runtime !== null;
  return m.type === 'pong' && typeof m.nonce === 'string' && typeof m.sentAt === 'number';
}
