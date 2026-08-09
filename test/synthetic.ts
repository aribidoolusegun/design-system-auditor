/**
 * A synthetic Figma tree of arbitrary size — M2.4.
 *
 * `TODO.md` §M2 requires a 50,000-node measurement, and the snapshot recorder is the
 * wrong tool for it: the recorder crosses `postMessage`, and `DATA_MODEL.md` §8 is
 * explicit that cloning a payload that size blocks both processes. So the benchmark
 * builds its own tree in-process and never goes near the bridge.
 *
 * **Deterministic, via a seeded PRNG.** `Math.random` would make every run measure a
 * slightly different file, and the whole purpose is comparing one run against
 * another. Same seed, same tree, byte for byte.
 *
 * **Shaped like real work, not like a benchmark.** A flat list of 50,000 empty
 * rectangles would measure almost nothing this plugin does: no deep nesting to
 * stress the explicit stack, no vector groups for the classifier, no fills for the
 * colour index, no variables to read. The mix below is a rough sketch of a
 * production design file — mostly Auto Layout frames and text, a long tail of icons,
 * a scattering of instances — because the numbers only transfer if the shape does.
 */

import type { CollectableNode, WalkablePage } from '../src/main/engine/index';

/**
 * Mulberry32. Thirty-two bits of state, no dependency, and adequate for choosing
 * between four node types — this seeds a fixture, not a cryptosystem.
 */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Figma-shaped node IDs.
 *
 * Real IDs look like `123:456` — a short session number and a local counter. An
 * earlier version of this generator used descriptive paths (`p0:s3:c7:r11:i:p2`),
 * which read beautifully in a debugger and inflated the serialised bytes-per-node by
 * roughly a fifth. That figure is the one `ARCHITECTURE.md` §6.4 gates the milestone
 * on, so the generator now pays the readability cost to keep the measurement honest.
 */
function ids(): () => string {
  let counter = 0;
  return () => {
    counter += 1;
    return `${String(1 + Math.floor(counter / 1000))}:${String(counter % 1000)}`;
  };
}

export interface SyntheticOptions {
  /** Total nodes across all pages. Approximate — subtrees are built whole. */
  readonly nodes: number;
  readonly pages?: number;
  readonly seed?: number;
  /** Distinct solid fill colours in circulation. */
  readonly palette?: number;
  /**
   * Make every Nth row hidden. `0` — the default — makes none.
   *
   * **Off by default on purpose.** The benchmark's recorded numbers are for a tree with
   * no hidden nodes, and quietly changing the shape would invalidate `BENCHMARK.md`
   * without changing a line of it. Tests that need genuinely excluded nodes opt in.
   */
  readonly hiddenEvery?: number;
}

const PALETTE_DEFAULT = 40;

function solid(index: number, palette: number): unknown {
  const step = (index % palette) / palette;
  return [
    {
      type: 'SOLID',
      visible: true,
      opacity: 1,
      color: { r: step, g: 1 - step, b: (step * 2) % 1 },
    },
  ];
}

/**
 * An icon: a small group of vector paths.
 *
 * Built to pass `IGNORE_HEURISTICS.md` §4's gate and score at or above the icon
 * threshold, so the benchmark exercises the classifier's *positive* path. A tree
 * where nothing classifies would measure the gate and nothing beyond it.
 */
function icon(nextId: () => string, rand: () => number, palette: number): CollectableNode {
  const id = nextId();
  const paths = 3 + Math.floor(rand() * 5);
  const children: CollectableNode[] = [];

  for (let i = 0; i < paths; i += 1) {
    children.push({
      id: nextId(),
      name: 'Vector',
      type: 'VECTOR',
      visible: true,
      width: 12,
      height: 12,
      fills: solid(i, palette),
    });
  }

  return {
    id,
    name: 'icon/chevron-right',
    type: 'GROUP',
    visible: true,
    width: 24,
    height: 24,
    children,
  };
}

function text(nextId: () => string, index: number, palette: number): CollectableNode {
  return {
    id: nextId(),
    name: 'Label',
    type: 'TEXT',
    visible: true,
    width: 120,
    height: 20,
    fills: solid(index, palette),
    fontSize: 14,
    fontName: { family: 'Inter', style: index % 3 === 0 ? 'Semi Bold' : 'Regular' },
    characters: 'Lorem ipsum dolor',
    textAlignHorizontal: 'LEFT',
    lineHeight: { unit: 'PERCENT', value: 140 },
    letterSpacing: { unit: 'PERCENT', value: 0 },
  };
}

/**
 * A row: an Auto Layout frame holding an icon and some text.
 *
 * This is the unit the tree is built from, because it is the unit real files are
 * built from — a list item, a table row, a menu entry.
 */
function row(
  nextId: () => string,
  index: number,
  rand: () => number,
  palette: number,
  hidden = false,
): CollectableNode {
  const id = nextId();
  const children: CollectableNode[] = [icon(nextId, rand, palette), text(nextId, index, palette)];

  if (index % 5 === 0) {
    children.push({
      id: nextId(),
      name: 'Button',
      type: 'INSTANCE',
      visible: true,
      width: 64,
      height: 32,
      fills: solid(index + 1, palette),
      cornerRadius: 6,
      children: [text(nextId, index, palette)],
    });
  }

  return {
    id,
    name: 'Row',
    type: 'FRAME',
    visible: !hidden,
    width: 320,
    height: 48,
    layoutMode: 'HORIZONTAL',
    itemSpacing: index % 7 === 0 ? 9 : 8, // a few off-grid, so DSA-SPC has something to find
    paddingTop: 8,
    paddingRight: 12,
    paddingBottom: 8,
    paddingLeft: 12,
    primaryAxisSizingMode: 'AUTO',
    counterAxisSizingMode: 'FIXED',
    fills: index % 3 === 0 ? solid(index, palette) : [],
    // Every fourth row binds its radius, so the collector's bound-variable path and
    // DATA_MODEL.md §9.1's decomposed corner keys are both exercised.
    ...(index % 4 === 0
      ? {
          boundVariables: {
            topLeftRadius: { type: 'VARIABLE_ALIAS', id: 'VariableID:1:1' },
            topRightRadius: { type: 'VARIABLE_ALIAS', id: 'VariableID:1:1' },
            bottomLeftRadius: { type: 'VARIABLE_ALIAS', id: 'VariableID:1:1' },
            bottomRightRadius: { type: 'VARIABLE_ALIAS', id: 'VariableID:1:1' },
          },
        }
      : {}),
    children,
  };
}

/** Nodes produced by one `row`, counted rather than measured. Keeps sizing honest. */
function rowSize(index: number, paths: number): number {
  //  frame + icon group + paths + text  (+ instance + its text)
  return 1 + 1 + paths + 1 + (index % 5 === 0 ? 2 : 0);
}

/**
 * Builds pages totalling roughly `nodes` nodes.
 *
 * Nesting is deliberate and non-uniform: sections wrap cards wrap rows, to a depth
 * of five or six. `walk` uses an explicit stack specifically because deep nesting is
 * common in real files, and a flat tree would never test it.
 */
export function syntheticPages(options: SyntheticOptions): readonly WalkablePage[] {
  const target = options.nodes;
  const pageCount = Math.max(1, options.pages ?? 3);
  const palette = options.palette ?? PALETTE_DEFAULT;
  const rand = mulberry32(options.seed ?? 0x5eed);
  const nextId = ids();
  const hiddenEvery = options.hiddenEvery ?? 0;

  const perPage = Math.ceil(target / pageCount);
  const pages: WalkablePage[] = [];
  let produced = 0;

  for (let p = 0; p < pageCount; p += 1) {
    const sections: CollectableNode[] = [];
    let onPage = 0;

    while (onPage < perPage && produced < target) {
      const cards: CollectableNode[] = [];
      let inSection = 1;

      // Eight cards per section, twelve rows per card. Arbitrary, but fixed — the
      // point is a stable shape, not a realistic information architecture.
      for (
        let c = 0;
        c < 8 && onPage + inSection < perPage && produced + inSection < target;
        c += 1
      ) {
        const rows: CollectableNode[] = [];
        let inCard = 1;

        for (let r = 0; r < 12; r += 1) {
          const index = produced + inSection + inCard;
          const built = row(nextId, index, rand, palette, hiddenEvery > 0 && r % hiddenEvery === 0);
          const size = rowSize(index, built.children?.[0]?.children?.length ?? 0);
          if (produced + inSection + inCard + size > target) break;
          rows.push(built);
          inCard += size;
        }

        if (rows.length === 0) break;

        cards.push({
          id: nextId(),
          name: 'Card',
          type: 'FRAME',
          visible: true,
          width: 360,
          height: 600,
          layoutMode: 'VERTICAL',
          itemSpacing: 12,
          paddingTop: 16,
          paddingRight: 16,
          paddingBottom: 16,
          paddingLeft: 16,
          primaryAxisSizingMode: 'AUTO',
          counterAxisSizingMode: 'FIXED',
          cornerRadius: 12,
          clipsContent: true,
          fills: solid(c, palette),
          children: rows,
        });
        inSection += inCard;
      }

      if (cards.length === 0) break;

      sections.push({
        id: nextId(),
        name: 'Section',
        type: 'FRAME',
        visible: true,
        width: 1440,
        height: 900,
        clipsContent: true,
        fills: [],
        children: cards,
      });

      onPage += inSection;
      produced += inSection;
    }

    pages.push({
      id: `page-${String(p)}`,
      name: `Page ${String(p + 1)}`,
      children: sections,
    });
  }

  return pages;
}

/** Total nodes in a tree. Used to report what was actually built, not what was asked for. */
export function countNodes(pages: readonly WalkablePage[]): number {
  let total = 0;
  const stack: CollectableNode[] = pages.flatMap((page) => [...page.children]);

  while (stack.length > 0) {
    const node = stack.pop();
    if (node === undefined) continue;
    total += 1;
    if (node.children !== undefined) stack.push(...node.children);
  }

  return total;
}
