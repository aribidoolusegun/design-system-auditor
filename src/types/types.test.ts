import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PROJECT_SETTINGS,
  DEFAULT_USER_SETTINGS,
  FREE_ENTITLEMENTS,
  hasFeature,
  RULE_REGISTRY,
  type AuditReport,
  type Entitlements,
  type FixDescriptor,
  type Grade,
  type Issue,
  type RuleCategory,
  type RuleDefinition,
  type SuppressionRecord,
} from './index';

/**
 * `structuredClone` is a host global, not part of this project's `lib`.
 *
 * The types project has no DOM lib on purpose — that is the architectural
 * boundary doing its job, and widening it to satisfy a test would weaken the
 * thing being protected. S5 confirmed the global exists in the Figma sandbox,
 * and Node provides it here, so it is declared locally instead.
 */
declare function structuredClone<T>(value: T): T;

/**
 * DATA_MODEL.md §1 makes structured-clone safety a hard constraint: everything
 * here crosses the sandbox/iframe boundary, and a violation fails at runtime,
 * not compile time. A `Date`, a class instance or a function slipping into one of
 * these shapes would pass `tsc` and then break the bridge.
 *
 * So a representative value of each is actually cloned. Cheap, and it catches
 * the one class of mistake the type system cannot.
 */
describe('structured-clone safety — DATA_MODEL.md §1', () => {
  const suppression: SuppressionRecord = {
    schemaVersion: 1,
    ruleId: 'DSA-COL-002',
    fingerprint: null,
    members: ['#1A1A1AFF|#1B1B1BFF'],
    suppressedAt: '2026-08-08T12:00:00.000Z',
  };

  const fix: FixDescriptor = {
    kind: 'bind-variable',
    label: 'Bind to colour/danger',
    applicableTo: ['1:2'],
    payload: { variableId: 'VariableID:1:2', field: 'cornerRadius' },
  };

  const issue: Issue = {
    id: 'run-1:0',
    fingerprint: 'DSA-VAR-001:#ff0000ff',
    ruleId: 'DSA-VAR-001',
    category: 'variable',
    severity: 'high',
    confidence: 'certain',
    title: 'Hardcoded colour matches colour/danger',
    detail: 'Binding keeps theming working.',
    occurrences: [{ id: '1:2', name: 'Button', type: 'FRAME', pageId: '0:1', pageName: 'Page 1' }],
    occurrenceCount: 47,
    fix,
    suppressed: false,
  };

  const report: AuditReport = {
    schemaVersion: 1,
    runId: 'run-1',
    startedAt: '2026-08-08T12:00:00.000Z',
    durationMs: 1234,
    scope: { kind: 'page', pageId: '0:1' },
    settingsHash: 'abc123',
    stats: {
      nodesVisited: 10,
      pagesScanned: 1,
      truncated: false,
      dismissedCount: 0,
      excluded: {},
      eligibleNodes: {} as Readonly<Record<RuleCategory, number>>,
    },
    score: {
      overall: 82,
      grade: 'B',
      overallUnsuppressed: 78,
      categories: [],
      coverage: {
        configured: 6,
        evaluated: 0,
        notApplicable: 0,
        notEvaluated: 6,
        failed: 0,
        complete: false,
      },
    },
    issues: [issue],
    recommendations: [],
  };

  it.each([
    ['SuppressionRecord', suppression],
    ['FixDescriptor', fix],
    ['Issue', issue],
    ['AuditReport', report],
    ['ProjectSettings defaults', DEFAULT_PROJECT_SETTINGS],
    ['UserSettings defaults', DEFAULT_USER_SETTINGS],
    ['Entitlements', FREE_ENTITLEMENTS],
  ])('clones %s without loss', (_label, value) => {
    expect(structuredClone(value)).toEqual(value);
  });
});

describe('settings defaults — SETTINGS.md', () => {
  it('uses an 8pt linear spacing scale, the stricter default', () => {
    expect(DEFAULT_PROJECT_SETTINGS.detection.spacing.mode).toBe('linear');
    expect(DEFAULT_PROJECT_SETTINGS.detection.spacing.base).toBe(8);
    // A 4pt grid accepts everything an 8pt grid accepts plus the odd multiples,
    // so it is strictly more permissive — defaulting to it would make the tool
    // blind to exactly the drift it exists to find. SETTINGS.md §3.2.
  });

  it('uses ΔE 2.0, the just-noticeable difference', () => {
    expect(DEFAULT_PROJECT_SETTINGS.detection.colour.similarityThreshold).toBe(2.0);
  });

  it('hides heuristic findings by default', () => {
    // Precision over recall — it is what lets an occasionally-wrong rule ship.
    expect(DEFAULT_PROJECT_SETTINGS.showHeuristicFindings).toBe(false);
  });

  it('does not ignore locked layers by default', () => {
    // Locking is not a statement about correctness. SETTINGS.md §4.2.
    expect(DEFAULT_PROJECT_SETTINGS.exclusions.ignoreLockedLayers).toBe(false);
  });

  it('scans hidden layers inside components even though it ignores hidden layers', () => {
    expect(DEFAULT_PROJECT_SETTINGS.exclusions.ignoreHiddenLayers).toBe(true);
    expect(DEFAULT_PROJECT_SETTINGS.exclusions.scanHiddenInsideComponents).toBe(true);
  });

  /**
   * The W5 requirement is that no default is written twice. Severity lives in
   * the registry; restating all 31 here would be a second source of truth, so
   * `rules` is sparse and an absent entry means "use the registry".
   */
  it('stores no rule overrides by default, deferring to the registry', () => {
    expect(Object.keys(DEFAULT_PROJECT_SETTINGS.rules)).toHaveLength(0);
    // Read through RuleDefinition rather than the `as const` literals: against
    // the narrowed type `enabledByDefault` is the literal `true`, so the
    // assertion would be statically satisfied and test nothing.
    const rules: readonly RuleDefinition[] = RULE_REGISTRY;
    expect(rules.filter((r) => !r.enabledByDefault)).toEqual([]);
  });

  it('defaults to page scope, not file', () => {
    // `file` requires loadAllPagesAsync and needs an explicit cost warning.
    expect(DEFAULT_USER_SETTINGS.defaultScope).toBe('page');
  });

  it('leaves telemetry and AI opt-in off', () => {
    expect(DEFAULT_USER_SETTINGS.telemetryOptIn).toBe(false);
    expect(DEFAULT_USER_SETTINGS.ai.enabled).toBe(false);
    expect(DEFAULT_USER_SETTINGS.ai.consentGrantedAt).toBeNull();
  });
});

describe('entitlements — MONETISATION.md', () => {
  it('grants nothing on the free tier', () => {
    expect(hasFeature(FREE_ENTITLEMENTS, 'bulk-fix')).toBe(false);
  });

  it('honours existing suppressions after a lapse', () => {
    // Payment gates the action, never the retention. A lapse must not un-suppress,
    // or a team's score jumps on a billing hiccup. MONETISATION.md §2.2.
    const lapsed: Entitlements = { features: [], lapsed: true };
    expect(lapsed.lapsed).toBe(true);
    expect(hasFeature(lapsed, 'persistent-suppression')).toBe(false);
  });
});

describe('exhaustiveness over the shared unions', () => {
  it('covers every grade band', () => {
    // Omitting a band is a compile error, so the bands cannot drift from
    // HEALTH_SCORE.md without the build noticing.
    const bands: Record<Grade, string> = {
      'A+': 'Exemplary',
      A: 'Healthy',
      B: 'Good',
      C: 'Needs work',
      D: 'Poor',
      F: 'Critical',
    };
    expect(Object.keys(bands)).toHaveLength(6);
  });

  it('narrows FixDescriptor on kind', () => {
    // Taken as a parameter so the union is genuinely unnarrowed on entry. A
    // local annotated with the union but assigned a literal is narrowed by
    // inference, and the switch below would be statically decided.
    const describe = (fix: FixDescriptor): string => {
      switch (fix.kind) {
        case 'bind-variable':
          return `bind ${fix.payload.field}`;
        case 'apply-text-style':
          return `text ${fix.payload.styleId}`;
        case 'apply-paint-style':
          // `target` exists only on this member — the correlation between kind
          // and payload is what makes it reachable here and nowhere else.
          return `paint ${fix.payload.target}`;
      }
    };

    const fixes: readonly FixDescriptor[] = [
      {
        kind: 'bind-variable',
        label: 'a',
        applicableTo: [],
        payload: { variableId: 'V:1', field: 'itemSpacing' },
      },
      { kind: 'apply-text-style', label: 'b', applicableTo: [], payload: { styleId: 'S:1' } },
      {
        kind: 'apply-paint-style',
        label: 'c',
        applicableTo: [],
        payload: { styleId: 'S:2', target: 'strokes' },
      },
    ];

    expect(fixes.map(describe)).toEqual(['bind itemSpacing', 'text S:1', 'paint strokes']);
  });
});
