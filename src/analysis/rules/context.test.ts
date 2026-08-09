import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PROJECT_SETTINGS,
  DEFAULT_USER_SETTINGS,
  NO_PARENT,
  type FileSnapshot,
  type NodeSnapshot,
} from '../../types/index';
import {
  buildIssue,
  createOrdinals,
  nodeFingerprint,
  nodeRef,
  plural,
  valueFingerprint,
  type AnalyserContext,
} from './context';
import { runExclusionPipeline } from '../exclusions/pipeline';

/**
 * The shared rule helpers.
 *
 * Tested separately from any one rule because all 31 will use them, and the failures they
 * can produce are the quiet kind: a fingerprint built one way in one rule breaks
 * suppressions only for that rule, and only after a user has already dismissed something.
 */

function node(over: Partial<NodeSnapshot> = {}): NodeSnapshot {
  return {
    id: '1:1',
    name: 'Layer',
    type: 'FRAME',
    pageIndex: 0,
    depth: 0,
    visible: true,
    effectivelyHidden: false,
    locked: false,
    opacity: 1,
    effectiveOpacity: 1,
    width: 10,
    height: 10,
    fills: [],
    strokes: [],
    strokeWeights: null,
    corners: null,
    styles: { fill: null, stroke: null, text: null, effect: null, grid: null },
    boundVariables: { byField: {}, cornerRadiusFullyBound: false, strokeWeightFullyBound: false },
    autoLayout: null,
    text: null,
    component: null,
    insideInstance: false,
    childCount: 0,
    ...over,
  };
}

function snapshot(
  nodes: readonly NodeSnapshot[],
  pages = [{ id: '0:1', name: 'Page 1', nodeCount: nodes.length }],
): FileSnapshot {
  return {
    schemaVersion: 1,
    capturedAt: '2026-08-09T00:00:00.000Z',
    scope: { kind: 'file' },
    fileName: 'Test',
    stats: {
      nodesVisited: nodes.length,
      pagesScanned: pages.length,
      durationMs: 0,
      truncated: false,
      truncatedReason: null,
      excludedCount: 0,
    },
    eligibleNodes: {
      colour: 0,
      typography: 0,
      layout: 0,
      spacing: 0,
      component: 0,
      variable: 0,
    },
    pages,
    nodes,
    parentIndex: nodes.map(() => NO_PARENT),
    localStyles: [],
    localVariables: [],
    variableCollections: [],
  };
}

function context(file: FileSnapshot, maxOccurrenceDetails = 500): AnalyserContext {
  return {
    snapshot: file,
    eligibility: runExclusionPipeline(file, DEFAULT_PROJECT_SETTINGS),
    project: DEFAULT_PROJECT_SETTINGS,
    performance: { ...DEFAULT_USER_SETTINGS.performance, maxOccurrenceDetails },
    nextIssueOrdinal: createOrdinals(),
  };
}

describe('fingerprints', () => {
  it('builds a node fingerprint from the rule and the node id', () => {
    expect(nodeFingerprint('DSA-CMP-003', '12:34')).toBe('DSA-CMP-003|12:34');
  });

  it('builds a value fingerprint from the rule and the canonical value', () => {
    expect(valueFingerprint('DSA-COL-001', '#FF0000FF')).toBe('DSA-COL-001|#FF0000FF');
  });

  it('keeps the two kinds distinguishable', () => {
    // Two rules with the same suffix must not collide, or suppressing one suppresses both.
    expect(nodeFingerprint('DSA-COL-001', 'x')).not.toBe(valueFingerprint('DSA-COL-002', 'x'));
  });
});

describe('node references', () => {
  it('denormalises name, type and page name', () => {
    const file = snapshot([node({ id: '9:9', name: 'Button', type: 'COMPONENT' })]);
    expect(nodeRef(file, 0)).toEqual({
      id: '9:9',
      name: 'Button',
      type: 'COMPONENT',
      pageId: '0:1',
      pageName: 'Page 1',
    });
  });

  it('returns null for an index that is not in the snapshot', () => {
    // A rule holding a stale index is a bug, but returning `undefined` into a `NodeRef`
    // slot would put `undefined.name` in front of a user. Null is checkable.
    expect(nodeRef(snapshot([node()]), 5)).toBeNull();
    expect(nodeRef(snapshot([]), 0)).toBeNull();
  });

  it('degrades to empty page fields rather than throwing', () => {
    /*
     * A node whose `pageIndex` points past the page list. Only reachable from a truncated
     * or hand-edited snapshot — but a fixture is a file on disk that anyone can edit, and
     * a crash while rendering a report is worse than a row with a blank page name.
     */
    const file = snapshot([node({ pageIndex: 7 })]);
    expect(nodeRef(file, 0)).toMatchObject({ pageId: '', pageName: '' });
  });

  it('omits path, which is populated lazily', () => {
    // `DATA_MODEL.md` §3.2 — computing ancestor names for every node is expensive and the
    // UI only needs them when a row is expanded.
    expect(nodeRef(snapshot([node()]), 0)).not.toHaveProperty('path');
  });
});

describe('building an issue', () => {
  const file = snapshot(Array.from({ length: 12 }, (_, i) => node({ id: `n${String(i)}` })));

  const draft = {
    ruleId: 'DSA-COL-001' as const,
    title: 'title',
    detail: 'detail',
    fingerprint: 'DSA-COL-001|#FF0000FF',
    nodeIndices: [0, 1, 2],
  };

  it('takes severity, confidence and category from the registry', () => {
    // Not from the rule's own code. A rule that set its own severity would drift from
    // `RULES.md`, and the registry is generated from it.
    const issue = buildIssue(context(file), draft);
    expect(issue.severity).toBe('medium');
    expect(issue.confidence).toBe('certain');
    expect(issue.category).toBe('colour');
  });

  it('numbers issues sequentially rather than randomly', () => {
    // `HEALTH_SCORE.md` §11.8 requires identical output for identical input, so an id
    // cannot come from `Math.random()`.
    const shared = context(file);
    expect([buildIssue(shared, draft).id, buildIssue(shared, draft).id]).toEqual([
      'DSA-COL-001-1',
      'DSA-COL-001-2',
    ]);
  });

  it('caps occurrences and never caps the count', () => {
    const issue = buildIssue(context(file, 4), { ...draft, nodeIndices: [0, 1, 2, 3, 4, 5, 6] });
    expect(issue.occurrences).toHaveLength(4);
    expect(issue.occurrenceCount).toBe(7);
  });

  it('prefers an explicit occurrence count', () => {
    // Cluster rules need this: the issue is about a set of values, and the count is the
    // total across all of them rather than the number of distinct nodes.
    expect(buildIssue(context(file), { ...draft, occurrenceCount: 99 }).occurrenceCount).toBe(99);
  });

  it('skips indices that resolve to nothing without shortening the count', () => {
    const issue = buildIssue(context(file), { ...draft, nodeIndices: [0, 999, 1] });
    expect(issue.occurrences).toHaveLength(2);
    expect(issue.occurrenceCount).toBe(3);
  });

  it('omits evidence when there is none, rather than carrying undefined', () => {
    // `exactOptionalPropertyTypes` distinguishes an absent key from an explicit
    // `undefined`, and the latter survives structured clone as a present key.
    expect('evidence' in buildIssue(context(file), draft)).toBe(false);
  });

  it('carries evidence when a rule supplies it', () => {
    const issue = buildIssue(context(file), { ...draft, evidence: { category: 'colour' } });
    expect(issue.evidence).toEqual({ category: 'colour' });
  });

  it('never claims an issue is suppressed', () => {
    // Suppression is resolved against the fingerprint by the persistence layer — M6. A
    // rule cannot know, and guessing `true` would hide a real finding.
    expect(buildIssue(context(file), draft).suppressed).toBe(false);
  });

  it('handles an issue with no occurrences', () => {
    // `DSA-COL-003` is about a style, not a node.
    const issue = buildIssue(context(file), { ...draft, nodeIndices: [], occurrenceCount: 1 });
    expect(issue.occurrences).toEqual([]);
    expect(issue.occurrenceCount).toBe(1);
  });
});

describe('plural', () => {
  it('uses the singular for one', () => {
    expect(plural(1, 'layer')).toBe('1 layer');
  });

  it('uses the plural for zero and for many', () => {
    // Zero takes the plural in English: "0 layers", not "0 layer".
    expect(plural(0, 'layer')).toBe('0 layers');
    expect(plural(47, 'layer')).toBe('47 layers');
  });

  it('accepts an irregular plural', () => {
    expect(plural(2, 'style', 'styles')).toBe('2 styles');
    expect(plural(3, 'child', 'children')).toBe('3 children');
  });
});

describe('ordinals', () => {
  it('starts at one and increments', () => {
    const next = createOrdinals();
    expect([next(), next(), next()]).toEqual([1, 2, 3]);
  });

  it('is independent per instance', () => {
    // One counter per scan run, so two runs produce the same ids rather than continuing
    // from wherever the last one stopped.
    expect(createOrdinals()()).toBe(createOrdinals()());
  });
});
