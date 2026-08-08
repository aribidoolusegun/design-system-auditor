/**
 * A minimal `figma` global for testing `main/`.
 *
 * **Deliberately minimal, and its size is a signal.** `main/` is thin by design —
 * it creates the UI, persists its size, and hands requests to handlers.
 * ARCHITECTURE.md §1.1. If this file grows large, logic has leaked out of
 * `analysis/` and into the impure layer, and the fix is to move the logic rather
 * than to extend the double. M1_PLAN.md W7 task 7.3 says so explicitly.
 *
 * It covers the *permanent* surface only. The Session A spike harness touches far
 * more of the API — variables, node creation, plugin data, undo — and is
 * deliberately excluded: those questions were answered by running in Figma, which
 * a double cannot do, and the harness is deleted at W4 close.
 */
export interface FigmaDoubleOptions {
  readonly editorType?: 'figma' | 'figjam' | 'dev' | 'slides' | 'buzz';
  /** Seeds `clientStorage`, as a returning user's machine would have it. */
  readonly storage?: Readonly<Record<string, unknown>>;
}
export interface FigmaDouble {
  /** The object to pass where the plugin expects `figma`. */
  readonly figma: FigmaLike;
  /** Everything posted to the UI, in order. */
  readonly posted: unknown[];
  /** Every `figma.ui.resize` call, in order. */
  readonly resizes: {
    width: number;
    height: number;
  }[];
  /** Every `figma.notify` message, in order. */
  readonly notifications: string[];
  readonly storage: Map<string, unknown>;
  /** The HTML handed to `showUI`, or `null` if it was never called. */
  shownHtml(): string | null;
  shownOptions(): Record<string, unknown> | null;
  /** Delivers a message as the iframe would. Throws if no handler is registered. */
  send(message: unknown): void;
  /** Whether the plugin registered `figma.ui.onmessage`. */
  hasHandler(): boolean;
}
/**
 * The shape `main/` actually uses. Structural rather than the real `PluginAPI`:
 * implementing that interface would mean stubbing hundreds of members to test
 * four, and the compiler would then be checking the double rather than the code.
 */
export interface FigmaLike {
  editorType: string;
  showUI(html: string, options?: Record<string, unknown>): void;
  ui: {
    postMessage(message: unknown): void;
    resize(width: number, height: number): void;
    onmessage: ((message: unknown) => void) | undefined;
  };
  clientStorage: {
    getAsync(key: string): Promise<unknown>;
    setAsync(key: string, value: unknown): Promise<void>;
  };
  notify(message: string): void;
}
export declare function createFigmaDouble(options?: FigmaDoubleOptions): FigmaDouble;
//# sourceMappingURL=figma-double.d.ts.map
