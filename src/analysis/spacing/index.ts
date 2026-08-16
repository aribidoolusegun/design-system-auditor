/**
 * The spacing analyser — M6, `RULES.md` §5.
 *
 * Composed exactly like colour and typography: gather the eligible population once,
 * resolve the configured scales once, then run every rule over those shared structures.
 * Five rules, one pass.
 *
 * Pure. No Figma, no React, no `main/`. Every value it reads was normalised at
 * collection, so nothing here can meet `figma.mixed` — the guard is structural.
 */

import type {
  EligibilityReport,
  FileSnapshot,
  Issue,
  NodeSnapshot,
  ProjectSettings,
  UserSettings,
} from '../../types/index';
import { createOrdinals, type AnalyserContext } from '../rules/context';
import { radiusScale, spacingScale, type Scale } from './scale';
import { SPACING_RULES, type SpacingInput } from './rules';

export interface SpacingAnalysis {
  readonly issues: readonly Issue[];
  /** Kept so a test can assert which scale was applied, and whether it was usable. */
  readonly spacing: Scale;
  readonly radius: Scale;
  readonly auditedNodes: number;
}

export interface SpacingAnalyserOptions {
  readonly project: ProjectSettings;
  readonly performance: UserSettings['performance'];
  readonly eligibility: EligibilityReport;
}

export function analyseSpacing(
  snapshot: FileSnapshot,
  options: SpacingAnalyserOptions,
): SpacingAnalysis {
  /**
   * The audited population.
   *
   * Only the shared eligibility mask — hidden, locked, icon, clipped and the rest are
   * already decided by `IGNORE_HEURISTICS.md`, and re-deciding any of it here would be
   * a second policy. Unlike typography there is no type filter: gaps and padding live
   * on Auto Layout frames while radius lives on almost anything, so each rule narrows
   * to what it can actually read.
   */
  const nodes: { readonly index: number; readonly node: NodeSnapshot }[] = [];

  for (const [index, node] of snapshot.nodes.entries()) {
    if (options.eligibility.nodes[index]?.mask.spacing !== true) continue;
    nodes.push({ index, node });
  }

  const context: AnalyserContext = {
    snapshot,
    eligibility: options.eligibility,
    project: options.project,
    performance: options.performance,
    nextIssueOrdinal: createOrdinals(),
  };

  const spacing = spacingScale(options.project);
  const radius = radiusScale(options.project);

  const input: SpacingInput = {
    context,
    snapshot,
    project: options.project,
    nodes,
    spacing,
    radius,
    // The category denominator, which `DSA-SPC-004` measures rarity against. Taken
    // from the eligibility report rather than recounted, so the number a rule reasons
    // about is the same one the score divides by.
    eligibleCount: options.eligibility.eligibleNodes.spacing,
  };

  const issues: Issue[] = [];
  for (const rule of SPACING_RULES) issues.push(...rule(input));

  return { issues, spacing, radius, auditedNodes: nodes.length };
}

export { isFullyRounded, radiusScale, spacingScale } from './scale';
export type { Scale } from './scale';
export {
  ruleGapOffScale,
  ruleNearSymmetricPadding,
  rulePaddingOffScale,
  ruleRadiusOffScale,
  ruleScaleSprawl,
} from './rules';
export type { SpacingInput } from './rules';
