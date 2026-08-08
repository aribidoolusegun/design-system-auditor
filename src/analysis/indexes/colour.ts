/**
 * Distinct colours, and where each appears — `ARCHITECTURE.md` §6.3.
 *
 * **The quadratic this avoids.** `DSA-COL-002` clusters colours by CIEDE2000. On a
 * file with 3,000 distinct colours the naive pairwise comparison is 4.5 million
 * evaluations; done per *node* rather than per distinct colour on a 50,000-node
 * file it is orders of magnitude worse again.
 *
 * So the index groups by colour once. §6.3's instruction is exact: **convert once
 * per distinct colour, not per node.** Everything downstream — the LAB conversion,
 * the grid bucketing, the ΔE evaluation — then runs over the distinct set.
 *
 * **The key is not a canonical colour.** Canonicalisation is owned by
 * `utils/colour` per `DATA_MODEL.md` §2 and is M3's to write. This is a grouping
 * key: exact-equal colours share it, and near-equal ones do not, which is precisely
 * the input `DSA-COL-002` needs — it exists to find colours that are *close but
 * not equal*, so pre-merging them here would destroy the finding.
 */

import type { EligibilityReport, FileSnapshot, RgbaSnapshot } from '../../types/index';

export interface ColourOccurrence {
  /** Index into `FileSnapshot.nodes`. */
  readonly nodeIndex: number;
  readonly on: 'fill' | 'stroke';
  /** `true` when this paint already has a variable bound to it. */
  readonly bound: boolean;
  /** The style applied to the node, if any. */
  readonly styleId: string | null;
}

export interface ColourIndex {
  /** Grouping key → the colour it represents. */
  readonly colours: ReadonlyMap<string, RgbaSnapshot>;
  /** Grouping key → every place it appears. */
  readonly occurrences: ReadonlyMap<string, readonly ColourOccurrence[]>;
}

/**
 * Three decimal places.
 *
 * Figma stores components as 0–1 floats, so two colours differing in the fourth
 * place are the same swatch to any eye and to any rule. Keying on the raw float
 * would split one colour into several groups on rounding noise alone and report
 * duplicates that are not there.
 */
export function colourKey(colour: RgbaSnapshot): string {
  return [colour.r, colour.g, colour.b, colour.a].map((c) => c.toFixed(3)).join(',');
}

/**
 * Builds the index over nodes the colour category may judge.
 *
 * Eligibility is applied **here**, not by the rule. If the index carried
 * illustration fills, `DSA-COL-001` and `DSA-COL-002` would report them however
 * carefully the rule filtered afterwards — one illustration can hold more distinct
 * fills than an entire product UI, and it would dominate both rules.
 */
export function buildColourIndex(
  snapshot: FileSnapshot,
  eligibility: EligibilityReport,
): ColourIndex {
  const colours = new Map<string, RgbaSnapshot>();
  const occurrences = new Map<string, ColourOccurrence[]>();

  const record = (colour: RgbaSnapshot, occurrence: ColourOccurrence): void => {
    const key = colourKey(colour);
    if (!colours.has(key)) colours.set(key, colour);
    const list = occurrences.get(key);
    if (list === undefined) occurrences.set(key, [occurrence]);
    else list.push(occurrence);
  };

  for (const [nodeIndex, node] of snapshot.nodes.entries()) {
    const verdict = eligibility.nodes[nodeIndex];
    if (verdict === undefined || !verdict.included || !verdict.mask.colour) continue;

    for (const paint of node.fills) {
      if (paint.kind !== 'solid' || paint.colour === undefined || !paint.visible) continue;
      record(paint.colour, {
        nodeIndex,
        on: 'fill',
        bound: paint.boundVariableId !== undefined,
        styleId: node.styles.fill,
      });
    }

    for (const paint of node.strokes) {
      if (paint.kind !== 'solid' || paint.colour === undefined || !paint.visible) continue;
      record(paint.colour, {
        nodeIndex,
        on: 'stroke',
        bound: paint.boundVariableId !== undefined,
        styleId: node.styles.stroke,
      });
    }
  }

  return { colours, occurrences };
}
