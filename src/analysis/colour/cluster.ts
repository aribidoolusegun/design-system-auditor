/**
 * Perceptual clustering — `COLOUR_SIMILARITY.md` §7 and §9.
 *
 * Eight stages, in §7.1's order: bucket by alpha and blend mode, convert once per
 * distinct colour, prune by L\*, index on `(a*, b*)`, measure exact ΔE₀₀ on the
 * survivors, union-find, enforce the diameter cap, emit clusters of two or more.
 *
 * **Both index stages are sound bounds, not heuristics.** §9.2 proves
 * `|ΔL*| > 1.75·T ⟹ ΔE₀₀ > T` from the `S_L` maximum of 1.7472, and §9.3 corrects
 * `ARCHITECTURE.md` §6.3's grid edge from `T` to `8·T` because the observed
 * `CIE76 / ΔE₀₀` ratio reaches 7.0 in the saturated blue region. A pre-filter at `T`
 * would discard genuine near-duplicates and the rule would simply under-report — the
 * silent failure this document exists to prevent.
 */

import { deltaE2000, toLab, type ColourThresholds, type Lab } from '../../utils/index';
import type { Palette } from './palette';

export interface ClusterMember {
  readonly key: string;
  readonly occurrences: number;
}

export interface ColourCluster {
  /** Every member, ordered by occurrences descending then key ascending. */
  readonly members: readonly ClusterMember[];
  /**
   * The member to consolidate on — §7.2.
   *
   * Highest occurrence count, ties broken by lowest canonical string. Choosing the
   * most-used member means the recommendation aligns with the team's existing habit
   * and makes the consolidation the smaller edit; the tiebreak makes it deterministic,
   * which `HEALTH_SCORE.md` §11.8 requires.
   */
  readonly representative: string;
  /** Maximum pairwise ΔE₀₀ within the cluster. */
  readonly diameter: number;
}

export interface ClusterResult {
  readonly clusters: readonly ColourCluster[];
  /** Candidate pairs that survived indexing and were measured. Reported for the benchmark. */
  readonly pairsMeasured: number;
  /** Clusters split by the diameter cap — §7.3. */
  readonly capSplits: number;
}

interface Point {
  readonly key: string;
  readonly lab: Lab;
  readonly occurrences: number;
}

/** Union-find with path compression. Small enough that union by size is not worth it. */
class DisjointSet {
  private readonly parent = new Map<string, string>();

  find(key: string): string {
    const seen = this.parent.get(key);
    if (seen === undefined) {
      this.parent.set(key, key);
      return key;
    }
    if (seen === key) return key;
    const root = this.find(seen);
    this.parent.set(key, root);
    return root;
  }

  union(one: string, two: string): void {
    const a = this.find(one);
    const b = this.find(two);
    if (a !== b) this.parent.set(a, b);
  }
}

/** `(a*, b*)` cell coordinates at the given edge length. */
const cellOf = (lab: Lab, edge: number): string =>
  `${String(Math.floor(lab.a / edge))},${String(Math.floor(lab.b / edge))}`;

export function clusterPalette(palette: Palette, thresholds: ColourThresholds): ClusterResult {
  const buckets = new Map<string, Point[]>();

  for (const entry of palette.byKey.values()) {
    const point: Point = {
      key: entry.key,
      lab: toLab(entry.quantised),
      occurrences: entry.occurrences,
    };
    const existing = buckets.get(entry.bucket);
    if (existing === undefined) buckets.set(entry.bucket, [point]);
    else existing.push(point);
  }

  const pairs: { a: Point; b: Point }[] = [];
  let pairsMeasured = 0;

  for (const points of buckets.values()) {
    // Sorted by L*, so the pruning window below is a forward sweep rather than a
    // comparison against every other colour — §9.2.
    const sorted = [...points].sort(
      (one, two) => one.lab.l - two.lab.l || (one.key < two.key ? -1 : 1),
    );

    // Cell → indices, within this alpha bucket only.
    const grid = new Map<string, number[]>();
    for (const [index, point] of sorted.entries()) {
      const cell = cellOf(point.lab, thresholds.grid);
      const list = grid.get(cell);
      if (list === undefined) grid.set(cell, [index]);
      else list.push(index);
    }

    for (const [index, point] of sorted.entries()) {
      const homeA = Math.floor(point.lab.a / thresholds.grid);
      const homeB = Math.floor(point.lab.b / thresholds.grid);

      // The home cell plus its eight neighbours. A pair separated by more than one cell
      // edge cannot be within `T`, because the edge is `8·T` and bounds the ratio.
      for (let da = -1; da <= 1; da += 1) {
        for (let db = -1; db <= 1; db += 1) {
          const neighbours = grid.get(`${String(homeA + da)},${String(homeB + db)}`);
          if (neighbours === undefined) continue;

          for (const other of neighbours) {
            // Each unordered pair considered once. Without this the same pair is
            // measured twice and every cluster's diameter search does double work.
            if (other <= index) continue;

            const candidate = sorted[other];
            if (candidate === undefined) continue;

            // The sound L* bound. Sorted ascending, so once the window is exceeded no
            // later candidate in this neighbour list can qualify either — but the list
            // is not globally sorted, so `continue` rather than `break`.
            if (Math.abs(candidate.lab.l - point.lab.l) > thresholds.lightness) continue;

            pairsMeasured += 1;
            const distance = deltaE2000(point.lab, candidate.lab);
            if (distance <= thresholds.t) pairs.push({ a: point, b: candidate });
          }
        }
      }
    }
  }

  return assemble(pairs, thresholds, pairsMeasured);
}

function assemble(
  pairs: readonly { a: Point; b: Point }[],
  thresholds: ColourThresholds,
  pairsMeasured: number,
): ClusterResult {
  const sets = new DisjointSet();
  for (const pair of pairs) sets.union(pair.a.key, pair.b.key);

  /**
   * Root → members, carrying the L\*a\*b\* value with each one.
   *
   * **Points, not keys.** An earlier version grouped keys and looked the L\*a\*b\* value up
   * again when measuring, which meant every measurement carried a "what if the lookup
   * misses" branch that no caller could reach. Carrying the value removes the question.
   */
  const grouped = new Map<string, Point[]>();
  for (const pair of pairs) {
    for (const point of [pair.a, pair.b]) {
      const root = sets.find(point.key);
      const list = grouped.get(root);
      if (list === undefined) grouped.set(root, [point]);
      else if (!list.some((held) => held.key === point.key)) list.push(point);
    }
  }

  const clusters: ColourCluster[] = [];
  let capSplits = 0;

  // Roots iterated in sorted order so the output does not depend on Map insertion, which
  // depends on pair discovery order, which depends on the grid.
  for (const root of [...grouped.keys()].sort()) {
    const members = grouped.get(root) ?? [];
    const parts = enforceDiameter(members, thresholds.diameter);
    if (parts.length > 1) capSplits += 1;

    for (const part of parts) {
      if (part.length < 2) continue;
      clusters.push(describe(part));
    }
  }

  clusters.sort(
    (one, two) =>
      two.members.length - one.members.length || (one.representative < two.representative ? -1 : 1),
  );

  return { clusters, pairsMeasured, capSplits };
}

/**
 * Splits a chained cluster until every remaining pair is within the cap — §7.3.
 *
 * **Why this exists.** Union-find is single-link clustering, which chains: a perfectly
 * reasonable six-step grey ramp has every adjacent step below ΔE₀₀ 2.0 and an end-to-end
 * diameter of 8.898. Reporting "these six greys are indistinguishable, consolidate on one"
 * would be obviously wrong, and it would happen on the first scan of any file with a
 * well-built neutral ramp.
 *
 * **The diameter is measured over every pair, not over the candidate pairs.** The pairs
 * that survived indexing are by definition all within `T`, so a maximum taken over them
 * can never exceed `T`, which is a third of the cap — the guard would have been inert and
 * the ramp would have shipped as one cluster. Measuring here is cheap because clusters are
 * small, and the cap is what keeps them small.
 *
 * The removal rule is §7.3's: repeatedly drop the member contributing the largest total
 * pairwise distance, ties resolved by lowest canonical key so the result is deterministic.
 * A dropped member becomes its own part rather than being discarded — discarding would
 * lose a genuine finding to a guard that exists to improve reporting.
 */
function enforceDiameter(members: readonly Point[], cap: number): readonly Point[][] {
  const parts: Point[][] = [];
  let remaining = [...members];

  // Bounded by the member count: each iteration removes exactly one member.
  while (remaining.length > 1) {
    let widest = 0;
    const totals = new Map<string, number>();

    for (const one of remaining) {
      for (const two of remaining) {
        if (one.key >= two.key) continue;
        const distance = deltaE2000(one.lab, two.lab);
        if (distance > widest) widest = distance;
        totals.set(one.key, (totals.get(one.key) ?? 0) + distance);
        totals.set(two.key, (totals.get(two.key) ?? 0) + distance);
      }
    }

    if (widest <= cap) break;

    // Ascending key order, so an exact tie in total distance resolves to the lowest
    // canonical string rather than to Map insertion order. `reduce` without a seed on an
    // array the loop guard proves non-empty, so there is no "what if it is empty" branch.
    const dropped = [...remaining]
      .sort((one, two) => (one.key < two.key ? -1 : 1))
      .reduce((chosen, point) =>
        (totals.get(point.key) ?? 0) > (totals.get(chosen.key) ?? 0) ? point : chosen,
      );

    remaining = remaining.filter((point) => point.key !== dropped.key);
    parts.push([dropped]);
  }

  parts.unshift(remaining);
  return parts;
}

function describe(members: readonly Point[]): ColourCluster {
  const ranked = [...members].sort(
    (one, two) => two.occurrences - one.occurrences || (one.key < two.key ? -1 : 1),
  );

  let diameter = 0;
  for (const one of members) {
    for (const two of members) {
      if (one.key >= two.key) continue;
      const distance = deltaE2000(one.lab, two.lab);
      if (distance > diameter) diameter = distance;
    }
  }

  return {
    members: ranked.map((point) => ({ key: point.key, occurrences: point.occurrences })),
    // First after the sort: highest occurrences, lowest key on a tie.
    representative: ranked[0]?.key ?? '',
    diameter,
  };
}

/**
 * The pairwise suppression keys a cluster expands into — §7.4, `DATA_MODEL.md` §2.1.
 *
 * A cluster carries **no cluster-level fingerprint**, because cluster membership is a
 * function of a setting the UI actively encourages users to change. Raise `T` from 2.0
 * to 2.5 and the cluster may merge with another; the pairwise statements — "`#1A1A1A`
 * and `#1B1B1B` are intentionally distinct" — stay true and keep matching.
 *
 * Ordered lexicographically so the key is symmetric: one pair produces one key
 * regardless of which member was encountered first.
 */
export function clusterSuppressionKeys(ruleId: string, cluster: ColourCluster): readonly string[] {
  const keys: string[] = [];
  const sorted = [...cluster.members].map((m) => m.key).sort();

  for (const [index, one] of sorted.entries()) {
    for (const two of sorted.slice(index + 1)) {
      keys.push(`${ruleId}|${one}|${two}`);
    }
  }

  return keys;
}
