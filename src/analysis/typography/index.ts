/**
 * The typography analyser — M5.1, `RULES.md` §3.
 *
 * Composes the category the way `colour/index.ts` does: gather the eligible population
 * once, derive the type scale once, then run every rule against those shared
 * structures. Seven rules over one pass rather than seven passes.
 *
 * Pure. No Figma, no React, no `main/`. Mixed values arrived as `null` at collection,
 * so nothing here can meet `figma.mixed` — the guard is structural rather than
 * defensive.
 */

import type {
  EligibilityReport,
  FileSnapshot,
  Issue,
  NodeSnapshot,
  ProjectSettings,
  StyleSnapshot,
  UserSettings,
} from '../../types/index';
import { createOrdinals, type AnalyserContext } from '../rules/context';
import { deriveTypeScale, type TypeScale } from './scale';
import { isAuditableText } from './signature';
import { TYPOGRAPHY_RULES, type TypographyInput } from './rules';

export interface TypographyAnalysis {
  readonly issues: readonly Issue[];
  /** Kept so a test can assert which scale was used, and why. */
  readonly scale: TypeScale;
  readonly auditedNodes: number;
}

export interface TypographyAnalyserOptions {
  readonly project: ProjectSettings;
  readonly performance: UserSettings['performance'];
  readonly eligibility: EligibilityReport;
}

export function analyseTypography(
  snapshot: FileSnapshot,
  options: TypographyAnalyserOptions,
): TypographyAnalysis {
  /**
   * The audited population, decided once.
   *
   * Three gates, in order of cost. **Eligibility** is the shared per-category mask —
   * hidden, locked, icon, clipped and the rest are already decided by
   * `IGNORE_HEURISTICS.md`, and re-deciding any of it here would be a second policy.
   * **Type** limits to text. **Content** drops empty and whitespace-only layers, which
   * carry configuration but have made no typographic decision to judge.
   */
  const nodes: { readonly index: number; readonly node: NodeSnapshot }[] = [];

  for (const [index, node] of snapshot.nodes.entries()) {
    if (options.eligibility.nodes[index]?.mask.typography !== true) continue;
    if (node.type !== 'TEXT') continue;
    if (!isAuditableText(node.text)) continue;
    nodes.push({ index, node });
  }

  /**
   * Local *and* remote text styles.
   *
   * A remote style is a design system being consumed as intended, and excluding it
   * would make `DSA-TYP-006` silent on exactly the teams doing it right. Sorted by id
   * so the style chosen to name a match is stable across scans.
   */
  const textStyles: readonly StyleSnapshot[] = snapshot.localStyles
    .filter((style) => style.type === 'text')
    .sort((a, b) => (a.id < b.id ? -1 : 1));

  const scale = deriveTypeScale(snapshot, options.project.detection.typography.scaleSource);

  const context: AnalyserContext = {
    snapshot,
    eligibility: options.eligibility,
    project: options.project,
    performance: options.performance,
    nextIssueOrdinal: createOrdinals(),
  };

  const input: TypographyInput = {
    context,
    snapshot,
    project: options.project,
    nodes,
    scale,
    textStyles,
  };

  const issues: Issue[] = [];
  for (const rule of TYPOGRAPHY_RULES) issues.push(...rule(input));

  return { issues, scale, auditedNodes: nodes.length };
}

export { deriveTypeScale, isOnScale, nearestOnScale } from './scale';
export type { TypeScale } from './scale';
export { describeMeasure, isAuditableText, nodeSignature, styleSignature } from './signature';
export {
  ruleDuplicateTextStyles,
  ruleExcessiveFontFamilies,
  ruleFontSizeOffScale,
  ruleInconsistentLetterSpacing,
  ruleInconsistentLineHeight,
  ruleNoTextStyle,
  ruleRawTextMatchesStyle,
} from './rules';
export type { TypographyInput } from './rules';
