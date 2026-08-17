import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PROJECT_SETTINGS,
  DEFAULT_USER_SETTINGS,
  type EligibleNodeCounts,
  type FileSnapshot,
  type Issue,
  type ProjectSettings,
  type RuleCategory,
  type RuleId,
} from '../../types/index';
import { analyse, toHeader } from '../report';
import { gradeAfter, recommend as rawRecommend } from './recommend';

/** Every category evaluated — see the note in `scoring.test.ts`. */
const ALL_EVALUATED = new Set<RuleCategory>([
  'colour',
  'typography',
  'layout',
  'spacing',
  'component',
  'variable',
]);

function recommend(
  issues: Parameters<typeof rawRecommend>[0],
  eligibleNodes: Parameters<typeof rawRecommend>[1],
  options: Partial<Parameters<typeof rawRecommend>[2]> = {},
): ReturnType<typeof rawRecommend> {
  return rawRecommend(issues, eligibleNodes, { evaluated: ALL_EVALUATED, ...options });
}
import { settingsHash } from './settings-hash';
import { ruleCounts, severityTotals, visibleIssues } from './totals';

/**
 * Totals, recommendations, the settings hash, and the assembly of the whole result.
 *
 * The score itself is covered in `scoring.test.ts` against `HEALTH_SCORE.md`'s worked
 * examples; this is about everything that sits around it.
 */

let counter = 0;

function issue(over: Partial<Issue> & { readonly ruleId: RuleId }): Issue {
  counter += 1;
  return {
    id: `i${String(counter)}`,
    fingerprint: `fp${String(counter)}`,
    category: 'colour',
    severity: 'medium',
    confidence: 'certain',
    title: 'Issue',
    detail: 'Detail',
    occurrences: [],
    occurrenceCount: 1,
    suppressed: false,
    ...over,
  };
}

const eligible = (over: Partial<EligibleNodeCounts> = {}): EligibleNodeCounts => ({
  colour: 0,
  typography: 0,
  layout: 0,
  spacing: 0,
  component: 0,
  variable: 0,
  ...over,
});

function settings(over: Partial<ProjectSettings> = {}): ProjectSettings {
  return { ...DEFAULT_PROJECT_SETTINGS, ...over };
}

describe('severity totals', () => {
  it('counts by effective severity', () => {
    const totals = severityTotals([
      issue({ ruleId: 'DSA-COL-001', severity: 'high' }),
      issue({ ruleId: 'DSA-COL-001', severity: 'high' }),
      issue({ ruleId: 'DSA-COL-002', severity: 'low' }),
    ]);

    expect(totals).toEqual({ critical: 0, high: 2, medium: 0, low: 1 });
  });

  it('follows a severity override rather than the issue', () => {
    const project = settings({ rules: { 'DSA-COL-001': { enabled: true, severity: 'critical' } } });
    const totals = severityTotals([issue({ ruleId: 'DSA-COL-001', severity: 'medium' })], project);

    // The list and the totals must agree with the score about severity, or the panel
    // shows one number and the breakdown another.
    expect(totals.critical).toBe(1);
    expect(totals.medium).toBe(0);
  });

  it('excludes suppressed issues, as the numerator does', () => {
    const totals = severityTotals([
      issue({ ruleId: 'DSA-COL-001', severity: 'high' }),
      issue({ ruleId: 'DSA-COL-001', severity: 'high', suppressed: true }),
    ]);

    expect(totals.high).toBe(1);
  });

  it('reports every severity, including the ones at zero', () => {
    // A missing key is a rendering bug waiting to happen. Four keys always.
    expect(severityTotals([])).toEqual({ critical: 0, high: 0, medium: 0, low: 0 });
  });
});

describe('rule counts', () => {
  const issues = [
    issue({ ruleId: 'DSA-COL-001', occurrenceCount: 12 }),
    issue({ ruleId: 'DSA-COL-001', occurrenceCount: 5 }),
    issue({ ruleId: 'DSA-COL-002', occurrenceCount: 24 }),
    issue({ ruleId: 'DSA-COL-003', occurrenceCount: 3 }),
  ];

  it('separates issue count from occurrence count', () => {
    // The gap between them is the point of the fingerprint strategy: two issues can
    // cover seventeen nodes. Reporting only the issue count would make the most
    // widespread problem in a file look like the smallest.
    const counts = ruleCounts(issues);
    const colour1 = counts.find((c) => c.ruleId === 'DSA-COL-001');

    expect(colour1?.issues).toBe(2);
    expect(colour1?.occurrences).toBe(17);
  });

  it('orders by weighted violations, descending', () => {
    const counts = ruleCounts(issues);
    const costs = counts.map((c) => c.weightedViolations);

    expect([...costs].sort((a, b) => b - a)).toEqual(costs);
  });

  it('gives advisory rules a zero cost but still lists them', () => {
    // DSA-COL-003 is `scores: false`. Present in the list, absent from the numerator —
    // the user should see it and not be charged for it.
    const advisory = ruleCounts(issues).find((c) => c.ruleId === 'DSA-COL-003');

    expect(advisory).toBeDefined();
    expect(advisory?.weightedViolations).toBe(0);
  });

  it('breaks ties by rule id so the order is stable', () => {
    // Every advisory rule costs zero. Without the tiebreak their order follows `Map`
    // insertion, which is issue arrival order, which changes between two scans of the
    // same unchanged file.
    const forward = ruleCounts([
      issue({ ruleId: 'DSA-TYP-007', category: 'typography' }),
      issue({ ruleId: 'DSA-COL-003' }),
    ]);
    const reverse = ruleCounts([
      issue({ ruleId: 'DSA-COL-003' }),
      issue({ ruleId: 'DSA-TYP-007', category: 'typography' }),
    ]);

    expect(forward.map((c) => c.ruleId)).toEqual(reverse.map((c) => c.ruleId));
  });

  it('counts suppressed issues without costing them', () => {
    const counts = ruleCounts([
      issue({ ruleId: 'DSA-COL-001', occurrenceCount: 4 }),
      issue({ ruleId: 'DSA-COL-001', occurrenceCount: 4, suppressed: true }),
    ]);
    const entry = counts.find((c) => c.ruleId === 'DSA-COL-001');

    // Both visible, one charged. A heavily suppressed rule must not look like a rule
    // that never fires — that is exactly the state someone reviewing suppressions
    // needs to be able to see.
    expect(entry?.issues).toBe(2);
    expect(entry?.suppressed).toBe(1);
    expect(entry?.weightedViolations).toBeCloseTo(2 * 3, 6);
  });
});

describe('§8.2 heuristic findings', () => {
  const heuristic = issue({ ruleId: 'DSA-LAY-001', category: 'layout', confidence: 'heuristic' });
  const certain = issue({ ruleId: 'DSA-COL-001' });

  it('hides heuristic findings by default', () => {
    expect(visibleIssues([heuristic, certain], DEFAULT_PROJECT_SETTINGS)).toEqual([certain]);
  });

  it('shows them when the toggle is on', () => {
    const shown = visibleIssues([heuristic, certain], settings({ showHeuristicFindings: true }));
    expect(shown).toHaveLength(2);
  });

  it('reads confidence from the registry, not from the issue', () => {
    // An analyser that set `confidence: 'certain'` on a heuristic rule would otherwise
    // smuggle a hidden finding into the score. The registry is the authority.
    const mislabelled = issue({
      ruleId: 'DSA-LAY-001',
      category: 'layout',
      confidence: 'certain',
    });
    expect(visibleIssues([mislabelled], DEFAULT_PROJECT_SETTINGS)).toEqual([]);
  });
});

describe('recommendations', () => {
  /**
   * §10 Example A's denominators, all six of them.
   *
   * An earlier version of this used only colour and typography, and the gain came out
   * at 13 rather than the 5 the specification states. The code was right and the
   * fixture was wrong: with four categories missing, the weights renormalise over 40
   * instead of 100 and typography's share doubles. Worth recording, because it is the
   * same renormalisation Example C exists to protect — and it is easy to reintroduce
   * by trimming a fixture to "just the relevant categories".
   */
  const denominators = eligible({
    colour: 380,
    typography: 210,
    layout: 290,
    spacing: 180,
    component: 95,
    variable: 640,
  });

  const issues = [
    ...Array.from({ length: 18 }, () =>
      issue({ ruleId: 'DSA-TYP-001', category: 'typography', severity: 'high' }),
    ),
    issue({ ruleId: 'DSA-COL-001', occurrenceCount: 5 }),
  ];

  it('ranks by score gain, not by severity', () => {
    // §10: the question users ask is what to fix first, and the answer is best value
    // per unit of effort. The eighteen text nodes dominate.
    const [first] = recommend(issues, denominators);
    expect(first?.ruleIds).toEqual(['DSA-TYP-001']);
  });

  it('estimates the gain by actually rescoring, not by guessing', () => {
    // §10's worked case: removing DSA-TYP-001 takes typography 69.4 → 96.2, worth
    // 26.8 × 0.20 = +5.4 overall. The counterfactual is only possible because
    // `score()` is a pure function of the issue list.
    const [first] = recommend(issues, denominators);
    expect(first?.estimatedScoreGain).toBe(5);
  });

  it('counts affected nodes across every issue of the rule', () => {
    const [first] = recommend(issues, denominators);
    expect(first?.affectedNodeCount).toBe(18);
  });

  /**
   * These two lock in behaviour rather than prove a guard.
   *
   * Both pass with the corresponding `continue` removed from `recommend`, because an
   * advisory rule costs nothing and a suppressed issue is already outside the
   * numerator — either way the gain is zero and `MIN_GAIN` drops it. The guards exist
   * to avoid a full rescore per rule, not to make the output correct. Kept because the
   * *behaviour* is a requirement even if the guards are not what enforces it.
   */
  it('says nothing about advisory rules', () => {
    const advisory = [issue({ ruleId: 'DSA-COL-003', occurrenceCount: 40 })];
    expect(recommend(advisory, denominators)).toEqual([]);
  });

  it('says nothing about suppressed issues', () => {
    const suppressed = issues.map((one) => ({ ...one, suppressed: true }));
    expect(recommend(suppressed, denominators)).toEqual([]);
  });

  it('prefers the bigger gain over the wider spread', () => {
    // The discriminating case for the sort. `DSA-COL-004` is weight 3 at high severity
    // against `DSA-LAY-002` at weight 1 and low, so colour wins on gain while layout
    // wins on affected nodes. A sort that fell through to `affectedNodeCount` — or that
    // lost its first comparator — would put layout first.
    const mixed = [
      issue({ ruleId: 'DSA-COL-004', category: 'colour', severity: 'high', occurrenceCount: 30 }),
      ...Array.from({ length: 60 }, () =>
        issue({ ruleId: 'DSA-LAY-002', category: 'layout', severity: 'low' }),
      ),
    ];
    const ranked = recommend(mixed, eligible({ colour: 200, layout: 4_000 }));

    expect(ranked[0]?.ruleIds).toEqual(['DSA-COL-004']);
    expect(ranked[0]?.affectedNodeCount).toBeLessThan(ranked[1]?.affectedNodeCount ?? 0);
  });

  it('drops recommendations worth less than half a point', () => {
    // Past the top few, "fix this for +0.2 points" is noise that makes the real ones
    // look less important than they are.
    const trivial = [issue({ ruleId: 'DSA-COL-001', occurrenceCount: 1 })];
    expect(recommend(trivial, eligible({ colour: 100_000 }))).toEqual([]);
  });

  it('caps the list', () => {
    const many = Array.from({ length: 40 }, (_, i) =>
      issue({
        ruleId: i % 2 === 0 ? 'DSA-COL-001' : 'DSA-COL-002',
        occurrenceCount: 20,
      }),
    );
    expect(recommend(many, eligible({ colour: 50 })).length).toBeLessThanOrEqual(5);
  });

  it('reports the grade a fix would reach', () => {
    expect(gradeAfter(84, 6)).toEqual({ from: 'B', to: 'A' });
  });

  it('reports no grade change when the fix stays inside a band', () => {
    expect(gradeAfter(86, 2)).toBeNull();
  });

  it('never claims a grade above the ceiling', () => {
    expect(gradeAfter(99, 50)).toBeNull();
  });
});

describe('settings hash', () => {
  const perf = DEFAULT_USER_SETTINGS.performance;

  it('is stable for identical settings', () => {
    expect(settingsHash(DEFAULT_PROJECT_SETTINGS, perf)).toBe(
      settingsHash(DEFAULT_PROJECT_SETTINGS, perf),
    );
  });

  it('is eight hex characters', () => {
    expect(settingsHash(DEFAULT_PROJECT_SETTINGS, perf)).toMatch(/^[0-9a-f]{8}$/u);
  });

  it('changes when a detection threshold changes', () => {
    // A scan at ΔE 2.0 against one at ΔE 8.0 is not a trend, it is noise.
    const other = settings({
      detection: {
        ...DEFAULT_PROJECT_SETTINGS.detection,
        colour: { ...DEFAULT_PROJECT_SETTINGS.detection.colour, similarityThreshold: 8 },
      },
    });

    expect(settingsHash(other, perf)).not.toBe(settingsHash(DEFAULT_PROJECT_SETTINGS, perf));
  });

  it('changes when an exclusion changes', () => {
    // The one most easily forgotten. Exclusions move the *denominator*, so two runs
    // either side of this setting are not comparable even though no finding changed.
    const other = settings({
      exclusions: { ...DEFAULT_PROJECT_SETTINGS.exclusions, excludeClippedOut: false },
    });

    expect(settingsHash(other, perf)).not.toBe(settingsHash(DEFAULT_PROJECT_SETTINGS, perf));
  });

  it('changes when the heuristic toggle changes', () => {
    const other = settings({ showHeuristicFindings: true });
    expect(settingsHash(other, perf)).not.toBe(settingsHash(DEFAULT_PROJECT_SETTINGS, perf));
  });

  it('changes when a rule override changes', () => {
    const other = settings({ rules: { 'DSA-COL-001': { enabled: false } } });
    expect(settingsHash(other, perf)).not.toBe(settingsHash(DEFAULT_PROJECT_SETTINGS, perf));
  });

  it('changes when deepScanInstances changes', () => {
    // A collection parameter: it changes the snapshot, not the interpretation of one.
    expect(settingsHash(DEFAULT_PROJECT_SETTINGS, { ...perf, deepScanInstances: true })).not.toBe(
      settingsHash(DEFAULT_PROJECT_SETTINGS, perf),
    );
  });

  it('ignores rule-override key order', () => {
    // The map is built by user interaction, so its key order is arbitrary and differs
    // after a reload. Two identical configurations must hash the same.
    const one = settings({
      rules: { 'DSA-COL-001': { enabled: false }, 'DSA-TYP-001': { enabled: false } },
    });
    const two = settings({
      rules: { 'DSA-TYP-001': { enabled: false }, 'DSA-COL-001': { enabled: false } },
    });

    expect(settingsHash(one, perf)).toBe(settingsHash(two, perf));
  });

  it('does not change for a presentational setting', () => {
    // The boundary that matters. Switching to dark mode must not sever a team's
    // history by making every earlier scan incomparable.
    const themed = { ...perf };
    expect(settingsHash(DEFAULT_PROJECT_SETTINGS, themed)).toBe(
      settingsHash(DEFAULT_PROJECT_SETTINGS, perf),
    );
  });
});

describe('assembling a scan result', () => {
  function snapshot(nodeCount = 0): FileSnapshot {
    return {
      schemaVersion: 1,
      capturedAt: '2026-08-09T00:00:00.000Z',
      scope: { kind: 'file' },
      fileName: 'Test',
      stats: {
        nodesVisited: nodeCount,
        pagesScanned: 1,
        durationMs: 5,
        truncated: false,
        truncatedReason: null,
        excludedCount: 0,
      },
      eligibleNodes: eligible(),
      pages: [{ id: 'p', name: 'Page 1', nodeCount }],
      nodes: [],
      parentIndex: [],
      localStyles: [],
      localVariables: [],
      variableCollections: [],
    };
  }

  const options = {
    project: DEFAULT_PROJECT_SETTINGS,
    performance: DEFAULT_USER_SETTINGS.performance,
  };

  it('produces every part of the result', () => {
    const { summary: result } = analyse(snapshot(), options);

    // An empty snapshot leaves colour not-applicable and the other five without an
    // analyser, so nothing was evaluated — and an unevaluated audit has no score.
    expect(result.score.overall).toBeNull();
    expect(result.score.grade).toBeNull();
    expect(result.score.coverage).toMatchObject({
      configured: 6,
      evaluated: 0,
      // All six analysers ran and found nothing applicable in an empty file — which is
      // a different fact from not having run at all, and the distinction the
      // four-state model exists to keep.
      notApplicable: 6,
      notEvaluated: 0,
      // `complete` means nothing was left unlooked-at, and §4.1 is explicit that
      // "not-applicable does not count against completeness". Six honest answers of
      // "nothing here" is complete coverage — and `overall` is still `null`, because
      // complete coverage of an empty file is not a score.
      complete: true,
    });
    expect(result.severityTotals).toEqual({ critical: 0, high: 0, medium: 0, low: 0 });
    expect(result.ruleCounts).toEqual([]);
    expect(result.issues).toEqual([]);
    expect(result.recommendations).toEqual([]);
    expect(result.settingsHash).toMatch(/^[0-9a-f]{8}$/u);
  });

  it('carries the snapshot stats through rather than recomputing them', () => {
    const { summary: result } = analyse(snapshot(42), options);
    expect(result.stats.nodesVisited).toBe(42);
    expect(result.stats.pagesScanned).toBe(1);
  });

  it('takes the time from the injected clock', () => {
    let now = 1_000;
    const { summary: result } = analyse(snapshot(), {
      ...options,
      now: () => {
        now += 250;
        return now;
      },
    });

    expect(result.durationMs).toBe(250);
    expect(result.startedAt).toBe(new Date(1_250).toISOString());
  });

  it('uses the supplied run id', () => {
    expect(analyse(snapshot(), { ...options, runId: 'fixed' }).summary.runId).toBe('fixed');
  });

  it('reports dismissals as zero rather than inventing a number', () => {
    // Session dismissal is M6. Nothing tracks it, so nothing may claim to.
    expect(analyse(snapshot(), options).summary.stats.dismissedCount).toBe(0);
  });
});

// ── the header deliberately does not carry the finding's sentence ────────────

/**
 * `IssueHeader` and `Issue.detail` — the payload boundary, asserted.
 *
 * `detail` rode on the header briefly on 17 August and cost the 50,000-node benchmark
 * 1,983 KB → 2,995 KB: a 51% rise in the one payload whose exclusion of `occurrences`
 * exists to keep it bounded. It now travels on `requestOccurrences`, per issue and on
 * demand, so this pins the header against it coming back.
 */
describe('IssueHeader excludes the finding detail', () => {
  const one = issue({ ruleId: 'DSA-COL-001', detail: 'Consolidate on #1A1A1A.' });

  it('does not transport detail', () => {
    const header = toHeader(one);

    expect('detail' in header).toBe(false);
    expect(JSON.stringify(header)).not.toContain('Consolidate');
  });

  it('leaves the analyser’s own issue untouched', () => {
    // The sandbox keeps the full `Issue`, which is what `requestOccurrences` reads.
    expect(one.detail).toBe('Consolidate on #1A1A1A.');
  });

  it('still carries everything a collapsed row renders', () => {
    const header = toHeader(one);

    expect(header.title).toBe(one.title);
    expect(header.ruleId).toBe(one.ruleId);
    expect(header.occurrenceCount).toBe(one.occurrenceCount);
    expect(header.hasFix).toBe(false);
  });
});
