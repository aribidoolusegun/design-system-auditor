/**
 * Artwork classification — `IGNORE_HEURISTICS.md` §4–§7.
 *
 * Three classes, one gate, weighted signals. Every weight and threshold here is
 * copied from the specification rather than tuned, and the worked cases in §5 and
 * §6 are the tests — so a change to a weight fails against the document that
 * chose it.
 *
 * **Structural signals alone must reach the icon threshold.** §5 gives name
 * signals 2 of the required 5, deliberately: a team with non-English or
 * unconventional naming is not penalised, and the classifier cannot be tripped by
 * a rename alone. If a future change lets names carry a classification by
 * themselves, that property is gone.
 */

import type { ExclusionReasonCode, NodeSnapshot } from '../../types/index';
import { matchesAny } from '../../utils/pattern';
import type { SubtreeAggregates } from './subtree';

export type ArtworkClass = 'icon' | 'illustration' | 'logo';

export interface ClassifierSettings {
  readonly iconMaxSize: number;
  readonly iconNamePatterns: readonly RegExp[];
  readonly illustrationNamePatterns: readonly RegExp[];
  readonly logoNamePatterns: readonly RegExp[];
}

const ICON_THRESHOLD = 5;
const ILLUSTRATION_THRESHOLD = 4;

/**
 * §4 — a node is a classification candidate only if its whole subtree is artwork.
 *
 * Any text, any non-vector node, or any Auto Layout frame anywhere beneath means
 * the node is UI and stays fully eligible. **Auto Layout is the strongest of the
 * three**: artwork does not use it, interfaces do, so a vector-only subtree that
 * contains a layout frame is a component someone built out of shapes and should be
 * audited as one.
 */
export function isCandidate(index: number, subtree: SubtreeAggregates): boolean {
  return (
    subtree.hasText[index] !== 1 &&
    subtree.hasNonVector[index] !== 1 &&
    subtree.hasAutoLayout[index] !== 1
  );
}

/** §5 — icon score. Exported so the worked cases in the spec can be asserted directly. */
export function iconScore(
  node: NodeSnapshot,
  index: number,
  subtree: SubtreeAggregates,
  settings: ClassifierSettings,
  componentNameMatchesIcon = false,
): number {
  let score = 0;

  const longest = Math.max(node.width, node.height);
  if (longest <= settings.iconMaxSize) score += 2;

  const shortest = Math.min(node.width, node.height);
  // Guarded: a zero dimension makes the ratio infinite or NaN, and a NaN comparison
  // is silently false — which would look like a deliberate "not square enough".
  const ratio = shortest > 0 ? longest / shortest : Number.POSITIVE_INFINITY;
  if (ratio <= 2) score += 1;

  if ((subtree.leafCount[index] ?? 0) <= 12) score += 1;
  if ((subtree.maxDepth[index] ?? 0) <= 4) score += 1;

  if (matchesAny(node.name, settings.iconNamePatterns)) score += 2;
  if (componentNameMatchesIcon) score += 2;

  return score;
}

/** §6 — illustration score. Evaluated only on candidates that are not icons. */
export function illustrationScore(
  node: NodeSnapshot,
  index: number,
  subtree: SubtreeAggregates,
  settings: ClassifierSettings,
): number {
  let score = 0;

  if ((subtree.leafCount[index] ?? 0) >= 12) score += 2;
  if ((subtree.distinctFills[index] ?? 0) >= 8) score += 2;
  if (Math.max(node.width, node.height) > settings.iconMaxSize) score += 2;
  if (matchesAny(node.name, settings.illustrationNamePatterns)) score += 2;

  return score;
}

export interface Classification {
  readonly artwork: ArtworkClass | null;
  readonly reason: ExclusionReasonCode | null;
}

const UNCLASSIFIED: Classification = { artwork: null, reason: null };

/**
 * Classifies one node.
 *
 * Order matters and follows the specification: logo is name-driven and checked
 * first because §7 has no structural signature to compete with; then icon; then
 * illustration, which §6 evaluates only on candidates that were **not** icons.
 *
 * **Unclassified is the safe answer.** §6's own worked example leaves a 120×120
 * four-path graphic fully eligible even though it is probably a spot illustration.
 * Per `SETTINGS.md` §1.2 the safe direction is to scan something we should have
 * skipped: a user can see and dismiss noise, but cannot see an omission.
 */
export function classify(
  node: NodeSnapshot,
  index: number,
  subtree: SubtreeAggregates,
  settings: ClassifierSettings,
  componentNameMatchesIcon = false,
): Classification {
  if (!isCandidate(index, subtree)) return UNCLASSIFIED;

  // §7 — name-driven only. There is no reliable structural signature for a brand
  // mark: it can be one path or two hundred, square or 8:1. Inventing signals here
  // would produce a classifier that is confidently arbitrary.
  if (matchesAny(node.name, settings.logoNamePatterns)) {
    return { artwork: 'logo', reason: 'logo' };
  }

  if (iconScore(node, index, subtree, settings, componentNameMatchesIcon) >= ICON_THRESHOLD) {
    return { artwork: 'icon', reason: 'icon' };
  }

  if (illustrationScore(node, index, subtree, settings) >= ILLUSTRATION_THRESHOLD) {
    return { artwork: 'illustration', reason: 'illustration' };
  }

  return UNCLASSIFIED;
}
