/**
 * Typed message contract across the sandbox/iframe boundary.
 *
 * ARCHITECTURE.md §4, DATA_MODEL.md §8.
 *
 * - `protocol.ts` — the vocabulary and its validators. Pure declaration.
 * - `client.ts` — the requesting side, with correlation and timeouts.
 * - `server.ts` — the answering side, with typed handlers.
 *
 * Transport is injected into both halves rather than imported. `bridge/`
 * compiles with no DOM and no Figma lib, which is what makes it provably
 * environment-agnostic — and it is why the whole request path is testable
 * without either environment.
 */

export * from './protocol';
export { BridgeRequestError, createBridgeClient } from './client';
export type { BridgeClient, ClientOptions, RequestOptions, Scheduler } from './client';
export { BridgeHandlerError, createBridgeServer } from './server';
export type { BridgeServer, Handler, Handlers, HandlerResult, ServerOptions } from './server';
