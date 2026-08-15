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

  const runScan = useCallback(() => {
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

  const summary = audit.summary;
  const truncated = summary?.stats.truncated === true;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', minHeight: '100vh' }}>
      <Chrome />
      <ScopeBar
        scope={scope}
        onScopeChange={setScope}
        onScan={runScan}
        running={audit.phase === 'scanning'}
        // `ready` is the signal, not the pong. `status` only reaches 'ok' after a full
        // ping round trip, and gating Scan on that means a sandbox that has announced
        // itself and is perfectly able to work still shows a dead button.
        canScan={bridge.runtime !== null}
      />
      {summary !== null ? <Tabs active={tab} onChange={setTab} issueCount={issues.length} /> : null}

      <main style={{ flex: '1 1 auto', minHeight: 0 }}>
        {audit.phase === 'idle' ? <FirstRun onScan={runScan} /> : null}

        {audit.phase === 'scanning' ? (
          <Scanning
            nodesVisited={bridge.scan.progress?.nodesVisited ?? 0}
            percent={bridge.scan.progress?.percent ?? null}
            phase={bridge.scan.progress?.phase ?? 'starting'}
            onCancel={audit.cancel}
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

        {audit.phase === 'ready' && summary !== null ? (
          tab === 'overview' ? (
            <Overview summary={summary} onReview={reviewRule} />
          ) : (
            <>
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
                <EmptyState
                  title="Nothing to fix."
                  detail={`31 rules ran across ${summary.stats.nodesVisited.toLocaleString('en-GB')} nodes.`}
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
                <IssueList
                  rows={rows}
                  focused={nav.focused}
                  selectedKey={nav.selectedKey}
                  tabIndexFor={nav.tabIndexFor}
                  onKeyDown={nav.onKeyDown}
                  onActivate={activate}
                  onFocus={nav.setFocused}
                />
              )}

              {openIssue !== null ? (
                <IssueDetail
                  issue={openIssue}
                  occurrences={audit.occurrences[openIssue.id] ?? null}
                  onClose={() => {
                    setOpenIssueId(null);
                  }}
                  onReveal={reveal}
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
          (truncated ? 'Stopped early — results are incomplete' : undefined) ??
          (hasActiveFilters(filters) && tab === 'issues' ? 'Filtered' : undefined)
        }
      />

      <ResizeHandle />
    </div>
  );
}
