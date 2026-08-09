/**
 * The colour analyser — M3.
 *
 * Composes the category: build the palette once, cluster once, index the styles once,
 * then run every rule against those shared structures. `ARCHITECTURE.md` §1.2 rejected
 * per-scanner traversals for the same reason this rejects per-rule palettes — the
 * natural implementation turns one pass into four.
 *
 * Pure. No Figma, no React, no `main/`. Runs against a JSON fixture in a plain Node
 * process, which is the claim `analysis/` exists to keep.
 */

import type {
  EligibilityReport,
  FileSnapshot,
  Issue,
  ProjectSettings,
  UserSettings,
} from '../../types/index';
import { deriveThresholds, type ColourThresholds } from '../../utils/index';
import { createOrdinals, type AnalyserContext } from '../rules/context';
import { clusterPalette, type ClusterResult } from './cluster';
import { buildPalette, indexPaintStyles, type Palette } from './palette';
import {
  ruleDuplicateRawColour,
  ruleNearDuplicateColour,
  ruleRawColourMatchesStyle,
  ruleUnusedColourStyle,
  type ColourRuleInput,
} from './rules';

export interface ColourAnalysis {
  readonly issues: readonly Issue[];
  /** Kept so the UI can show the palette and the benchmark can report on it. */
  readonly palette: Palette;
  readonly clusters: ClusterResult;
  readonly thresholds: ColourThresholds;
}

export interface ColourAnalyserOptions {
  readonly project: ProjectSettings;
  readonly performance: UserSettings['performance'];
  readonly eligibility: EligibilityReport;
}

/**
 * Every colour rule, in registry order.
 *
 * A list rather than four calls, so `enabledByDefault` filtering and per-rule timing
 * drop in at one place. Order here is the order issues appear before the UI sorts them.
 */
const RULES: readonly ((input: ColourRuleInput) => readonly Issue[])[] = [
  ruleDuplicateRawColour,
  ruleNearDuplicateColour,
  ruleUnusedColourStyle,
  ruleRawColourMatchesStyle,
];

export function analyseColour(
  snapshot: FileSnapshot,
  options: ColourAnalyserOptions,
): ColourAnalysis {
  const thresholds = deriveThresholds(options.project.detection.colour.similarityThreshold);
  const ignoreAlphaBelow = options.project.detection.colour.ignoreAlphaBelow;

  const palette = buildPalette(snapshot, {
    ignoreAlphaBelow,
    eligibility: options.eligibility,
  });

  const clusters = clusterPalette(palette, thresholds);
  const stylesByKey = indexPaintStyles(snapshot, ignoreAlphaBelow);

  const context: AnalyserContext = {
    snapshot,
    eligibility: options.eligibility,
    project: options.project,
    performance: options.performance,
    nextIssueOrdinal: createOrdinals(),
  };

  const input: ColourRuleInput = {
    context,
    palette,
    clusters: clusters.clusters,
    stylesByKey,
    thresholds,
  };

  const issues: Issue[] = [];
  for (const rule of RULES) issues.push(...rule(input));

  return { issues, palette, clusters, thresholds };
}

export { buildPalette, indexPaintStyles, DISTINCT_COLOUR_CAP } from './palette';
export type { Palette, PaletteEntry, PaintUse, PaintSlot } from './palette';
export { clusterPalette, clusterSuppressionKeys } from './cluster';
export type { ClusterMember, ClusterResult, ColourCluster } from './cluster';
export {
  ruleDuplicateRawColour,
  ruleNearDuplicateColour,
  ruleRawColourMatchesStyle,
  ruleUnusedColourStyle,
} from './rules';
export type { ColourRuleInput } from './rules';
