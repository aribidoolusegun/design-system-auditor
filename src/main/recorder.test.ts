import { describe, expect, it } from 'vitest';
import { NO_PARENT, type FileSnapshot, type SnapshotStats } from '../types/index';
import { fixtureFilename, recordSnapshot } from './recorder';

function snapshot(nodeCount: number, stats: Partial<SnapshotStats> = {}): FileSnapshot {
  return {
    schemaVersion: 1,
    capturedAt: '2026-08-09T12:34:56.789Z',
    scope: { kind: 'file' },
    fileName: 'Design System',
    stats: {
      nodesVisited: nodeCount,
      pagesScanned: 1,
      durationMs: 12,
      truncated: false,
      truncatedReason: null,
      excludedCount: 0,
      ...stats,
    },
    eligibleNodes: {
      colour: 0,
      typography: 0,
      layout: 0,
      spacing: 0,
      component: 0,
      variable: 0,
    },
    pages: [{ id: 'p', name: 'Page 1', nodeCount }],
    nodes: Array.from({ length: nodeCount }, (_, i) => ({
      id: `${String(i)}:1`,
      name: 'Node',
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
    })),
    parentIndex: Array.from({ length: nodeCount }, () => NO_PARENT),
    localStyles: [],
    localVariables: [],
    variableCollections: [],
  };
}

describe('recording a snapshot', () => {
  it('serialises a small snapshot and reports its size', () => {
    const recorded = recordSnapshot(snapshot(3), 100);

    expect(recorded.omitted).toBeNull();
    expect(recorded.json).not.toBeNull();
    expect(recorded.bytes).toBe(recorded.json?.length);
  });

  it('round-trips to an identical snapshot', () => {
    // The point of a fixture is that `loadFixture` returns what was recorded. A
    // serialiser that drops a field produces a fixture that tests the wrong thing,
    // and the failure appears in an analyser months later.
    const original = snapshot(4);
    const parsed = JSON.parse(recordSnapshot(original, 100).json ?? '') as FileSnapshot;

    expect(parsed).toEqual(original);
  });

  it('indents, so a fixture is reviewable in a diff', () => {
    const json = recordSnapshot(snapshot(2), 100).json ?? '';
    expect(json).toContain('\n  ');
    expect(json.split('\n').length).toBeGreaterThan(10);
  });

  it('omits the JSON above the ceiling but says so', () => {
    const recorded = recordSnapshot(snapshot(11), 10);

    expect(recorded.json).toBeNull();
    expect(recorded.omitted).toBe('above-ceiling');
    expect(recorded.bytes).toBeNull();
  });

  it('records exactly at the ceiling', () => {
    // Boundary asserted in both directions. `>` and `>=` are one character apart and
    // a test on only the excluding side cannot tell them apart.
    expect(recordSnapshot(snapshot(10), 10).omitted).toBeNull();
    expect(recordSnapshot(snapshot(11), 10).omitted).toBe('above-ceiling');
  });

  it('refuses to record a cancelled scan', () => {
    // A partial fixture is indistinguishable from a complete one once it is on disk,
    // and every test that loads it then measures a file that stops halfway through.
    const cancelled = snapshot(3, { truncated: true, truncatedReason: 'cancelled' });
    const recorded = recordSnapshot(cancelled, 100);

    expect(recorded.json).toBeNull();
    expect(recorded.omitted).toBe('cancelled');
  });

  it('still records a scan truncated by a ceiling or a timeout', () => {
    // Only cancellation is refused. A `max-nodes` stop is a deliberate, reproducible
    // boundary and its snapshot is a legitimate fixture for exactly that case.
    for (const reason of ['max-nodes', 'timeout'] as const) {
      const truncated = snapshot(3, { truncated: true, truncatedReason: reason });
      expect(recordSnapshot(truncated, 100).omitted).toBeNull();
    }
  });

  it('checks cancellation before the ceiling', () => {
    // Both apply. The cancellation is the more useful thing to report — "too large"
    // would send the user off to scan a smaller scope for no reason.
    const both = snapshot(50, { truncated: true, truncatedReason: 'cancelled' });
    expect(recordSnapshot(both, 10).omitted).toBe('cancelled');
  });

  it('records an empty snapshot rather than treating it as a failure', () => {
    const recorded = recordSnapshot(snapshot(0), 10);
    expect(recorded.omitted).toBeNull();
    expect(recorded.json).toContain('"nodes": []');
  });
});

describe('fixture filenames', () => {
  it('slugs the file name and stamps the time', () => {
    expect(fixtureFilename('Design System', '2026-08-09T12:34:56.789Z')).toBe(
      'design-system-20260809T123456Z.json',
    );
  });

  it('strips characters that are legal in Figma and not in a path', () => {
    // All of these are perfectly ordinary Figma file names.
    expect(fixtureFilename('Web / iOS "v2" 🎨', '2026-08-09T00:00:00.000Z')).toBe(
      'web-ios-v2-20260809T000000Z.json',
    );
  });

  it('falls back rather than producing a nameless file', () => {
    // A name of nothing but punctuation slugs to the empty string, and
    // `-20260809T000000Z.json` is a file the user cannot identify.
    expect(fixtureFilename('🎨🎨🎨', '2026-08-09T00:00:00.000Z')).toBe(
      'snapshot-20260809T000000Z.json',
    );
  });

  it('caps the slug so the name stays usable', () => {
    const name = fixtureFilename('a'.repeat(200), '2026-08-09T00:00:00.000Z');
    expect(name.startsWith(`${'a'.repeat(48)}-`)).toBe(true);
  });

  it('distinguishes two recordings of the same file', () => {
    // The common case is recording the same file repeatedly while chasing something.
    // A stable name silently overwrites the comparison that was the point.
    const first = fixtureFilename('Same', '2026-08-09T12:00:00.000Z');
    const second = fixtureFilename('Same', '2026-08-09T12:00:01.000Z');
    expect(first).not.toBe(second);
  });
});
