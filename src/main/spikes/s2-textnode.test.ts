import { describe, expect, it } from 'vitest';
import { runS2TextNode } from './s2-textnode';

/**
 * **What this establishes, and what it cannot.**
 *
 * It cannot answer S2's fallback question — whether an 8,000-row CSV survives in
 * a real Figma text node. Only Figma can answer that, and a stub asserting it
 * would only be re-asserting the stub. That mistake was made earlier in this
 * project and is not worth repeating.
 *
 * What it does guard is the branch logic that *interprets* the answer, which is
 * ours: truncation must be detected and reported as a failure, an exact
 * round-trip as a pass, a font failure must short-circuit rather than produce
 * confusing per-size errors, and the fixture must be swept even when a write
 * throws. A wrong comparison here would report a pass on a truncated write —
 * leaving a user believing they had their data, which is worse than no fallback.
 *
 * The stub is local rather than an extension of `src/main/figma-double.ts`. That
 * double covers the permanent surface on purpose; growing it for temporary spike
 * code is the architectural smell M1_PLAN.md §W7 warns about.
 */

interface StubOptions {
  /** Characters written are truncated to this length, as a real ceiling would. */
  readonly maxChars?: number;
  readonly fontFails?: boolean;
  readonly throwOnWrite?: boolean;
}

interface Stub {
  readonly removed: string[];
  install(): void;
}

function stubFigma(options: StubOptions = {}): Stub {
  const removed: string[] = [];

  interface TextStub {
    name: string;
    gone: boolean;
    characters: string;
    remove(): void;
  }

  // Live references, not copies of `name`. `tag()` renames the node *after*
  // `createText()` returns, so a name snapshotted at creation is always the empty
  // string — and the sweep, which matches on the name prefix, would find nothing
  // and the test would pass for the wrong reason.
  const live: TextStub[] = [];

  return {
    removed,
    install() {
      (globalThis as unknown as Record<string, unknown>).figma = {
        loadFontAsync: () =>
          options.fontFails === true
            ? Promise.reject(new Error('Inter is unavailable'))
            : Promise.resolve(),

        createText: (): TextStub => {
          let chars = '';
          const node: TextStub = {
            name: '',
            gone: false,
            get characters() {
              return chars;
            },
            set characters(value: string) {
              if (options.throwOnWrite === true) throw new Error('write refused');
              chars = options.maxChars === undefined ? value : value.slice(0, options.maxChars);
            },
            remove() {
              this.gone = true;
              removed.push(this.name);
            },
          };
          live.push(node);
          return node;
        },

        currentPage: {
          findAll: (predicate: (n: TextStub) => boolean) =>
            live.filter((n) => !n.gone).filter(predicate),
        },
      };
    },
  };
}

describe('S2 · text-node fallback', () => {
  it('reports an exact round-trip as a pass, at every size', async () => {
    stubFigma().install();
    const section = await runS2TextNode();

    expect(section.id).toBe('S2:textnode');
    const sizes = section.results.filter((r) => r.label.endsWith('rows'));
    expect(sizes).toHaveLength(3);
    expect(sizes.every((r) => r.ok)).toBe(true);
    expect(sizes[0]?.detail).toMatch(/read back exactly/);
  });

  /**
   * The failure that would matter. A silent truncation reported as a pass is the
   * worst outcome available here.
   */
  it('detects truncation and reports it as a failure', async () => {
    stubFigma({ maxChars: 500 }).install();
    const section = await runS2TextNode();

    const sizes = section.results.filter((r) => r.label.endsWith('rows'));
    expect(sizes.every((r) => !r.ok)).toBe(true);
    expect(sizes[0]?.detail).toMatch(/TRUNCATED/);
    expect(sizes[0]?.detail).toMatch(/read back 500/);
  });

  it('short-circuits when the font cannot be loaded', async () => {
    stubFigma({ fontFails: true }).install();
    const section = await runS2TextNode();

    const font = section.results.find((r) => r.label === 'loadFontAsync');
    expect(font?.ok).toBe(false);
    expect(font?.detail).toMatch(/cannot write text/);
    // No per-size rows: a node cannot take characters without a font, so running
    // the sizes anyway would produce three identical confusing errors.
    expect(section.results.filter((r) => r.label.endsWith('rows'))).toHaveLength(0);
  });

  it('reports a refused write per size rather than aborting the probe', async () => {
    stubFigma({ throwOnWrite: true }).install();
    const section = await runS2TextNode();

    const sizes = section.results.filter((r) => r.label.endsWith('rows'));
    expect(sizes).toHaveLength(3);
    expect(sizes.every((r) => !r.ok && r.detail === 'write refused')).toBe(true);
  });

  it('always states what would make the fallback viable', async () => {
    stubFigma().install();
    const section = await runS2TextNode();
    const verdict = section.results.find((r) => r.label === 'verdict');
    expect(verdict?.detail).toMatch(/only if every size above round-trips exactly/);
  });

  it('sweeps the fixture even when writes throw', async () => {
    const stub = stubFigma({ throwOnWrite: true });
    stub.install();
    await runS2TextNode();
    // Teardown lives in `finally`: an 8,000-row text node left on the canvas is a
    // significant object, and it has no reason to outlive the probe.
    expect(stub.removed.length).toBeGreaterThan(0);
  });
});
