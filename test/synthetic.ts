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
    // **A radius that exists** — corrected at M9. Every fourth row bound the four
    // corner keys while having no `cornerRadius` at all, so `collectCorners` returned
    // `null` and `cornerRadiusFullyBound` was true on 1,184 nodes where it meant
    // nothing. Not one node in the fixture had a real radius that was bound, which
    // left `DSA-VAR-004`'s most important path — *already bound, say nothing* —
    // untestable at scale. Found by the M9 slot census, not by review.
    //
    // 8 rather than 6: on the configured radius scale, so `DSA-SPC-003` stays silent
    // and Spacing's frozen counts are unaffected.
    ...(index % 4 === 0
      ? {
          cornerRadius: 8,
          topLeftRadius: 8,
          topRightRadius: 8,
          bottomRightRadius: 8,
          bottomLeftRadius: 8,
          boundVariables: {
            topLeftRadius: { type: 'VARIABLE_ALIAS', id: 'V:radius-sm' },
            topRightRadius: { type: 'VARIABLE_ALIAS', id: 'V:radius-sm' },
            bottomLeftRadius: { type: 'VARIABLE_ALIAS', id: 'V:radius-sm' },
            bottomRightRadius: { type: 'VARIABLE_ALIAS', id: 'V:radius-sm' },
          },
        }
      : // Every sixth row leaves one corner unbound: the partial-binding state
        // `RULES.md` calls "precisely the half-migrated state worth reporting".
        index % 6 === 0
        ? {
            cornerRadius: 8,
            topLeftRadius: 8,
            topRightRadius: 8,
            bottomRightRadius: 8,
            bottomLeftRadius: 8,
            boundVariables: {
              topLeftRadius: { type: 'VARIABLE_ALIAS', id: 'V:radius-sm' },
              topRightRadius: { type: 'VARIABLE_ALIAS', id: 'V:radius-sm' },
              bottomLeftRadius: { type: 'VARIABLE_ALIAS', id: 'V:radius-sm' },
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

  // Built once, up front, and **counted against the target** — the generator promises
  // never to exceed the node budget, and a library bolted on afterwards would quietly
  // break that on every benchmark run.
  const library = componentLibrary(nextId, palette);
  // Reserved from the budget rather than added to `produced`: `perPage` divides the
  // budget too, so seeding the counter alone let page one refill the space the library
  // had taken and overshoot by exactly the amount reserved.
  const budget = Math.max(0, target - countSubtree(library));

  const perPage = Math.ceil(budget / pageCount);
  const pages: WalkablePage[] = [];
  let produced = 0;

  for (let p = 0; p < pageCount; p += 1) {
    const sections: CollectableNode[] = [];
    let onPage = 0;

    while (onPage < perPage && produced < budget) {
      const cards: CollectableNode[] = [];
      let inSection = 1;

      // Eight cards per section, twelve rows per card. Arbitrary, but fixed — the
      // point is a stable shape, not a realistic information architecture.
      for (
        let c = 0;
        c < 8 && onPage + inSection < perPage && produced + inSection < budget;
        c += 1
      ) {
        const rows: CollectableNode[] = [];
        let inCard = 1;

        for (let r = 0; r < 12; r += 1) {
          const index = produced + inSection + inCard;
          const built = row(nextId, index, rand, palette, hiddenEvery > 0 && r % hiddenEvery === 0);
          const size = rowSize(index, built.children?.[0]?.children?.length ?? 0);
          if (produced + inSection + inCard + size > budget) break;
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

        // **Wrapper frames — M7.** Real files accumulate these from copy-paste, and
        // `DSA-LAY-004` exists for them. Every sixth card gets a redundant wrapper:
        // one child, no fill, no stroke, no padding, matching dimensions.
        //
        // Every twelfth carries a visible drop shadow instead, which is the negative
        // control the rule must respect — that wrapper is the only thing rendering the
        // shadow, so it is load-bearing rather than redundant.
        // Cards run 0..7 within a section, so both branches are reachable: one plain
        // wrapper and one shadowed wrapper per full section.
        // Budget-checked, because this runs *after* the card loop's own guard and so
        // could otherwise push the tree one node past the target — which it did, by
        // exactly one, from M7 until the component library made it visible.
        if (c % 4 === 3 && produced + inSection + 1 <= budget) {
          const shadowed = c === 7;
          const card = cards.pop();
          if (card !== undefined) {
            cards.push({
              id: nextId(),
              name: shadowed ? 'Shadow wrapper' : 'Wrapper',
              type: 'FRAME',
              visible: true,
              width: 360,
              height: 600,
              fills: [],
              strokes: [],
              effects: shadowed
                ? [
                    {
                      type: 'DROP_SHADOW',
                      visible: true,
                      radius: 8,
                      spread: 0,
                      offset: { x: 0, y: 2 },
                      color: { r: 0, g: 0, b: 0, a: 0.12 },
                    },
                  ]
                : [],
              children: [card],
            });
            inSection += 1;
          }
        }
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

    // One component library on the first page — a real file has one, not one per page.
    if (p === 0) sections.unshift(library);

    pages.push({
      id: `page-${String(p)}`,
      name: `Page ${String(p + 1)}`,
      // Sections stacked down the page, so their own geometry is coherent too.
      children: sections.map((section, i) => positioned(section, 0, i * 1_000)),
    });
  }

  return pages;
}

/**
 * A small component library, so the Component rules have something real to read — M8.
 *
 * Built to exercise each rule deliberately rather than by accident:
 *
 * - `Badge` and `Badge 2` — a copy-suffixed fork for `DSA-CMP-002`
 * - `Chip/Small` and `Chip/Large` — a slash family that never became a set, `-004`
 * - `Tag` — described and parameterised, so it is the negative control for `-005`/`-006`
 * - `Note` — no description, no exposed properties, editable content: `-005` and `-006`
 * - `Badge (detached)` — a plain frame built exactly like `Badge`, for `-001`
 *
 * The detached-looking frame is the one that matters. `DSA-CMP-001` is the registry's
 * highest-weighted rule and works purely by inference, so a fixture that never
 * exercises it would leave it in exactly the position `DSA-LAY-003` was in before the
 * real-Figma pass caught its systemic false positive.
 */
function componentLibrary(nextId: () => string, palette: number): CollectableNode {
  const label = (name: string): CollectableNode => ({
    id: nextId(),
    name,
    type: 'TEXT',
    visible: true,
    width: 48,
    height: 16,
    fills: solid(1, palette),
    fontSize: 12,
    fontName: { family: 'Inter', style: 'Regular' },
    characters: name,
    textAlignHorizontal: 'LEFT',
    lineHeight: { unit: 'PERCENT', value: 140 },
    letterSpacing: { unit: 'PERCENT', value: 0 },
  });

  /**
   * Each component gets its own tint and size, because real ones do.
   *
   * The first version of this fixture gave every component the same skeleton, fill and
   * dimensions, and `DSA-CMP-002` duly reported all fifteen pairs. A fixture artefact —
   * but it exposed a real omission in the signature, which was missing the "resolved
   * styles" element `RULES.md` names. Components that differ is the realistic case; the
   * one deliberate fork below is the finding.
   */
  const body = (tint: number): CollectableNode[] => [
    label('Label'),
    {
      id: nextId(),
      name: 'Dot',
      type: 'ELLIPSE',
      visible: true,
      width: 8,
      height: 8,
      fills: solid(tint, palette),
    },
  ];

  const shell = (
    name: string,
    type: string,
    tint: number,
    width: number,
    extra: Record<string, unknown> = {},
  ): CollectableNode => ({
    id: nextId(),
    name,
    type,
    visible: true,
    width,
    height: 24,
    fills: solid(tint, palette),
    cornerRadius: 12,
    children: body(tint),
    ...extra,
  });

  return {
    id: nextId(),
    name: 'Library',
    type: 'FRAME',
    visible: true,
    width: 1440,
    height: 200,
    fills: [],
    children: [
      // `-002`: a copy-suffixed fork of an otherwise identical component.
      shell('Badge', 'COMPONENT', 3, 96, {
        description: 'A status badge.',
        componentPropertyDefinitions: { Label: {} },
      }),
      shell('Badge 2', 'COMPONENT', 3, 96, {
        description: 'A status badge.',
        componentPropertyDefinitions: { Label: {} },
      }),
      // `-004`: a slash family of comparable standalone components.
      shell('Chip/Small', 'COMPONENT', 5, 64, {
        description: 'A chip.',
        componentPropertyDefinitions: { Label: {} },
      }),
      shell('Chip/Large', 'COMPONENT', 5, 88, {
        description: 'A chip.',
        componentPropertyDefinitions: { Label: {} },
      }),
      // The negative control: documented and parameterised, so neither -005 nor -006.
      shell('Tag', 'COMPONENT', 7, 128, {
        description: 'A tag.',
        componentPropertyDefinitions: { Label: {} },
      }),
      // `-005` and `-006`: undocumented, unparameterised, editable content inside.
      shell('Note', 'COMPONENT', 9, 160, { description: '  ', componentPropertyDefinitions: {} }),
      // `-001`: a plain frame built exactly like `Badge`.
      shell('Badge (detached)', 'FRAME', 3, 96),
      // Six icon components — the real-Figma blocker, in the benchmark.
      //
      // Identical wrappers differing only in path data. Before the geometry hash they
      // matched each other at 100% and produced all fifteen pairs; the last two share
      // artwork deliberately, so genuine duplicate detection stays exercised too.
      ...['Search', 'Email', 'Success', 'Error', 'Close'].map((name, i) =>
        iconComponent(nextId, palette, `Icons/${name}`, `M${String(i)} 0 L${String(i + 8)} 12 Z`),
      ),
      iconComponent(nextId, palette, 'Icons/Magnify', 'M0 0 L8 12 Z'),
    ],
  };
}

/**
 * An icon component: one vector child, nothing else — M8 hardening.
 *
 * The shape that broke `DSA-CMP-002` on a real file. Every icon in a set is the same
 * wrapper at the same size with the same fill, and only the path data differs, so a
 * matcher that cannot read geometry sees a library of identical components.
 */
function iconComponent(
  nextId: () => string,
  palette: number,
  name: string,
  path: string,
): CollectableNode {
  return {
    id: nextId(),
    name,
    type: 'COMPONENT',
    visible: true,
    width: 24,
    height: 24,
    fills: [],
    description: 'An icon.',
    componentPropertyDefinitions: {},
    children: [
      {
        id: nextId(),
        name: 'Vector',
        type: 'VECTOR',
        visible: true,
        width: 20,
        height: 20,
        fills: solid(1, palette),
        vectorPaths: [{ windingRule: 'NONZERO', data: path }],
      },
    ],
  };
}

/**
 * Gap between siblings in a frame that has no Auto Layout.
 *
 * Deliberately uniform: a `Section` holding evenly spaced, top-aligned cards is
 * exactly the composition `DSA-LAY-001` exists to recognise, and it is what real files
 * look like before someone applies Auto Layout.
 */
const LOOSE_GAP = 24;

/**
 * Assigns every node an `absoluteBoundingBox` — M7.
 *
 * **The fixture had none before this**, and the collector only emits the field when the
 * source node carries it. Every geometry-dependent Layout rule was therefore silent on
 * the 50k benchmark: the run looked fast and clean because nothing could be computed.
 * That is the same trap as the M5.1 fixture having no text styles, and it is why this
 * exists before the rules do.
 *
 * Positions follow each node's own layout semantics rather than being sprinkled at
 * random, so the geometry the rules read is the geometry the fixture claims to have:
 *
 * - Auto Layout lays children out along its axis, offset by padding, spaced by `itemSpacing`
 * - a `GROUP` stacks children at one origin, which is what an icon's vector paths do
 * - any other frame lays children out in an aligned row with a uniform gap
 *
 * Pure and O(n): it rebuilds rather than mutates, so the builders above stay readable
 * and nothing depends on evaluation order.
 */
function positioned(node: CollectableNode, x: number, y: number): CollectableNode {
  const width = node.width ?? 0;
  const height = node.height ?? 0;
  const box = { x, y, width, height };

  const kids = node.children;
  if (kids === undefined || kids.length === 0) {
    return { ...node, absoluteBoundingBox: box };
  }

  const placed: CollectableNode[] = [];

  if (node.layoutMode === 'HORIZONTAL' || node.layoutMode === 'VERTICAL') {
    const gap = typeof node.itemSpacing === 'number' ? node.itemSpacing : 0;
    const left = x + (typeof node.paddingLeft === 'number' ? node.paddingLeft : 0);
    const top = y + (typeof node.paddingTop === 'number' ? node.paddingTop : 0);
    let cursor = node.layoutMode === 'HORIZONTAL' ? left : top;

    for (const kid of kids) {
      placed.push(
        node.layoutMode === 'HORIZONTAL'
          ? positioned(kid, cursor, top)
          : positioned(kid, left, cursor),
      );
      cursor += (node.layoutMode === 'HORIZONTAL' ? (kid.width ?? 0) : (kid.height ?? 0)) + gap;
    }
  } else if (node.type === 'GROUP') {
    // An icon's paths overlap at one origin. No consistent gaps, so `DSA-LAY-002`
    // correctly finds nothing here — a group of vector paths is not a mis-built stack.
    for (const kid of kids) placed.push(positioned(kid, x, y));
  } else {
    let cursor = x;
    for (const kid of kids) {
      placed.push(positioned(kid, cursor, y));
      cursor += (kid.width ?? 0) + LOOSE_GAP;
    }
  }

  return { ...node, absoluteBoundingBox: box, children: placed };
}

/** Nodes in one subtree, including the root. */
function countSubtree(node: CollectableNode): number {
  let total = 1;
  for (const child of node.children ?? []) total += countSubtree(child);
  return total;
}

/**
 * A token library for the benchmark — M9.
 *
 * **Why this exists.** Before M9 the benchmark ran with an empty variable catalogue,
 * so `DSA-VAR-001/003/004/005` reported zero and `DSA-VAR-002` fired on all 33,000
 * paints, and both results would have looked like a passing run. That is the same
 * defect M7 found in the missing geometry, and it is caught here before it can certify
 * anything.
 *
 * Deliberately shaped to exercise every branch the analyser has:
 *
 * - **two modes**, so effective-mode matching is not vacuously the default (D4)
 * - **scopes on most tokens and absent on one**, so the disqualification path runs (D3)
 * - **a semantic alias** over a primitive, so ranking rule 2 is reachable
 * - **a two-variable cycle**, which must terminate as unknown rather than hang
 * - **a dangling alias** to a variable outside the catalogue — the remote-token case
 * - **two tokens holding the same value**, so the deterministic tie-break is exercised
 *   rather than assumed
 * - **values matching real fixture geometry** — gap 8, padding 8 and 12, radius 8 —
 *   so matches are genuine rather than arranged
 */
export function syntheticVariables(): {
  readonly variables: readonly unknown[];
  readonly collections: readonly unknown[];
} {
  const core = 'VariableCollectionId:core';
  const alias = (id: string) => ({ type: 'VARIABLE_ALIAS', id });

  return {
    collections: [
      {
        id: core,
        name: 'Core',
        defaultModeId: 'light',
        modes: [
          { modeId: 'light', name: 'Light' },
          { modeId: 'dark', name: 'Dark' },
        ],
      },
    ],
    variables: [
      // Spacing and radius, matched to the values `row()` actually writes.
      float('space/sm', 'V:space-sm', core, { light: 8, dark: 8 }, ['GAP']),
      float('space/md', 'V:space-md', core, { light: 12, dark: 12 }, ['GAP']),
      float('radius/sm', 'V:radius-sm', core, { light: 8, dark: 8 }, ['CORNER_RADIUS']),
      // Same number as `space/sm`, different purpose. A rule matching on equality
      // alone would offer this for a gap; scopes are what stop it.
      float('size/icon', 'V:size-icon', core, { light: 8, dark: 8 }, ['WIDTH_HEIGHT']),
      // A second gap token holding the same value — the ambiguity D1 says we must
      // resolve rather than refuse. Ranking decides; both travel in the evidence.
      float('space/gutter', 'V:space-gutter', core, { light: 8, dark: 8 }, ['GAP']),
      // Type. `fontSize` on the fixture's rows is 14.
      float('type/body', 'V:type-body', core, { light: 14, dark: 14 }, ['FONT_SIZE']),
      // Scopes deliberately absent: this token must never be recommended, and the
      // slot it would have matched is counted as unknown rather than clean.
      float('type/legacy', 'V:type-legacy', core, { light: 14, dark: 14 }, undefined),

      // Colour, matched to the first two palette entries.
      colour('primitive/red-500', 'V:red-500', core, { r: 0, g: 1, b: 0 }),
      // The semantic layer. Design systems want layers bound to this, not to the
      // primitive it resolves to — §8.3 ranking rule 2.
      {
        id: 'V:danger',
        name: 'colour/danger',
        variableCollectionId: core,
        resolvedType: 'COLOR',
        scopes: ['ALL_FILLS'],
        valuesByMode: { light: alias('V:red-500'), dark: alias('V:red-500') },
      },
      // A two-variable cycle. Must terminate as unknown; must not hang.
      {
        id: 'V:loop-a',
        name: 'broken/loop-a',
        variableCollectionId: core,
        resolvedType: 'COLOR',
        scopes: ['ALL_FILLS'],
        valuesByMode: { light: alias('V:loop-b'), dark: alias('V:loop-b') },
      },
      {
        id: 'V:loop-b',
        name: 'broken/loop-b',
        variableCollectionId: core,
        resolvedType: 'COLOR',
        scopes: ['ALL_FILLS'],
        valuesByMode: { light: alias('V:loop-a'), dark: alias('V:loop-a') },
      },
      // Points outside the catalogue — a remote token this file cannot read. Unknown,
      // never a mismatch: decision D2.
      {
        id: 'V:dangling',
        name: 'broken/dangling',
        variableCollectionId: core,
        resolvedType: 'COLOR',
        scopes: ['ALL_FILLS'],
        valuesByMode: { light: alias('V:not-in-this-file'), dark: alias('V:not-in-this-file') },
      },
    ],
  };
}

const float = (
  name: string,
  id: string,
  collection: string,
  valuesByMode: Record<string, number>,
  scopes: readonly string[] | undefined,
): unknown => ({
  id,
  name,
  variableCollectionId: collection,
  resolvedType: 'FLOAT',
  valuesByMode,
  ...(scopes === undefined ? {} : { scopes }),
});

const colour = (
  name: string,
  id: string,
  collection: string,
  rgb: { r: number; g: number; b: number },
): unknown => ({
  id,
  name,
  variableCollectionId: collection,
  resolvedType: 'COLOR',
  scopes: ['ALL_FILLS'],
  valuesByMode: { light: { ...rgb, a: 1 }, dark: { ...rgb, a: 1 } },
});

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
