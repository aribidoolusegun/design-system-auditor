/**
 * The Overview tab — `UI_SPEC.md` §5.
 *
 * **Purpose: answer "how bad is it, and what should I do first" in about four
 * seconds.** Everything here is subordinate to that. No charts, no trend lines, no
 * secondary metrics — a score, the categories ranked worst-first, and the single most
 * valuable thing to do next.
 */

import type { ScanSummary } from '../../bridge/index';
import type { CategoryScore, Grade } from '../../types/index';

export interface OverviewProps {
  readonly summary: ScanSummary;
  /** Jumps to the Issues tab filtered to one rule. §5's `[ Review 18 → ]`. */
  readonly onReview: (ruleId: string) => void;
}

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

function ScoreDial({ score, grade }: { readonly score: number; readonly grade: Grade }) {
  return (
    <div style={{ padding: 'var(--space-6) var(--space-4)', textAlign: 'center' }}>
      <div
        // §5.1: 48px, tabular. "It is the thing people screenshot and paste into
        // Slack, and it should survive that."
        style={{
          font: "600 48px/48px 'Inter', system-ui, sans-serif",
          fontVariantNumeric: 'tabular-nums',
          color: 'var(--text-primary)',
        }}
      >
        {score}
      </div>
      <div
        style={{
          font: "500 13px/18px 'Inter', system-ui, sans-serif",
          color: 'var(--text-secondary)',
          marginTop: 'var(--space-2)',
        }}
      >
        Grade {grade}
      </div>
    </div>
  );
}

function CategoryBar({
  category,
  overall,
}: {
  readonly category: CategoryScore;
  readonly overall: number;
}) {
  const rounded = Math.round(category.score);
  const isOutlier = overall - rounded > OUTLIER_GAP;

  return (
    <li
      style={{
        display: 'grid',
        gridTemplateColumns: '1fr 72px 32px 16px',
        alignItems: 'center',
        gap: 'var(--space-2)',
        padding: '6px 0',
      }}
    >
      <span style={{ color: 'var(--text-secondary)' }}>
        {CATEGORY_LABEL[category.category] ?? category.category}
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
    </li>
  );
}

export function Overview({ summary, onReview }: OverviewProps): React.JSX.Element {
  const { score, recommendations, stats } = summary;

  // §5.1 — worst first, never alphabetical. "The list exists to direct attention;
  // alphabetical order would put Colour above Typography and bury the actual problem."
  const ranked = [...score.categories].sort((a, b) => a.score - b.score);
  const suppressed = score.overall - score.overallUnsuppressed;
  const top = recommendations[0];

  return (
    <div>
      <ScoreDial score={score.overall} grade={score.grade} />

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

      <section style={section}>
        <h2 style={heading}>By category</h2>
        {ranked.length === 0 ? (
          <p style={{ margin: 0, color: 'var(--text-tertiary)' }}>
            No category applied to this scope.
          </p>
        ) : (
          <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {ranked.map((category) => (
              <CategoryBar key={category.category} category={category} overall={score.overall} />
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
            Estimated +{top.estimatedScoreGain} points · {top.affectedNodeCount} layers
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
            Review {top.affectedNodeCount} →
          </button>
        </section>
      ) : null}

      {/* §12.3 — a clean result is only credible if you can see what was checked. */}
      <section style={section}>
        <p className="mono" style={{ margin: 0, color: 'var(--text-tertiary)', fontSize: 11 }}>
          {stats.nodesVisited.toLocaleString('en-GB')} nodes ·{' '}
          {summary.issues.length.toLocaleString('en-GB')} issues · {summary.durationMs} ms
        </p>
      </section>
    </div>
  );
}
