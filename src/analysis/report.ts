/**
 * Snapshot + analysers → `ScanSummary` — `DATA_MODEL.md` §6, §8.
 *
 * The one place that knows how a scan result is assembled. Analysers stay independent
 * of each other and of the score: each takes a snapshot and returns issues, and knows
 * nothing about weights, grades or the payload shape. Adding typography at M5 is a new
 * entry in {@link ANALYSERS} and nothing else.
 *
 * **This emits the summary payload, not the full report.** `DATA_MODEL.md` §8 is
 * explicit that `AuditReport` is the *logical* report and is not what crosses the
 * process boundary: eight thousand issues averaging twelve occurrences is ~96,000
 * `NodeRef`s and roughly 12 MB, and structured-cloning that blocks both processes on
 * precisely the files where the user has already waited longest. So issues cross as
 * headers, and full occurrence arrays are fetched on demand through
 * `requestOccurrences`.
 */

import type {
  EligibilityReport,
  FileSnapshot,
  Issue,
  IssueHeader,
  ProjectSettings,
  RuleCategory,
  ScanStats,
  UserSettings,
} from '../types/index';
import { analyseColour } from './colour/index';
import { analyseComponent } from './component/index';
import { analyseVariable } from './variable/index';
import { analyseLayout } from './layout/index';
import { analyseSpacing } from './spacing/index';
import { analyseTypography } from './typography/index';
import { runExclusionPipeline } from './exclusions/pipeline';
import { recommend } from './scoring/recommend';
import { score } from './scoring/score';
import { settingsHash } from './scoring/settings-hash';
import { ruleCounts, severityTotals, visibleIssues } from './scoring/totals';

/** What every analyser is handed. Deliberately identical across categories. */
export interface AnalyserInput {
  readonly snapshot: FileSnapshot;
  readonly project: ProjectSettings;
  readonly performance: UserSettings['performance'];
  readonly eligibility: EligibilityReport;
}

/**
 * Every analyser, in category order.
 *
 * One entry per category. Typography, spacing, layout, component and variable arrive
 * at M5 as four more entries — the list is the extension point, and nothing else in
 * this file changes when they land.
 */
interface Analyser {
  readonly name: string;
  /**
   * The categories this analyser is responsible for.
   *
   * **The single source of truth for coverage.** The scorer asks which categories ran;
   * the UI reads the answer off the report. Nothing maintains a second list — a
   * hard-coded UI guess at analyser availability is how the two drift, and the drift
   * is invisible until a category quietly reports a score nobody computed.
   */
  readonly categories: readonly RuleCategory[];
  readonly run: (input: AnalyserInput) => readonly Issue[];
}

const ANALYSERS: readonly Analyser[] = [
  {
    name: 'colour',
    categories: ['colour'],
    run: (input) =>
      analyseColour(input.snapshot, {
        project: input.project,
        performance: input.performance,
        eligibility: input.eligibility,
      }).issues,
  },
  {
    name: 'typography',
    categories: ['typography'],
    run: (input) =>
      analyseTypography(input.snapshot, {
        project: input.project,
        performance: input.performance,
        eligibility: input.eligibility,
      }).issues,
  },
  {
    name: 'spacing',
    categories: ['spacing'],
    run: (input) =>
      analyseSpacing(input.snapshot, {
        project: input.project,
        performance: input.performance,
        eligibility: input.eligibility,
      }).issues,
  },
  {
    name: 'layout',
    categories: ['layout'],
    run: (input) =>
      analyseLayout(input.snapshot, {
        project: input.project,
        performance: input.performance,
        eligibility: input.eligibility,
      }).issues,
  },
  {
    name: 'component',
    categories: ['component'],
    run: (input) =>
      analyseComponent(input.snapshot, {
        project: input.project,
        performance: input.performance,
        eligibility: input.eligibility,
      }).issues,
  },
  {
    name: 'variable',
    categories: ['variable'],
    run: (input) =>
      analyseVariable(input.snapshot, {
        project: input.project,
        performance: input.performance,
        eligibility: input.eligibility,
      }).issues,
  },
];

/**
 * What an analyser that threw leaves behind.
 *
 * Surfaced rather than swallowed: a category that produced nothing because it crashed
 * is a different fact from a category that produced nothing because the file is clean,
 * and `HEALTH_SCORE.md` §4.1 already distinguishes "not applicable" from "scored zero".
 */
export interface AnalyserFailure {
  readonly analyser: string;
  readonly message: string;
}

/**
 * The summary payload — everything except the occurrence arrays.
 *
 * Named separately from `ScanSummary` in the protocol so `analysis/` does not import
 * from `bridge/`. The boundary is enforced by ESLint and by the TypeScript project
 * references; this shape is structurally identical and the bridge accepts it.
 */
/**
 * `DATA_MODEL.md` §8's two-part strategy, made explicit in the type — M4.
 *
 * `summary` is what crosses the bridge: headers only, bounded. `issues` stays in the
 * sandbox and is paged through `requestOccurrences` when the detail panel needs the
 * layers behind a finding.
 *
 * Split at M4 because the UI made the distinction real. Before there was a detail
 * panel, nothing needed the occurrence arrays after scoring, so `analyse` returned
 * only the payload — which quietly made §8 part 2 unimplementable without a rescan.
 */
export interface ScanResult {
  readonly summary: ScanSummary;
  /** Full issues, occurrence arrays included. Never sent whole. */
  readonly issues: readonly Issue[];
  /** Empty on a clean run. Non-empty means a category is missing, not passing. */
  readonly failures: readonly AnalyserFailure[];
}

export interface ScanSummary {
  readonly runId: string;
  readonly startedAt: string;
  readonly durationMs: number;
  readonly scope: FileSnapshot['scope'];
  readonly settingsHash: string;
  readonly stats: ScanStats;
  readonly score: ReturnType<typeof score>;
  readonly issues: readonly IssueHeader[];
  readonly recommendations: ReturnType<typeof recommend>;
  readonly severityTotals: ReturnType<typeof severityTotals>;
  readonly ruleCounts: ReturnType<typeof ruleCounts>;
}

export interface AnalyseOptions {
  readonly project: ProjectSettings;
  readonly performance: UserSettings['performance'];
  /** Injected so a test does not depend on the wall clock. */
  readonly now?: () => number;
  readonly runId?: string;
  /** Reuses the pipeline result the caller already computed, if it has one. */
  readonly eligibility?: EligibilityReport;
}

/**
 * `IssueHeader` — exactly what a collapsed list row renders, and nothing more.
 *
 * `occurrenceCount` is carried and `occurrences` is not, which is the whole point:
 * the count is a single integer and is always exact, while the array is what makes the
 * payload unbounded. `DATA_MODEL.md` §3.3.
 *
 * **`detail` is not carried either, for the same reason.** It rode here briefly on 17
 * August and cost the 50,000-node benchmark 1,983 KB → 2,995 KB — a 51% rise for a
 * sentence the panel reads one issue at a time. It now travels on
 * `requestOccurrences`, which is per-issue, on demand, and already awaited when the
 * panel opens.
 */
export function toHeader(issue: Issue): IssueHeader {
  return {
    id: issue.id,
    fingerprint: issue.fingerprint,
    ruleId: issue.ruleId,
    category: issue.category,
    severity: issue.severity,
    confidence: issue.confidence,
    suppressed: issue.suppressed,
    title: issue.title,
    occurrenceCount: issue.occurrenceCount,
    // One example, for the collapsed row. Absent only if a rule produced an issue with
    // no occurrences at all, which no rule does — but a `?? null` here would be a lie
    // about the type, so the issue is dropped from the header list instead.
    representative: issue.occurrences[0] ?? {
      id: '',
      name: '',
      type: '',
      pageId: '',
      pageName: '',
    },
    hasFix: issue.fix !== undefined,
  };
}

/**
 * Runs every analyser and assembles the result.
 *
 * The order is fixed and each step depends on the last: exclusions decide eligibility,
 * eligibility feeds the analysers *and* the denominators, the issue list feeds the
 * score, and the score feeds the recommendations. Nothing here can be reordered
 * without the numerator and denominator describing different populations.
 */
export function analyse(snapshot: FileSnapshot, options: AnalyseOptions): ScanResult {
  const now = options.now ?? Date.now;
  const startedAt = now();

  const eligibility = options.eligibility ?? runExclusionPipeline(snapshot, options.project);

  const input: AnalyserInput = {
    snapshot,
    project: options.project,
    performance: options.performance,
    eligibility,
  };

  const produced: Issue[] = [];
  const failures: AnalyserFailure[] = [];
  const evaluated = new Set<RuleCategory>();
  const failedCategories = new Set<RuleCategory>();

  // **One boundary, at the analyser.** Not per rule, and certainly not per line: a
  // narrower boundary would hide a programming error inside a rule, and a wider one
  // would lose every category to a single bad node. This is the seam where "colour
  // failed" is still a useful sentence.
  for (const analyser of ANALYSERS) {
    try {
      produced.push(...analyser.run(input));
      for (const category of analyser.categories) evaluated.add(category);
    } catch (thrown) {
      // **A failed analyser marks its categories failed, not evaluated.** Leaving them
      // out entirely would make them indistinguishable from a category with no
      // analyser, and a crash would quietly look like a feature that has not shipped.
      for (const category of analyser.categories) failedCategories.add(category);
      failures.push({
        analyser: analyser.name,
        message: thrown instanceof Error ? thrown.message : String(thrown),
      });
      // **Not logged here.** `analysis/` compiles with no DOM lib, so it has no
      // `console` — the boundary that keeps this layer environment-agnostic also keeps
      // it from reporting. Failures are returned instead, and the sandbox logs them
      // where a developer will actually see them.
    }
  }

  // §8.2 — the score reflects exactly what is in the list, so the heuristic filter is
  // applied *before* both, never between them.
  const issues = visibleIssues(produced, options.project);

  const scoreOptions = {
    project: options.project,
    evaluated,
    failed: failedCategories,
  };

  const health = score(issues, eligibility.eligibleNodes, scoreOptions);

  const stats: ScanStats = {
    nodesVisited: snapshot.stats.nodesVisited,
    pagesScanned: snapshot.stats.pagesScanned,
    truncated: snapshot.stats.truncated,
    // Session dismissals are M6; nothing dismisses yet, and reporting a number we do
    // not track would be worse than reporting zero.
    dismissedCount: 0,
    excluded: eligibility.excludedByReason,
    eligibleNodes: eligibility.eligibleNodes,
  };

  const summary: ScanSummary = {
    runId: options.runId ?? `run-${String(startedAt)}`,
    startedAt: new Date(startedAt).toISOString(),
    durationMs: now() - startedAt,
    scope: snapshot.scope,
    settingsHash: settingsHash(options.project, options.performance),
    stats,
    score: health,
    issues: issues.map(toHeader),
    recommendations: recommend(issues, eligibility.eligibleNodes, scoreOptions),
    severityTotals: severityTotals(issues, options.project),
    ruleCounts: ruleCounts(issues, options.project),
  };

  return { summary, issues, failures };
}
