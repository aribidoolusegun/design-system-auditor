/**
 * The panel — `UI_SPEC.md` §2.3, §4, §12.
 *
 * Assembles the shell and owns exactly the state that spans tabs: which tab, the
 * filters, which groups are expanded, and which issue the detail panel is showing.
 * Everything else lives with the thing it belongs to — the report in `useAudit`, the
 * roving focus in `useListNavigation`, the row model in `lib/rows`.
 *
 * The M4 workflow, end to end: open → scan → score → categories → issues → detail →
 * locate the layer on canvas.
 */

import { useCallback, useMemo, useState } from 'react';
import type { RuleCategory, ScanScopeKind } from '../types/index';
import { ResizeHandle } from './components/ResizeHandle';
import { FilterBar } from './components/FilterBar';
import { IssueDetail } from './components/IssueDetail';
import { IssueList } from './components/IssueList';
import { Overview } from './components/Overview';
import { PriorityCard } from './components/PriorityCard';
import { ScanPanel } from './components/ScanPanel';
import {
  Chrome,
  EmptyState,
  FirstRun,
  Scanning,
  ScopeBar,
  StatusBar,
  Tabs,
  type TabKey,
} from './components/Shell';
import { useAudit } from './hooks/useAudit';
import { useBridge } from './hooks/useBridge';
import { useListNavigation } from './hooks/useListNavigation';
import { useTheme } from './hooks/useTheme';
import {
  GROUP_RENDER_CAP,
  NO_FILTERS,
  filterIssues,
  flattenRows,
  groupByRule,
  hasActiveFilters,
  topPriority,
} from './lib/rows';

export function App(): React.JSX.Element {
  useTheme();

  const bridge = useBridge();
  const audit = useAudit(bridge.client);

  const [tab, setTab] = useState<TabKey>('overview');
  const [scope, setScope] = useState<ScanScopeKind>('file');
  const [filters, setFilters] = useState(NO_FILTERS);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  /** Per-group render caps, raised when the user asks to see a capped group in full. */
  const [shownPerGroup, setShownPerGroup] = useState<ReadonlyMap<string, number>>(new Map());
  const [openIssueId, setOpenIssueId] = useState<string | null>(null);

  const issues = useMemo(() => audit.summary?.issues ?? [], [audit.summary]);

  // Recomputed only when the report or the filters change. On a few thousand headers
  // this is well under a frame, which is why §7's 120 ms search debounce is not needed:
  // debouncing a cheap operation only adds latency to it.
  const visible = useMemo(() => filterIssues(issues, filters), [issues, filters]);
  const groups = useMemo(() => groupByRule(visible), [visible]);
  const rows = useMemo(
    () => flattenRows(groups, expanded, shownPerGroup),
    [groups, expanded, shownPerGroup],
  );

  /**
   * What to fix first — selected, not computed.
   *
   * Reads `summary.recommendations`, which already exists and already carries an
   * unrounded `estimatedScoreGain`. Recomputed against the *visible* groups so the card
   * never points at a rule the current filters have hidden.
   */
  const priority = useMemo(
    () => topPriority(groups, audit.summary?.recommendations ?? []),
    [groups, audit.summary],
  );

  const counts = useMemo(() => {
    const byCategory: Partial<Record<RuleCategory, number>> = {};
    for (const issue of issues) {
      byCategory[issue.category] = (byCategory[issue.category] ?? 0) + 1;
    }
    return byCategory;
  }, [issues]);

  const toggleGroup = useCallback((key: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const openIssue = useMemo(
    () => (openIssueId === null ? null : (issues.find((one) => one.id === openIssueId) ?? null)),
    [issues, openIssueId],
  );

  const { reveal, loadOccurrences } = audit;

  const activate = useCallback(
    (row: (typeof rows)[number]) => {
      if (row.kind === 'group') {
        toggleGroup(row.group.key);
        return;
      }

      if (row.kind === 'more') {
        // Raises this group's cap rather than removing it. `Infinity` would put the
        // whole 20,000-row worst case in the DOM in one click, which is the outcome
        // the cap exists to prevent — the user asked for more, not for all of it.
        setShownPerGroup((prev) => {
          const next = new Map(prev);
          next.set(row.groupKey, (prev.get(row.groupKey) ?? GROUP_RENDER_CAP) + GROUP_RENDER_CAP);
          return next;
        });
        return;
      }

      // §6.4 — selecting a row selects the node on canvas. The detail panel opens with
      // it rather than instead of it: the user's next question is almost always "which
      // layers?", and making that a second interaction is the difference between
      // triaging thirty issues and triaging three hundred.
      setOpenIssueId(row.issue.id);
      loadOccurrences(row.issue.id);
      reveal([row.issue.representative.id], row.issue.representative.pageId);
    },
    [toggleGroup, loadOccurrences, reveal],
  );

  const nav = useListNavigation({ rows, onToggleGroup: toggleGroup, onActivate: activate });

  /**
   * Every piece of per-scan UI state, reset together.
   *
   * **The list is the specification.** A second scan inheriting the first one's open
   * issue, category filter, expanded groups or page windows would show new data through
   * an old lens, and the failure is silent — the numbers change but the view does not
   * explain why it is narrow. `useAudit` resets its own caches (occurrences, guidance,
   * reveal note, cancelled flag) on the same call.
   *
   * The tab returns to Overview because the score is the headline of a new result, and
   * the filters that made the Issues tab meaningful have just been cleared.
   *
   * Scope deliberately persists: it is the user's stated intent, not a per-run artefact.
   */
  const runScan = useCallback(() => {
    setTab('overview');
    setOpenIssueId(null);
    setExpanded(new Set());
    setShownPerGroup(new Map());
    setFilters(NO_FILTERS);
    audit.scan(scope);
  }, [audit, scope]);

  const reviewRule = useCallback((ruleId: string) => {
    setTab('issues');
    setExpanded(new Set([ruleId]));
  }, []);

  /**
   * Overview → Issues, filtered to one category.
   *
   * **Reuses the filter state this component already owns**, so there is exactly one
   * answer to "what is being shown" and the FilterBar's chip lights up to say so. A
   * separate Overview-scoped filter would be a second source of truth for the same
   * question — the state duplication that makes cross-tab behaviour fragile.
   */
  const reviewCategory = useCallback((category: RuleCategory) => {
    setTab('issues');
    setExpanded(new Set());
    setFilters({ ...NO_FILTERS, categories: [category] });
  }, []);

  const summary = audit.summary;
  const truncated = summary?.stats.truncated === true;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', minHeight: '100vh' }}>
      <Chrome />
      <ScopeBar
        scope={scope}
        onScopeChange={setScope}
        onScan={runScan}
        running={audit.phase === 'scanning' || audit.phase === 'cancelling'}
        // `ready` is the signal, not the pong. `status` only reaches 'ok' after a full
        // ping round trip, and gating Scan on that means a sandbox that has announced
        // itself and is perfectly able to work still shows a dead button.
        canScan={bridge.runtime !== null}
      />
      {summary !== null ? <Tabs active={tab} onChange={setTab} issueCount={issues.length} /> : null}

      <main style={{ flex: '1 1 auto', minHeight: 0 }}>
        {audit.phase === 'idle' ? <FirstRun onScan={runScan} scope={scope} /> : null}

        {audit.phase === 'scanning' || audit.phase === 'cancelling' ? (
          <Scanning
            nodesVisited={bridge.scan.progress?.nodesVisited ?? 0}
            percent={bridge.scan.progress?.percent ?? null}
            phase={bridge.scan.progress?.phase ?? 'starting'}
            onCancel={audit.cancel}
            stopping={audit.phase === 'cancelling'}
          />
        ) : null}

        {/* §12.4 — the error boundary keeps the last good report. This is the
            request-level failure: the scan itself did not complete. */}
        {audit.phase === 'error' ? (
          <EmptyState
            title="The scan did not finish"
            detail={audit.error ?? 'Something went wrong.'}
            action={{ label: 'Try again', onClick: runScan }}
          />
        ) : null}

        {/* **A stopped scan, labelled as one.** The sandbox resolves a cancellation as an
            ordinary partial result, so without this the panel shows a score computed over
            a fragment with nothing but the generic truncation note to explain it. The
            result is kept rather than discarded — `DATA_MODEL.md` §9, stopping is data —
            but the user is told what they are looking at and offered the whole scan. */}
        {audit.phase === 'ready' && audit.cancelled ? (
          <p
            role="status"
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 'var(--space-2)',
              flexWrap: 'wrap',
              margin: 0,
              padding: 'var(--space-2) var(--space-4)',
              borderBottom: '1px solid var(--border-subtle)',
              background: 'var(--bg-raised)',
              color: 'var(--text-secondary)',
              font: "400 11px/16px 'Inter', system-ui, sans-serif",
            }}
          >
            <span>You stopped this scan — it covers part of the file.</span>
            <button
              type="button"
              onClick={runScan}
              style={{
                font: "500 11px/1 'Inter', system-ui, sans-serif",
                background: 'none',
                border: 'none',
                color: 'var(--accent)',
                cursor: 'pointer',
                padding: 0,
              }}
            >
              Scan again
            </button>
          </p>
        ) : null}

        {audit.phase === 'ready' && summary !== null ? (
          tab === 'overview' ? (
            <Overview summary={summary} onReview={reviewRule} onCategory={reviewCategory} />
          ) : (
            <>
              {/* Above the filters on purpose. The answer to "what first" must not be
                  something the user has to scroll to, and it must not sit below a control
                  that can hide it. */}
              {priority !== null ? (
                <PriorityCard priority={priority} onReview={reviewRule} />
              ) : null}

              <FilterBar
                filters={filters}
                onChange={setFilters}
                visible={visible.length}
                total={issues.length}
                counts={counts}
              />

              {/* §12.3 — the two empty states must be unmistakably different. "You're
                  clean" and "you're not looking" are opposite conclusions. */}
              {issues.length === 0 ? (
                /* **A clean result, stated as a result.** Not "31 rules" — that number
                   belongs to the registry and hardcoding it here made the UI a second,
                   silently-drifting source for it. And not "perfect": the claim is
                   bounded to what the rules actually check, which is what
                   `summary.ruleCounts` being empty means. */
                <EmptyState
                  title="No issues found by the current audit rules."
                  detail={
                    summary.stats.nodesVisited === 0
                      ? scope === 'selection'
                        ? 'Nothing was selected on this page. Select some layers and scan again.'
                        : 'No layers were in scope.'
                      : `Checked ${summary.stats.nodesVisited.toLocaleString('en-GB')} ${summary.stats.nodesVisited === 1 ? 'layer' : 'layers'}.`
                  }
                  action={{ label: 'Scan again', onClick: runScan }}
                />
              ) : visible.length === 0 ? (
                <EmptyState
                  title="No issues match these filters"
                  detail={`0 of ${String(issues.length)} shown.`}
                  action={{
                    label: 'Clear filters',
                    onClick: () => {
                      setFilters(NO_FILTERS);
                    },
                  }}
                />
              ) : (
                <>
                  <IssueList
                    rows={rows}
                    focused={nav.focused}
                    selectedKey={nav.selectedKey}
                    tabIndexFor={nav.tabIndexFor}
                    onKeyDown={nav.onKeyDown}
                    onActivate={activate}
                    onFocus={nav.setFocused}
                  />

                  {/* The very-large-result state. Collapsed groups bound the list to one
                      row per rule, so the screen never floods — but that means the
                      relationship between "31 rows" and "4,409 findings" needs saying,
                      or a user reasonably concludes the scan under-reported. Stating the
                      ratio is the same honesty rule §12.4 applies to truncation. */}
                  {groups.length > 0 ? (
                    <p
                      style={{
                        margin: 0,
                        padding: 'var(--space-3) var(--space-4)',
                        color: 'var(--text-tertiary)',
                        font: "400 11px/16px 'Inter', system-ui, sans-serif",
                      }}
                    >
                      {groups.length.toLocaleString('en-GB')}{' '}
                      {groups.length === 1 ? 'rule' : 'rules'} ·{' '}
                      {visible.length.toLocaleString('en-GB')}{' '}
                      {visible.length === 1 ? 'finding' : 'findings'}
                      {expanded.size === 0 ? ' · open a rule to see its layers' : ''}
                    </p>
                  ) : null}
                </>
              )}

              {openIssue !== null ? (
                <IssueDetail
                  issue={openIssue}
                  occurrences={audit.occurrences[openIssue.id] ?? null}
                  // Keyed by issue, so switching findings reads a different key and the
                  // previous issue's guidance cannot appear under the new one.
                  detail={audit.details[openIssue.id]}
                  onClose={() => {
                    setOpenIssueId(null);
                  }}
                  onReveal={reveal}
                  // Offered only when another window exists to fetch, so the panel never
                  // renders a control that would do nothing.
                  onLoadMore={
                    (audit.occurrences[openIssue.id]?.length ?? 0) < openIssue.occurrenceCount
                      ? () => {
                          audit.loadMoreOccurrences(openIssue.id);
                        }
                      : undefined
                  }
                />
              ) : null}
            </>
          )
        ) : null}

        {/* The M2.4 recorder, kept as the debugging tool `ARCHITECTURE.md` §9 describes
            and moved out of the way. `analysis/` tests run against these fixtures, so
            the only way to produce one is worth keeping reachable. */}
        {audit.phase !== 'scanning' ? (
          <details style={{ padding: 'var(--space-4)' }}>
            <summary
              style={{
                color: 'var(--text-tertiary)',
                font: "400 11px/14px 'Inter', system-ui, sans-serif",
                cursor: 'pointer',
              }}
            >
              Record a snapshot fixture
            </summary>
            <ScanPanel
              scan={bridge.scan}
              startScan={bridge.startScan}
              cancelScan={bridge.cancelScan}
            />
          </details>
        ) : null}
      </main>

      <StatusBar
        message={
          summary === null
            ? bridge.runtime === null
              ? 'Connecting…'
              : 'Ready'
            : `${summary.stats.nodesVisited.toLocaleString('en-GB')} nodes · ${String(issues.length)} issues · ${String(summary.durationMs)} ms`
        }
        // §12.4 — a partial result is always labelled as partial. Under-reporting that
        // looks like a clean bill of health is this product's worst failure.
        warning={
          audit.revealNote ??
          (audit.cancelled ? 'Cancelled — partial results' : undefined) ??
          (truncated ? 'Stopped early — results are incomplete' : undefined) ??
          (hasActiveFilters(filters) && tab === 'issues' ? 'Filtered' : undefined)
        }
      />

      <ResizeHandle />
    </div>
  );
}
