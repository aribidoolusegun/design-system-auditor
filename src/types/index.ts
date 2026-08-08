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
  CategoryScore,
  Grade,
  HealthScore,
  Recommendation,
  ScanStats,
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

export type { EncodedSuppression, ExclusionReason, SuppressionRecord } from './suppression';
export { SUPPRESSION_SCHEMA_VERSION } from './suppression';
