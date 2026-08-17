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

export { analyseSpacing, isFullyRounded, radiusScale, spacingScale } from './spacing/index';
export type { Scale, SpacingAnalyserOptions, SpacingAnalysis, SpacingInput } from './spacing/index';

export { analyseLayout, childIndex, sharesAlignment, stackEvidence } from './layout/index';
export type {
  ChildIndex,
  LayoutAnalyserOptions,
  LayoutAnalysis,
  LayoutInput,
} from './layout/index';

export { analyseComponent, bucketBy, similarity, withoutCopySuffix } from './component/index';
export type {
  ComponentAnalyserOptions,
  ComponentAnalysis,
  ComponentInput,
  Similarity,
} from './component/index';

export { analyseVariable } from './variable/index';
export type { VariableAnalysis, VariableAnalyserOptions } from './variable/index';
export { catalogueCensus, diagnose, formatDiagnostics } from './variable/index';
export type { CatalogueCensus, RuleEvidence, VariableDiagnostics } from './variable/index';
export {
  allowedScopes,
  buildCatalogue,
  compareCandidates,
  countBindableSlots,
  effectiveMode,
  matchSlots,
  MAX_ALIAS_DEPTH,
  ModeIndex,
  modeSignature,
  rank,
  resolve,
  ruleMatchedSlots,
  ruleUnmatchedColour,
  scopePermits,
  slotsOf,
  SLOT_TYPE,
} from './variable/index';
export type {
  Candidate,
  Catalogue,
  MatchResult,
  Resolved,
  Slot,
  SlotField,
  SlotState,
  UnknownTally,
  VariableInput,
} from './variable/index';

export { analyse } from './report';
export type { AnalyseOptions, AnalyserInput, ScanResult, ScanSummary } from './report';

export {
  CATEGORY_WEIGHT,
  GRADE_BANDS,
  gradeFor,
  occurrenceFactor,
  roundScore,
  SEVERITY_MULTIPLIER,
  ZERO_POINT,
} from './scoring/constants';
export { categoryScore, effectiveSeverity, issueCost, score } from './scoring/score';
export type { ScoreOptions } from './scoring/score';
export { ruleCounts, severityTotals, visibleIssues } from './scoring/totals';
export {
  gradeAfter,
  MAX_RECOMMENDATIONS,
  recommend,
  recommendationsFor,
} from './scoring/recommend';
export type { RecommendationOptions } from './scoring/recommend';
export { settingsHash } from './scoring/settings-hash';

export { analyseTypography } from './typography/index';
export type { TypographyAnalysis, TypographyAnalyserOptions } from './typography/index';
export {
  deriveTypeScale,
  isOnScale,
  nearestOnScale,
  describeMeasure,
  isAuditableText,
  nodeSignature,
  styleSignature,
} from './typography/index';
export type { TypeScale } from './typography/index';
