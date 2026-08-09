/**
 * Settings — SETTINGS.md, which is authoritative. DATA_MODEL.md §4 defers to it.
 *
 * **The governing rule: anything that changes the score must be project-scoped.**
 * Otherwise two colleagues open the same file and get different grades, and the
 * number is unusable as a shared reference.
 *
 * Analysers receive {@link ProjectSettings} only. {@link UserSettings} is
 * per-machine; admitting it into `analysis/` would make analysis
 * non-deterministic across collaborators and break the determinism invariant in
 * HEALTH_SCORE.md §11.8.
 */

import type { Severity } from './core';
import type { ScanScopeKind } from './scope';

/** Bumped on any shape change. Migrations are forward-only and pure. */
export const PROJECT_SETTINGS_SCHEMA_VERSION = 1;
export const USER_SETTINGS_SCHEMA_VERSION = 1;

// ── Detection — SETTINGS.md §3 ──────────────────────────────────────────────

/**
 * `linear` accepts every multiple of `base`; `custom` accepts only the listed
 * values.
 *
 * `custom` is what mature systems should use. Real design systems rarely use a
 * pure linear scale — they use a ramp that coarsens as it grows
 * (`4, 8, 12, 16, 24, 32, 48, 64`), where `linear: 4` would wrongly accept 36,
 * 44 and 52.
 */
export type SpacingMode = 'linear' | 'custom';

export type TypeScaleSource = 'styles' | 'inferred' | 'explicit';

export interface DetectionSettings {
  readonly colour: {
    /** ΔE, CIEDE2000. 0.5–10.0. ~2.0 is the just-noticeable difference. */
    readonly similarityThreshold: number;
    /**
     * Paints below this opacity are ignored — `COLOUR_SIMILARITY.md` §2.5, §3.3.
     *
     * Added at M3: `SETTINGS.md` §3.1 and `COLOUR_SIMILARITY.md` specified it and the
     * implemented settings did not carry it. A 2%-opacity fill renders as nothing, so
     * its underlying value is arbitrary — reporting it as a duplicate colour is noise
     * about a decision nobody made.
     *
     * Distinct from the fully-transparent *node* exclusion in `IGNORE_HEURISTICS.md`
     * §9.2, which removes the node. A node at full opacity carrying a 2% fill is
     * scanned; the fill is not.
     */
    readonly ignoreAlphaBelow: number;
  };
  readonly spacing: {
    readonly mode: SpacingMode;
    /** Used by `linear` mode. */
    readonly base: number;
    /** Used by `custom` mode. */
    readonly scale: readonly number[];
    /**
     * Permits values within ±n px of a scale value. A migration aid for
     * imported files where rounding has crept in, not a steady state — and the
     * UI says so.
     */
    readonly tolerance: number;
  };
  readonly radius: { readonly scale: readonly number[] };
  readonly typography: { readonly scaleSource: TypeScaleSource };
  readonly thresholds: {
    readonly duplicateColourMinNodes: number;
    readonly hardcodedColourMinNodes: number;
    readonly maxFontFamilies: number;
    readonly maxSpacingValues: number;
    readonly overrideSprawlCount: number;
    /** Structural match, 0–1. */
    readonly componentSimilarity: number;
    /** Pixels. */
    readonly autoLayoutAlignTolerance: number;
  };
}

// ── Exclusions — SETTINGS.md §4, IGNORE_HEURISTICS.md ───────────────────────

export interface ExclusionSettings {
  readonly ignoreHiddenLayers: boolean;
  /**
   * Defaults **on** even though hidden layers are excluded: a hidden layer
   * inside a component is usually a real variant, not dead weight.
   */
  readonly scanHiddenInsideComponents: boolean;
  /** Defaults **off** — locking is not a statement about correctness. */
  readonly ignoreLockedLayers: boolean;
  readonly ignoredPageIds: readonly string[];
  readonly ignoredPagePatterns: readonly string[];
  readonly ignoreExternalInstanceInternals: boolean;
  readonly ignoreRemoteStyles: boolean;
  /** `null` means auto-detect. */
  readonly treatFileAsLibrary: boolean | null;
  readonly ignoredNamePatterns: readonly string[];
  readonly heuristics: {
    readonly enabled: boolean;
    readonly iconMaxSize: number;
    readonly iconNamePatterns: readonly string[];
    readonly illustrationNamePatterns: readonly string[];
    readonly logoNamePatterns: readonly string[];
    /** Wins over every other heuristic. */
    readonly forceIncludePatterns: readonly string[];
  };
  readonly excludeFullyTransparent: boolean;
  readonly excludeClippedOut: boolean;
  readonly excludeCoverFrame: boolean;
  readonly excludeLooseCanvasContent: boolean;
}

// ── Accessibility — SETTINGS.md §5, v1.1 ────────────────────────────────────

export interface AccessibilitySettings {
  readonly conformanceLevel: 'AA' | 'AAA';
  /** Points. 14 if bold. */
  readonly largeTextThresholdPt: number;
  readonly checkNonTextContrast: boolean;
  readonly touchTargetMinPx: number;
  readonly touchTargetContexts: readonly string[];
}

// ── Rule overrides — SETTINGS.md §6 ────────────────────────────────────────

export interface RuleOverride {
  readonly enabled: boolean;
  /** Absent means the rule's registry default. */
  readonly severity?: Severity;
}

// ── User-scoped — SETTINGS.md §7, §8, §9 ───────────────────────────────────

export interface ViewSettings {
  readonly theme: 'system' | 'light' | 'dark';
  readonly groupBy: 'rule' | 'category' | 'page' | 'severity';
  readonly sortBy: 'severity' | 'count' | 'rule';
  /** A view control. **Never** affects the score. */
  readonly minimumSeverity: Severity;
  readonly showAdvisoryRules: boolean;
}

export interface PerformanceSettings {
  /** Hard ceiling. Exceeding it stops traversal and sets `ScanStats.truncated`. */
  readonly maxNodes: number;
  /** Nodes processed between yields to the event loop. */
  readonly chunkSize: number;
  /** Wall-clock ceiling; partial results returned, marked truncated. */
  readonly scanTimeoutMs: number;
  /** Cap on stored `NodeRef`s per issue. Counts remain exact. */
  readonly maxOccurrenceDetails: number;
  /**
   * The one score-affecting user key. Resolved as a *collection* parameter — it
   * changes the snapshot rather than the interpretation of one, so `analysis/`
   * never sees it. DATA_MODEL.md §4.
   */
  readonly deepScanInstances: boolean;
}

export interface AiSettings {
  readonly enabled: boolean;
  readonly dataScope: 'aggregate' | 'issues' | 'full';
  /** ISO 8601; `null` means never consented. */
  readonly consentGrantedAt: string | null;
}

// ── The two persisted objects — SETTINGS.md §2 ─────────────────────────────

export interface ProjectSettings {
  readonly schemaVersion: number;
  readonly detection: DetectionSettings;
  readonly exclusions: ExclusionSettings;
  /** v1.1. */
  readonly accessibility: AccessibilitySettings;
  /**
   * **Sparse, not total.** SETTINGS.md §6 declares the default as "every rule
   * enabled at its registry default severity". A total
   * `Record<RuleId, RuleOverride>` cannot express that without restating all 31
   * registry severities here — a second source of truth for severity, and a
   * direct breach of the W5 requirement that no default is written twice.
   *
   * An absent entry therefore means "use the registry", and only genuine
   * overrides are stored. This also keeps the persisted object small and stops a
   * new rule from silently arriving disabled.
   */
  readonly rules: Readonly<Partial<Record<string, RuleOverride>>>;
  readonly showHeuristicFindings: boolean;
}

export interface UserSettings {
  readonly schemaVersion: number;
  readonly view: ViewSettings;
  readonly performance: PerformanceSettings;
  /** v1.2. */
  readonly ai: AiSettings;
  readonly defaultScope: ScanScopeKind;
  readonly telemetryOptIn: boolean;
}

// ── Defaults — one constant per tier, SETTINGS.md §3–§9 ────────────────────

/**
 * `as const` makes these deeply readonly, so an accidental mutation is a compile
 * error rather than a cross-run bug. `satisfies` keeps them checked against the
 * interfaces without widening the literal types.
 */
export const DEFAULT_PROJECT_SETTINGS = {
  schemaVersion: PROJECT_SETTINGS_SCHEMA_VERSION,
  detection: {
    colour: { similarityThreshold: 2.0, ignoreAlphaBelow: 0.05 },
    spacing: { mode: 'linear', base: 8, scale: [], tolerance: 0 },
    radius: { scale: [0, 2, 4, 8, 12, 16, 24] },
    typography: { scaleSource: 'styles' },
    thresholds: {
      duplicateColourMinNodes: 3,
      hardcodedColourMinNodes: 2,
      maxFontFamilies: 3,
      maxSpacingValues: 12,
      overrideSprawlCount: 5,
      componentSimilarity: 0.85,
      autoLayoutAlignTolerance: 2,
    },
  },
  exclusions: {
    ignoreHiddenLayers: true,
    scanHiddenInsideComponents: true,
    ignoreLockedLayers: false,
    ignoredPageIds: [],
    ignoredPagePatterns: [],
    ignoreExternalInstanceInternals: true,
    ignoreRemoteStyles: false,
    treatFileAsLibrary: null,
    ignoredNamePatterns: [],
    heuristics: {
      enabled: true,
      iconMaxSize: 64,
      iconNamePatterns: ['icon/*', 'icons/*', 'ic-*', '*icon*'],
      illustrationNamePatterns: ['illustration*', '*illo*', 'graphic/*', 'spot/*', 'art/*'],
      logoNamePatterns: ['logo*', '*logo*', 'wordmark*', 'brandmark*'],
      forceIncludePatterns: [],
    },
    excludeFullyTransparent: true,
    excludeClippedOut: true,
    excludeCoverFrame: true,
    excludeLooseCanvasContent: false,
  },
  accessibility: {
    conformanceLevel: 'AA',
    largeTextThresholdPt: 18,
    checkNonTextContrast: true,
    touchTargetMinPx: 44,
    touchTargetContexts: ['mobile'],
  },
  rules: {},
  showHeuristicFindings: false,
} as const satisfies ProjectSettings;

export const DEFAULT_USER_SETTINGS = {
  schemaVersion: USER_SETTINGS_SCHEMA_VERSION,
  view: {
    theme: 'system',
    groupBy: 'rule',
    sortBy: 'severity',
    minimumSeverity: 'low',
    showAdvisoryRules: true,
  },
  performance: {
    maxNodes: 250_000,
    chunkSize: 2_000,
    scanTimeoutMs: 120_000,
    maxOccurrenceDetails: 500,
    deepScanInstances: false,
  },
  ai: { enabled: false, dataScope: 'aggregate', consentGrantedAt: null },
  defaultScope: 'page',
  telemetryOptIn: false,
} as const satisfies UserSettings;
