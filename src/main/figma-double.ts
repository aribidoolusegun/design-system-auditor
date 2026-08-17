/**
 * A minimal `figma` global for testing `main/`.
 *
 * **Deliberately minimal, and its size is a signal.** `main/` is thin by design —
 * it creates the UI, persists its size, and hands requests to handlers.
 * ARCHITECTURE.md §1.1. If this file grows large, logic has leaked out of
 * `analysis/` and into the impure layer, and the fix is to move the logic rather
 * than to extend the double. M1_PLAN.md W7 task 7.3 says so explicitly.
 *
 * It lives beside `main/` rather than in `test/` because the compiler projects
 * are the architectural boundary: `main/` has `rootDir: ./src`, so a helper
 * outside it is not importable without weakening that. A double for a layer
 * belongs with the layer.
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
  /**
   * The document, for tests that run a real traversal.
   *
   * Added at M2 close: `main/` gained a scan, so pages are part of the surface it
   * actually uses. The double's size is a signal about how thin `main/` is, and this
   * is the honest amount by which that grew — not a licence to stub the API.
   */
  readonly pages?: readonly DoublePage[];
  /** What `figma.currentPage.selection` returns. Defaults to the first page's children. */
  readonly selection?: readonly unknown[];
  readonly fileName?: string;
  readonly thumbnailNodeId?: string | null;
}

export interface DoublePage {
  readonly id: string;
  readonly name: string;
  readonly children: readonly unknown[];
}

export interface FigmaDouble {
  /** The object to pass where the plugin expects `figma`. */
  readonly figma: FigmaLike;
  /** Everything posted to the UI, in order. */
  readonly posted: unknown[];
  /** Every `figma.ui.resize` call, in order. */
  readonly resizes: { width: number; height: number }[];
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
  /**
   * How many times `loadAllPagesAsync` ran.
   *
   * Asserted rather than assumed: under `documentAccess: "dynamic-page"` a file scope
   * that skips it does not fail loudly — every page reports no children, which reads
   * as a clean file. That is the one silent failure this whole layer is built to
   * avoid, so it is worth being able to check.
   */
  loadAllPagesCalls(): number;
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

  // ── The traversal surface, used by engine/scope.ts and collectors/document.ts ──
  root: { name: string; children: readonly DoublePage[] };
  currentPage: { id: string; name: string; selection: readonly unknown[] };
  loadAllPagesAsync(): Promise<void>;
  getNodeByIdAsync(id: string): Promise<unknown>;
  getFileThumbnailNodeAsync(): Promise<{ readonly id?: unknown } | null>;
  getLocalPaintStylesAsync(): Promise<readonly unknown[]>;
  getLocalTextStylesAsync(): Promise<readonly unknown[]>;
  getLocalEffectStylesAsync(): Promise<readonly unknown[]>;
  getLocalGridStylesAsync(): Promise<readonly unknown[]>;
  variables: {
    getLocalVariablesAsync(): Promise<readonly unknown[]>;
    getLocalVariableCollectionsAsync(): Promise<readonly unknown[]>;
    /** M9 — the remote-variable pass resolves referenced IDs through these. */
    getVariableByIdAsync(id: string): Promise<unknown>;
    getVariableCollectionByIdAsync(id: string): Promise<unknown>;
  };
}

export function createFigmaDouble(options: FigmaDoubleOptions = {}): FigmaDouble {
  const pages: readonly DoublePage[] = options.pages ?? [];
  const firstPage: DoublePage = pages[0] ?? { id: '0:1', name: 'Page 1', children: [] };
  /** Counts `loadAllPagesAsync` calls — file scope is invalid without it. */
  let loadAllCalls = 0;

  const posted: unknown[] = [];
  const resizes: { width: number; height: number }[] = [];
  const notifications: string[] = [];
  const storage = new Map<string, unknown>(Object.entries(options.storage ?? {}));

  let html: string | null = null;
  let shown: Record<string, unknown> | null = null;
  let handler: ((message: unknown) => void) | undefined;

  const figma: FigmaLike = {
    editorType: options.editorType ?? 'figma',

    showUI(sourceHtml, showOptions) {
      html = sourceHtml;
      shown = showOptions ?? {};
    },

    ui: {
      postMessage(message) {
        posted.push(message);
      },
      resize(width, height) {
        resizes.push({ width, height });
      },
      get onmessage() {
        return handler;
      },
      set onmessage(fn) {
        handler = fn;
      },
    },

    clientStorage: {
      getAsync: (key) => Promise.resolve(storage.get(key)),
      setAsync: (key, value) => {
        storage.set(key, value);
        return Promise.resolve();
      },
    },

    notify(message) {
      notifications.push(message);
    },

    root: { name: options.fileName ?? 'Double', children: pages },

    currentPage: {
      id: firstPage.id,
      name: firstPage.name,
      selection: options.selection ?? firstPage.children,
    },

    loadAllPagesAsync: () => {
      loadAllCalls += 1;
      return Promise.resolve();
    },

    getNodeByIdAsync: (id) => Promise.resolve(pages.find((page) => page.id === id) ?? null),

    getFileThumbnailNodeAsync: () =>
      Promise.resolve(
        options.thumbnailNodeId === undefined || options.thumbnailNodeId === null
          ? null
          : { id: options.thumbnailNodeId },
      ),

    // Empty catalogues by default. A test that needs styles or variables supplies a
    // snapshot directly rather than going through here — the collector already has
    // its own suite, and duplicating it in the double would test the double.
    getLocalPaintStylesAsync: () => Promise.resolve([]),
    getLocalTextStylesAsync: () => Promise.resolve([]),
    getLocalEffectStylesAsync: () => Promise.resolve([]),
    getLocalGridStylesAsync: () => Promise.resolve([]),
    variables: {
      getLocalVariablesAsync: () => Promise.resolve([]),
      getLocalVariableCollectionsAsync: () => Promise.resolve([]),
      // `null`, not a fabricated variable. An ID that resolves to nothing is exactly
      // the unresolved-remote case `VariableCoverageSnapshot` records, and inventing
      // one here would make the double disagree with every real file.
      getVariableByIdAsync: () => Promise.resolve(null),
      getVariableCollectionByIdAsync: () => Promise.resolve(null),
    },
  };

  return {
    figma,
    posted,
    resizes,
    notifications,
    storage,
    shownHtml: () => html,
    shownOptions: () => shown,
    hasHandler: () => typeof handler === 'function',
    loadAllPagesCalls: () => loadAllCalls,
    send(message) {
      if (handler === undefined) {
        // Silence here would look like a dropped message and send the reader
        // hunting through the protocol instead of the test setup.
        throw new Error('No figma.ui.onmessage handler is registered.');
      }
      handler(message);
    },
  };
}
