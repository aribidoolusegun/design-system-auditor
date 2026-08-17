/**
 * Shared type vocabulary — DATA_MODEL.md.
 *
 * Single barrel, per M1_PLAN.md W5. Everything here must be structured-clone
 * safe: no classes, no functions, no `Date`, no `Map`/`Set` in persisted shapes.
 * DATA_MODEL.md §1.
 */

export type { Confidence, Fingerprint, IssueId, NodeRef, Severity } from './core';

export type { PaidFeature, Entitlements } from './entitlements';
export { FREE_ENTITLEMENTS, hasFeature } from './entitlements';

export type { BindableField, FixDescriptor, FixKind, FixPayload } from './fixes';

export type { Issue, IssueEvidence, IssueHeader } from './issue';

export type {
  AuditReport,
  AuditCoverage,
  CategoryOutcome,
  NotEvaluatedReason,
  Grade,
  HealthScore,
  Recommendation,
  RuleCount,
  ScanStats,
  SeverityTotals,
} from './report';
export { REPORT_SCHEMA_VERSION } from './report';

export type {
  FingerprintStrategy,
  RuleCategory,
  RuleDefinition,
  RuleId,
  ScoringPolicy,
} from './rules';
export { getRule, RULE_REGISTRY, RULES_MISSING_RATIONALE, rulesInCategory } from './rules';

export type { ScanScope, ScanScopeKind } from './scope';

export type {
  EligibilityReport,
  ExclusionReasonCode,
  ExemptionMask,
  NodeEligibility,
} from './eligibility';
export { ALL_CATEGORIES, ARTWORK_MASKS, FULLY_ELIGIBLE, FULLY_EXEMPT } from './eligibility';

export type {
  AutoLayoutSnapshot,
  BoundingBox,
  ComponentResolution,
  BoundVariablesSnapshot,
  ComponentSnapshot,
  CornerSnapshot,
  EligibleNodeCounts,
  FileSnapshot,
  InferredVariablesSnapshot,
  NodeIndex,
  NodeSnapshot,
  PageIndex,
  PageSnapshot,
  PaintKind,
  PaintSnapshot,
  RgbaSnapshot,
  SnapshotStats,
  StrokeSnapshot,
  StyleRefSnapshot,
  StyleSnapshot,
  TextStyleSnapshot,
  TextSnapshot,
  VariableAliasSnapshot,
  VariableCollectionSnapshot,
  VariableCoverageSnapshot,
  VariableSnapshot,
  VariableValueSnapshot,
} from './snapshot';
export { isVariableAlias, NO_PARENT, SNAPSHOT_SCHEMA_VERSION } from './snapshot';

export type {
  AccessibilitySettings,
  AiSettings,
  DetectionSettings,
  ExclusionSettings,
  PerformanceSettings,
  ProjectSettings,
  RuleOverride,
  SpacingMode,
  TypeScaleSource,
  UserSettings,
  ViewSettings,
} from './settings';
export {
  DEFAULT_PROJECT_SETTINGS,
  DEFAULT_USER_SETTINGS,
  PROJECT_SETTINGS_SCHEMA_VERSION,
  USER_SETTINGS_SCHEMA_VERSION,
} from './settings';

export type { EncodedSuppression, SuppressionRecord } from './suppression';
export { SUPPRESSION_SCHEMA_VERSION } from './suppression';
