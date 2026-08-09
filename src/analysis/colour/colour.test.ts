import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PROJECT_SETTINGS,
  DEFAULT_USER_SETTINGS,
  NO_PARENT,
  type FileSnapshot,
  type NodeSnapshot,
  type PaintSnapshot,
  type ProjectSettings,
  type ScanScope,
  type StyleSnapshot,
} from '../../types/index';
import { deriveThresholds } from '../../utils/index';
import { runExclusionPipeline } from '../exclusions/pipeline';
import { analyseColour } from './index';
import { clusterPalette, clusterSuppressionKeys } from './cluster';
import { buildPalette, DISTINCT_COLOUR_CAP, indexPaintStyles } from './palette';

/**
 * The colour analyser, against `COLOUR_SIMILARITY.md` §10 and `RULES.md` §2.
 *
 * The worked examples in §10 are the fixtures the specification nominated, so the
 * clustering assertions use its hex values and its stated outcomes. Everything runs on a
 * plain object graph with no Figma anywhere — the property `analysis/` exists to keep.
 */

// ── Fixtures ────────────────────────────────────────────────────────────────

function solid(hex: string, over: Partial<PaintSnapshot> = {}): PaintSnapshot {
  const value = Number.parseInt(hex.replace('#', ''), 16);
  return {
    kind: 'solid',
    visible: true,
    opacity: 1,
    colour: {
      r: ((value >> 16) & 0xff) / 255,
      g: ((value >> 8) & 0xff) / 255,
      b: (value & 0xff) / 255,
      a: 1,
    },
    ...over,
  };
}

function node(over: Partial<NodeSnapshot> = {}): NodeSnapshot {
  return {
    id: over.id ?? '1:1',
    name: 'Layer',
    type: 'FRAME',
    pageIndex: 0,
    depth: 0,
    visible: true,
    effectivelyHidden: false,
    locked: false,
    opacity: 1,
    effectiveOpacity: 1,
    width: 100,
    height: 100,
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

/** `count` plain frames each carrying one fill of `hex`. */
function filled(hex: string, count: number, over: Partial<NodeSnapshot> = {}): NodeSnapshot[] {
  return Array.from({ length: count }, (_, i) =>
    node({ id: `${hex}:${String(i)}`, fills: [solid(hex)], ...over }),
  );
}

function snapshot(nodes: readonly NodeSnapshot[], over: Partial<FileSnapshot> = {}): FileSnapshot {
  return {
    schemaVersion: 1,
    capturedAt: '2026-08-09T00:00:00.000Z',
    scope: { kind: 'file' } satisfies ScanScope,
    fileName: 'Test',
    stats: {
      nodesVisited: nodes.length,
      pagesScanned: 1,
      durationMs: 0,
      truncated: false,
      truncatedReason: null,
      excludedCount: 0,
    },
    eligibleNodes: {
      colour: nodes.length,
      typography: 0,
      layout: 0,
      spacing: 0,
      component: 0,
      variable: 0,
    },
    pages: [{ id: '0:1', name: 'Page 1', nodeCount: nodes.length }],
    nodes,
    parentIndex: nodes.map(() => NO_PARENT),
    localStyles: [],
    localVariables: [],
    variableCollections: [],
    ...over,
  };
}

function paintStyle(id: string, name: string, hex: string): StyleSnapshot {
  return { id, name, type: 'paint', isRemote: false, paints: [solid(hex)] };
}

function settings(over: Partial<ProjectSettings['detection']> = {}): ProjectSettings {
  return {
    ...DEFAULT_PROJECT_SETTINGS,
    detection: { ...DEFAULT_PROJECT_SETTINGS.detection, ...over },
  };
}

/** Runs the real exclusion pipeline, then the analyser. Nothing about colour is stubbed. */
function analyse(file: FileSnapshot, project: ProjectSettings = settings()) {
  return analyseColour(file, {
    project,
    performance: DEFAULT_USER_SETTINGS.performance,
    eligibility: runExclusionPipeline(file, project),
  });
}

const idsOf = (analysis: ReturnType<typeof analyse>, ruleId: string) =>
  analysis.issues.filter((issue) => issue.ruleId === ruleId);

// ── Palette ─────────────────────────────────────────────────────────────────

describe('the palette', () => {
  const eligibilityFor = (file: FileSnapshot) => runExclusionPipeline(file, settings());
  const palette = (file: FileSnapshot, ignoreAlphaBelow = 0.05) =>
    buildPalette(file, { ignoreAlphaBelow, eligibility: eligibilityFor(file) });

  it('collects one entry per distinct colour, not per paint', () => {
    // The structural optimisation §9.1 calls the most important in the category: a file
    // may carry 600,000 paints and 2,000 distinct colours.
    const file = snapshot([...filled('#FF0000', 40), ...filled('#00FF00', 25)]);
    const result = palette(file);

    expect(result.byKey.size).toBe(2);
    expect(result.paintsSeen).toBe(65);
    expect(result.byKey.get('#FF0000FF')?.occurrences).toBe(40);
  });

  it('records fills and strokes as separate uses of the same colour', () => {
    const file = snapshot([node({ fills: [solid('#FF0000')], strokes: [solid('#FF0000')] })]);
    const uses = palette(file).byKey.get('#FF0000FF')?.uses ?? [];

    expect(uses.map((use) => use.slot)).toEqual(['fill', 'stroke']);
  });

  it('excludes invisible paints', () => {
    /*
     * The node carries a visible stroke as well, and it has to. A node whose *only* paint
     * is invisible is a fully transparent node, which `IGNORE_HEURISTICS.md` §9.2 excludes
     * before the palette ever sees it — so a single-fill fixture would pass this test
     * without exercising the paint-level filter at all.
     *
     * Two complementary filters, and this asserts the inner one.
     */
    const file = snapshot([
      node({ fills: [solid('#FF0000', { visible: false })], strokes: [solid('#00FF00')] }),
    ]);

    expect([...palette(file).byKey.keys()]).toEqual(['#00FF00FF']);
    // Both paints were examined; only one produced an entry. The two numbers answer
    // different questions.
    expect(palette(file).paintsSeen).toBe(2);
  });

  it('excludes gradients, images, video and patterns', () => {
    /*
     * `SPEC.md` excludes them; gradient stops are a v1.1 candidate — §12.
     *
     * Each fixture carries a `colour` even though a real non-solid paint would not. Without
     * it the `paint.colour === undefined` check excludes them and the *kind* check is never
     * reached — the test would pass with `kind` ignored entirely.
     */
    for (const kind of ['gradient', 'image', 'video', 'pattern', 'unknown'] as const) {
      const file = snapshot([
        node({ fills: [{ ...solid('#FF0000'), kind }], strokes: [solid('#00FF00')] }),
      ]);
      expect([...palette(file).byKey.keys()]).toEqual(['#00FF00FF']);
    }
  });

  it('excludes paints below ignoreAlphaBelow', () => {
    // §2.5. At 2% opacity the paint renders as nothing, so its underlying value is
    // arbitrary and reporting it as a duplicate is noise about a decision nobody made.
    const file = snapshot([node({ fills: [solid('#FF0000', { opacity: 0.02 })] })]);
    expect(palette(file).byKey.size).toBe(0);
  });

  it('keeps a faint paint when the threshold is zero', () => {
    // Both directions on the boundary. `<` rather than `<=` so a threshold of 0 excludes
    // nothing at all rather than excluding fully transparent paints by accident. The
    // visible stroke keeps the *node* eligible — see the note above.
    const file = snapshot([
      node({ fills: [solid('#FF0000', { opacity: 0 })], strokes: [solid('#00FF00')] }),
    ]);

    expect(palette(file, 0.05).byKey.size).toBe(1);
    expect(palette(file, 0).byKey.size).toBe(2);
  });

  it('treats paint opacity as part of the colour', () => {
    // §2.3. `#FF0000` at 50% and at 100% are two paint definitions in Figma; they would
    // be two variables and two styles, and consolidating them would be wrong.
    const file = snapshot([
      node({ id: 'a', fills: [solid('#FF0000', { opacity: 0.5 })] }),
      node({ id: 'b', fills: [solid('#FF0000')] }),
    ]);

    expect([...palette(file).byKey.keys()].sort()).toEqual(['#FF000080', '#FF0000FF']);
  });

  it('respects colour eligibility from the exclusion pipeline', () => {
    // A hidden layer's paints must not enter the numerator, or it stops describing the
    // same population as `eligibleNodes` — the one invariant HEALTH_SCORE.md §4 cannot
    // survive losing.
    const file = snapshot([
      ...filled('#FF0000', 3),
      ...filled('#00FF00', 3, { visible: false, effectivelyHidden: true }),
    ]);

    expect([...palette(file).byKey.keys()]).toEqual(['#FF0000FF']);
  });

  it('separates bound from unbound uses', () => {
    const file = snapshot([
      node({ id: 'a', fills: [solid('#FF0000')] }),
      node({
        id: 'b',
        fills: [solid('#FF0000')],
        styles: { fill: 'S:1', stroke: null, text: null, effect: null, grid: null },
      }),
      node({ id: 'c', fills: [solid('#FF0000', { boundVariableId: 'V:1' })] }),
    ]);

    const entry = palette(file).byKey.get('#FF0000FF');
    expect(entry?.occurrences).toBe(3);
    expect(entry?.unboundOccurrences).toBe(1);
  });

  describe('the distinct-colour cap — §9.1', () => {
    const many = Array.from({ length: 30 }, (_, i) =>
      node({ id: `n${String(i)}`, fills: [solid(`#0000${i.toString(16).padStart(2, '0')}`)] }),
    );
    const file = snapshot(many);

    const withCap = (maxDistinctColours: number) =>
      buildPalette(file, {
        ignoreAlphaBelow: 0.05,
        eligibility: eligibilityFor(file),
        maxDistinctColours,
      });

    it('says so when it stops', () => {
      // A palette silently missing colours produces a *lower* duplicate count, which reads
      // as a healthier file — the failure `SPEC.md` §6.2 forbids.
      const result = withCap(10);
      expect(result.truncated).toBe(true);
      expect(result.byKey.size).toBe(10);
    });

    it('does not claim truncation when it fits', () => {
      const result = withCap(100);
      expect(result.truncated).toBe(false);
      expect(result.byKey.size).toBe(30);
    });

    it('keeps counting occurrences of the colours it did collect', () => {
      // A truncated palette is still internally consistent. Half-collected entries would
      // understate the very findings the cap was reached because of.
      const result = withCap(5);
      for (const entry of result.byKey.values()) {
        expect(entry.occurrences).toBe(entry.uses.length);
      }
    });

    it('defaults to the documented ceiling', () => {
      expect(DISTINCT_COLOUR_CAP).toBe(20_000);
      expect(
        buildPalette(file, { ignoreAlphaBelow: 0.05, eligibility: eligibilityFor(file) }).truncated,
      ).toBe(false);
    });
  });
});

// ── Style index ─────────────────────────────────────────────────────────────

describe('the paint style index', () => {
  it('indexes a single-paint style by its canonical value', () => {
    const file = snapshot([], { localStyles: [paintStyle('S:1', 'colour/danger', '#E5484D')] });
    expect(indexPaintStyles(file, 0.05).get('#E5484DFF')?.[0]?.name).toBe('colour/danger');
  });

  it('ignores a multi-paint style', () => {
    // A fill plus an overlay has no single canonical value, so DSA-COL-004 cannot claim a
    // raw colour "is" it. Indexing by the first paint would produce a fix that discards
    // the second — worse than not reporting.
    const style: StyleSnapshot = {
      id: 'S:2',
      name: 'gradient-ish',
      type: 'paint',
      isRemote: false,
      paints: [solid('#FF0000'), solid('#00FF00')],
    };
    expect(indexPaintStyles(snapshot([], { localStyles: [style] }), 0.05).size).toBe(0);
  });

  it('indexes remote styles too', () => {
    // `SETTINGS.md` §4.4 — a library style is a valid match target. That is the point of
    // a library.
    const style = { ...paintStyle('S:3', 'lib/blue', '#0A7AFF'), isRemote: true };
    expect(indexPaintStyles(snapshot([], { localStyles: [style] }), 0.05).size).toBe(1);
  });

  it('ignores non-paint styles', () => {
    const text: StyleSnapshot = { id: 'S:4', name: 'Body', type: 'text', isRemote: false };
    expect(indexPaintStyles(snapshot([], { localStyles: [text] }), 0.05).size).toBe(0);
  });
});

// ── Clustering · §10 ────────────────────────────────────────────────────────

describe('clustering — COLOUR_SIMILARITY.md §10', () => {
  function cluster(hexes: readonly string[], threshold = 2.0) {
    const nodes = hexes.flatMap((hex, i) => filled(hex, i === 0 ? 2 : 1));
    const file = snapshot(nodes);
    const palette = buildPalette(file, {
      ignoreAlphaBelow: 0.05,
      eligibility: runExclusionPipeline(file, settings()),
    });
    return clusterPalette(palette, deriveThresholds(threshold));
  }

  it('§10.1 clusters near-duplicate greys', () => {
    const result = cluster(['#1A1A1A', '#1B1B1B']);
    expect(result.clusters).toHaveLength(1);
    expect(result.clusters[0]?.members.map((m) => m.key)).toEqual(['#1A1A1AFF', '#1B1B1BFF']);
  });

  it('§10.2 clusters near-duplicate accent blues', () => {
    expect(cluster(['#0A7AFF', '#0B7BFE']).clusters).toHaveLength(1);
  });

  it('§10.3 clusters the pair CIE76 would have missed', () => {
    // CIE76 measures 6.382 and reports nothing; ΔE₀₀ measures 1.911. A design system's
    // accent is very often a saturated blue, so the cheaper metric would fail on the
    // most commonly duplicated colour in the file.
    expect(cluster(['#0000FF', '#0000F0']).clusters).toHaveLength(1);
  });

  it('§10.4 does not cluster the greens at the same RGB distance', () => {
    expect(cluster(['#00FF00', '#00F000']).clusters).toHaveLength(0);
  });

  it('§10.5 does not cluster deliberately distinct greens', () => {
    // ΔE₀₀ 5.528. A threshold above 5 would merge a plausible success green and brand
    // green, and the user would switch the rule off.
    expect(cluster(['#30A46C', '#46A758']).clusters).toHaveLength(0);
  });

  it('§10.6 does not cluster mid greys at ΔE 2.947', () => {
    expect(cluster(['#808080', '#888888']).clusters).toHaveLength(0);
  });

  it('§10.7 never compares across alpha buckets', () => {
    // §3.1. `#FF0000` at 20% and at 100% are a fill and its subdued companion.
    const nodes = [
      node({ id: 'a', fills: [solid('#FF0000', { opacity: 0.2 })] }),
      node({ id: 'b', fills: [solid('#FF0000')] }),
    ];
    const file = snapshot(nodes);
    const palette = buildPalette(file, {
      ignoreAlphaBelow: 0.05,
      eligibility: runExclusionPipeline(file, settings()),
    });

    expect(clusterPalette(palette, deriveThresholds(10)).clusters).toHaveLength(0);
  });

  it('§10.8 splits the grey ramp rather than reporting one cluster of six', () => {
    /*
     * The case §7.3 exists for. Every adjacent step is below ΔE₀₀ 2.0, so naive
     * single-link merges all six with an end-to-end diameter of 8.898 — "these six greys
     * are indistinguishable, consolidate on one" would be obviously wrong, and it would
     * happen on the first scan of any file with a well-built neutral ramp.
     */
    const ramp = ['#F5F5F5', '#EDEDED', '#E5E5E5', '#DDDDDD', '#D5D5D5', '#CDCDCD'];
    const result = cluster(ramp);

    expect(result.capSplits).toBeGreaterThan(0);
    for (const found of result.clusters) {
      expect(found.diameter).toBeLessThanOrEqual(deriveThresholds(2).diameter);
      expect(found.members.length).toBeLessThan(6);
    }
  });

  it('picks the most-used member as representative', () => {
    // §7.2. Aligning with the team's existing habit makes consolidation the smaller edit.
    const nodes = [...filled('#1A1A1A', 2), ...filled('#1B1B1B', 9)];
    const file = snapshot(nodes);
    const palette = buildPalette(file, {
      ignoreAlphaBelow: 0.05,
      eligibility: runExclusionPipeline(file, settings()),
    });

    expect(clusterPalette(palette, deriveThresholds(2)).clusters[0]?.representative).toBe(
      '#1B1B1BFF',
    );
  });

  it('breaks a representative tie by lowest canonical string', () => {
    // Determinism, which HEALTH_SCORE.md §11.8 requires. Without the tiebreak the
    // representative depends on Map insertion order, which depends on traversal order.
    const nodes = [...filled('#1A1A1A', 3), ...filled('#1B1B1B', 3)];
    const file = snapshot(nodes);
    const palette = buildPalette(file, {
      ignoreAlphaBelow: 0.05,
      eligibility: runExclusionPipeline(file, settings()),
    });

    expect(clusterPalette(palette, deriveThresholds(2)).clusters[0]?.representative).toBe(
      '#1A1A1AFF',
    );
  });

  it('orders equally sized clusters by representative', () => {
    // Two independent two-member clusters. Without the tiebreak their order depends on
    // union-find root discovery, which depends on the grid — so the report would reorder
    // itself between runs on the same file.
    const result = cluster(['#1A1A1A', '#1B1B1B', '#0A7AFF', '#0B7BFE']);

    expect(result.clusters).toHaveLength(2);
    const representatives = result.clusters.map((found) => found.representative);
    expect([...representatives].sort()).toEqual(representatives);
  });

  it('is deterministic across runs', () => {
    const ramp = ['#F5F5F5', '#EDEDED', '#E5E5E5', '#DDDDDD', '#D5D5D5', '#CDCDCD'];
    expect(JSON.stringify(cluster(ramp).clusters)).toBe(JSON.stringify(cluster(ramp).clusters));
  });

  it('prunes by L* within a single grid cell', () => {
    /*
     * §9.2 and §9.4. Neutral greys all sit at a* ≈ b* ≈ 0, so they land in **one**
     * `(a*, b*)` cell and the grid prunes nothing at all. Anything saved here is the L*
     * window alone, which is the sound bound §9.2 proves.
     *
     * A test on a colourful spread would have been satisfied by the grid and passed with
     * the L* window deleted.
     */
    const greys = Array.from(
      { length: 24 },
      (_, i) => `#${(i * 11).toString(16).padStart(2, '0').repeat(3)}`,
    );
    const result = cluster(greys);
    const allPairs = (greys.length * (greys.length - 1)) / 2;

    expect(result.pairsMeasured).toBeLessThan(allPairs / 2);
    expect(result.pairsMeasured).toBeGreaterThan(0);
  });

  it('measures each unordered pair exactly once', () => {
    // Two greys in one cell, within the L* window: exactly one comparison. Without the
    // `other <= index` guard the same pair is measured from both ends, which doubles the
    // work and, before the diameter fix, doubled every distance lookup too.
    expect(cluster(['#1A1A1A', '#1B1B1B']).pairsMeasured).toBe(1);
  });

  it('produces pairwise suppression keys, ordered symmetrically', () => {
    // §7.4 and DATA_MODEL.md §2.1. A three-member cluster produces three records, and
    // the lexicographic ordering makes the key symmetric.
    const keys = clusterSuppressionKeys('DSA-COL-002', {
      members: [
        { key: '#1B1B1BFF', occurrences: 5 },
        { key: '#1A1A1AFF', occurrences: 2 },
        { key: '#1C1C1CFF', occurrences: 1 },
      ],
      representative: '#1B1B1BFF',
      diameter: 0.6,
    });

    expect(keys).toEqual([
      'DSA-COL-002|#1A1A1AFF|#1B1B1BFF',
      'DSA-COL-002|#1A1A1AFF|#1C1C1CFF',
      'DSA-COL-002|#1B1B1BFF|#1C1C1CFF',
    ]);
  });
});

// ── DSA-COL-001 ─────────────────────────────────────────────────────────────

describe('DSA-COL-001 duplicate raw colour', () => {
  it('fires at the configured minimum', () => {
    expect(idsOf(analyse(snapshot(filled('#FF0000', 3))), 'DSA-COL-001')).toHaveLength(1);
  });

  it('does not fire below it', () => {
    // Both sides of the boundary. `duplicateColourMinNodes` defaults to 3.
    expect(idsOf(analyse(snapshot(filled('#FF0000', 2))), 'DSA-COL-001')).toHaveLength(0);
  });

  it('honours a changed threshold', () => {
    const project = settings({
      thresholds: { ...DEFAULT_PROJECT_SETTINGS.detection.thresholds, duplicateColourMinNodes: 10 },
    });
    expect(idsOf(analyse(snapshot(filled('#FF0000', 5)), project), 'DSA-COL-001')).toHaveLength(0);
  });

  it('does not fire when any use carries a style', () => {
    /*
     * "no paint style or variable is bound on any of them" — RULES.md. A colour on forty
     * layers where thirty carry a style is a team mid-migration, and reporting it is
     * telling them off for work in progress.
     */
    const nodes = [
      ...filled('#FF0000', 3),
      node({
        id: 'styled',
        fills: [solid('#FF0000')],
        styles: { fill: 'S:1', stroke: null, text: null, effect: null, grid: null },
      }),
    ];
    expect(idsOf(analyse(snapshot(nodes)), 'DSA-COL-001')).toHaveLength(0);
  });

  it('does not fire when any use has a bound variable', () => {
    const nodes = [
      ...filled('#FF0000', 3),
      node({ id: 'bound', fills: [solid('#FF0000', { boundVariableId: 'V:1' })] }),
    ];
    expect(idsOf(analyse(snapshot(nodes)), 'DSA-COL-001')).toHaveLength(0);
  });

  it('counts a layer once even when the colour is on both fill and stroke', () => {
    // One layer to fix, not two. Counting twice would inflate every finding on a bordered
    // component and make `duplicateColourMinNodes` mean something other than what it says.
    const nodes = Array.from({ length: 2 }, (_, i) =>
      node({ id: `both${String(i)}`, fills: [solid('#FF0000')], strokes: [solid('#FF0000')] }),
    );
    expect(idsOf(analyse(snapshot(nodes)), 'DSA-COL-001')).toHaveLength(0);
  });

  it('uses a value fingerprint that survives adding a layer', () => {
    /*
     * DATA_MODEL.md §2's motivating example: a finding covering 47 layers, a designer
     * adds a 48th. Hash the node set and the fingerprint changes, the suppression stops
     * matching, and 48 dismissed issues reappear.
     */
    const three = idsOf(analyse(snapshot(filled('#FF0000', 3))), 'DSA-COL-001')[0];
    const four = idsOf(analyse(snapshot(filled('#FF0000', 4))), 'DSA-COL-001')[0];

    expect(three?.fingerprint).toBe('DSA-COL-001|#FF0000FF');
    expect(four?.fingerprint).toBe(three?.fingerprint);
  });

  it('reports the exact count even when occurrence details are capped', () => {
    // DATA_MODEL.md §8. Deriving the count from the truncated array would understate
    // every large finding, so a file with 600 duplicates would score better than one
    // with 60.
    const file = snapshot(filled('#FF0000', 40));
    const analysis = analyseColour(file, {
      project: settings(),
      performance: { ...DEFAULT_USER_SETTINGS.performance, maxOccurrenceDetails: 5 },
      eligibility: runExclusionPipeline(file, settings()),
    });
    const issue = analysis.issues.find((i) => i.ruleId === 'DSA-COL-001');

    expect(issue?.occurrences).toHaveLength(5);
    expect(issue?.occurrenceCount).toBe(40);
  });

  it('carries the rule registry severity and confidence', () => {
    const issue = idsOf(analyse(snapshot(filled('#FF0000', 3))), 'DSA-COL-001')[0];
    expect(issue?.severity).toBe('medium');
    expect(issue?.confidence).toBe('certain');
    expect(issue?.category).toBe('colour');
  });

  it('denormalises the page name onto each occurrence', () => {
    // DATA_MODEL.md §3.2 — the iframe cannot query Figma, so without this it would need
    // a round trip per row.
    const issue = idsOf(analyse(snapshot(filled('#FF0000', 3))), 'DSA-COL-001')[0];
    expect(issue?.occurrences[0]?.pageName).toBe('Page 1');
  });
});

// ── DSA-COL-002 ─────────────────────────────────────────────────────────────

describe('DSA-COL-002 near-duplicate colour', () => {
  const nearDuplicates = snapshot([...filled('#1A1A1A', 5), ...filled('#1B1B1B', 2)]);

  it('reports a cluster with its members and counts', () => {
    const issue = idsOf(analyse(nearDuplicates), 'DSA-COL-002')[0];
    expect(issue?.detail).toContain('#1A1A1AFF (5)');
    expect(issue?.detail).toContain('#1B1B1BFF (2)');
  });

  it('recommends the most-used member', () => {
    expect(idsOf(analyse(nearDuplicates), 'DSA-COL-002')[0]?.detail).toContain(
      'Consolidate on #1A1A1AFF',
    );
  });

  it('counts occurrences across every member, not deduplicated nodes', () => {
    /*
     * The finding is about how much of the file the drift touches.
     *
     * The fixture deliberately puts two cluster members on a **single** node — one on the
     * fill, one on the stroke. Seven uses across four nodes, so a count derived from the
     * deduplicated node list would read 4. With one colour per node the two numbers
     * coincide and the assertion tests nothing.
     */
    const shared = node({ id: 'both', fills: [solid('#1A1A1A')], strokes: [solid('#1B1B1B')] });
    const file = snapshot([shared, ...filled('#1A1A1A', 4), ...filled('#1B1B1B', 1)]);

    const issue = idsOf(analyse(file), 'DSA-COL-002')[0];
    expect(issue?.occurrenceCount).toBe(7);
    expect(issue?.occurrences).toHaveLength(6);
  });

  it('is probable rather than certain', () => {
    // Severity is how much it matters; confidence is how sure we are. RULES.md weights
    // this rule *higher* than exact duplication while calling it less certain.
    expect(idsOf(analyse(nearDuplicates), 'DSA-COL-002')[0]?.confidence).toBe('probable');
  });

  it('reports nothing on a file with one colour', () => {
    expect(idsOf(analyse(snapshot(filled('#FF0000', 10))), 'DSA-COL-002')).toHaveLength(0);
  });

  it('widens with the threshold', () => {
    // #808080 → #888888 is ΔE 2.947: outside the default, inside a threshold of 3.
    const file = snapshot([...filled('#808080', 2), ...filled('#888888', 2)]);
    expect(idsOf(analyse(file), 'DSA-COL-002')).toHaveLength(0);
    expect(
      idsOf(
        analyse(file, settings({ colour: { similarityThreshold: 3, ignoreAlphaBelow: 0.05 } })),
        'DSA-COL-002',
      ),
    ).toHaveLength(1);
  });
});

// ── DSA-COL-003 ─────────────────────────────────────────────────────────────

describe('DSA-COL-003 unused local colour style', () => {
  const unused = { localStyles: [paintStyle('S:1', 'colour/legacy', '#123456')] };

  it('reports a local style with no references', () => {
    expect(idsOf(analyse(snapshot([], unused)), 'DSA-COL-003')).toHaveLength(1);
  });

  it('hedges its language', () => {
    // RULES.md: usage is only decidable within a file, and confidently telling a
    // design-system owner to delete a live token is the fastest way to lose their trust.
    const issue = idsOf(analyse(snapshot([], unused)), 'DSA-COL-003')[0];
    expect(issue?.detail).toContain('Verify before removing');
    expect(issue?.confidence).toBe('heuristic');
  });

  it('never runs outside file scope', () => {
    // A style used on page four is not unused, and a page scan cannot know that.
    for (const scope of [{ kind: 'page', pageId: '0:1' }, { kind: 'selection' }] as const) {
      const file = snapshot([], { ...unused, scope });
      expect(idsOf(analyse(file), 'DSA-COL-003')).toHaveLength(0);
    }
  });

  it('does not report a remote style', () => {
    const remote = {
      localStyles: [{ ...paintStyle('S:2', 'lib/blue', '#0A7AFF'), isRemote: true }],
    };
    expect(idsOf(analyse(snapshot([], remote)), 'DSA-COL-003')).toHaveLength(0);
  });

  it('does not report a style applied as a stroke rather than a fill', () => {
    // Both slots carry a style id, and a rule that only consulted `styles.fill` would
    // report a live stroke style as unused.
    const stroked = node({
      strokes: [solid('#123456')],
      styles: { fill: null, stroke: 'S:1', text: null, effect: null, grid: null },
    });
    expect(idsOf(analyse(snapshot([stroked], unused)), 'DSA-COL-003')).toHaveLength(0);
  });

  it('does not report a style that is applied', () => {
    const applied = node({
      fills: [solid('#123456')],
      styles: { fill: 'S:1', stroke: null, text: null, effect: null, grid: null },
    });
    expect(idsOf(analyse(snapshot([applied], unused)), 'DSA-COL-003')).toHaveLength(0);
  });

  it('does not report a style applied to a slot whose paints were filtered out', () => {
    /*
     * The style is applied; its paint happens to be invisible, so it never reaches the
     * palette. Reporting it would be a finding produced by our own filter rather than by
     * anything in the file.
     */
    const hiddenPaint = node({
      fills: [solid('#123456', { visible: false })],
      styles: { fill: 'S:1', stroke: null, text: null, effect: null, grid: null },
    });
    expect(idsOf(analyse(snapshot([hiddenPaint], unused)), 'DSA-COL-003')).toHaveLength(0);
  });

  it('carries no node occurrences but counts as one finding', () => {
    const issue = idsOf(analyse(snapshot([], unused)), 'DSA-COL-003')[0];
    expect(issue?.occurrences).toEqual([]);
    expect(issue?.occurrenceCount).toBe(1);
  });
});

// ── DSA-COL-004 ─────────────────────────────────────────────────────────────

describe('DSA-COL-004 raw colour matches an existing style', () => {
  const withStyle = { localStyles: [paintStyle('S:1', 'colour/danger', '#E5484D')] };

  it('reports a raw colour that exactly matches a style', () => {
    const file = snapshot(filled('#E5484D', 2), withStyle);
    const issue = idsOf(analyse(file), 'DSA-COL-004')[0];

    expect(issue?.title).toContain('colour/danger');
    expect(issue?.occurrenceCount).toBe(2);
  });

  it('fires on a single layer', () => {
    // Unlike COL-001 there is no minimum: the team already made the decision, so one
    // layer that missed it is a real finding.
    expect(idsOf(analyse(snapshot(filled('#E5484D', 1), withStyle)), 'DSA-COL-004')).toHaveLength(
      1,
    );
  });

  it('does not report a near match', () => {
    // §8.1 — exact equality, no tolerance. Claiming #E5484D "is" colour/danger when the
    // style holds #E5484E would produce an auto-fix that silently changes the design.
    expect(idsOf(analyse(snapshot(filled('#E5484E', 3), withStyle)), 'DSA-COL-004')).toHaveLength(
      0,
    );
  });

  it('does not report a layer that already has a style', () => {
    const styled = node({
      fills: [solid('#E5484D')],
      styles: { fill: 'S:1', stroke: null, text: null, effect: null, grid: null },
    });
    expect(idsOf(analyse(snapshot([styled], withStyle)), 'DSA-COL-004')).toHaveLength(0);
  });

  it('mentions when several styles share the value', () => {
    const two = {
      localStyles: [
        paintStyle('S:1', 'colour/danger', '#E5484D'),
        paintStyle('S:2', 'colour/error', '#E5484D'),
      ],
    };
    expect(idsOf(analyse(snapshot(filled('#E5484D', 1), two)), 'DSA-COL-004')[0]?.detail).toContain(
      '1 other style',
    );
  });

  it('is high severity and certain', () => {
    // The highest-value, lowest-risk finding in the category: the team already decided,
    // the layer just did not get the memo.
    const issue = idsOf(analyse(snapshot(filled('#E5484D', 1), withStyle)), 'DSA-COL-004')[0];
    expect(issue?.severity).toBe('high');
    expect(issue?.confidence).toBe('certain');
  });
});

// ── The analyser as a whole ─────────────────────────────────────────────────

describe('the analyser', () => {
  it('produces no issues on an empty snapshot', () => {
    expect(analyse(snapshot([])).issues).toEqual([]);
  });

  it('gives every issue a distinct id', () => {
    const file = snapshot(
      [...filled('#FF0000', 3), ...filled('#00FF00', 4), ...filled('#0000FF', 5)],
      { localStyles: [paintStyle('S:1', 'unused', '#ABCDEF')] },
    );
    const ids = analyse(file).issues.map((issue) => issue.id);

    expect(new Set(ids).size).toBe(ids.length);
  });

  it('produces byte-identical output for identical input', () => {
    // HEALTH_SCORE.md §11.8. An ordinal counter rather than a random id, and every sort
    // has a tiebreak, precisely so this holds.
    const file = snapshot([
      ...filled('#1A1A1A', 5),
      ...filled('#1B1B1B', 2),
      ...filled('#FF0000', 3),
    ]);
    expect(JSON.stringify(analyse(file).issues)).toBe(JSON.stringify(analyse(file).issues));
  });

  it('marks nothing as suppressed', () => {
    // Suppression is applied by the persistence layer against the fingerprint — M6. A
    // rule cannot know it, and guessing would be a claim rather than a default.
    const file = snapshot(filled('#FF0000', 3));
    expect(analyse(file).issues.every((issue) => !issue.suppressed)).toBe(true);
  });

  it('reports the thresholds it used', () => {
    // So the UI can explain the number. §5.3 — explicability is a product requirement.
    expect(analyse(snapshot([])).thresholds.t).toBe(2);
  });

  it('does not report colours on excluded nodes', () => {
    const icons = Array.from({ length: 4 }, (_, i) =>
      node({
        id: `icon-${String(i)}`,
        name: 'icon/search',
        type: 'GROUP',
        width: 24,
        height: 24,
        childCount: 0,
        fills: [solid('#FF0000')],
      }),
    );

    // Icons keep *colour* eligibility per IGNORE_HEURISTICS.md §1 — auditing an icon's
    // fill is one of the highest-value checks in the product — so these must still be
    // reported. Locked layers are the opposite case.
    expect(idsOf(analyse(snapshot(icons)), 'DSA-COL-001')).toHaveLength(1);

    const locked = filled('#00FF00', 4, { locked: true });
    const project = settings();
    const withLock: ProjectSettings = {
      ...project,
      exclusions: { ...project.exclusions, ignoreLockedLayers: true },
    };
    expect(idsOf(analyse(snapshot(locked), withLock), 'DSA-COL-001')).toHaveLength(0);
  });
});
