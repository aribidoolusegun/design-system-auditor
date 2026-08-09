/**
 * The pure layer — ARCHITECTURE.md §2. No figma global, no DOM, no React.
 *
 * Built at M2.2: eligibility and the rule indexes. The analysers and scoring that
 * read them are M3 onwards.
 */

export { runExclusionPipeline } from './exclusions/pipeline';
export type { PipelineOptions } from './exclusions/pipeline';

export { classify, iconScore, illustrationScore, isCandidate } from './exclusions/classify';
export type { ArtworkClass, Classification, ClassifierSettings } from './exclusions/classify';

export { computeSubtreeAggregates } from './exclusions/subtree';
export type { SubtreeAggregates } from './exclusions/subtree';

export {
  buildColourIndex,
  buildComponentIndex,
  colourKey,
  structuralSignature,
} from './indexes/index';
export type { ColourIndex, ColourOccurrence, ComponentIndex } from './indexes/index';

export { analyseColour } from './colour/index';
export type { ColourAnalyserOptions, ColourAnalysis } from './colour/index';
export {
  buildPalette,
  clusterPalette,
  clusterSuppressionKeys,
  DISTINCT_COLOUR_CAP,
  indexPaintStyles,
  ruleDuplicateRawColour,
  ruleNearDuplicateColour,
  ruleRawColourMatchesStyle,
  ruleUnusedColourStyle,
} from './colour/index';
export type {
  ClusterMember,
  ClusterResult,
  ColourCluster,
  ColourRuleInput,
  PaintSlot,
  PaintUse,
  Palette,
  PaletteEntry,
} from './colour/index';

export {
  buildIssue,
  createOrdinals,
  nodeFingerprint,
  nodeRef,
  plural,
  valueFingerprint,
} from './rules/context';
export type { AnalyserContext, IssueDraft } from './rules/context';
