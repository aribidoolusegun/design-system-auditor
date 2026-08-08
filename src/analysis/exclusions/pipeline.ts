/**
 * The exclusion pipeline — `ARCHITECTURE.md` §5, `IGNORE_HEURISTICS.md`.
 *
 * Pure: a `FileSnapshot` and `ProjectSettings` in, an {@link EligibilityReport}
 * out. No Figma, no traversal, no rules.
 *
 * **Two consequences of being pure and separate, both wanted.**
 *
 * Eligibility is **re-runnable without re-scanning**. Toggling
 * `exclusions.ignoreLockedLayers` recomputes denominators in one pass over an
 * array we already hold, rather than costing a full traversal of the file. The
 * same argument `DATA_MODEL.md` §7 makes for scoring applies here, and `SETTINGS.md`
 * actively encourages users to adjust these.
 *
 * The **cost** is that the snapshot holds nodes that will be excluded, so memory is
 * higher than the during-traversal design. `ARCHITECTURE.md` §6.4 leaves the memory
 * decision to M2 after measurement; if it proves tight, stages 3–6 move into the
 * walk's existing `eligibility` hook as an optimisation while this stays
 * authoritative for the per-category mask.
 *
 * **Stage 8 is not here and must never be.** Rule guards — `DSA-COL-003`'s library
 * check, `DSA-SPC-003`'s pill exclusion — are semantic and live inside their rules.
 * Conflating them with eligibility is how numerator and denominator quietly stop
 * describing the same population, which would invalidate every score in the product.
 */

import {
  ALL_CATEGORIES,
  ARTWORK_MASKS,
  FULLY_ELIGIBLE,
  FULLY_EXEMPT,
  type ExclusionReasonCode,
  type ExemptionMask,
  type EligibilityReport,
  type FileSnapshot,
  type NodeEligibility,
  type NodeSnapshot,
  type ProjectSettings,
  type RuleCategory,
} from '../../types/index';
import { compilePatterns, matchesAny } from '../../utils/pattern';
import { classify, type ClassifierSettings } from './classify';
import { computeSubtreeAggregates, type SubtreeAggregates } from './subtree';

/** §9.1 — a node with no area renders nothing. Certain, cheap, uncontroversial. */
function isZeroArea(node: NodeSnapshot): boolean {
  return node.width < 0.5 || node.height < 0.5;
}

/**
 * §9.2 — fully transparent.
 *
 * Called out separately because **`ignoreHiddenLayers` does not catch it.** A node
 * with `visible: true` and `opacity: 0` is common — prototypes, animation-ready
 * components — and every rule would otherwise treat it as live UI.
 */
function isTransparent(node: NodeSnapshot): boolean {
  if (node.effectiveOpacity === 0) return true;

  const paints = [...node.fills, ...node.strokes];
  if (paints.length === 0) return false;
  return paints.every((paint) => !paint.visible || paint.opacity === 0);
}

/**
 * §10 — the guard rails that override every heuristic.
 *
 * **Participation in the system is evidence of belonging to it.** Without this, a
 * file could improve its score by tokenising its icons — the exact behaviour the
 * score exists to reward, inverted into a way to leave the denominator.
 */
function participatesInSystem(node: NodeSnapshot): boolean {
  if (Object.keys(node.boundVariables.byField).length > 0) return true;
  if (node.fills.some((paint) => paint.boundVariableId !== undefined)) return true;
  if (node.strokes.some((paint) => paint.boundVariableId !== undefined)) return true;

  const styles = node.styles;
  return (
    styles.fill !== null ||
    styles.stroke !== null ||
    styles.text !== null ||
    styles.effect !== null ||
    styles.grid !== null
  );
}

/** §10 — auditing the library is the entire point; only instances may be exempted. */
function isComponentDefinition(node: NodeSnapshot): boolean {
  return node.type === 'COMPONENT' || node.type === 'COMPONENT_SET';
}

/**
 * §9.5 — loose canvas content. Off by default.
 *
 * A page whose top level mixes frames with bare nodes: the bare ones are usually
 * scratch work. **Default `false`** because the failure mode is bad — some teams
 * legitimately work directly on the canvas, and for them this would silently
 * exclude the whole file.
 */
const FRAME_LIKE = new Set(['FRAME', 'COMPONENT', 'COMPONENT_SET', 'SECTION']);

function pagesWithFrames(snapshot: FileSnapshot): ReadonlySet<number> {
  const withFrames = new Set<number>();
  for (const node of snapshot.nodes) {
    if (node.depth === 0 && FRAME_LIKE.has(node.type)) withFrames.add(node.pageIndex);
  }
  return withFrames;
}

function intersect(a: ExemptionMask, b: ExemptionMask): ExemptionMask {
  const merged: Record<RuleCategory, boolean> = { ...FULLY_ELIGIBLE };
  for (const category of ALL_CATEGORIES) merged[category] = a[category] && b[category];
  return merged;
}

export interface PipelineOptions {
  /**
   * `true` when the scan scope is `selection`.
   *
   * §10: if a user selects an icon and scans the selection, they expect findings.
   * Explicit intent beats inference, always.
   */
  readonly isSelectionScope?: boolean;
}

export function runExclusionPipeline(
  snapshot: FileSnapshot,
  settings: ProjectSettings,
  options: PipelineOptions = {},
): EligibilityReport {
  const exclusions = settings.exclusions;
  const heuristics = exclusions.heuristics;

  const classifier: ClassifierSettings = {
    iconMaxSize: heuristics.iconMaxSize,
    iconNamePatterns: compilePatterns(heuristics.iconNamePatterns),
    illustrationNamePatterns: compilePatterns(heuristics.illustrationNamePatterns),
    logoNamePatterns: compilePatterns(heuristics.logoNamePatterns),
  };

  const ignoredNames = compilePatterns(exclusions.ignoredNamePatterns);
  const forceInclude = compilePatterns(heuristics.forceIncludePatterns);

  const subtree: SubtreeAggregates = computeSubtreeAggregates(snapshot);
  const framedPages = exclusions.excludeLooseCanvasContent
    ? pagesWithFrames(snapshot)
    : new Set<number>();

  const nodes: NodeEligibility[] = [];
  const counts: Record<RuleCategory, number> = {
    colour: 0,
    typography: 0,
    layout: 0,
    spacing: 0,
    component: 0,
    variable: 0,
  };
  const byReason: Partial<Record<ExclusionReasonCode, number>> = {};

  const note = (reason: ExclusionReasonCode): void => {
    byReason[reason] = (byReason[reason] ?? 0) + 1;
  };

  for (const [index, node] of snapshot.nodes.entries()) {
    const reasons: ExclusionReasonCode[] = [];

    // §10, evaluated first so the overrides are known before anything is decided.
    // `forceIncludePatterns` is the user's own instruction and wins outright.
    const forced = matchesAny(node.name, forceInclude);

    // Which override applied, not merely that one did. §12 requires a user be able
    // to see *why* a heuristic did not fire, and "protected" alone does not say.
    const override: ExclusionReasonCode | null = isComponentDefinition(node)
      ? 'component-definition'
      : options.isSelectionScope === true && node.depth === 0
        ? 'explicit-selection'
        : participatesInSystem(node)
          ? 'participates-in-system'
          : null;

    if (forced) reasons.push('force-included');

    // ── Stages 3–6: whole-node exclusions ────────────────────────────────────
    // Never overridden by §10. A hidden layer is hidden whatever else is true of
    // it, and a user who asked not to scan hidden layers has been explicit.
    let excluded: ExclusionReasonCode | null = null;

    if (!forced) {
      if (exclusions.ignoreHiddenLayers && node.effectivelyHidden) {
        // §4.1: hidden *inside a component* is usually a real variant rather than
        // dead weight, so it survives when scanHiddenInsideComponents is on.
        const spared = exclusions.scanHiddenInsideComponents && node.insideInstance;
        if (!spared) excluded = 'hidden';
      }
      if (excluded === null && exclusions.ignoreLockedLayers && node.locked) excluded = 'locked';
      if (
        excluded === null &&
        exclusions.ignoreExternalInstanceInternals &&
        node.insideInstance &&
        node.component?.isRemote === true
      ) {
        excluded = 'instance-internal';
      }
      if (excluded === null && matchesAny(node.name, ignoredNames)) excluded = 'name-pattern';
    }

    if (excluded !== null) {
      reasons.push(excluded);
      note(excluded);
      nodes.push({ included: false, mask: FULLY_EXEMPT, reasons });
      continue;
    }

    // ── §9 structural: exempt from every category ────────────────────────────
    let mask: ExemptionMask = FULLY_ELIGIBLE;

    if (!forced) {
      let structural: ExclusionReasonCode | null = null;
      if (isZeroArea(node)) structural = 'zero-area';
      else if (exclusions.excludeFullyTransparent && isTransparent(node))
        structural = 'transparent';
      else if (
        exclusions.excludeLooseCanvasContent &&
        node.depth === 0 &&
        !FRAME_LIKE.has(node.type) &&
        framedPages.has(node.pageIndex)
      ) {
        structural = 'loose-canvas';
      }

      if (structural !== null) {
        reasons.push(structural);
        note(structural);
        nodes.push({ included: false, mask: FULLY_EXEMPT, reasons });
        continue;
      }
    }

    // ── Stage 7: artwork classification, per-category ────────────────────────
    if (heuristics.enabled && !forced) {
      if (override !== null) {
        // Recorded rather than silent: seeing why a heuristic did *not* apply is as
        // useful as seeing why it did.
        reasons.push(override);
      } else {
        const { artwork, reason } = classify(node, index, subtree, classifier);
        if (artwork !== null && reason !== null) {
          mask = intersect(mask, ARTWORK_MASKS[artwork]);
          reasons.push(reason);
          note(reason);
        }
      }
    }

    for (const category of ALL_CATEGORIES) {
      if (mask[category]) counts[category] += 1;
    }

    nodes.push({ included: true, mask, reasons });
  }

  return { nodes, eligibleNodes: counts, excludedByReason: byReason };
}
