/**
 * Figma sandbox entry point — ARCHITECTURE.md §1.1.
 *
 * Smoke-test slice: create the UI, answer a ping, report runtime capability.
 * No traversal, no analysers, no mutation. Those are M2 onwards.
 */

import { isUiToMain, type MainToUi, type PongMessage, type ReadyMessage } from '../bridge/index';

/** Window size from UI_SPEC.md §2.1. Resize persistence is task 3.1. */
const UI_WIDTH = 480;
const UI_HEIGHT = 640;

/**
 * Feature detection for spike S5 — DEPENDENCIES.md §6.6.
 *
 * The sandbox `lib` is pinned to ES2017 because @figma/plugin-typings still
 * ships `lib: ["es6"]` and the real ceiling is unverified. Vite transpiles
 * syntax but does not polyfill library APIs, so guessing high means a runtime
 * throw. This reports what actually exists so the floor can be raised on
 * evidence rather than assumption.
 */
function detectRuntime(): Record<string, boolean> {
  const g = globalThis as unknown as Record<string, unknown>;

  // Every lookup is untyped on purpose. The ES2017 `lib` pin means a direct
  // reference to `Object.fromEntries` or `Promise.allSettled` is a compile
  // error — which is the pin working, and is why the detector cannot name the
  // APIs it is detecting.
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

figma.showUI(__html__, { width: UI_WIDTH, height: UI_HEIGHT, themeColors: true });

figma.ui.onmessage = (raw: unknown): void => {
  if (!isUiToMain(raw)) {
    // Malformed inbound messages are ignored, never thrown on. A crash here
    // takes the whole plugin down. M1_PLAN W6 acceptance.
    return;
  }

  const pong: PongMessage = { type: 'pong', nonce: raw.nonce, sentAt: raw.sentAt };
  send(pong);
};

const ready: ReadyMessage = { type: 'ready', runtime: detectRuntime() };
send(ready);
