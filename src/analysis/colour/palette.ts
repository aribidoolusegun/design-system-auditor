/**
 * Distinct colours, with where each one is used — `COLOUR_SIMILARITY.md` §9.1.
 *
 * **The single most important optimisation in the category, and it is structural.** A
 * 250,000-node file may carry 600,000 paints and only 2,000–5,000 distinct colours.
 * Everything downstream — conversion, clustering, style matching — runs per *distinct
 * colour*, not per paint. Two thousand sRGB→L\*a\*b\* conversions is microseconds;
 * six hundred thousand is not.
 *
 * One pass over the snapshot. No second traversal of anything.
 */

import { canonicalKey, comparisonBucket, type Rgba } from '../../utils/index';
import type {
  EligibilityReport,
  FileSnapshot,
  NodeSnapshot,
  PaintSnapshot,
} from '../../types/index';

/** Which array a paint came from. `DSA-COL-004` reports the two differently. */
export type PaintSlot = 'fill' | 'stroke';

export interface PaintUse {
  /** Index into `FileSnapshot.nodes`. */
  readonly nodeIndex: number;
  readonly slot: PaintSlot;
  /** Position within that node's `fills` or `strokes`. */
  readonly paintIndex: number;
  /** The paint style applied to the whole slot, if any. */
  readonly styleId: string | null;
  /** The variable bound to this specific paint's colour, if any. */
  readonly boundVariableId: string | null;
}

export interface PaletteEntry {
  /** `#RRGGBBAA[@BLENDMODE]` — §2.4. */
  readonly key: string;
  /** The alpha/blend bucket this colour may compare within — §3.1. */
  readonly bucket: string;
  readonly quantised: { readonly r: number; readonly g: number; readonly b: number };
  /** Every use, in document order. */
  readonly uses: readonly PaintUse[];
  /** `uses.length`, named so a reader does not have to infer the unit. */
  readonly occurrences: number;
  /** Uses carrying neither a paint style nor a bound variable. */
  readonly unboundOccurrences: number;
}

export interface Palette {
  /** Canonical key → entry. Insertion order is document order of first use. */
  readonly byKey: ReadonlyMap<string, PaletteEntry>;
  /** Paints examined, including those that produced no entry. */
  readonly paintsSeen: number;
  /**
   * `true` when collection stopped at {@link DISTINCT_COLOUR_CAP}.
   *
   * Reported rather than silently capped: `SPEC.md` §6.2 requires that stopping at a
   * ceiling is stated. A palette silently missing colours would produce a *lower*
   * duplicate count, which reads as a healthier file.
   */
  readonly truncated: boolean;
}

/**
 * §9.1 — beyond 20,000 distinct colours the file is pathological.
 *
 * Not a performance guess. The clustering stage is O(k log k) plus candidate pairs, and
 * a palette this size means either a generated file or an imported illustration set,
 * neither of which the duplicate-colour rule can say anything useful about.
 */
export const DISTINCT_COLOUR_CAP = 20_000;

/**
 * Is this paint a colour the rules can reason about?
 *
 * Gradients, images, video and patterns are excluded by `SPEC.md` — the snapshot
 * records their kind and no stops, so there is nothing to compare. Gradient stops are a
 * v1.1 candidate (§12).
 */
function comparableColour(paint: PaintSnapshot, ignoreAlphaBelow: number): Rgba | null {
  if (paint.kind !== 'solid') return null;
  if (!paint.visible) return null;
  // §2.5. Below this the paint renders as nothing, so its value is arbitrary — and `<`
  // rather than `<=` so a threshold of 0 excludes nothing rather than excluding fully
  // transparent paints only by accident.
  if (paint.opacity < ignoreAlphaBelow) return null;

  const colour = paint.colour;
  if (colour === undefined) return null;

  /*
   * **Alpha comes from `opacity`, not from `colour.a`.** For a `SolidPaint` Figma's
   * `color.a` is always 1 — paint transparency lives in `opacity` — and §2.3 makes paint
   * opacity part of colour identity. Reading `colour.a` would key every paint as fully
   * opaque and merge a 50% red with a solid one.
   */
  return { r: colour.r, g: colour.g, b: colour.b, a: paint.opacity };
}

export interface PaletteOptions {
  /** `detection.colour.ignoreAlphaBelow`. */
  readonly ignoreAlphaBelow: number;
  /**
   * Per-node colour eligibility, from the exclusion pipeline.
   *
   * Required rather than optional. An analyser that forgot to pass it would silently
   * count paints on hidden layers, icons and cover frames, and the numerator would
   * then describe a different population from `eligibleNodes` — which is the one
   * invariant `HEALTH_SCORE.md` §4 cannot survive losing.
   */
  readonly eligibility: EligibilityReport;
  /**
   * Overrides {@link DISTINCT_COLOUR_CAP}.
   *
   * Injectable for the same reason the recorder's serialisation ceiling is: a ceiling that
   * can only be reached by building a twenty-thousand-colour fixture is a ceiling nobody
   * ever tests, and the truncation path is precisely the one that must not fail silently.
   */
  readonly maxDistinctColours?: number;
}

export function buildPalette(snapshot: FileSnapshot, options: PaletteOptions): Palette {
  const byKey = new Map<string, PaletteEntry>();
  // Mutable twins of the readonly entries, so the hot loop pushes rather than
  // rebuilding an array per paint.
  const uses = new Map<string, PaintUse[]>();
  const unbound = new Map<string, number>();

  const cap = options.maxDistinctColours ?? DISTINCT_COLOUR_CAP;
  let paintsSeen = 0;
  let truncated = false;

  for (const [nodeIndex, node] of snapshot.nodes.entries()) {
    if (truncated) break;
    if (options.eligibility.nodes[nodeIndex]?.mask.colour !== true) continue;

    for (const slot of ['fill', 'stroke'] as const) {
      const paints: readonly PaintSnapshot[] = slot === 'fill' ? node.fills : node.strokes;
      const styleId = slotStyleId(node, slot);

      for (const [paintIndex, paint] of paints.entries()) {
        paintsSeen += 1;
        const rgba = comparableColour(paint, options.ignoreAlphaBelow);
        if (rgba === null) continue;

        const key = canonicalKey(rgba);
        const existing = byKey.get(key);

        if (existing === undefined) {
          if (byKey.size >= cap) {
            truncated = true;
            break;
          }
          const list: PaintUse[] = [];
          uses.set(key, list);
          unbound.set(key, 0);
          byKey.set(key, {
            key,
            bucket: comparisonBucket(rgba),
            quantised: quantisedOf(rgba),
            uses: list,
            occurrences: 0,
            unboundOccurrences: 0,
          });
        }

        const boundVariableId = paint.boundVariableId ?? null;
        uses.get(key)?.push({ nodeIndex, slot, paintIndex, styleId, boundVariableId });
        if (styleId === null && boundVariableId === null) {
          unbound.set(key, (unbound.get(key) ?? 0) + 1);
        }
      }
    }
  }

  // Counts are written once at the end rather than incremented in the loop: two
  // mutable counters that must agree with an array length is a bug waiting to happen,
  // and the array is the source of truth.
  const finalised = new Map<string, PaletteEntry>();
  for (const [key, entry] of byKey) {
    const list = uses.get(key) ?? [];
    finalised.set(key, {
      ...entry,
      uses: list,
      occurrences: list.length,
      unboundOccurrences: unbound.get(key) ?? 0,
    });
  }

  return { byKey: finalised, paintsSeen, truncated };
}

function quantisedOf(rgba: Rgba): { readonly r: number; readonly g: number; readonly b: number } {
  const round = (v: number): number => Math.min(255, Math.max(0, Math.round(v * 255)));
  return { r: round(rgba.r), g: round(rgba.g), b: round(rgba.b) };
}

function slotStyleId(node: NodeSnapshot, slot: PaintSlot): string | null {
  return slot === 'fill' ? node.styles.fill : node.styles.stroke;
}

/**
 * Local paint styles indexed by the canonical key of their single solid paint.
 *
 * **Single-paint styles only.** A style with two paints — a fill plus an overlay — has
 * no single canonical value, so `DSA-COL-004` cannot claim a raw colour "is" that
 * style. Silently indexing it by its first paint would produce a fix that discards the
 * second, which is a worse outcome than not reporting.
 *
 * Remote styles are indexed too. `SETTINGS.md` §4.4 treats a library style as a valid
 * match target — that is the whole point of a library.
 */
export function indexPaintStyles(
  snapshot: FileSnapshot,
  ignoreAlphaBelow: number,
): ReadonlyMap<string, readonly { readonly id: string; readonly name: string }[]> {
  const byKey = new Map<string, { id: string; name: string }[]>();

  for (const style of snapshot.localStyles) {
    if (style.type !== 'paint') continue;

    const paints = style.paints ?? [];
    if (paints.length !== 1) continue;

    const paint = paints[0];
    if (paint === undefined) continue;

    const rgba = comparableColour(paint, ignoreAlphaBelow);
    if (rgba === null) continue;

    const key = canonicalKey(rgba);
    const list = byKey.get(key);
    if (list === undefined) byKey.set(key, [{ id: style.id, name: style.name }]);
    else list.push({ id: style.id, name: style.name });
  }

  return byKey;
}
