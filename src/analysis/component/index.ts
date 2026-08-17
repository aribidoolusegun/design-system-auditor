/**
 * The component analyser — M8, `RULES.md` §6.
 *
 * Composed like the four before it: gather the eligible population once, build the
 * reverse child index once, run every rule over those shared structures.
 *
 * The index is the same O(n) inversion M7 built for Layout, imported rather than
 * duplicated — every component rule asks about children, and two of them ask about
 * *sequences* of child types.
 *
 * Pure. No Figma, no React, no `main/`, no async.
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
import { childIndex, type ChildIndex } from '../layout/index';
import { ruleProbableDetachedInstance } from './rules';
import {
  COMPONENT_RULES,
  detachedInstanceScan,
  type ComponentInput,
  type DetachedScanStats,
} from './rules';

export interface ComponentAnalysis {
  readonly issues: readonly Issue[];
  readonly auditedNodes: number;
  readonly children: ChildIndex;
  /**
   * Where `DSA-CMP-001`'s candidates went — M8 field diagnostics.
   *
   * A zero from an inferential rule is the one result that cannot be read on its own:
   * it looks the same whether the rule worked, never ran, or was blocked at a gate.
   * These counts tell those apart, and the sandbox prints them.
   */
  readonly detached: DetachedScanStats;
}

export interface ComponentAnalyserOptions {
  readonly project: ProjectSettings;
  readonly performance: UserSettings['performance'];
  readonly eligibility: EligibilityReport;
}

export function analyseComponent(
  snapshot: FileSnapshot,
  options: ComponentAnalyserOptions,
): ComponentAnalysis {
  const nodes: { readonly index: number; readonly node: NodeSnapshot }[] = [];

  for (const [index, node] of snapshot.nodes.entries()) {
    if (options.eligibility.nodes[index]?.mask.component !== true) continue;
    nodes.push({ index, node });
  }

  const context: AnalyserContext = {
    snapshot,
    eligibility: options.eligibility,
    project: options.project,
    performance: options.performance,
    nextIssueOrdinal: createOrdinals(),
  };

  const children = childIndex(snapshot);
  const thresholds = options.project.detection.thresholds;

  const input: ComponentInput = {
    context,
    snapshot,
    project: options.project,
    nodes,
    children,
    similarityThreshold: thresholds.componentSimilarity,
    overrideLimit: thresholds.overrideSprawlCount,
  };

  // `DSA-CMP-001` runs through its instrumented entry point so the diagnostics come
  // from the same pass that produces the findings — a second pass could disagree with
  // the first and would be worse than no diagnostics at all.
  const detachedScan = detachedInstanceScan(input);

  const issues: Issue[] = [...detachedScan.issues];
  for (const rule of COMPONENT_RULES) {
    if (rule === ruleProbableDetachedInstance) continue;
    issues.push(...rule(input));
  }

  return { issues, auditedNodes: nodes.length, children, detached: detachedScan.stats };
}

export {
  bucketBy,
  bucketKey,
  childScores,
  looksLikeACopy,
  namePrefix,
  similarity,
  nameTokens,
  withoutCopySuffix,
} from './signature';
export type { Similarity } from './signature';
export {
  detachedInstanceScan,
  ruleDuplicateComponents,
  ruleMissingDescription,
  ruleNoComponentProperties,
  ruleOverrideSprawl,
  ruleProbableDetachedInstance,
  ruleShouldBeVariantSet,
} from './rules';
export type { ComponentInput, DetachedCandidate, DetachedScan, DetachedScanStats } from './rules';
