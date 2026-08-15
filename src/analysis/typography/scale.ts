/**
 * The type scale — `RULES.md` DSA-TYP-003, M5.1.
 *
 * > *"Derive the type scale from local text styles where they exist; fall back to the
 * > distribution of sizes in the file, treating sizes used on fewer than 1% of text
 * > nodes as outliers."*
 *
 * Two sources, and the order matters. A file with text styles has *declared* its scale,
 * and that declaration beats anything inferred from usage — a team that defined six
 * sizes and misused one should be told about the one, not have the misuse absorbed into
 * an inferred scale that then calls it correct.
 *
 * The fallback is why the rule's confidence is `probable` rather than `certain`. The
 * spec says so plainly: inference "can be wrong on genuinely editorial layouts".
 */

import type { FileSnapshot, TypeScaleSource } from '../../types/index';

export interface TypeScale {
  /** Sizes on the scale, ascending. */
  readonly sizes: readonly number[];
  readonly source: 'styles' | 'distribution';
  /**
   * `false` when no scale could be established.
   *
   * A file with no text styles and too few text nodes to have a distribution has not
   * declared a scale and has not revealed one. `DSA-TYP-003` then reports nothing,
   * because "off the scale" is meaningless without a scale — the alternative is
   * inventing one and flagging a file against it.
   */
  readonly usable: boolean;
}

const NO_SCALE: TypeScale = { sizes: [], source: 'distribution', usable: false };

/**
 * Below this, a distribution is not a distribution.
 *
 * The 1% outlier rule needs enough nodes for 1% to mean something: on twenty text
 * nodes every size is used by 5% and nothing is ever an outlier, while on five nodes
 * the arithmetic is pure noise. Thirty is the point where a single node stops being
 * able to define the scale on its own.
 */
const MIN_NODES_FOR_DISTRIBUTION = 30;

/** `RULES.md`: sizes used on fewer than 1% of text nodes are outliers, not scale. */
const OUTLIER_SHARE = 0.01;

/** Same three-decimal keying as `signature.ts` — floating-point noise, not tolerance. */
const round = (value: number): number => Math.round(value * 1000) / 1000;

/**
 * The scale a file declares through its local text styles.
 *
 * Remote styles count. A team consuming a published library has adopted its scale as
 * surely as one that defined it locally, and penalising them for not owning the file
 * would be the tool objecting to a workflow rather than to a defect.
 */
function fromStyles(snapshot: FileSnapshot): readonly number[] {
  const sizes = new Set<number>();

  for (const style of snapshot.localStyles) {
    if (style.type !== 'text' || style.text === undefined) continue;
    if (style.text.fontSize > 0) sizes.add(round(style.text.fontSize));
  }

  return [...sizes].sort((a, b) => a - b);
}

/**
 * The scale a file reveals through what it actually uses.
 *
 * Only ever reached when there are no text styles to read. Mixed-format nodes
 * contribute nothing — a node with no single size cannot vote on which sizes are
 * common.
 */
function fromDistribution(sizes: readonly number[]): TypeScale {
  if (sizes.length < MIN_NODES_FOR_DISTRIBUTION) return NO_SCALE;

  const counts = new Map<number, number>();
  for (const size of sizes) counts.set(size, (counts.get(size) ?? 0) + 1);

  const threshold = sizes.length * OUTLIER_SHARE;
  const onScale = [...counts.entries()]
    .filter(([, count]) => count >= threshold)
    .map(([size]) => size)
    .sort((a, b) => a - b);

  // Every size an outlier means the file has no repeated sizes at all — editorial
  // layout, or a scattering of one-off text. Nothing to measure against.
  return onScale.length === 0 ? NO_SCALE : { sizes: onScale, source: 'distribution', usable: true };
}

export function deriveTypeScale(snapshot: FileSnapshot, source: TypeScaleSource): TypeScale {
  // `'explicit'` is a settings mode for a user-supplied scale, which `SETTINGS.md` does
  // not yet carry a field for. Treated as `'styles'` rather than guessed at — M6 owns
  // the settings tier, and inventing the field here would put its shape in two places.
  if (source !== 'inferred') {
    const declared = fromStyles(snapshot);
    if (declared.length > 0) return { sizes: declared, source: 'styles', usable: true };
  }

  const used: number[] = [];
  for (const node of snapshot.nodes) {
    const text = node.text;
    if (text === null || text.length === 0) continue;
    // Mixed formatting has no single size to count.
    if (text.hasMixedStyling || text.fontSize === null) continue;
    used.push(round(text.fontSize));
  }

  return fromDistribution(used);
}

/** Whether a size sits on the scale. Exact — `RULES.md` defines no tolerance here. */
export function isOnScale(size: number, scale: TypeScale): boolean {
  return scale.sizes.includes(round(size));
}

/** The one or two scale values a user would reach for instead. Evidence, not a fix. */
export function nearestOnScale(size: number, scale: TypeScale): readonly number[] {
  if (scale.sizes.length === 0) return [];

  const sorted = [...scale.sizes].sort((a, b) => Math.abs(a - size) - Math.abs(b - size) || a - b);

  return sorted.slice(0, 2).sort((a, b) => a - b);
}
