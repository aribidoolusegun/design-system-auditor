/**
 * The Overview tab — `UI_SPEC.md` §5.
 *
 * **Purpose: answer "how bad is it, and what should I do first" in about four
 * seconds.** Everything here is subordinate to that. No charts, no trend lines, no
 * secondary metrics — a score, the categories ranked worst-first, and the single most
 * valuable thing to do next.
 */

import type { ScanSummary } from '../../bridge/index';
import type { AuditCoverage, CategoryOutcome, Grade, RuleCategory } from '../../types/index';

export interface OverviewProps {
  readonly summary: ScanSummary;
  /** Jumps to the Issues tab filtered to one rule. §5's `[ Review 18 → ]`. */
  readonly onReview: (ruleId: string) => void;
  /**
   * Jumps to the Issues tab filtered to one category.
   *
   * Reuses the filter state `App` already owns, so there is one source of truth for
   * "what is being shown" rather than a second, Overview-shaped one.
   */
  readonly onCategory?: ((category: RuleCategory) => void) | undefined;
}

/** `n` with thousand separators. Every count on this screen goes through it. */
const n = (value: number): string => value.toLocaleString('en-GB');

/**
 * **`GRADE_BANDS` is deliberately not read here.**
 *
 * "2 points from Grade B" would be the single most useful line on this screen and it is
 * derivable from an existing contract — but the bands live in `analysis/scoring/constants`,
 * and `ARCHITECTURE.md` §4 forbids `ui/` importing domain maths. The lint boundary
 * enforces it, and the whole testability claim rests on that boundary holding.
 *
 * Getting it would mean either promoting a scoring constant into `types/` or sending the
 * next threshold on the summary — a scoring-adjacent decision, not a UX one. Recorded
 * rather than forced.
 */

/** Most severe first, matching the Issues tab's own order. */
const SEVERITY_TIERS = ['critical', 'high', 'medium', 'low'] as const;

/** §5.1 — a category more than this far below the overall is flagged as the outlier. */
const OUTLIER_GAP = 15;

const CATEGORY_LABEL: Readonly<Record<string, string>> = {
  colour: 'Colour',
  typography: 'Typography',
  layout: 'Layout',
  spacing: 'Spacing',
  component: 'Component',
  variable: 'Variables',
};

const heading = {
  font: "600 11px/16px 'Inter', system-ui, sans-serif",
  letterSpacing: '0.06em',
  textTransform: 'uppercase',
  color: 'var(--text-tertiary)',
  margin: '0 0 var(--space-3)',
} as const;

const section = {
  padding: 'var(--space-4)',
  borderTop: '1px solid var(--border-subtle)',
} as const;

function ScoreDial({
  score,
  grade,
  coverage,
}: {
  readonly score: number | null;
  readonly grade: Grade | null;
  readonly coverage: AuditCoverage;
}) {
  return (
    <div style={{ padding: 'var(--space-6) var(--space-4)', textAlign: 'center' }}>
      {/* The numeral is a graphic to a screen reader without this: "73" alone says
          nothing about what it measures or out of what. */}
      <p className="sr-only">
        {score === null
          ? 'No health score: no categories were evaluated.'
          : `Design system health score ${String(score)} out of 100${grade === null ? ', partial audit, no grade' : `, grade ${grade}`}.`}
      </p>

      <div
        // §5.1: 48px, tabular. "It is the thing people screenshot and paste into
        // Slack, and it should survive that." Which is exactly why it must not show a
        // number the audit did not earn.
        style={{
          font: "600 48px/48px 'Inter', system-ui, sans-serif",
          fontVariantNumeric: 'tabular-nums',
          color: score === null ? 'var(--text-tertiary)' : 'var(--text-primary)',
        }}
      >
        {score ?? '—'}
      </div>

      <div
        style={{
          font: "500 13px/18px 'Inter', system-ui, sans-serif",
          color: 'var(--text-secondary)',
          marginTop: 'var(--space-2)',
        }}
      >
        {score === null
          ? 'No categories evaluated'
          : grade === null
            ? 'Partial audit'
            : `Grade ${grade}`}
      </div>

      {/* Coverage sits with the number rather than in a footnote. A score without it
          is the thing that made `98 · A+` look like a complete audit. */}
      {coverage.complete ? null : (
        <div
          style={{
            font: "400 11px/14px 'Inter', system-ui, sans-serif",
            color: 'var(--text-tertiary)',
            marginTop: 'var(--space-1)',
          }}
        >
          {coverage.evaluated} of {coverage.configured} categories evaluated
          {coverage.failed > 0 ? ` · ${String(coverage.failed)} could not be evaluated` : ''}
        </div>
      )}
    </div>
  );
}

/** §3.3 — never colour alone. Every state carries words. */
const STATUS_LABEL: Readonly<Record<Exclude<CategoryOutcome['status'], 'evaluated'>, string>> = {
  'not-evaluated': 'Not checked',
  failed: "Couldn't evaluate",
  'not-applicable': 'None found',
};

/** What a category contributes, counted from the headers already transported. */
export interface CategoryVolume {
  /** Distinct rules that fired. */
  readonly rules: number;
  /** `IssueHeader`s — the rows the Issues tab shows. */
  readonly issues: number;
  /** Σ `occurrenceCount` — the layers behind them. */
  readonly findings: number;
}

function CategoryRow({
  outcome,
  overall,
  volume,
  onCategory,
}: {
  readonly outcome: CategoryOutcome;
  readonly overall: number | null;
  readonly volume: CategoryVolume | undefined;
  readonly onCategory: ((category: RuleCategory) => void) | undefined;
}) {
  const label = CATEGORY_LABEL[outcome.category] ?? outcome.category;

  // Anything but `'evaluated'` has no score, so it gets no bar and no number. A full
  // progress bar for a category nobody checked is the visual half of the same lie.
  if (outcome.status !== 'evaluated') {
    return (
      <li
        style={{
          display: 'grid',
          gridTemplateColumns: '1fr auto',
          alignItems: 'center',
          gap: 'var(--space-2)',
          padding: '6px 0',
        }}
      >
        <span style={{ color: 'var(--text-secondary)' }}>{label}</span>
        <span
          style={{
            font: "400 11px/14px 'Inter', system-ui, sans-serif",
            color: outcome.status === 'failed' ? 'var(--sev-high)' : 'var(--text-tertiary)',
          }}
        >
          {STATUS_LABEL[outcome.status]}
        </span>
      </li>
    );
  }

  const category = outcome;
  const rounded = Math.round(category.score);
  const isOutlier = overall !== null && overall - rounded > OUTLIER_GAP;

  // Navigable only where there is something to navigate to. A category with no findings
  // would route to an empty filtered list, which is a dead end dressed as an action.
  const navigable = onCategory !== undefined && volume !== undefined && volume.issues > 0;

  const body = (
    <>
      <span style={{ color: 'var(--text-secondary)', minWidth: 0 }}>
        {label}
        {/* **The number that was missing.** A row reading `Typography 77` gave no way to
            tell three issues from three thousand, so "what is driving the score" could
            not be answered from this screen. Both counts, because they are different
            facts: issues are rows in the Issues tab, findings are layers. */}
        {volume !== undefined && volume.issues > 0 ? (
          <span
            style={{
              display: 'block',
              font: "400 11px/14px 'Inter', system-ui, sans-serif",
              color: 'var(--text-tertiary)',
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            {n(volume.issues)} {volume.issues === 1 ? 'issue' : 'issues'} · {n(volume.findings)}{' '}
            {volume.findings === 1 ? 'finding' : 'findings'}
          </span>
        ) : null}
      </span>

      <span
        aria-hidden="true"
        style={{
          height: 6,
          borderRadius: 3,
          background: 'var(--bg-hover)',
          overflow: 'hidden',
        }}
      >
        <span
          style={{
            display: 'block',
            height: '100%',
            width: `${String(Math.max(0, Math.min(100, rounded)))}%`,
            background: isOutlier ? 'var(--sev-high)' : 'var(--accent)',
          }}
        />
      </span>

      <span
        className="mono"
        style={{
          textAlign: 'right',
          color: 'var(--text-primary)',
          fontVariantNumeric: 'tabular-nums',
        }}
      >
        {rounded}
      </span>

      {/* §3.3 — never colour alone. The warning carries a text alternative, and the
          bar's colour is a second signal rather than the only one. */}
      <span style={{ color: 'var(--sev-high)' }} title="Well below the overall score">
        {isOutlier ? '⚠' : ''}
        <span className="sr-only">{isOutlier ? ' needs attention' : ''}</span>
      </span>
    </>
  );

  const grid = {
    display: 'grid',
    gridTemplateColumns: '1fr 72px 32px 16px',
    alignItems: 'center',
    gap: 'var(--space-2)',
    padding: '6px 0',
    width: '100%',
  } as const;

  return (
    <li>
      {navigable ? (
        <button
          type="button"
          onClick={() => {
            onCategory(outcome.category);
          }}
          // The whole sentence, because the row's own text is four disconnected
          // fragments across a grid and reads as "Typography 58 issues 77 ⚠".
          aria-label={`${label}, score ${String(rounded)} of 100, ${n(volume.issues)} issues, ${n(volume.findings)} findings${isOutlier ? ', needs attention' : ''}. Show in Issues.`}
          style={{
            ...grid,
            textAlign: 'left',
            background: 'none',
            border: 'none',
            font: 'inherit',
            color: 'inherit',
            cursor: 'pointer',
          }}
        >
          {body}
        </button>
      ) : (
        <div style={grid}>{body}</div>
      )}
    </li>
  );
}

/**
 * Rules, issues and findings per category — counted from `summary.issues`.
 *
 * **Three different numbers, and the distinction is load-bearing.** A rule is a unit of
 * action, an issue is a row in the Issues tab, and a finding is a layer. Presenting 31
 * rules as though they were 31 problems is exactly the under-reporting this product
 * treats as its worst failure.
 *
 * **Counted from the headers rather than from `ruleCounts`, and that is deliberate.**
 * Both are on the summary, but they are not the same population: `ruleCounts` includes
 * suppressed issues so a heavily suppressed rule does not look like one that never
 * fires, while `summary.issues` is what the Issues tab renders and what the tab badge
 * counts. Reading two sources on one screen is how a category total and a footer total
 * end up disagreeing in front of the user.
 */
export function volumeByCategory(
  issues: ScanSummary['issues'],
): Readonly<Partial<Record<RuleCategory, CategoryVolume>>> {
  const rulesSeen: Partial<Record<RuleCategory, Set<string>>> = {};
  const byCategory: Partial<Record<RuleCategory, CategoryVolume>> = {};

  for (const issue of issues) {
    const seen = (rulesSeen[issue.category] ??= new Set<string>());
    seen.add(issue.ruleId);

    const existing = byCategory[issue.category];
    byCategory[issue.category] = {
      rules: seen.size,
      issues: (existing?.issues ?? 0) + 1,
      findings: (existing?.findings ?? 0) + issue.occurrenceCount,
    };
  }

  return byCategory;
}

export function Overview({ summary, onReview, onCategory }: OverviewProps): React.JSX.Element {
  const { score, recommendations, stats, issues, severityTotals } = summary;

  const volumes = volumeByCategory(issues);
  const totalFindings = issues.reduce((sum, issue) => sum + issue.occurrenceCount, 0);
  const totalRules = new Set(issues.map((issue) => issue.ruleId)).size;

  // §5.1 — worst first, never alphabetical. "The list exists to direct attention;
  // alphabetical order would put Colour above Typography and bury the actual problem."
  //
  // Scored categories lead, worst first. Unscored ones follow in a stable order: they
  // carry no number to rank by, and interleaving them by category name would push a
  // real problem below a row that says "Not checked".
  const ranked = [...score.categories].sort((a, b) => {
    if (a.status === 'evaluated' && b.status === 'evaluated') return a.score - b.score;
    if (a.status === 'evaluated') return -1;
    if (b.status === 'evaluated') return 1;
    return 0;
  });

  const suppressed =
    score.overall === null || score.overallUnsuppressed === null
      ? 0
      : score.overall - score.overallUnsuppressed;
  const top = recommendations[0];

  return (
    <div>
      <ScoreDial score={score.overall} grade={score.grade} coverage={score.coverage} />

      {/* §5.1 / HEALTH_SCORE §8.1 — visible, not preachy. Shown only when it is true. */}
      {suppressed > 0 ? (
        <p
          style={{
            textAlign: 'center',
            margin: '0 0 var(--space-4)',
            color: 'var(--text-tertiary)',
            font: "400 11px/14px 'Inter', system-ui, sans-serif",
          }}
        >
          {score.overall} · {score.overallUnsuppressed} without suppressions
        </p>
      ) : null}

      {/* **`severityTotals` was transported and never shown.** Two numbers answer "how
          bad is this" faster than six category scores, and they sit above the breakdown
          because that is the order the question is asked in. Only non-zero tiers appear:
          a row of zeros is noise, and "0 critical" reads as reassurance nobody earned. */}
      {severityTotals.critical + severityTotals.high > 0 ? (
        <section style={section}>
          <p
            style={{
              margin: 0,
              display: 'flex',
              gap: 'var(--space-3)',
              flexWrap: 'wrap',
              font: "400 12px/16px 'Inter', system-ui, sans-serif",
              color: 'var(--text-secondary)',
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            {SEVERITY_TIERS.filter((tier) => severityTotals[tier] > 0).map((tier) => (
              <span key={tier} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                {/* Dot plus word — §3.3, never colour alone. */}
                <span
                  aria-hidden="true"
                  style={{
                    width: 6,
                    height: 6,
                    borderRadius: '50%',
                    background: `var(--sev-${tier})`,
                    flex: '0 0 auto',
                  }}
                />
                <strong style={{ color: 'var(--text-primary)', fontWeight: 500 }}>
                  {n(severityTotals[tier])}
                </strong>{' '}
                {tier}
              </span>
            ))}
          </p>
        </section>
      ) : null}

      <section style={section}>
        <h2 style={heading}>By category</h2>
        {ranked.length === 0 ? (
          <p style={{ margin: 0, color: 'var(--text-tertiary)' }}>
            No category applied to this scope.
          </p>
        ) : (
          <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {ranked.map((outcome) => (
              <CategoryRow
                key={outcome.category}
                outcome={outcome}
                overall={score.overall}
                volume={volumes[outcome.category]}
                onCategory={onCategory}
              />
            ))}
          </ul>
        )}
      </section>

      {top !== undefined ? (
        <section style={section}>
          <h2 style={heading}>Do this first</h2>
          <p style={{ margin: '0 0 var(--space-1)', color: 'var(--text-primary)' }}>{top.title}</p>
          <p
            style={{
              margin: '0 0 var(--space-3)',
              color: 'var(--text-secondary)',
              font: "400 12px/16px 'Inter', system-ui, sans-serif",
            }}
          >
            {/* Rounded and separated. `estimatedScoreGain` is deliberately unrounded in
                `scoring/recommend.ts` — taking the difference of two rounded overalls can
                overstate by a whole point — so the rounding belongs here, at the last
                moment, and nowhere upstream. */}
            Estimated +{n(Math.round(top.estimatedScoreGain))}{' '}
            {Math.round(top.estimatedScoreGain) === 1 ? 'point' : 'points'} ·{' '}
            {n(top.affectedNodeCount)} {top.affectedNodeCount === 1 ? 'layer' : 'layers'}
          </p>
          <button
            type="button"
            onClick={() => {
              onReview(top.ruleIds[0] ?? '');
            }}
            style={{
              font: "500 12px/1 'Inter', system-ui, sans-serif",
              padding: '7px 11px',
              borderRadius: 6,
              border: '1px solid var(--border-strong)',
              background: 'var(--bg-raised)',
              color: 'var(--text-primary)',
              cursor: 'pointer',
            }}
          >
            Review {n(top.affectedNodeCount)} →
          </button>
        </section>
      ) : null}

      {/* §12.3 — a clean result is only credible if you can see what was checked.
          **Three counts, named precisely.** `31 rules · 6,034 issues · 4,409 findings`
          are different quantities, and collapsing them is how a rule count gets read as a
          problem count. */}
      <section style={section}>
        <p
          className="mono"
          style={{
            margin: 0,
            color: 'var(--text-tertiary)',
            fontSize: 11,
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          {n(stats.nodesVisited)} nodes · {n(totalRules)} {totalRules === 1 ? 'rule' : 'rules'} ·{' '}
          {n(issues.length)} {issues.length === 1 ? 'issue' : 'issues'} · {n(totalFindings)}{' '}
          {totalFindings === 1 ? 'finding' : 'findings'} · {n(summary.durationMs)} ms
        </p>

        {/* §12.4 — a partial result is always labelled as partial. The status bar says so
            too, but this is the surface people screenshot. */}
        {stats.truncated ? (
          <p
            style={{
              margin: 'var(--space-2) 0 0',
              color: 'var(--sev-high)',
              font: "400 11px/16px 'Inter', system-ui, sans-serif",
            }}
          >
            Stopped early — this score covers part of the file.
          </p>
        ) : null}
      </section>
    </div>
  );
}
